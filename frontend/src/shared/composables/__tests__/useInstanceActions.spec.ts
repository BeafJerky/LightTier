/**
 * useInstanceActions 单测：启动预检（兼容/端口/Android 停旧起新）、失败回滚、停止清理
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useInstanceActions } from '@/shared/composables/useInstanceActions'

const storeMock = vi.hoisted(() => ({
  configList: [] as RunningItem[],
  runningList: [] as RunningItem[],
  detectedCoreVersion: null as string | null,
  stopLoop: false,
  p2pNotify: true,
  setRunningList: vi.fn(),
  removeRunningList: vi.fn(),
  setLastRunConfigName: vi.fn()
}))

const api = vi.hoisted(() => ({
  startConfig: vi.fn(async () => {}),
  stopConfig: vi.fn(async () => true),
  getRunningList: vi.fn(async () => []),
  checkPortConflicts: vi.fn(async () => [] as PortConflict[])
}))

const metric = vi.hoisted(() => ({
  beforeStart: vi.fn(async () => {}),
  afterStop: vi.fn(async () => {})
}))

const route = vi.hoisted(() => ({
  clearExitRoute: vi.fn(async () => ({ ok: true, cleared: 0, failed: 0, failedEntries: [] }))
}))

const compat = vi.hoisted(() => ({
  issues: [] as { code: string; level: 'error' | 'warning'; params?: Record<string, unknown> }[]
}))

const platform = vi.hoisted(() => ({ android: false }))

const islandMock = vi.hoisted(() => ({
  notify: vi.fn(),
  expectStop: vi.fn(),
  cancelExpectedStop: vi.fn()
}))

const cream = vi.hoisted(() => ({
  show: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  warning: vi.fn(),
  info: vi.fn()
}))

vi.mock('@/shared/ui/useCreamToast', () => ({ useCreamToast: () => cream }))
vi.mock('@/shared/store/easytier', () => ({ useEasyTierStore: () => storeMock }))
vi.mock('@/shared/store/island', () => ({ useIslandStore: () => islandMock }))
vi.mock('@/shared/platform/coreApi', () => api)
vi.mock('@/shared/composables/useAutoMetric', () => ({ useAutoMetric: () => metric }))
vi.mock('@/shared/platform/routeUtil', () => route)
vi.mock('@/shared/composables/useConfigCompatCheck', () => ({
  useConfigCompatCheck: () => ({
    getCompatIssues: vi.fn(async () => compat.issues)
  })
}))
vi.mock('@/shared/platform/platformUtil', () => ({ isAndroid: () => platform.android }))
vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params ? `${key}:${JSON.stringify(params)}` : key
  })
}))
vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => false }))

const item: RunningItem = { configFileName: 'home.toml', fileName: 'home.toml' }

describe('useInstanceActions.startInstance', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    storeMock.configList = [item]
    storeMock.runningList = []
    storeMock.detectedCoreVersion = null
    storeMock.stopLoop = false
    storeMock.p2pNotify = true
    compat.issues = []
    platform.android = false
  })

  it('正常启动：记录自动跃点、刷新运行列表并触发启动后处理', async () => {
    const confirm = vi.fn(async () => true)
    const afterStart = vi.fn(async () => {})
    islandMock.notify.mockReturnValueOnce(true)
    const { startInstance } = useInstanceActions({ confirm, afterStart })

    await startInstance(item)

    expect(metric.beforeStart).toHaveBeenCalledWith('home.toml')
    expect(api.startConfig).toHaveBeenCalledWith('home.toml')
    expect(storeMock.stopLoop).toBe(false)
    expect(storeMock.p2pNotify).toBe(true)
    expect(storeMock.setLastRunConfigName).toHaveBeenCalledWith(item)
    expect(api.getRunningList).toHaveBeenCalledWith(['home.toml'])
    expect(afterStart).toHaveBeenCalledWith(item, false)
    expect(confirm).not.toHaveBeenCalled()
    // 灵动岛收到启动成功的操作反馈
    expect(islandMock.notify).toHaveBeenCalledWith({
      type: 'feedback',
      title: 'newIsland.startOk:{"name":"home.toml"}'
    })
    // 岛已接管确认，不再重复弹 toast
    expect(cream.show).not.toHaveBeenCalled()
  })

  it('岛不可用时启动成功回退 toast', async () => {
    islandMock.notify.mockReturnValueOnce(false)
    const { startInstance } = useInstanceActions({ confirm: async () => true })

    await startInstance(item)

    expect(cream.show).toHaveBeenCalledWith('newCommon.startSuccess', 'success')
  })

  it('兼容错误确认取消时不启动', async () => {
    compat.issues = [{ code: 'unknownFlag', level: 'error' }]
    const confirm = vi.fn(async () => false)
    const { startInstance } = useInstanceActions({ confirm })

    await expect(startInstance(item)).rejects.toThrow('compat-cancelled')

    expect(confirm).toHaveBeenCalledTimes(1)
    expect(api.startConfig).not.toHaveBeenCalled()
    expect(metric.beforeStart).not.toHaveBeenCalled()
  })

  it('自动运行遇兼容错误：提示后跳过，不弹确认框', async () => {
    compat.issues = [{ code: 'unknownFlag', level: 'error' }]
    const confirm = vi.fn(async () => true)
    const onAutoCompatSkip = vi.fn()
    const { startInstance } = useInstanceActions({ confirm, onAutoCompatSkip })

    await expect(startInstance(item, { auto: true })).rejects.toThrow('compat-blocked')

    expect(confirm).not.toHaveBeenCalled()
    expect(onAutoCompatSkip).toHaveBeenCalledWith('home.toml', 'coreCompat.unknownFlag:{}')
    expect(api.startConfig).not.toHaveBeenCalled()
  })

  it('端口冲突：标记冲突来源并跳过启动', async () => {
    api.checkPortConflicts.mockResolvedValueOnce([
      { port: 11000, conflictConfig: 'office.toml' },
      { port: 11000, conflictConfig: 'office.toml' },
      { port: 15888, conflictConfig: 'home2.toml' }
    ])
    const confirm = vi.fn(async () => true)
    const onPortConflict = vi.fn()
    const { startInstance } = useInstanceActions({
      confirm,
      portConflictCheck: true,
      onPortConflict
    })

    await expect(startInstance(item)).rejects.toThrow('port-conflict')

    expect(onPortConflict).toHaveBeenCalledWith({ office: [11000], home2: [15888] })
    expect(api.startConfig).not.toHaveBeenCalled()
    // 详情留在 toast，岛上只补不展开的角标
    expect(cream.show).toHaveBeenCalled()
    expect(islandMock.notify).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'error', quiet: true })
    )
  })

  it('启动失败：回滚自动跃点并抛出 start-failed', async () => {
    api.startConfig.mockRejectedValueOnce(new Error('core boom'))
    const afterStart = vi.fn(async () => {})
    const { startInstance } = useInstanceActions({
      confirm: async () => true,
      afterStart
    })

    await expect(startInstance(item)).rejects.toThrow('start-failed')

    expect(metric.afterStop).toHaveBeenCalledWith('home.toml')
    expect(afterStart).not.toHaveBeenCalled()
    expect(cream.show).toHaveBeenCalled()
    expect(islandMock.notify).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'error', quiet: true })
    )
  })

  it('Android 单实例：确认后停旧起新', async () => {
    platform.android = true
    storeMock.runningList = [{ configFileName: 'old.toml', fileName: 'old.toml' }]
    const confirm = vi.fn(async () => true)
    const { startInstance } = useInstanceActions({ confirm })

    await startInstance(item)

    expect(api.stopConfig).toHaveBeenCalledWith(storeMock.runningList[0])
    expect(storeMock.removeRunningList).toHaveBeenCalledWith('old.toml')
    expect(api.startConfig).toHaveBeenCalledWith('home.toml')
  })

  it('Android 停旧起新失败时取消旧实例的预期停止', async () => {
    platform.android = true
    storeMock.runningList = [{ configFileName: 'old.toml', fileName: 'old.toml' }]
    api.stopConfig.mockResolvedValueOnce(false)
    const { startInstance } = useInstanceActions({ confirm: async () => true })

    await expect(startInstance(item)).rejects.toThrow('stop-old-failed')

    expect(islandMock.cancelExpectedStop).toHaveBeenCalledWith('old.toml')
    expect(api.startConfig).not.toHaveBeenCalled()
  })

  it('Android 停旧起新取消时不启动', async () => {
    platform.android = true
    storeMock.runningList = [{ configFileName: 'old.toml', fileName: 'old.toml' }]
    const confirm = vi.fn(async () => false)
    const { startInstance } = useInstanceActions({ confirm })

    await expect(startInstance(item)).rejects.toThrow('switch-cancelled')

    expect(api.stopConfig).not.toHaveBeenCalled()
    expect(api.startConfig).not.toHaveBeenCalled()
  })
})

describe('useInstanceActions.stopInstance', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    storeMock.runningList = [{ configFileName: 'home.toml', fileName: 'home.toml', pid: 123 }]
    platform.android = false
  })

  it('停止成功：结束进程、恢复跃点并清理出口路由', async () => {
    islandMock.notify.mockReturnValueOnce(true)
    const { stopInstance } = useInstanceActions({
      confirm: async () => true,
      exitRouteGuard: () => true
    })

    await expect(stopInstance(item)).resolves.toBe(true)

    expect(api.stopConfig).toHaveBeenCalledWith(storeMock.runningList[0])
    expect(storeMock.stopLoop).toBe(true)
    expect(storeMock.removeRunningList).toHaveBeenCalledWith('home.toml')
    expect(metric.afterStop).toHaveBeenCalledWith('home.toml')
    expect(route.clearExitRoute).toHaveBeenCalledWith('home.toml')
    // 主动停止先登记预期停止，避免灵动岛误报掉线
    expect(islandMock.expectStop).toHaveBeenCalledWith('home.toml')
    expect(islandMock.cancelExpectedStop).not.toHaveBeenCalled()
    expect(islandMock.notify).toHaveBeenCalledWith({
      type: 'feedback',
      title: 'newIsland.stopOk:{"name":"home.toml"}'
    })
    expect(cream.show).not.toHaveBeenCalled()
  })

  it('停止失败：保留运行记录且不清理路由', async () => {
    api.stopConfig.mockResolvedValueOnce(false)
    const { stopInstance } = useInstanceActions({
      confirm: async () => true,
      exitRouteGuard: () => true
    })

    await expect(stopInstance(item)).resolves.toBe(false)

    expect(storeMock.removeRunningList).not.toHaveBeenCalled()
    expect(metric.afterStop).not.toHaveBeenCalled()
    expect(route.clearExitRoute).not.toHaveBeenCalled()
    expect(islandMock.cancelExpectedStop).toHaveBeenCalledWith('home.toml')
    expect(cream.show).toHaveBeenCalled()
    expect(islandMock.notify).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'error', quiet: true })
    )
  })

  it('Android 停止失败时取消预期停止', async () => {
    platform.android = true
    storeMock.runningList = [{ configFileName: 'home.toml', fileName: 'home.toml' }]
    api.stopConfig.mockResolvedValueOnce(false)
    const { stopInstance } = useInstanceActions({ confirm: async () => true })

    await expect(stopInstance(item)).resolves.toBe(false)

    expect(islandMock.cancelExpectedStop).toHaveBeenCalledWith('home.toml')
  })

  it('停止请求抛错时取消预期停止并保留原错误', async () => {
    api.stopConfig.mockRejectedValueOnce(new Error('stop rejected'))
    const { stopInstance } = useInstanceActions({ confirm: async () => true })

    await expect(stopInstance(item)).rejects.toThrow('stop rejected')

    expect(islandMock.cancelExpectedStop).toHaveBeenCalledWith('home.toml')
  })

  it('服务托管实例禁止从实例入口停止并提示', async () => {
    platform.android = false
    storeMock.runningList = [
      { configFileName: 'home.toml', fileName: 'home.toml', serviceName: 'easytier-home' }
    ]
    const { stopInstance } = useInstanceActions({ confirm: async () => true })

    await expect(stopInstance(item)).resolves.toBe(false)

    expect(api.stopConfig).not.toHaveBeenCalled()
    expect(cream.show).toHaveBeenCalledWith('newConfig.serviceManagedStopBlocked', 'error', 5000)
  })
})
