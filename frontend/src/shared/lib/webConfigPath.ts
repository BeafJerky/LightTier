/**
 * Web 配置服务器 URL 的可选路径前缀校验与归一化。
 *
 * 最终拼成 `<protocol>://<host>[:<port>]<path>/<userName>`；path 留空时保持旧格式
 * `/<userName>`。仅允许 ASCII 路径段（字母、数字及 . _ - ~），拒绝空白、控制字符、
 * `..`/`.` 段、空段与 `?`/`#` 等 URL 定界符，避免把参数注入内核命令行。
 */
export const MAX_WEB_PATH_LENGTH = 256

const WEB_PATH_SEGMENT = /^[A-Za-z0-9._~-]+$/

/** 返回规范化路径（以 / 开头、无尾斜杠）；空值返回空串；非法返回 null */
export const normalizeWebPath = (value: string | undefined | null): string | null => {
  const raw = (value ?? '').trim()
  if (!raw) return ''
  if (raw.length > MAX_WEB_PATH_LENGTH) return null
  if ([...raw].some((char) => char.charCodeAt(0) <= 0x20 || char.charCodeAt(0) === 0x7f)) {
    return null
  }
  const trimmed = raw.replace(/\/+$/, '')
  if (!trimmed) return raw === '/' ? '' : null
  if (trimmed.startsWith('//')) return null
  const body = trimmed.startsWith('/') ? trimmed.slice(1) : trimmed
  if (!body) return ''
  const segments = body.split('/')
  if (
    segments.some(
      (segment) =>
        !segment || segment === '.' || segment === '..' || !WEB_PATH_SEGMENT.test(segment)
    )
  ) {
    return null
  }
  return `/${body}`
}
