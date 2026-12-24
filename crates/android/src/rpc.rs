//! 进程内 RPC：内核实例管理器、Ring 桥接与查询接口。
//!
//! 对前端暴露与 `easytier-cli --output json node/peer` 一致的数据结构。

use std::cmp::Ordering;
use std::net::{IpAddr, Ipv4Addr};
use std::sync::Arc;

use easytier::instance::factory::{native_instance_manager_with_runtime, NativeInstanceManager};
use easytier::proto::api::instance::{
    instance_identifier::Selector, list_peer_route_pair, InstanceIdentifier, ListPeerRequest,
    ListRouteRequest, NodeInfo, PeerManageRpc, PeerManageRpcClientFactory, ShowNodeInfoRequest,
};
use easytier::proto::rpc_types::controller::BaseController;
use easytier::rpc_service::ApiRpcServer;
use easytier_core::connectivity::protocol::raw::TunnelDialer;
use easytier_core::rpc::standalone::StandAloneClient;
use easytier_core::socket::SocketListener;
use easytier_core::tunnel::ring::create_ring_tunnel_pair;
use easytier_core::tunnel::Tunnel;

use once_cell::sync::Lazy;
use serde::Serialize;
use tokio::sync::{mpsc, Mutex, OnceCell};
use uuid::Uuid;

/// 实例管理器（首次使用时初始化，避免与启动预热竞态）。
static INSTANCE_MANAGER: Lazy<OnceCell<Arc<NativeInstanceManager>>> = Lazy::new(OnceCell::new);

/// 进程内 RPC 的 Ring 地址（每次进程启动随机生成）。
static RPC_RING_UUID: Lazy<Uuid> = Lazy::new(Uuid::new_v4);

/// 服务端隧道接收端（服务端与客户端共享同一 bridge）。
static RING_DIALER: Lazy<OnceCell<RingDialer>> = Lazy::new(OnceCell::new);

/// 进程内 RPC 服务端（持有引用以防被 drop 后服务停止）。
static RPC_SERVER: Lazy<Mutex<Option<ApiRpcServer<RingListener>>>> =
    Lazy::new(|| Mutex::new(None));

/// 进程内 RPC 客户端（惰性建立，StandAloneClient 自带重连）。
static RPC_CLIENT: Lazy<Mutex<Option<StandAloneClient<RingDialer>>>> =
    Lazy::new(|| Mutex::new(None));

/// Ring 监听端：accept 从 channel 取走本次连接的服务端 Tunnel。
#[derive(Debug)]
struct RingListener {
    rx: mpsc::UnboundedReceiver<Box<dyn Tunnel>>,
    url: url::Url,
}

#[async_trait::async_trait]
impl SocketListener for RingListener {
    type Accepted = Box<dyn Tunnel>;

    async fn listen(&mut self) -> anyhow::Result<()> {
        Ok(())
    }

    async fn accept(&mut self) -> anyhow::Result<Self::Accepted> {
        self.rx
            .recv()
            .await
            .ok_or_else(|| anyhow::anyhow!("ring rpc bridge closed"))
    }

    fn local_url(&self) -> url::Url {
        self.url.clone()
    }
}

/// Ring 拨号端：每次 connect 现造一对 ring 隧道，服务端侧送入 channel。
#[derive(Debug, Clone)]
struct RingDialer {
    tx: mpsc::UnboundedSender<Box<dyn Tunnel>>,
    url: url::Url,
}

#[async_trait::async_trait]
impl TunnelDialer for RingDialer {
    async fn connect(&self) -> anyhow::Result<Box<dyn Tunnel>> {
        let (client, server) = create_ring_tunnel_pair();
        self.tx
            .send(server)
            .map_err(|_| anyhow::anyhow!("ring rpc bridge closed"))?;
        Ok(client)
    }

    fn remote_url(&self) -> url::Url {
        self.url.clone()
    }
}

async fn init_kernel() -> Result<Arc<NativeInstanceManager>, String> {
    let manager = Arc::new(native_instance_manager_with_runtime(
        tokio::runtime::Handle::current(),
    ));

    let url: url::Url = format!("ring://{}", *RPC_RING_UUID)
        .parse()
        .expect("invalid ring tunnel url");
    let (tx, rx) = mpsc::unbounded_channel();
    let rpc_server = ApiRpcServer::from_tunnel(
        RingListener { rx, url: url.clone() },
        manager.clone(),
    )
    .with_rx_timeout(None)
    .serve()
    .await
    .map_err(|e| format!("failed to start in-process rpc server: {e}"))?;

    // serve 成功后才登记 dialer：OnceCell 一旦设置无法回滚，先设置会让失败的初始化
    // 永远卡在 “ring dialer already initialized”，与“失败可重试”的约定矛盾。
    RING_DIALER
        .set(RingDialer { tx, url })
        .map_err(|_| "ring dialer already initialized".to_string())?;

    *RPC_SERVER.lock().await = Some(rpc_server);

    log::info!("easytier kernel initialized, version v{}", easytier::VERSION);
    Ok(manager)
}

/// 获取内核实例管理器；首次调用时同步完成初始化（失败可在下次调用时重试）。
pub(crate) async fn instance_manager() -> Result<Arc<NativeInstanceManager>, String> {
    INSTANCE_MANAGER.get_or_try_init(init_kernel).await.cloned()
}

async fn resolve_instance_id(instance_id: Option<String>) -> Result<Uuid, String> {
    match instance_id {
        Some(raw) => Uuid::parse_str(&raw).map_err(|e| format!("invalid instance id: {e}")),
        None => instance_manager()
            .await?
            .instance_ids()
            .into_iter()
            .next()
            .ok_or_else(|| "no running instance".to_string()),
    }
}

/// 通过进程内 RPC 一次性获取节点信息、对等连接与路由。
async fn fetch_node_and_peer_routes(
    instance_id: &Uuid,
) -> Result<(NodeInfo, Vec<easytier::utils::PeerRoutePair>), String> {
    let mut guard = RPC_CLIENT.lock().await;
    let dialer = RING_DIALER
        .get()
        .cloned()
        .ok_or_else(|| "ring dialer is not initialized".to_string())?;
    let client = guard.get_or_insert_with(|| StandAloneClient::new(dialer));

    let peer_client = client
        .scoped_client::<PeerManageRpcClientFactory<BaseController>>(String::new())
        .await
        .map_err(|e| format!("failed to connect in-process rpc: {e}"))?;

    let identifier = || InstanceIdentifier {
        selector: Some(Selector::Id((*instance_id).into())),
    };

    let node_info = peer_client
        .show_node_info(
            BaseController::default(),
            ShowNodeInfoRequest {
                instance: Some(identifier()),
            },
        )
        .await
        .map_err(|e| e.to_string())?
        .node_info
        .ok_or_else(|| "node info is unavailable".to_string())?;

    let peers = peer_client
        .list_peer(
            BaseController::default(),
            ListPeerRequest {
                instance: Some(identifier()),
            },
        )
        .await
        .map_err(|e| e.to_string())?
        .peer_infos;

    let routes = peer_client
        .list_route(
            BaseController::default(),
            ListRouteRequest {
                instance: Some(identifier()),
            },
        )
        .await
        .map_err(|e| e.to_string())?
        .routes;

    Ok((node_info, list_peer_route_pair(peers, routes)))
}

/// 查询本节点信息（与 `easytier-cli --output json node` 结构一致）。
pub async fn query_node(instance_id: Option<String>) -> Result<serde_json::Value, String> {
    let id = resolve_instance_id(instance_id).await?;
    let (node_info, _) = fetch_node_and_peer_routes(&id).await?;
    serde_json::to_value(&node_info).map_err(|e| e.to_string())
}

/// 查询对等节点列表（与 `easytier-cli --output json peer` 结构一致，首项为本地节点）。
pub async fn query_peer(instance_id: Option<String>) -> Result<serde_json::Value, String> {
    let id = resolve_instance_id(instance_id).await?;
    let (node_info, pairs) = fetch_node_and_peer_routes(&id).await?;
    let local_peer_id = node_info.peer_id;

    let mut items: Vec<PeerTableItem> = Vec::with_capacity(pairs.len() + 1);
    items.push(PeerTableItem::from(node_info));
    items.extend(
        pairs
            .into_iter()
            .map(|pair| PeerTableItem::from_pair(pair, local_peer_id)),
    );
    items.sort_by(compare_peer_items);

    serde_json::to_value(items).map_err(|e| e.to_string())
}

/// 查询路由表（序列化后的 Route 数组，含对端 proxy_cidrs）。
pub async fn query_routes(instance_id: Option<String>) -> Result<serde_json::Value, String> {
    let id = resolve_instance_id(instance_id).await?;
    let (_, pairs) = fetch_node_and_peer_routes(&id).await?;
    let routes: Vec<_> = pairs.into_iter().filter_map(|pair| pair.route).collect();
    serde_json::to_value(routes).map_err(|e| e.to_string())
}

/// 与 CLI `peer --output json` 对齐的表格项。
#[derive(Serialize)]
struct PeerTableItem {
    cidr: String,
    ipv4: String,
    hostname: String,
    cost: String,
    lat_ms: String,
    loss_rate: String,
    rx_bytes: String,
    tx_bytes: String,
    tunnel_proto: String,
    nat_type: String,
    id: String,
    version: String,
}

fn overlay_owner(route: &easytier::proto::api::instance::Route) -> Option<u32> {
    route.feature_flag.as_ref()?.overlay_owner_peer_id
}

/// DERP overlay 适配器在 peer 表中以 `overlay-<peer_id>` 显示（与 easytier-cli 2.7.2 对齐）。
fn route_display_name(route: &easytier::proto::api::instance::Route) -> String {
    if route.hostname.is_empty() && overlay_owner(route).is_some() {
        format!("overlay-{}", route.peer_id)
    } else {
        route.hostname.clone()
    }
}

fn peer_cost(route: &easytier::proto::api::instance::Route, local_peer_id: u32) -> String {
    if route.cost == 1 && overlay_owner(route) == Some(local_peer_id) {
        "ring".to_string()
    } else {
        easytier::utils::string::cost_to_str(route.cost)
    }
}

impl PeerTableItem {
    fn from_pair(pair: easytier::utils::PeerRoutePair, local_peer_id: u32) -> Self {
        let route = pair.route.clone().unwrap_or_default();
        let lat_ms = if route.cost == 1 {
            pair.get_latency_ms().unwrap_or(0.0)
        } else {
            route.path_latency_latency_first.unwrap_or_default() as f64
        };

        PeerTableItem {
            cidr: route
                .ipv4_addr
                .clone()
                .map(|ip| ip.to_string())
                .unwrap_or_default(),
            ipv4: route
                .ipv4_addr
                .and_then(|ip| ip.address)
                .map(|addr| addr.to_string())
                .unwrap_or_default(),
            hostname: route_display_name(&route),
            cost: peer_cost(&route, local_peer_id),
            lat_ms: format!("{:.2}", lat_ms),
            loss_rate: format!("{:.1}%", pair.get_loss_rate().unwrap_or(0.0) * 100.0),
            rx_bytes: humansize::format_size(pair.get_rx_bytes().unwrap_or(0), humansize::DECIMAL),
            tx_bytes: humansize::format_size(pair.get_tx_bytes().unwrap_or(0), humansize::DECIMAL),
            tunnel_proto: pair.get_conn_protos().unwrap_or_default().join(","),
            nat_type: pair.get_udp_nat_type(),
            id: route.peer_id.to_string(),
            version: if route.version.is_empty() {
                "unknown".to_string()
            } else {
                route.version
            },
        }
    }
}

impl From<NodeInfo> for PeerTableItem {
    fn from(node: NodeInfo) -> Self {
        PeerTableItem {
            cidr: node.ipv4_addr.clone(),
            ipv4: node
                .ipv4_addr
                .split('/')
                .next()
                .unwrap_or_default()
                .to_string(),
            hostname: node.hostname.clone(),
            cost: "Local".to_string(),
            lat_ms: "-".to_string(),
            loss_rate: "-".to_string(),
            rx_bytes: "-".to_string(),
            tx_bytes: "-".to_string(),
            tunnel_proto: "-".to_string(),
            nat_type: node
                .stun_info
                .map(|info| info.udp_nat_type().as_str_name().to_string())
                .unwrap_or_else(|| "Unknown".to_string()),
            id: node.peer_id.to_string(),
            version: node.version,
        }
    }
}

/// 排序与 CLI 保持一致：本地节点、公共服务器优先，其余按 IP、主机名。
fn compare_peer_items(a: &PeerTableItem, b: &PeerTableItem) -> Ordering {
    let a_is_local = a.cost == "Local";
    let b_is_local = b.cost == "Local";
    if a_is_local != b_is_local {
        return if a_is_local {
            Ordering::Less
        } else {
            Ordering::Greater
        };
    }

    let a_is_public = a
        .hostname
        .starts_with(easytier_core::peers::foreign_network::PUBLIC_SERVER_HOSTNAME_PREFIX);
    let b_is_public = b
        .hostname
        .starts_with(easytier_core::peers::foreign_network::PUBLIC_SERVER_HOSTNAME_PREFIX);
    if a_is_public != b_is_public {
        return if a_is_public {
            Ordering::Less
        } else {
            Ordering::Greater
        };
    }

    let a_ip = a
        .ipv4
        .parse::<IpAddr>()
        .unwrap_or(IpAddr::V4(Ipv4Addr::UNSPECIFIED));
    let b_ip = b
        .ipv4
        .parse::<IpAddr>()
        .unwrap_or(IpAddr::V4(Ipv4Addr::UNSPECIFIED));
    match a_ip.cmp(&b_ip) {
        Ordering::Equal => a.hostname.cmp(&b.hostname),
        other => other,
    }
}
