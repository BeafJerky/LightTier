import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ServiceDiagnosis } from '@/shared/platform/systemOps'

const mocks = vi.hoisted(() => ({
  isTauri: false,
  diagnoseService: vi.fn(),
  applyServiceDiagnostics: vi.fn(),
  continueServiceOnWindows: vi.fn(),
  stopServiceOnWindows: vi.fn(),
  startServiceOnWindows: vi.fn(),
  openPath: vi.fn(),
  info: vi.fn(),
  error: vi.fn()
}))

vi.mock('@tauri-apps/api/core', () => ({
  isTauri: () => mocks.isTauri
}))

vi.mock('@tauri-apps/plugin-log', () => ({
  attachConsole: vi.fn(),
  info: mocks.info,
  error: mocks.error,
  warn: vi.fn()
}))

vi.mock('@/shared/platform/systemOps', () => ({
  diagnoseService: mocks.diagnoseService,
  applyServiceDiagnostics: mocks.applyServiceDiagnostics,
  repairService: vi.fn(),
  exportServiceDiagnosis: vi.fn()
}))

vi.mock('@/shared/platform/shellUtil', () => ({
  continueServiceOnWindows: mocks.continueServiceOnWindows,
  stopServiceOnWindows: mocks.stopServiceOnWindows,
  startServiceOnWindows: mocks.startServiceOnWindows
}))

vi.mock('@/shared/platform/fileUtil', () => ({
  openPath: mocks.openPath
}))

import {
  clearServiceDiagnosticsCache,
  serviceEventCategory,
  serviceEventSummary,
  useServiceDiagnostics
} from '@/shared/composables/useServiceDiagnostics'

const diagnosis = (overrides: Partial<ServiceDiagnosis> = {}): ServiceDiagnosis => ({
  service: 'easytier-a',
  query: {
    state: 'running',
    stateCode: 4,
    reason: 'ok',
    managerKind: 'nssm',
    raw: { code: 0, stdout: 'SERVICE_RUNNING', stderr: '' }
  },
  kind: 'normal',
  lastExitCode: 0,
  lastExitAt: '2026-11-28T08:00:00.000Z',
  lastExitKind: 'normal',
  recentExitCount: 0,
  lastThrottleDelayMs: null,
  events: [],
  eventError: null,
  logPaths: {
    stdio: 'C:/res/logs/service/easytier-a/stdio.log',
    bootstrap: null,
    kernelDir: 'C:/res/logs/kernel/a'
  },
  config: { consistent: true, issues: [] },
  ...overrides
})

describe('useServiceDiagnostics（服务诊断）', () => {
  beforeEach(() => {
    clearServiceDiagnosticsCache()
    mocks.isTauri = false
    mocks.diagnoseService.mockReset()
    mocks.applyServiceDiagnostics.mockReset()
    mocks.continueServiceOnWindows.mockReset()
    mocks.stopServiceOnWindows.mockReset()
    mocks.startServiceOnWindows.mockReset()
    mocks.openPath.mockReset()
    mocks.openPath.mockResolvedValue(true)
    vi.unstubAllGlobals()
  })

  it('浏览器 Mock 返回节流诊断，并可继续服务', async () => {
    const diagnostics = useServiceDiagnostics('easytier-demo')
    await diagnostics.refresh()

    expect(diagnostics.diagnosis.value?.kind).toBe('throttled')
    expect(diagnostics.diagnosis.value?.query.state).toBe('paused')
    expect(diagnostics.diagnosis.value?.recentExitCount).toBe(3)

    const ok = await diagnostics.continueService()
    expect(ok).toBe(true)
    expect(diagnostics.diagnosis.value?.query.state).toBe('running')
    expect(mocks.continueServiceOnWindows).not.toHaveBeenCalled()
  })

  it('app-exited 时停止并重启服务', async () => {
    mocks.isTauri = true
    mocks.diagnoseService.mockResolvedValue(
      diagnosis({
        kind: 'app-exited',
        query: {
          state: 'running',
          stateCode: 4,
          reason: 'ok',
          managerKind: 'nssm',
          raw: { code: 0, stdout: 'SERVICE_RUNNING', stderr: '' }
        }
      })
    )
    mocks.stopServiceOnWindows.mockResolvedValue(true)
    mocks.startServiceOnWindows.mockResolvedValue(true)
    const diagnostics = useServiceDiagnostics('easytier-a')
    await diagnostics.refresh()

    const ok = await diagnostics.restartService()
    expect(ok).toBe(true)
    expect(mocks.stopServiceOnWindows).toHaveBeenCalledWith('easytier-a')
    expect(mocks.startServiceOnWindows).toHaveBeenCalledWith('easytier-a')
    expect(mocks.diagnoseService).toHaveBeenCalledTimes(2)
  })

  it('Tauri 下 30 秒内复用缓存，force 时重新读取', async () => {
    mocks.isTauri = true
    mocks.diagnoseService.mockResolvedValue(diagnosis())
    const diagnostics = useServiceDiagnostics('easytier-a')

    await diagnostics.refresh()
    await diagnostics.refresh()
    expect(mocks.diagnoseService).toHaveBeenCalledTimes(1)

    await diagnostics.refresh(true)
    expect(mocks.diagnoseService).toHaveBeenCalledTimes(2)
  })

  it('事件摘要只展示结构化数据，不拼接本地化文本', () => {
    expect(serviceEventCategory(1013)).toBe('app-exit')
    expect(
      serviceEventSummary({
        time: '',
        id: 1013,
        level: 4,
        data: ['lighttier.exe', 'easytier-a', '12']
      })
    ).toBe('exit=12')
    expect(
      serviceEventSummary({
        time: '',
        id: 1034,
        level: 3,
        data: ['easytier-a', '1500', '8000']
      })
    ).toBe('1500 ms → 8000 ms')
    expect(
      serviceEventSummary({
        time: '',
        id: 1040,
        level: 4,
        data: ['easytier-a', 'STOP']
      })
    ).toBe('STOP')
  })

  it('复制诊断写入结构化摘要', async () => {
    const writeText = vi.fn(async (_text: string) => {})
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    mocks.isTauri = true
    mocks.diagnoseService.mockResolvedValue(
      diagnosis({
        kind: 'crash-loop',
        lastExitCode: 12,
        lastExitKind: 'launcher-verify-core',
        recentExitCount: 3
      })
    )
    const diagnostics = useServiceDiagnostics('easytier-a')
    await diagnostics.refresh()
    const ok = await diagnostics.copyDiagnosis()

    expect(ok).toBe(true)
    expect(writeText).toHaveBeenCalledTimes(1)
    const text = String(writeText.mock.calls[0][0])
    expect(text).toContain('service: easytier-a')
    expect(text).toContain('kind: crash-loop')
    expect(text).toContain('lastExitCode: 12')
  })
})
