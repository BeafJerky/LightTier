/**
 * 服务诊断：读取 NSSM 事件日志、启动器日志与结构化状态，并做缓存/动作封装。
 *
 * 事件查询是系统级只读调用，默认缓存 30 秒；状态轮询不直接依赖本组合式函数。
 */
import { computed, ref, type Ref } from 'vue'
import { isTauri } from '@tauri-apps/api/core'
import { error as logError, info } from '@tauri-apps/plugin-log'
import type {
  ServiceDiagnosis,
  ServiceDiagnosisKind,
  ServiceEvent,
  ServiceState
} from '@/shared/platform/systemOps'
import * as systemOps from '@/shared/platform/systemOps'

export const SERVICE_DIAGNOSTICS_TTL_MS = 30_000

interface CacheEntry {
  at: number
  value: ServiceDiagnosis
}

const cache = new Map<string, CacheEntry>()

export const clearServiceDiagnosticsCache = (serviceName?: string): void => {
  if (serviceName) cache.delete(serviceName)
  else cache.clear()
}

const eventCategory = (id: number): string => {
  if (id === 1006) return 'start-failed'
  if (id === 1008) return 'started'
  if (id === 1010) return 'launch-failed'
  if (id === 1011 || id === 1023 || id === 1027) return 'kill'
  if (id === 1013) return 'app-exit'
  if (id === 1014 || id === 1015 || id === 1016) return 'restart'
  if (id === 1034) return 'throttle'
  if (id === 1035) return 'resume'
  if (id === 1040 || id === 1041) return 'control'
  if ([7000, 7009, 7011, 7031, 7034, 7035, 7036, 7040, 7045].includes(id)) return 'scm'
  return 'unknown'
}

export const serviceEventCategory = eventCategory

export const serviceEventSummary = (event: ServiceEvent): string => {
  const data = event.data.filter(Boolean)
  switch (event.id) {
    case 1008:
      return data[1] || data[0] || ''
    case 1013:
      return data[2] ? `exit=${data[2]}` : data.join(' | ')
    case 1014:
      return [data[1] ? `exit=${data[1]}` : '', data[2], data[3]].filter(Boolean).join(' | ')
    case 1034:
      return data[1] && data[2] ? `${data[1]} ms → ${data[2]} ms` : data.join(' | ')
    case 1040:
    case 1041:
      return data[1] || ''
    case 1023:
      return [data[1] ? `pid=${data[1]}` : '', data[2] ? `exit=${data[2]}` : '']
        .filter(Boolean)
        .join(' | ')
    default:
      return data.join(' | ')
  }
}

const mockDiagnosis = (serviceName: string): ServiceDiagnosis => {
  const now = Date.now()
  const time = (offset: number) => new Date(now - offset).toISOString()
  const events: ServiceEvent[] = [
    {
      time: time(8_000),
      id: 1034,
      level: 3,
      data: [serviceName, '1500', '8000']
    },
    {
      time: time(12_000),
      id: 1013,
      level: 4,
      data: ['lighttier.exe', serviceName, '12']
    },
    {
      time: time(16_000),
      id: 1014,
      level: 4,
      data: [serviceName, '12', 'Restart', 'lighttier.exe']
    },
    {
      time: time(20_000),
      id: 1013,
      level: 4,
      data: ['lighttier.exe', serviceName, '12']
    },
    {
      time: time(24_000),
      id: 1013,
      level: 4,
      data: ['lighttier.exe', serviceName, '12']
    }
  ]
  return {
    service: serviceName,
    query: {
      state: 'paused',
      stateCode: 7,
      reason: 'ok',
      managerKind: 'nssm',
      raw: { code: 0, stdout: 'SERVICE_PAUSED', stderr: '' }
    },
    kind: 'throttled',
    lastExitCode: 12,
    lastExitAt: time(12_000),
    lastExitKind: 'launcher-verify-core',
    recentExitCount: 3,
    lastThrottleDelayMs: 8000,
    events,
    eventError: null,
    logPaths: {
      stdio: `C:/res/logs/service/${serviceName}/stdio.log`,
      bootstrap: 'C:/res/logs/service/demo/bootstrap.log',
      kernelDir: 'C:/res/logs/kernel/demo'
    },
    config: { consistent: false, issues: ['stdio', 'rotate'] }
  }
}

const buildDiagnosisText = (diagnosis: ServiceDiagnosis): string => {
  const lines = [
    `service: ${diagnosis.service}`,
    `state: ${diagnosis.query.state} (${diagnosis.query.reason})`,
    `kind: ${diagnosis.kind}`,
    `lastExitCode: ${diagnosis.lastExitCode ?? '-'}`,
    `lastExitKind: ${diagnosis.lastExitKind ?? '-'}`,
    `recentExitCount: ${diagnosis.recentExitCount}`,
    `throttleDelayMs: ${diagnosis.lastThrottleDelayMs ?? '-'}`,
    `stdio: ${diagnosis.logPaths.stdio || '-'}`,
    `bootstrap: ${diagnosis.logPaths.bootstrap ?? '-'}`,
    `kernelDir: ${diagnosis.logPaths.kernelDir ?? '-'}`,
    `eventError: ${diagnosis.eventError ?? '-'}`,
    'events:'
  ]
  for (const event of diagnosis.events) {
    lines.push(`  ${event.time} id=${event.id} level=${event.level} ${serviceEventSummary(event)}`)
  }
  return lines.join('\n')
}

export function useServiceDiagnostics(serviceName: Ref<string> | string) {
  const name = computed(() => (typeof serviceName === 'string' ? serviceName : serviceName.value))
  const diagnosis = ref<ServiceDiagnosis | null>(null)
  const loading = ref(false)
  const applying = ref(false)
  const error = ref('')

  const refresh = async (force = false): Promise<void> => {
    if (!name.value) return
    const cached = cache.get(name.value)
    if (!force && cached && Date.now() - cached.at < SERVICE_DIAGNOSTICS_TTL_MS) {
      diagnosis.value = cached.value
      error.value = ''
      return
    }
    loading.value = true
    error.value = ''
    try {
      const value = isTauri()
        ? await systemOps.diagnoseService(name.value, 50)
        : mockDiagnosis(name.value)
      diagnosis.value = value
      cache.set(name.value, { at: Date.now(), value })
      info(
        `服务诊断:${name.value} state:${value.query.state} kind:${value.kind} events:${value.events.length}`
      )
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : String(cause)
      logError(`服务诊断失败:${name.value}:${JSON.stringify(cause)}`)
    } finally {
      loading.value = false
    }
  }

  const continueService = async (): Promise<boolean> => {
    if (!name.value) return false
    if (!isTauri()) {
      if (diagnosis.value) {
        diagnosis.value = {
          ...diagnosis.value,
          query: {
            ...diagnosis.value.query,
            state: 'running' as ServiceState,
            stateCode: 4,
            raw: { code: 0, stdout: 'SERVICE_RUNNING', stderr: '' }
          },
          kind: 'normal' as ServiceDiagnosisKind
        }
      }
      return true
    }
    const { continueServiceOnWindows } = await import('@/shared/platform/shellUtil')
    const ok = await continueServiceOnWindows(name.value)
    await refresh(true)
    return ok
  }

  const restartService = async (): Promise<boolean> => {
    if (!name.value) return false
    applying.value = true
    try {
      if (!isTauri()) {
        if (diagnosis.value) {
          diagnosis.value = {
            ...diagnosis.value,
            query: {
              ...diagnosis.value.query,
              state: 'running' as ServiceState,
              stateCode: 4,
              raw: { code: 0, stdout: 'SERVICE_RUNNING', stderr: '' }
            },
            kind: 'normal' as ServiceDiagnosisKind,
            recentExitCount: 0,
            lastExitCode: null,
            lastExitAt: null,
            lastExitKind: null
          }
        }
        return true
      }
      const { stopServiceOnWindows, startServiceOnWindows } =
        await import('@/shared/platform/shellUtil')
      if (!(await stopServiceOnWindows(name.value))) return false
      const started = await startServiceOnWindows(name.value)
      await refresh(true)
      return started
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : String(cause)
      logError(`重启服务失败:${name.value}:${JSON.stringify(cause)}`)
      return false
    } finally {
      applying.value = false
    }
  }

  const applyDiagnostics = async (): Promise<boolean> => {
    if (!name.value) return false
    applying.value = true
    try {
      if (isTauri()) {
        await systemOps.applyServiceDiagnostics(name.value)
      }
      await refresh(true)
      return true
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : String(cause)
      logError(`应用服务诊断设置失败:${name.value}:${JSON.stringify(cause)}`)
      return false
    } finally {
      applying.value = false
    }
  }

  const openLog = async (path: string | null): Promise<boolean> => {
    if (!path) return false
    try {
      const { openPath } = await import('@/shared/platform/fileUtil')
      return await openPath(path)
    } catch (cause) {
      logError(`打开服务日志失败:${path}:${JSON.stringify(cause)}`)
      return false
    }
  }

  const openDirectory = async (path: string | null): Promise<boolean> => openLog(path)

  const openLogDir = async (path: string | null): Promise<boolean> => {
    if (!path) return false
    const normalized = path.replace(/\\/g, '/')
    const dir = normalized.slice(0, normalized.lastIndexOf('/'))
    return openLog(dir || null)
  }

  const repairConfig = async (): Promise<boolean> => {
    if (!name.value) return false
    applying.value = true
    try {
      if (isTauri()) {
        const status = await systemOps.repairService(name.value)
        if (diagnosis.value) {
          diagnosis.value = { ...diagnosis.value, config: status }
        }
      } else if (diagnosis.value) {
        diagnosis.value = {
          ...diagnosis.value,
          config: { consistent: true, issues: [] }
        }
      }
      await refresh(true)
      return true
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : String(cause)
      logError(`修复服务配置失败:${name.value}:${JSON.stringify(cause)}`)
      return false
    } finally {
      applying.value = false
    }
  }

  const exportDiagnosis = async (): Promise<string | null> => {
    if (!name.value) return null
    try {
      if (isTauri()) {
        return await systemOps.exportServiceDiagnosis(name.value)
      }
      return `C:/res/logs/service/${name.value}/diagnosis-demo.json`
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : String(cause)
      logError(`导出服务诊断失败:${name.value}:${JSON.stringify(cause)}`)
      return null
    }
  }

  const copyDiagnosis = async (): Promise<boolean> => {
    if (!diagnosis.value) return false
    try {
      await navigator.clipboard.writeText(buildDiagnosisText(diagnosis.value))
      return true
    } catch (cause) {
      logError(`复制服务诊断失败:${JSON.stringify(cause)}`)
      return false
    }
  }

  return {
    diagnosis,
    loading,
    applying,
    error,
    refresh,
    continueService,
    restartService,
    applyDiagnostics,
    repairConfig,
    exportDiagnosis,
    openLog,
    openLogDir,
    openDirectory,
    copyDiagnosis
  }
}
