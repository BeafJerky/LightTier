import { beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import type { MenuItemOptions } from '@tauri-apps/api/menu'

const mocks = vi.hoisted(() => {
  const tray = {
    setTooltip: vi.fn(async () => undefined),
    setMenu: vi.fn(async () => undefined),
    setIcon: vi.fn(async () => undefined)
  }
  const win = {
    show: vi.fn(async () => undefined),
    unminimize: vi.fn(async () => undefined),
    setSkipTaskbar: vi.fn(async () => undefined),
    setFocus: vi.fn(async () => undefined),
    hide: vi.fn(async () => undefined),
    minimize: vi.fn(async () => undefined),
    isVisible: vi.fn(async () => true),
    isMinimized: vi.fn(async () => false),
    onCloseRequested: vi.fn(async () => () => undefined),
    destroy: vi.fn(async () => undefined)
  }
  return {
    tray,
    win,
    getById: vi.fn(async () => null as typeof tray | null),
    trayNew: vi.fn(async (_options: unknown) => tray),
    menuNew: vi.fn(async (_options: { items?: unknown[] }) => ({ items: _options.items })),
    getAppVersion: vi.fn(async () => '9.9.9'),
    saveWindowState: vi.fn(async () => undefined),
    store: {
      runningList: [] as { configFileName: string }[],
      monitorSummaryMap: {} as Record<string, { nodeCount: number; avgLatency: string }>
    }
  }
})

vi.mock('@tauri-apps/api/tray', () => ({
  TrayIcon: { getById: mocks.getById, new: mocks.trayNew }
}))
vi.mock('@tauri-apps/api/menu', () => ({ Menu: { new: mocks.menuNew } }))
vi.mock('@tauri-apps/api/app', () => ({ defaultWindowIcon: vi.fn(async () => new Uint8Array()) }))
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => mocks.win }))
vi.mock('@tauri-apps/plugin-window-state', () => ({
  saveWindowState: mocks.saveWindowState,
  StateFlags: { ALL: 1 }
}))
vi.mock('@/shared/platform/sysUtil', () => ({ getAppVersion: mocks.getAppVersion }))
vi.mock('@/shared/store/easytier', () => ({ useEasyTierStore: () => mocks.store }))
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

import { initTray } from '@/shared/platform/trayUtil'
import { TRAY_NAVIGATE_EVENT, TRAY_OPEN_SETTINGS_EVENT } from '@/shared/lib/trayEvents'

const flush = async () => {
  await Promise.resolve()
  await Promise.resolve()
  await new Promise((resolve) => setTimeout(resolve, 0))
}

const latestMenuItems = (): Array<MenuItemOptions | { item: 'Separator' }> => {
  const last = mocks.menuNew.mock.calls.at(-1)
  return (last?.[0].items ?? []) as Array<MenuItemOptions | { item: 'Separator' }>
}

describe('initTray 托盘菜单与 tooltip', () => {
  let dispatchEvent: ReturnType<typeof vi.fn>

  beforeEach(() => {
    vi.clearAllMocks()
    mocks.getById.mockResolvedValue(null)
    mocks.store = reactive({ runningList: [], monitorSummaryMap: {} })
    dispatchEvent = vi.fn()
    vi.stubGlobal('window', { location: { hash: '#/new' }, dispatchEvent })
    vi.stubGlobal(
      'CustomEvent',
      class {
        type: string
        detail?: unknown
        constructor(type: string, init?: { detail?: unknown }) {
          this.type = type
          this.detail = init?.detail
        }
      }
    )
  })

  it('有运行配置时 tooltip 与状态行显示汇总，状态行禁用', async () => {
    mocks.store.runningList = [{ configFileName: 'home' }]
    mocks.store.monitorSummaryMap = { home: { nodeCount: 3, avgLatency: '20.0ms' } }
    await initTray()
    await flush()

    expect(mocks.tray.setTooltip).toHaveBeenLastCalledWith(
      'LightTier 9.9.9 · 运行 1 · 节点 3 · 平均 20.0ms'
    )
    const items = latestMenuItems()
    expect(items[0]).toMatchObject({
      id: 'tray-status',
      text: '运行 1 · 节点 3 · 平均 20.0ms',
      enabled: false
    })
    expect(items.map((item) => ('text' in item ? item.text : item.item))).toEqual([
      '运行 1 · 节点 3 · 平均 20.0ms',
      'Separator',
      '打开总览',
      '运行监控',
      '配置',
      '设置',
      'Separator',
      '显示 / 隐藏',
      '退出'
    ])
  })

  it('无运行配置时显示未运行', async () => {
    await initTray()
    await flush()
    expect(mocks.tray.setTooltip).toHaveBeenLastCalledWith('LightTier 9.9.9 · 未运行')
    expect(latestMenuItems()[0]).toMatchObject({ text: '未运行', enabled: false })
  })

  it('页面入口会恢复主窗口并派发路由事件', async () => {
    await initTray()
    await flush()
    const monitor = latestMenuItems().find(
      (item) => 'id' in item && item.id === 'tray-open-monitor'
    ) as MenuItemOptions
    await monitor.action?.('tray-open-monitor')
    await flush()

    expect(mocks.win.show).toHaveBeenCalled()
    expect(mocks.win.unminimize).toHaveBeenCalled()
    expect(mocks.win.setSkipTaskbar).toHaveBeenCalledWith(false)
    expect(mocks.win.setFocus).toHaveBeenCalled()
    expect(dispatchEvent).toHaveBeenCalledTimes(1)
    const event = dispatchEvent.mock.calls[0][0] as { type: string; detail?: { path?: string } }
    expect(event.type).toBe(TRAY_NAVIGATE_EVENT)
    expect(event.detail?.path).toBe('/new/monitor')
    expect((window as unknown as { location: { hash: string } }).location.hash).toBe('#/new')
  })

  it('已有托盘时复用实例并重设菜单', async () => {
    mocks.getById.mockResolvedValue(mocks.tray)
    await initTray()
    await flush()
    expect(mocks.trayNew).not.toHaveBeenCalled()
    expect(mocks.tray.setMenu).toHaveBeenCalled()
  })

  it('设置入口派发打开设置弹窗事件而不是路由跳转', async () => {
    await initTray()
    await flush()
    const settings = latestMenuItems().find(
      (item) => 'id' in item && item.id === 'tray-open-settings'
    ) as MenuItemOptions
    await settings.action?.('tray-open-settings')
    await flush()

    expect(mocks.win.show).toHaveBeenCalled()
    expect(dispatchEvent).toHaveBeenCalledTimes(1)
    expect((dispatchEvent.mock.calls[0][0] as { type: string }).type).toBe(TRAY_OPEN_SETTINGS_EVENT)
    expect((window as unknown as { location: { hash: string } }).location.hash).toBe('#/new')
  })

  it('运行摘要变化后防抖刷新 tooltip', async () => {
    await initTray()
    await flush()
    expect(mocks.tray.setTooltip).toHaveBeenLastCalledWith('LightTier 9.9.9 · 未运行')

    mocks.store.runningList.push({ configFileName: 'home' })
    mocks.store.monitorSummaryMap = { home: { nodeCount: 2, avgLatency: '12.0ms' } }
    await new Promise((resolve) => setTimeout(resolve, 1100))
    await flush()

    expect(mocks.tray.setTooltip).toHaveBeenLastCalledWith(
      'LightTier 9.9.9 · 运行 1 · 节点 2 · 平均 12.0ms'
    )
  })
})
