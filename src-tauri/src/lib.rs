//! LightTier 桌面/移动端入口装配。
//!
//! 平台差异集中在此：桌面端使用子进程内核、单实例与窗口状态记录；
//! Android 端使用进程内内核（见 `android` 模块）。

#[cfg(desktop)]
use tauri::AppHandle;
use tauri::Manager;

mod commands;

#[cfg(target_os = "android")]
pub mod android;

/// 桌面端：聚焦主窗口（单实例插件回调使用）。
/// 第二次启动可能早于窗口创建，窗口缺失时只记录日志，避免 panic。
#[cfg(desktop)]
fn focus_main_window(app: &AppHandle) {
    let window = app
        .get_webview_window("main")
        .or_else(|| app.webview_windows().into_values().next());
    let Some(window) = window else {
        log::warn!("skip focusing: main window is not ready");
        return;
    };
    if let Err(err) = window.set_focus() {
        log::warn!("failed to focus main window: {err}");
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default();

    // 桌面端：子进程语义的命令 + 应用内更新安装器
    #[cfg(desktop)]
    {
        builder = builder.invoke_handler(tauri::generate_handler![
            commands::process::run_command,
            commands::system::check_port_available,
            commands::system::open_external_url,
            commands::system::open_path,
            commands::sysops::sysops_active_adapter,
            commands::sysops::sysops_default_gateway,
            commands::sysops::sysops_set_adapter_metric,
            commands::sysops::sysops_route_add,
            commands::sysops::sysops_route_delete,
            commands::sysops::sysops_route_change_default,
            commands::sysops::sysops_route_print,
            commands::sysops::sysops_route_exists,
            commands::sysops::sysops_list_processes,
            commands::sysops::sysops_kill_process,
            commands::sysops::sysops_nssm_run,
            commands::sysops::sysops_service_query,
            commands::sysops::sysops_service_apply_diagnostics,
            commands::sysops::sysops_force_cleanup_service,
            commands::sysops::sysops_service_diagnose,
            commands::sysops::sysops_service_repair,
            commands::sysops::sysops_service_export_diagnosis,
            commands::sysops::sysops_cli_run,
            commands::sysops::sysops_ensure_executable,
            commands::sysops::sysops_verify_core_package,
            commands::sysops::sysops_verify_core_files,
            commands::update::launch_update_installer,
            commands::runtime::runtime_get_snapshot,
            commands::runtime::runtime_set_catalog,
            commands::runtime::runtime_refresh,
            commands::runtime::monitor_subscribe,
            commands::runtime::monitor_unsubscribe,
            commands::runtime::monitor_get_snapshot,
            commands::runtime::health_subscribe,
            commands::runtime::health_unsubscribe,
            commands::tray::tray_sync,
            commands::tray::tray_hide_main_window
        ]);
    }

    // Android：通用命令 + 进程内内核命令（无子进程、无 easytier-cli）
    #[cfg(target_os = "android")]
    {
        builder = builder.invoke_handler(tauri::generate_handler![
            commands::process::run_command,
            commands::system::check_port_available,
            commands::system::open_external_url,
            commands::system::open_path,
            commands::runtime::runtime_get_snapshot,
            commands::runtime::runtime_set_catalog,
            commands::runtime::runtime_refresh,
            commands::runtime::monitor_subscribe,
            commands::runtime::monitor_unsubscribe,
            commands::runtime::monitor_get_snapshot,
            commands::runtime::health_subscribe,
            commands::runtime::health_unsubscribe,
            android::instance::start_instance,
            android::instance::stop_instance,
            android::instance::list_instances,
            android::rpc::query_node,
            android::rpc::query_peer,
            android::rpc::query_routes,
            android::vpn::set_tun_fd,
            android::vpn::get_mobile_tun_config,
            android::vpn::vpn_prepare_vpn,
            android::vpn::vpn_start_vpn,
            android::vpn::vpn_stop_vpn,
            android::vpn::vpn_status,
            android::get_core_version
        ]);
    }

    #[cfg(desktop)]
    {
        builder = builder
            .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
                focus_main_window(app);
            }))
            .on_window_event(|window, event| {
                lighttier_desktop::tray::on_window_event(window, event);
            });
    }

    builder = builder.plugin(lighttier_core::logging::init());

    // 配置插件
    #[allow(unused_mut)]
    let mut app_builder = builder
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_os::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init());

    #[cfg(desktop)]
    {
        app_builder = app_builder.plugin(tauri_plugin_window_state::Builder::new().build());
    }

    // Android：VPN 服务插件（Kotlin VpnService + TUN fd 事件）
    #[cfg(target_os = "android")]
    {
        app_builder = app_builder
            .plugin(tauri_plugin_vpnservice::init())
            .on_page_load(|webview, payload| {
                if !matches!(payload.event(), tauri::webview::PageLoadEvent::Finished) {
                    return;
                }

                // Android 会在页面回调返回后执行脚本，避免启动 IPC 持有插件锁并等待主线程。
                if let Err(err) = webview.eval(
                    "document.documentElement.dataset.lighttierAndroidPageLoaded = 'true';\
                     window.dispatchEvent(new Event('lighttier:android-page-loaded'));",
                ) {
                    log::error!("failed to signal Android page load: {err}");
                }
            });
    }

    // 仅桌面生产环境下启用 prevent-default 插件，禁用右键菜单和快捷键
    #[cfg(all(desktop, not(debug_assertions)))]
    {
        use tauri_plugin_prevent_default::{Builder, Flags};
        let prevent_default_plugin = Builder::new()
            .with_flags(Flags::CONTEXT_MENU | Flags::RELOAD | Flags::DEV_TOOLS)
            .build();
        app_builder = app_builder.plugin(prevent_default_plugin);
    }

    app_builder
        .setup(|app| {
            // 桌面托盘状态监听（托盘本体在前端下发 i18n 文案后创建）
            #[cfg(desktop)]
            lighttier_desktop::tray::setup(app.handle());

            // 运行态服务：后台扫描运行中实例并推送监控快照
            app.manage(lighttier_runtime::setup(app.handle()));

            // Android：启动进程内 easytier 内核与 RPC 服务
            #[cfg(target_os = "android")]
            android::setup();

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
