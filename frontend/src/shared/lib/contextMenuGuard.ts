/**
 * 桌面端右键菜单守卫
 *
 * WebView2 默认会在非编辑区域弹出浏览器上下文菜单（重新加载、另存为、检查等），
 * 与桌面应用不一致；这里统一屏蔽。输入框与 Monaco 编辑器保留系统菜单，
 * 避免破坏右键粘贴与编辑器自身的上下文菜单。
 */
const KEEP_NATIVE_MENU_SELECTOR =
  'input, textarea, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"], .monaco-editor'

export const keepsNativeContextMenu = (target: EventTarget | null): boolean => {
  const element = target as Element | null
  return (
    !!element &&
    typeof element.closest === 'function' &&
    element.closest(KEEP_NATIVE_MENU_SELECTOR) !== null
  )
}

export const installContextMenuGuard = (): (() => void) => {
  const handler = (event: MouseEvent) => {
    if (!keepsNativeContextMenu(event.target)) event.preventDefault()
  }
  window.addEventListener('contextmenu', handler, true)
  return () => window.removeEventListener('contextmenu', handler, true)
}
