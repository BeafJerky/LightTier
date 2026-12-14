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
  value
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\t/g, '\\t')
    .replace(/[\s\S]/g, (char) => {
      const code = char.charCodeAt(0)
      if (code === 0x7f || (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d)) {
        return `\\u${code.toString(16).padStart(4, '0')}`
      }
      return char
    })

export const applyHostnameToToml = (content: string, hostname: string): string => {
  const line = `hostname = "${escapeTomlString(hostname.trim())}"`
  // 只认顶层表头之前的第一个 hostname 赋值行，避免误改 [secure_mode] 等子表字段
  const headerIndex = content.search(/^[ \t]*\[/m)
  const head = headerIndex >= 0 ? content.slice(0, headerIndex) : content
  const rest = headerIndex >= 0 ? content.slice(headerIndex) : ''
  const match = /^([ \t]*)hostname[ \t]*=[^\r\n]*/m.exec(head)
  if (match) {
    const original = match[0]
    const hashIndex = original.indexOf('#')
    const comment = hashIndex >= 0 ? original.slice(hashIndex) : ''
    const next = `${match[1]}${line}${comment ? ' ' + comment : ''}`
    return head.slice(0, match.index) + next + head.slice(match.index + original.length) + rest
  }
  return `${line}\n${content}`
}
