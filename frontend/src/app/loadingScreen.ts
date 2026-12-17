import { readSplashPacing, type SplashHandle } from '@/shared/lib/splashPrefs'

const LOADER_ID = 'app-loading'
// 与 loading.css 的退场时长保持一致（容器 opacity 过渡 400ms，留 20ms 余量）
const EXIT_MS = 420
// 入场播完后的呼吸时间，避免「刚出现就消失」
const HOLD_MS = 120
// 无动效句柄时的兜底：等待有限入场动画的上限
const MAX_ENTER_WAIT_MS = 1400
// 「不等完播」模式的最短可见时长，避免应用秒开时闪一下
const MIN_OFF_VISIBLE_MS = 500
// 完播 / 加速模式的等待上限（加速 1.6× 后约 1.85s）
const FULL_WAIT_MS = 3400
const FAST_WAIT_MS = 2200

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

// 退场时长以实际计算样式为准（reduced-motion 下容器过渡会缩短）
const exitWaitMs = (el: HTMLElement): number => {
  const raw = getComputedStyle(el).transitionDuration
  const durations = raw
    .split(',')
    .map((value) => {
      const text = value.trim()
      const num = Number.parseFloat(text)
      if (!Number.isFinite(num)) return 0
      return text.endsWith('ms') ? num : num * 1000
    })
    .filter((value) => Number.isFinite(value))
  const max = Math.max(0, ...durations)
  return max > 0 ? max + 20 : EXIT_MS
}

const nextFrame = () =>
  new Promise<void>((resolve) => {
    if (typeof requestAnimationFrame !== 'function') {
      resolve()
      return
    }
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
  })

const getSplashHandle = (): SplashHandle | undefined =>
  (window as unknown as { __ltSplash?: SplashHandle }).__ltSplash

// 移除前取消层内全部动画，否则脱离 DOM 的无限 WebAnimations 仍会驱动出帧空转
const removeLoader = (el: HTMLElement) => {
  if (typeof el.getAnimations === 'function') {
    el.getAnimations({ subtree: true }).forEach((animation) => animation.cancel())
  }
  el.remove()
}

/**
 * 移除首屏加载层。
 *
 * 首选 loading.js 暴露的动效契约：按节奏等待 ready（完播 / 加速 / 不等），
 * 再调用各版本自己的退场（经典/精致淡出，海报幕帘）。无句柄时退回旧逻辑：
 * 等有限入场动画播完再加 is-leaving 淡出。
 */
export async function dismissLoadingScreen(options: { immediate?: boolean } = {}): Promise<void> {
  const el = document.getElementById(LOADER_ID)
  if (!el) return

  if (options.immediate) {
    removeLoader(el)
    return
  }

  const splash = getSplashHandle()
  const pacing = readSplashPacing()

  if (splash) {
    if (pacing === 'full') {
      await Promise.race([splash.ready, wait(FULL_WAIT_MS)])
    } else if (pacing === 'fast') {
      await Promise.race([splash.ready, wait(FAST_WAIT_MS)])
    } else {
      const elapsed = Date.now() - splash.startedAt
      await wait(Math.max(0, MIN_OFF_VISIBLE_MS - elapsed))
    }
  } else {
    const enterAnimations =
      typeof el.getAnimations === 'function' ? el.getAnimations({ subtree: true }) : []
    const finiteEnter = enterAnimations.filter((animation) => {
      const iterations = animation.effect?.getTiming().iterations
      return typeof iterations === 'number' && Number.isFinite(iterations)
    })

    await Promise.race([
      Promise.allSettled(finiteEnter.map((animation) => animation.finished)),
      wait(MAX_ENTER_WAIT_MS)
    ])
  }

  await wait(HOLD_MS)
  await nextFrame()

  if (splash) {
    await splash.exit()
    splash.dispose()
    removeLoader(el)
    return
  }

  el.classList.add('is-leaving')
  await wait(exitWaitMs(el))
  removeLoader(el)
}
