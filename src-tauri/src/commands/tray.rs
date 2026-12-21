//! 桌面系统托盘命令薄包装（实现见 lighttier-desktop）。

use tauri::AppHandle;

use lighttier_desktop::tray::{self, TrayLabels};

#[tauri::command]
pub fn tray_sync(app: AppHandle, labels: TrayLabels) {
    tray::sync_labels(&app, labels);
}

#[tauri::command]
pub fn tray_hide_main_window(app: AppHandle) {
    tray::hide_main_window(&app);
}
