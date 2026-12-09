/**
 * Android VPN 编排的纯函数（无副作用，便于单测）
 *
 * - normalizeVpnTarget：把 Rust 侧 MobileTunConfig 归一为可比较的目标（排序 + 折叠空 dns）
 * - vpnTargetsEqual：判断两份目标是否等价（成员/地址/路由/DNS 任一差异都算变化）
 * - pickReconcileMembers：从 list_instances 结果中分出可挂载、等待虚拟 IP、失败三类成员
 */

/** 与 Rust 侧 `MobileTunConfig`（easytier::instance::factory::MobileTunConfig）序列化结构一致 */
export interface NativeMobileTunConfig {
  instance_ids: string[]
  addresses: string[]
  routes: string[]
  dns?: string | null
  rejected: { instance_id: string; error: string }[]
}

/** 归一后的 VPN 目标（已排序，dns 用 undefined 表示无） */
export interface VpnTarget {
  instanceIds: string[]
  addresses: string[]
  routes: string[]
  dns?: string
}

/** 参与共享 TUN 决策的实例字段（list_instances 的子集） */
export interface TunCandidate {
  instance_id: string
  config_file: string | null
  running: boolean
  virtual_ipv4: string | null
  no_tun: boolean
  error_msg: string | null
}

export function normalizeVpnTarget(
  config: Pick<NativeMobileTunConfig, 'instance_ids' | 'addresses' | 'routes' | 'dns'>
): VpnTarget {
  return {
    instanceIds: [...config.instance_ids].sort(),
    addresses: [...config.addresses].sort(),
    routes: [...config.routes].sort(),
    dns: config.dns ?? undefined
  }
}

export function vpnTargetsEqual(a: VpnTarget | null, b: VpnTarget | null): boolean {
  if (!a || !b) return false
  return (
    a.instanceIds.join('|') === b.instanceIds.join('|') &&
    a.addresses.join('|') === b.addresses.join('|') &&
    a.routes.join('|') === b.routes.join('|') &&
    (a.dns ?? '') === (b.dns ?? '')
  )
}

export function pickReconcileMembers(instances: TunCandidate[]): {
  usable: string[]
  waiting: string[]
  failed: { id: string; error: string }[]
} {
  const usable: string[] = []
  const waiting: string[] = []
  const failed: { id: string; error: string }[] = []
  for (const instance of instances) {
    if (!instance.config_file || instance.no_tun) continue
    // 启动失败的实例在管理器中是 Stopped（running=false），必须先看 error_msg，
    // 否则失败会被当成“未运行”静默丢弃，用户看不到任何原因
    if (instance.error_msg) {
      failed.push({ id: instance.instance_id, error: instance.error_msg })
      continue
    }
    if (!instance.running) continue
    if (!instance.virtual_ipv4) {
      waiting.push(instance.instance_id)
      continue
    }
    usable.push(instance.instance_id)
  }
  return { usable, waiting, failed }
}

export type RejectedMemberReason =
  | { kind: 'overlap'; cidr: string; otherInstanceId: string }
  | { kind: 'other' }

/**
 * 解析内核拒绝成员的原因。
 * 典型重叠错误：
 * `shared virtual NIC destination 192.168.5.0/24 overlaps member <uuid> destination 192.168.5.27`
 */
export function parseMemberError(error: string): RejectedMemberReason {
  const match = error.match(
    /destination\s+([0-9a-fA-F:.]+(?:\/\d{1,3})?)\s+overlaps\s+member\s+([0-9a-fA-F-]{32,36})/i
  )
  if (match) {
    return { kind: 'overlap', cidr: match[1], otherInstanceId: match[2] }
  }
  return { kind: 'other' }
}
