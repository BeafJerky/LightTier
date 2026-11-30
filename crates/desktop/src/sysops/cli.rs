//! easytier-cli 受控执行：只允许版本探测、node/peer 查询与 service 子命令白名单。

use std::path::Path;

use super::exec::{core_dir, is_core_path, is_under, resource_root, run_program, CommandResult};
use super::validate_ipv4;

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn dirs() -> (PathBuf, PathBuf) {
        let root = PathBuf::from("C:/res");
        (root.join("resource/core"), root)
    }

    fn args<'a>(items: impl IntoIterator<Item = &'a str>) -> Vec<String> {
        items.into_iter().map(|item| item.to_string()).collect()
    }

    #[test]
    fn allows_version_and_query() {
        let (core, root) = dirs();
        assert!(validate_args(&args(["-V"]), &core, &root).is_ok());
        assert!(validate_args(
            &args(["-p", "127.0.0.1:15888", "--output", "json", "peer"]),
            &core,
            &root
        )
        .is_ok());
        assert!(validate_args(
            &args(["-p", "127.0.0.1:15888", "--output", "json", "routes"]),
            &core,
            &root
        )
        .is_err());
    }

    #[test]
    fn rejects_bad_portal() {
        let (core, root) = dirs();
        assert!(validate_args(
            &args(["-p", "127.0.0.1;calc", "--output", "json", "node"]),
            &core,
            &root
        )
        .is_err());
        assert!(validate_args(
            &args(["-p", "127.0.0.1:99999", "--output", "json", "node"]),
            &core,
            &root
        )
        .is_err());
    }

    #[test]
    fn allows_service_lifecycle_without_extras() {
        let (core, root) = dirs();
        assert!(validate_args(
            &args(["service", "-n", "easytier-a", "status"]),
            &core,
            &root
        )
        .is_ok());
        assert!(validate_args(&args(["service", "status"]), &core, &root).is_ok());
        assert!(validate_args(
            &args(["service", "-n", "easytier-a", "status", "extra"]),
            &core,
            &root
        )
        .is_err());
    }

    #[test]
    fn native_cli_start_allows_named_and_default_service() {
        let (core, root) = dirs();
        assert!(validate_args(
            &args(["service", "-n", "easytier-a", "start"]),
            &core,
            &root
        )
        .is_ok());
        assert!(validate_args(&args(["service", "start"]), &core, &root).is_ok());
    }

    #[test]
    fn service_core_path_skips_option_values_and_core_args() {
        let core = "C:/res/resource/core/easytier-core.exe";
        let args = args([
            "service",
            "-n",
            "easytier-a",
            "install",
            "--description",
            "--core-path",
            "--disable-autostart",
            "true",
            "--core-path",
            core,
            "--service-work-dir",
            "C:/res/resource",
            "--core-args",
            "--core-path",
            "C:/evil.exe",
        ]);
        assert_eq!(service_core_path(&args), Some(Path::new(core)));
    }


    #[test]
    fn service_install_requires_explicit_autostart_value() {
        let (core, root) = dirs();
        let mut install = args([
            "service",
            "-n",
            "easytier-a",
            "install",
            "--core-path",
            "C:/res/resource/core/easytier-core.exe",
            "--service-work-dir",
            "C:/res/resource",
            "--core-args",
            "--config-file",
            "C:/res/resource/config/a.toml",
        ]);
        assert!(validate_args(&install, &core, &root).is_err());

        // 显式 false/true 都合法；缺失时才拒绝，避免使用 CLI 默认值
        install.splice(4..4, ["--disable-autostart".into(), "false".into()]);
        assert!(
            validate_args(&install, &core, &root).is_ok(),
            "{:?}",
            validate_args(&install, &core, &root)
        );

        install[5] = "true".into();
        assert!(
            validate_args(&install, &core, &root).is_ok(),
            "{:?}",
            validate_args(&install, &core, &root)
        );
    }


    #[test]
    fn install_requires_a_name_core_path_and_workdir_before_cli_execution() {
        let (core, root) = dirs();
        let complete = args([
            "service",
            "-n",
            "easytier-a",
            "install",
            "--disable-autostart",
            "true",
            "--core-path",
            "C:/res/resource/core/easytier-core.exe",
            "--service-work-dir",
            "C:/res/resource",
            "--core-args",
            "--config-file",
            "a.toml",
        ]);
        assert!(
            validate_args(&complete, &core, &root).is_ok(),
            "{:?}",
            validate_args(&complete, &core, &root)
        );

        let mut unnamed = complete.clone();
        unnamed.drain(1..3);
        assert!(validate_args(&unnamed, &core, &root).is_err());

        for missing in ["--core-path", "--service-work-dir"] {
            let mut install = complete.clone();
            let option_index = install.iter().position(|value| value == missing).unwrap();
            install.drain(option_index..option_index + 2);
            assert!(validate_args(&install, &core, &root).is_err());
        }
    }

    #[test]
    fn quotes_windows_arguments_without_losing_quotes_or_backslashes() {
        assert_eq!(quote_windows_arg("plain"), "plain");
        assert_eq!(quote_windows_arg(""), "\"\"");
        assert_eq!(quote_windows_arg("a b"), "\"a b\"");
        assert_eq!(
            quote_windows_arg("node \"quoted\""),
            "\"node \\\"quoted\\\"\""
        );
        assert_eq!(
            quote_windows_arg("C:/dir with space\\"),
            "\"C:/dir with space\\\\\""
        );
    }

    #[test]
    fn service_install_validates_core_path_and_options() {
        let (core, root) = dirs();
        let ok = args([
            "service",
            "-n",
            "easytier-a",
            "install",
            "--description",
            "desc",
            "--disable-autostart",
            "true",
            "--core-path",
            "C:/res/resource/core/easytier-core.exe",
            "--service-work-dir",
            "C:/res/resource",
            "--core-args",
            "--config-file",
            "C:/res/resource/config/a.toml",
        ]);
        assert!(
            validate_args(&ok, &core, &root).is_ok(),
            "{:?}",
            validate_args(&ok, &core, &root)
        );

        let bad_core = args([
            "service",
            "-n",
            "easytier-a",
            "install",
            "--core-path",
            "C:/evil/easytier-core.exe",
            "--service-work-dir",
            "C:/res/resource",
            "--core-args",
            "--config-file",
            "C:/res/resource/config/a.toml",
        ]);
        assert!(validate_args(&bad_core, &core, &root).is_err());

        let bad_workdir = args([
            "service",
            "-n",
            "easytier-a",
            "install",
            "--core-path",
            "C:/res/resource/core/easytier-core.exe",
            "--service-work-dir",
            "C:/Windows",
            "--core-args",
            "--config-file",
            "a.toml",
        ]);
        assert!(validate_args(&bad_workdir, &core, &root).is_err());
    }
}

pub fn run(app: &tauri::AppHandle, args: Vec<String>) -> Result<CommandResult, String> {
    let core = core_dir(app)?;
    let root = resource_root(app)?;
    validate_args(&args, &core, &root)?;
    let cli = core.join(if cfg!(windows) {
        "easytier-cli.exe"
    } else {
        "easytier-cli"
    });
    let verified_cli = crate::kernel_manifest::open_verified_exe(
        &cli,
        crate::kernel_manifest::CoreFile::Cli,
        &core,
    )?;
    let verified_core = service_core_path(&args)
        .map(|path| {
            crate::kernel_manifest::open_verified_exe(
                path,
                crate::kernel_manifest::CoreFile::Core,
                &core,
            )
        })
        .transpose()?;
    // 官方 CLI 在 Windows 创建的是原生 SCM 服务，安装/启动/停止/卸载均由 CLI 直接完成；
    // 不再尝试改写为 NSSM 启动器（nssm get/set 对原生服务无效）。
    let result = run_program(verified_cli.path(), &args);
    drop(verified_cli);
    drop(verified_core);
    result
}

struct ServiceInstall<'a> {
    core_path: &'a str,
    work_dir: &'a str,
    core_args: &'a [String],
}


fn parse_service_install(args: &[String]) -> Result<ServiceInstall<'_>, String> {
    if args.first().map(String::as_str) != Some("service") {
        return Err("不是 service 安装命令".into());
    }
    let mut index = 1;
    let mut name = None;
    if args.get(index).map(String::as_str) == Some("-n") {
        name = Some(args.get(index + 1).ok_or("缺少服务名")?.as_str());
        validate_service_name(name.unwrap())?;
        index += 2;
    }
    // 未具名的历史服务可以继续 status/stop/uninstall，但新安装必须明确重配置目标。
    if args.get(index).map(String::as_str) != Some("install") {
        return Err("不是 service install 命令".into());
    }
    name.ok_or("service install 必须显式指定 -n 服务名")?;
    index += 1;

    let mut seen = std::collections::HashSet::new();
    let mut core_path = None;
    let mut work_dir = None;
    let mut disable_autostart = None;
    let mut core_args = None;
    while index < args.len() {
        let option = args[index].as_str();
        if !seen.insert(option) {
            return Err(format!("service install 重复选项: {option}"));
        }
        match option {
            "--core-args" | "--" => {
                core_args = Some(&args[index + 1..]);
                break;
            }
            "--description"
            | "--display-name"
            | "--disable-autostart"
            | "--core-path"
            | "--service-work-dir" => {
                let value = args
                    .get(index + 1)
                    .ok_or_else(|| format!("缺少 {option} 值"))?;
                match option {
                    "--description" | "--display-name" => validate_text(value)?,
                    "--core-path" | "--service-work-dir" => validate_text(value)?,
                    "--disable-autostart" => disable_autostart = Some(value.as_str()),
                    _ => unreachable!(),
                }
                if option == "--core-path" {
                    core_path = Some(value.as_str());
                } else if option == "--service-work-dir" {
                    work_dir = Some(value.as_str());
                }
                index += 2;
            }
            other => return Err(format!("service install 不允许的选项: {other}")),
        }
    }
    if !matches!(disable_autostart, Some("true") | Some("false")) {
        return Err("service install 必须显式传 --disable-autostart true 或 false".into());
    }
    let core_args = core_args.ok_or("service install 缺少 core 参数")?;
    validate_core_args(core_args)?;
    Ok(ServiceInstall {
        core_path: core_path.ok_or("service install 缺少 --core-path")?,
        work_dir: work_dir.ok_or("service install 缺少 --service-work-dir")?,
        core_args,
    })
}

fn service_core_path(args: &[String]) -> Option<&Path> {
    parse_service_install(args)
        .ok()
        .map(|install| Path::new(install.core_path))
}

fn serialized_service_parameters(args: &[String]) -> Result<String, String> {
    let value = args
        .iter()
        .map(|arg| quote_windows_arg(arg))
        .collect::<Vec<_>>()
        .join(" ");
    if value.len() > 8192 {
        return Err("服务内核参数序列化后过长".into());
    }
    Ok(value)
}

/// 按 Windows CommandLineToArgvW / CRT 规则引用参数，保留引号与末尾反斜杠。
fn quote_windows_arg(value: &str) -> String {
    if !value.is_empty() && !value.chars().any(|ch| ch.is_whitespace() || ch == '"') {
        return value.to_string();
    }
    let mut quoted = String::from("\"");
    let mut backslashes = 0usize;
    for ch in value.chars() {
        if ch == '\\' {
            backslashes += 1;
            continue;
        }
        if ch == '"' {
            for _ in 0..backslashes * 2 + 1 {
                quoted.push('\\');
            }
            quoted.push('"');
        } else {
            for _ in 0..backslashes {
                quoted.push('\\');
            }
            quoted.push(ch);
        }
        backslashes = 0;
    }
    for _ in 0..backslashes * 2 {
        quoted.push('\\');
    }
    quoted.push('"');
    quoted
}

fn validate_args(args: &[String], core: &Path, root: &Path) -> Result<(), String> {
    if args.len() == 1 && args[0] == "-V" {
        return Ok(());
    }
    if args.len() == 5
        && args[0] == "-p"
        && args[2] == "--output"
        && args[3] == "json"
        && matches!(args[4].as_str(), "node" | "peer")
    {
        return validate_portal(&args[1]);
    }
    if args.first().map(String::as_str) == Some("service") {
        return validate_service(args, core, root);
    }
    Err("easytier-cli 不允许的参数组合".into())
}

fn validate_service(args: &[String], core: &Path, root: &Path) -> Result<(), String> {
    if args.first().map(String::as_str) != Some("service") {
        return Err("不是 service 命令".into());
    }
    let mut index = 1;
    if args.get(index).map(String::as_str) == Some("-n") {
        let name = args.get(index + 1).ok_or("缺少服务名")?;
        validate_service_name(name)?;
        index += 2;
    }
    let action = args.get(index).map(String::as_str).ok_or("缺少服务动作")?;
    index += 1;
    match action {
        "status" | "stop" | "uninstall" => {
            if index != args.len() {
                return Err(format!("service {action} 不接受额外参数"));
            }
            Ok(())
        }
        "start" => {
            if index != args.len() {
                return Err("service start 不接受额外参数".into());
            }
            Ok(())
        }
        "install" => {
            let install = parse_service_install(args)?;
            if !is_core_path(Path::new(install.core_path), core) {
                return Err("--core-path 必须是直属 resource/core/easytier-core".into());
            }
            if !is_under(Path::new(install.work_dir), root) {
                return Err("--service-work-dir 必须位于应用资源目录".into());
            }
            let mut parameters = vec![crate::service_launcher::SERVICE_CORE_ARG.to_string()];
            parameters.extend_from_slice(install.core_args);
            serialized_service_parameters(&parameters)?;
            Ok(())
        }
        _ => Err(format!("service 不允许的动作: {action}")),
    }
}

fn validate_core_args(args: &[String]) -> Result<(), String> {
    if args.is_empty() || args.len() > 200 {
        return Err("core 参数数量不正确".into());
    }
    for value in args {
        if value.len() > 4096
            || value
                .chars()
                .any(|ch| ch == '\0' || ch == '\n' || ch == '\r')
        {
            return Err("core 参数过长或含有非法字符".into());
        }
    }
    Ok(())
}

fn validate_service_name(name: &str) -> Result<(), String> {
    if name.is_empty()
        || name.len() > 200
        || name.chars().any(|ch| {
            // 服务名会拼入 WQL 过滤器与注册表路径，须同时拒绝引号与通配符
            ch == '\0'
                || ch == '\n'
                || ch == '\r'
                || ch == '"'
                || ch == '/'
                || ch == '\\'
                || ch == '\''
                || ch == '*'
                || ch == '?'
                || ch == '['
                || ch == ']'
        })
    {
        return Err("非法的服务名".into());
    }
    Ok(())
}

fn validate_text(value: &str) -> Result<(), String> {
    if value.is_empty()
        || value.len() > 2048
        || value
            .chars()
            .any(|ch| ch == '\0' || ch == '\n' || ch == '\r')
    {
        return Err("非法的文本参数".into());
    }
    Ok(())
}

fn validate_portal(portal: &str) -> Result<(), String> {
    let (host, port) = portal.rsplit_once(':').ok_or("RPC 地址缺少端口")?;
    if host != "localhost" {
        validate_ipv4(host)?;
    }
    let port: u16 = port.parse().map_err(|_| "RPC 端口非法")?;
    if port == 0 {
        return Err("RPC 端口非法".into());
    }
    Ok(())
}
