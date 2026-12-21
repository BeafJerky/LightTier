import { beforeEach, describe, expect, it, vi } from 'vitest'
import pkg from '@/../../package.json'

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(async (_cmd: string, _args?: unknown) => undefined),
  getAppVersion: vi.fn(async () => '9.9.9')
}))

vi.mock('@tauri-apps/api/core', () => ({ invoke: mocks.invoke }))
vi.mock('@/shared/platform/sysUtil', () => ({ getAppVersion: mocks.getAppVersion }))
vi.mock('@/shared/i18n/t', () => ({
  t: (key: string, params?: Record<string, unknown>) => {
    const texts: Record<string, string> = {
      'newCommon.trayStatus': '运行 {running} · 节点 {nodes} · 平均 {latency}',
      'newCommon.trayNotRunning': '未运行',
      'newCommon.trayOpenOverview': '打开总览',
      'newCommon.trayOpenMonitor': '运行监控',
      'newCommon.trayOpenConfig': '配置',
      'newCommon.trayOpenSettings': '设置',
      'newCommon.trayShowHide': '显示 / 隐藏',
      'newCommon.trayQuit': '退出'
    }
    let text = texts[key] ?? key
    for (const [name, value] of Object.entries(params ?? {})) {
      text = text.replace(`{${name}}`, String(value))
    }
    return text
  }
}))

import { hideMainWindowToTray, initTray, type TrayLabels } from '@/shared/platform/trayUtil'

describe('initTray 托盘文案同步', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('把 i18n 文案与占位符模板交给 Rust', async () => {
    await initTray()
    expect(mocks.invoke).toHaveBeenCalledTimes(1)
    expect(mocks.invoke).toHaveBeenCalledWith('tray_sync', {
      labels: {
        appName: pkg.displayName,
        tooltipPrefix: `${pkg.displayName} 9.9.9`,
        statusTemplate: '运行 {running} · 节点 {nodes} · 平均 {latency}',
        notRunning: '未运行',
        openOverview: '打开总览',
        openMonitor: '运行监控',
        openConfig: '配置',
        openSettings: '设置',
        showHide: '显示 / 隐藏',
        quit: '退出'
      } satisfies TrayLabels
    })
  })

  it('读取版本失败时回退 package.json 版本', async () => {
    mocks.getAppVersion.mockRejectedValueOnce(new Error('boom'))
    await initTray()
    const args = mocks.invoke.mock.calls[0]?.[1] as { labels: TrayLabels }
    expect(args.labels.tooltipPrefix).toBe(`${pkg.displayName} ${pkg.version}`)
  })

  it('同步失败只记录错误不抛出', async () => {
    mocks.invoke.mockRejectedValueOnce(new Error('no tray'))
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(initTray()).resolves.toBeUndefined()
    expect(errorSpy).toHaveBeenCalled()
    errorSpy.mockRestore()
  })
})

describe('hideMainWindowToTray', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('调用 Rust 托盘隐藏命令', async () => {
    await hideMainWindowToTray()
    expect(mocks.invoke).toHaveBeenCalledWith('tray_hide_main_window')
  })
})
