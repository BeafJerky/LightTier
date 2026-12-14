/**
 * 浏览器 Mock / 真实实现 环境分发层
 *
 * 背景：`pnpm dev` 为浏览器预览模式，无 Tauri API。所有涉及内核 / 文件 / 服务的调用
 * 必须经此层降级：isMock 时用内存 mock，否则动态 import 真实实现
 * （动态导入可避免浏览器环境加载 @tauri-apps 模块时报错）。
 *
 * 约定：对外暴露的 API 与真实实现同构，页面无需感知运行环境。
 */
import { ref } from 'vue'
import { isTauri as isTauriRuntime } from '@tauri-apps/api/core'
import type { FormWebData, ServiceInstallConfig } from '@/entities/config/formTypes'
import type { WebIdentity } from '@/shared/lib/webConfigIdentity'
import { clearServiceInstallMethod, saveServiceInstallMethod } from './serviceInstallRecord'

/** 服务安装参数：表单字段 + 当前内核版本（官方 CLI 分支据此适配参数格式） */
type ServiceInstallOptions = ServiceInstallConfig & { coreVersion?: string | null }

/**
 * Web 配置服务安装参数。
 * 官方 CLI 分支没有 TOML，内核参数由 coreArgs 直接给出（--config-server <url>）；
 * NSSM 分支沿用 args 启动参数串，并支持自定义运行账户。
 */
type WebServiceInstallOptions = {
  installMethod?: 'nssm' | 'official'
  coreArgs?: string[]
  displayName?: string
  description?: string
  enableAutostart?: boolean
  username?: string
  password?: string
  coreVersion?: string | null
}

// ===== Mock 持久化（浏览器预览刷新后保留配置与恢复结果） =====
const MOCK_TOML_FILES_KEY = 'lighttier.mock.tomlFiles'
const MOCK_TOML_CONTENT_KEY = 'lighttier.mock.tomlContent'
const MOCK_WEB_CONFIGS_KEY = 'lighttier.mock.webConfigs'

/**
 * 演示数据只进开发 / 测试包。正式构建（`--mode pro`）由 Vite 静态替换后
 * 整段样例被摇掉，发布产物里不再出现“东京中继节点”等测试配置。
 */
const DEMO_DATA = import.meta.env.MODE !== 'pro'

const loadMockJson = <T>(key: string, fallback: T): T => {
  try {
    const raw = localStorage.getItem(key)
    if (raw === null) return fallback
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

const saveMockJson = (key: string, value: unknown): void => {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* localStorage 不可用或超额时仅保留内存态 */
  }
}

const loadMockTomlFiles = (): string[] => {
  const loaded = loadMockJson<unknown>(MOCK_TOML_FILES_KEY, null)
  return Array.isArray(loaded)
    ? loaded.filter((name): name is string => typeof name === 'string')
    : [...DEFAULT_MOCK_TOML_FILES]
}

const loadMockTomlContent = (): Record<string, string> => {
  const loaded = loadMockJson<unknown>(MOCK_TOML_CONTENT_KEY, null)
  if (!loaded || typeof loaded !== 'object' || Array.isArray(loaded)) {
    return { ...DEFAULT_MOCK_TOML_CONTENT }
  }
  return Object.fromEntries(
    Object.entries(loaded).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string'
    )
  )
}

// ===== Mock 运行态数据（内核实例 / Web 配置服务，内存 Map 模拟进程表） =====
const mockRunningMap = ref<Map<string, number>>(new Map())
let mockPidCounter = 1000

// --- Web 配置 Mock 数据 ---
// 记录 pid 与启动参数：进程扫描需按 --config-server 的真实 URL 精确匹配
const mockWebRunningMap = ref<Map<string, { pid: number; url: string }>>(new Map())
let mockWebPidCounter = 2000
const DEFAULT_MOCK_WEB_CONFIGS: FormWebData[] = DEMO_DATA
  ? [
      {
        configFileName: '自建中继',
        host: '192.168.1.100',
        port: 22020,
        protocol: 'udp',
        userName: 'relay-admin',
        webStartMethod: 2,
        webUrl: 'http://192.168.1.100:8080',
        status: 'notRunning'
      },
      {
        configFileName: '测试服务器',
        host: '10.0.0.50',
        port: 22020,
        protocol: 'udp',
        userName: 'test-user',
        webStartMethod: 2,
        webUrl: '',
        status: 'notRunning'
      }
    ]
  : []

const loadMockWebConfigs = (): FormWebData[] => {
  const loaded = loadMockJson<unknown>(MOCK_WEB_CONFIGS_KEY, null)
  return Array.isArray(loaded) ? (loaded as FormWebData[]) : [...DEFAULT_MOCK_WEB_CONFIGS]
}
const mockWebConfigList = ref<FormWebData[]>(loadMockWebConfigs())

/**
 * 剔除持久化的运行时字段：status/pid 只能由本次进程/服务扫描在内存中重新判定。
 * 持久化值可能来自上次会话，直接渲染会出现“先显示运行中再跳回真实状态”。
 */
const stripWebRuntimeState = (list: FormWebData[]): FormWebData[] =>
  list.map(({ status: _status, pid: _pid, ...rest }) => rest)

// Tauri 环境检测：浏览器 dev 模式无 Tauri 运行时，全部走 mock
// 注：withGlobalTauri 已关闭，统一用 @tauri-apps/api 的 isTauri()（读 __TAURI_INTERNALS__）
const isTauriEnv = (): boolean => {
  try {
    return isTauriRuntime()
  } catch {
    return false
  }
}

// ===== Mock 配置样例（浏览器预览用演示数据） =====
const DEFAULT_MOCK_TOML_FILES: string[] = DEMO_DATA
  ? ['东京中继节点.toml', '新加坡出口.toml', '家庭局域网.toml', '办公室组网.toml', '移动设备.toml']
  : []

const DEFAULT_MOCK_TOML_CONTENT: Record<string, string> = DEMO_DATA
  ? {
      东京中继节点: `[network]
instance_name = "tokyo-relay"
hostname = "tokyo-node-01"

[network_identity]
network_name = "global-mesh"
dhcp = true

rpc_portal = "0.0.0.0:15888"
listeners = ["tcp://0.0.0.0:11000"]
routes = ["10.144.0.0/24"]

[[peer]]
uri = "tcp://sgp-relay.example.com:11000"
`,
      新加坡出口: `[network]
instance_name = "sgp-exit"
hostname = "sgp-gateway"

[network_identity]
network_name = "asia-backbone"
dhcp = false

rpc_portal = "0.0.0.0:15888"
listeners = ["tcp://0.0.0.0:11001"]
routes = ["10.145.0.0/24"]
exit_nodes = ["10.145.0.1"]

[[peer]]
uri = "tcp://tokyo-relay.example.com:11000"

[[peer]]
uri = "tcp://home-node.example.com:11000"
`,
      家庭局域网: `[network]
instance_name = "home-intranet"
hostname = "home-server"

[network_identity]
network_name = "home-mesh"
dhcp = true

rpc_portal = "0.0.0.0:15888"
listeners = ["tcp://0.0.0.0:11002"]
routes = ["192.168.1.0/24"]

[[peer]]
uri = "tcp://sgp-relay.example.com:11001"

[flags]
no_proxy = true
no_drop_private = true
`,
      办公室组网: `[network]
instance_name = "office-net"
hostname = "office-gateway"

[network_identity]
network_name = "office-mesh"
dhcp = true

rpc_portal = "0.0.0.0:15888"
listeners = ["tcp://0.0.0.0:11003", "tcp://0.0.0.0:11004"]
routes = ["10.10.0.0/16"]

[[peer]]
uri = "tcp://home-node.example.com:11002"

[[peer]]
uri = "tcp://mobile-dev.example.com:11005"

[flags]
latency_first = true
`,
      移动设备: `[network]
instance_name = "mobile-dev"
hostname = "iphone-14"

[network_identity]
network_name = "mobile-mesh"
dhcp = true

listeners = ["tcp://0.0.0.0:11005"]
routes = ["10.0.0.0/8"]

[[peer]]
uri = "tcp://office-gateway.example.com:11003"
`
    }
  : {}

// 优先使用上次会话持久化的数据（含恢复写入的新配置），无记录时回退演示数据
const mockTomlFiles: string[] = loadMockTomlFiles()
const mockTomlContent: Record<string, string> = loadMockTomlContent()

const persistMockToml = (): void => {
  saveMockJson(MOCK_TOML_FILES_KEY, mockTomlFiles)
  saveMockJson(MOCK_TOML_CONTENT_KEY, mockTomlContent)
}

/**
 * 创建环境感知 API 集合
 * isMock=true 返回内存 mock，否则返回真实 Tauri 实现（同签名）
 */
export const useMockData = () => {
  const isMock = !isTauriEnv()

  const mockListTomlFiles = async (_options?: { throwOnError?: boolean }): Promise<string[]> => {
    return [...mockTomlFiles]
  }

  const mockReadFileContent = async (
    name: string,
    _options?: { throwOnError?: boolean }
  ): Promise<string> => {
    // 支持完整路径（config/xxx.toml）与纯名称（xxx.toml / xxx）
    const key = name.replace(/^.*[\\/]/, '').replace(/\.toml$/, '')
    return mockTomlContent[key] || `[network]\ninstance_name = "unknown"\nhostname = "unknown"\n`
  }

  const mockGetRunningProcesses = async (_programName?: string): Promise<any[]> => {
    return Array.from(mockRunningMap.value.entries()).map(([name, pid]) => ({
      name: 'easytier-core',
      commandLine: `easytier-core --config-file ${name}.toml`,
      path: 'C:\\Program Files\\easytier\\easytier-core.exe',
      pid,
      fileName: name
    }))
  }

  // 浏览器 mock：无真实端口占用，启动预检直接放行
  const mockCheckPortConflicts = async (_configFileName: string): Promise<PortConflict[]> => {
    return []
  }

  // 浏览器 mock：由 mockRunningMap 生成运行时列表（与真实 fetchRunningList 结构一致）
  const mockFetchRunningList = async (_configNames?: string[]): Promise<RunningItem[]> => {
    return Array.from(mockRunningMap.value.entries()).map(([name, pid]) => ({
      configFileName: name,
      fileName: name + '.toml',
      pid
    }))
  }

  const mockRunEasyTierCore = async (_configFileName: string): Promise<number> => {
    return new Promise((resolve) => {
      // 模拟启动耗时，便于观察 UI 加载态
      setTimeout(() => {
        const name = _configFileName.replace('.toml', '')
        if (!mockRunningMap.value.has(name)) {
          mockRunningMap.value.set(name, ++mockPidCounter)
        }
        // 与桌面 runEasyTierCore 契约一致：返回数值 PID
        resolve(mockRunningMap.value.get(name)!)
      }, 800)
    })
  }

  const mockKillProcess = async (pid: number): Promise<boolean> => {
    for (const [name, p] of mockRunningMap.value.entries()) {
      if (p === pid) {
        mockRunningMap.value.delete(name)
        return true
      }
    }
    // Web 配置进程与内核实例共用同一进程终止入口
    for (const [name, info] of mockWebRunningMap.value.entries()) {
      if (info.pid === pid) {
        mockWebRunningMap.value.delete(name)
        return true
      }
    }
    return false
  }

  const mockWriteFileContent = async (path: string, content: string): Promise<void> => {
    const fileName = path.replace(/^.*[\\/]/, '')
    const isToml = fileName.endsWith('.toml')
    const key = isToml ? fileName.slice(0, -'.toml'.length) : fileName
    mockTomlContent[key] = content
    // 恢复备份或新建配置时补齐文件列表；.toml.bak 等中间文件不进入列表
    if (isToml && !mockTomlFiles.includes(fileName)) mockTomlFiles.push(fileName)
    persistMockToml()
  }

  const mockDeleteFileOrDir = async (path: string): Promise<void> => {
    const key = path.replace(/^.*[\\/]/, '').replace(/\.toml$/, '')
    delete mockTomlContent[key]
    // 从 mockTomlFiles 中也移除
    const idx = mockTomlFiles.indexOf(key + '.toml')
    if (idx !== -1) mockTomlFiles.splice(idx, 1)
    persistMockToml()
  }

  const mockGetHostname = async (): Promise<string> => {
    return 'mock-host'
  }

  // Mock 服务状态存储
  const mockServiceMap = ref<Map<string, string>>(new Map())

  const mockCheckService = async (_configFileName: string): Promise<string> => {
    return mockServiceMap.value.get(_configFileName) || 'notInstalled'
  }

  // Mock 复用给 Web 服务安装：那条路径的第二个参数是启动参数串而非安装选项
  const mockInstallService = async (
    _configFileName: string,
    _options?: ServiceInstallOptions | string
  ): Promise<boolean> => {
    mockServiceMap.value.set(_configFileName, 'stopped')
    return true
  }

  const mockUninstallService = async (_configFileName: string): Promise<boolean> => {
    mockServiceMap.value.delete(_configFileName)
    return true
  }

  const mockStartService = async (_configFileName: string): Promise<boolean> => {
    if (mockServiceMap.value.has(_configFileName)) {
      mockServiceMap.value.set(_configFileName, 'running')
      return true
    }
    return false
  }

  const mockStopService = async (_configFileName: string): Promise<boolean> => {
    if (mockServiceMap.value.has(_configFileName)) {
      mockServiceMap.value.set(_configFileName, 'stopped')
      return true
    }
    return false
  }

  /**
   * 环境分发器：isMock 时返回 mock，否则返回真实实现包装（保持同签名）
   * 页面中统一调用这些函数，不关心是 mock 还是真实
   */
  const getListTomlFiles = () => {
    if (isMock) return mockListTomlFiles
    return async (options?: { throwOnError?: boolean }) => {
      const { listTomlFiles } = await import('@/shared/platform/fileUtil')
      return listTomlFiles(undefined, options)
    }
  }

  const getReadFileContent = () => {
    if (isMock) return mockReadFileContent
    return async (name: string, options?: { throwOnError?: boolean }) => {
      const { readFileContent } = await import('@/shared/platform/fileUtil')
      return readFileContent(name, options) as Promise<string>
    }
  }

  const getRunningProcesses = () => {
    if (isMock) return mockGetRunningProcesses
    return async (name?: string) => {
      const { getRunningProcesses } = await import('@/shared/platform/shellUtil')
      return getRunningProcesses(name)
    }
  }

  const getCheckPortConflicts = () => {
    if (isMock) return mockCheckPortConflicts
    return async (configFileName: string) => {
      const { checkPortConflicts } = await import('@/shared/platform/shellUtil')
      return checkPortConflicts(configFileName)
    }
  }

  const getFetchRunningList = () => {
    if (isMock) return mockFetchRunningList
    return async (configNames: string[]) => {
      const { fetchRunningList } = await import('@/shared/platform/shellUtil')
      return fetchRunningList(configNames)
    }
  }

  const getRunEasyTierCore = () => {
    if (isMock) return mockRunEasyTierCore
    return async (name: string) => {
      const { runEasyTierCore } = await import('@/shared/platform/shellUtil')
      return runEasyTierCore(name)
    }
  }

  const getKillProcess = () => {
    if (isMock) return mockKillProcess
    return async (pid: number) => {
      const { killProcess } = await import('@/shared/platform/shellUtil')
      return killProcess(pid)
    }
  }

  const getWriteFileContent = () => {
    if (isMock) return mockWriteFileContent
    return async (path: string, content: string) => {
      const { writeFileContent } = await import('@/shared/platform/fileUtil')
      return writeFileContent(path, content)
    }
  }

  const getDeleteFileOrDir = () => {
    if (isMock) return mockDeleteFileOrDir
    return async (path: string) => {
      const { deleteFileOrDir } = await import('@/shared/platform/fileUtil')
      return deleteFileOrDir(path)
    }
  }

  const getHostname = () => {
    if (isMock) return mockGetHostname
    return async () => {
      const { getHostname } = await import('@/shared/platform/sysUtil')
      return getHostname()
    }
  }

  const getCheckService = () => {
    if (isMock) return mockCheckService
    return async (configFileName: string) => {
      const { PREFIX_SVC } = await import('@/shared/constants/easytier')
      const { detectServiceInstallMethod, checkServiceOnWindows, checkServiceWithOfficialCli } =
        await import('@/shared/platform/shellUtil')
      const serviceName = PREFIX_SVC + configFileName
      const method = await detectServiceInstallMethod(serviceName)
      if (method === 'nssm') {
        const status = await checkServiceOnWindows(serviceName)
        return serviceStatusDict(status)
      } else if (method === 'official') {
        const status = await checkServiceWithOfficialCli(serviceName)
        return serviceStatusDict(status)
      }
      return method === 'unknown' ? 'unknown' : 'notInstalled'
    }
  }

  const getInstallService = () => {
    if (isMock) return mockInstallService
    return async (configFileName: string, options?: ServiceInstallOptions) => {
      const { PREFIX_SVC } = await import('@/shared/constants/easytier')
      const { join, resourceDir } = await import('@tauri-apps/api/path')
      const { CONFIG_PATH } = await import('@/shared/constants/easytier')
      const configPath = await join(await resourceDir(), CONFIG_PATH, configFileName + '.toml')
      const serviceName = PREFIX_SVC + configFileName
      const installMethod: 'nssm' | 'official' =
        options?.installMethod === 'official' ? 'official' : 'nssm'
      let ok: boolean
      if (installMethod === 'official') {
        const { installServiceWithOfficialCli } = await import('@/shared/platform/shellUtil')
        ok = await installServiceWithOfficialCli(serviceName, configPath, configFileName, {
          description: options?.description,
          displayName: options?.displayName,
          // 未开启开机自启时显式传 --disable-autostart true
          disableAutostart: options?.enableAutostart === false,
          coreVersion: options?.coreVersion
        })
      } else {
        const { installServiceOnWindows, buildCoreArgsWithLogConfig } =
          await import('@/shared/platform/shellUtil')
        const args = await buildCoreArgsWithLogConfig(configFileName + '.toml', configPath)
        const installOptions = {
          username: options?.username,
          password: options?.password,
          displayName: options?.displayName,
          description: options?.description
        }
        ok = await installServiceOnWindows(serviceName, args, installOptions)
      }
      if (ok) saveServiceInstallMethod(serviceName, installMethod)
      return ok
    }
  }

  const getUninstallService = () => {
    if (isMock) return mockUninstallService
    return async (configFileName: string, options: { force?: boolean } = {}) => {
      const { PREFIX_SVC } = await import('@/shared/constants/easytier')
      const {
        detectServiceInstallMethod,
        uninstallServiceOnWindows,
        uninstallServiceWithOfficialCli
      } = await import('@/shared/platform/shellUtil')
      const serviceName = PREFIX_SVC + configFileName
      const method = await detectServiceInstallMethod(serviceName)
      let ok = false
      if (method === 'official') ok = await uninstallServiceWithOfficialCli(serviceName, options)
      else if (method === 'nssm') ok = await uninstallServiceOnWindows(serviceName, options)
      else if (options.force) {
        // 状态未知：两条受信路径都尝试，成功后清掉安装记录，避免下次继续判为 unknown
        ok = await uninstallServiceOnWindows(serviceName, options)
        if (!ok) ok = await uninstallServiceWithOfficialCli(serviceName, options)
      }
      if (ok) clearServiceInstallMethod(serviceName)
      return ok
    }
  }

  const getStartService = () => {
    if (isMock) return mockStartService
    return async (configFileName: string) => {
      const { PREFIX_SVC } = await import('@/shared/constants/easytier')
      const { detectServiceInstallMethod, startServiceOnWindows, startServiceWithOfficialCli } =
        await import('@/shared/platform/shellUtil')
      const serviceName = PREFIX_SVC + configFileName
      const method = await detectServiceInstallMethod(serviceName)
      if (method === 'official') return startServiceWithOfficialCli(serviceName)
      if (method === 'nssm') return startServiceOnWindows(serviceName)
      return false
    }
  }

  const getStopService = () => {
    if (isMock) return mockStopService
    return async (configFileName: string) => {
      const { PREFIX_SVC } = await import('@/shared/constants/easytier')
      const { detectServiceInstallMethod, stopServiceOnWindows, stopServiceWithOfficialCli } =
        await import('@/shared/platform/shellUtil')
      const serviceName = PREFIX_SVC + configFileName
      const method = await detectServiceInstallMethod(serviceName)
      if (method === 'official') return stopServiceWithOfficialCli(serviceName)
      if (method === 'nssm') return stopServiceOnWindows(serviceName)
      return false
    }
  }

  // 服务状态统一映射：Windows 服务状态码 / 布尔值 → 前端状态键
  const serviceStatusDict = (status: string | boolean | null): string => {
    if (status === false) return 'notInstalled'
    if (status === null) return 'unknown'
    switch (status) {
      case 'SERVICE_STOPPED':
        return 'stopped'
      case 'SERVICE_RUNNING':
        return 'running'
      case 'SERVICE_START_PENDING':
        return 'starting'
      case 'SERVICE_STOP_PENDING':
        return 'stopping'
      case 'SERVICE_CONTINUE_PENDING':
      case 'SERVICE_PAUSE_PENDING':
      case 'SERVICE_PAUSED':
        return 'paused'
      case 'uninstalled':
        return 'notInstalled'
      default:
        return 'unknown'
    }
  }

  // ===== Web 配置专属（config-server，仅桌面端） =====

  // --- Mock Web 函数 ---
  const mockReadWebConfigList = async (): Promise<FormWebData[]> => {
    return stripWebRuntimeState(JSON.parse(JSON.stringify(mockWebConfigList.value)))
  }
  const mockWriteWebConfigList = async (list: FormWebData[]): Promise<void> => {
    mockWebConfigList.value = JSON.parse(JSON.stringify(list))
    saveMockJson(MOCK_WEB_CONFIGS_KEY, mockWebConfigList.value)
  }
  const mockGetRunningWebProcesses = async (): Promise<any[]> => {
    return Array.from(mockWebRunningMap.value.entries()).map(([name, info]) => ({
      name: 'easytier-core',
      commandLine: `easytier-core --config-server ${info.url}`,
      path: 'C:\\Program Files\\easytier\\easytier-core.exe',
      pid: info.pid,
      fileName: name
    }))
  }
  const mockRunEasyTierCoreWeb = async (_url: string, _identity?: WebIdentity): Promise<any> => {
    return new Promise((resolve) => {
      // 模拟启动耗时，便于观察 UI 加载态
      setTimeout(() => {
        const key = _url.split('/').pop() || 'web-config'
        if (!mockWebRunningMap.value.has(key)) {
          mockWebRunningMap.value.set(key, { pid: ++mockWebPidCounter, url: _url })
        }
        resolve(mockWebRunningMap.value.get(key)!.pid)
      }, 800)
    })
  }

  // --- 环境分发 Web 函数 ---
  const getReadWebConfigList = () => {
    if (isMock) return mockReadWebConfigList
    return async (): Promise<FormWebData[]> => {
      const { readFileContent, fileExists } = await import('@/shared/platform/fileUtil')
      const { CONFIG_PATH, CONFIG_FILE_NAME } = await import('@/shared/constants/easytier')
      const path = CONFIG_PATH + '/' + CONFIG_FILE_NAME
      // 文件不存在 = 首次使用（合法空列表）；文件存在但读取/解析失败必须抛错，
      // 否则上层会把“读取失败”当成空表并在下一次保存时整体覆盖（H-05）
      if (!(await fileExists(path))) return []
      const txt = (await readFileContent(path, { throwOnError: true })) as string
      if (!txt.trim()) throw new Error('invalid_web_config_list')
      const parsed = JSON.parse(txt)
      if (!Array.isArray(parsed)) {
        throw new Error('invalid_web_config_list')
      }
      return stripWebRuntimeState(parsed as FormWebData[])
    }
  }

  const getWriteWebConfigList = () => {
    if (isMock) return mockWriteWebConfigList
    return async (list: FormWebData[]): Promise<void> => {
      const { writeFileWithBackup } = await import('@/shared/platform/fileUtil')
      const { CONFIG_PATH, CONFIG_FILE_NAME } = await import('@/shared/constants/easytier')
      // 覆盖前保留上一份内容为 data.json.bak，写入失败/内容损坏时仍可人工恢复
      await writeFileWithBackup(CONFIG_PATH + '/' + CONFIG_FILE_NAME, JSON.stringify(list))
    }
  }

  const getRunningWebProcesses = () => {
    if (isMock) return mockGetRunningWebProcesses
    return async (): Promise<any[]> => {
      const { getRunningProcesses } = await import('@/shared/platform/shellUtil')
      return getRunningProcesses('config-server')
    }
  }

  const getRunEasyTierCoreWeb = () => {
    if (isMock) return mockRunEasyTierCoreWeb
    return async (url: string, identity?: WebIdentity) => {
      const { runEasyTierCoreWeb } = await import('@/shared/platform/shellUtil')
      return runEasyTierCoreWeb(url, identity)
    }
  }

  const getCheckWebService = () => {
    if (isMock) return mockCheckService
    return async (configFileName: string) => {
      const { PREFIX_SVC_WEB } = await import('@/shared/constants/easytier')
      const { detectServiceInstallMethod, checkServiceOnWindows, checkServiceWithOfficialCli } =
        await import('@/shared/platform/shellUtil')
      const serviceName = PREFIX_SVC_WEB + configFileName
      const method = await detectServiceInstallMethod(serviceName)
      if (method === 'nssm') {
        const status = await checkServiceOnWindows(serviceName)
        return serviceStatusDict(status)
      } else if (method === 'official') {
        const status = await checkServiceWithOfficialCli(serviceName)
        return serviceStatusDict(status)
      }
      return method === 'unknown' ? 'unknown' : 'notInstalled'
    }
  }

  const getInstallWebService = () => {
    if (isMock) return mockInstallService
    return async (
      configFileName: string,
      args: string,
      options?: WebServiceInstallOptions
    ): Promise<boolean> => {
      const { PREFIX_SVC_WEB } = await import('@/shared/constants/easytier')
      const serviceName = PREFIX_SVC_WEB + configFileName
      // 默认官方 CLI（与桌面配置服务一致）；NSSM 仅在显式选择或需要自定义运行账户时使用
      const installMethod: 'nssm' | 'official' =
        options?.installMethod === 'nssm' ? 'nssm' : 'official'
      let ok: boolean
      if (installMethod === 'official') {
        const { installServiceWithOfficialCli } = await import('@/shared/platform/shellUtil')
        ok = await installServiceWithOfficialCli(serviceName, '', configFileName, {
          description: options?.description,
          displayName: options?.displayName,
          disableAutostart: options?.enableAutostart === false,
          coreVersion: options?.coreVersion,
          // Web 配置没有 TOML：核心参数就是 --config-server <url>
          coreArgs: options?.coreArgs
        })
      } else {
        const { installServiceOnWindows } = await import('@/shared/platform/shellUtil')
        ok = (await installServiceOnWindows(serviceName, args, {
          username: options?.username,
          password: options?.password,
          displayName: options?.displayName,
          description: options?.description
        })) as boolean
      }
      if (ok) saveServiceInstallMethod(serviceName, installMethod)
      return ok
    }
  }

  const getUninstallWebService = () => {
    if (isMock) return mockUninstallService
    return async (configFileName: string, options: { force?: boolean } = {}) => {
      const { PREFIX_SVC_WEB } = await import('@/shared/constants/easytier')
      const {
        detectServiceInstallMethod,
        uninstallServiceOnWindows,
        uninstallServiceWithOfficialCli
      } = await import('@/shared/platform/shellUtil')
      const serviceName = PREFIX_SVC_WEB + configFileName
      const method = await detectServiceInstallMethod(serviceName)
      let ok = false
      if (method === 'official') ok = await uninstallServiceWithOfficialCli(serviceName, options)
      else if (method === 'nssm') ok = await uninstallServiceOnWindows(serviceName, options)
      else if (options.force) {
        // 状态未知：两条受信路径都尝试，成功后清掉安装记录，避免下次继续判为 unknown
        ok = await uninstallServiceOnWindows(serviceName, options)
        if (!ok) ok = await uninstallServiceWithOfficialCli(serviceName, options)
      }
      if (ok) clearServiceInstallMethod(serviceName)
      return ok as boolean
    }
  }

  const getStartWebService = () => {
    if (isMock) return mockStartService
    return async (configFileName: string) => {
      const { PREFIX_SVC_WEB } = await import('@/shared/constants/easytier')
      const { detectServiceInstallMethod, startServiceOnWindows, startServiceWithOfficialCli } =
        await import('@/shared/platform/shellUtil')
      const serviceName = PREFIX_SVC_WEB + configFileName
      const method = await detectServiceInstallMethod(serviceName)
      if (method === 'official') return startServiceWithOfficialCli(serviceName)
      if (method === 'nssm') return startServiceOnWindows(serviceName)
      return false
    }
  }

  const getStopWebService = () => {
    if (isMock) return mockStopService
    return async (configFileName: string) => {
      const { PREFIX_SVC_WEB } = await import('@/shared/constants/easytier')
      const { detectServiceInstallMethod, stopServiceOnWindows, stopServiceWithOfficialCli } =
        await import('@/shared/platform/shellUtil')
      const serviceName = PREFIX_SVC_WEB + configFileName
      const method = await detectServiceInstallMethod(serviceName)
      if (method === 'official') return stopServiceWithOfficialCli(serviceName)
      if (method === 'nssm') return stopServiceOnWindows(serviceName)
      return false
    }
  }

  const mockForceCleanupService = async (_configFileName: string) => {
    mockServiceMap.value.delete(_configFileName)
    return { killed: true, removed: true, state: 'missing' as const }
  }

  const getForceCleanupService = () => {
    if (isMock) return mockForceCleanupService
    return async (configFileName: string) => {
      const { PREFIX_SVC } = await import('@/shared/constants/easytier')
      const { forceCleanupService } = await import('@/shared/platform/systemOps')
      const serviceName = PREFIX_SVC + configFileName
      const result = await forceCleanupService(serviceName)
      if (result.removed || result.state === 'missing') clearServiceInstallMethod(serviceName)
      return result
    }
  }

  const getForceCleanupWebService = () => {
    if (isMock) return mockForceCleanupService
    return async (configFileName: string) => {
      const { PREFIX_SVC_WEB } = await import('@/shared/constants/easytier')
      const { forceCleanupService } = await import('@/shared/platform/systemOps')
      const serviceName = PREFIX_SVC_WEB + configFileName
      const result = await forceCleanupService(serviceName)
      if (result.removed || result.state === 'missing') clearServiceInstallMethod(serviceName)
      return result
    }
  }

  return {
    isMock,
    mockRunningMap,
    listTomlFiles: getListTomlFiles(),
    readFileContent: getReadFileContent(),
    writeFileContent: getWriteFileContent(),
    deleteFileOrDir: getDeleteFileOrDir(),
    getHostname: getHostname(),
    getRunningProcesses: getRunningProcesses(),
    checkPortConflicts: getCheckPortConflicts(),
    fetchRunningList: getFetchRunningList(),
    runEasyTierCore: getRunEasyTierCore(),
    killProcess: getKillProcess(),
    checkService: getCheckService(),
    installService: getInstallService(),
    uninstallService: getUninstallService(),
    startService: getStartService(),
    stopService: getStopService(),
    forceCleanupService: getForceCleanupService(),
    // Web 配置专属
    readWebConfigList: getReadWebConfigList(),
    writeWebConfigList: getWriteWebConfigList(),
    getRunningWebProcesses: getRunningWebProcesses(),
    runEasyTierCoreWeb: getRunEasyTierCoreWeb(),
    checkWebService: getCheckWebService(),
    installWebService: getInstallWebService(),
    uninstallWebService: getUninstallWebService(),
    startWebService: getStartWebService(),
    stopWebService: getStopWebService(),
    forceCleanupWebService: getForceCleanupWebService()
  }
}
