/**
 * 滚动边缘渐隐（v-scroll-fade）
 *
 * 在滚动容器上方叠加两条同色渐变：顶部随下滚 0→40px 渐显；底部在有内容被裁切时
 * 常亮，进入距底 40px 后随滚动渐隐。浮层挂在滚动容器的定位父级上，不参与布局，
 * 因此 flex / grid 滚动区也不会被挤占单元；透明度逐帧跟随滚动，不做阈值切换。
 */
import type { Directive } from 'vue'

const FADE_SIZE = 40

export const computeFadeOpacity = (scrollTop: number, maxScroll: number) => {
  if (maxScroll <= 0) return { top: 0, bottom: 0 }
  const clampedTop = Math.min(Math.max(scrollTop, 0), maxScroll)
  return {
    top: Math.min(1, clampedTop / FADE_SIZE),
    bottom: Math.min(1, (maxScroll - clampedTop) / FADE_SIZE)
  }
}

const isTransparentColor = (color: string) =>
  !color || color === 'transparent' || /^rgba\(.*,\s*0(?:\.0+)?\)$/.test(color)

const resolveFadeColor = (el: HTMLElement): string => {
  let node: HTMLElement | null = el
  while (node) {
    const color = getComputedStyle(node).backgroundColor
    if (!isTransparentColor(color)) return color
    node = node.parentElement
  }
  return 'transparent'
}

const px = (value: string) => Number.parseFloat(value) || 0

interface FadeInstance {
  el: HTMLElement
  host: HTMLElement
  overlay: HTMLDivElement
  topBand: HTMLDivElement
  bottomBand: HTMLDivElement
  color: string
  frame: number
  resizeObserver: ResizeObserver
  contentObserver: MutationObserver
  settleListener: () => void
  timers: number[]
}

const instances = new WeakMap<HTMLElement, FadeInstance>()
const activeInstances = new Set<FadeInstance>()
let globalFrame = 0
let globalBound = false
let themeObserver: MutationObserver | null = null

const schedule = (instance: FadeInstance) => {
  if (instance.frame) return
  instance.frame = requestAnimationFrame(() => {
    instance.frame = 0
    place(instance)
  })
}

const scheduleAll = () => {
  if (globalFrame) return
  globalFrame = requestAnimationFrame(() => {
    globalFrame = 0
    activeInstances.forEach(place)
  })
}

const refreshColors = () => {
  activeInstances.forEach((instance) => {
    instance.color = resolveFadeColor(instance.el)
    instance.overlay.style.setProperty('--lt-fade-color', instance.color)
    place(instance)
  })
}

const bindGlobal = () => {
  if (globalBound) return
  globalBound = true
  window.addEventListener('resize', scheduleAll)
  // scroll 不冒泡，用捕获阶段统一跟踪任意滚动容器
  document.addEventListener('scroll', scheduleAll, true)
  // 弹窗/抽屉的显隐动画依赖 transform，布局尺寸不变，需在动画结束后重新对位
  document.addEventListener('transitionend', scheduleAll, true)
  document.addEventListener('animationend', scheduleAll, true)
  themeObserver = new MutationObserver(refreshColors)
  themeObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['class', 'style', 'data-theme']
  })
  themeObserver.observe(document.head, { childList: true, subtree: true })
}

const place = (instance: FadeInstance) => {
  const { el, overlay, topBand, bottomBand } = instance
  if (!el.isConnected) return

  const rect = el.getBoundingClientRect()
  // 浮层挂在 host 下，但定位基准是它实际的 offsetParent（host 可能为 static）
  const reference =
    overlay.offsetParent instanceof HTMLElement ? overlay.offsetParent : document.body
  const referenceRect = reference.getBoundingClientRect()
  const elStyle = getComputedStyle(el)
  const referenceStyle = getComputedStyle(reference)
  const borderLeft = px(elStyle.borderLeftWidth)
  const borderRight = px(elStyle.borderRightWidth)
  const borderTop = px(elStyle.borderTopWidth)
  const borderBottom = px(elStyle.borderBottomWidth)
  const width = rect.width - borderLeft - borderRight
  const height = rect.height - borderTop - borderBottom
  if (width <= 0 || height <= 0) {
    overlay.style.visibility = 'hidden'
    return
  }

  overlay.style.visibility = 'visible'
  overlay.style.left = `${rect.left - referenceRect.left - px(referenceStyle.borderLeftWidth) + reference.scrollLeft + borderLeft}px`
  overlay.style.top = `${rect.top - referenceRect.top - px(referenceStyle.borderTopWidth) + reference.scrollTop + borderTop}px`
  overlay.style.width = `${width}px`
  overlay.style.height = `${height}px`
  overlay.style.borderRadius = elStyle.borderRadius

  const overflowY = elStyle.overflowY
  const scrollable = overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay'
  const maxScroll = scrollable ? el.scrollHeight - el.clientHeight : 0
  const opacity = computeFadeOpacity(el.scrollTop, maxScroll)
  topBand.style.opacity = String(opacity.top)
  bottomBand.style.opacity = String(opacity.bottom)
}

const createBand = (position: 'top' | 'bottom') => {
  const band = document.createElement('div')
  band.className = `lt-scroll-fade-band lt-scroll-fade-${position}`
  return band
}

const mount = (el: HTMLElement) => {
  if (instances.has(el) || typeof ResizeObserver === 'undefined') return
  const host = el.offsetParent instanceof HTMLElement ? el.offsetParent : document.body
  const overlay = document.createElement('div')
  overlay.className = 'lt-scroll-fade-overlay lt-scroll-fade-entering'
  overlay.setAttribute('aria-hidden', 'true')
  const topBand = createBand('top')
  const bottomBand = createBand('bottom')
  overlay.append(topBand, bottomBand)
  overlay.style.setProperty('--lt-fade-color', resolveFadeColor(el))
  host.appendChild(overlay)

  const instance: FadeInstance = {
    el,
    host,
    overlay,
    topBand,
    bottomBand,
    color: '',
    frame: 0,
    resizeObserver: new ResizeObserver(() => schedule(instance)),
    contentObserver: new MutationObserver(() => schedule(instance)),
    settleListener: () => schedule(instance),
    timers: []
  }

  instance.color = resolveFadeColor(el)
  overlay.style.setProperty('--lt-fade-color', instance.color)
  instance.resizeObserver.observe(el)
  instance.resizeObserver.observe(host)
  instance.contentObserver.observe(el, { childList: true, subtree: true, characterData: true })
  host.addEventListener('transitionend', instance.settleListener, true)
  host.addEventListener('animationend', instance.settleListener, true)

  instances.set(el, instance)
  activeInstances.add(instance)
  bindGlobal()
  schedule(instance)
  // 挂载时可能正处于弹窗入场动画，布局尺寸未变但位置在变，延时补两次对位
  instance.timers.push(
    window.setTimeout(() => overlay.classList.remove('lt-scroll-fade-entering'), 320),
    window.setTimeout(() => schedule(instance), 300),
    window.setTimeout(() => schedule(instance), 800)
  )
}

const unmount = (el: HTMLElement) => {
  const instance = instances.get(el)
  if (!instance) return
  instances.delete(el)
  activeInstances.delete(instance)
  cancelAnimationFrame(instance.frame)
  instance.timers.forEach((timer) => window.clearTimeout(timer))
  instance.resizeObserver.disconnect()
  instance.contentObserver.disconnect()
  instance.host.removeEventListener('transitionend', instance.settleListener, true)
  instance.host.removeEventListener('animationend', instance.settleListener, true)
  instance.overlay.remove()
}

export const scrollFade: Directive<HTMLElement> = {
  mounted: mount,
  beforeUnmount: unmount
}
