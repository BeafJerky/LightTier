//! SCM 服务的安全入口：先校验内核，再等待子进程并透传退出码。
//!
//! 服务模式在 Tauri 初始化前运行，无法使用插件日志；启动器自行写
//! `<logs>/service/<scope>/bootstrap.log`，并保持 stderr 镜像，便于 NSSM
//! `AppStderr` 同时捕获。

use std::fmt;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use std::process::{Child, Command};

use chrono::Local;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

pub const SERVICE_CORE_ARG: &str = "--lighttier-service-core";

pub const SERVICE_EXIT_INVALID_ARGS: i32 = 10;
pub const SERVICE_EXIT_EXE_PATH: i32 = 11;
pub const SERVICE_EXIT_VERIFY_CORE: i32 = 12;
pub const SERVICE_EXIT_SPAWN_CORE: i32 = 13;
pub const SERVICE_EXIT_WAIT_CORE: i32 = 14;

const BOOTSTRAP_MAX_BYTES: u64 = 2 * 1024 * 1024;
const BOOTSTRAP_KEEP: usize = 3;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LaunchError {
    pub code: i32,
    pub stage: &'static str,
    pub message: String,
}

impl fmt::Display for LaunchError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "{}", self.message)
    }
}

/// 仅分派位于首位的完整隐藏参数；普通 GUI 参数保持原样。
pub fn parse_service_args(args: &[String]) -> Option<&[String]> {
    if args.first().map(String::as_str) == Some(SERVICE_CORE_ARG) {
        Some(&args[1..])
    } else {
        None
    }
}

pub fn core_path_for_exe(executable: &Path) -> PathBuf {
    core_dir_for_exe(executable).join(if cfg!(windows) {
        "easytier-core.exe"
    } else {
        "easytier-core"
    })
}

fn core_dir_for_exe(executable: &Path) -> PathBuf {
    executable
        .parent()
        .unwrap_or_else(|| Path::new("."))
        .join("resource/core")
}

/// 在 Tauri 初始化前运行；返回 None 表示应继续普通 GUI 启动。
pub fn run_entry() -> Option<i32> {
    let mut args = std::env::args_os().skip(1);
    if args.next().as_deref() != Some(std::ffi::OsStr::new(SERVICE_CORE_ARG)) {
        return None;
    }
    let exe_dir = std::env::current_exe()
        .ok()
        .and_then(|path| path.parent().map(Path::to_path_buf));

    // 只有服务入口需要把参数转换为 UTF-8，普通 GUI 启动不读取其余参数。
    let core_args = args
        .map(|arg| {
            arg.into_string().map_err(|_| LaunchError {
                code: SERVICE_EXIT_INVALID_ARGS,
                stage: "parse-args",
                message: "服务内核参数不是有效 UTF-8".into(),
            })
        })
        .collect::<Result<Vec<_>, _>>();
    let core_args = match core_args {
        Ok(args) => args,
        Err(error) => {
            log_launch_failure(exe_dir.as_deref(), &[], &error);
            eprintln!("LightTier 服务启动失败: {error}");
            return Some(error.code);
        }
    };

    let log_path = exe_dir
        .as_deref()
        .and_then(|dir| service_log_path(dir, &core_args));
    log_launch_line(
        log_path.as_deref(),
        "INFO",
        &format!(
            "phase=start args=\"{}\"",
            mask_service_args(&core_args).join(" ")
        ),
    );

    let result = std::env::current_exe()
        .map_err(|error| LaunchError {
            code: SERVICE_EXIT_EXE_PATH,
            stage: "resolve-exe",
            message: format!("无法解析 LightTier 可执行文件: {error}"),
        })
        .and_then(|executable| {
            run_service_core_with_log(
                &core_dir_for_exe(&executable),
                &core_args,
                log_path.as_deref(),
            )
        });
    match result {
        Ok(code) => {
            log_launch_line(
                log_path.as_deref(),
                "INFO",
                &format!("phase=exit code={}", format_exit_code(code)),
            );
            Some(code)
        }
        Err(error) => {
            log_launch_failure(log_path.as_deref(), &core_args, &error);
            eprintln!("LightTier 服务启动失败: {error}");
            Some(error.code)
        }
    }
}

pub fn run_service_core(core_dir: &Path, args: &[String]) -> Result<i32, LaunchError> {
    run_service_core_with_log(core_dir, args, None)
}

fn run_service_core_with_log(
    core_dir: &Path,
    args: &[String],
    log_path: Option<&Path>,
) -> Result<i32, LaunchError> {
    let executable = crate::kernel_manifest::open_verified_exe(
        &core_dir.join(if cfg!(windows) {
            "easytier-core.exe"
        } else {
            "easytier-core"
        }),
        crate::kernel_manifest::CoreFile::Core,
        core_dir,
    )
    .map_err(|error| LaunchError {
        code: SERVICE_EXIT_VERIFY_CORE,
        stage: "verify-core",
        message: error,
    })?;
    log_launch_line(
        log_path,
        "INFO",
        &format!(
            "phase=verify-core result=ok path=\"{}\"",
            executable.path().display()
        ),
    );

    let mut command = Command::new(executable.path());
    command.args(args);
    #[cfg(windows)]
    command.creation_flags(CREATE_NO_WINDOW);

    // 校验句柄必须保留到 spawn 返回，阻止校验后替换可执行文件。
    let mut child = command.spawn().map_err(|error| LaunchError {
        code: SERVICE_EXIT_SPAWN_CORE,
        stage: "spawn-core",
        message: format!("启动服务内核失败: {error}"),
    })?;
    drop(executable);
    log_launch_line(
        log_path,
        "INFO",
        &format!("phase=spawn-core child={}", child.id()),
    );
    let code = wait_for_exit(&mut child).map_err(|error| LaunchError {
        code: SERVICE_EXIT_WAIT_CORE,
        stage: "wait-core",
        message: error,
    })?;
    log_launch_line(
        log_path,
        "INFO",
        &format!("phase=child-exit code={}", format_exit_code(code)),
    );
    Ok(code)
}

fn wait_for_exit(child: &mut Child) -> Result<i32, String> {
    child
        .wait()
        .map_err(|error| format!("等待服务内核退出失败: {error}"))?
        .code()
        .ok_or_else(|| "服务内核被信号终止，无退出码".into())
}

fn service_log_path(exe_dir: &Path, core_args: &[String]) -> Option<PathBuf> {
    if let Some(log_dir) = file_log_dir(core_args) {
        if !log_dir
            .components()
            .any(|component| component == Component::ParentDir)
        {
            if let (Some(scope), Some(logs_root)) = (
                log_dir
                    .file_name()
                    .and_then(|name| name.to_str())
                    .and_then(sanitize_scope),
                log_dir.parent().and_then(Path::parent),
            ) {
                return Some(logs_root.join("service").join(scope).join("bootstrap.log"));
            }
        }
    }
    Some(
        exe_dir
            .join("logs")
            .join("service")
            .join("_default")
            .join("bootstrap.log"),
    )
}

fn file_log_dir(core_args: &[String]) -> Option<PathBuf> {
    core_args
        .windows(2)
        .find(|pair| pair[0] == "--file-log-dir")
        .map(|pair| PathBuf::from(pair[1].trim_matches('"')))
}

fn sanitize_scope(scope: &str) -> Option<String> {
    let scope = scope.trim();
    if scope.is_empty()
        || scope == "."
        || scope == ".."
        || scope.contains("..")
        || scope.len() > 100
        || scope.chars().any(|ch| {
            ch.is_control() || matches!(ch, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|')
        })
    {
        return None;
    }
    Some(scope.to_string())
}

fn mask_service_args(args: &[String]) -> Vec<String> {
    let mut masked = args.to_vec();
    for index in 1..masked.len() {
        if matches!(
            masked[index - 1].to_ascii_lowercase().as_str(),
            "--password" | "--passwd" | "--pwd"
        ) {
            masked[index] = "***".into();
        }
    }
    masked
}

fn format_exit_code(code: i32) -> String {
    format!("{} (0x{:08X})", code as u32, code as u32)
}

fn log_launch_failure(log_path: Option<&Path>, core_args: &[String], error: &LaunchError) {
    log_launch_line(
        log_path,
        "ERROR",
        &format!(
            "phase={} code={} message=\"{}\" args=\"{}\"",
            error.stage,
            format_exit_code(error.code),
            error.message.replace('\n', " "),
            mask_service_args(core_args).join(" ")
        ),
    );
}

fn log_launch_line(log_path: Option<&Path>, level: &str, message: &str) {
    let Some(path) = log_path else {
        return;
    };
    let line = format!(
        "{} {:<5} pid={} {}",
        Local::now().to_rfc3339(),
        level,
        std::process::id(),
        message
    );
    let _ = append_log_line_with_limit(path, &line, BOOTSTRAP_MAX_BYTES, BOOTSTRAP_KEEP);
}

fn append_log_line_with_limit(
    path: &Path,
    line: &str,
    max_bytes: u64,
    keep: usize,
) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    if fs::metadata(path)
        .map(|metadata| metadata.len() >= max_bytes)
        .unwrap_or(false)
    {
        rotate_log(path, keep);
    }
    let mut file = OpenOptions::new().create(true).append(true).open(path)?;
    writeln!(file, "{line}")?;
    Ok(())
}

fn rotate_log(path: &Path, keep: usize) {
    let keep = keep.max(1);
    let _ = fs::remove_file(log_path_with_suffix(path, keep));
    for index in (1..keep).rev() {
        let _ = fs::rename(
            log_path_with_suffix(path, index),
            log_path_with_suffix(path, index + 1),
        );
    }
    let _ = fs::rename(path, log_path_with_suffix(path, 1));
}

fn log_path_with_suffix(path: &Path, suffix: usize) -> PathBuf {
    let mut name = path.as_os_str().to_os_string();
    name.push(format!(".{suffix}"));
    PathBuf::from(name)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;
    use std::process::Command;

    #[test]
    fn dispatches_only_the_exact_leading_service_flag() {
        let plain = vec!["--config-file".to_string(), "a.toml".to_string()];
        assert_eq!(parse_service_args(&plain), None);

        let mut service = vec![SERVICE_CORE_ARG.to_string()];
        service.extend(plain.clone());
        assert_eq!(parse_service_args(&service), Some(plain.as_slice()));

        let mut misplaced = plain.clone();
        misplaced.push(SERVICE_CORE_ARG.to_string());
        assert_eq!(parse_service_args(&misplaced), None);
        assert_eq!(
            parse_service_args(&[format!("{SERVICE_CORE_ARG}-extra")]),
            None
        );
        assert_eq!(
            parse_service_args(&[SERVICE_CORE_ARG.to_string()]),
            Some([].as_slice())
        );
    }

    #[test]
    fn resolves_core_relative_to_the_running_lighttier_executable() {
        let exe = PathBuf::from("C:/Program Files/LightTier/lighttier.exe");
        let expected =
            PathBuf::from("C:/Program Files/LightTier/resource/core").join(if cfg!(windows) {
                "easytier-core.exe"
            } else {
                "easytier-core"
            });
        assert_eq!(core_path_for_exe(&exe), expected);
    }

    #[test]
    fn rejects_tampered_core_before_spawning_with_stable_exit_code() {
        let core = std::env::temp_dir().join(format!(
            "lighttier-service-core-tampered-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&core);
        std::fs::create_dir_all(&core).unwrap();
        let executable = core.join(if cfg!(windows) {
            "easytier-core.exe"
        } else {
            "easytier-core"
        });
        std::fs::write(&executable, b"MZ tampered").unwrap();

        let error =
            run_service_core(&core, &["--config-file".into(), "a.toml".into()]).unwrap_err();
        assert!(error.message.contains("校验失败"), "{error}");
        assert_eq!(error.code, SERVICE_EXIT_VERIFY_CORE);
        assert_eq!(error.stage, "verify-core");
        let _ = std::fs::remove_dir_all(&core);
    }

    #[test]
    fn derives_bootstrap_log_path_from_file_log_dir_scope() {
        let exe = PathBuf::from("C:/Program Files/LightTier/lighttier.exe");
        let path = service_log_path(
            exe.parent().unwrap(),
            &[
                "--file-log-dir".into(),
                "C:/Program Files/LightTier/logs/kernel/家庭".into(),
                "--config-file".into(),
                "C:/Program Files/LightTier/config/家庭.toml".into(),
            ],
        );
        assert_eq!(
            path,
            Some(PathBuf::from(
                "C:/Program Files/LightTier/logs/service/家庭/bootstrap.log"
            ))
        );
    }

    #[test]
    fn bootstrap_log_path_falls_back_and_rejects_unsafe_scope() {
        let exe_dir = Path::new("C:/LightTier");
        assert_eq!(
            service_log_path(exe_dir, &["--config-file".into(), "a.toml".into()]),
            Some(PathBuf::from(
                "C:/LightTier/logs/service/_default/bootstrap.log"
            ))
        );
        assert_eq!(
            service_log_path(
                exe_dir,
                &["--file-log-dir".into(), "C:/x/logs/kernel/../evil".into()]
            ),
            Some(PathBuf::from(
                "C:/LightTier/logs/service/_default/bootstrap.log"
            ))
        );
    }

    #[test]
    fn append_log_line_rotates_and_keeps_bounded_history() {
        let dir =
            std::env::temp_dir().join(format!("lighttier-bootstrap-log-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("bootstrap.log");

        for index in 0..6 {
            append_log_line_with_limit(&path, &format!("line-{index}xxxxxxxx"), 24, 2).unwrap();
        }

        assert!(path.exists());
        assert!(dir.join("bootstrap.log.1").exists());
        assert!(dir.join("bootstrap.log.2").exists());
        assert!(!dir.join("bootstrap.log.3").exists());
        let current = std::fs::read_to_string(&path).unwrap();
        assert!(current.contains("line-5"), "{current}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn formats_exit_code_as_decimal_and_hex() {
        assert_eq!(format_exit_code(0), "0 (0x00000000)");
        assert_eq!(format_exit_code(12), "12 (0x0000000C)");
        assert_eq!(
            format_exit_code(0xC000013Au32 as i32),
            "3221225786 (0xC000013A)"
        );
    }

    #[cfg(windows)]
    #[test]
    fn waits_and_returns_the_child_exit_code_unchanged() {
        let mut child = Command::new("cmd.exe")
            .args(["/D", "/C", "exit", "37"])
            .spawn()
            .unwrap();
        assert_eq!(wait_for_exit(&mut child).unwrap(), 37);
    }

    #[cfg(unix)]
    #[test]
    fn waits_and_returns_the_child_exit_code_unchanged() {
        let mut child = Command::new("sh").args(["-c", "exit 37"]).spawn().unwrap();
        assert_eq!(wait_for_exit(&mut child).unwrap(), 37);
    }
}
