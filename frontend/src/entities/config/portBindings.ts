/**
 * 本地绑定端口提取（纯函数）
 *
 * 用于 Android 多实例启动前的端口冲突预检：只统计会真正 listen 的字段
 * （listeners / rpc_portal / socks5_proxy / vpn_portal_config.wireguard_listen / port_forward.bind_addr），
 * 忽略 mapped_listeners 等对外声明地址。TCP 与 UDP 同端口互不冲突。
 */

export type BindProto = 'tcp' | 'udp'

export interface BindPort {
  port: number
  proto: BindProto
}

export interface RunningPortSet {
  /** 配置文件名（含 .toml） */
  configFile: string
  ports: BindPort[]
}

const protoFromScheme = (scheme: string): BindProto => {
  const normalized = scheme.toLowerCase()
  // wg / quic / udp 都走 UDP；其余按 TCP 处理
  return normalized === 'udp' || normalized === 'wg' || normalized === 'quic' ? 'udp' : 'tcp'
}

const portFromUrl = (raw: string): { port: number; proto: BindProto } | null => {
  const scheme = raw.includes('://') ? raw.slice(0, raw.indexOf('://')).toLowerCase() : ''
  const proto = protoFromScheme(scheme)
  try {
    const url = new URL(raw)
    const port = Number(url.port)
    if (Number.isInteger(port) && port > 0 && port <= 65535) return { port, proto }
  } catch {
    // 落到正则回退
  }
  // 部分 Android WebView 对自定义 scheme（tcp:// 等）不填 URL.port，改为直接取 :port
  const match = raw.match(/:(\d{1,5})(?:\/|$)/)
  if (!match) return null
  const port = Number(match[1])
  if (!Number.isInteger(port) || port <= 0 || port > 65535) return null
  return { port, proto }
}

const portFromHostPort = (raw: string, proto: BindProto): BindPort | null => {
  const text = String(raw).trim()
  if (!text) return null
  const idx = text.lastIndexOf(':')
  const candidate = idx >= 0 ? text.slice(idx + 1) : text
  const port = Number(candidate)
  if (!Number.isInteger(port) || port <= 0 || port > 65535) return null
  return { port, proto }
}

const pushUnique = (out: BindPort[], entry: BindPort | null) => {
  if (!entry) return
  if (out.some((item) => item.port === entry.port && item.proto === entry.proto)) return
  out.push(entry)
}

const isPlainObject = (value: unknown): value is Record<string, any> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** 从一份 TOML 配置对象中提取所有本地绑定端口 */
export function collectBindPorts(config: unknown): BindPort[] {
  if (!isPlainObject(config)) return []
  const out: BindPort[] = []

  if (Array.isArray(config.listeners)) {
    for (const listener of config.listeners) {
      if (typeof listener !== 'string') continue
      pushUnique(out, portFromUrl(listener))
    }
  }

  if (typeof config.rpc_portal === 'string') {
    pushUnique(out, portFromHostPort(config.rpc_portal, 'tcp'))
  }

  if (typeof config.socks5_proxy === 'string') {
    const parsed = portFromUrl(config.socks5_proxy)
    pushUnique(out, parsed ? { port: parsed.port, proto: 'tcp' } : null)
  }

  if (isPlainObject(config.vpn_portal_config)) {
    const listen = config.vpn_portal_config.wireguard_listen
    if (typeof listen === 'string') {
      pushUnique(out, portFromHostPort(listen, 'udp'))
    }
  }

  if (Array.isArray(config.port_forward)) {
    for (const forward of config.port_forward) {
      if (typeof forward === 'string') {
        const parsed = portFromUrl(forward)
        pushUnique(out, parsed)
        continue
      }
      if (!isPlainObject(forward) || typeof forward.bind_addr !== 'string') continue
      const proto: BindProto = forward.proto === 'udp' ? 'udp' : 'tcp'
      const fromUrl = portFromUrl(forward.bind_addr)
      pushUnique(
        out,
        fromUrl ? { port: fromUrl.port, proto } : portFromHostPort(forward.bind_addr, proto)
      )
    }
  }

  return out
}

/** 目标配置与运行中配置的端口冲突（同端口同协议才冲突） */
export function findPortConflicts(
  target: BindPort[],
  running: RunningPortSet[]
): { port: number; conflictConfig: string }[] {
  const seen = new Set<string>()
  const conflicts: { port: number; conflictConfig: string }[] = []
  for (const wanted of target) {
    for (const other of running) {
      const hit = other.ports.some(
        (used) => used.port === wanted.port && used.proto === wanted.proto
      )
      if (!hit) continue
      const key = `${wanted.port}:${other.configFile}`
      if (seen.has(key)) continue
      seen.add(key)
      conflicts.push({ port: wanted.port, conflictConfig: other.configFile })
    }
  }
  return conflicts
}
