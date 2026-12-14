/**
 * 桌面系统托盘
 *
 * - 左键单击托盘图标或菜单「显示 / 隐藏」切换主窗口
 * - 关闭按钮被拦截为「隐藏到托盘」；退出只走菜单，退出前保存窗口状态
 * - 页面重载（如切换语言）会丢弃上一个 JS 上下文的监听，
 *   复用已存在的托盘时必须重设菜单并重新绑定关闭拦截
 */
import pkg from '@/../../package.json'
import { watch } from 'vue'
import { defaultWindowIcon } from '@tauri-apps/api/app'
import { Resource } from '@tauri-apps/api/core'
import { Menu, type MenuItem } from '@tauri-apps/api/menu'
import { TrayIcon, type TrayIconEvent } from '@tauri-apps/api/tray'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { saveWindowState, StateFlags } from '@tauri-apps/plugin-window-state'
import { t } from '@/shared/i18n/t'
import { getAppVersion } from '@/shared/platform/sysUtil'
import { useEasyTierStore } from '@/shared/store/easytier'
import {
  TRAY_NAVIGATE_EVENT,
  TRAY_OPEN_SETTINGS_EVENT,
  type TrayNavigateDetail
} from '@/shared/lib/trayEvents'
import { formatTrayLatency, summarizeTray } from '@/shared/lib/traySummary'

const TRAY_ID = 'main'
const MENU_TOGGLE = 'toggle-window'
const MENU_QUIT = 'quit-app'
const MENU_STATUS = 'tray-status'
const MENU_OVERVIEW = 'tray-open-overview'
const MENU_MONITOR = 'tray-open-monitor'
const MENU_CONFIG = 'tray-open-config'
const MENU_SETTINGS = 'tray-open-settings'

type TrayStore = ReturnType<typeof useEasyTierStore>

// 安装包实际版本（nightly 由构建注入，不能读 package.json）
let appVersion = pkg.version

// hide 不触发窗口状态插件的关闭保存，退出与隐藏前都要显式落盘
const persistWindowState = () => saveWindowState(StateFlags.ALL)

const hideToTray = async () => {
  const win = getCurrentWindow()
  await win.hide()
  await win.minimize()
  await win.setSkipTaskbar(true)
}

const restoreFromTray = async () => {
  const win = getCurrentWindow()
  await win.show()
  await win.unminimize()
  await win.setSkipTaskbar(false)
  await win.setFocus()
}

const toggleMainWindow = async () => {
  const win = getCurrentWindow()
  const [visible, minimized] = await Promise.all([win.isVisible(), win.isMinimized()])
  if (visible && !minimized) {
    await hideToTray()
  } else {
    await restoreFromTray()
  }
}

const quitApp = async () => {
  await persistWindowState()
  await getCurrentWindow().destroy()
}

const buildStatus = (store: TrayStore): string => {
  const summary = summarizeTray(
    store.runningList.map((item) => item.configFileName),
    store.monitorSummaryMap
  )
  if (summary.runningCount === 0) return t('newCommon.trayNotRunning')
  return t('newCommon.trayStatus', {
    running: summary.runningCount,
    nodes: summary.nodeCount,
    latency: formatTrayLatency(summary.avgLatencyMs)
  })
}

const buildTooltip = (store: TrayStore): string =>
  `${pkg.displayName} ${appVersion} · ${buildStatus(store)}`

// 托盘入口：先恢复主窗口，再由 app 层关闭弹窗并执行路由跳转
const openPage = async (path: string) => {
  await restoreFromTray()
  window.dispatchEvent(
    new CustomEvent<TrayNavigateDetail>(TRAY_NAVIGATE_EVENT, { detail: { path } })
  )
}

// 设置是桌面弹窗而非路由页：交给 app 层监听事件打开 SettingsDialog
const openSettingsDialog = async () => {
  await restoreFromTray()
  window.dispatchEvent(new CustomEvent(TRAY_OPEN_SETTINGS_EVENT))
}

const buildMenu = (store: TrayStore) =>
  Menu.new({
    items: [
      { id: MENU_STATUS, text: buildStatus(store), enabled: false },
      { item: 'Separator' },
      {
        id: MENU_OVERVIEW,
        text: t('newCommon.trayOpenOverview'),
        action: () => void openPage('/new')
      },
      {
        id: MENU_MONITOR,
        text: t('newCommon.trayOpenMonitor'),
        action: () => void openPage('/new/monitor')
      },
      {
        id: MENU_CONFIG,
        text: t('newCommon.trayOpenConfig'),
        action: () => void openPage('/new/config')
      },
      {
        id: MENU_SETTINGS,
        text: t('newCommon.trayOpenSettings'),
        action: () => void openSettingsDialog()
      },
      { item: 'Separator' },
      { id: MENU_TOGGLE, text: t('newCommon.trayShowHide'), action: toggleMainWindow },
      { id: MENU_QUIT, text: t('newCommon.trayQuit'), action: quitApp }
    ]
  })

let closeIntercepted = false
const interceptClose = async () => {
  if (closeIntercepted) return
  closeIntercepted = true
  await getCurrentWindow().onCloseRequested(async (event) => {
    event.preventDefault()
    await persistWindowState()
    await hideToTray()
  })
}

const handleTrayEvent = async (event: TrayIconEvent) => {
  // Windows 一次左键会先发 Down 再发 Up，且双击还会额外发 DoubleClick；
  // 只认 Up，避免一次点击触发多次显隐
  if (event.type === 'Click' && event.button === 'Left' && event.buttonState === 'Up') {
    await toggleMainWindow()
  }
}

let stopSync: (() => void) | null = null
let syncTimer: ReturnType<typeof setTimeout> | null = null
// 菜单与状态行只创建一次：Tauri 的 Menu 资源不会随 JS GC 释放，重复 setMenu
// 会持续泄漏 Win32 HMENU（USER 对象），状态变化只能走 MenuItem.setText 原地更新。
let statusItem: MenuItem | null = null
let lastStatusText = ''
// 串行化状态刷新：首次建菜单期间可能连续触发，并发 buildMenu/setMenu 会泄漏原生菜单资源
let applyChain: Promise<void> = Promise.resolve()

// 每次初始化都从零开始（页面重载后旧菜单的 JS 句柄已随上下文失效）
const resetMenuCache = () => {
  statusItem = null
  lastStatusText = ''
}

const TRAY_MENU_RID_KEY = 'settings.trayMenuRid'

// 重载后旧菜单在资源表中的 rid 已失联，但原生资源仍在；借 sessionStorage 记住它，
// 新菜单替换到位后关闭旧资源，避免每次重载泄漏两个 HMENU（USER 对象）。
const releaseStaleMenu = async () => {
  const raw = sessionStorage.getItem(TRAY_MENU_RID_KEY)
  sessionStorage.removeItem(TRAY_MENU_RID_KEY)
  if (!raw) return
  const rid = Number(raw)
  if (!Number.isInteger(rid) || rid <= 0) return
  try {
    await new Resource(rid).close()
  } catch {
    /* 旧资源可能已随上次进程退出被释放 */
  }
}

const stopSyncState = () => {
  stopSync?.()
  stopSync = null
  if (syncTimer) {
    clearTimeout(syncTimer)
    syncTimer = null
  }
}

const applyTrayState = async (store: TrayStore, tray: TrayIcon) => {
  try {
    await tray.setTooltip(buildTooltip(store))
    const status = buildStatus(store)
    if (!statusItem) {
      const menu = await buildMenu(store)
      await tray.setMenu(menu)
      await releaseStaleMenu()
      sessionStorage.setItem(TRAY_MENU_RID_KEY, String(menu.rid))
      statusItem = (await menu.get(MENU_STATUS)) as MenuItem | null
      lastStatusText = status
      return
    }
    if (status !== lastStatusText) {
      lastStatusText = status
      await statusItem.setText(status)
    }
  } catch (error) {
    console.warn('更新托盘状态失败:', error)
  }
}

const scheduleApplyTrayState = (store: TrayStore, tray: TrayIcon): Promise<void> => {
  applyChain = applyChain.then(
    () => applyTrayState(store, tray),
    () => applyTrayState(store, tray)
  )
  return applyChain
}

// 运行列表/健康摘要变化后刷新 tooltip 与状态行；1 秒防抖合并连续变化
const startSync = (store: TrayStore, tray: TrayIcon) => {
  stopSyncState()
  void scheduleApplyTrayState(store, tray)
  stopSync = watch(
    () => [store.runningList, store.monitorSummaryMap],
    () => {
      if (syncTimer) clearTimeout(syncTimer)
      syncTimer = setTimeout(() => {
        syncTimer = null
        void scheduleApplyTrayState(store, tray)
      }, 1000)
    },
    { deep: true }
  )
}

/**
 * 创建托盘；页面重载后复用已有实例
 * 仅在桌面 Tauri 环境调用（Android 与浏览器 Mock 无系统托盘）
 */
export const initTray = async (): Promise<void> => {
  const store = useEasyTierStore()
  resetMenuCache()
  try {
    appVersion = await getAppVersion()
  } catch {
    /* 读取失败沿用 package.json 版本 */
  }
  const existing = await TrayIcon.getById(TRAY_ID).catch(() => null)
  if (existing) {
    startSync(store, existing)
    await interceptClose()
    return
  }

  try {
    const tray = await TrayIcon.new({
      id: TRAY_ID,
      title: pkg.displayName,
      tooltip: buildTooltip(store),
      menuOnLeftClick: false,
      action: handleTrayEvent
    })
    await tray.setIcon(await defaultWindowIcon())
    startSync(store, tray)
    await interceptClose()
  } catch (error) {
    console.error('初始化托盘失败:', error)
  }
}
