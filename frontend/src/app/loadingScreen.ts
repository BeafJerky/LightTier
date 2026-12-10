const LOADER_ID = 'app-loading'
// 与 loading.css 的退场时长保持一致（容器 opacity 过渡 400ms，留 20ms 余量）
const EXIT_MS = 420
// 入场播完后的呼吸时间，避免「刚出现就消失」
const HOLD_MS = 120
// 页面隐藏或动画被暂停时的兜底，避免永久阻塞首屏
const MAX_ENTER_WAIT_MS = 1400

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

/**
 * 移除首屏加载层。
 *
 * 先等入场动画完整播完（排除无限旋转），再留一个短暂呼吸，确保应用首帧绘制后再淡出；
 * 应用挂载很快时也不会硬切，应用加载较慢时入场动画早已播完，不会额外增加等待。
 */
export async function dismissLoadingScreen(options: { immediate?: boolean } = {}): Promise<void> {
  const el = document.getElementById(LOADER_ID)
  if (!el) return

  if (options.immediate) {
    el.remove()
    return
  }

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
  await wait(HOLD_MS)
  await nextFrame()

  el.classList.add('is-leaving')
  await wait(exitWaitMs(el))
  el.remove()
}
