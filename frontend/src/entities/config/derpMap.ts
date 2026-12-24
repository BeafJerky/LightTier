/**
 * DERP map 解析与对端去重（纯函数，规则与 EasyTier v2.7.2 的 derp_map.rs 对齐）。
 *
 * 输入为兼容 Tailscale DERP 协议的 map JSON：`{"Regions":{"1":{"RegionID":1,"Nodes":[...]}}}`。
 * 解析结果展开为 `derp://host:port` 对端（DERPPort 缺省 443），跳过 STUNOnly 节点。
 */
export const DERP_MAP_MAX_BYTES = 1024 * 1024
const MAX_REGIONS = 256
const MAX_NODES_PER_REGION = 32
const MAX_HOST_LEN = 253
const MAX_LABEL_LEN = 63
const DEFAULT_DERP_PORT = 443
const HOST_LABEL = /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/

export type DerpMapParseError = 'invalid_map' | 'no_nodes'

export type DerpMapParseResult =
  | { ok: true; peers: string[] }
  | { ok: false; error: DerpMapParseError }

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isValidPort = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 65535

const isValidHost = (host: string): boolean => {
  if (host.length === 0 || host.length > MAX_HOST_LEN) return false
  return host.split('.').every((label) => label.length <= MAX_LABEL_LEN && HOST_LABEL.test(label))
}

export const parseDerpMapText = (text: string): DerpMapParseResult => {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { ok: false, error: 'invalid_map' }
  }
  if (!isPlainObject(raw) || !isPlainObject(raw.Regions)) {
    return { ok: false, error: 'invalid_map' }
  }
  const entries = Object.entries(raw.Regions)
  if (entries.length > MAX_REGIONS) return { ok: false, error: 'invalid_map' }

  const peers: string[] = []
  for (const [key, regionValue] of entries) {
    if (!/^\d+$/.test(key)) return { ok: false, error: 'invalid_map' }
    const keyId = Number(key)
    if (!Number.isInteger(keyId) || keyId <= 0 || keyId > 0xffffffff) {
      return { ok: false, error: 'invalid_map' }
    }
    if (!isPlainObject(regionValue) || !Array.isArray(regionValue.Nodes)) {
      return { ok: false, error: 'invalid_map' }
    }
    const regionId = regionValue.RegionID
    if (typeof regionId !== 'number' || !Number.isInteger(regionId) || regionId !== keyId) {
      return { ok: false, error: 'invalid_map' }
    }
    if (regionValue.Nodes.length > MAX_NODES_PER_REGION) {
      return { ok: false, error: 'invalid_map' }
    }
    for (const nodeValue of regionValue.Nodes) {
      if (!isPlainObject(nodeValue)) return { ok: false, error: 'invalid_map' }
      const nodeRegionId = nodeValue.RegionID
      const host = nodeValue.HostName
      const stunOnly = nodeValue.STUNOnly ?? false
      const insecure = nodeValue.InsecureForTests ?? false
      const rawPort = nodeValue.DERPPort ?? 0
      if (
        typeof nodeRegionId !== 'number' ||
        typeof host !== 'string' ||
        typeof stunOnly !== 'boolean' ||
        typeof insecure !== 'boolean' ||
        !isValidPort(rawPort)
      ) {
        return { ok: false, error: 'invalid_map' }
      }
      // 与上游一致：STUNOnly 节点直接跳过，不参与其余字段校验
      if (stunOnly) continue
      if (nodeRegionId !== regionId || insecure) return { ok: false, error: 'invalid_map' }
      if (!isValidHost(host)) return { ok: false, error: 'invalid_map' }
      const port = rawPort === 0 ? DEFAULT_DERP_PORT : rawPort
      peers.push(`derp://${host}:${port}`)
    }
  }
  if (!peers.length) return { ok: false, error: 'no_nodes' }
  return { ok: true, peers }
}

export const isDerpPeerUri = (uri: unknown): boolean =>
  typeof uri === 'string' && /^derp:\/\//i.test(uri.trim())

/** DERP 对端去重键：主机小写并补齐默认端口 443（与官方 peerKey 规则一致） */
export const normalizeDerpPeerKey = (uri: string): string => {
  const value = uri.trim().toLowerCase()
  const match = value.match(/^derp:\/\/([^/:]+)(?::(\d+))?\/?$/)
  return match ? `derp://${match[1]}:${Number(match[2] ?? DEFAULT_DERP_PORT)}` : value
}

export const mergeDerpPeers = (
  existing: readonly string[],
  incoming: readonly string[]
): { toAdd: string[]; added: number; skipped: number } => {
  const known = new Set(existing.map(normalizeDerpPeerKey))
  const toAdd: string[] = []
  for (const raw of incoming) {
    const uri = raw.trim()
    if (!uri) continue
    const key = normalizeDerpPeerKey(uri)
    if (known.has(key)) continue
    known.add(key)
    toAdd.push(uri)
  }
  return { toAdd, added: toAdd.length, skipped: incoming.length - toAdd.length }
}
