/**
 * 页面/窗口不可见时暂停全局 CSS 动画。
 *
 * WebView2 在宿主窗口最小化或收进托盘后仍会继续合成无限 CSS 动画并持续出帧，
 * 导致 gpu-process / renderer 空转耗 CPU。这里统一维护 html 上的暂停类，
 * 由 adaptive.css 用 `animation-play-state: paused` 暂停动画，恢复可见后续播。
 */
export const PAGE_HIDDEN_ANIMATION_CLASS = 'lt-anim-paused'

export interface VisibilityAnimationBinding {
  /** Tauri 后端推送的宿主窗口可见性（托盘隐藏/最小化）；与 document.hidden 取或 */
  setWindowHidden(hidden: boolean): void
  dispose(): void
}

export const bindVisibilityAnimationPause = (
  doc: Document = document
): VisibilityAnimationBinding => {
  const root = doc.documentElement
  let windowHidden = false

  const sync = () => {
    root.classList.toggle(
      PAGE_HIDDEN_ANIMATION_CLASS,
      doc.visibilityState === 'hidden' || windowHidden
    )
  }

  sync()
  doc.addEventListener('visibilitychange', sync)

  return {
    setWindowHidden: (hidden: boolean) => {
      windowHidden = hidden
      sync()
    },
    dispose: () => {
      doc.removeEventListener('visibilitychange', sync)
      root.classList.remove(PAGE_HIDDEN_ANIMATION_CLASS)
    }
  }
}

export interface HostWindowVisibility {
  /** 注册推送监听；resolve 表示监听已就绪 */
  subscribe(handler: (hidden: boolean) => void): Promise<unknown>
  /** 当前宿主窗口是否隐藏/最小化（启动首帧广播早于监听注册时兜底） */
  readHidden(): Promise<boolean>
}

export const bindHostWindowVisibility = (
  binding: VisibilityAnimationBinding,
  host: HostWindowVisibility
): Promise<void> => {
  let gotEvent = false
  return host
    .subscribe((hidden) => {
      gotEvent = true
      binding.setWindowHidden(hidden)
    })
    .then(async () => {
      const hidden = await host.readHidden()
      if (!gotEvent) binding.setWindowHidden(hidden)
    })
}
