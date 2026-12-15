use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use serde::de::DeserializeOwned;
use serde::Serialize;
use tokio::io::AsyncWriteExt;

#[cfg(unix)]
use std::sync::OnceLock;

static TEMP_SEQ: AtomicU64 = AtomicU64::new(0);

#[cfg(unix)]
static DATA_OWNER: OnceLock<Option<(PathBuf, u32, u32)>> = OnceLock::new();

/// 记录数据目录在宿主机上的属主（如 fnOS 包用户）。容器内以 root 运行时
/// 把新建/既有的目录与文件对齐到该属主，卸载清理由包用户执行才能删除。
/// 独立 Docker 下 `/data` 属主是 root（uid 0），保持原行为不做任何对齐。
#[cfg(unix)]
pub fn bind_data_owner(data_dir: &Path) {
    use std::os::unix::fs::MetadataExt;
    let owner = std::fs::metadata(data_dir).ok().and_then(|meta| {
        let uid = meta.uid();
        let gid = meta.gid();
        (unsafe { libc::geteuid() } == 0 && uid != 0).then_some((data_dir.to_path_buf(), uid, gid))
    });
    let _ = DATA_OWNER.set(owner);
}

#[cfg(not(unix))]
pub fn bind_data_owner(_data_dir: &Path) {}

#[cfg(unix)]
fn chown_path(path: &Path, uid: u32, gid: u32) {
    use std::os::unix::ffi::OsStrExt;
    let Ok(c_path) = std::ffi::CString::new(path.as_os_str().as_bytes()) else {
        return;
    };
    unsafe {
        let _ = libc::chown(c_path.as_ptr(), uid, gid);
    }
}

/// 把路径及其在数据目录下的各级祖先属主对齐到数据目录属主；只改属主，
/// 不改权限位（0700/0600 等收紧策略保持不变）。
#[cfg(unix)]
pub fn adopt_owner(path: &Path) {
    let Some(Some((root, uid, gid))) = DATA_OWNER.get() else {
        return;
    };
    if !path.starts_with(root) {
        return;
    }
    let mut current = Some(path);
    while let Some(p) = current {
        chown_path(p, *uid, *gid);
        if p == root.as_path() {
            break;
        }
        current = p.parent();
    }
}

#[cfg(not(unix))]
pub fn adopt_owner(_path: &Path) {}

/// 启动时将数据目录下已有条目（旧版本/运行中创建的 root 属主目录与文件）
/// 递归对齐到数据目录属主；跳过符号链接，避免越界修改目标。
#[cfg(unix)]
pub fn adopt_tree(root: &Path) {
    if !matches!(DATA_OWNER.get(), Some(Some(_))) {
        return;
    }
    let Ok(meta) = std::fs::symlink_metadata(root) else {
        return;
    };
    if meta.file_type().is_symlink() || !meta.is_dir() {
        return;
    }
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let Ok(entry_meta) = std::fs::symlink_metadata(&path) else {
                continue;
            };
            if entry_meta.file_type().is_symlink() {
                continue;
            }
            adopt_owner(&path);
            if entry_meta.is_dir() {
                stack.push(path);
            }
        }
    }
}

#[cfg(not(unix))]
pub fn adopt_tree(_root: &Path) {}

pub async fn ensure_dir(path: &Path) -> std::io::Result<()> {
    tokio::fs::create_dir_all(path).await?;
    // 目录仅服务用户可访问（state/config/logs/themes 均单一服务用户使用）
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = tokio::fs::set_permissions(path, std::fs::Permissions::from_mode(0o700)).await;
    }
    adopt_owner(path);
    Ok(())
}

pub async fn read_json_optional<T>(path: &Path) -> std::io::Result<Option<T>>
where
    T: DeserializeOwned,
{
    match tokio::fs::read(path).await {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map(Some)
            .map_err(|err| std::io::Error::new(std::io::ErrorKind::InvalidData, err)),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(err) => Err(err),
    }
}

pub async fn read_json_or_default<T>(path: &Path) -> std::io::Result<T>
where
    T: DeserializeOwned + Default,
{
    match tokio::fs::read(path).await {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map_err(|err| std::io::Error::new(std::io::ErrorKind::InvalidData, err)),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(T::default()),
        Err(err) => Err(err),
    }
}

pub async fn write_text_atomic(path: &Path, text: &str) -> std::io::Result<()> {
    write_bytes_atomic(path, text.as_bytes()).await
}

pub async fn write_bytes_atomic(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let parent = path.parent().unwrap_or_else(|| Path::new("")).to_path_buf();
    tokio::fs::create_dir_all(&parent).await?;
    adopt_owner(&parent);
    let seq = TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let file_name = path.file_name().and_then(|n| n.to_str()).unwrap_or("state");
    let tmp = path.with_file_name(format!(".{file_name}.{}.{seq}.tmp", std::process::id()));
    // `sync_all` before the rename: a crash between write and rename must leave
    // either the old file or a fully written new one, never a truncated target.
    {
        let mut file = tokio::fs::File::create(&tmp).await?;
        file.write_all(bytes).await?;
        file.sync_all().await?;
    }
    // 在 rename 前收紧权限，避免目标文件短暂以默认 umask（可能 0644）存在
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        tokio::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o600)).await?;
    }
    adopt_owner(&tmp);
    tokio::fs::rename(&tmp, path).await?;
    // Best effort: fsync the directory so the rename itself is durable. Not every
    // platform allows opening a directory; a failure here must not fail the write.
    if let Ok(dir) = tokio::fs::File::open(&parent).await {
        let _ = dir.sync_all().await;
    }
    Ok(())
}

pub async fn write_json_atomic<T>(path: &Path, value: &T) -> std::io::Result<()>
where
    T: Serialize,
{
    let bytes = serde_json::to_vec_pretty(value)
        .map_err(|err| std::io::Error::new(std::io::ErrorKind::InvalidData, err))?;
    write_bytes_atomic(path, &bytes).await
}

pub async fn dir_writable(dir: &Path) -> bool {
    let probe = dir.join(format!(".ready-{}", std::process::id()));
    match tokio::fs::write(&probe, b"ok").await {
        Ok(()) => {
            let _ = tokio::fs::remove_file(&probe).await;
            true
        }
        Err(_) => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde::Deserialize;

    #[derive(Default, serde::Serialize, Deserialize, PartialEq, Debug)]
    struct Doc {
        value: u32,
    }

    #[tokio::test]
    async fn missing_file_returns_default() {
        let dir = tempfile::tempdir().unwrap();
        let doc: Doc = read_json_or_default(&dir.path().join("missing.json"))
            .await
            .unwrap();
        assert_eq!(doc, Doc::default());
    }

    #[tokio::test]
    async fn atomic_write_roundtrip() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("nested/doc.json");
        write_json_atomic(&path, &Doc { value: 7 }).await.unwrap();
        let doc: Doc = read_json_or_default(&path).await.unwrap();
        assert_eq!(doc.value, 7);
    }

    #[tokio::test]
    async fn text_atomic_write_roundtrip() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("config/home.toml");
        write_text_atomic(&path, "hostname = \"a\"\n")
            .await
            .unwrap();
        let read = tokio::fs::read_to_string(&path).await.unwrap();
        assert_eq!(read, "hostname = \"a\"\n");
        assert_eq!(
            std::fs::read_dir(path.parent().unwrap()).unwrap().count(),
            1
        );
    }

    #[tokio::test]
    async fn atomic_write_replaces_existing_content_completely() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("state/instances.json");
        write_text_atomic(&path, "{\"lastRunning\":[\"longer-id\"]}\n")
            .await
            .unwrap();
        // A shorter rewrite must not leave the tail of the previous content
        // behind (`File::create` truncates; this pins that behaviour).
        write_text_atomic(&path, "{}").await.unwrap();
        assert_eq!(tokio::fs::read_to_string(&path).await.unwrap(), "{}");
        let entries = std::fs::read_dir(path.parent().unwrap()).unwrap().count();
        assert_eq!(entries, 1, "no temp file may survive the rename");
    }

    #[tokio::test]
    async fn writable_detection() {
        let dir = tempfile::tempdir().unwrap();
        assert!(dir_writable(dir.path()).await);
        assert!(!dir_writable(&dir.path().join("absent")).await);
    }

    #[tokio::test]
    async fn concurrent_writes_to_same_path_leave_one_valid_document() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("sessions.json");
        let (first, second) = tokio::join!(
            write_json_atomic(&path, &Doc { value: 1 }),
            write_json_atomic(&path, &Doc { value: 2 }),
        );
        first.unwrap();
        second.unwrap();

        let doc: Doc = read_json_or_default(&path).await.unwrap();
        assert!(
            doc == Doc { value: 1 } || doc == Doc { value: 2 },
            "unexpected document content: {doc:?}"
        );

        let mut entries: Vec<String> = std::fs::read_dir(dir.path())
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        entries.sort();
        assert_eq!(entries, vec!["sessions.json".to_string()]);
    }
}
