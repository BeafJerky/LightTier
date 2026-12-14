/**
 * Web 配置（config-server）的设备标识：hostname / machine_id。
 *
 * Web 配置没有本地 TOML，标识只能通过内核命令行 `--hostname`、`--machine-id`
 * 传入；留空表示不传，沿用内核从系统获取的值。
 */

export const WEB_IDENTITY_MAX_LENGTH = 64

const MACHINE_ID_PATTERN = /^[A-Za-z0-9._:-]{1,64}$/

const isForbiddenHostnameChar = (value: string): boolean =>
  value.includes('"') ||
  value.includes('\\') ||
  Array.from(value).some((char) => {
    const code = char.codePointAt(0) ?? 0
    return code < 0x20 || code === 0x7f
  })

export interface WebIdentity {
  hostname?: string | null
  machineId?: string | null
}

export const normalizeWebHostname = (value?: string | null): string | undefined => {
  const trimmed = value?.trim()
  return trimmed ? trimmed : undefined
}

export const normalizeWebMachineId = (value?: string | null): string | undefined => {
  const trimmed = value?.trim()
  return trimmed ? trimmed : undefined
}

export const isValidWebHostname = (value: string): boolean =>
  value.length <= WEB_IDENTITY_MAX_LENGTH &&
  !value.startsWith('-') &&
  !isForbiddenHostnameChar(value)

export const isValidWebMachineId = (value: string): boolean => MACHINE_ID_PATTERN.test(value)

/** 内核启动参数：`--config-server <url>` 后按需追加设备标识 */
export const buildWebCoreArgs = (url: string, identity?: WebIdentity): string[] => {
  const args = ['--config-server', url]
  const hostname = normalizeWebHostname(identity?.hostname)
  if (hostname) args.push('--hostname', hostname)
  const machineId = normalizeWebMachineId(identity?.machineId)
  if (machineId) args.push('--machine-id', machineId)
  return args
}

/** NSSM 的 AppParameters 是单个字符串；含空格的值需要加引号（标识校验已排除引号本身） */
export const quoteServiceArg = (value: string): string => (/\s/.test(value) ? `"${value}"` : value)

export const buildWebServiceArgsString = (args: string[]): string =>
  args.map(quoteServiceArg).join(' ')
