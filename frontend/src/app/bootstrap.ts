/**
 * 应用装配
 *
 * 装配顺序：模式判定 → i18n → store → 路由 → mount；
 * 不阻塞启动的后台任务（出口路由残留清理）由 App 内的 StartupTasks 执行。
 * 启动设置（最小化到托盘 / 自动运行网络）不在本文件编排：
 * 前者由 App.vue 在窗口展示流程中处理，后者由 overview 页按 settings.autoRunNetwork 触发。
 */
import 'vue/jsx'

// 原子化样式（UnoCSS 虚拟模块）
import 'virtual:uno.css'

// 初始化多语言
import { setupI18n } from '@/shared/i18n'

// 引入状态管理
import { setupStore } from '@/shared/store'

// 自托管字体（Latin 子集，离线可用）
import '@fontsource/inter/latin-400.css'
import '@fontsource/inter/latin-500.css'
import '@fontsource/inter/latin-600.css'
import '@fontsource/jetbrains-mono/latin-400.css'
import '@fontsource/jetbrains-mono/latin-500.css'
import '@fontsource/jetbrains-mono/latin-600.css'

// 引入全局样式
import '@/app/styles/index.less'

// 引入主题系统
import '@/app/styles/theme.css'

// 引入自适应层（触屏命中区/按压态、系统减少动效、触屏窄屏字号）
import '@/app/styles/adaptive.css'

// 滚动边缘渐隐
import '@/app/styles/scrollFade.css'

// Naive 控件状态过渡时长（曲线由主题注入）
import '@/app/styles/motion.css'

// 路由
import router, { setupRouter } from './router'
// agent 会话门禁（仅 agent 模式安装，native / mock 不注册）
import { installAgentAuthGuard } from './router/authGuard'

// 后台门面：判定 native / mock / agent / offline，并装配适配器
import { initBackend } from '@/shared/platform/backend'

import { createApp } from 'vue'
import { isTauri } from '@tauri-apps/api/core'

import App from './App.vue'

import { t } from '@/shared/i18n/t'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { bindHostWindowVisibility, bindVisibilityAnimationPause } from '@/shared/lib/pageVisibility'
import { isAndroid } from '@/shared/platform/platformUtil'
import { onWindowVisibility } from '@/shared/platform/runtimeApi'
import { scrollFade } from '@/shared/ui/scrollFade'
import { dismissLoadingScreen } from './loadingScreen'

// 触摸 WebView 会把点按也判定为 focus-visible，导致按钮松手后残留焦点框；
// 记录最近一次输入模态：指针输入后关闭焦点环，任一按键（含 Esc）恢复键盘模态，
// 这样 Esc 关闭弹窗后还原焦点的按钮仍能被识别为键盘聚焦。
const rootEl = document.documentElement
// 页面/窗口不可见时暂停全局 CSS 动画，避免最小化驻留期间持续出帧空转
const visibilityPause = bindVisibilityAnimationPause()
if (isTauri() && !isAndroid()) {
  bindHostWindowVisibility(visibilityPause, {
    subscribe: (handler) => onWindowVisibility(({ hidden }) => handler(hidden)),
    readHidden: async () => {
      const win = getCurrentWindow()
      const [visible, minimized] = await Promise.all([win.isVisible(), win.isMinimized()])
      return !visible || minimized
    }
  }).catch((e) => {
    console.warn('[Visibility] 订阅窗口可见性失败:', e)
  })
}
window.addEventListener('pointerdown', () => (rootEl.dataset.input = 'pointer'), true)
window.addEventListener(
  'keydown',
  (e) => {
    if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return
    rootEl.dataset.input = 'keyboard'
  },
  true
)

// NButton 在 mousedown 时主动聚焦；指针手势若没有产生 click（拖拽滚动、按住后拖出控件再松手），
// 焦点会一直留在按钮上，Naive 的 focus 配色会让按钮看起来始终处于按下状态。
// 正常点按交给 LtButton 在 click 后失焦（此时弹窗已记录触发元素，键盘关闭仍能还原焦点）；
// 这里只兜住被取消的指针手势，键盘焦点不受影响。
const releaseButtonFocus = (e: PointerEvent) => {
  const active = document.activeElement
  if (!(active instanceof HTMLElement) || !active.classList.contains('lt-btn')) return
  const clickedHere =
    e.type === 'pointerup' && e.target instanceof Node && active.contains(e.target)
  if (!clickedHere) active.blur()
}
window.addEventListener('pointerup', releaseButtonFocus, true)
window.addEventListener('pointercancel', releaseButtonFocus, true)

// 创建应用实例并完成全部装配
const setupAll = async () => {
  // 启动期唯一一次模式判定；native / mock 零网络探测
  const mode = await initBackend()

  // agent 不可达：独立挂载离线页（含重试），不回退 Mock，也不装配路由与 store。
  // 离线页按需加载，正常启动（native / mock / agent）不为其付出任何首屏字节。
  if (mode === 'offline') {
    const { default: OfflineView } = await import('@/features/agent/OfflineView.vue')
    const offline = createApp(OfflineView)
    await setupI18n(offline)
    offline.mount('#app')
    await dismissLoadingScreen()
    return
  }

  const app = createApp(App)

  await setupI18n(app)

  setupStore(app)

  setupRouter(app)

  // 滚动区域边缘渐隐（指令见 shared/ui/scrollFade.ts）
  app.directive('scroll-fade', scrollFade)

  // agent 模式：登录 / 初始化门禁（401 → /login，428 → /setup，受保护路由先探测会话）
  if (mode === 'agent') installAgentAuthGuard(router)

  app.mount('#app')

  // 等首次路由就绪（含 agent 会话探测）再退场，最多等 3s，避免加载层掩盖空白页
  await Promise.race([
    router.isReady().catch(() => undefined),
    new Promise((resolve) => setTimeout(resolve, 3000))
  ])
  await dismissLoadingScreen()
}

setupAll().catch((err) => {
  void dismissLoadingScreen({ immediate: true })
  console.error('应用启动失败:', err)
  alert(t('newCommon.appStartFail'))
})
