//! 桌面系统托盘与主窗口隐藏/恢复。
//!
//! 托盘、菜单、窗口显隐与隐藏期状态刷新全部在 Rust 侧完成：窗口收进托盘后
//! WebView2 会被挂起以回收内存，前端脚本随之冻结，无法再维持托盘状态。
//! 前端只在启动/语言切换后把当前语言文案交给 Rust（`tray_sync`）。

use std::collections::{HashMap, HashSet};
use std::sync::{Mutex, PoisonError};

use serde::de::DeserializeOwned;
use serde::Deserialize;
use serde_json::Value;
use tauri::menu::{IsMenuItem, Menu, MenuEvent, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Listener, Manager, WebviewWindow, Window, WindowEvent};
use tauri_plugin_window_state::{AppHandleExt, StateFlags};

use crate::webview_memory;

const TRAY_ID: &str = "main";
const MAIN_WINDOW: &str = "main";

const MENU_STATUS: &str = "tray-status";
const MENU_OVERVIEW: &str = "tray-open-overview";
const MENU_MONITOR: &str = "tray-open-monitor";
const MENU_CONFIG: &str = "tray-open-config";
const MENU_SETTINGS: &str = "tray-open-settings";
const MENU_TOGGLE: &str = "toggle-window";
const MENU_QUIT: &str = "quit-app";

const TRAY_NAVIGATE_EVENT: &str = "lighttier:tray-navigate";
const TRAY_OPEN_SETTINGS_EVENT: &str = "lighttier:tray-open-settings";

/// 前端下发的当前语言托盘文案。
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrayLabels {
    pub app_name: String,
    pub tooltip_prefix: String,
    pub status_template: String,
    pub not_running: String,
    pub open_overview: String,
    pub open_monitor: String,
    pub open_config: String,
    pub open_settings: String,
    pub show_hide: String,
    pub quit: String,
}

#[derive(Debug, Clone, PartialEq)]
struct SummaryEntry {
    node_count: usize,
    avg_latency_ms: Option<f64>,
}

type TrayMenuItem = MenuItem<tauri::Wry>;

#[derive(Clone)]
struct MenuHandles {
    status: TrayMenuItem,
    overview: TrayMenuItem,
    monitor: TrayMenuItem,
    config: TrayMenuItem,
    settings: TrayMenuItem,
    toggle: TrayMenuItem,
    quit: TrayMenuItem,
}

struct TrayState {
    inner: Mutex<TrayData>,
}

#[derive(Default)]
struct TrayData {
    labels: Option<TrayLabels>,
    tray: Option<TrayIcon>,
    handles: Option<MenuHandles>,
    running: Vec<String>,
    summaries: HashMap<String, SummaryEntry>,
    last_status: String,
    last_tooltip: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RuntimeSnapshotDto {
    #[serde(default)]
    instances: Vec<RuntimeInstanceDto>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RuntimeInstanceDto {
    config_file_name: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct HealthSnapshotDto {
    #[serde(default)]
    instances: Vec<HealthSampleDto>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct HealthSampleDto {
    config_file_name: String,
    #[serde(default)]
    ok: bool,
    #[serde(default)]
    avg_latency_ms: Option<f64>,
    #[serde(default)]
    peer_count: usize,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MonitorSnapshotDto {
    config_file_name: String,
    #[serde(default)]
    sampled_at: u64,
    #[serde(default)]
    node_info: Value,
    #[serde(default)]
    peer_list: Value,
    #[serde(default)]
    stale: bool,
}

#[derive(Clone, serde::Serialize)]
struct NavigatePayload {
    path: &'static str,
}

fn lock_data<'a>(state: &'a tauri::State<'_, TrayState>) -> std::sync::MutexGuard<'a, TrayData> {
    state.inner.lock().unwrap_or_else(PoisonError::into_inner)
}

/// 注册托盘状态监听；托盘本体由前端首次 `tray_sync` 传入 i18n 文案时创建。
pub fn setup(app: &AppHandle) {
    app.manage(TrayState {
        inner: Mutex::new(TrayData::default()),
    });
    listen_snapshot::<RuntimeSnapshotDto, _>(app, "runtime:snapshot", apply_runtime_snapshot);
    listen_snapshot::<HealthSnapshotDto, _>(app, "health:snapshot", apply_health_snapshot);
    listen_snapshot::<MonitorSnapshotDto, _>(app, "monitor:snapshot", apply_monitor_snapshot);
}

/// 同步当前语言文案；首次调用时创建托盘与菜单。
pub fn sync_labels(app: &AppHandle, labels: TrayLabels) {
    let app_handle = app.clone();
    if let Err(err) = app.run_on_main_thread(move || sync_on_main(&app_handle, labels)) {
        log::warn!("tray failed to schedule label sync: {err}");
    }
}

/// 前端触发“最小化到托盘”。
pub fn hide_main_window(app: &AppHandle) {
    let app_handle = app.clone();
    if let Err(err) = app.run_on_main_thread(move || hide_to_tray(&app_handle)) {
        log::warn!("tray failed to schedule main window hide: {err}");
    }
}

/// 关闭按钮拦截为隐藏到托盘，退出只走托盘菜单。
pub fn on_window_event(window: &Window, event: &WindowEvent) {
    if window.label() != MAIN_WINDOW {
        return;
    }
    if let WindowEvent::CloseRequested { api, .. } = event {
        api.prevent_close();
        let app = window.app_handle();
        persist_window_state(app);
        hide_to_tray(app);
    }
}

fn listen_snapshot<T, F>(app: &AppHandle, name: &'static str, apply: F)
where
    T: DeserializeOwned + Send + 'static,
    F: Fn(&mut TrayData, &T) + Copy + Send + 'static,
{
    let app_handle = app.clone();
    app.listen(name, move |event| {
        let payload = event.payload();
        if payload.is_empty() {
            return;
        }
        let snapshot: T = match serde_json::from_str(payload) {
            Ok(snapshot) => snapshot,
            Err(err) => {
                log::warn!("tray ignored invalid {name} payload: {err}");
                return;
            }
        };
        let task_app = app_handle.clone();
        if let Err(err) = app_handle.run_on_main_thread(move || {
            let state = task_app.state::<TrayState>();
            {
                let mut data = lock_data(&state);
                apply(&mut data, &snapshot);
            }
            refresh_tray(&task_app);
        }) {
            log::warn!("tray failed to schedule refresh for {name}: {err}");
        }
    });
}

fn apply_runtime_snapshot(data: &mut TrayData, snapshot: &RuntimeSnapshotDto) {
    let running: Vec<String> = snapshot
        .instances
        .iter()
        .map(|item| item.config_file_name.clone())
        .collect();
    let running_set: HashSet<&str> = running.iter().map(String::as_str).collect();
    data.summaries
        .retain(|name, _| running_set.contains(name.as_str()));
    data.running = running;
}

fn apply_health_snapshot(data: &mut TrayData, snapshot: &HealthSnapshotDto) {
    for sample in &snapshot.instances {
        if !sample.ok
            || !data
                .running
                .iter()
                .any(|name| name == &sample.config_file_name)
        {
            continue;
        }
        data.summaries.insert(
            sample.config_file_name.clone(),
            SummaryEntry {
                node_count: sample.peer_count + 1,
                avg_latency_ms: sample
                    .avg_latency_ms
                    .filter(|value| value.is_finite())
                    .map(round1),
            },
        );
    }
}

fn apply_monitor_snapshot(data: &mut TrayData, snapshot: &MonitorSnapshotDto) {
    if snapshot.stale || snapshot.sampled_at == 0 || !snapshot.node_info.is_object() {
        return;
    }
    let Some(peers) = snapshot.peer_list.as_array() else {
        return;
    };
    if !data
        .running
        .iter()
        .any(|name| name == &snapshot.config_file_name)
    {
        return;
    }
    data.summaries
        .insert(snapshot.config_file_name.clone(), summary_from_peers(peers));
}

fn summary_from_peers(peers: &[Value]) -> SummaryEntry {
    let latencies: Vec<f64> = peers.iter().filter_map(peer_latency_ms).collect();
    let avg = if latencies.is_empty() {
        None
    } else {
        Some(round1(
            latencies.iter().sum::<f64>() / latencies.len() as f64,
        ))
    };
    SummaryEntry {
        node_count: peers.len(),
        avg_latency_ms: avg,
    }
}

fn peer_latency_ms(peer: &Value) -> Option<f64> {
    let value = peer.get("lat_ms")?;
    let parsed = match value {
        Value::Number(num) => num.as_f64(),
        Value::String(text) => {
            let text = text.trim();
            if text.is_empty() || text == "-" {
                return None;
            }
            text.parse::<f64>().ok()
        }
        _ => None,
    }?;
    parsed.is_finite().then_some(parsed)
}

fn round1(value: f64) -> f64 {
    (value * 10.0).round() / 10.0
}

fn build_status(
    labels: &TrayLabels,
    running: &[String],
    summaries: &HashMap<String, SummaryEntry>,
) -> String {
    if running.is_empty() {
        return labels.not_running.clone();
    }
    let mut node_count = 0usize;
    let mut latencies = Vec::new();
    for name in running {
        match summaries.get(name) {
            Some(summary) => {
                node_count += summary.node_count;
                if let Some(ms) = summary.avg_latency_ms.filter(|value| value.is_finite()) {
                    latencies.push(ms);
                }
            }
            None => node_count += 1,
        }
    }
    let latency = if latencies.is_empty() {
        "—".to_string()
    } else {
        let avg = latencies.iter().sum::<f64>() / latencies.len() as f64;
        format!("{avg:.1} ms")
    };
    labels
        .status_template
        .replace("{running}", &running.len().to_string())
        .replace("{nodes}", &node_count.to_string())
        .replace("{latency}", &latency)
}

fn refresh_tray(app: &AppHandle) {
    let state = app.state::<TrayState>();
    let (status_changed, tooltip_changed, status, tooltip, handles, tray) = {
        let mut data = lock_data(&state);
        let Some(labels) = data.labels.clone() else {
            return;
        };
        let status = build_status(&labels, &data.running, &data.summaries);
        let tooltip = format!("{} · {}", labels.tooltip_prefix, status);
        let status_changed = status != data.last_status;
        let tooltip_changed = tooltip != data.last_tooltip;
        if status_changed {
            data.last_status = status.clone();
        }
        if tooltip_changed {
            data.last_tooltip = tooltip.clone();
        }
        (
            status_changed,
            tooltip_changed,
            status,
            tooltip,
            data.handles.clone(),
            data.tray.clone(),
        )
    };
    if status_changed {
        if let Some(handles) = handles {
            set_menu_text(&handles.status, &status);
        }
    }
    if tooltip_changed {
        if let Some(tray) = tray {
            if let Err(err) = tray.set_tooltip(Some(tooltip.as_str())) {
                log::warn!("tray failed to update tooltip: {err}");
            }
        }
    }
}

fn sync_on_main(app: &AppHandle, labels: TrayLabels) {
    let state = app.state::<TrayState>();
    let has_tray = lock_data(&state).tray.is_some();
    let (status, tooltip) = {
        let mut data = lock_data(&state);
        let status = build_status(&labels, &data.running, &data.summaries);
        let tooltip = format!("{} · {}", labels.tooltip_prefix, status);
        data.labels = Some(labels.clone());
        data.last_status = status.clone();
        data.last_tooltip = tooltip.clone();
        (status, tooltip)
    };

    if !has_tray {
        match create_tray(app, &labels, &status, &tooltip) {
            Ok((tray, handles)) => {
                let mut data = lock_data(&state);
                data.tray = Some(tray);
                data.handles = Some(handles);
            }
            Err(err) => log::error!("failed to create tray icon: {err}"),
        }
        return;
    }

    let (handles, tray) = {
        let data = lock_data(&state);
        (data.handles.clone(), data.tray.clone())
    };
    if let Some(handles) = handles {
        set_menu_text(&handles.status, &status);
        set_menu_text(&handles.overview, &labels.open_overview);
        set_menu_text(&handles.monitor, &labels.open_monitor);
        set_menu_text(&handles.config, &labels.open_config);
        set_menu_text(&handles.settings, &labels.open_settings);
        set_menu_text(&handles.toggle, &labels.show_hide);
        set_menu_text(&handles.quit, &labels.quit);
    }
    if let Some(tray) = tray {
        if let Err(err) = tray.set_title(Some(labels.app_name.as_str())) {
            log::warn!("tray failed to update title: {err}");
        }
        if let Err(err) = tray.set_tooltip(Some(tooltip.as_str())) {
            log::warn!("tray failed to update tooltip: {err}");
        }
    }
}

fn create_tray(
    app: &AppHandle,
    labels: &TrayLabels,
    status: &str,
    tooltip: &str,
) -> tauri::Result<(TrayIcon, MenuHandles)> {
    let status_item = MenuItem::with_id(app, MENU_STATUS, status, false, None::<&str>)?;
    let separator_top = PredefinedMenuItem::separator(app)?;
    let overview = MenuItem::with_id(
        app,
        MENU_OVERVIEW,
        &labels.open_overview,
        true,
        None::<&str>,
    )?;
    let monitor = MenuItem::with_id(app, MENU_MONITOR, &labels.open_monitor, true, None::<&str>)?;
    let config = MenuItem::with_id(app, MENU_CONFIG, &labels.open_config, true, None::<&str>)?;
    let settings = MenuItem::with_id(
        app,
        MENU_SETTINGS,
        &labels.open_settings,
        true,
        None::<&str>,
    )?;
    let separator_bottom = PredefinedMenuItem::separator(app)?;
    let toggle = MenuItem::with_id(app, MENU_TOGGLE, &labels.show_hide, true, None::<&str>)?;
    let quit = MenuItem::with_id(app, MENU_QUIT, &labels.quit, true, None::<&str>)?;

    let items: [&dyn IsMenuItem<tauri::Wry>; 9] = [
        &status_item,
        &separator_top,
        &overview,
        &monitor,
        &config,
        &settings,
        &separator_bottom,
        &toggle,
        &quit,
    ];
    let menu = Menu::with_items(app, &items)?;

    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .menu(&menu)
        .show_menu_on_left_click(false)
        .tooltip(tooltip)
        .title(&labels.app_name)
        .on_menu_event(on_menu_event)
        .on_tray_icon_event(on_tray_icon_event);
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    let tray = builder.build(app)?;
    Ok((
        tray,
        MenuHandles {
            status: status_item,
            overview,
            monitor,
            config,
            settings,
            toggle,
            quit,
        },
    ))
}

fn set_menu_text(item: &TrayMenuItem, text: &str) {
    if let Err(err) = item.set_text(text) {
        log::warn!("tray failed to update menu text: {err}");
    }
}

fn on_menu_event(app: &AppHandle, event: MenuEvent) {
    match event.id().as_ref() {
        MENU_OVERVIEW => open_page(app, "/new"),
        MENU_MONITOR => open_page(app, "/new/monitor"),
        MENU_CONFIG => open_page(app, "/new/config"),
        MENU_SETTINGS => open_settings(app),
        MENU_TOGGLE => toggle_main_window(app),
        MENU_QUIT => quit_app(app),
        _ => {}
    }
}

fn on_tray_icon_event(tray: &TrayIcon, event: TrayIconEvent) {
    // Windows 一次左键会先发 Down 再发 Up，且双击还会额外发 DoubleClick；
    // 只认 Up，避免一次点击触发多次显隐
    if let TrayIconEvent::Click {
        button: MouseButton::Left,
        button_state: MouseButtonState::Up,
        ..
    } = event
    {
        toggle_main_window(tray.app_handle());
    }
}

fn main_window(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window(MAIN_WINDOW)
}

fn log_window_err(action: &str, result: tauri::Result<()>) {
    if let Err(err) = result {
        log::warn!("failed to {action} main window: {err}");
    }
}

fn persist_window_state(app: &AppHandle) {
    if let Err(err) = app.save_window_state(StateFlags::all()) {
        log::warn!("failed to save window state: {err}");
    }
}

fn hide_to_tray(app: &AppHandle) {
    let Some(window) = main_window(app) else {
        return;
    };
    log_window_err("hide", window.hide());
    log_window_err("minimize", window.minimize());
    log_window_err("set skip taskbar for", window.set_skip_taskbar(true));
    webview_memory::suspend(&window);
}

fn restore_from_tray(app: &AppHandle) {
    let Some(window) = main_window(app) else {
        return;
    };
    // 先恢复 WebView 可见与内存目标，再显示窗口
    webview_memory::resume(&window);
    log_window_err("show", window.show());
    log_window_err("unminimize", window.unminimize());
    log_window_err("clear skip taskbar for", window.set_skip_taskbar(false));
    log_window_err("focus", window.set_focus());
}

fn toggle_main_window(app: &AppHandle) {
    let Some(window) = main_window(app) else {
        return;
    };
    let visible = window.is_visible().unwrap_or(false);
    let minimized = window.is_minimized().unwrap_or(false);
    if visible && !minimized {
        hide_to_tray(app);
    } else {
        restore_from_tray(app);
    }
}

fn open_page(app: &AppHandle, path: &'static str) {
    restore_from_tray(app);
    if let Err(err) = app.emit(TRAY_NAVIGATE_EVENT, NavigatePayload { path }) {
        log::warn!("failed to emit tray navigate event: {err}");
    }
}

fn open_settings(app: &AppHandle) {
    restore_from_tray(app);
    if let Err(err) = app.emit(TRAY_OPEN_SETTINGS_EVENT, ()) {
        log::warn!("failed to emit tray settings event: {err}");
    }
}

fn quit_app(app: &AppHandle) {
    persist_window_state(app);
    app.exit(0);
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn labels() -> TrayLabels {
        TrayLabels {
            app_name: "LightTier".into(),
            tooltip_prefix: "LightTier 2.20.3".into(),
            status_template: "运行 {running} · 节点 {nodes} · 平均 {latency}".into(),
            not_running: "未运行".into(),
            open_overview: "打开总览".into(),
            open_monitor: "运行监控".into(),
            open_config: "配置".into(),
            open_settings: "设置".into(),
            show_hide: "显示 / 隐藏".into(),
            quit: "退出".into(),
        }
    }

    fn runtime(instances: &[&str]) -> RuntimeSnapshotDto {
        RuntimeSnapshotDto {
            instances: instances
                .iter()
                .map(|name| RuntimeInstanceDto {
                    config_file_name: (*name).to_string(),
                })
                .collect(),
        }
    }

    fn health(samples: Vec<(&str, bool, Option<f64>, usize)>) -> HealthSnapshotDto {
        HealthSnapshotDto {
            instances: samples
                .into_iter()
                .map(|(name, ok, avg_latency_ms, peer_count)| HealthSampleDto {
                    config_file_name: name.to_string(),
                    ok,
                    avg_latency_ms,
                    peer_count,
                })
                .collect(),
        }
    }

    fn monitor(name: &str, sampled_at: u64, stale: bool, peers: Value) -> MonitorSnapshotDto {
        MonitorSnapshotDto {
            config_file_name: name.to_string(),
            sampled_at,
            node_info: json!({}),
            peer_list: peers,
            stale,
        }
    }

    #[test]
    fn status_without_running_uses_not_running_label() {
        let data = TrayData::default();
        assert_eq!(
            build_status(&labels(), &data.running, &data.summaries),
            "未运行"
        );
    }

    #[test]
    fn status_counts_default_node_without_summary() {
        let data = TrayData::default();
        let running = vec!["home".to_string(), "office".to_string()];
        assert_eq!(
            build_status(&labels(), &running, &data.summaries),
            "运行 2 · 节点 2 · 平均 —"
        );
    }

    #[test]
    fn status_sums_nodes_and_averages_latencies() {
        let mut data = TrayData::default();
        data.running = vec!["home".to_string(), "office".to_string(), "idle".to_string()];
        data.summaries.insert(
            "home".into(),
            SummaryEntry {
                node_count: 3,
                avg_latency_ms: Some(20.0),
            },
        );
        data.summaries.insert(
            "office".into(),
            SummaryEntry {
                node_count: 5,
                avg_latency_ms: Some(30.0),
            },
        );
        data.summaries.insert(
            "idle".into(),
            SummaryEntry {
                node_count: 2,
                avg_latency_ms: None,
            },
        );
        assert_eq!(
            build_status(&labels(), &data.running, &data.summaries),
            "运行 3 · 节点 10 · 平均 25.0 ms"
        );
    }

    #[test]
    fn only_running_summaries_are_counted() {
        let mut data = TrayData::default();
        data.running = vec!["home".to_string()];
        data.summaries.insert(
            "home".into(),
            SummaryEntry {
                node_count: 2,
                avg_latency_ms: Some(10.0),
            },
        );
        data.summaries.insert(
            "stopped".into(),
            SummaryEntry {
                node_count: 9,
                avg_latency_ms: Some(999.0),
            },
        );
        assert_eq!(
            build_status(&labels(), &data.running, &data.summaries),
            "运行 1 · 节点 2 · 平均 10.0 ms"
        );
    }

    #[test]
    fn runtime_snapshot_clears_stopped_summaries() {
        let mut data = TrayData::default();
        data.running = vec!["home".into(), "office".into()];
        data.summaries.insert(
            "home".into(),
            SummaryEntry {
                node_count: 2,
                avg_latency_ms: None,
            },
        );
        data.summaries.insert(
            "office".into(),
            SummaryEntry {
                node_count: 3,
                avg_latency_ms: None,
            },
        );
        apply_runtime_snapshot(&mut data, &runtime(&["home"]));
        assert_eq!(data.running, vec!["home".to_string()]);
        assert!(data.summaries.contains_key("home"));
        assert!(!data.summaries.contains_key("office"));
    }

    #[test]
    fn health_snapshot_updates_ok_running_samples_only() {
        let mut data = TrayData::default();
        data.running = vec!["home".into(), "office".into()];
        apply_health_snapshot(
            &mut data,
            &health(vec![
                ("home", true, Some(12.34), 4),
                ("office", false, Some(99.0), 8),
                ("stopped", true, Some(50.0), 2),
            ]),
        );
        assert_eq!(
            data.summaries.get("home"),
            Some(&SummaryEntry {
                node_count: 5,
                avg_latency_ms: Some(12.3),
            })
        );
        assert!(!data.summaries.contains_key("office"));
        assert!(!data.summaries.contains_key("stopped"));
    }

    #[test]
    fn monitor_snapshot_ignores_stale_and_incomplete() {
        let mut data = TrayData::default();
        data.running = vec!["home".into()];
        let peers = json!([
            { "cost": "Local", "lat_ms": "1" },
            { "cost": "p2p", "lat_ms": "20" },
            { "cost": "relay", "lat_ms": "-" },
            { "cost": "relay", "lat_ms": "" }
        ]);
        apply_monitor_snapshot(&mut data, &monitor("home", 100, true, peers.clone()));
        assert!(data.summaries.is_empty());
        apply_monitor_snapshot(&mut data, &monitor("home", 0, false, peers.clone()));
        assert!(data.summaries.is_empty());
        apply_monitor_snapshot(&mut data, &monitor("home", 100, false, peers));
        assert_eq!(
            data.summaries.get("home"),
            Some(&SummaryEntry {
                node_count: 4,
                avg_latency_ms: Some(10.5),
            })
        );
    }

    #[test]
    fn monitor_snapshot_ignores_not_running_config() {
        let mut data = TrayData::default();
        data.running = vec!["home".into()];
        apply_monitor_snapshot(
            &mut data,
            &monitor("office", 100, false, json!([{ "lat_ms": "12" }])),
        );
        assert!(data.summaries.is_empty());
    }

    #[test]
    fn labels_deserialize_from_camel_case_payload() {
        let raw = json!({
            "appName": "LightTier",
            "tooltipPrefix": "LightTier 2.20.3",
            "statusTemplate": "Running {running} · Nodes {nodes} · Avg {latency}",
            "notRunning": "Not running",
            "openOverview": "Open Overview",
            "openMonitor": "Monitoring",
            "openConfig": "Configurations",
            "openSettings": "Settings",
            "showHide": "Show / Hide",
            "quit": "Quit"
        });
        let parsed: TrayLabels = serde_json::from_value(raw).expect("labels payload");
        assert_eq!(
            parsed.status_template,
            "Running {running} · Nodes {nodes} · Avg {latency}"
        );
        assert_eq!(parsed.show_hide, "Show / Hide");
    }
}
