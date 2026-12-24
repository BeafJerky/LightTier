/**
 * EasyTier 隧道协议元数据（对端 / 监听器 / Web 配置共用）。
 *
 * 默认端口与内核 `protocol_default_port` 保持一致；URL 省略端口时内核按此连接。
 * faketcp 需要 raw socket 权限，不进入常规选项。
 * derp 仅可作为对端（v2.7.2+），不能用于监听器与 Web 配置。
 */

export const TUNNEL_PROTOCOLS = ['tcp', 'udp', 'wg', 'quic', 'ws', 'wss'] as const

export type TunnelProtocol = (typeof TUNNEL_PROTOCOLS)[number]

/** 对端可选协议：在常规隧道协议上追加 DERP（按内核版本门控显示） */
export const PEER_TUNNEL_PROTOCOLS = [...TUNNEL_PROTOCOLS, 'derp'] as const

export const DERP_PROTOCOL = 'derp'
export const DERP_DEFAULT_PORT = 443

export const DEFAULT_TUNNEL_PORTS: Record<TunnelProtocol, number> = {
  tcp: 11010,
  udp: 11010,
  wg: 11011,
  quic: 11012,
  ws: 11011,
  wss: 11012
}

const PROTOCOL_SET = new Set<string>(TUNNEL_PROTOCOLS)

export const isTunnelProtocol = (value: string): value is TunnelProtocol =>
  PROTOCOL_SET.has(value.toLowerCase())

export const defaultTunnelPort = (protocol: string): number | undefined => {
  const normalized = protocol.toLowerCase()
  if (normalized === DERP_PROTOCOL) return DERP_DEFAULT_PORT
  return DEFAULT_TUNNEL_PORTS[normalized as TunnelProtocol]
}
