/**
 * 开屏动画偏好
 *
 * 首屏 loading.js 在应用脚本之前读取，因此这里使用裸字符串存取（不做 JSON 编码）；
 * 修改键名或取值时必须同步 public/loading.js。
 */
export type SplashStyle = 'classic' | 'refined' | 'poster'
export type SplashPacing = 'full' | 'fast' | 'off'

export const SPLASH_STYLE_KEY = 'splash-style'
export const SPLASH_PACING_KEY = 'splash-pacing'
export const DEFAULT_SPLASH_STYLE: SplashStyle = 'refined'
export const DEFAULT_SPLASH_PACING: SplashPacing = 'full'

const getStorage = (): Storage | null => {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null
  } catch {
    return null
  }
}

const readRaw = (key: string): string | null => {
  try {
    return getStorage()?.getItem(key) ?? null
  } catch {
    return null
  }
}

const writeRaw = (key: string, value: string) => {
  try {
    getStorage()?.setItem(key, value)
  } catch {
    /* 隐私模式等场景下静默失败，下次启动按默认值处理 */
  }
}

export const readSplashStyle = (): SplashStyle => {
  const value = readRaw(SPLASH_STYLE_KEY)
  return value === 'classic' || value === 'refined' || value === 'poster'
    ? value
    : DEFAULT_SPLASH_STYLE
}

export const readSplashPacing = (): SplashPacing => {
  const value = readRaw(SPLASH_PACING_KEY)
  return value === 'full' || value === 'fast' || value === 'off' ? value : DEFAULT_SPLASH_PACING
}

export const writeSplashStyle = (value: SplashStyle) => writeRaw(SPLASH_STYLE_KEY, value)
export const writeSplashPacing = (value: SplashPacing) => writeRaw(SPLASH_PACING_KEY, value)

/** 首屏 loading.js 暴露的动效句柄（应用侧依赖 ready / exit / dispose / startedAt） */
export interface SplashHandle {
  ready: Promise<void>
  exit: () => Promise<void>
  /** 取消防开屏动画，避免脱离 DOM 的无限动画继续驱动渲染帧 */
  dispose: () => void
  startedAt: number
  style: SplashStyle
}
