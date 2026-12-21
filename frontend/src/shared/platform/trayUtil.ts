/**
 * 桌面系统托盘桥接
 *
 * 托盘图标、菜单、窗口显隐与隐藏期状态刷新都在 Rust 侧（crates/desktop/src/tray.rs）：
 * 窗口收进托盘后 WebView2 会被挂起以回收内存，前端脚本随之冻结，不能继续维护托盘状态。
 * 这里只负责在启动/语言切换重载后把当前语言文案同步给 Rust。
 */
import pkg from '@/../../package.json'
import { invoke } from '@tauri-apps/api/core'
import { t } from '@/shared/i18n/t'
import { getAppVersion } from '@/shared/platform/sysUtil'

export interface TrayLabels {
  appName: string
  tooltipPrefix: string
  statusTemplate: string
  notRunning: string
  openOverview: string
  openMonitor: string
  openConfig: string
  openSettings: string
  showHide: string
  quit: string
}

/** 仅桌面 Tauri 调用（Android 与浏览器 Mock 无系统托盘） */
export const initTray = async (): Promise<void> => {
  let appVersion = pkg.version
  try {
    appVersion = await getAppVersion()
  } catch {
    /* 读取失败沿用 package.json 版本 */
  }
  const labels: TrayLabels = {
    appName: pkg.displayName,
    tooltipPrefix: `${pkg.displayName} ${appVersion}`,
    // 占位符原样交给 Rust 按状态填充，文案仍来自 i18n
    statusTemplate: t('newCommon.trayStatus', {
      running: '{running}',
      nodes: '{nodes}',
      latency: '{latency}'
    }),
    notRunning: t('newCommon.trayNotRunning'),
    openOverview: t('newCommon.trayOpenOverview'),
    openMonitor: t('newCommon.trayOpenMonitor'),
    openConfig: t('newCommon.trayOpenConfig'),
    openSettings: t('newCommon.trayOpenSettings'),
    showHide: t('newCommon.trayShowHide'),
    quit: t('newCommon.trayQuit')
  }
  try {
    await invoke('tray_sync', { labels })
  } catch (error) {
    console.error('初始化托盘失败:', error)
  }
}

/** 启动后最小化到托盘：走 Rust 托盘路径，隐藏窗口并挂起 WebView2 */
export const hideMainWindowToTray = (): Promise<void> => invoke('tray_hide_main_window')
