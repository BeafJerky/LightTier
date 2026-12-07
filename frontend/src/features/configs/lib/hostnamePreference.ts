/**
 * 本机名（hostname）偏好：导入时是否用设置值替换，以及 TOML 文本级改写。
 *
 * 只替换第一处 hostname 行（顶层字段），不清洗/重排整份 TOML，
 * 避免导入文件被 toml.stringify 重写丢失注释与格式。
 */

export type ImportHostnameAction = 'none' | 'fill' | 'ask'

/** 导入文件的 hostname 处理策略：未设置本机名不干预；文件为空直接填；冲突交给用户选 */
export const decideImportHostname = (
  preferred: string,
  fileHostname: string | undefined | null
): ImportHostnameAction => {
  const local = preferred.trim()
  if (!local) return 'none'
  return fileHostname && fileHostname.trim() ? 'ask' : 'fill'
}

const escapeTomlString = (value: string): string =>
  value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')

export const applyHostnameToToml = (content: string, hostname: string): string => {
  const line = `hostname = "${escapeTomlString(hostname.trim())}"`
  // 只认第一处 hostname 赋值行；行尾注释原样保留
  const match = /^([ \t]*)hostname[ \t]*=[^\n]*$/m.exec(content)
  if (match) {
    const original = match[0]
    const hashIndex = original.indexOf('#')
    const comment = hashIndex >= 0 ? original.slice(hashIndex) : ''
    const next = `${match[1]}${line}${comment ? ' ' + comment : ''}`
    return content.slice(0, match.index) + next + content.slice(match.index + original.length)
  }
  return `${line}\n${content}`
}
