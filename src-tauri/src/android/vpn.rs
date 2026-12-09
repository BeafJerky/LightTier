//! VPN 相关命令（薄包装，实现见 `lighttier-android` / tauri-plugin-vpnservice）。
//!
//! 为什么经应用命令转发插件调用，而不是让前端直接 invoke `plugin:vpnservice|*`：
//! Tauri 的插件命令在 IPC 线程里持有 `AppManager::plugins` 锁执行，而 vpnservice 命令
//! 内部会同步派发到 Android 主线程并阻塞等待结果；主线程在 `onPageLoaded` 时同样需要
//! `plugins` 锁，两者相遇即形成交叉死锁（tauri#14694）。改走应用命令后不再持有该锁，
//! 主线程可以正常完成页面加载，再把结果回传给阻塞中的插件调用。

use tauri::AppHandle;
use tauri_plugin_vpnservice::models::{StartVpnRequest, Status, VpnStatus, VoidRequest};
use tauri_plugin_vpnservice::VpnserviceExt;

/// 插件调用会阻塞等待 Android 主线程，放到阻塞线程池执行，避免占用异步运行时线程。
async fn run_blocking<T, F>(f: F) -> Result<T, String>
where
    F: FnOnce() -> Result<T, String> + Send + 'static,
    T: Send + 'static,
{
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|err| err.to_string())?
}

/// 将 VpnService 建立的 TUN fd 注入内核（移动端共享 TUN，可指定实例集合）。
#[tauri::command(rename_all = "snake_case")]
pub async fn set_tun_fd(
    fd: i32,
    instance_ids: Option<Vec<String>>,
) -> Result<lighttier_android::vpn::MobileTunConfig, String> {
    lighttier_android::vpn::set_tun_fd(fd, instance_ids).await
}

/// 计算给定实例的合并 TUN 配置。
#[tauri::command(rename_all = "snake_case")]
pub async fn get_mobile_tun_config(
    instance_ids: Vec<String>,
) -> Result<lighttier_android::vpn::MobileTunConfig, String> {
    lighttier_android::vpn::get_mobile_tun_config(instance_ids).await
}

/// 申请 VPN 授权（系统弹框）；结果中的 `errorMsg` 非空表示失败。
#[tauri::command]
pub async fn vpn_prepare_vpn(app: AppHandle) -> Result<Status, String> {
    run_blocking(move || {
        app.vpnservice()
            .prepare_vpn(VoidRequest {})
            .map_err(|err| err.to_string())
    })
    .await
}

/// 启动 VPN 服务；`errorMsg == "need_prepare"` 时前端需先走授权再重试。
#[tauri::command]
pub async fn vpn_start_vpn(app: AppHandle, request: StartVpnRequest) -> Result<Status, String> {
    run_blocking(move || {
        app.vpnservice()
            .start_vpn(request)
            .map_err(|err| err.to_string())
    })
    .await
}

/// 停止 VPN 服务（幂等）。
#[tauri::command]
pub async fn vpn_stop_vpn(app: AppHandle) -> Result<Status, String> {
    run_blocking(move || {
        app.vpnservice()
            .stop_vpn(VoidRequest {})
            .map_err(|err| err.to_string())
    })
    .await
}

/// 读取 VPN 当前运行状态（应用启动 / 回到前台时同步）。
#[tauri::command]
pub async fn vpn_status(app: AppHandle) -> Result<VpnStatus, String> {
    run_blocking(move || {
        app.vpnservice()
            .get_vpn_status(VoidRequest {})
            .map_err(|err| err.to_string())
    })
    .await
}