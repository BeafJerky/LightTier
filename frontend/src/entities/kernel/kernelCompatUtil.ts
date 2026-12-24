/**
 * 内核版本解析与配置兼容校验（纯函数，便于单测）
 *
 * 设计边界：
 * - 版本探测失败（null）→ 只返回「无法检测版本」警告，不做严格拦截；
 * - 版本在已知区间内 → flags 白名单按引入版本推导，v2.7.0 起未知 flags 视为 error；
 * - 版本超出已知区间 → 跳过 flags 与 vpn_portal_config 键级校验，避免误报未来版本。
 */
import {
  CORE_FEATURE_MIN_VERSION,
  CORE_FLAG_ADDITIONS,
  CORE_FLAG_BASELINE,
  CORE_TOP_LEVEL_FIELD_BASELINE,
  CORE_TOP_LEVEL_FIELD_GROUPS,
  CORE_TOP_LEVEL_FIELD_REMOVED,
  CORE_VERSION_BASELINE,
  CORE_VERSION_LATEST_KNOWN,
  VPN_PORTAL_LEGACY_FIELDS,
  VPN_PORTAL_V2_CLIENT_FIELDS,
  VPN_PORTAL_V2_FIELDS,
  type CoreFeature
} from '@/entities/kernel/kernelCompat'
import { isDerpPeerUri } from '@/entities/config/derpMap'

export type CoreVersionTuple = [number, number, number]

export type CoreVpnPortalFormat = 'legacy' | 'v2.7'
export type CoreServiceArgsStyle = 'positional' | 'named'

export interface CoreCapabilities {
  /** 归一化版本号（带 v，如 v2.6.4） */
  version: string
  versionNum: CoreVersionTuple
  /** 是否处于注册表已知区间（超出区间时 flags 白名单不可用） */
  known: boolean
  /** 当前版本允许的 flags；null = 无法校验（未知版本） */
  flags: ReadonlySet<string> | null
  /** 未知 flags 是否会导致启动失败（v2.7.0+） */
  flagsStrict: boolean
  features: Record<CoreFeature, boolean>
  vpnPortalFormat: CoreVpnPortalFormat
  serviceCoreArgs: CoreServiceArgsStyle
}

export interface CompatIssue {
  level: 'error' | 'warning'
  /** i18n key：coreCompat.<code> */
  code: string
  params?: Record<string, string | number>
}

const isPlainObject = (value: unknown): value is Record<string, any> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isEmptyString = (value: unknown): boolean => typeof value === 'string' && !value.trim()

/** 必填字段缺失判定：undefined / null / 空白字符串 */
const isMissingValue = (value: unknown): boolean =>
  value === undefined || value === null || isEmptyString(value)

/** UTF-8 字节长度（与内核 Rust `String::len` 对齐） */
const utf8ByteLength = (value: string): number => {
  let bytes = 0
  for (const char of value) {
    const codePoint = char.codePointAt(0) ?? 0
    bytes += codePoint <= 0x7f ? 1 : codePoint <= 0x7ff ? 2 : codePoint <= 0xffff ? 3 : 4
  }
  return bytes
}

/** DERP 密钥字符类别数：小写 / 大写 / 数字 / 其他（与内核 validate_derp_settings 对齐） */
const derpSecretClassCount = (value: string): number => {
  let lower = false
  let upper = false
  let numeric = false
  let other = false
  for (const char of value) {
    if (/\p{Ll}/u.test(char)) lower = true
    else if (/\p{Lu}/u.test(char)) upper = true
    else if (/\p{N}/u.test(char)) numeric = true
    else other = true
  }
  return Number(lower) + Number(upper) + Number(numeric) + Number(other)
}

const DERP_RESERVED_NETWORK_NAMES = new Set([
  'default',
  'easytier',
  'mesh',
  'network',
  'test',
  'vpn'
])
const DERP_MIN_SECRET_BYTES = 16

const compareTuple = (a: CoreVersionTuple, b: CoreVersionTuple): number =>
  a[0] - b[0] || a[1] - b[1] || a[2] - b[2]

/** 从任意版本串中提取 x.y.z（兼容 `easytier-cli 2.6.4`、`v2.6.4`、`2.6.4`） */
export const parseVersionTuple = (raw: string | null | undefined): CoreVersionTuple | null => {
  if (typeof raw !== 'string') return null
  const matched = raw.match(/\bv?(\d+)\.(\d+)\.(\d+)/i)
  if (!matched) return null
  const tuple: CoreVersionTuple = [Number(matched[1]), Number(matched[2]), Number(matched[3])]
  if (tuple.some((n) => !Number.isFinite(n))) return null
  return tuple
}

/** 归一化版本号：探测输出 → `vX.Y.Z`；无法解析返回 null */
export const parseCoreVersion = (raw: unknown): string | null => {
  const tuple = parseVersionTuple(typeof raw === 'string' ? raw : '')
  return tuple ? `v${tuple.join('.')}` : null
}

/** 版本比较：无法解析时按相等处理（宽松策略） */
export const compareCoreVersion = (a: string | null, b: string | null): number => {
  const ta = parseVersionTuple(a)
  const tb = parseVersionTuple(b)
  if (!ta || !tb) return 0
  return compareTuple(ta, tb)
}

const versionAtLeast = (version: string, min: string): boolean =>
  compareCoreVersion(version, min) >= 0

/**
 * 解析版本为能力集合；版本串无法解析时返回 null（调用方走宽松降级）
 */
export const resolveCoreCapabilities = (version: string | null): CoreCapabilities | null => {
  const versionNum = parseVersionTuple(version)
  if (!versionNum || !version) return null
  const normalized = `v${versionNum.join('.')}`
  const known =
    compareTuple(versionNum, parseVersionTuple(CORE_VERSION_BASELINE)!) >= 0 &&
    compareTuple(versionNum, parseVersionTuple(CORE_VERSION_LATEST_KNOWN)!) <= 0

  let flags: Set<string> | null = null
  if (known) {
    flags = new Set(CORE_FLAG_BASELINE)
    CORE_FLAG_ADDITIONS.forEach(({ since, flags: added }) => {
      if (versionAtLeast(normalized, since)) added.forEach((flag) => flags!.add(flag))
    })
  }

  const features = Object.fromEntries(
    (Object.keys(CORE_FEATURE_MIN_VERSION) as CoreFeature[]).map((feature) => [
      feature,
      versionAtLeast(normalized, CORE_FEATURE_MIN_VERSION[feature])
    ])
  ) as Record<CoreFeature, boolean>

  return {
    version: normalized,
    versionNum,
    known,
    flags,
    flagsStrict: versionAtLeast(normalized, 'v2.7.0'),
    features,
    vpnPortalFormat: versionAtLeast(normalized, 'v2.7.0') ? 'v2.7' : 'legacy',
    serviceCoreArgs: versionAtLeast(normalized, 'v2.7.0') ? 'named' : 'positional'
  }
}

/** 功能是否受支持：未知版本一律返回 true（显示字段，不阻断用户） */
export const isCoreFeatureSupported = (
  feature: CoreFeature,
  caps: CoreCapabilities | null
): boolean => (caps ? caps.features[feature] : true)

/** flag 是否为当前内核合法键：未知版本/白名单不可用一律返回 true（不隐藏） */
export const isCoreFlagSupported = (flag: string, caps: CoreCapabilities | null): boolean =>
  caps?.flags ? caps.flags.has(flag) : true

/**
 * 顶层字段在当前内核是否可用（表单显隐/只读判断的唯一入口）。
 * - 未登记字段与未知版本一律放行，保持对更高版本的向前兼容
 * - rpc_portal 仍由表单自身的 CLI 迁移逻辑处理，这里只反映「TOML 是否读取」
 */
export const isCoreTopLevelFieldSupported = (
  field: string,
  caps: CoreCapabilities | null
): boolean => {
  if (!caps) return true
  const removed = CORE_TOP_LEVEL_FIELD_REMOVED.find((entry) => entry.fields.includes(field))
  if (removed && versionAtLeast(caps.version, removed.since)) return false
  const group = CORE_TOP_LEVEL_FIELD_GROUPS.find((entry) => entry.fields.includes(field))
  const minVersion =
    group?.since ?? (CORE_TOP_LEVEL_FIELD_BASELINE.includes(field) ? CORE_VERSION_BASELINE : null)
  if (!minVersion) return true
  return versionAtLeast(caps.version, minVersion)
}

/** 当前内核不支持的配置项（来自配置文件原文，供表单锁定展示与原样保留） */
export interface UnsupportedConfigEntries {
  flags: Record<string, unknown>
  topLevel: Record<string, unknown>
}

/**
 * 收集配置文件中存在、但当前内核版本不支持/已移除的配置项。
 *
 * - flags：仅在内核白名单可判定时收集（未知版本视为全部支持，避免误锁）
 * - 顶层字段：按引入版本与移除版本判断；rpc_portal 由 LightTier 转 CLI 参数，桌面端仍生效，不锁定
 * - 返回值只包含原值，不参与任何表单转换；调用方应在保存时原样写回
 */
export const collectUnsupportedConfigEntries = (
  config: unknown,
  caps: CoreCapabilities | null
): UnsupportedConfigEntries => {
  const result: UnsupportedConfigEntries = { flags: {}, topLevel: {} }
  if (!isPlainObject(config) || !caps) return result

  if (isPlainObject(config.flags) && caps.flags) {
    Object.entries(config.flags).forEach(([key, value]) => {
      if (!caps.flags!.has(key)) result.flags[key] = value
    })
  }

  // 早于引入版本：字段存在即归入未兼容
  CORE_TOP_LEVEL_FIELD_GROUPS.forEach(({ fields, since }) => {
    if (compareCoreVersion(caps.version, since) >= 0) return
    fields.forEach((field) => {
      if (field in config) result.topLevel[field] = config[field]
    })
  })

  // 从某版本起被移除：配置文件中的旧值不再生效
  CORE_TOP_LEVEL_FIELD_REMOVED.forEach(({ fields, since }) => {
    if (compareCoreVersion(caps.version, since) < 0) return
    fields.forEach((field) => {
      // rpc_portal 由 LightTier 转为 CLI 参数，桌面端仍生效；不能归入“未兼容”
      if (field === 'rpc_portal') return
      if (field in config) result.topLevel[field] = config[field]
    })
  })

  // dhcp 在 v2.7.1 起兼容 CIDR 字符串；旧内核只接受布尔值，字符串会导致解析失败
  if (
    typeof (config as Record<string, unknown>).dhcp === 'string' &&
    compareCoreVersion(caps.version, 'v2.7.1') < 0
  ) {
    result.topLevel.dhcp = (config as Record<string, unknown>).dhcp
  }

  return result
}

/**
 * 配置兼容性检查
 * @param config 已解析的 TOML 对象
 * @param version 已安装内核版本（归一化/原始串均可），null 表示未检测到
 */
export const checkConfigCompat = (config: unknown, version: string | null): CompatIssue[] => {
  if (!isPlainObject(config)) return []
  const caps = resolveCoreCapabilities(version)
  if (!caps) return [{ level: 'warning', code: 'unknownVersion', params: {} }]

  const issues: CompatIssue[] = []
  const push = (level: CompatIssue['level'], code: string, params?: CompatIssue['params']) =>
    issues.push({ level, code, params })

  // === flags 白名单 ===
  // v2.7.0 起 pbjson 严格反序列化，未知键直接拒绝启动；旧版本静默忽略
  if (isPlainObject(config.flags) && caps.flags) {
    Object.keys(config.flags).forEach((flag) => {
      if (caps.flags!.has(flag)) return
      if (caps.flagsStrict) {
        push('error', 'flagUnknownStrict', { flag, version: caps.version })
      } else {
        push('warning', 'flagUnknownIgnored', { flag, version: caps.version })
      }
    })
  }

  // === vpn_portal_config 结构 ===
  // 超出注册表已知区间时结构可能已变化，跳过键级/必填校验，避免误拦未来版本
  if (caps.known && isPlainObject(config.vpn_portal_config)) {
    const vpn = config.vpn_portal_config
    if (caps.vpnPortalFormat === 'v2.7') {
      const allowed = new Set<string>(VPN_PORTAL_V2_FIELDS)
      Object.keys(vpn).forEach((field) => {
        // client_cidr 单独给出可操作的迁移提示，避免重复报“未知字段”
        if (field === 'client_cidr') return
        if (!allowed.has(field)) {
          push('error', 'vpnUnknownField', {
            field: `vpn_portal_config.${field}`,
            version: caps.version
          })
        }
      })
      if ('client_cidr' in vpn) {
        push('error', 'vpnClientCidrRemoved', { version: caps.version })
      }
      if (isMissingValue(vpn.wireguard_listen)) {
        push('error', 'vpnWireguardListenRequired', { version: caps.version })
      }
      if (Array.isArray(vpn.clients)) {
        const clientAllowed = new Set<string>(VPN_PORTAL_V2_CLIENT_FIELDS)
        vpn.clients.forEach((client: unknown, index: number) => {
          if (!isPlainObject(client)) return
          Object.keys(client).forEach((field) => {
            if (!clientAllowed.has(field)) {
              push('error', 'vpnUnknownField', {
                field: `vpn_portal_config.clients[${index}].${field}`,
                version: caps.version
              })
            }
          })
          // name / virtual_ip 为必填（Ipv4Inet），缺失时内核解析失败
          for (const key of ['name', 'virtual_ip'] as const) {
            if (isMissingValue(client[key])) {
              push('error', 'vpnFieldRequired', {
                field: `vpn_portal_config.clients[${index}].${key}`,
                version: caps.version
              })
            }
          }
        })
      }
    } else {
      const legacyAllowed = new Set<string>(VPN_PORTAL_LEGACY_FIELDS)
      // 旧结构 client_cidr / wireguard_listen 均为必填（无 serde default）
      if (isMissingValue(vpn.client_cidr)) {
        push('error', 'vpnClientCidrRequired', { version: caps.version })
      }
      if (isMissingValue(vpn.wireguard_listen)) {
        push('error', 'vpnWireguardListenRequired', { version: caps.version })
      }
      Object.keys(vpn).forEach((field) => {
        if (legacyAllowed.has(field)) return
        // 旧内核宽松解析：v2.7.0 新增字段/未知字段会被静默忽略，不阻断启动
        push('warning', 'vpnFieldIgnored', {
          field: `vpn_portal_config.${field}`,
          version: caps.version
        })
      })
    }
  }

  // === 顶层字段引入版本 ===
  CORE_TOP_LEVEL_FIELD_GROUPS.forEach(({ fields, since }) => {
    if (!versionAtLeast(caps.version, since)) {
      fields.forEach((field) => {
        if (field in config) {
          push('warning', 'fieldNeedsVersion', {
            field,
            since,
            version: caps.version
          })
        }
      })
    }
  })

  // === 顶层字段移除版本（配置文件中的值不再生效） ===
  CORE_TOP_LEVEL_FIELD_REMOVED.forEach(({ fields, since }) => {
    if (!versionAtLeast(caps.version, since)) return
    fields.forEach((field) => {
      if (!(field in config)) return
      // rpc_portal 由 LightTier 转成 CLI 参数，桌面端仍生效；不能沿用“被忽略”提示
      if (field === 'rpc_portal') {
        push('warning', 'rpcPortalCliOnly', { since, version: caps.version })
        return
      }
      push('warning', 'fieldIgnoredSince', {
        field,
        since,
        version: caps.version
      })
    })
  })

  // === 压缩算法枚举（Lzo 自 v2.7.1 起才存在） ===
  // 旧内核的 CompressionAlgoPb 没有 Lzo，写入该值会被内核拒绝
  if (isPlainObject(config.flags)) {
    const algo = config.flags.data_compress_algo
    if (algo === 'Lzo' && !versionAtLeast(caps.version, 'v2.7.1')) {
      push('error', 'compressAlgoNeedsVersion', {
        algo,
        since: 'v2.7.1',
        version: caps.version
      })
    }
  }

  // === dhcp 网段写法（v2.7.1+） ===
  // 旧内核按布尔解析 dhcp，字符串会直接导致配置解析失败
  if (typeof config.dhcp === 'string' && !versionAtLeast(caps.version, 'v2.7.1')) {
    push('error', 'dhcpCidrNeedsVersion', { since: 'v2.7.1', version: caps.version })
  }

  // === DERP 对端（v2.7.2+） ===
  // derp:// 自 v2.7.2 起才被内核识别；启用时内核在加载配置阶段强校验身份与安全模式
  const peerRows = Array.isArray(config.peer) ? config.peer : []
  const hasDerpPeer = peerRows.some((row) => isPlainObject(row) && isDerpPeerUri(row.uri))
  if (hasDerpPeer) {
    if (!versionAtLeast(caps.version, 'v2.7.2')) {
      push('error', 'derpNeedsVersion', { since: 'v2.7.2', version: caps.version })
    } else {
      const identity = isPlainObject(config.network_identity) ? config.network_identity : {}
      const rawName = typeof identity.network_name === 'string' ? identity.network_name : ''
      const trimmedName = rawName.trim()
      const nameLength = [...trimmedName].length
      if (nameLength < 3 || nameLength > 64) {
        push('error', 'derpNetworkNameLength', { version: caps.version })
      } else if (DERP_RESERVED_NETWORK_NAMES.has(trimmedName.toLowerCase())) {
        push('error', 'derpNetworkNameReserved', { version: caps.version })
      }
      const secureMode = isPlainObject(config.secure_mode) ? config.secure_mode : undefined
      if (secureMode?.enabled === false) {
        push('error', 'derpSecureModeDisabled', { version: caps.version })
      }
      const secret = typeof identity.network_secret === 'string' ? identity.network_secret : ''
      const hasSecret = secret !== ''
      const hasIdentity = isPlainObject(config.network_identity)
      // 内核把「安全模式开启 + 无网络密钥」视为凭据节点，DERP 不支持凭据认证
      if (hasIdentity && secureMode?.enabled === true && !hasSecret) {
        push('error', 'derpCredentialUnsupported', { version: caps.version })
      } else if (!hasSecret || secret.trim() === '') {
        push('error', 'derpSecretRequired', { version: caps.version })
      } else if (utf8ByteLength(secret) < DERP_MIN_SECRET_BYTES) {
        push('error', 'derpSecretTooShort', {
          min: DERP_MIN_SECRET_BYTES,
          version: caps.version
        })
      } else if (derpSecretClassCount(secret) < 2) {
        push('error', 'derpSecretClasses', { version: caps.version })
      }
    }
  }

  // === 端口转发备注（v2.7.2+） ===
  // ≤v2.7.1 的 PortForwardConfig 未启用 deny_unknown_fields：旧内核静默忽略 comment
  if (!versionAtLeast(caps.version, 'v2.7.2') && Array.isArray(config.port_forward)) {
    const hasComment = config.port_forward.some((row) => isPlainObject(row) && 'comment' in row)
    if (hasComment) {
      push('warning', 'portForwardCommentNeedsVersion', {
        since: 'v2.7.2',
        version: caps.version
      })
    }
  }

  // === peer_public_key（v2.6.0+） ===
  if (!versionAtLeast(caps.version, 'v2.6.0') && Array.isArray(config.peer)) {
    const hasPublicKey = config.peer.some(
      (peer: unknown) => isPlainObject(peer) && 'peer_public_key' in peer
    )
    if (hasPublicKey) {
      push('warning', 'fieldNeedsVersion', {
        field: 'peer.peer_public_key',
        since: 'v2.6.0',
        version: caps.version
      })
    }
  }

  // 错误优先展示，同级保持发现顺序
  return issues.sort((a, b) => (a.level === b.level ? 0 : a.level === 'error' ? -1 : 1))
}
