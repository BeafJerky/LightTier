/**
 * 系统操作（Windows 桌面）薄封装。
 *
 * 参数由 Rust 侧二次校验并按固定模板执行；浏览器 Mock 不允许静默降级，
 * 调用方必须先通过 isTauri() 判断运行环境。
 */
import { invoke, isTauri } from '@tauri-apps/api/core'

export interface RouteRow {
  target: string
  mask: string
  gateway: string
  metric: number
}

export interface ProcessInfo {
  name: string
  commandLine: string
  path: string
  pid: number
  memory: number
}

export interface CommandResult {
  code: number | null
  stdout: string
  stderr: string
}

export interface CommandFailure {
  code: number
  msg?: string
  stdout: string
  stderr: string
}

export type ServiceState =
  | 'stopped'
  | 'starting'
  | 'stopping'
  | 'running'
  | 'paused'
  | 'missing'
  | 'unknown'

export type ServiceQueryReason = 'ok' | 'service-missing' | 'scm-unavailable' | 'unknown'

export type ServiceManagerKind = 'nssm' | 'scm' | 'none'

export interface ServiceQueryResult {
  state: ServiceState
  stateCode: number | null
  reason: ServiceQueryReason
  managerKind: ServiceManagerKind
  raw: CommandResult
}

export interface ForceCleanupResult {
  killed: boolean
  removed: boolean
  state: ServiceState
}

export interface ServiceLogPaths {
  stdio: string
  bootstrap: string | null
  kernelDir: string | null
}

export type ServiceDiagnosisKind =
  | 'normal'
  | 'stopped'
  | 'missing'
  | 'crash-loop'
  | 'throttled'
  | 'start-failed'
  | 'launch-failed'
  | 'exit-unexpected'
  | 'forced-stop'
  | 'app-exited'
  | 'scm-unavailable'
  | 'unknown'

export interface ServiceEvent {
  time: string
  id: number
  level: number
  data: string[]
}

export interface ServiceConfigStatus {
  consistent: boolean
  issues: string[]
}

export interface ServiceDiagnosis {
  service: string
  query: ServiceQueryResult
  kind: ServiceDiagnosisKind
  lastExitCode: number | null
  lastExitAt: string | null
  lastExitKind: string | null
  recentExitCount: number
  lastThrottleDelayMs: number | null
  events: ServiceEvent[]
  eventError: string | null
  logPaths: ServiceLogPaths
  config: ServiceConfigStatus
}

const toExecuteResult = (result: CommandResult): string | CommandFailure => {
  const code = result.code ?? 0
  const stdout = result.stdout || ''
  const stderr = result.stderr || ''
  if (code !== 0) {
    return {
      code,
      msg: stderr.trim() || stdout.trim() || `退出码 ${code}`,
      stdout: stdout.trim(),
      stderr: stderr.trim()
    }
  }
  return stdout.trim() || { code: 0, stdout: '', stderr: stderr.trim() }
}

const call = async <T>(command: string, args?: Record<string, unknown>): Promise<T> => {
  if (!isTauri()) {
    throw new Error('system operations require desktop runtime')
  }
  return invoke<T>(command, args)
}

export const activeAdapter = (): Promise<string | null> => call('sysops_active_adapter')

export const defaultGateway = (): Promise<string | null> => call('sysops_default_gateway')

export const setAdapterMetric = (name: string, enabled: boolean): Promise<void> =>
  call('sysops_set_adapter_metric', { name, enabled })

export const routeAdd = (
  target: string,
  mask: string,
  gateway: string,
  metric: number
): Promise<void> => call('sysops_route_add', { target, mask, gateway, metric })

export const routeDelete = (target: string, mask: string, gateway: string): Promise<void> =>
  call('sysops_route_delete', { target, mask, gateway })

export const routeChangeDefault = (gateway: string, metric: number): Promise<void> =>
  call('sysops_route_change_default', { gateway, metric })

export const printRoutes = (): Promise<RouteRow[]> => call('sysops_route_print')

export const routeExists = (ip: string): Promise<boolean> => call('sysops_route_exists', { ip })

export const listProcesses = (filter: string): Promise<ProcessInfo[]> =>
  call('sysops_list_processes', { filter })

export const killProcess = (pid: number): Promise<boolean> => call('sysops_kill_process', { pid })

/** 受控执行 nssm：Rust 侧校验动词与 set 键白名单 */
export const runNssmCommand = async (args: string[]): Promise<string | CommandFailure> =>
  toExecuteResult(await call<CommandResult>('sysops_nssm_run', { args }))

/** 查询服务结构化状态（status + statuscode），区分未安装/SCM 不可用/未知 */
export const queryService = (serviceName: string): Promise<ServiceQueryResult> =>
  call<ServiceQueryResult>('sysops_service_query', { serviceName })

/** 为服务应用诊断设置（AppStdout/AppStderr/轮转）；路径由 Rust 侧计算 */
export const applyServiceDiagnostics = (serviceName: string): Promise<ServiceLogPaths> =>
  call<ServiceLogPaths>('sysops_service_apply_diagnostics', { serviceName })

/** 强制结束无响应的 NSSM 宿主（仅限 LightTier 内置 NSSM 托管服务） */
export const forceCleanupService = (serviceName: string): Promise<ForceCleanupResult> =>
  call<ForceCleanupResult>('sysops_force_cleanup_service', { serviceName })

/** 读取 NSSM 事件日志并做业务判定（崩溃循环/节流/异常退出等） */
export const diagnoseService = (
  serviceName: string,
  maxEvents?: number
): Promise<ServiceDiagnosis> =>
  call<ServiceDiagnosis>('sysops_service_diagnose', { serviceName, maxEvents })

/** 修复服务 Application/AppParameters 与诊断设置，返回修复后一致性 */
export const repairService = (serviceName: string): Promise<ServiceConfigStatus> =>
  call<ServiceConfigStatus>('sysops_service_repair', { serviceName })

/** 导出服务诊断 JSON 到服务日志目录，返回文件路径 */
export const exportServiceDiagnosis = (serviceName: string): Promise<string> =>
  call<string>('sysops_service_export_diagnosis', { serviceName })

/** 受控执行 easytier-cli：仅版本、node/peer 查询与 service 子命令 */
export const runCliCommand = async (args: string[]): Promise<string | CommandFailure> =>
  toExecuteResult(await call<CommandResult>('sysops_cli_run', { args }))

/** Unix 桌面补可执行位；Windows 为 no-op */
export const ensureExecutable = (paths: string[]): Promise<void> =>
  call('sysops_ensure_executable', { paths })

/** 打开本地路径或 http(s) 链接 */
export const openPath = (path: string): Promise<void> => call('open_path', { path })

/** 安装前校验内核包 SHA-256，返回后端内置清单中的可信摘要供解压时复核 */
export const verifyCorePackage = (version: string, path: string): Promise<string> =>
  call('sysops_verify_core_package', { version, path })

/** 解压后校验 resource/core 直属 core/cli 真实文件的 SHA-256 */
export const verifyCoreFiles = (): Promise<void> => call('sysops_verify_core_files')
