//! Windows WebView2 内存回收：主窗口收进托盘后挂起 WebView，恢复时先唤醒再显示。
//!
//! 仅在 Windows 生效；其他平台为空实现（对应平台没有 WebView2 挂起接口）。

use tauri::WebviewWindow;

#[cfg(target_os = "windows")]
pub fn suspend(window: &WebviewWindow) {
    if let Err(err) = window.with_webview(|webview| {
        use webview2_com::Microsoft::Web::WebView2::Win32::{
            ICoreWebView2_19, ICoreWebView2_3, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW,
        };
        use webview2_com::TrySuspendCompletedHandler;
        use windows_core::Interface;

        let controller = webview.controller();
        let result: windows_core::Result<()> = (|| {
            unsafe {
                let core = controller.CoreWebView2()?;
                let v3: ICoreWebView2_3 = core.cast()?;
                let mut suspended = windows_core::BOOL::default();
                if v3.IsSuspended(&mut suspended).is_ok() && suspended.as_bool() {
                    return Ok(());
                }
                if let Ok(v19) = core.cast::<ICoreWebView2_19>() {
                    if let Err(err) =
                        v19.SetMemoryUsageTargetLevel(COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW)
                    {
                        log::warn!("failed to lower webview memory target: {err}");
                    }
                }
                // TrySuspend 要求控制器不可见
                controller.SetIsVisible(false)?;
                let handler = TrySuspendCompletedHandler::create(Box::new(
                    |result: windows_core::Result<()>, suspended: bool| {
                        match result {
                            Ok(()) => {
                                log::debug!("webview suspend finished: suspended={suspended}")
                            }
                            Err(err) => log::warn!("webview suspend failed: {err}"),
                        }
                        Ok(())
                    },
                ));
                v3.TrySuspend(&handler)
            }
        })();
        if let Err(err) = result {
            log::warn!("failed to suspend webview: {err}");
        }
    }) {
        log::warn!("failed to request webview suspend: {err}");
    }
}

#[cfg(target_os = "windows")]
pub fn resume(window: &WebviewWindow) {
    if let Err(err) = window.with_webview(|webview| {
        use webview2_com::Microsoft::Web::WebView2::Win32::{
            ICoreWebView2_19, ICoreWebView2_3, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
        };
        use windows_core::Interface;

        let controller = webview.controller();
        let result: windows_core::Result<()> = (|| {
            unsafe {
                let core = controller.CoreWebView2()?;
                let v3: ICoreWebView2_3 = core.cast()?;
                let mut suspended = windows_core::BOOL::default();
                if v3.IsSuspended(&mut suspended).is_ok() && suspended.as_bool() {
                    v3.Resume()?;
                }
                controller.SetIsVisible(true)?;
                if let Ok(v19) = core.cast::<ICoreWebView2_19>() {
                    if let Err(err) =
                        v19.SetMemoryUsageTargetLevel(COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL)
                    {
                        log::warn!("failed to restore webview memory target: {err}");
                    }
                }
            }
            Ok(())
        })();
        if let Err(err) = result {
            log::warn!("failed to resume webview: {err}");
        }
    }) {
        log::warn!("failed to request webview resume: {err}");
    }
}

#[cfg(not(target_os = "windows"))]
pub fn suspend(_window: &WebviewWindow) {}

#[cfg(not(target_os = "windows"))]
pub fn resume(_window: &WebviewWindow) {}
