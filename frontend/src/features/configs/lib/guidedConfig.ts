/**
 * 引导模式（多步骤快速配置）的纯函数层
 *
 * 只处理「最小字段集 ↔ TOML」的映射、默认值与校验；不做 IO、不依赖组件状态。
 * 角色默认开关引用 CONFIG_TEMPLATES，模板变更自动生效；保存前仍需经过
 * tomlNormalize 的统一清洗（由 useGuidedConfig 负责）。
 */
import * as toml from 'smol-toml'
import { CONFIG_TEMPLATES } from '@/entities/config/defaultData'
import { isConfigNameTaken, isValidConfigName } from '@/shared/lib/configNameUtil'
import { splitTunnelUri } from '@/features/configs/lib/tunnelUri'
import { randomConfigId } from '@/features/configs/lib/newConfigDraft'

export type GuidedRole = 'client' | 'server'

export interface GuidedModel {
  role: GuidedRole | null
  configName: string
  networkName: string
  networkSecret: string
  peers: string[]
  listenPort: string
  addressMode: 'dhcp' | 'static'
  ipv4: string
  privateMode: boolean
}

export type GuidedErrorCode =
  | 'roleRequired'
  | 'configNameEmpty'
  | 'configNameInvalid'
  | 'configNameExists'
  | 'networkNameEmpty'
  | 'networkSecretEmpty'
  | 'peerEmpty'
  | 'peerInvalid'
  | 'portInvalid'
  | 'ipv4Invalid'

export type GuidedField =
  | 'role'
  | 'configName'
  | 'networkName'
  | 'networkSecret'
  | 'peers'
  | 'listenPort'
  | 'ipv4'

export type GuidedErrors = Partial<Record<GuidedField, GuidedErrorCode>>

export const GUIDED_DEFAULT_LISTEN_PORT = 11010
export const GUIDED_DEFAULT_SERVER_IPV4 = '10.126.126.1/24'
export const GUIDED_STEP_COUNT = 5

export const createGuidedModel = (androidLocalKernel = false): GuidedModel => ({
  // Android 本地内核已放开监听（引导式配置默认仍为客户端角色、不写入站端口），服务器角色不可用，直接以客户端进入
  role: androidLocalKernel ? 'client' : null,
  configName: '',
  networkName: '',
  networkSecret: '',
  // 客户端至少保留一行输入，避免空白步骤；服务器角色选择时会清空
  peers: androidLocalKernel ? [''] : [],
  listenPort: String(GUIDED_DEFAULT_LISTEN_PORT),
  addressMode: 'dhcp',
  ipv4: '',
  privateMode: false
})

/** 选择角色时应用该角色的地址/私有模式默认值（保留已填写的身份信息） */
export const applyGuidedRoleDefaults = (model: GuidedModel, role: GuidedRole): void => {
  model.role = role
  if (role === 'server') {
    model.addressMode = 'static'
    model.ipv4 = GUIDED_DEFAULT_SERVER_IPV4
    model.privateMode = true
    model.peers = []
    return
  }
  model.addressMode = 'dhcp'
  model.ipv4 = ''
  model.privateMode = false
  model.listenPort = String(GUIDED_DEFAULT_LISTEN_PORT)
  model.peers = model.peers.length ? model.peers : ['']
}

const isValidPortNumber = (port: number): boolean =>
  Number.isInteger(port) && port >= 1 && port <= 65535

export const isValidListenPort = (text: string): boolean => {
  const value = text.trim()
  if (!/^\d{1,5}$/.test(value)) return false
  return isValidPortNumber(Number(value))
}

/** 允许纯 IPv4 或带前缀的 CIDR（如 10.126.126.1/24） */
export const isValidIpv4 = (text: string): boolean => {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?:\/(\d{1,2}))?$/.exec(text.trim())
  if (!match) return false
  if (match.slice(1, 5).some((part) => Number(part) > 255)) return false
  if (match[5] !== undefined && Number(match[5]) > 32) return false
  return true
}

/**
 * 对端地址：host[:port]（IPv6 使用 [addr] 或 [addr]:port）。
 * 端口可省略，内核按协议默认端口连接；未加方括号的 IPv6 无法区分主机与端口，拒绝。
 */
export const isValidPeerUri = (uri: string): boolean => {
  const rest = splitTunnelUri(uri).rest.trim()
  if (!rest || /\s/.test(rest)) return false

  let host = rest
  let port: string | undefined
  if (rest.startsWith('[')) {
    const end = rest.indexOf(']')
    if (end <= 1) return false
    host = rest.slice(0, end + 1)
    const tail = rest.slice(end + 1)
    if (tail) {
      if (!tail.startsWith(':')) return false
      port = tail.slice(1)
    }
  } else {
    const index = rest.lastIndexOf(':')
    if (index >= 0) {
      if (rest.indexOf(':') !== index) return false
      host = rest.slice(0, index)
      port = rest.slice(index + 1)
    }
  }

  if (!host.trim()) return false
  return port === undefined ? true : isValidListenPort(port)
}

const validateConfigName = (
  name: string,
  existingNames: readonly string[],
  caseInsensitive: boolean
): GuidedErrorCode | null => {
  const value = name.trim()
  if (!value) return 'configNameEmpty'
  if (!isValidConfigName(value)) return 'configNameInvalid'
  if (isConfigNameTaken(value, existingNames, caseInsensitive)) return 'configNameExists'
  return null
}

export interface GuidedValidationOptions {
  existingNames?: readonly string[]
  caseInsensitive?: boolean
}

/** 校验指定步骤；第 1 步覆盖角色与配置名，其余步骤只校验本步字段 */
export const validateGuidedStep = (
  step: number,
  model: GuidedModel,
  options: GuidedValidationOptions = {}
): GuidedErrors => {
  const errors: GuidedErrors = {}
  const existing = options.existingNames ?? []

  if (step <= 1) {
    if (!model.role) errors.role = 'roleRequired'
    const nameError = validateConfigName(
      model.configName,
      existing,
      options.caseInsensitive === true
    )
    if (nameError) errors.configName = nameError
  }
  if (step === 2) {
    if (!model.networkName.trim()) errors.networkName = 'networkNameEmpty'
    if (!model.networkSecret.trim()) errors.networkSecret = 'networkSecretEmpty'
  }
  if (step === 3) {
    if (model.role === 'client') {
      const peers = model.peers.map((peer) => peer.trim()).filter(Boolean)
      if (!peers.length) errors.peers = 'peerEmpty'
      else if (peers.some((peer) => !isValidPeerUri(peer))) errors.peers = 'peerInvalid'
    } else if (!isValidListenPort(model.listenPort)) {
      errors.listenPort = 'portInvalid'
    }
  }
  if (step === 4 && model.addressMode === 'static' && !isValidIpv4(model.ipv4)) {
    errors.ipv4 = 'ipv4Invalid'
  }
  return errors
}

export const validateGuidedAll = (
  model: GuidedModel,
  options: GuidedValidationOptions = {}
): GuidedErrors => {
  const errors: GuidedErrors = {}
  for (let step = 1; step <= 4; step += 1) {
    Object.assign(errors, validateGuidedStep(step, model, options))
  }
  return errors
}

/** 从现有配置 TOML 中收集监听端口，用于服务器角色的端口避让 */
export const collectListenerPorts = (tomlTexts: readonly string[]): number[] => {
  const ports = new Set<number>()
  for (const text of tomlTexts) {
    try {
      const parsed = toml.parse(text) as Record<string, unknown>
      const listeners = Array.isArray(parsed.listeners) ? parsed.listeners : []
      for (const raw of listeners) {
        if (typeof raw !== 'string') continue
        const rest = splitTunnelUri(raw).rest.trim()
        const port = /^\d+$/.test(rest)
          ? Number(rest)
          : Number(rest.slice(rest.lastIndexOf(':') + 1))
        if (isValidPortNumber(port)) ports.add(port)
      }
    } catch {
      /* 单个配置解析失败不影响其它配置 */
    }
  }
  return [...ports].sort((a, b) => a - b)
}

/** 从 preferred 起找第一个未被占用的端口；超出 65535 回绕 */
export const findAvailableListenPort = (
  usedPorts: readonly number[],
  preferred = GUIDED_DEFAULT_LISTEN_PORT
): number => {
  const used = new Set(usedPorts)
  let port = Math.trunc(preferred)
  if (!isValidPortNumber(port)) port = GUIDED_DEFAULT_LISTEN_PORT
  for (let attempt = 0; attempt < 65535; attempt += 1) {
    if (!used.has(port)) return port
    port = port >= 65535 ? 1 : port + 1
  }
  return GUIDED_DEFAULT_LISTEN_PORT
}

export interface GuidedBuildOptions {
  instanceId?: string
  androidLocalKernel?: boolean
}

export const buildGuidedToml = (model: GuidedModel, options: GuidedBuildOptions = {}): string => {
  const role = model.role
  if (!role) throw new Error('guided role is required')

  const template = CONFIG_TEMPLATES.find((item) => item.id === role)
  const flags: Record<string, unknown> = { ...(template?.values.flags ?? {}) }
  if (role === 'server') {
    if (model.privateMode) flags.private_mode = true
    else delete flags.private_mode
  } else {
    delete flags.private_mode
  }
  if (options.androidLocalKernel) flags.bind_device = false

  const config: Record<string, unknown> = {
    instance_id: options.instanceId ?? randomConfigId(),
    instance_name: model.configName.trim()
  }

  if (model.addressMode === 'dhcp') {
    config.dhcp = true
  } else {
    config.dhcp = false
    config.ipv4 = model.ipv4.trim()
  }

  if (role === 'server') {
    const port = model.listenPort.trim()
    config.listeners = [`tcp://0.0.0.0:${port}`, `udp://0.0.0.0:${port}`]
  } else {
    const peers = model.peers
      .map((peer) => peer.trim())
      .filter(Boolean)
      .map((uri) => ({ uri }))
    if (peers.length) config.peer = peers
  }

  config.network_identity = {
    network_name: model.networkName.trim(),
    network_secret: model.networkSecret
  }
  if (Object.keys(flags).length) config.flags = flags

  return toml.stringify(config)
}
