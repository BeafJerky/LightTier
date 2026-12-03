/** 托盘快捷入口与 app 层解耦用的窗口事件名（shared 不得直接 import app） */
export const TRAY_OPEN_SETTINGS_EVENT = 'lighttier:tray-open-settings'
export const TRAY_NAVIGATE_EVENT = 'lighttier:tray-navigate'

export interface TrayNavigateDetail {
  path: string
}
