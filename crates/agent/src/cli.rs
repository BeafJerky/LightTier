use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde_json::{json, Value};
use tokio::sync::RwLock;

use crate::error::ApiError;
use crate::supervisor::{resolve_core, Supervisor};

pub const DEFAULT_TIMEOUT: Duration = Duration::from_secs(5);
const CACHE_TTL_MS: i64 = 1000;
const FINGERPRINT_SAMPLE_BYTES: usize = 64 * 1024;

/// 轻量内容指纹：文件首尾各采样 64 KiB，混入长度与平台文件身份。
/// 与全量 SHA-256 校验配合，用于避免每次查询都重算整包且阻止仅改 mtime 绕过缓存。
fn cli_fingerprint(path: &Path) -> Option<(PathBuf, u64, u64)> {
    use std::io::{Read, Seek, SeekFrom};
    let meta = std::fs::metadata(path).ok()?;
    let len = meta.len();
    let mut file = std::fs::File::open(path).ok()?;
    let mut hash = 0xcbf29ce484222325u64;
    let mut mix = |bytes: &[u8]| {
        for &byte in bytes {
            hash ^= u64::from(byte);
            hash = hash.wrapping_mul(0x100000001b3);
        }
    };
    let mut head = vec![0u8; FINGERPRINT_SAMPLE_BYTES.min(len as usize)];
    if !head.is_empty() {
        file.read_exact(&mut head).ok()?;
        mix(&head);
    }
    if len > FINGERPRINT_SAMPLE_BYTES as u64 {
        let tail_len = FINGERPRINT_SAMPLE_BYTES.min(len as usize);
        let mut tail = vec![0u8; tail_len];
        file.seek(SeekFrom::End(-(tail_len as i64))).ok()?;
        file.read_exact(&mut tail).ok()?;
        mix(&tail);
    }
    mix(&len.to_le_bytes());
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        mix(&meta.dev().to_le_bytes());
        mix(&meta.ino().to_le_bytes());
    }
    if let Ok(created) = meta.created() {
        if let Ok(duration) = created.duration_since(std::time::UNIX_EPOCH) {
            mix(&duration.as_nanos().to_le_bytes());
        }
    }
    Some((path.to_path_buf(), hash, len))
}

#[derive(Clone)]
struct CacheEntry {
    at: i64,
    data: Value,
}

enum CliError {
    Timeout,
    Failed(String),
}

pub struct CliQuery {
    data_dir: PathBuf,
    core_override: Option<PathBuf>,
    timeout: Duration,
    cache: RwLock<HashMap<(String, String), CacheEntry>>,
    /// 上一次通过哈希校验的 CLI 指纹 (path, 首尾内容采样哈希, 长度)，避免每次查询都重算整包哈希。
    verified: RwLock<Option<(PathBuf, u64, u64)>>,
}

impl CliQuery {
    pub fn new(data_dir: &Path, core_override: Option<PathBuf>) -> Self {
        Self::with_timeout(data_dir, core_override, DEFAULT_TIMEOUT)
    }

    pub fn with_timeout(
        data_dir: &Path,
        core_override: Option<PathBuf>,
        timeout: Duration,
    ) -> Self {
        Self {
            data_dir: data_dir.to_path_buf(),
            core_override,
            timeout,
            cache: RwLock::new(HashMap::new()),
            verified: RwLock::new(None),
        }
    }

    /// 确保 CLI 二进制与发布清单一致：按 (path, 首尾内容采样哈希, 长度) 记忆化，
    /// 仅在文件变化时重算整包哈希，避免 3s 轮询每次都读整包；仅伪造 mtime 不再命中缓存。
    /// 清单外版本（override/本地）跳过。
    async fn ensure_cli_verified(&self, core: &crate::packages::CorePaths) -> Result<(), ApiError> {
        let Some(cli) = &core.cli else {
            return Ok(());
        };
        let Some(stamp) = cli_fingerprint(cli) else {
            return Ok(());
        };
        if self.verified.read().await.as_ref() == Some(&stamp) {
            return Ok(());
        }
        crate::packages::verify_cli_hash(core).await?;
        *self.verified.write().await = Some(stamp);
        Ok(())
    }

    pub async fn query(
        &self,
        supervisor: &Supervisor,
        id: &str,
        subcommand: &str,
    ) -> Result<Value, ApiError> {
        let snapshot = supervisor.snapshot(id).await;
        if !snapshot.running {
            return Err(ApiError::InstanceNotRunning);
        }
        let portal = snapshot
            .rpc_portal
            .clone()
            .unwrap_or_else(|| "127.0.0.1:15888".to_string());
        let key = (id.to_string(), subcommand.to_string());
        let now = chrono::Utc::now().timestamp_millis();
        let cached = self.cache.read().await.get(&key).cloned();
        if let Some(entry) = &cached {
            if now - entry.at < CACHE_TTL_MS {
                return Ok(json!({ "stale": false, "data": entry.data }));
            }
        }
        let core = resolve_core(&self.data_dir, self.core_override.as_deref())?;
        self.ensure_cli_verified(&core).await?;
        let cli = core.cli.ok_or(ApiError::CoreMissing)?;
        match run_cli(&cli, &portal, subcommand, self.timeout).await {
            Ok(data) => {
                self.cache.write().await.insert(
                    key,
                    CacheEntry {
                        // Timestamp at success, not at spawn: a 5 s run must not
                        // land already expired.
                        at: chrono::Utc::now().timestamp_millis(),
                        data: data.clone(),
                    },
                );
                Ok(json!({ "stale": false, "data": data }))
            }
            Err(CliError::Timeout) => Ok(stale_response(cached, "cli_timeout")),
            Err(CliError::Failed(detail)) => {
                tracing::debug!(cli = %cli.display(), subcommand, %detail, "cli query failed");
                Ok(stale_response(cached, "cli_failed"))
            }
        }
    }
}

fn stale_response(cached: Option<CacheEntry>, error: &str) -> Value {
    let data = cached.map(|entry| entry.data).unwrap_or(Value::Null);
    json!({ "stale": true, "data": data, "error": error })
}

async fn run_cli(
    cli: &Path,
    portal: &str,
    subcommand: &str,
    timeout: Duration,
) -> Result<Value, CliError> {
    let mut command = tokio::process::Command::new(cli);
    command
        .arg("-p")
        .arg(portal)
        .arg("--output")
        .arg("json")
        .arg(subcommand)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .kill_on_drop(true);
    let output = tokio::time::timeout(timeout, command.output())
        .await
        .map_err(|_| CliError::Timeout)?
        .map_err(|err| CliError::Failed(err.to_string()))?;
    if !output.status.success() {
        return Err(CliError::Failed(format!(
            "exit code {:?}",
            output.status.code()
        )));
    }
    serde_json::from_slice(&output.stdout)
        .map_err(|err| CliError::Failed(format!("invalid json: {err}")))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::configs::Configs;
    use crate::settings::SettingsStore;
    use std::os::unix::fs::PermissionsExt;
    use std::sync::Arc;

    fn write_exec(path: &Path, body: &str) {
        std::fs::write(path, body).unwrap();
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
    }

    async fn fake_install(dir: &Path, cli_body: &str, toml: &str) -> Supervisor {
        let version = dir.join("core/v9.9.9");
        std::fs::create_dir_all(&version).unwrap();
        write_exec(
            &version.join("easytier-core"),
            "#!/bin/sh\ntrap 'exit 0' TERM\nwhile true; do sleep 0.1; done\n",
        );
        write_exec(&version.join("easytier-cli"), cli_body);
        let data = dir.join("data");
        let configs = Arc::new(Configs::new(&data));
        configs.put("home", toml, None).await.unwrap();
        let settings = Arc::new(SettingsStore::load(&data).await.unwrap());
        Supervisor::load(&data, Some(dir.join("core")), configs, settings)
            .await
            .unwrap()
    }

    #[tokio::test]
    async fn caches_and_marks_stale_on_failure() {
        let dir = tempfile::tempdir().unwrap();
        let marker = dir.path().join("fail");
        let body = format!(
            "#!/bin/sh\nif [ -f '{}' ]; then exit 3; fi\necho '{{\"ok\":true}}'\n",
            marker.display()
        );
        let supervisor = fake_install(
            dir.path(),
            &body,
            "rpc_portal = \"127.0.0.1:15913\"\nhostname = \"nas\"\n",
        )
        .await;
        let data = dir.path().join("data");
        let cli = CliQuery::with_timeout(
            &data,
            Some(dir.path().join("core")),
            Duration::from_millis(500),
        );
        supervisor.start("home").await.unwrap();

        let value = cli.query(&supervisor, "home", "node").await.unwrap();
        assert_eq!(value["stale"], false);
        assert_eq!(value["data"]["ok"], true);

        std::fs::write(&marker, b"").unwrap();
        tokio::time::sleep(Duration::from_millis(1100)).await;
        let value = cli.query(&supervisor, "home", "node").await.unwrap();
        assert_eq!(value["stale"], true);
        assert_eq!(value["error"], "cli_failed");
        assert_eq!(value["data"]["ok"], true);

        supervisor.stop("home").await.unwrap();
        let err = cli.query(&supervisor, "home", "node").await.unwrap_err();
        assert_eq!(err.code(), "instance_not_running");
    }

    #[tokio::test]
    async fn timeout_is_reported_as_stale() {
        let dir = tempfile::tempdir().unwrap();
        let supervisor = fake_install(
            dir.path(),
            "#!/bin/sh\nsleep 1\n",
            "rpc_portal = \"127.0.0.1:15914\"\nhostname = \"nas\"\n",
        )
        .await;
        let data = dir.path().join("data");
        let cli = CliQuery::with_timeout(
            &data,
            Some(dir.path().join("core")),
            Duration::from_millis(100),
        );
        supervisor.start("home").await.unwrap();
        let value = cli.query(&supervisor, "home", "peer").await.unwrap();
        assert_eq!(value["stale"], true);
        assert_eq!(value["error"], "cli_timeout");
        assert_eq!(value["data"], serde_json::Value::Null);
        supervisor.stop("home").await.unwrap();
    }

    #[tokio::test]
    async fn missing_cli_is_core_missing() {
        let dir = tempfile::tempdir().unwrap();
        let version = dir.path().join("core/v9.9.9");
        std::fs::create_dir_all(&version).unwrap();
        write_exec(
            &version.join("easytier-core"),
            "#!/bin/sh\ntrap 'exit 0' TERM\nwhile true; do sleep 0.1; done\n",
        );
        let data = dir.path().join("data");
        let configs = Arc::new(Configs::new(&data));
        configs
            .put(
                "home",
                "rpc_portal = \"127.0.0.1:15915\"\nhostname = \"nas\"\n",
                None,
            )
            .await
            .unwrap();
        let settings = Arc::new(SettingsStore::load(&data).await.unwrap());
        let supervisor = Supervisor::load(&data, Some(dir.path().join("core")), configs, settings)
            .await
            .unwrap();
        supervisor.start("home").await.unwrap();
        let cli = CliQuery::new(&data, Some(dir.path().join("core")));
        let err = cli.query(&supervisor, "home", "node").await.unwrap_err();
        assert_eq!(err.code(), "core_missing");
        supervisor.stop("home").await.unwrap();
    }
}
