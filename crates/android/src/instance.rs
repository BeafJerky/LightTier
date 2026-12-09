//! 实例生命周期：多实例启动、停止与列举。

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;

use easytier::common::config::{
    config_file_control_from_path, load_toml_config_from_path, ConfigLoader,
};
use easytier::common::global_ctx::GlobalCtxEvent;
use easytier::instance::factory::{subscribe_native_instance_event, NativeInstanceManager};

use once_cell::sync::Lazy;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::{broadcast, RwLock};
use uuid::Uuid;

use crate::rpc::instance_manager;

/// 运行中实例 uuid -> 配置文件名。内核实例随进程存活，无需持久化。
static INSTANCE_CONFIG_FILES: Lazy<RwLock<HashMap<Uuid, String>>> =
    Lazy::new(|| RwLock::new(HashMap::new()));

/// 配置目录：appDataDir()/config（与桌面端 resource/config 对应）。
fn config_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|dir| dir.join("config"))
        .map_err(|e| format!("failed to resolve app data dir: {e}"))
}

/// 订阅实例事件（DHCP 虚拟 IP / 代理网段变化），推送给前端触发 VPN reconcile。
fn subscribe_instance_events(
    app: AppHandle,
    instance_manager: &Arc<NativeInstanceManager>,
    instance_id: Uuid,
) {
    let Some(instance) = instance_manager.instance(instance_id) else {
        return;
    };
    let Some(mut event_receiver) = subscribe_native_instance_event(instance.as_ref()) else {
        return;
    };

    tauri::async_runtime::spawn(async move {
        let instance_id_str = instance_id.to_string();
        loop {
            match event_receiver.recv().await {
                Ok(GlobalCtxEvent::DhcpIpv4Changed(_, _))
                | Ok(GlobalCtxEvent::DhcpIpv4Conflicted(_)) => {
                    let _ = app.emit("dhcp_ip_changed", &instance_id_str);
                }
                Ok(GlobalCtxEvent::ProxyCidrsUpdated(_, _)) => {
                    let _ = app.emit("proxy_cidrs_updated", &instance_id_str);
                }
                // IPv6 / 公网地址变化同样改变共享 TUN 的地址/路由集合
                Ok(
                    GlobalCtxEvent::DhcpIpv6Changed(_, _)
                    | GlobalCtxEvent::DhcpIpv6Conflicted(_)
                    | GlobalCtxEvent::PublicIpv6Changed(_, _)
                    | GlobalCtxEvent::PublicIpv6RoutesUpdated(_, _),
                ) => {
                    let _ = app.emit("vpn_members_changed", &instance_id_str);
                }
                Ok(_) => {}
                Err(broadcast::error::RecvError::Closed) => break,
                Err(broadcast::error::RecvError::Lagged(_)) => {
                    // 事件被丢弃时主动触发一次归一，避免前端错过地址/路由变化
                    let _ = app.emit("vpn_members_changed", &instance_id_str);
                    event_receiver = event_receiver.resubscribe();
                }
            }
        }
    });
}

/// 启动一个配置（多实例模型：不再自动停止其他实例）。
pub async fn start_instance(app: AppHandle, config_file: String) -> Result<String, String> {
    // 仅接受纯文件名，避免路径穿越
    let file_name = std::path::Path::new(&config_file)
        .file_name()
        .and_then(|s| s.to_str())
        .map(str::to_owned)
        .ok_or_else(|| format!("invalid config file name: {config_file}"))?;

    let config_path = config_dir(&app)?.join(&file_name);
    if !config_path.is_file() {
        return Err(format!("config file not found: {}", config_path.display()));
    }

    let config = load_toml_config_from_path(&config_path).map_err(|e| e.to_string())?;
    let instance_id = config.get_id();

    let instance_manager = instance_manager().await?;
    // 对齐上游 overwrite 语义：同一配置的 TOML instance_id 稳定不变，启动失败的实例会
    // 以 Stopped 状态残留在管理器里；不先删除的话重试会直接返回 AlreadyExists。
    if instance_manager.instance(instance_id).is_some() {
        log::info!("instance {instance_id} already exists, removing before restart");
        instance_manager
            .delete_network_instances([instance_id])
            .await
            .map_err(|e| e.to_string())?;
        INSTANCE_CONFIG_FILES.write().await.remove(&instance_id);
    }
    let control = config_file_control_from_path(config_path).await;
    instance_manager
        .run_network_instance(config, control)
        .map_err(|e| e.to_string())?;

    INSTANCE_CONFIG_FILES
        .write()
        .await
        .insert(instance_id, file_name.clone());

    subscribe_instance_events(app, &instance_manager, instance_id);

    log::info!("instance {instance_id} started from config {file_name}");
    Ok(instance_id.to_string())
}

/// 停止实例；不传实例 id 时停止全部。
pub async fn stop_instance(instance_id: Option<String>) -> Result<(), String> {
    let instance_manager = instance_manager().await?;
    let ids = match instance_id {
        Some(raw) => vec![Uuid::parse_str(&raw).map_err(|e| format!("invalid instance id: {e}"))?],
        None => instance_manager.instance_ids(),
    };

    if ids.is_empty() {
        return Ok(());
    }

    instance_manager
        .delete_network_instances(ids.clone())
        .await
        .map_err(|e| e.to_string())?;

    let mut files = INSTANCE_CONFIG_FILES.write().await;
    for id in ids {
        files.remove(&id);
    }
    Ok(())
}

/// 运行中实例信息。
#[derive(Serialize)]
pub struct InstanceInfo {
    pub instance_id: String,
    pub config_file: Option<String>,
    pub instance_name: String,
    pub network_name: String,
    pub running: bool,
    /// "10.126.126.1/24"，实例未就绪时为 None。
    pub virtual_ipv4: Option<String>,
    pub error_msg: Option<String>,
    /// 配置 `flags.no_tun`：VPN 编排需要排除。
    pub no_tun: bool,
}

/// 列出当前运行中的实例。
pub async fn list_instances() -> Result<Vec<InstanceInfo>, String> {
    let instance_manager = instance_manager().await?;
    let infos = instance_manager
        .collect_network_infos()
        .await
        .map_err(|e| e.to_string())?;
    let files = INSTANCE_CONFIG_FILES.read().await;

    Ok(infos
        .into_iter()
        .map(|(id, info)| {
            let config = instance_manager.config(id);
            InstanceInfo {
                instance_id: id.to_string(),
                config_file: files.get(&id).cloned(),
                instance_name: config
                    .as_ref()
                    .map(|c| c.get_inst_name())
                    .unwrap_or_default(),
                network_name: config
                    .as_ref()
                    .map(|c| c.get_network_identity().network_name)
                    .unwrap_or_default(),
                no_tun: config
                    .as_ref()
                    .map(|c| c.get_flags().no_tun)
                    .unwrap_or(false),
                running: info.running,
                virtual_ipv4: info
                    .my_node_info
                    .as_ref()
                    .and_then(|node| node.virtual_ipv4.as_ref())
                    .and_then(|inet| {
                        inet.address
                            .as_ref()
                            .map(|addr| format!("{}/{}", addr, inet.network_length))
                    }),
                error_msg: info.error_msg,
            }
        })
        .collect())
}
