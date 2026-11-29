import { beforeEach, describe, expect, it, vi } from 'vitest'

const runtime = vi.hoisted(() => ({ isTauri: vi.fn(() => true) }))
const shell = vi.hoisted(() => ({
  detectServiceInstallMethod: vi.fn(),
  checkServiceOnWindows: vi.fn(),
  checkServiceWithOfficialCli: vi.fn(),
  installServiceOnWindows: vi.fn(),
  installServiceWithOfficialCli: vi.fn(),
  uninstallServiceOnWindows: vi.fn(),
  uninstallServiceWithOfficialCli: vi.fn(),
  startServiceOnWindows: vi.fn(),
  startServiceWithOfficialCli: vi.fn(),
  stopServiceOnWindows: vi.fn(),
  stopServiceWithOfficialCli: vi.fn()
}))

const files = vi.hoisted(() => ({
  exists: vi.fn(),
  read: vi.fn()
}))

vi.mock('@tauri-apps/api/core', () => ({ isTauri: runtime.isTauri }))
vi.mock('@/shared/platform/shellUtil', () => shell)
vi.mock('@/shared/platform/fileUtil', () => ({
  fileExists: files.exists,
  readFileContent: files.read
}))

import { useMockData } from '@/shared/platform/mockData'

beforeEach(() => {
  vi.clearAllMocks()
  runtime.isTauri.mockReturnValue(true)
  shell.detectServiceInstallMethod.mockResolvedValue('none')
  shell.installServiceOnWindows.mockResolvedValue(true)
  shell.installServiceWithOfficialCli.mockResolvedValue(true)
  shell.uninstallServiceOnWindows.mockResolvedValue(true)
  shell.uninstallServiceWithOfficialCli.mockResolvedValue(true)
  shell.startServiceOnWindows.mockResolvedValue(true)
  shell.startServiceWithOfficialCli.mockResolvedValue(true)
  shell.stopServiceOnWindows.mockResolvedValue(true)
  shell.stopServiceWithOfficialCli.mockResolvedValue(true)
  files.exists.mockResolvedValue(true)
  files.read.mockResolvedValue('[]')
})

describe('useMockData Web 配置读取', () => {
  it('data.json 不存在时返回空列表且不读取内容', async () => {
    files.exists.mockResolvedValue(false)
    await expect(useMockData().readWebConfigList()).resolves.toEqual([])
    expect(files.read).not.toHaveBeenCalled()
  })

  it('data.json 存在但为空白时抛错，不伪装成空列表', async () => {
    files.read.mockResolvedValue(' \n\t ')
    await expect(useMockData().readWebConfigList()).rejects.toThrow('invalid_web_config_list')
  })

  it('有效 data.json 剔除持久化的运行态', async () => {
    files.read.mockResolvedValue(
      JSON.stringify([{ configFileName: 'home', status: 'running', pid: 10 }])
    )
    await expect(useMockData().readWebConfigList()).resolves.toEqual([{ configFileName: 'home' }])
  })
})

describe('useMockData 服务状态与卸载分发', () => {
  it('普通与 Web 的 NSSM 未知状态都映射为 unknown，而不是未安装', async () => {
    shell.detectServiceInstallMethod.mockResolvedValue('nssm')
    shell.checkServiceOnWindows.mockResolvedValue(null)
    const api = useMockData()

    await expect(api.checkService('home')).resolves.toBe('unknown')
    await expect(api.checkWebService('home')).resolves.toBe('unknown')
  })

  it('正常 NSSM 状态文本与确认不存在保持既有映射', async () => {
    shell.detectServiceInstallMethod.mockResolvedValue('nssm')
    shell.checkServiceOnWindows
      .mockResolvedValueOnce('SERVICE_STOPPED')
      .mockResolvedValueOnce(false)
    const api = useMockData()

    await expect(api.checkService('home')).resolves.toBe('stopped')
    await expect(api.checkWebService('home')).resolves.toBe('notInstalled')
  })

  it('启动中/停止中/暂停映射为明确状态，而不是 unknown', async () => {
    shell.detectServiceInstallMethod.mockResolvedValue('nssm')
    shell.checkServiceOnWindows
      .mockResolvedValueOnce('SERVICE_START_PENDING')
      .mockResolvedValueOnce('SERVICE_STOP_PENDING')
      .mockResolvedValueOnce('SERVICE_PAUSED')
    const api = useMockData()

    await expect(api.checkService('home')).resolves.toBe('starting')
    await expect(api.checkService('home')).resolves.toBe('stopping')
    await expect(api.checkService('home')).resolves.toBe('paused')
  })

  it('普通服务检测未知或不存在时不再回退 NSSM 卸载', async () => {
    const api = useMockData()

    shell.detectServiceInstallMethod.mockResolvedValueOnce('unknown').mockResolvedValueOnce('none')
    await expect(api.uninstallService('home')).resolves.toBe(false)
    await expect(api.uninstallService('home')).resolves.toBe(false)
    expect(shell.uninstallServiceOnWindows).not.toHaveBeenCalled()
    expect(shell.uninstallServiceWithOfficialCli).not.toHaveBeenCalled()
  })

  it('显式 force 时未知状态依次尝试 NSSM 与官方 CLI 清理', async () => {
    const api = useMockData()
    shell.detectServiceInstallMethod.mockResolvedValue('unknown')
    shell.uninstallServiceOnWindows.mockResolvedValueOnce(false)
    shell.uninstallServiceWithOfficialCli.mockResolvedValueOnce(true)

    await expect(api.uninstallService('home', { force: true })).resolves.toBe(true)

    expect(shell.uninstallServiceOnWindows).toHaveBeenCalledWith('easytier-home', {
      force: true
    })
    expect(shell.uninstallServiceWithOfficialCli).toHaveBeenCalledWith('easytier-home', {
      force: true
    })
  })

  it('Web 服务强制清理把 force 透传给 NSSM 卸载', async () => {
    const api = useMockData()
    shell.uninstallServiceOnWindows.mockResolvedValueOnce(true)

    await expect(api.uninstallWebService('home', { force: true })).resolves.toBe(true)

    expect(shell.uninstallServiceOnWindows).toHaveBeenCalledWith('easytierweb-home', {
      force: true
    })
  })
})

describe('Web 服务安装与启停按管理器分发', () => {
  it('默认用官方 CLI 安装，核心参数透传 --config-server', async () => {
    const api = useMockData()

    await expect(
      api.installWebService('home', '--config-server http://h:8080/u', {
        coreArgs: ['--config-server', 'http://h:8080/u'],
        displayName: 'Web home',
        enableAutostart: false,
        coreVersion: 'v2.7.1'
      })
    ).resolves.toBe(true)

    expect(shell.installServiceWithOfficialCli).toHaveBeenCalledWith(
      'easytierweb-home',
      '',
      'home',
      {
        description: undefined,
        displayName: 'Web home',
        disableAutostart: true,
        coreVersion: 'v2.7.1',
        coreArgs: ['--config-server', 'http://h:8080/u']
      }
    )
    expect(shell.installServiceOnWindows).not.toHaveBeenCalled()
  })

  it('显式选择 NSSM 时使用启动参数串与自定义账户', async () => {
    const api = useMockData()

    await expect(
      api.installWebService('home', '--config-server http://h:8080/u', {
        installMethod: 'nssm',
        username: 'svc',
        password: 'pwd',
        displayName: 'Web home'
      })
    ).resolves.toBe(true)

    expect(shell.installServiceOnWindows).toHaveBeenCalledWith(
      'easytierweb-home',
      '--config-server http://h:8080/u',
      { username: 'svc', password: 'pwd', displayName: 'Web home', description: undefined }
    )
    expect(shell.installServiceWithOfficialCli).not.toHaveBeenCalled()
  })

  it('启动/停止/卸载按检测到的管理器分发', async () => {
    const api = useMockData()

    shell.detectServiceInstallMethod.mockResolvedValue('official')
    await expect(api.startWebService('home')).resolves.toBe(true)
    await expect(api.stopWebService('home')).resolves.toBe(true)
    await expect(api.uninstallWebService('home')).resolves.toBe(true)
    expect(shell.startServiceWithOfficialCli).toHaveBeenCalledWith('easytierweb-home')
    expect(shell.stopServiceWithOfficialCli).toHaveBeenCalledWith('easytierweb-home')
    expect(shell.uninstallServiceWithOfficialCli).toHaveBeenCalledWith('easytierweb-home', {})

    vi.clearAllMocks()
    shell.detectServiceInstallMethod.mockResolvedValue('nssm')
    await expect(api.startWebService('home')).resolves.toBe(true)
    await expect(api.stopWebService('home')).resolves.toBe(true)
    await expect(api.uninstallWebService('home')).resolves.toBe(true)
    expect(shell.startServiceOnWindows).toHaveBeenCalledWith('easytierweb-home')
    expect(shell.stopServiceOnWindows).toHaveBeenCalledWith('easytierweb-home')
    expect(shell.uninstallServiceOnWindows).toHaveBeenCalledWith('easytierweb-home', {})
  })
})
