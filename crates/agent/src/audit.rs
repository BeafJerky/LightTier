use std::path::{Path, PathBuf};

use chrono::Utc;
use serde_json::{json, Value};
use tokio::io::AsyncWriteExt;
use tokio::sync::Mutex;

pub struct Audit {
    path: PathBuf,
    write: Mutex<()>,
    max_bytes: u64,
}

/// 审计日志超过该大小即轮转为 `audit.log.1`，避免长期运行无限增长。
const AUDIT_MAX_BYTES: u64 = 4 * 1024 * 1024;

impl Audit {
    pub fn new(data_dir: &Path) -> Self {
        Self::with_limit(data_dir, AUDIT_MAX_BYTES)
    }

    fn with_limit(data_dir: &Path, max_bytes: u64) -> Self {
        Self {
            path: data_dir.join("logs/agent/audit.log"),
            write: Mutex::new(()),
            max_bytes,
        }
    }

    pub async fn record(&self, event: &str, request_id: Option<&str>, details: Value) {
        let line = json!({
            "ts": Utc::now().to_rfc3339(),
            "event": event,
            "actor": "admin",
            "requestId": request_id,
            "details": details,
        });
        let _guard = self.write.lock().await;
        if let Some(parent) = self.path.parent() {
            if let Err(err) = crate::storage::ensure_dir(parent).await {
                tracing::warn!(%err, "audit dir create failed");
            }
        }
        // 超过阈值先轮转（覆盖上一份 .1），避免长期无限增长
        if let Ok(meta) = tokio::fs::metadata(&self.path).await {
            if meta.len() >= self.max_bytes {
                if let Err(err) =
                    tokio::fs::rename(&self.path, self.path.with_file_name("audit.log.1")).await
                {
                    tracing::warn!(%err, "audit rotate failed; truncating current log");
                    let _ = tokio::fs::File::create(&self.path).await;
                }
            }
        }
        match tokio::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&self.path)
            .await
        {
            Ok(mut file) => {
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    let _ = tokio::fs::set_permissions(
                        &self.path,
                        std::fs::Permissions::from_mode(0o600),
                    )
                    .await;
                    crate::storage::adopt_owner(&self.path);
                }
                let mut text = line.to_string();
                text.push('\n');
                if let Err(err) = file.write_all(text.as_bytes()).await {
                    tracing::warn!(%err, "audit write failed");
                }
                if let Err(err) = file.flush().await {
                    tracing::warn!(%err, "audit flush failed");
                }
            }
            Err(err) => tracing::warn!(%err, "audit open failed"),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn appends_one_json_line_per_event() {
        let dir = tempfile::tempdir().unwrap();
        let audit = Audit::new(dir.path());
        audit
            .record("config.create", Some("req-1"), json!({"id": "home"}))
            .await;
        audit
            .record("config.delete", None, json!({"id": "home"}))
            .await;
        let text = tokio::fs::read_to_string(dir.path().join("logs/agent/audit.log"))
            .await
            .unwrap();
        let lines: Vec<&str> = text.lines().collect();
        assert_eq!(lines.len(), 2);
        let first: Value = serde_json::from_str(lines[0]).unwrap();
        assert_eq!(first["event"], "config.create");
        assert_eq!(first["requestId"], "req-1");
    }

    #[tokio::test]
    async fn rotates_audit_log_when_exceeding_limit() {
        let dir = tempfile::tempdir().unwrap();
        // 极小阈值：第一条写入后即超过，第二次写入前应把旧文件轮转为 .1
        let audit = Audit::with_limit(dir.path(), 10);
        audit.record("first", None, json!({ "k": "v" })).await;
        audit.record("second", None, json!({ "k": "v" })).await;
        let base = dir.path().join("logs/agent/audit.log");
        let rotated = dir.path().join("logs/agent/audit.log.1");
        assert!(
            tokio::fs::metadata(&rotated).await.is_ok(),
            "audit.log.1 should exist after rotation"
        );
        let old = tokio::fs::read_to_string(&rotated).await.unwrap();
        let current = tokio::fs::read_to_string(&base).await.unwrap();
        assert!(old.contains("first"), "{old}");
        assert!(current.contains("second"), "{current}");
        assert_eq!(current.lines().count(), 1);
    }
}
