//! NSSM 服务管理：校验固定 NSSM 与内核，并把 SCM 可执行路径统一改写为 LightTier 安全入口。

use std::collections::HashMap;
use std::fmt::Write as _;
use std::fs::{File, OpenOptions};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use sha2::{Digest, Sha256};

use crate::service_launcher::SERVICE_CORE_ARG;

use super::exec::{is_core_path, is_under, normalize_path, resource_root, CommandResult};

const ALLOWED_SET_KEYS: &[&str] = &[
    "Application",
    "AppParameters",
    "AppDirectory",
    "AppExit",
    "Description",
    "DisplayName",
    "ObjectName",
    "Start",
    "Type",
];

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn dirs() -> (PathBuf, PathBuf) {
        let root = PathBuf::from("C:/res");
        (root.join("resource/core"), root)
    }

    #[test]
    fn allows_read_lifecycle_and_set_whitelist() {
        let (core, root) = dirs();
        assert!(validate_args(&args(["status", "easytier-测试"]), &core, &root).is_ok());
        assert!(validate_args(
            &args([
                "set",
                "easytier-测试",
                "AppParameters",
                "--config-file,a.toml"
            ]),
            &core,
            &root
        )
        .is_ok());
        assert!(validate_args(&args(["remove", "easytier-测试", "confirm"]), &core, &root).is_ok());
        assert!(
            validate_args(&args(["get", "easytier-测试", "Application"]), &core, &root).is_err()
        );
        assert!(validate_args(
            &args(["get", "easytier-测试", "AppParameters"]),
            &core,
            &root
        )
        .is_err());
    }

    #[test]
    fn allows_core_application_update_and_rejects_bad_values() {
        let (core, root) = dirs();
        assert!(validate_args(
            &args([
                "set",
                "easytier-测试",
                "Application",
                "C:/res/resource/core/easytier-core.exe"
            ]),
            &core,
            &root
        )
        .is_ok());
        assert!(validate_args(
            &args(["set", "easytier-测试", "Application", "C:/evil.exe"]),
            &core,
            &root
        )
        .is_err());
        assert!(validate_args(
            &args(["set", "easytier-测试", "Start", "SERVICE_BAD"]),
            &core,
            &root
        )
        .is_err());
        assert!(validate_args(&args(["remove", "easytier-测试"]), &core, &root).is_err());
    }

    #[test]
    fn rejects_paths_outside_core_and_resource() {
        let (core, root) = dirs();
        assert!(validate_args(
            &args(["install", "easytier-测试", "C:/evil/easytier-core.exe"]),
            &core,
            &root
        )
        .is_err());
        assert!(validate_args(
            &args(["set", "easytier-测试", "AppDirectory", "C:/Windows"]),
            &core,
            &root
        )
        .is_err());
    }

    #[test]
    fn rewrites_core_application_intent_to_lighttier_launcher() {
        let launcher = Path::new("C:/Program Files/LightTier/lighttier.exe");
        let core = "C:/res/resource/core/easytier-core.exe";
        assert_eq!(
            rewrite_args(&args(["install", "easytier-测试", core]), launcher),
            args([
                "install",
                "easytier-测试",
                "C:/Program Files/LightTier/lighttier.exe"
            ])
        );
        assert_eq!(
            rewrite_args(
                &args(["set", "easytier-测试", "Application", core]),
                launcher
            ),
            args([
                "set",
                "easytier-测试",
                "Application",
                "C:/Program Files/LightTier/lighttier.exe"
            ])
        );
    }

    #[test]
    fn prefixes_service_parameters_idempotently_without_changing_core_args() {
        let launcher = Path::new("C:/LightTier/lighttier.exe");
        let core_args = "--config-file \"C:/res/a.toml\" --rpc-portal 127.0.0.1:15888";
        let expected = format!("--lighttier-service-core {core_args}");
        let input = args(["set", "easytier-a", "AppParameters", core_args]);
        let rewritten = rewrite_args(&input, launcher);
        assert_eq!(rewritten[3], expected);
        assert_eq!(rewrite_args(&rewritten, launcher), rewritten);
        assert_eq!(strip_service_prefix(&expected), Some(core_args));
        assert_eq!(strip_service_prefix(core_args), None);
        assert_eq!(
            strip_service_prefix("--lighttier-service-core-extra --x"),
            None
        );
        assert_eq!(strip_service_prefix("--lighttier-service-core"), Some(""));
    }

    #[test]
    fn service_prefix_uses_only_windows_ascii_separator_boundaries() {
        let flag = SERVICE_CORE_ARG;
        assert_eq!(strip_service_prefix(&format!("{flag} --x")), Some("--x"));
        assert_eq!(strip_service_prefix(&format!("{flag}\t--x")), Some("--x"));
        assert_eq!(strip_service_prefix(&format!("{flag} \t --x")), Some("--x"));
        for separator in ['\u{00a0}', '\u{2003}', '\u{2028}', '\u{000b}', '\u{000c}'] {
            let value = format!("{flag}{separator}--x");
            assert_eq!(
                strip_service_prefix(&value),
                None,
                "separator {separator:?}"
            );
        }
    }

    #[test]
    fn migration_repairs_unicode_separator_instead_of_opening_gui() {
        let core = Path::new("C:/res/resource/core");
        let launcher = Path::new("C:/Program Files/LightTier/lighttier.exe");
        for separator in ['\u{00a0}', '\u{2003}'] {
            let parameters = format!("{SERVICE_CORE_ARG}{separator}--config-file a.toml");
            let steps = build_launcher_migration(
                "easytier-a",
                "C:/Program Files/LightTier/lighttier.exe",
                &parameters,
                core,
                launcher,
            )
            .unwrap()
            .unwrap();
            assert_eq!(
                steps,
                vec![args([
                    "set",
                    "easytier-a",
                    "AppParameters",
                    &format!("{SERVICE_CORE_ARG} {parameters}"),
                ])]
            );
        }
    }

    #[test]
    fn launcher_dispatch_keeps_os_argv_token_semantics() {
        let flag = SERVICE_CORE_ARG.to_string();
        assert_eq!(
            crate::service_launcher::parse_service_args(&[
                format!("{flag}\u{00a0}--x"),
                "--y".into(),
            ]),
            None
        );
        assert_eq!(
            crate::service_launcher::parse_service_args(&[flag.clone(), "--x".into()]),
            Some(["--x".to_string()].as_slice())
        );
    }

    #[test]
    fn rewrite_preserves_unrelated_steps_and_order() {
        let input = args(["set", "easytier-a", "AppDirectory", "C:/res/resource"]);
        assert_eq!(
            rewrite_args(&input, Path::new("C:/LightTier/lighttier.exe")),
            input
        );
    }

    #[test]
    fn start_and_internal_launcher_updates_verify_the_fixed_current_core() {
        let (core, root) = dirs();
        let launcher = Path::new("C:/Program Files/LightTier/lighttier.exe");
        let (_, intent) =
            validated_core_intent(&args(["start", "easytier-a"]), &core, &root, launcher).unwrap();
        assert_eq!(intent, Some(core_executable(&core)));

        let (_, intent) = validated_core_intent(
            &args([
                "set",
                "easytier-a",
                "Application",
                "C:/Program Files/LightTier/lighttier.exe",
            ]),
            &core,
            &root,
            launcher,
        )
        .unwrap();
        assert_eq!(intent, Some(launcher.to_path_buf()));
        assert!(validated_core_intent(
            &args(["set", "easytier-a", "Application", "C:/evil.exe"]),
            &core,
            &root,
            launcher,
        )
        .is_err());
    }

    #[test]
    fn migrates_only_allowed_direct_core_application_before_start() {
        let core = Path::new("C:/res/resource/core");
        let launcher = Path::new("C:/Program Files/LightTier/lighttier.exe");
        let steps = build_launcher_migration(
            "easytier-a",
            "C:/res/resource/core/easytier-core.exe",
            "--config-file \"C:/res/a.toml\"",
            core,
            launcher,
        )
        .unwrap()
        .unwrap();
        assert_eq!(
            steps,
            vec![
                args([
                    "set",
                    "easytier-a",
                    "AppParameters",
                    "--lighttier-service-core --config-file \"C:/res/a.toml\""
                ]),
                args([
                    "set",
                    "easytier-a",
                    "Application",
                    "C:/Program Files/LightTier/lighttier.exe"
                ]),
            ]
        );
    }

    #[test]
    fn migration_accepts_quoted_application_and_never_duplicates_launcher_prefix() {
        let core = Path::new("C:/res/resource/core");
        let launcher = Path::new("C:/Program Files/LightTier/lighttier.exe");
        let parameters = "--lighttier-service-core --config-file a.toml";
        let steps = build_launcher_migration(
            "easytier-a",
            "\"C:/res/resource/core/easytier-core.exe\"",
            parameters,
            core,
            launcher,
        )
        .unwrap()
        .unwrap();
        assert_eq!(steps[0][3], parameters);
        assert_eq!(
            build_launcher_migration(
                "easytier-a",
                "\"C:/Program Files/LightTier/lighttier.exe\"",
                parameters,
                core,
                launcher,
            )
            .unwrap(),
            None
        );
    }

    #[test]
    fn migration_rejects_untrusted_or_malformed_get_output() {
        let core = Path::new("C:/res/resource/core");
        let launcher = Path::new("C:/Program Files/LightTier/lighttier.exe");
        for application in [
            "C:/evil/easytier-core.exe",
            "C:/res/resource/core/nested/easytier-core.exe",
            "C:/res/resource/core/../evil/easytier-core.exe",
            "C:/res/resource/core/easytier-core.exe/extra",
            "C:/res/resource/core/not-core.exe",
            "relative/easytier-core.exe",
            "\"C:/res/resource/core/easytier-core.exe\" trailing",
            "",
        ] {
            assert!(
                build_launcher_migration("easytier-a", application, "", core, launcher).is_err(),
                "unexpectedly accepted {application}"
            );
        }
        assert!(build_launcher_migration(
            "easytier-a",
            "C:/res/resource/core/easytier-core.exe",
            "--x\nstarted",
            core,
            launcher,
        )
        .is_err());
    }

    #[test]
    fn migration_allows_empty_parameters_but_rejects_oversized_output() {
        let core = Path::new("C:/res/resource/core");
        let launcher = Path::new("C:/LightTier/lighttier.exe");
        let steps = build_launcher_migration(
            "easytier-a",
            "C:/res/resource/core/easytier-core.exe",
            "",
            core,
            launcher,
        )
        .unwrap()
        .unwrap();
        assert_eq!(steps[0][3], SERVICE_CORE_ARG);
        assert!(build_launcher_migration(
            "easytier-a",
            "C:/res/resource/core/easytier-core.exe",
            &"x".repeat(8193),
            core,
            launcher,
        )
        .is_err());
    }

    #[test]
    fn start_migration_fails_closed_before_start_on_get_or_set_failure() {
        let core = Path::new("C:/res/resource/core");
        let launcher = Path::new("C:/Program Files/LightTier/lighttier.exe");
        let start = args(["start", "easytier-a"]);
        let application = "C:/res/resource/core/easytier-core.exe";

        for failure_index in 0..4 {
            for failure_code in [Some(5), None] {
                let mut called = Vec::new();
                let error = run_start_sequence(&start, core, launcher, |step| {
                    called.push(step.to_vec());
                    Ok(CommandResult {
                        code: if called.len() - 1 == failure_index {
                            failure_code
                        } else {
                            Some(0)
                        },
                        stdout: if step[0] == "get" && step[2] == "Application" {
                            application.into()
                        } else {
                            "--config-file a.toml".into()
                        },
                        stderr: "rejected".into(),
                    })
                })
                .unwrap_err();
                assert!(error.contains("SCM"), "{error}");
                assert_eq!(called.len(), [1, 2, 5, 8][failure_index]);
                assert!(called.iter().all(|step| step[0] != "start"));
            }
        }
    }

    #[test]
    fn start_migration_stops_before_start_when_nssm_spawn_fails() {
        let core = Path::new("C:/res/resource/core");
        let launcher = Path::new("C:/Program Files/LightTier/lighttier.exe");
        let start = args(["start", "easytier-a"]);
        for failure_index in 0..4 {
            let mut called = Vec::new();
            let error = run_start_sequence(&start, core, launcher, |step| {
                called.push(step.to_vec());
                if called.len() - 1 == failure_index {
                    Err("spawn failed".into())
                } else {
                    Ok(CommandResult {
                        code: Some(0),
                        stdout: if step.get(2).map(String::as_str) == Some("Application") {
                            "C:/res/resource/core/easytier-core.exe".into()
                        } else {
                            "--config-file a.toml".into()
                        },
                        stderr: String::new(),
                    })
                }
            })
            .unwrap_err();
            assert!(error.contains("spawn failed"), "{error}");
            assert_eq!(called.len(), [1, 2, 5, 8][failure_index]);
            assert!(called.iter().all(|step| step[0] != "start"));
        }
    }

    #[test]
    fn second_migration_set_failure_restores_attempted_keys_in_reverse_and_verifies() {
        let core = Path::new("C:/res/resource/core");
        let launcher = Path::new("C:/Program Files/LightTier/lighttier.exe");
        let original_application = "C:/res/resource/core/easytier-core.exe";
        let original_parameters = "--config-file a.toml  ";
        let mut values = [
            ("Application", original_application.to_string()),
            ("AppParameters", original_parameters.to_string()),
        ];
        let mut called = Vec::new();
        let error = run_start_sequence(&args(["start", "easytier-a"]), core, launcher, |step| {
            called.push(step.to_vec());
            let key = step[2].as_str();
            let index = values.iter().position(|(name, _)| *name == key).unwrap();
            match step[0].as_str() {
                "get" => Ok(CommandResult {
                    code: Some(0),
                    stdout: values[index].1.clone(),
                    stderr: String::new(),
                }),
                "set" => {
                    // 模拟失败写入也可能已改变 SCM 值，因此失败键也必须进入恢复。
                    values[index].1 = step[3].clone();
                    Ok(CommandResult {
                        code: Some(if step[3] == launcher.to_string_lossy() {
                            5
                        } else {
                            0
                        }),
                        stdout: String::new(),
                        stderr: "set rejected".into(),
                    })
                }
                _ => panic!("失败迁移不得调用 start"),
            }
        })
        .unwrap_err();

        assert!(
            error.contains("Application") && error.contains("SCM"),
            "{error}"
        );
        assert_eq!(
            called,
            vec![
                args(["get", "easytier-a", "Application"]),
                args(["get", "easytier-a", "AppParameters"]),
                args([
                    "set",
                    "easytier-a",
                    "AppParameters",
                    "--lighttier-service-core --config-file a.toml  ",
                ]),
                args([
                    "set",
                    "easytier-a",
                    "Application",
                    "C:/Program Files/LightTier/lighttier.exe",
                ]),
                args(["set", "easytier-a", "Application", original_application]),
                args(["get", "easytier-a", "Application"]),
                args(["set", "easytier-a", "AppParameters", original_parameters]),
                args(["get", "easytier-a", "AppParameters"]),
            ]
        );
        assert_eq!(values[0].1, original_application);
        assert_eq!(values[1].1, original_parameters);
    }

    #[test]
    fn start_spawn_failure_restores_direct_core_values_in_reverse_and_verifies() {
        let core = Path::new("C:/res/resource/core");
        let launcher = Path::new("C:/Program Files/LightTier/lighttier.exe");
        let original_application = "C:/res/resource/core/easytier-core.exe";
        let original_parameters = "--config-file a.toml  ";
        let mut values = [
            ("Application", original_application.to_string()),
            ("AppParameters", original_parameters.to_string()),
        ];
        let mut called = Vec::new();
        let error = run_start_sequence(&args(["start", "easytier-a"]), core, launcher, |step| {
            called.push(step.to_vec());
            let key = step.get(2).map(String::as_str).unwrap_or_default();
            let index = values.iter().position(|(name, _)| *name == key);
            match step[0].as_str() {
                "get" => Ok(CommandResult {
                    code: Some(0),
                    stdout: values[index.unwrap()].1.clone(),
                    stderr: String::new(),
                }),
                "set" => {
                    let index = index.unwrap();
                    values[index].1 = step[3].clone();
                    Ok(CommandResult {
                        code: Some(0),
                        stdout: String::new(),
                        stderr: String::new(),
                    })
                }
                "start" => Err("spawn failed".into()),
                _ => unreachable!(),
            }
        })
        .unwrap_err();

        assert!(error.contains("spawn failed"), "{error}");
        assert_eq!(
            called,
            vec![
                args(["get", "easytier-a", "Application"]),
                args(["get", "easytier-a", "AppParameters"]),
                args([
                    "set",
                    "easytier-a",
                    "AppParameters",
                    "--lighttier-service-core --config-file a.toml  ",
                ]),
                args([
                    "set",
                    "easytier-a",
                    "Application",
                    "C:/Program Files/LightTier/lighttier.exe",
                ]),
                args(["start", "easytier-a"]),
                args(["set", "easytier-a", "Application", original_application]),
                args(["get", "easytier-a", "Application"]),
                args(["set", "easytier-a", "AppParameters", original_parameters]),
                args(["get", "easytier-a", "AppParameters"]),
            ]
        );
        assert_eq!(values[0].1, original_application);
        assert_eq!(values[1].1, original_parameters);
    }

    #[test]
    fn rollback_write_failure_is_explicit_and_other_keys_are_still_restored() {
        let core = Path::new("C:/res/resource/core");
        let launcher = Path::new("C:/Program Files/LightTier/lighttier.exe");
        let original_application = "C:/res/resource/core/easytier-core.exe";
        let original_parameters = "--config-file a.toml";
        let mut called = Vec::new();
        let error = run_start_sequence(&args(["start", "easytier-a"]), core, launcher, |step| {
            called.push(step.to_vec());
            if step[0] == "start" {
                return Err("spawn failed".into());
            }
            let restoring_application =
                step[0] == "set" && step[2] == "Application" && step[3] == original_application;
            Ok(CommandResult {
                code: if restoring_application {
                    Some(5)
                } else {
                    Some(0)
                },
                stdout: match step.get(2).map(String::as_str) {
                    Some("Application") => original_application.into(),
                    Some("AppParameters") => original_parameters.into(),
                    _ => String::new(),
                },
                stderr: if restoring_application {
                    "access denied".into()
                } else {
                    String::new()
                },
            })
        })
        .unwrap_err();

        assert!(error.contains("spawn failed"), "{error}");
        assert!(error.contains("迁移回滚失败"), "{error}");
        assert!(error.contains("Application 写回失败"), "{error}");
        assert_eq!(called.iter().filter(|step| step[0] == "start").count(), 1);
        assert!(called.contains(&args([
            "set",
            "easytier-a",
            "AppParameters",
            original_parameters,
        ])));
        assert!(called.contains(&args(["get", "easytier-a", "AppParameters"])));
    }

    #[test]
    fn rollback_readback_mismatch_is_an_error_not_success() {
        let core = Path::new("C:/res/resource/core");
        let launcher = Path::new("C:/Program Files/LightTier/lighttier.exe");
        let mut gets = 0;
        let error = run_start_sequence(&args(["start", "easytier-a"]), core, launcher, |step| {
            if step[0] == "start" {
                return Err("spawn failed".into());
            }
            if step[0] == "get" && step[2] == "AppParameters" {
                gets += 1;
            }
            Ok(CommandResult {
                code: Some(0),
                stdout: match step.get(2).map(String::as_str) {
                    Some("Application") => "C:/Program Files/LightTier/lighttier.exe".into(),
                    Some("AppParameters") if gets == 1 => String::new(),
                    Some("AppParameters") => "unexpected value".into(),
                    _ => String::new(),
                },
                stderr: String::new(),
            })
        })
        .unwrap_err();
        assert!(error.contains("迁移回滚失败"), "{error}");
        assert!(error.contains("AppParameters 回读不一致"), "{error}");
    }

    #[test]
    fn start_migration_runs_get_set_before_start_and_skips_sets_for_launcher() {
        let core = Path::new("C:/res/resource/core");
        let launcher = Path::new("C:/Program Files/LightTier/lighttier.exe");
        let start = args(["start", "easytier-a"]);
        let mut called = Vec::new();
        let result = run_start_sequence(&start, core, launcher, |step| {
            called.push(step.to_vec());
            Ok(CommandResult {
                code: Some(0),
                stdout: match step.get(2).map(String::as_str) {
                    Some("Application") => "C:/res/resource/core/easytier-core.exe".into(),
                    Some("AppParameters") => "--config-file a.toml".into(),
                    _ => String::new(),
                },
                stderr: String::new(),
            })
        })
        .unwrap();
        assert_eq!(result.code, Some(0));
        assert_eq!(called[0], args(["get", "easytier-a", "Application"]));
        assert_eq!(called[1], args(["get", "easytier-a", "AppParameters"]));
        assert_eq!(called[2][0], "set");
        assert_eq!(called[2][2], "AppParameters");
        assert_eq!(called[3][0], "set");
        assert_eq!(called[3][2], "Application");
        assert_eq!(called[4], start);

        called.clear();
        run_start_sequence(&start, core, launcher, |step| {
            called.push(step.to_vec());
            Ok(CommandResult {
                code: Some(0),
                stdout: if step.get(2).map(String::as_str) == Some("Application") {
                    "C:/Program Files/LightTier/lighttier.exe".into()
                } else {
                    "--lighttier-service-core --config-file a.toml".into()
                },
                stderr: String::new(),
            })
        })
        .unwrap();
        assert_eq!(
            called,
            vec![
                args(["get", "easytier-a", "Application"]),
                args(["get", "easytier-a", "AppParameters"]),
                start,
            ]
        );
    }

    #[test]
    fn launcher_without_service_flag_is_repaired_before_start() {
        let core = Path::new("C:/res/resource/core");
        let launcher = Path::new("C:/Program Files/LightTier/lighttier.exe");
        let start = args(["start", "easytier-a"]);
        let mut called = Vec::new();
        run_start_sequence(&start, core, launcher, |step| {
            called.push(step.to_vec());
            Ok(CommandResult {
                code: Some(0),
                stdout: match step.get(2).map(String::as_str) {
                    Some("Application") => "\"C:/Program Files/LightTier/lighttier.exe\"".into(),
                    Some("AppParameters") => "--config-file a.toml".into(),
                    _ => String::new(),
                },
                stderr: String::new(),
            })
        })
        .unwrap();
        assert_eq!(
            called,
            vec![
                args(["get", "easytier-a", "Application"]),
                args(["get", "easytier-a", "AppParameters"]),
                args([
                    "set",
                    "easytier-a",
                    "AppParameters",
                    "--lighttier-service-core --config-file a.toml"
                ]),
                start,
            ]
        );
    }

    #[test]
    fn launcher_parameter_repair_failure_prevents_gui_start() {
        let core = Path::new("C:/res/resource/core");
        let launcher = Path::new("C:/Program Files/LightTier/lighttier.exe");
        let start = args(["start", "easytier-a"]);
        let mut called = Vec::new();
        let error = run_start_sequence(&start, core, launcher, |step| {
            called.push(step.to_vec());
            Ok(CommandResult {
                code: if step[0] == "set" { Some(5) } else { Some(0) },
                stdout: match step.get(2).map(String::as_str) {
                    Some("Application") => "C:/Program Files/LightTier/lighttier.exe".into(),
                    Some("AppParameters") => String::new(),
                    _ => String::new(),
                },
                stderr: "rejected".into(),
            })
        })
        .unwrap_err();
        assert!(error.contains("SCM"), "{error}");
        assert_eq!(called.len(), 4);
        assert_eq!(called[2][0], "set");
        assert_eq!(called[3], args(["set", "easytier-a", "AppParameters", ""]));
        assert!(called.iter().all(|step| step[0] != "start"));
    }

    #[test]
    fn install_snapshot_covers_every_writable_scm_key_and_preserves_raw_values() {
        let mut called = Vec::new();
        let result = run_service_snapshot("easytier-a", |step| {
            called.push(step.to_vec());
            Ok(CommandResult {
                code: Some(0),
                stdout: match step[2].as_str() {
                    "Application" => "\"C:/res/core/easytier-core.exe\"".into(),
                    "AppParameters" => "--config-file a.toml  ".into(),
                    "AppDirectory" => "C:/res".into(),
                    "AppExit" => "Default 1500 Restart 5000".into(),
                    "Description" => String::new(),
                    "DisplayName" => "LightTier A".into(),
                    "ObjectName" => ".\\svc password with spaces".into(),
                    "Start" => "SERVICE_DEMAND_START".into(),
                    "Type" => "SERVICE_WIN32_OWN_PROCESS".into(),
                    _ => unreachable!(),
                },
                stderr: String::new(),
            })
        })
        .unwrap();
        let snapshot: serde_json::Value = serde_json::from_str(&result.stdout).unwrap();
        assert_eq!(
            snapshot,
            serde_json::json!({
                "Application": ["\"C:/res/core/easytier-core.exe\""],
                "AppParameters": ["--config-file a.toml  "],
                "AppDirectory": ["C:/res"],
                "AppExit": ["Default", "1500", "Restart", "5000"],
                "Description": [""],
                "DisplayName": ["LightTier A"],
                "ObjectName": [".\\svc", "password with spaces"],
                "Start": ["SERVICE_DEMAND_START"],
                "Type": ["SERVICE_WIN32_OWN_PROCESS"],
            })
        );
        assert_eq!(called.len(), ALLOWED_SET_KEYS.len());
        assert!(called.iter().all(|step| step[0] == "get"));
    }

    #[test]
    fn install_snapshot_fails_closed_when_object_name_cannot_be_read() {
        let mut called = Vec::new();
        let error = run_service_snapshot("easytier-a", |step| {
            called.push(step.to_vec());
            Ok(CommandResult {
                code: if step[2] == "ObjectName" {
                    Some(5)
                } else {
                    Some(0)
                },
                stdout: "value".into(),
                stderr: "access denied".into(),
            })
        })
        .unwrap_err();
        assert!(
            error.contains("ObjectName") && error.contains("access denied"),
            "{error}"
        );
        assert_eq!(called.last().unwrap()[2], "ObjectName");
    }

    #[test]
    fn install_restore_accepts_snapshot_arities_without_rewriting_application() {
        for key in ALLOWED_SET_KEYS {
            assert!(validate_snapshot_key(key).is_ok(), "{key}");
        }
        assert!(validate_restore_args(&args([
            "restore",
            "easytier-a",
            "Application",
            "C:/old/easytier-core.exe",
        ]))
        .is_ok());
        assert!(
            validate_restore_args(&args(["restore", "easytier-a", "AppParameters", "",])).is_ok()
        );
        assert!(validate_restore_args(&args([
            "restore",
            "easytier-a",
            "ObjectName",
            ".\\svc",
            "password with spaces",
        ]))
        .is_ok());
        assert!(validate_restore_args(&args([
            "restore",
            "easytier-a",
            "AppExit",
            "Default",
            "1500",
            "Restart",
            "5000",
        ]))
        .is_ok());
        assert!(
            validate_restore_args(&args(["restore", "easytier-a", "Description", "a", "b",]))
                .is_err()
        );
        assert!(validate_restore_args(&args([
            "restore",
            "easytier-a",
            "ObjectName",
            "LocalSystem",
            "unexpected",
        ]))
        .is_err());
        assert!(validate_restore_args(&args([
            "restore",
            "easytier-a",
            "AppParameters",
            "bad\nvalue",
        ]))
        .is_err());
    }

    #[test]
    fn install_restore_requires_the_exact_prior_snapshot_value() {
        let service = "easytier-restore-snapshot-test";
        let key = "Application";
        let original = vec!["C:/old/easytier-core.exe".to_string()];
        assert!(validate_restore_snapshot(service, key, &original).is_err());
        remember_service_snapshot(service, key, &original);
        assert!(validate_restore_snapshot(service, key, &original).is_ok());
        assert!(
            validate_restore_snapshot(service, key, &["C:/attacker/easytier-core.exe".into()],)
                .is_err()
        );
        assert!(validate_restore_snapshot(service, "AppParameters", &original,).is_err());
    }

    #[test]
    fn raw_nssm_reads_preserve_parameter_spaces_and_allow_empty_restore_values() {
        assert_eq!(
            decode_nssm_stdout(b"--config-file a.toml  \r\n"),
            "--config-file a.toml  "
        );
        assert_eq!(decode_nssm_stdout(b"\r\n"), "");
    }

    #[test]
    fn nssm_must_be_directly_inside_resource() {
        let source =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../../src-tauri/resource/nssm.exe");
        let root =
            std::env::temp_dir().join(format!("lighttier-nssm-nested-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("resource/nested")).unwrap();
        std::fs::copy(source, root.join("resource/nested/nssm.exe")).unwrap();
        assert!(open_verified_nssm(&root).is_err());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn start_revalidates_core_before_executing_nssm() {
        let source =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../../src-tauri/resource/nssm.exe");
        let root =
            std::env::temp_dir().join(format!("lighttier-nssm-start-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("resource/core")).unwrap();
        std::fs::copy(source, root.join("resource/nssm.exe")).unwrap();
        let error = run_nssm_at(
            &root,
            &args(["start", "easytier-a"]),
            &root.join("resource/core"),
            Path::new("C:/LightTier/lighttier.exe"),
        )
        .unwrap_err();
        assert!(error.contains("无法解析内核文件"), "{error}");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn bundled_nssm_matches_the_pinned_hash() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../src-tauri");
        assert!(open_verified_nssm(&root).is_ok());
    }

    #[test]
    fn tampered_nssm_is_rejected_before_execution() {
        let root =
            std::env::temp_dir().join(format!("lighttier-nssm-tampered-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("resource")).unwrap();
        std::fs::write(root.join("resource/nssm.exe"), b"MZ tampered").unwrap();

        let error = run_nssm_at(
            &root,
            &args(["status", "easytier-a"]),
            &root.join("resource/core"),
            Path::new("C:/LightTier/lighttier.exe"),
        )
        .unwrap_err();
        assert!(
            error.contains("NSSM") && error.contains("校验失败"),
            "{error}"
        );
        let _ = std::fs::remove_dir_all(&root);
    }

    #[cfg(windows)]
    #[test]
    fn verified_nssm_handle_blocks_write_and_delete_until_released() {
        use std::fs::OpenOptions;
        use std::os::windows::fs::OpenOptionsExt;

        let source =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../../src-tauri/resource/nssm.exe");
        let root =
            std::env::temp_dir().join(format!("lighttier-nssm-share-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("resource")).unwrap();
        let path = root.join("resource/nssm.exe");
        std::fs::write(&path, std::fs::read(source).unwrap()).unwrap();

        let verified = open_verified_nssm(&root).unwrap();
        assert!(OpenOptions::new()
            .write(true)
            .share_mode(0x0000_0001)
            .open(&path)
            .is_err());
        assert!(std::fs::remove_file(&path).is_err());
        drop(verified);
        std::fs::remove_file(&path).unwrap();
        let _ = std::fs::remove_dir_all(&root);
    }

    fn args<'a>(items: impl IntoIterator<Item = &'a str>) -> Vec<String> {
        items.into_iter().map(|item| item.to_string()).collect()
    }

    #[test]
    fn classifies_cli_exit_codes_by_action() {
        assert_eq!(classify_failure("status", Some(0)), "ok");
        assert_eq!(classify_failure("statuscode", Some(4)), "ok");
        assert_eq!(
            classify_failure("statuscode", Some(0)),
            "status-query-failed"
        );
        assert_eq!(classify_failure("status", Some(3)), "service-missing");
        assert_eq!(classify_failure("status", Some(2)), "scm-unavailable");
        assert_eq!(classify_failure("get", Some(3)), "service-missing");
        assert_eq!(classify_failure("set", Some(5)), "username-failed");
        assert_eq!(
            classify_failure("install", Some(5)),
            "create-service-failed"
        );
        assert_eq!(classify_failure("install", Some(6)), "install-edit-failed");
        assert_eq!(classify_failure("remove", Some(4)), "remove-failed");
        assert_eq!(classify_failure("start", Some(1)), "start-failed");
        assert_eq!(classify_failure("stop", Some(1)), "stop-failed");
        assert_eq!(classify_failure("continue", Some(3)), "service-missing");
        assert_eq!(classify_failure("status", None), "spawn-failed");
    }

    #[test]
    fn masks_object_name_password_and_password_flags_in_logs() {
        assert_eq!(
            mask_nssm_args(&args([
                "set",
                "svc",
                "ObjectName",
                ".\\user",
                "secret",
                "extra",
            ])),
            args(["set", "svc", "ObjectName", ".\\user", "***", "***"])
        );
        assert_eq!(
            mask_nssm_args(&args([
                "set",
                "svc",
                "AppParameters",
                "--password",
                "secret",
                "--x",
            ])),
            args(["set", "svc", "AppParameters", "--password", "***", "--x"])
        );
        assert_eq!(
            mask_nssm_args(&args(["set", "svc", "ObjectName", "LocalSystem"])),
            args(["set", "svc", "ObjectName", "LocalSystem"])
        );
    }

    #[test]
    fn maps_statuscode_and_status_text_to_states() {
        assert_eq!(state_from_status_code(1), Some("stopped"));
        assert_eq!(state_from_status_code(2), Some("starting"));
        assert_eq!(state_from_status_code(3), Some("stopping"));
        assert_eq!(state_from_status_code(4), Some("running"));
        assert_eq!(state_from_status_code(5), Some("starting"));
        assert_eq!(state_from_status_code(6), Some("stopping"));
        assert_eq!(state_from_status_code(7), Some("paused"));
        assert_eq!(state_from_status_code(0), None);
        assert_eq!(state_from_status_code(8), None);

        assert_eq!(state_from_status_text("SERVICE_RUNNING"), Some("running"));
        assert_eq!(state_from_status_text(" service_paused "), Some("paused"));
        assert_eq!(
            state_from_status_text("SERVICE_START_PENDING"),
            Some("starting")
        );
        assert_eq!(
            state_from_status_text("SERVICE_STOP_PENDING"),
            Some("stopping")
        );
        assert_eq!(state_from_status_text("SERVICE_STOPPED"), Some("stopped"));
        assert_eq!(state_from_status_text("SERVICE_BOGUS"), None);
    }

    #[test]
    fn validates_log_scope_strictly() {
        assert!(validate_log_scope("BeafJerkyHomeNet").is_ok());
        assert!(validate_log_scope("web-家庭网络").is_ok());
        assert!(validate_log_scope("__web__").is_ok());
        for bad in [
            "", ".", "..", "../evil", "a/b", "a\\b", "a:b", "a*b", "a?b", "a\"b",
        ] {
            assert!(
                validate_log_scope(bad).is_err(),
                "unexpectedly accepted {bad:?}"
            );
        }
    }

    #[test]
    fn computes_service_and_bootstrap_log_paths() {
        let root = Path::new("C:/res");
        let paths = service_log_paths(
            root,
            "easytier-家庭",
            "--lighttier-service-core --file-log-dir \"C:/res/logs/kernel/家庭\"",
        );
        assert_eq!(
            paths.stdio,
            root.join("logs/service/easytier-家庭/stdio.log")
                .to_string_lossy()
                .replace('\\', "/")
        );
        assert_eq!(
            paths.bootstrap.as_deref(),
            Some(
                root.join("logs/service/家庭/bootstrap.log")
                    .to_string_lossy()
                    .replace('\\', "/")
                    .as_ref()
            )
        );

        let spaced = service_log_paths(
            root,
            "easytier-a",
            "--lighttier-service-core --file-log-dir \"C:/Program Files/LightTier/logs/kernel/家庭\"",
        );
        assert_eq!(
            spaced.bootstrap.as_deref(),
            Some("C:/Program Files/LightTier/logs/service/家庭/bootstrap.log")
        );

        let web = service_log_paths(
            root,
            "easytier-web-家庭",
            "--lighttier-service-core --file-log-dir C:/res/logs/kernel/__web__",
        );
        assert_eq!(
            web.bootstrap.as_deref(),
            Some(
                root.join("logs/service/__web__/bootstrap.log")
                    .to_string_lossy()
                    .replace('\\', "/")
                    .as_ref()
            )
        );

        let missing = service_log_paths(root, "easytier-a", "--config-file a.toml");
        assert_eq!(missing.bootstrap, None);
    }

    #[test]
    fn builds_diagnostic_set_steps_without_touching_application() {
        let stdio = Path::new("C:/res/logs/service/easytier-a/stdio.log");
        let expected = stdio.to_string_lossy().to_string();
        let steps = diagnostic_set_steps("easytier-a", stdio);
        assert_eq!(
            steps,
            vec![
                args(["set", "easytier-a", "AppStdout", &expected]),
                args(["set", "easytier-a", "AppStderr", &expected]),
                args(["set", "easytier-a", "AppRotateFiles", "1"]),
                args(["set", "easytier-a", "AppRotateOnline", "1"]),
                args(["set", "easytier-a", "AppRotateBytes", "1048576"]),
                // 旧实验版本可能把 AppStopMethodSkip 持久化到服务上，诊断设置需清零
                args(["set", "easytier-a", "AppStopMethodSkip", "0"]),
            ]
        );
    }

    #[test]
    fn diagnostic_steps_fail_closed_and_report_step() {
        let steps = diagnostic_set_steps(
            "easytier-a",
            Path::new("C:/res/logs/service/easytier-a/stdio.log"),
        );
        let error = run_diagnostic_steps(&steps, |step| {
            Ok(CommandResult {
                code: if step[2] == "AppRotateOnline" {
                    Some(5)
                } else {
                    Some(0)
                },
                stdout: String::new(),
                stderr: "denied".into(),
            })
        })
        .unwrap_err();
        assert!(error.contains("AppRotateOnline"), "{error}");
        assert!(error.contains("denied"), "{error}");
    }

    #[test]
    fn sets_console_level_only_when_environment_is_empty() {
        assert!(should_set_console_level(""));
        assert!(should_set_console_level("  \r\n"));
        assert!(!should_set_console_level("FOO=bar"));
        assert!(!should_set_console_level("FOO=bar\r\nBAZ=qux"));
    }

    #[test]
    fn config_issues_detects_each_mismatch_once() {
        let expected_app = Path::new("C:/LightTier/lighttier.exe");
        let expected_dir = Path::new("C:/res");
        let expected_stdio = Path::new("C:/res/logs/service/svc/stdio.log");
        let actual = ServiceConfigSnapshot {
            application: "C:/LightTier/lighttier.exe".into(),
            parameters: "--lighttier-service-core --config-file a.toml".into(),
            directory: "C:/res".into(),
            stdout: "C:/res/logs/service/svc/stdio.log".into(),
            rotate_files: "1".into(),
            rotate_online: "1".into(),
            rotate_bytes: "1048576".into(),
            stop_method_skip: "0".into(),
        };
        assert!(config_issues(expected_app, expected_dir, expected_stdio, &actual).is_empty());

        let mut mismatched = actual.clone();
        mismatched.application = "C:/evil.exe".into();
        mismatched.parameters = "--config-file a.toml".into();
        mismatched.directory = "C:/Windows".into();
        mismatched.stdout = "C:/other/stdio.log".into();
        mismatched.rotate_files = "0".into();
        mismatched.stop_method_skip = "15".into();
        let issues = config_issues(expected_app, expected_dir, expected_stdio, &mismatched);
        assert_eq!(
            issues,
            vec![
                "application",
                "parameters",
                "directory",
                "stdio",
                "rotate",
                "stop"
            ]
        );
    }

    #[test]
    fn incident_keys_are_stable_and_deduplicated() {
        let summary = crate::sysops::service_diag::DiagnosisSummary {
            kind: "crash-loop".into(),
            last_exit_code: Some(12),
            last_exit_at: Some("2026-11-28T08:00:00Z".into()),
            last_exit_kind: Some("launcher-verify-core".into()),
            recent_exit_count: 3,
            last_throttle_delay_ms: Some(8000),
        };
        assert_eq!(
            crate::sysops::service_diag::incident_key("easytier-a", &summary),
            "easytier-a|crash-loop|2026-11-28T08:00:00Z|3|8000"
        );
    }

    #[cfg(windows)]
    #[test]
    fn query_service_at_reports_missing_service_as_missing() {
        let source =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../../src-tauri/resource/nssm.exe");
        let root =
            std::env::temp_dir().join(format!("lighttier-service-query-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("resource")).unwrap();
        std::fs::copy(source, root.join("resource/nssm.exe")).unwrap();
        let service = format!("easytier-lt-missing-{}", std::process::id());
        let result = query_service_at(&root, &service).unwrap();
        assert_eq!(result.state, "missing");
        assert_eq!(result.reason, "service-missing");
        assert_eq!(result.raw.code, Some(3));
        let _ = std::fs::remove_dir_all(&root);
    }
}

pub fn run(app: &tauri::AppHandle, args: Vec<String>) -> Result<CommandResult, String> {
    let launcher = std::env::current_exe()
        .map_err(|error| format!("无法解析 LightTier 服务启动器: {error}"))?;
    run_nssm_at(
        &resource_root(app)?,
        &args,
        &super::exec::core_dir(app)?,
        &launcher,
    )
}

const NSSM_SHA256: &str = "86b89831b272bc3b80b63b209087c19db60a29934e0fff84d6172f33293c90c6";

/// 仅供安装回滚读取快照，不向前端开放任意 nssm get。
pub(crate) fn read_service_value(
    app: &tauri::AppHandle,
    service_name: &str,
    key: &str,
) -> Result<CommandResult, String> {
    let root = resource_root(app)?;
    read_service_value_at(&root, service_name, key)
}

fn read_service_value_at(
    root: &Path,
    service_name: &str,
    key: &str,
) -> Result<CommandResult, String> {
    validate_snapshot_key(key)?;
    validate_service_name(service_name)?;
    let verified = open_verified_nssm(root)?;
    run_verified_nssm_raw(
        &verified.path,
        &["get".into(), service_name.into(), key.into()],
    )
}

fn validate_snapshot_key(key: &str) -> Result<(), String> {
    if ALLOWED_SET_KEYS.contains(&key) {
        Ok(())
    } else {
        Err(format!("服务回滚不允许修改 {key}"))
    }
}

type PendingSnapshots = HashMap<String, HashMap<String, Vec<String>>>;

static PENDING_SNAPSHOTS: OnceLock<Mutex<PendingSnapshots>> = OnceLock::new();

fn pending_snapshots() -> &'static Mutex<PendingSnapshots> {
    PENDING_SNAPSHOTS.get_or_init(|| Mutex::new(HashMap::new()))
}

/// 每个服务一把串行锁：避免并发的 start 迁移 / repair 对同一服务交错执行
/// get/set/rollback（前端通常已串行，作为后端兜底）。
fn service_op_locks() -> &'static Mutex<HashMap<String, std::sync::Arc<Mutex<()>>>> {
    static LOCKS: OnceLock<Mutex<HashMap<String, std::sync::Arc<Mutex<()>>>>> = OnceLock::new();
    LOCKS.get_or_init(|| Mutex::new(HashMap::new()))
}

const MAX_SERVICE_OP_LOCKS: usize = 64;

fn service_lock_key(service: &str) -> String {
    // Windows 服务名不区分大小写：Foo / foo 必须落到同一把锁。
    service.to_ascii_lowercase()
}

fn service_op_lock(service: &str) -> std::sync::Arc<Mutex<()>> {
    let mut locks = service_op_locks()
        .lock()
        .unwrap_or_else(|error| error.into_inner());
    let key = service_lock_key(service);
    if !locks.contains_key(&key) && locks.len() >= MAX_SERVICE_OP_LOCKS {
        // 仅淘汰当前无人持有/等待的锁条目，避免无限增长。
        locks.retain(|_, lock| std::sync::Arc::strong_count(lock) > 1);
        if locks.len() >= MAX_SERVICE_OP_LOCKS {
            if let Some(evicted) = locks
                .iter()
                .find(|(_, lock)| std::sync::Arc::strong_count(lock) == 1)
                .map(|(key, _)| key.clone())
            {
                locks.remove(&evicted);
            }
        }
    }
    locks
        .entry(key)
        .or_insert_with(|| std::sync::Arc::new(Mutex::new(())))
        .clone()
}

fn remember_service_snapshot(service_name: &str, key: &str, values: &[String]) {
    let service_name = service_lock_key(service_name);
    let service_name = service_name.as_str();
    let mut snapshots = pending_snapshots()
        .lock()
        .unwrap_or_else(|error| error.into_inner());
    if !snapshots.contains_key(service_name) && snapshots.len() >= 32 {
        // HashMap 无序：淘汰任意一条以限制内存占用（并非严格“最旧”）。
        if let Some(evicted) = snapshots.keys().next().cloned() {
            snapshots.remove(&evicted);
        }
    }
    snapshots
        .entry(service_name.to_string())
        .or_default()
        .insert(key.to_string(), values.to_vec());
}

/// restore 只能写回本进程刚读取的快照值，不能借回滚接口任意改写 SCM。
fn validate_restore_snapshot(
    service_name: &str,
    key: &str,
    values: &[String],
) -> Result<(), String> {
    let service_name = service_lock_key(service_name);
    let service_name = service_name.as_str();
    let snapshots = pending_snapshots()
        .lock()
        .unwrap_or_else(|error| error.into_inner());
    let expected = snapshots
        .get(service_name)
        .and_then(|service| service.get(key))
        .ok_or_else(|| format!("SCM restore {key} 缺少先行快照"))?;
    if expected != values {
        return Err(format!("SCM restore {key} 与先行快照不一致"));
    }
    Ok(())
}

fn consume_restored_snapshot(service_name: &str, key: &str) {
    let service_name = service_lock_key(service_name);
    let service_name = service_name.as_str();
    let mut snapshots = pending_snapshots()
        .lock()
        .unwrap_or_else(|error| error.into_inner());
    if let Some(service) = snapshots.get_mut(service_name) {
        service.remove(key);
        if service.is_empty() {
            snapshots.remove(service_name);
        }
    }
}

fn validate_restore_args(args: &[String]) -> Result<(), String> {
    if args.len() < 4 || args[0] != "restore" {
        return Err("SCM restore 参数数量不正确".into());
    }
    validate_service_name(&args[1])?;
    let key = args[2].as_str();
    validate_snapshot_key(key)?;
    let values = &args[3..];
    let valid_arity = match key {
        "ObjectName" => matches!(values.len(), 1 | 2),
        "AppExit" => matches!(values.len(), 1..=4),
        _ => values.len() == 1,
    };
    if !valid_arity {
        return Err(format!("SCM restore {key} 参数数量不正确"));
    }
    if values.iter().any(|value| {
        value.len() > 8192
            || value
                .chars()
                .any(|ch| ch == '\0' || ch == '\n' || ch == '\r')
    }) {
        return Err(format!("SCM restore {key} 值无效"));
    }
    if matches!(key, "Application" | "AppDirectory" | "Start" | "Type") && values[0].is_empty() {
        return Err(format!("SCM restore {key} 不能为空"));
    }
    if key == "ObjectName" && values[0].is_empty() {
        return Err("SCM restore ObjectName 用户名不能为空".into());
    }
    if key == "ObjectName" && values[0] == "LocalSystem" && values.len() != 1 {
        return Err("SCM restore LocalSystem 不接受密码".into());
    }
    Ok(())
}

/// 安装回滚专用快照：仅九个固定键，JSON 编码避免 IPC 层 trim 破坏末尾空格。
fn run_service_snapshot(
    service_name: &str,
    mut run: impl FnMut(&[String]) -> Result<CommandResult, String>,
) -> Result<CommandResult, String> {
    validate_service_name(service_name)?;
    let mut snapshot = serde_json::Map::new();
    for key in ALLOWED_SET_KEYS {
        let result = run_migration_step(
            &mut run,
            &["get".into(), service_name.into(), (*key).into()],
        )?;
        let values = decode_snapshot_value(key, &result.stdout)?;
        let mut restore = vec!["restore".into(), service_name.into(), (*key).into()];
        restore.extend(values.iter().cloned());
        validate_restore_args(&restore)?;
        snapshot.insert(
            (*key).into(),
            serde_json::Value::Array(
                values
                    .clone()
                    .into_iter()
                    .map(serde_json::Value::String)
                    .collect(),
            ),
        );
    }
    for key in ALLOWED_SET_KEYS {
        let values = snapshot[*key]
            .as_array()
            .expect("快照值必为数组")
            .iter()
            .map(|value| value.as_str().expect("快照值必为字符串").to_string())
            .collect::<Vec<_>>();
        remember_service_snapshot(service_name, key, &values);
    }
    let stdout = serde_json::to_string(&snapshot)
        .map_err(|error| format!("编码 SCM 服务快照失败: {error}"))?;
    Ok(CommandResult {
        code: Some(0),
        stdout,
        stderr: String::new(),
    })
}

fn decode_snapshot_value(key: &str, output: &str) -> Result<Vec<String>, String> {
    if output.len() > 8192
        || output
            .chars()
            .any(|ch| ch == '\0' || ch == '\n' || ch == '\r')
    {
        return Err(format!("SCM {key} 快照为空、过长或含有非法字符"));
    }
    match key {
        "ObjectName" => match output.split_once([' ', '\t']) {
            Some((user, password)) if !user.is_empty() => Ok(vec![user.into(), password.into()]),
            Some(_) => Err("SCM ObjectName 快照用户名为空".into()),
            None => Ok(vec![output.into()]),
        },
        "AppExit" => Ok(output
            .split([' ', '\t'])
            .filter(|value| !value.is_empty())
            .map(str::to_string)
            .collect()),
        _ => Ok(vec![output.into()]),
    }
}

const UNICODE_READ_KEYS: &[&str] = &[
    "Application",
    "AppParameters",
    "AppDirectory",
    "AppStdout",
    "AppStderr",
    "Description",
    "DisplayName",
];

const UNICODE_READ_SCRIPT: &str = r#"
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::GetEncoding(936)
$name = $env:LT_SERVICE_NAME
$key = $env:LT_PARAMETER
$service = Get-CimInstance Win32_Service -Filter ("Name='" + $name + "'") -ErrorAction SilentlyContinue
if (-not $service) { exit 3 }
if ($key -eq 'Description') { [Console]::Out.Write($service.Description); exit 0 }
if ($key -eq 'DisplayName') { [Console]::Out.Write($service.DisplayName); exit 0 }
$params = "HKLM:\SYSTEM\CurrentControlSet\Services\$name\Parameters"
$value = (Get-ItemProperty -Path $params -Name $key -ErrorAction SilentlyContinue).$key
if ($null -eq $value) { exit 0 }
[Console]::Out.Write([string]$value)
"#;

fn read_nssm_unicode_value(service: &str, key: &str) -> Result<CommandResult, String> {
    if !UNICODE_READ_KEYS.contains(&key) {
        return Err(format!("服务读取不允许的键 {key}"));
    }
    validate_service_name(service)?;
    let mut command = Command::new("powershell.exe");
    super::exec::hide_console(&mut command);
    let output = command
        .args(["-NoProfile", "-NonInteractive", "-Command", UNICODE_READ_SCRIPT])
        .env("LT_SERVICE_NAME", service)
        .env("LT_PARAMETER", key)
        .stdin(std::process::Stdio::null())
        .output()
        .map_err(|error| format!("powershell 执行失败: {error}"))?;
    let code = output.status.code();
    Ok(CommandResult {
        code,
        stdout: decode_nssm_stdout(&output.stdout),
        stderr: super::decode_native(&output.stderr).trim_end().to_string(),
    })
}

const NSSM_COMMAND_TIMEOUT: Duration = Duration::from_secs(30);

struct RawNssmOutput {
    code: Option<i32>,
    stdout: Vec<u8>,
    stderr: Vec<u8>,
}

/// NSSM 在服务 stop pending 等场景会无限等待；超时后强制结束并返回错误，
/// 由前端继续以 SCM 真实状态判定成败，避免窗口无响应。
fn run_with_timeout(mut command: Command, timeout: Duration) -> Result<RawNssmOutput, String> {
    command.stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = command
        .spawn()
        .map_err(|error| format!("启动 NSSM 失败: {error}"))?;
    let mut stdout = child.stdout.take();
    let mut stderr = child.stderr.take();
    let started = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                let mut out = Vec::new();
                let mut err = Vec::new();
                if let Some(pipe) = stdout.as_mut() {
                    let _ = pipe.read_to_end(&mut out);
                }
                if let Some(pipe) = stderr.as_mut() {
                    let _ = pipe.read_to_end(&mut err);
                }
                return Ok(RawNssmOutput {
                    code: status.code(),
                    stdout: out,
                    stderr: err,
                });
            }
            Ok(None) => {
                if started.elapsed() >= timeout {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(format!("NSSM 命令超时（{} 秒）", timeout.as_secs()));
                }
                std::thread::sleep(Duration::from_millis(50));
            }
            Err(error) => return Err(format!("等待 NSSM 进程失败: {error}")),
        }
    }
}

fn run_verified_nssm_raw(program: &Path, args: &[String]) -> Result<CommandResult, String> {
    let started = std::time::Instant::now();
    if args.first().map(String::as_str) == Some("get") && args.len() >= 3 {
        let key = args[2].as_str();
        if UNICODE_READ_KEYS.contains(&key) {
            let result = read_nssm_unicode_value(&args[1], key)?;
            log_nssm_result(args, &result, started.elapsed());
            return Ok(result);
        }
    }
    let mut command = Command::new(program);
    command.args(args);
    super::exec::hide_console(&mut command);
    let raw = run_with_timeout(command, NSSM_COMMAND_TIMEOUT).inspect_err(|error| {
        log_nssm_spawn_failure(args, &std::io::Error::other(error.clone()));
    })?;
    let result = CommandResult {
        code: raw.code,
        stdout: decode_nssm_stdout(&raw.stdout),
        stderr: super::decode_native(&raw.stderr).trim_end().to_string(),
    };
    log_nssm_result(args, &result, started.elapsed());
    Ok(result)
}

fn log_nssm_spawn_failure(args: &[String], error: &std::io::Error) {
    let action = args.first().map(String::as_str).unwrap_or("?");
    let service = args.get(1).map(String::as_str).unwrap_or("?");
    log::warn!(
        target: "lighttier::service",
        "nssm spawn failed action={action} service={service} kind=spawn-failed error={error}"
    );
}

fn log_nssm_result(args: &[String], result: &CommandResult, elapsed: std::time::Duration) {
    let action = args.first().map(String::as_str).unwrap_or("?");
    let service = args.get(1).map(String::as_str).unwrap_or("?");
    let key = args.get(2).map(String::as_str).unwrap_or_default();
    let kind = classify_failure(action, result.code);
    let duration_ms = elapsed.as_millis();
    // start/stop 的退出码不是最终结果（1056/1060/1062 等“已处于目标状态”也返回 1）；
    // NSSM 本地化消息经管道会丢失为字面量 ?，此处只记录码值，由前端按 SCM 状态判定成败。
    if matches!(action, "start" | "stop") && result.code != Some(0) {
        log::info!(
            target: "lighttier::service",
            "nssm action={action} service={service} code={:?} kind={kind} duration_ms={duration_ms} note=\"命令返回非零；以 SCM 最终状态判定，NSSM 本地化消息不可用\"",
            result.code
        );
        return;
    }
    let detail = if matches!(action, "start" | "stop") {
        // NSSM 的本地化消息经管道会丢失为字面量 ?，不进入日志；成败以 SCM 状态为准
        String::new()
    } else {
        nssm_log_detail(action, result)
    };
    let success = if action == "statuscode" {
        matches!(result.code, Some(1..=7))
    } else {
        result.code == Some(0)
    };
    if success {
        if action == "get" {
            log::debug!(
                target: "lighttier::service",
                "nssm action={action} service={service} key={key} code=0 kind={kind} duration_ms={duration_ms}"
            );
        } else {
            log::info!(
                target: "lighttier::service",
                "nssm action={action} service={service} key={key} code={:?} kind={kind} duration_ms={duration_ms}{detail}",
                result.code
            );
        }
    } else {
        // AppParameters 可能内嵌配置或凭据类参数；失败日志只保留动作与键名。
        let masked = if action == "set" && key == "AppParameters" {
            "<redacted>".to_string()
        } else {
            mask_nssm_args(args).join(" ")
        };
        log::warn!(
            target: "lighttier::service",
            "nssm action={action} service={service} key={key} code={:?} kind={kind} duration_ms={duration_ms}{detail} args=\"{masked}\"",
            result.code
        );
    }
}

fn nssm_log_detail(action: &str, result: &CommandResult) -> String {
    // get 的输出可能包含 ObjectName 密码；永远不写 stdout。
    let output = if action == "get" {
        result.stderr.trim().to_string()
    } else {
        [result.stderr.trim(), result.stdout.trim()]
            .into_iter()
            .filter(|value| !value.is_empty())
            .collect::<Vec<_>>()
            .join("; ")
    };
    if output.is_empty() {
        String::new()
    } else {
        let truncated: String = output.chars().take(512).collect();
        format!(" detail=\"{}\"", truncated.replace('\n', " "))
    }
}

fn mask_nssm_args(args: &[String]) -> Vec<String> {
    let mut masked = args.to_vec();
    if let Some(index) = masked
        .iter()
        .position(|value| value.eq_ignore_ascii_case("ObjectName"))
    {
        // ObjectName 后依次是用户名与密码：保留用户名，密码及其后参数全部遮蔽。
        for value in masked.iter_mut().skip(index + 2) {
            *value = "***".into();
        }
    }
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

fn classify_failure(action: &str, code: Option<i32>) -> &'static str {
    let Some(code) = code else {
        return "spawn-failed";
    };
    if action == "statuscode" {
        return match code {
            1..=7 => "ok",
            0 => "status-query-failed",
            _ => "unknown",
        };
    }
    if code == 0 {
        return "ok";
    }
    match action {
        "status" | "start" | "stop" | "continue" => match code {
            2 => "scm-unavailable",
            3 => "service-missing",
            1 => match action {
                "start" => "start-failed",
                "stop" => "stop-failed",
                "continue" => "continue-failed",
                _ => "query-failed",
            },
            _ => "unknown",
        },
        "install" => match code {
            2 => "scm-unavailable",
            5 => "create-service-failed",
            6 => "install-edit-failed",
            1 => "invalid-parameter",
            100 => "confirm-required",
            111 => "spawn-failed",
            _ => "unknown",
        },
        "remove" => match code {
            2 => "scm-unavailable",
            3 => "service-missing",
            4 => "remove-failed",
            1 => "invalid-parameter",
            100 => "confirm-required",
            _ => "unknown",
        },
        "get" | "set" | "edit" => match code {
            2 => "scm-unavailable",
            3 => "service-missing",
            4 => "query-config-failed",
            5 if action == "set" => "username-failed",
            5 => "value-failed",
            6 => "description-failed",
            7 => "dependencies-failed",
            1 => "invalid-parameter",
            _ => "unknown",
        },
        _ => "unknown",
    }
}

fn state_from_status_code(code: i32) -> Option<&'static str> {
    Some(match code {
        1 => "stopped",
        2 => "starting",
        3 => "stopping",
        4 => "running",
        5 => "starting",
        6 => "stopping",
        7 => "paused",
        _ => return None,
    })
}

fn state_from_status_text(text: &str) -> Option<&'static str> {
    match text.trim().to_ascii_uppercase().as_str() {
        "SERVICE_STOPPED" => Some("stopped"),
        "SERVICE_START_PENDING" => Some("starting"),
        "SERVICE_STOP_PENDING" => Some("stopping"),
        "SERVICE_RUNNING" => Some("running"),
        "SERVICE_CONTINUE_PENDING" => Some("starting"),
        "SERVICE_PAUSE_PENDING" => Some("stopping"),
        "SERVICE_PAUSED" => Some("paused"),
        _ => None,
    }
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServiceQueryResult {
    pub state: String,
    pub state_code: Option<u32>,
    pub reason: String,
    pub manager_kind: String,
    pub raw: CommandResult,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServiceLogPaths {
    pub stdio: String,
    pub bootstrap: Option<String>,
    pub kernel_dir: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServiceConfigStatus {
    pub consistent: bool,
    pub issues: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct ServiceConfigSnapshot {
    application: String,
    parameters: String,
    directory: String,
    stdout: String,
    rotate_files: String,
    rotate_online: String,
    rotate_bytes: String,
    /// 旧实验版本可能持久化的停止方式跳过位；非空且非 0 视为配置异常。
    stop_method_skip: String,
}

fn config_issues(
    expected_application: &Path,
    expected_directory: &Path,
    expected_stdio: &Path,
    actual: &ServiceConfigSnapshot,
) -> Vec<&'static str> {
    let mut issues = Vec::new();
    if normalize_path(Path::new(&actual.application)) != normalize_path(expected_application) {
        issues.push("application");
    }
    if strip_service_prefix(&actual.parameters).is_none() {
        issues.push("parameters");
    }
    if normalize_path(Path::new(&actual.directory)) != normalize_path(expected_directory) {
        issues.push("directory");
    }
    if normalize_path(Path::new(&actual.stdout)) != normalize_path(expected_stdio) {
        issues.push("stdio");
    }
    if actual.rotate_files != "1" || actual.rotate_online != "1" || actual.rotate_bytes != "1048576"
    {
        issues.push("rotate");
    }
    let skip = actual.stop_method_skip.trim();
    if !skip.is_empty() && skip != "0" {
        issues.push("stop");
    }
    issues
}

const DIAGNOSTIC_READ_KEYS: &[&str] = &[
    "Application",
    "AppParameters",
    "AppDirectory",
    "AppStdout",
    "AppRotateFiles",
    "AppRotateOnline",
    "AppRotateBytes",
    "AppEnvironmentExtra",
    "AppStopMethodSkip",
];

fn should_set_console_level(current_environment: &str) -> bool {
    current_environment.trim().is_empty()
}

fn read_config_value_at(root: &Path, service: &str, key: &str) -> Result<CommandResult, String> {
    if !DIAGNOSTIC_READ_KEYS.contains(&key) {
        return Err(format!("服务配置诊断不允许读取 {key}"));
    }
    validate_service_name(service)?;
    let verified = open_verified_nssm(root)?;
    run_verified_nssm_raw(
        &verified.path,
        &["get".into(), service.to_string(), key.to_string()],
    )
}

pub fn check_config(app: &tauri::AppHandle, service: &str) -> Result<ServiceConfigStatus, String> {
    let root = resource_root(app)?;
    let launcher = std::env::current_exe()
        .map_err(|error| format!("无法解析 LightTier 服务启动器: {error}"))?;
    check_config_at(&root, service, &launcher)
}

pub(crate) fn check_config_at(
    root: &Path,
    service: &str,
    launcher: &Path,
) -> Result<ServiceConfigStatus, String> {
    validate_service_name(service)?;
    let read = |key: &str| {
        read_config_value_at(root, service, key)
            .ok()
            .filter(|result| result.code == Some(0))
            .map(|result| result.stdout)
            .unwrap_or_default()
    };
    let application = read("Application");
    let parameters = read("AppParameters");
    let directory = read("AppDirectory");
    let stdout = read("AppStdout");
    let rotate_files = read("AppRotateFiles");
    let rotate_online = read("AppRotateOnline");
    let rotate_bytes = read("AppRotateBytes");
    let stop_method_skip = read("AppStopMethodSkip");
    let expected_stdio = PathBuf::from(service_log_paths(root, service, &parameters).stdio);
    let actual = ServiceConfigSnapshot {
        application,
        parameters,
        directory,
        stdout,
        rotate_files,
        rotate_online,
        rotate_bytes,
        stop_method_skip,
    };
    let issues = config_issues(launcher, &root.join("resource"), &expected_stdio, &actual);
    Ok(ServiceConfigStatus {
        consistent: issues.is_empty(),
        issues: issues.into_iter().map(str::to_string).collect(),
    })
}

pub fn repair_service(
    app: &tauri::AppHandle,
    service: &str,
) -> Result<ServiceConfigStatus, String> {
    let root = resource_root(app)?;
    let launcher = std::env::current_exe()
        .map_err(|error| format!("无法解析 LightTier 服务启动器: {error}"))?;
    repair_service_at(&root, service, &launcher)
}

pub(crate) fn repair_service_at(
    root: &Path,
    service: &str,
    launcher: &Path,
) -> Result<ServiceConfigStatus, String> {
    validate_service_name(service)?;
    // 同一服务的 repair 串行化，避免与 start 迁移的 get/set 交错
    let svc_lock = service_op_lock(service);
    let _svc_guard = svc_lock
        .lock()
        .unwrap_or_else(|error| error.into_inner());
    let application = read_config_value_at(root, service, "Application")?;
    let parameters = read_config_value_at(root, service, "AppParameters")?;
    if application.code != Some(0) || parameters.code != Some(0) {
        return Err("读取服务配置失败，无法修复".into());
    }
    let core = root.join("resource").join("core");
    if let Some(steps) = build_launcher_migration(
        service,
        &application.stdout,
        &parameters.stdout,
        &core,
        launcher,
    )? {
        let verified = open_verified_nssm(root)?;
        run_diagnostic_steps(&steps, |step| run_verified_nssm_raw(&verified.path, step))?;
    }
    let expected_directory = root.join("resource");
    if let Ok(directory) = read_config_value_at(root, service, "AppDirectory") {
        if directory.code == Some(0)
            && normalize_path(Path::new(&directory.stdout)) != normalize_path(&expected_directory)
        {
            let verified = open_verified_nssm(root)?;
            let result = run_verified_nssm_raw(
                &verified.path,
                &[
                    "set".into(),
                    service.to_string(),
                    "AppDirectory".into(),
                    expected_directory.to_string_lossy().to_string(),
                ],
            )?;
            if result.code != Some(0) {
                return Err(format!(
                    "修复服务工作目录失败（退出码 {:?}）: {}",
                    result.code,
                    result.stderr.trim()
                ));
            }
        }
    }
    apply_diagnostics_at(root, service)?;
    check_config_at(root, service, launcher)
}

pub fn query_service(app: &tauri::AppHandle, service: &str) -> Result<ServiceQueryResult, String> {
    query_service_at(&resource_root(app)?, service)
}

pub(crate) fn query_service_at(root: &Path, service: &str) -> Result<ServiceQueryResult, String> {
    validate_service_name(service)?;
    let verified = open_verified_nssm(root)?;
    let status = run_verified_nssm_raw(&verified.path, &["status".into(), service.to_string()])?;
    let mut state_code = None;
    let (state, reason) = match status.code {
        Some(3) => ("missing".to_string(), "service-missing".to_string()),
        Some(2) => ("unknown".to_string(), "scm-unavailable".to_string()),
        Some(0) => {
            let statuscode =
                run_verified_nssm_raw(&verified.path, &["statuscode".into(), service.to_string()])?;
            let code = statuscode.code.unwrap_or_default();
            state_code = (1..=7).contains(&code).then_some(code as u32);
            let state = state_from_status_code(code)
                .or_else(|| state_from_status_text(&statuscode.stdout))
                .or_else(|| state_from_status_text(&status.stdout))
                .unwrap_or("unknown");
            let reason = if state == "unknown" { "unknown" } else { "ok" };
            (state.to_string(), reason.to_string())
        }
        _ => (
            state_from_status_text(&status.stdout)
                .unwrap_or("unknown")
                .to_string(),
            "unknown".to_string(),
        ),
    };
    Ok(ServiceQueryResult {
        manager_kind: if state == "missing" { "none" } else { "nssm" }.into(),
        state,
        state_code,
        reason,
        raw: status,
    })
}

const PROCESS_IMAGE_SCRIPT: &str = r#"
$ErrorActionPreference = 'Stop'
$pidHost = Get-CimInstance Win32_Process -Filter ("ProcessId=" + $env:LT_PID) -ErrorAction SilentlyContinue
if (-not $pidHost) {
  '{"exists":false,"path":""}'
  exit 0
}
[pscustomobject]@{ exists = $true; path = $pidHost.ExecutablePath } | ConvertTo-Json -Compress
"#;

/// 读取指定 PID 的映像路径；进程已退出返回 `None`。用于结束宿主前复核，
/// 缩小 PID 复用导致的误杀窗口。
fn read_process_image(pid: u32) -> Result<Option<String>, String> {
    super::validate_pid(pid)?;
    let mut command = Command::new("powershell.exe");
    super::exec::hide_console(&mut command);
    let output = command
        .args(["-NoProfile", "-NonInteractive", "-Command", PROCESS_IMAGE_SCRIPT])
        .env("LT_PID", pid.to_string())
        .stdin(std::process::Stdio::null())
        .output()
        .map_err(|error| format!("查询宿主进程失败: {error}"))?;
    if !output.status.success() {
        return Err(format!(
            "查询宿主进程失败: {}",
            super::decode_native(&output.stderr).trim()
        ));
    }
    let parsed: serde_json::Value = serde_json::from_str(
        super::decode_native(&output.stdout)
            .trim()
            .trim_start_matches('\u{feff}'),
    )
    .map_err(|error| format!("解析宿主进程信息失败: {error}"))?;
    if !parsed
        .get("exists")
        .and_then(serde_json::Value::as_bool)
        .unwrap_or(false)
    {
        return Ok(None);
    }
    Ok(Some(
        parsed
            .get("path")
            .and_then(serde_json::Value::as_str)
            .unwrap_or_default()
            .to_string(),
    ))
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ForceCleanupResult {
    /// 是否终止了服务宿主进程。
    pub killed: bool,
    /// 服务是否已从 SCM 删除。
    pub removed: bool,
    /// 强制清理后的 SCM 状态（missing/stopped/stopping/...）。
    pub state: String,
}

const SERVICE_PROCESS_SCRIPT: &str = r#"
$ErrorActionPreference = 'Stop'
$name = $env:LT_SERVICE_NAME
$service = Get-CimInstance Win32_Service -Filter ("Name='" + $name + "'") -ErrorAction SilentlyContinue
if (-not $service) {
  '{"state":"missing","pid":0,"path":""}'
  exit 0
}
[pscustomobject]@{
  state = $service.State
  pid = $service.ProcessId
  path = $service.PathName
} | ConvertTo-Json -Compress
"#;

struct ServiceProcessInfo {
    state: String,
    pid: u32,
    path: String,
}

fn read_service_process(service: &str) -> Result<ServiceProcessInfo, String> {
    validate_service_name(service)?;
    let mut command = Command::new("powershell.exe");
    super::exec::hide_console(&mut command);
    let output = command
        .args(["-NoProfile", "-NonInteractive", "-Command", SERVICE_PROCESS_SCRIPT])
        .env("LT_SERVICE_NAME", service)
        .stdin(std::process::Stdio::null())
        .output()
        .map_err(|error| format!("查询服务宿主失败: {error}"))?;
    if !output.status.success() {
        return Err(format!(
            "查询服务宿主失败: {}",
            super::decode_native(&output.stderr).trim()
        ));
    }
    let parsed: serde_json::Value = serde_json::from_str(
        super::decode_native(&output.stdout).trim().trim_start_matches('\u{feff}'),
    )
    .map_err(|error| format!("解析服务宿主信息失败: {error}"))?;
    Ok(ServiceProcessInfo {
        state: parsed
            .get("state")
            .and_then(serde_json::Value::as_str)
            .unwrap_or("unknown")
            .to_string(),
        pid: parsed
            .get("pid")
            .and_then(serde_json::Value::as_u64)
            .unwrap_or_default() as u32,
        path: parsed
            .get("path")
            .and_then(serde_json::Value::as_str)
            .unwrap_or_default()
            .to_string(),
    })
}

/// 强制结束无响应的 NSSM 宿主，让 SCM 完成停止/删除。
///
/// 仅允许清理由 LightTier 内置 NSSM 托管的服务：服务 ImagePath 必须恰为
/// 已校验的 `resource/nssm.exe`（逐字比较，不做子串匹配），结束前再复核
/// 该 PID 的映像路径未被复用；不删除服务本身（删除由卸载流程完成）。
pub fn force_cleanup_service(
    app: &tauri::AppHandle,
    service: &str,
) -> Result<ForceCleanupResult, String> {
    force_cleanup_service_at(&resource_root(app)?, service)
}

pub(crate) fn force_cleanup_service_at(
    root: &Path,
    service: &str,
) -> Result<ForceCleanupResult, String> {
    let info = read_service_process(service)?;
    if info.state.eq_ignore_ascii_case("missing") {
        return Ok(ForceCleanupResult {
            killed: false,
            removed: true,
            state: "missing".into(),
        });
    }
    let verified = open_verified_nssm(root)?;
    if !image_is_verified_nssm(&info.path, &verified.path) {
        return Err("该服务不是 LightTier 内置 NSSM 托管，拒绝强制清理".into());
    }
    let mut killed = false;
    if info.pid > 0 {
        match read_process_image(info.pid)? {
            // 结束前复核 PID 映像，避免宿主退出后 PID 复用误杀无关进程
            Some(image) if image_is_verified_nssm(&image, &verified.path) => {
                super::process::kill_process(info.pid)?;
                killed = true;
                log::warn!(
                    target: "lighttier::service",
                    "强制结束服务宿主 service={service} pid={} state={}",
                    info.pid,
                    info.state
                );
            }
            // 宿主已退出：无需结束，继续等待 SCM 落定
            None => {}
            Some(_) => {
                return Err("服务宿主映像已变化，已拒绝结束；请刷新后重试".into());
            }
        }
    }
    let deadline = Instant::now() + Duration::from_secs(8);
    loop {
        std::thread::sleep(Duration::from_millis(250));
        let status = query_service_at(root, service)?;
        match status.state.as_str() {
            "missing" => {
                return Ok(ForceCleanupResult {
                    killed,
                    removed: true,
                    state: "missing".into(),
                })
            }
            "stopped" | "paused" | "running" => {
                return Ok(ForceCleanupResult {
                    killed,
                    removed: false,
                    state: status.state,
                })
            }
            _ => {}
        }
        if Instant::now() >= deadline {
            return Ok(ForceCleanupResult {
                killed,
                removed: false,
                state: status.state,
            });
        }
    }
}

pub fn apply_diagnostics(app: &tauri::AppHandle, service: &str) -> Result<ServiceLogPaths, String> {
    apply_diagnostics_at(&resource_root(app)?, service)
}

pub(crate) fn apply_diagnostics_at(root: &Path, service: &str) -> Result<ServiceLogPaths, String> {
    validate_service_name(service)?;
    let paths = service_log_paths(root, service, "");
    let stdio = root
        .join("logs")
        .join("service")
        .join(sanitize_service_scope(service))
        .join("stdio.log");
    if let Some(parent) = stdio.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|error| format!("创建服务日志目录失败: {error}"))?;
    }
    let steps = diagnostic_set_steps(service, &stdio);
    let verified = open_verified_nssm(root)?;
    run_diagnostic_steps(&steps, |step| run_verified_nssm_raw(&verified.path, step))?;
    // 只在该服务尚未配置任何额外环境变量时追加控制台级别；
    // 不覆盖用户已有的 AppEnvironmentExtra。
    if let Ok(current) = read_config_value_at(root, service, "AppEnvironmentExtra") {
        if current.code == Some(0) && should_set_console_level(&current.stdout) {
            let result = run_verified_nssm_raw(
                &verified.path,
                &[
                    "set".into(),
                    service.to_string(),
                    "AppEnvironmentExtra".into(),
                    "ET_CONSOLE_LOG_LEVEL=warn".into(),
                ],
            )?;
            if result.code != Some(0) {
                log::warn!(
                    target: "lighttier::service",
                    "设置服务控制台日志级别失败 service={service} code={:?} detail={}",
                    result.code,
                    result.stderr.trim()
                );
            }
        }
    }
    Ok(paths)
}

pub(crate) fn service_log_paths(
    root: &Path,
    service: &str,
    app_parameters: &str,
) -> ServiceLogPaths {
    let scope = sanitize_service_scope(service);
    let stdio = root
        .join("logs")
        .join("service")
        .join(scope)
        .join("stdio.log");
    let log_dir = file_log_dir_from_parameters(app_parameters);
    let kernel_dir = log_dir.as_ref().map(|path| normalize_log_path(path));
    let bootstrap = log_dir.and_then(|dir| {
        let scope = dir.file_name()?.to_str()?.to_string();
        validate_log_scope(&scope).ok()?;
        let logs_root = dir.parent()?.parent()?;
        Some(logs_root.join("service").join(scope).join("bootstrap.log"))
    });
    ServiceLogPaths {
        stdio: normalize_log_path(&stdio),
        bootstrap: bootstrap.map(|path| normalize_log_path(&path)),
        kernel_dir,
    }
}

fn normalize_log_path(path: &Path) -> String {
    path.to_string_lossy().replace('\\', "/")
}

pub(crate) fn file_log_dir_from_parameters(parameters: &str) -> Option<PathBuf> {
    let tokens = split_windows_args(parameters);
    let index = tokens.iter().position(|token| token == "--file-log-dir")?;
    tokens.get(index + 1).map(PathBuf::from)
}

/// 服务参数是 Windows 命令行字符串，路径可能带空格并用双引号包裹。
fn split_windows_args(value: &str) -> Vec<String> {
    let mut args = Vec::new();
    let mut current = String::new();
    let mut quoted = false;
    for ch in value.chars() {
        match ch {
            '"' => quoted = !quoted,
            ch if ch.is_whitespace() && !quoted => {
                if !current.is_empty() {
                    args.push(std::mem::take(&mut current));
                }
            }
            ch => current.push(ch),
        }
    }
    if !current.is_empty() {
        args.push(current);
    }
    args
}

fn sanitize_service_scope(service: &str) -> String {
    let mut scope: String = service
        .chars()
        .map(|ch| {
            if ch.is_control() || matches!(ch, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|')
            {
                '_'
            } else {
                ch
            }
        })
        .collect();
    scope = scope.trim_matches([' ', '.']).to_string();
    if scope.is_empty() {
        scope = "_service".into();
    }
    scope.chars().take(100).collect()
}

fn validate_log_scope(scope: &str) -> Result<(), String> {
    if scope.is_empty()
        || scope.len() > 100
        || scope == "."
        || scope == ".."
        || scope.contains("..")
        || scope.chars().any(|ch| {
            ch.is_control() || matches!(ch, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|')
        })
    {
        return Err("非法的服务日志 scope".into());
    }
    Ok(())
}

fn diagnostic_set_steps(service: &str, stdio_path: &Path) -> Vec<Vec<String>> {
    // NSSM 最终把该字符串交给 CreateFile；使用原生分隔符，显示层再统一成 /。
    let path = stdio_path.to_string_lossy().to_string();
    vec![
        vec![
            "set".into(),
            service.into(),
            "AppStdout".into(),
            path.clone(),
        ],
        vec!["set".into(), service.into(), "AppStderr".into(), path],
        vec![
            "set".into(),
            service.into(),
            "AppRotateFiles".into(),
            "1".into(),
        ],
        vec![
            "set".into(),
            service.into(),
            "AppRotateOnline".into(),
            "1".into(),
        ],
        vec![
            "set".into(),
            service.into(),
            "AppRotateBytes".into(),
            "1048576".into(),
        ],
        // 清零旧实验版本遗留的停止方式跳过；残留值会让 NSSM 跳过可用的
        // 停止途径，表现为服务长期 STOP_PENDING 且只能强制卸载。
        vec![
            "set".into(),
            service.into(),
            "AppStopMethodSkip".into(),
            "0".into(),
        ],
    ]
}

fn run_diagnostic_steps(
    steps: &[Vec<String>],
    mut run: impl FnMut(&[String]) -> Result<CommandResult, String>,
) -> Result<(), String> {
    for step in steps {
        let key = step.get(2).cloned().unwrap_or_default();
        let result = run(step).map_err(|error| format!("应用服务诊断设置 {key} 失败: {error}"))?;
        if result.code != Some(0) {
            let diagnostic = [result.stderr.trim(), result.stdout.trim()]
                .into_iter()
                .filter(|value| !value.is_empty())
                .collect::<Vec<_>>()
                .join("; ");
            return Err(format!(
                "应用服务诊断设置 {key} 失败（退出码 {:?}）: {diagnostic}",
                result.code
            ));
        }
    }
    Ok(())
}

fn decode_nssm_stdout(bytes: &[u8]) -> String {
    let mut text = super::decode_native(bytes);
    if text.ends_with("\r\n") {
        text.truncate(text.len() - 2);
    } else if text.ends_with(['\r', '\n']) {
        text.pop();
    }
    text
}

struct VerifiedNssm {
    path: PathBuf,
    _file: File,
}

fn open_nssm(path: &Path) -> Result<File, String> {
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        OpenOptions::new()
            .read(true)
            .share_mode(0x0000_0001)
            .open(path)
            .map_err(|error| format!("无法打开 NSSM: {error}"))
    }
    #[cfg(not(windows))]
    {
        File::open(path).map_err(|error| format!("无法打开 NSSM: {error}"))
    }
}

fn open_verified_nssm(root: &Path) -> Result<VerifiedNssm, String> {
    let verify = || -> Result<VerifiedNssm, String> {
        let resource = root
            .join("resource")
            .canonicalize()
            .map_err(|error| format!("无法解析直属 resource 目录: {error}"))?;
        let path = resource
            .join("nssm.exe")
            .canonicalize()
            .map_err(|error| format!("无法解析直属 resource/nssm.exe: {error}"))?;
        if path.parent() != Some(resource.as_path())
            || !path
                .file_name()
                .and_then(|name| name.to_str())
                .is_some_and(|name| name.eq_ignore_ascii_case("nssm.exe"))
        {
            return Err("NSSM 必须位于直属 resource 目录且文件名固定".into());
        }
        let mut file = open_nssm(&path)?;
        let before = file
            .metadata()
            .map_err(|error| format!("无法读取 NSSM 元数据: {error}"))?;
        let mut hasher = Sha256::new();
        let mut buffer = [0u8; 64 * 1024];
        let mut bytes_read = 0u64;
        loop {
            let count = file
                .read(&mut buffer)
                .map_err(|error| format!("无法完整读取 NSSM: {error}"))?;
            if count == 0 {
                break;
            }
            hasher.update(&buffer[..count]);
            bytes_read += count as u64;
        }
        let after = file
            .metadata()
            .map_err(|error| format!("无法复查 NSSM 元数据: {error}"))?;
        if bytes_read != before.len()
            || before.len() != after.len()
            || before.modified().ok() != after.modified().ok()
        {
            return Err("NSSM 在校验期间发生变化".into());
        }
        let mut actual = String::with_capacity(64);
        for byte in hasher.finalize() {
            write!(&mut actual, "{byte:02x}").expect("写入定长哈希字符串");
        }
        if actual != NSSM_SHA256 {
            return Err(format!("NSSM SHA256 不匹配: {actual}"));
        }
        Ok(VerifiedNssm { path, _file: file })
    };
    verify().map_err(|error| format!("NSSM 校验失败: {error}"))
}

fn core_executable(core: &Path) -> PathBuf {
    core.join(if cfg!(windows) {
        "easytier-core.exe"
    } else {
        "easytier-core"
    })
}

/// 路径意图在前端仍是 core；只有后端信任的当前可执行文件可直接作为 Application。
fn validated_core_intent(
    args: &[String],
    core: &Path,
    root: &Path,
    launcher: &Path,
) -> Result<(Vec<String>, Option<PathBuf>), String> {
    let mut checked = args.to_vec();
    let mut core_path = None;
    let application_index = match args.first().map(String::as_str) {
        Some("install") => Some(2),
        Some("set") if args.get(2).map(String::as_str) == Some("Application") => Some(3),
        _ => None,
    };
    if let Some(index) = application_index {
        if let Some(value) = args.get(index) {
            if normalize_path(Path::new(value)) == normalize_path(launcher) {
                checked[index] = core_executable(core).to_string_lossy().into_owned();
            }
            core_path = Some(PathBuf::from(value));
        }
    } else if args.first().map(String::as_str) == Some("start") {
        core_path = Some(core_executable(core));
    }
    validate_args(&checked, core, root)?;
    Ok((checked, core_path))
}

fn run_nssm_at(
    root: &Path,
    args: &[String],
    core: &Path,
    launcher: &Path,
) -> Result<CommandResult, String> {
    let verified_nssm = open_verified_nssm(root)?;
    // 同一服务上的 snapshot/restore/start/stop/set/install/remove 等全部串行，
    // 防止迁移与普通修改交错；大小写归一由 service_op_lock 负责。
    let svc_lock = args.get(1).map(|name| service_op_lock(name));
    let _svc_guard = svc_lock
        .as_ref()
        .map(|mutex| mutex.lock().unwrap_or_else(|error| error.into_inner()));
    match args.first().map(String::as_str) {
        Some("snapshot") => {
            if args.len() != 2 {
                return Err("SCM snapshot 参数数量不正确".into());
            }
            validate_service_name(&args[1])?;
            run_service_snapshot(&args[1], |step| {
                run_verified_nssm_raw(&verified_nssm.path, step)
            })
        }
        Some("restore") => {
            validate_restore_args(args)?;
            validate_restore_snapshot(&args[1], &args[2], &args[3..])?;
            // 恢复必须原样写回旧值，不能经过 Application/AppParameters 启动器改写。
            let result = run_verified_nssm_raw(&verified_nssm.path, args)?;
            if result.code == Some(0) {
                consume_restored_snapshot(&args[1], &args[2]);
            }
            Ok(result)
        }
        _ => {
            let (checked, core_intent) = validated_core_intent(args, core, root, launcher)?;
            let rewritten = rewrite_args(args, launcher);
            // 校验添加隐藏入口后的最终长度；Application 已由上面的可信意图校验。
            if checked.first().map(String::as_str) == Some("set")
                && checked.get(2).map(String::as_str) == Some("AppParameters")
            {
                single_value(rewritten.get(3..).unwrap_or_default(), "AppParameters")?;
            }
            let verified_core = match core_intent {
                Some(path) if normalize_path(&path) != normalize_path(launcher) => {
                    Some(crate::kernel_manifest::open_verified_exe(
                        &path,
                        crate::kernel_manifest::CoreFile::Core,
                        core,
                    )?)
                }
                Some(_) => Some(crate::kernel_manifest::open_verified_exe(
                    &core_executable(core),
                    crate::kernel_manifest::CoreFile::Core,
                    core,
                )?),
                None => None,
            };
            let result = if checked.first().map(String::as_str) == Some("start") {
                // 同服务的 start 迁移已由外层锁串行化（此处不能重复加同一把锁）
                run_start_sequence(&rewritten, core, launcher, |step| {
                    // 快照与恢复保留 AppParameters 的末尾空格，不能使用会 trim 的通用执行器。
                    run_verified_nssm_raw(&verified_nssm.path, step)
                })
            } else {
                run_verified_nssm_raw(&verified_nssm.path, &rewritten)
            };
            // NSSM 与 core 的校验句柄均保留到 get/set/start 等外部进程全部结束。
            drop(verified_core);
            drop(verified_nssm);
            result
        }
    }
}

/// 仅根据受信 NSSM get 的原始输出构建内部迁移；任意 get 都不在 IPC 白名单内。
fn build_launcher_migration(
    service_name: &str,
    application: &str,
    parameters: &str,
    core: &Path,
    launcher: &Path,
) -> Result<Option<Vec<Vec<String>>>, String> {
    validate_service_name(service_name)?;
    let application = parse_application_output(application)?;
    validate_migration_parameters(parameters)?;
    let application = Path::new(&application);
    let is_launcher = normalize_path(application) == normalize_path(launcher);
    if !is_launcher && !is_core_path(application, core) {
        return Err("SCM Application 不是允许的当前 resource/core 内核".into());
    }

    let needs_parameter_repair = strip_service_prefix(parameters).is_none();
    let parameters = if strip_service_prefix(parameters).is_some() {
        parameters.to_string()
    } else if parameters.is_empty() {
        SERVICE_CORE_ARG.to_string()
    } else {
        format!("{SERVICE_CORE_ARG} {parameters}")
    };
    validate_migration_parameters(&parameters)?;
    if is_launcher {
        // 即使 Application 已是启动器，也必须确保首个参数是隐藏入口，避免服务账户启动 GUI。
        return Ok(needs_parameter_repair.then(|| {
            vec![vec![
                "set".into(),
                service_name.into(),
                "AppParameters".into(),
                parameters,
            ]]
        }));
    }
    Ok(Some(vec![
        // 先写隐藏入口，最后切换 Application；失败时旧 core 不会突然变成 GUI。
        vec![
            "set".into(),
            service_name.into(),
            "AppParameters".into(),
            parameters,
        ],
        vec![
            "set".into(),
            service_name.into(),
            "Application".into(),
            launcher.to_string_lossy().into_owned(),
        ],
    ]))
}

fn parse_application_output(output: &str) -> Result<String, String> {
    if output.is_empty()
        || output.len() > 8192
        || output
            .chars()
            .any(|ch| ch == '\0' || ch == '\n' || ch == '\r')
    {
        return Err("SCM Application 输出为空、过长或含有非法字符".into());
    }
    let value = output.trim();
    let unquoted = if value.starts_with('"') || value.ends_with('"') {
        if value.len() < 2 || !value.starts_with('"') || !value.ends_with('"') {
            return Err("SCM Application 输出引号不完整".into());
        }
        let inner = &value[1..value.len() - 1];
        if inner.contains('"') {
            return Err("SCM Application 输出含有非法引号".into());
        }
        inner
    } else {
        value
    };
    if unquoted.is_empty() || !Path::new(unquoted).is_absolute() {
        return Err("SCM Application 输出必须是绝对路径".into());
    }
    Ok(unquoted.to_string())
}

fn validate_migration_parameters(value: &str) -> Result<(), String> {
    if value.len() > 8192 {
        return Err("SCM AppParameters 输出过长".into());
    }
    if value
        .chars()
        .any(|ch| ch == '\0' || ch == '\n' || ch == '\r')
    {
        return Err("SCM AppParameters 输出含有非法字符".into());
    }
    Ok(())
}

fn run_start_sequence(
    start: &[String],
    core: &Path,
    launcher: &Path,
    mut run: impl FnMut(&[String]) -> Result<CommandResult, String>,
) -> Result<CommandResult, String> {
    if start.len() != 2 || start[0] != "start" {
        return Err("SCM start 参数数量不正确".into());
    }
    let service_name = &start[1];
    let application = run_migration_step(
        &mut run,
        &["get".into(), service_name.clone(), "Application".into()],
    )?;
    let parameters = run_migration_step(
        &mut run,
        &["get".into(), service_name.clone(), "AppParameters".into()],
    )?;
    if let Some(steps) = build_launcher_migration(
        service_name,
        &application.stdout,
        &parameters.stdout,
        core,
        launcher,
    )? {
        let mut attempted = Vec::new();
        for step in steps {
            let key = step[2].clone();
            let original = if key == "Application" {
                application.stdout.clone()
            } else {
                parameters.stdout.clone()
            };
            // set 失败也可能已写入，因此把当前尝试键一并纳入逆序恢复。
            attempted.push((key, original));
            if let Err(error) = run_migration_step(&mut run, &step) {
                return Err(rollback_migration(
                    &mut run,
                    service_name,
                    &attempted,
                    error,
                ));
            }
        }
        // start 的退出码不是最终成功依据；保留原结果供上层轮询 SCM 状态。
        return run(start).map_err(|error| {
            rollback_migration(
                &mut run,
                service_name,
                &attempted,
                format!("SCM start 失败: {error}"),
            )
        });
    }
    // start 的退出码不是最终成功依据；保留原结果供上层轮询 SCM 状态。
    run(start).map_err(|error| format!("SCM start 失败: {error}"))
}

fn rollback_migration(
    run: &mut impl FnMut(&[String]) -> Result<CommandResult, String>,
    service_name: &str,
    attempted: &[(String, String)],
    cause: String,
) -> String {
    let mut failures = Vec::new();
    for (key, original) in attempted.iter().rev() {
        let restore = [
            "set".into(),
            service_name.into(),
            key.clone(),
            original.clone(),
        ];
        if let Err(error) = run_migration_step(run, &restore) {
            failures.push(format!("{key} 写回失败: {error}"));
            continue;
        }
        let verify = ["get".into(), service_name.into(), key.clone()];
        match run_migration_step(run, &verify) {
            Ok(result) if result.stdout == *original => {}
            Ok(result) => failures.push(format!(
                "{key} 回读不一致（期望 {:?}，实际 {:?}）",
                original, result.stdout
            )),
            Err(error) => failures.push(format!("{key} 回读失败: {error}")),
        }
    }
    if failures.is_empty() {
        cause
    } else {
        format!("{cause}; SCM 迁移回滚失败: {}", failures.join("; "))
    }
}

fn run_migration_step(
    run: &mut impl FnMut(&[String]) -> Result<CommandResult, String>,
    step: &[String],
) -> Result<CommandResult, String> {
    let action = step.first().map(String::as_str).unwrap_or_default();
    let key = step.get(2).cloned().unwrap_or_default();
    let result = run(step).map_err(|error| format!("SCM 启动迁移 {action} {key} 失败: {error}"))?;
    if result.code != Some(0) {
        let diagnostic = [result.stderr.trim(), result.stdout.trim()]
            .into_iter()
            .filter(|value| !value.is_empty())
            .collect::<Vec<_>>()
            .join("; ");
        return Err(format!(
            "SCM 启动迁移 {action} {key} 失败（退出码 {:?}）: {diagnostic}",
            result.code
        ));
    }
    Ok(result)
}

fn rewrite_args(args: &[String], launcher: &Path) -> Vec<String> {
    let mut rewritten = args.to_vec();
    let application_index = match args.first().map(String::as_str) {
        Some("install") => Some(2),
        Some("set") if args.get(2).map(String::as_str) == Some("Application") => Some(3),
        _ => None,
    };
    if let Some(index) = application_index {
        rewritten[index] = launcher.to_string_lossy().into_owned();
    }
    if args.first().map(String::as_str) == Some("set")
        && args.get(2).map(String::as_str) == Some("AppParameters")
    {
        if let Some(value) = rewritten.get_mut(3) {
            if strip_service_prefix(value).is_none() {
                *value = format!("{SERVICE_CORE_ARG} {value}");
            }
        }
    }
    rewritten
}

fn strip_service_prefix(value: &str) -> Option<&str> {
    let rest = value.strip_prefix(SERVICE_CORE_ARG)?;
    if rest.is_empty() {
        Some(rest)
    } else if rest.starts_with([' ', '\t']) {
        Some(rest.trim_start_matches([' ', '\t']))
    } else {
        None
    }
}

fn validate_args(args: &[String], core: &Path, root: &Path) -> Result<(), String> {
    let action = args.first().map(String::as_str).unwrap_or_default();
    match action {
        "status" | "start" | "stop" | "continue" => {
            if args.len() != 2 {
                return Err(format!("nssm {action} 参数数量不正确"));
            }
            validate_service_name(&args[1])
        }
        "remove" => {
            if args.len() != 3 || args[2] != "confirm" {
                return Err("nssm remove 需要 confirm".into());
            }
            validate_service_name(&args[1])
        }
        "install" => {
            if args.len() != 3 {
                return Err("nssm install 参数数量不正确".into());
            }
            validate_service_name(&args[1])?;
            if !is_core_path(Path::new(&args[2]), core) {
                return Err("nssm install 只允许 resource/core 下的内核程序".into());
            }
            Ok(())
        }
        "set" => {
            if args.len() < 4 {
                return Err("nssm set 参数数量不正确".into());
            }
            validate_service_name(&args[1])?;
            let key = args[2].as_str();
            if !ALLOWED_SET_KEYS.contains(&key) {
                return Err(format!("nssm set 不允许修改 {key}"));
            }
            let values = &args[3..];
            match key {
                "Application" => {
                    let value = single_value(values, key)?;
                    if !is_core_path(Path::new(value), core) {
                        return Err("Application 只允许 resource/core 下的 easytier-core".into());
                    }
                    Ok(())
                }
                "AppParameters" | "Description" | "DisplayName" => {
                    single_value(values, key)?;
                    Ok(())
                }
                "AppDirectory" => {
                    let value = single_value(values, key)?;
                    if !is_under(Path::new(value), root) {
                        return Err("AppDirectory 必须位于应用资源目录内".into());
                    }
                    Ok(())
                }
                "AppExit" => {
                    if values == ["Default", "Restart"] {
                        Ok(())
                    } else {
                        Err("AppExit 只允许 Default Restart".into())
                    }
                }
                "ObjectName" => {
                    if values.len() == 1 && values[0] == "LocalSystem" {
                        return Ok(());
                    }
                    if values.len() == 2 && values[0].starts_with(".\\") {
                        return Ok(());
                    }
                    Err("ObjectName 只允许 LocalSystem 或 .\\user password".into())
                }
                "Start" => {
                    if values.len() == 1
                        && (values[0] == "SERVICE_AUTO_START"
                            || values[0] == "SERVICE_DEMAND_START")
                    {
                        Ok(())
                    } else {
                        Err("Start 只允许 SERVICE_AUTO_START / SERVICE_DEMAND_START".into())
                    }
                }
                "Type" => {
                    if values.len() == 1 && values[0] == "SERVICE_WIN32_OWN_PROCESS" {
                        Ok(())
                    } else {
                        Err("Type 只允许 SERVICE_WIN32_OWN_PROCESS".into())
                    }
                }
                _ => Err(format!("nssm set 不允许修改 {key}")),
            }
        }
        _ => Err(format!("nssm 不允许的动词: {action}")),
    }
}

fn single_value<'a>(values: &'a [String], key: &str) -> Result<&'a str, String> {
    if values.len() != 1 || values[0].is_empty() || values[0].len() > 8192 {
        return Err(format!("{key} 需要单个非空值"));
    }
    if values[0]
        .chars()
        .any(|ch| ch == '\0' || ch == '\n' || ch == '\r')
    {
        return Err(format!("{key} 含有非法字符"));
    }
    Ok(&values[0])
}

pub(crate) fn validate_service_name(name: &str) -> Result<(), String> {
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

/// 判断服务 ImagePath / 进程映像是否恰为 LightTier 内置（已校验）NSSM。
///
/// 与其他路径校验一致做逐字比较：解析 `"path"` / `path args` 形态的可执行文件
/// 部分后，与 `verified`（`open_verified_nssm` 返回的 canonical 路径）归一化相等
/// 才算命中。`mynssm.exe`、`nssm.exe.bak`、他目录同名 NSSM 均返回 `false`，
/// 不再依赖子串包含。
pub(crate) fn image_is_verified_nssm(image: &str, verified: &Path) -> bool {
    let target = super::exec::normalize_path(verified);
    executable_candidates(image)
        .iter()
        .any(|candidate| super::exec::normalize_path(Path::new(candidate)) == target)
}

/// 从 SCM ImagePath 提取候选可执行文件路径：
/// - `"C:\...\nssm.exe" -x` → 引号内部分；
/// - `C:\...\nssm.exe -x`（无引号带参数）→ 整串与首个空格前两段都试。
///
/// 归一化后与内置 NSSM 精确比较，覆盖带空格路径与带参数两种形态。
fn executable_candidates(image: &str) -> Vec<String> {
    let trimmed = image.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }
    if let Some(rest) = trimmed.strip_prefix('"') {
        return match rest.find('"') {
            Some(end) => vec![rest[..end].to_string()],
            None => Vec::new(),
        };
    }
    let mut candidates = vec![trimmed.to_string()];
    if let Some((head, _)) = trimmed.split_once(' ') {
        candidates.push(head.to_string());
    }
    candidates
}

#[cfg(test)]
mod force_cleanup_image_tests {
    use super::*;

    fn verified() -> &'static Path {
        Path::new("C:/LightTier/resource/nssm.exe")
    }

    #[test]
    fn accepts_quoted_and_unquoted_builtin_nssm() {
        assert!(image_is_verified_nssm(
            "\"C:\\LightTier\\resource\\nssm.exe\"",
            verified()
        ));
        assert!(image_is_verified_nssm(
            "C:\\LightTier\\resource\\nssm.exe",
            verified()
        ));
        assert!(image_is_verified_nssm(
            "C:/LightTier/resource/nssm.exe",
            verified()
        ));
    }

    #[test]
    fn accepts_verbatim_prefix_and_mixed_case() {
        assert!(image_is_verified_nssm(
            "\"\\\\?\\C:\\LightTier\\resource\\nssm.exe\"",
            verified()
        ));
        assert!(image_is_verified_nssm(
            "\"C:\\LIGHTTIER\\RESOURCE\\NSSM.EXE\"",
            verified()
        ));
    }

    #[test]
    fn accepts_quoted_and_unquoted_with_arguments() {
        assert!(image_is_verified_nssm(
            "\"C:\\LightTier\\resource\\nssm.exe\" --foo",
            verified()
        ));
        assert!(image_is_verified_nssm(
            "C:\\LightTier\\resource\\nssm.exe --foo",
            verified()
        ));
    }

    #[test]
    fn rejects_other_locations_even_if_name_matches() {
        assert!(!image_is_verified_nssm("\"C:\\Tools\\nssm.exe\"", verified()));
        assert!(!image_is_verified_nssm(
            "\"D:\\LightTier\\resource\\nssm.exe\"",
            verified()
        ));
    }

    #[test]
    fn rejects_substring_lookalikes() {
        assert!(!image_is_verified_nssm(
            "\"C:\\LightTier\\resource\\mynssm.exe\"",
            verified()
        ));
        assert!(!image_is_verified_nssm(
            "\"C:\\LightTier\\resource\\nssm.exe.bak\"",
            verified()
        ));
    }

    #[test]
    fn rejects_empty_and_suffixed_paths() {
        assert!(!image_is_verified_nssm("", verified()));
        assert!(!image_is_verified_nssm(
            "\"C:\\LightTier\\resource\\nssm.exe.old\\x\"",
            verified()
        ));
    }
}

#[cfg(test)]
mod service_name_tests {
    use super::*;

    #[test]
    fn rejects_query_and_wildcard_metacharacters() {
        // 服务名会拼入 WQL 过滤器与注册表路径：拒绝引号、通配符与方括号，
        // 避免 `x' OR Name='y` 之类的 WQL 注入与注册表通配。
        for bad in ["a'b", "a*b", "a?b", "a[b", "a]b", "x' OR Name='y"] {
            assert!(
                validate_service_name(bad).is_err(),
                "should reject {bad:?}"
            );
        }
        assert!(validate_service_name("easytier-family-lan").is_ok());
        assert!(validate_service_name("easytier-web-192.168.1.1").is_ok());
    }

    #[test]
    fn service_op_lock_is_case_insensitive_and_reuses_the_same_mutex() {
        let upper = service_op_lock("LightTier-LockTest");
        let lower = service_op_lock("lighttier-locktest");
        assert!(std::sync::Arc::ptr_eq(&upper, &lower));
    }
}
