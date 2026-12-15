use std::path::Path;

use tracing_appender::non_blocking::WorkerGuard;
use tracing_appender::rolling::{RollingFileAppender, Rotation};
use tracing_subscriber::EnvFilter;

/// 去掉从 /data 继承的默认 ACL：否则新建日志文件会按默认 ACL 放宽到 0644/0664，
/// 绕过本进程的 umask 077；日志目录本身已收紧为 0700 并归属数据目录属主。
#[cfg(target_os = "linux")]
fn remove_default_acl(path: &Path) {
    use std::os::unix::ffi::OsStrExt;
    let Ok(c_path) = std::ffi::CString::new(path.as_os_str().as_bytes()) else {
        return;
    };
    unsafe {
        let _ = libc::removexattr(
            c_path.as_ptr(),
            c"system.posix_acl_default".as_ptr().cast(),
        );
    }
}

#[cfg(all(unix, not(target_os = "linux")))]
fn remove_default_acl(_path: &Path) {}

pub fn init(log_dir: &Path) -> Result<WorkerGuard, Box<dyn std::error::Error>> {
    // 本进程创建的日志/临时文件/内核日志一律 0600/0700，不依赖目录默认 umask
    #[cfg(unix)]
    unsafe {
        libc::umask(0o077);
    }
    std::fs::create_dir_all(log_dir)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        // 先收紧权限再 chown：chown 后非 FOWNER 的 root 不能再 chmod 这些目录。
        let parent = log_dir
            .parent()
            .filter(|p| p.file_name().and_then(|name| name.to_str()) == Some("logs"));
        if let Some(parent) = parent {
            remove_default_acl(parent);
            let _ = std::fs::set_permissions(parent, std::fs::Permissions::from_mode(0o700));
        }
        remove_default_acl(log_dir);
        let _ = std::fs::set_permissions(log_dir, std::fs::Permissions::from_mode(0o700));
        crate::storage::adopt_owner(log_dir);
        // 旧版本可能以 0644 落盘：升级后启动时一并收紧
        if let Ok(entries) = std::fs::read_dir(log_dir) {
            for entry in entries.flatten() {
                if entry.file_name().to_string_lossy().starts_with("agent.log") {
                    let _ = std::fs::set_permissions(
                        entry.path(),
                        std::fs::Permissions::from_mode(0o600),
                    );
                    crate::storage::adopt_owner(&entry.path());
                }
            }
        }
    }
    let appender = RollingFileAppender::builder()
        .rotation(Rotation::DAILY)
        .filename_prefix("agent.log")
        .max_log_files(7)
        .build(log_dir)?;
    let (file_writer, guard) = tracing_appender::non_blocking(appender);
    let filter = EnvFilter::try_from_env("LT_LOG").unwrap_or_else(|_| EnvFilter::new("info"));
    tracing_subscriber::fmt()
        .with_env_filter(filter)
        .with_ansi(false)
        .with_writer(file_writer)
        .init();
    Ok(guard)
}
