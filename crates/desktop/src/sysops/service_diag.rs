//! NSSM 服务事件日志诊断。
//!
//! NSSM 作为服务宿主时把启动、退出码、重启、节流、强制结束等信息写入
//! Windows 应用程序事件日志（Provider=`nssm`）。本模块用固定 PowerShell
//! 脚本读取原始 EventData，不依赖本地化消息文本。

use std::collections::HashMap;
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::{Mutex, OnceLock};

use chrono::{DateTime, Local};

use super::decode_native;
use super::exec::{hide_console, resource_root, CommandResult};
use super::nssm::{
    check_config, file_log_dir_from_parameters, query_service, read_service_value,
    service_log_paths, validate_service_name, ServiceConfigStatus, ServiceLogPaths,
    ServiceQueryResult,
};

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServiceEvent {
    pub time: String,
    pub id: u32,
    pub level: u32,
    pub data: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosisSummary {
    pub kind: String,
    pub last_exit_code: Option<i64>,
    pub last_exit_at: Option<String>,
    pub last_exit_kind: Option<String>,
    pub recent_exit_count: u32,
    pub last_throttle_delay_ms: Option<u64>,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServiceDiagnosis {
    pub service: String,
    pub query: ServiceQueryResult,
    #[serde(flatten)]
    pub summary: DiagnosisSummary,
    pub events: Vec<ServiceEvent>,
    pub event_error: Option<String>,
    pub log_paths: ServiceLogPaths,
    pub config: ServiceConfigStatus,
}

pub const RECENT_WINDOW_MS: i64 = 10 * 60 * 1000;

const SERVICE_INFO_SCRIPT: &str = r#"
$ErrorActionPreference = 'Stop'
$name = $env:LT_SERVICE_NAME
$service = Get-CimInstance Win32_Service -Filter ("Name='" + $name + "'") -ErrorAction SilentlyContinue
if ($service) {
  [pscustomobject]@{
    state = $service.State
    exitCode = $service.ExitCode
    pathName = $service.PathName
  } | ConvertTo-Json -Compress
}
"#;

#[derive(Debug, Clone, PartialEq, Eq)]
struct NativeServiceInfo {
    state: String,
    exit_code: Option<i64>,
    path_name: String,
}

fn state_from_cim(state: &str) -> &'static str {
    match state.trim().to_ascii_lowercase().as_str() {
        "stopped" => "stopped",
        "start pending" => "starting",
        "stop pending" => "stopping",
        "running" => "running",
        "continue pending" => "starting",
        "pause pending" => "stopping",
        "paused" => "paused",
        _ => "unknown",
    }
}

fn manager_kind_from_path(path_name: &str) -> &'static str {
    if path_name.to_ascii_lowercase().contains("nssm.exe") {
        "nssm"
    } else {
        "scm"
    }
}

fn parse_native_service_json(raw: &str) -> Result<Option<NativeServiceInfo>, String> {
    let raw = raw.trim().trim_start_matches('\u{feff}').trim();
    if raw.is_empty() || raw.eq_ignore_ascii_case("null") {
        return Ok(None);
    }
    let parsed: serde_json::Value =
        serde_json::from_str(raw).map_err(|error| format!("解析服务信息失败: {error}"))?;
    let object = parsed
        .as_object()
        .ok_or_else(|| "服务信息不是对象".to_string())?;
    let state = object
        .get("state")
        .and_then(|value| value.as_str())
        .ok_or_else(|| "服务信息缺少 state".to_string())?
        .to_string();
    let path_name = object
        .get("pathName")
        .and_then(|value| value.as_str())
        .unwrap_or_default()
        .to_string();
    let exit_code = object
        .get("exitCode")
        .and_then(|value| value.as_i64().or_else(|| value.as_str()?.parse().ok()));
    Ok(Some(NativeServiceInfo {
        state,
        exit_code,
        path_name,
    }))
}

fn query_native_service(service_name: &str) -> Result<Option<NativeServiceInfo>, String> {
    #[cfg(not(windows))]
    {
        let _ = service_name;
        return Ok(None);
    }
    #[cfg(windows)]
    {
        validate_service_name(service_name)?;
        let mut command = Command::new("powershell.exe");
        hide_console(&mut command);
        let output = command
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                SERVICE_INFO_SCRIPT,
            ])
            .env("LT_SERVICE_NAME", service_name)
            .stdin(Stdio::null())
            .output()
            .map_err(|error| format!("powershell 执行失败: {error}"))?;
        if !output.status.success() {
            return Err(format!(
                "读取服务信息失败: {}",
                decode_native(&output.stderr).trim()
            ));
        }
        parse_native_service_json(&decode_native(&output.stdout))
    }
}

fn native_query(info: &NativeServiceInfo) -> ServiceQueryResult {
    let state = state_from_cim(&info.state).to_string();
    let reason = if state == "unknown" { "unknown" } else { "ok" };
    ServiceQueryResult {
        state,
        state_code: None,
        reason: reason.into(),
        manager_kind: "scm".into(),
        raw: CommandResult {
            code: Some(0),
            stdout: info.path_name.clone(),
            stderr: String::new(),
        },
    }
}

fn classify_native_diagnosis(
    state: &str,
    exit_code: Option<i64>,
    events: &[ServiceEvent],
    now_ms: i64,
) -> DiagnosisSummary {
    let mut recent_exit_count = 0u32;
    let mut last_exit_at: Option<String> = None;
    let mut latest_exit_epoch = 0i64;
    let mut latest_start_failed = false;

    for event in events {
        let Some(epoch) = event_epoch_ms(&event.time) else {
            continue;
        };
        let recent = now_ms.saturating_sub(epoch) <= RECENT_WINDOW_MS;
        match event.id {
            7031 | 7034 if recent => {
                recent_exit_count += 1;
                if epoch >= latest_exit_epoch {
                    latest_exit_epoch = epoch;
                    last_exit_at = Some(event.time.clone());
                }
            }
            7000 | 7009 if recent => latest_start_failed = true,
            _ => {}
        }
    }

    // 1077 = ERROR_SERVICE_NEVER_STARTED，不应按异常退出处理。
    let last_exit_code = exit_code.filter(|code| *code != 0 && *code != 1077);
    let last_exit_kind = last_exit_code.map(exit_code_kind).map(str::to_string);
    let kind = if state == "missing" {
        "missing"
    } else if state == "unknown" {
        "unknown"
    } else if latest_start_failed && state == "stopped" {
        "start-failed"
    } else if recent_exit_count > 0 {
        if state == "running" {
            "crash-loop"
        } else {
            "exit-unexpected"
        }
    } else if state == "stopped" && last_exit_code.is_some() {
        "exit-unexpected"
    } else if state == "stopped" {
        "stopped"
    } else {
        "normal"
    };

    DiagnosisSummary {
        kind: kind.into(),
        last_exit_code,
        last_exit_at,
        last_exit_kind,
        recent_exit_count,
        last_throttle_delay_ms: None,
    }
}

const EVENT_SCRIPT: &str = r#"
$ErrorActionPreference = 'Stop'
$name = $env:LT_SERVICE_NAME
$limit = [int]$env:LT_MAX_EVENTS
$result = @()
$events = Get-WinEvent -FilterHashtable @{ LogName='Application'; ProviderName='nssm' } -MaxEvents 500 -ErrorAction SilentlyContinue
foreach ($event in $events) {
  $data = @($event.Properties | ForEach-Object { [string]$_.Value })
  if ($data -contains $name) {
    $result += [pscustomobject]@{
      time  = $event.TimeCreated.ToString('o')
      id    = [int]$event.Id
      level = [int]$event.Level
      data  = $data
    }
  }
}
$scm = Get-WinEvent -FilterHashtable @{ LogName='System'; ProviderName='Service Control Manager' } -MaxEvents 300 -ErrorAction SilentlyContinue
foreach ($event in $scm) {
  $data = @($event.Properties | ForEach-Object { [string]$_.Value })
  if ($data -contains $name) {
    $result += [pscustomobject]@{
      time  = $event.TimeCreated.ToString('o')
      id    = [int]$event.Id
      level = [int]$event.Level
      data  = $data
    }
  }
}
@($result) | ConvertTo-Json -Compress -Depth 4
"#;

pub fn parse_events_json(raw: &str) -> Result<Vec<ServiceEvent>, String> {
    let raw = raw.trim().trim_start_matches('\u{feff}').trim();
    if raw.is_empty() {
        return Ok(Vec::new());
    }
    let parsed: serde_json::Value =
        serde_json::from_str(raw).map_err(|error| format!("解析 NSSM 事件 JSON 失败: {error}"))?;
    let values = match parsed {
        serde_json::Value::Array(values) => values,
        serde_json::Value::Object(_) => vec![parsed],
        _ => return Err("NSSM 事件 JSON 结构无效".into()),
    };
    values
        .into_iter()
        .map(|value| {
            let object = value
                .as_object()
                .ok_or_else(|| "NSSM 事件条目不是对象".to_string())?;
            let id = object
                .get("id")
                .and_then(json_u64)
                .ok_or_else(|| "NSSM 事件缺少有效 id".to_string())? as u32;
            let level = object.get("level").and_then(json_u64).unwrap_or(4) as u32;
            let time = object
                .get("time")
                .and_then(|value| value.as_str())
                .unwrap_or_default()
                .to_string();
            let data = match object.get("data") {
                Some(serde_json::Value::Array(values)) => values
                    .iter()
                    .map(json_string)
                    .filter(|value| !value.is_empty())
                    .collect(),
                Some(serde_json::Value::String(value)) => vec![value.clone()],
                Some(serde_json::Value::Null) | None => Vec::new(),
                Some(value) => vec![json_string(value)],
            };
            Ok(ServiceEvent {
                time,
                id,
                level,
                data,
            })
        })
        .collect()
}

fn json_u64(value: &serde_json::Value) -> Option<u64> {
    value
        .as_u64()
        .or_else(|| value.as_str()?.trim().parse::<u64>().ok())
}

fn json_string(value: &serde_json::Value) -> String {
    match value {
        serde_json::Value::String(value) => value.clone(),
        serde_json::Value::Number(value) => value.to_string(),
        serde_json::Value::Bool(value) => value.to_string(),
        serde_json::Value::Null => String::new(),
        other => other.to_string(),
    }
}

pub fn classify_diagnosis(
    state: &str,
    reason: &str,
    events: &[ServiceEvent],
    now_ms: i64,
) -> DiagnosisSummary {
    let mut last_exit: Option<(i64, &ServiceEvent)> = None;
    let mut last_throttle: Option<(i64, u64)> = None;
    let mut latest_nssm: Option<(i64, u32)> = None;
    let mut latest_start: Option<i64> = None;
    let mut recent_exit_count = 0u32;
    let mut latest_kill = false;

    for event in events {
        let Some(epoch) = event_epoch_ms(&event.time) else {
            continue;
        };
        let recent = now_ms.saturating_sub(epoch) <= RECENT_WINDOW_MS;
        if event.id < 7000
            && latest_nssm
                .as_ref()
                .map(|(time, _)| epoch > *time)
                .unwrap_or(true)
        {
            latest_nssm = Some((epoch, event.id));
        }
        match event.id {
            1008 => {
                if latest_start.map(|time| epoch > time).unwrap_or(true) {
                    latest_start = Some(epoch);
                }
            }
            1013 => {
                if recent {
                    recent_exit_count += 1;
                }
                if last_exit
                    .as_ref()
                    .map(|(time, _)| epoch > *time)
                    .unwrap_or(true)
                {
                    last_exit = Some((epoch, event));
                }
            }
            1034 => {
                let delay = event
                    .data
                    .get(2)
                    .and_then(|value| value.parse::<u64>().ok());
                if let Some(delay) = delay {
                    if last_throttle
                        .as_ref()
                        .map(|(time, _)| epoch > *time)
                        .unwrap_or(true)
                    {
                        last_throttle = Some((epoch, delay));
                    }
                }
            }
            1011 | 1023 | 1027 if recent => latest_kill = true,
            _ => {}
        }
    }

    let latest_nssm_id = latest_nssm.map(|(_, id)| id);
    let latest_launch = latest_nssm_id == Some(1010);
    let latest_start_failed = latest_nssm_id == Some(1006);
    let app_exited = state == "running"
        && last_exit
            .as_ref()
            .filter(|(time, _)| now_ms.saturating_sub(*time) <= RECENT_WINDOW_MS)
            .map(|(time, _)| latest_start.map(|start| *time > start).unwrap_or(true))
            .unwrap_or(false);
    let last_exit_code = last_exit
        .as_ref()
        .and_then(|(_, event)| event.data.get(2))
        .and_then(|value| value.parse::<i64>().ok());
    let last_exit_at = last_exit.as_ref().map(|(_, event)| event.time.clone());
    let last_exit_kind = last_exit_code.map(exit_code_kind).map(str::to_string);
    let last_throttle_delay_ms = last_throttle.as_ref().map(|(_, delay)| *delay);

    let kind = if state == "missing" {
        "missing"
    } else if state == "unknown" && reason == "scm-unavailable" {
        "scm-unavailable"
    } else if latest_launch {
        "launch-failed"
    } else if latest_start_failed {
        "start-failed"
    } else if state == "paused" {
        if last_throttle_delay_ms.is_some() {
            "throttled"
        } else if recent_exit_count >= 3 {
            "crash-loop"
        } else {
            "normal"
        }
    } else if state == "stopped" {
        if last_exit_code.map(|code| code != 0).unwrap_or(false) {
            "exit-unexpected"
        } else if latest_kill {
            "forced-stop"
        } else {
            "stopped"
        }
    } else if state == "running" {
        if app_exited {
            "app-exited"
        } else if last_throttle_delay_ms.is_some() || recent_exit_count >= 1 {
            "crash-loop"
        } else {
            "normal"
        }
    } else if state == "unknown" {
        "unknown"
    } else {
        "normal"
    };

    DiagnosisSummary {
        kind: kind.into(),
        last_exit_code,
        last_exit_at,
        last_exit_kind,
        recent_exit_count,
        last_throttle_delay_ms,
    }
}

fn event_epoch_ms(time: &str) -> Option<i64> {
    DateTime::parse_from_rfc3339(time)
        .ok()
        .map(|time| time.timestamp_millis())
}

pub fn exit_code_kind(code: i64) -> &'static str {
    match code {
        0 => "normal",
        10 => "launcher-invalid-args",
        11 => "launcher-exe-path",
        12 => "launcher-verify-core",
        13 => "launcher-spawn-core",
        14 => "launcher-wait-core",
        code if code as u32 == 0xC000013A => "control-c-exit",
        code if code as u32 == 0xC0000005 => "access-violation",
        code if code as u32 == 0xC0000409 => "stack-buffer-overrun",
        code if code as u32 == 0xC0000135 => "dll-not-found",
        code if code as u32 == 0xC0000142 => "dll-init-failed",
        _ => "unknown",
    }
}

pub fn incident_key(service: &str, summary: &DiagnosisSummary) -> String {
    format!(
        "{}|{}|{}|{}|{}",
        service,
        summary.kind,
        summary.last_exit_at.as_deref().unwrap_or("-"),
        summary.recent_exit_count,
        summary
            .last_throttle_delay_ms
            .map(|value| value.to_string())
            .unwrap_or_else(|| "-".into())
    )
}

fn incident_is_abnormal(kind: &str) -> bool {
    matches!(
        kind,
        "crash-loop"
            | "throttled"
            | "start-failed"
            | "launch-failed"
            | "exit-unexpected"
            | "forced-stop"
    )
}

static LAST_INCIDENTS: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();

fn persist_incident(root: &std::path::Path, service: &str, summary: &DiagnosisSummary) {
    if !incident_is_abnormal(&summary.kind) {
        return;
    }
    let key = incident_key(service, summary);
    {
        let incidents = LAST_INCIDENTS.get_or_init(|| Mutex::new(HashMap::new()));
        let mut incidents = incidents.lock().unwrap_or_else(|error| error.into_inner());
        if incidents.get(service) == Some(&key) {
            return;
        }
        incidents.insert(service.to_string(), key);
    }
    let paths = service_log_paths(root, service, "");
    let Some(parent) = std::path::Path::new(&paths.stdio).parent() else {
        return;
    };
    if std::fs::create_dir_all(parent).is_err() {
        return;
    }
    let line = serde_json::json!({
        "time": Local::now().to_rfc3339(),
        "service": service,
        "kind": summary.kind,
        "lastExitCode": summary.last_exit_code,
        "lastExitKind": summary.last_exit_kind,
        "lastExitAt": summary.last_exit_at,
        "recentExitCount": summary.recent_exit_count,
        "lastThrottleDelayMs": summary.last_throttle_delay_ms,
    });
    let path = parent.join("incidents.log");
    // 超过 4MiB 先轮转（覆盖上一份 .1），避免长期无限增长
    if std::fs::metadata(&path)
        .map(|meta| meta.len() >= 4 * 1024 * 1024)
        .unwrap_or(false)
    {
        let _ = std::fs::rename(&path, parent.join("incidents.log.1"));
    }
    let Ok(mut file) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&path)
    else {
        return;
    };
    use std::io::Write;
    let _ = writeln!(file, "{line}");
}

pub fn event_category(id: u32) -> &'static str {
    match id {
        1006 => "start-failed",
        1008 => "started",
        1010 => "launch-failed",
        1011 | 1023 | 1027 => "kill",
        1013 => "app-exit",
        1014..=1016 => "restart",
        1034 => "throttle",
        1035 => "resume",
        1040 | 1041 => "control",
        7000 | 7009 | 7011 | 7031 | 7034 | 7035 | 7036 | 7040 | 7045 => "scm",
        _ => "unknown",
    }
}

pub fn diagnose(
    app: &tauri::AppHandle,
    service_name: &str,
    max_events: Option<u32>,
) -> Result<ServiceDiagnosis, String> {
    validate_service_name(service_name)?;
    let root = resource_root(app)?;
    let native = match query_native_service(service_name) {
        Ok(info) => info,
        Err(error) => {
            log::warn!(
                target: "lighttier::service",
                "读取服务形态失败 service={service_name} error={error}"
            );
            None
        }
    };
    let (events, event_error) = match query_events(service_name, max_events) {
        Ok(events) => (events, None),
        Err(error) => {
            log::warn!(
                target: "lighttier::service",
                "读取服务事件失败 service={service_name} kind=event-log-unavailable error={error}"
            );
            (Vec::new(), Some(error))
        }
    };

    if let Some(info) = native
        .as_ref()
        .filter(|info| manager_kind_from_path(&info.path_name) == "scm")
    {
        let query = native_query(info);
        let summary = classify_native_diagnosis(
            &query.state,
            info.exit_code,
            &events,
            chrono::Utc::now().timestamp_millis(),
        );
        let kernel_dir = file_log_dir_from_parameters(&info.path_name)
            .map(|path| path.to_string_lossy().replace('\\', "/"));
        let log_paths = ServiceLogPaths {
            stdio: String::new(),
            bootstrap: None,
            kernel_dir,
        };
        persist_incident(&root, service_name, &summary);
        return Ok(ServiceDiagnosis {
            service: service_name.to_string(),
            query,
            summary,
            events,
            event_error,
            log_paths,
            config: ServiceConfigStatus {
                consistent: true,
                issues: Vec::new(),
            },
        });
    }

    let query = query_service(app, service_name)?;
    let app_parameters = read_service_value(app, service_name, "AppParameters")
        .ok()
        .filter(|result| result.code == Some(0))
        .map(|result| result.stdout)
        .unwrap_or_default();
    let log_paths = service_log_paths(&root, service_name, &app_parameters);
    let summary = classify_diagnosis(
        &query.state,
        &query.reason,
        &events,
        chrono::Utc::now().timestamp_millis(),
    );
    let config = if query.state == "missing" {
        ServiceConfigStatus {
            consistent: true,
            issues: Vec::new(),
        }
    } else {
        check_config(app, service_name).unwrap_or_else(|error| {
            log::warn!(
                target: "lighttier::service",
                "读取服务配置状态失败 service={service_name} error={error}"
            );
            ServiceConfigStatus {
                consistent: false,
                issues: vec!["configUnreadable".into()],
            }
        })
    };
    persist_incident(&root, service_name, &summary);
    Ok(ServiceDiagnosis {
        service: service_name.to_string(),
        query,
        summary,
        events,
        event_error,
        log_paths,
        config,
    })
}

pub fn export_diagnosis(app: &tauri::AppHandle, service_name: &str) -> Result<String, String> {
    let diagnosis = diagnose(app, service_name, Some(100))?;
    let root = resource_root(app)?;
    let paths = service_log_paths(&root, service_name, "");
    let dir = Path::new(&paths.stdio)
        .parent()
        .ok_or_else(|| "无法解析服务日志目录".to_string())?;
    std::fs::create_dir_all(dir).map_err(|error| format!("创建服务日志目录失败: {error}"))?;
    let file = dir.join(format!(
        "diagnosis-{}.json",
        Local::now().format("%Y%m%d-%H%M%S")
    ));
    let content = serde_json::to_string_pretty(&diagnosis)
        .map_err(|error| format!("编码服务诊断失败: {error}"))?;
    std::fs::write(&file, content).map_err(|error| format!("写入服务诊断失败: {error}"))?;
    Ok(file.to_string_lossy().replace('\\', "/"))
}

fn query_events(service_name: &str, max_events: Option<u32>) -> Result<Vec<ServiceEvent>, String> {
    #[cfg(not(windows))]
    {
        let _ = (service_name, max_events);
        return Err("服务诊断仅支持 Windows".into());
    }
    #[cfg(windows)]
    {
        let limit = max_events.unwrap_or(50).clamp(1, 100);
        let mut command = Command::new("powershell.exe");
        hide_console(&mut command);
        let output = command
            .args(["-NoProfile", "-NonInteractive", "-Command", EVENT_SCRIPT])
            .env("LT_SERVICE_NAME", service_name)
            .env("LT_MAX_EVENTS", limit.to_string())
            .stdin(Stdio::null())
            .output()
            .map_err(|error| format!("powershell 执行失败: {error}"))?;
        if !output.status.success() {
            return Err(format!(
                "读取 NSSM 事件日志失败: {}",
                decode_native(&output.stderr).trim()
            ));
        }
        let mut events = parse_events_json(&decode_native(&output.stdout))?;
        events.retain(|event| event.data.iter().any(|value| value == service_name));
        events.sort_by_key(|event| {
            event_epoch_ms(&event.time)
                .map(std::cmp::Reverse)
                .unwrap_or(std::cmp::Reverse(0))
        });
        events.truncate(limit as usize);
        Ok(events)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::DateTime;

    const NOW: i64 = 1_700_000_000_000;

    fn event(id: u32, data: &[&str], ago_ms: i64) -> ServiceEvent {
        ServiceEvent {
            time: DateTime::from_timestamp_millis(NOW - ago_ms)
                .unwrap()
                .to_rfc3339(),
            id,
            level: 4,
            data: data.iter().map(|value| value.to_string()).collect(),
        }
    }

    #[test]
    fn parses_single_and_array_events() {
        let single = r#"{"time":"2026-11-28T16:16:13+08:00","id":1008,"level":4,"data":["a","b"]}"#;
        assert_eq!(parse_events_json(single).unwrap().len(), 1);

        let many = format!("[{single},{single}]");
        let parsed = parse_events_json(&many).unwrap();
        assert_eq!(parsed.len(), 2);
        assert_eq!(parsed[0].id, 1008);
        assert_eq!(parsed[0].data, vec!["a", "b"]);

        let bom = format!("\u{feff}{single}");
        assert!(parse_events_json(&bom).is_ok());
    }

    #[test]
    fn parses_event_data_string_and_missing_fields() {
        let one = r#"{"time":"2026-11-28T16:16:13+08:00","id":1040,"level":4,"data":"START"}"#;
        let parsed = parse_events_json(one).unwrap();
        assert_eq!(parsed[0].data, vec!["START"]);

        let missing = r#"{"id":1040}"#;
        let parsed = parse_events_json(missing).unwrap();
        assert_eq!(parsed[0].data, Vec::<String>::new());
        assert_eq!(parsed[0].level, 4);
    }

    #[test]
    fn rejects_malformed_event_json() {
        assert!(parse_events_json("not json").is_err());
        assert!(parse_events_json("{}").is_err());
        assert!(parse_events_json(r#"{"id":"x"}"#).is_err());
    }

    #[test]
    fn classifies_missing_and_scm_failures() {
        assert_eq!(
            classify_diagnosis("missing", "service-missing", &[], NOW).kind,
            "missing"
        );
        assert_eq!(
            classify_diagnosis("unknown", "scm-unavailable", &[], NOW).kind,
            "scm-unavailable"
        );
    }

    #[test]
    fn classifies_paused_throttle_and_crash_loop() {
        let throttled = classify_diagnosis(
            "paused",
            "ok",
            &[event(1034, &["svc", "1500", "8000"], 60_000)],
            NOW,
        );
        assert_eq!(throttled.kind, "throttled");
        assert_eq!(throttled.last_throttle_delay_ms, Some(8000));

        let crashed = classify_diagnosis(
            "paused",
            "ok",
            &[
                event(1013, &["app", "svc", "12"], 10_000),
                event(1013, &["app", "svc", "12"], 30_000),
                event(1013, &["app", "svc", "12"], 50_000),
            ],
            NOW,
        );
        assert_eq!(crashed.kind, "crash-loop");
        assert_eq!(crashed.recent_exit_count, 3);
        assert_eq!(crashed.last_exit_code, Some(12));
        assert_eq!(
            crashed.last_exit_kind.as_deref(),
            Some("launcher-verify-core")
        );

        let user_paused = classify_diagnosis(
            "paused",
            "ok",
            &[event(1040, &["svc", "STOP"], 60_000)],
            NOW,
        );
        assert_eq!(user_paused.kind, "normal");
    }

    #[test]
    fn classifies_stopped_forced_and_normal_stops() {
        let unexpected = classify_diagnosis(
            "stopped",
            "ok",
            &[event(1013, &["app", "svc", "3221225786"], 10_000)],
            NOW,
        );
        assert_eq!(unexpected.kind, "exit-unexpected");
        assert_eq!(unexpected.last_exit_kind.as_deref(), Some("control-c-exit"));

        let forced = classify_diagnosis(
            "stopped",
            "ok",
            &[
                event(1023, &["svc", "123", "0"], 5_000),
                event(1027, &["123", "100", "svc"], 6_000),
            ],
            NOW,
        );
        assert_eq!(forced.kind, "forced-stop");

        let normal = classify_diagnosis("stopped", "ok", &[], NOW);
        assert_eq!(normal.kind, "stopped");
    }

    #[test]
    fn classifies_launch_and_start_failures_before_state() {
        let launch = classify_diagnosis(
            "stopped",
            "ok",
            &[event(1010, &["svc", "app", "ERROR"], 10_000)],
            NOW,
        );
        assert_eq!(launch.kind, "launch-failed");

        let start = classify_diagnosis(
            "stopped",
            "ok",
            &[event(1006, &["app", "svc", "5"], 10_000)],
            NOW,
        );
        assert_eq!(start.kind, "start-failed");
    }

    #[test]
    fn ignores_old_launch_failure_after_successful_start() {
        let recovered = classify_diagnosis(
            "running",
            "ok",
            &[
                event(1008, &["lighttier.exe", "--x", "svc", "C:/res"], 5_000),
                event(1010, &["svc", "lighttier.exe", "ERROR"], 30_000),
            ],
            NOW,
        );
        assert_eq!(recovered.kind, "normal");
    }

    #[test]
    fn classifies_running_host_with_exited_app_as_app_exited() {
        let exited = classify_diagnosis(
            "running",
            "ok",
            &[
                event(1013, &["app", "svc", "12"], 20_000),
                event(1023, &["svc", "123", "12"], 19_999),
                event(1027, &["123", "100", "svc"], 19_998),
            ],
            NOW,
        );
        assert_eq!(exited.kind, "app-exited");
        assert_eq!(exited.last_exit_code, Some(12));

        let restarted = classify_diagnosis(
            "running",
            "ok",
            &[
                event(1008, &["app", "--x", "svc", "C:/res"], 10_000),
                event(1013, &["app", "svc", "12"], 20_000),
            ],
            NOW,
        );
        assert_eq!(restarted.kind, "crash-loop");

        let old = classify_diagnosis(
            "running",
            "ok",
            &[event(1013, &["app", "svc", "12"], RECENT_WINDOW_MS + 1)],
            NOW,
        );
        assert_eq!(old.kind, "normal");
    }

    #[test]
    fn maps_native_service_states_and_manager_kind() {
        assert_eq!(state_from_cim("Running"), "running");
        assert_eq!(state_from_cim("Stopped"), "stopped");
        assert_eq!(state_from_cim("Start Pending"), "starting");
        assert_eq!(state_from_cim("Stop Pending"), "stopping");
        assert_eq!(state_from_cim("Paused"), "paused");
        assert_eq!(state_from_cim("Bogus"), "unknown");

        assert_eq!(
            manager_kind_from_path(r"C:\LightTier\resource\nssm.exe"),
            "nssm"
        );
        assert_eq!(
            manager_kind_from_path(r"C:\LightTier\resource\core\easytier-core.exe --x"),
            "scm"
        );
    }

    #[test]
    fn parses_native_service_json_and_missing_service() {
        assert_eq!(parse_native_service_json("").unwrap(), None);
        assert_eq!(parse_native_service_json("null").unwrap(), None);
        let one =
            r#"{"state":"Stopped","exitCode":12,"pathName":"C:\\core.exe --config-file a.toml"}"#;
        let parsed = parse_native_service_json(one).unwrap().unwrap();
        assert_eq!(parsed.state, "Stopped");
        assert_eq!(parsed.exit_code, Some(12));
        assert!(parsed.path_name.contains("--config-file"));
        assert!(parse_native_service_json("not json").is_err());
    }

    #[test]
    fn classifies_native_scm_failures() {
        let recovering =
            classify_native_diagnosis("running", Some(0), &[event(7034, &["svc"], 10_000)], NOW);
        assert_eq!(recovering.kind, "crash-loop");
        assert_eq!(recovering.recent_exit_count, 1);

        let unexpected =
            classify_native_diagnosis("stopped", Some(12), &[event(7031, &["svc"], 20_000)], NOW);
        assert_eq!(unexpected.kind, "exit-unexpected");
        assert_eq!(unexpected.last_exit_code, Some(12));
        assert_eq!(
            unexpected.last_exit_kind.as_deref(),
            Some("launcher-verify-core")
        );

        let start_failed =
            classify_native_diagnosis("stopped", Some(0), &[event(7000, &["svc"], 10_000)], NOW);
        assert_eq!(start_failed.kind, "start-failed");

        let stopped = classify_native_diagnosis("stopped", Some(0), &[], NOW);
        assert_eq!(stopped.kind, "stopped");

        let never_started = classify_native_diagnosis("stopped", Some(1077), &[], NOW);
        assert_eq!(never_started.kind, "stopped");
        assert_eq!(never_started.last_exit_code, None);

        let running = classify_native_diagnosis("running", Some(0), &[], NOW);
        assert_eq!(running.kind, "normal");
    }

    #[test]
    fn maps_exit_codes_and_event_categories() {
        assert_eq!(exit_code_kind(0), "normal");
        assert_eq!(exit_code_kind(12), "launcher-verify-core");
        assert_eq!(exit_code_kind(13), "launcher-spawn-core");
        assert_eq!(exit_code_kind(0xC000013A_u32 as i64), "control-c-exit");
        assert_eq!(exit_code_kind(0xC0000005_u32 as i64), "access-violation");
        assert_eq!(exit_code_kind(99), "unknown");

        assert_eq!(event_category(1008), "started");
        assert_eq!(event_category(1013), "app-exit");
        assert_eq!(event_category(1014), "restart");
        assert_eq!(event_category(1034), "throttle");
        assert_eq!(event_category(1023), "kill");
        assert_eq!(event_category(1040), "control");
        assert_eq!(event_category(1010), "launch-failed");
        assert_eq!(event_category(1006), "start-failed");
        assert_eq!(event_category(7000), "scm");
        assert_eq!(event_category(7045), "scm");
        assert_eq!(event_category(9999), "unknown");
    }
}
