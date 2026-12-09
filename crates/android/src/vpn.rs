//! VPN 能力：将 VpnService 建立的 TUN fd 注入内核（移动端共享 TUN）。

use easytier::instance::factory::{
    attach_mobile_tun_fd, get_mobile_tun_config as native_get_mobile_tun_config,
};

use crate::rpc::instance_manager;

pub use easytier::instance::factory::MobileTunConfig;

fn parse_ids(instance_ids: Option<Vec<String>>) -> Result<Option<Vec<uuid::Uuid>>, String> {
    instance_ids
        .map(|ids| {
            ids.into_iter()
                .map(|raw| uuid::Uuid::parse_str(&raw).map_err(|e| format!("invalid instance id: {e}")))
                .collect::<Result<Vec<_>, _>>()
        })
        .transpose()
}

/// 将 TUN fd 挂到给定实例（None=全部运行中实例）；fd<=0 时内核执行 detach。
pub async fn set_tun_fd(
    fd: i32,
    instance_ids: Option<Vec<String>>,
) -> Result<MobileTunConfig, String> {
    let ids = parse_ids(instance_ids)?;
    let instance_manager = instance_manager().await?;
    attach_mobile_tun_fd(instance_manager.as_ref(), fd, ids.as_deref())
        .await
        .map_err(|e| e.to_string())
}

/// 计算给定实例的合并 TUN 配置（地址/路由/DNS/被拒成员）。
pub async fn get_mobile_tun_config(
    instance_ids: Vec<String>,
) -> Result<MobileTunConfig, String> {
    let ids = parse_ids(Some(instance_ids))?.unwrap_or_default();
    let instance_manager = instance_manager().await?;
    Ok(native_get_mobile_tun_config(instance_manager.as_ref(), &ids).await)
}
