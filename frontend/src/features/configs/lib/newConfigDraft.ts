/**
 * 新建配置的初始 TOML
 *
 * 所有新建入口（桌面弹窗、Android 新增页、引导模式）共用：
 * - 写入随机 instance_id，重启后实例标识保持稳定（导入的旧配置原样保留，不重新生成）；
 * - 不写 rpc_portal：v2.5.0 起该字段已从配置移除（桌面运行时由 CLI 参数注入）。
 */
import { applyHostnameToToml } from './hostnamePreference'

export const randomConfigId = (): string => {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

export const createNewConfigToml = (hostname = ''): string => {
  const base = `instance_id = "${randomConfigId()}"\nhostname = ""\ninstance_name = ""\ndhcp = true\n`
  return hostname.trim() ? applyHostnameToToml(base, hostname) : base
}
