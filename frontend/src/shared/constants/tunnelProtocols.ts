/**
 * EasyTier 隧道协议元数据（对端 / 监听器 / Web 配置共用）。
 *
 * 默认端口与内核 `protocol_default_port` 保持一致；URL 省略端口时内核按此连接。
 * faketcp 需要 raw socket 权限，不进入常规选项。
 */

export const TUNNEL_PROTOCOLS = ['tcp', 'udp', 'wg', 'quic', 'ws', 'wss'] as const

export type TunnelProtocol = (typeof TUNNEL_PROTOCOLS)[number]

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

export const defaultTunnelPort = (protocol: string): number | undefined =>
  DEFAULT_TUNNEL_PORTS[protocol.toLowerCase() as TunnelProtocol]
