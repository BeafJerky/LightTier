/**
 * 内核操作统一抽象层 —— 视图只依赖此层，屏蔽平台差异
 *
 * - 桌面（Windows/Linux/macOS）：easytier-core 子进程 + easytier-cli（shellUtil.ts），行为与改造前一致
 * - Android：easytier 内核进程内运行（android/mod.rs 命令 + mobileVpn.ts VPN 编排）
 * - 浏览器 mock：复用 useMockData 的 mock 实现，pnpm dev 不受影响
 */
import { invoke, isTauri } from '@tauri-apps/api/core'
import { DEFAULT_CORE_VERSION } from '@/entities/kernel/kernelCompat'
import type { BindPort } from '@/entities/config/portBindings'
import { useMockData } from '@/shared/platform/mockData'
import { isAndroid } from './platformUtil'
import { startMobileVpn, stopMobileVpn, type RunningInstance } from './mobileVpn'
import { t } from '@/shared/i18n/t'
import { info, warn } from '@tauri-apps/plugin-log'

/** 非 Android 实现（Tauri 桌面走 shellUtil，浏览器走 mock；由 useMockData 分发） */
let baseImpl: ReturnType<typeof useMockData> | null = null
const base = () => {
  if (!baseImpl) baseImpl = useMockData()
  return baseImpl
}

/** 桌面 CLI 输出为 JSON 字符串，统一解析为对象 */
const parseCliJson = (res: unknown): any => {
  if (typeof res === 'string' && res.trim()) {
    try {
      return JSON.parse(res)
    } catch {
      return null
    }
  }
  return null
}

/** RPC 地址归一：0.0.0.0 是服务端绑定地址，CLI 客户端需连 127.0.0.1 */
const desktopRpcPortal = (item: RunningItem): string =>
  (item.rpcPortal || '127.0.0.1:15888').replace('0.0.0.0', '127.0.0.1')

/**
 * 启动配置（Android：内核实例 + 共享 VPN 接管；桌面：拉起 easytier-core 子进程）
 * Android 多实例模型：各配置独立启停，启动不影响其他运行中的配置
 */
export const startConfig = async (fileName: string): Promise<void> => {
  // ?platform=android 浏览器预览无 Tauri 运行时，回退 mock 实现
  if (isAndroid() && isTauri()) {
    await startMobileVpn(fileName)
    return
  }
  const pid = await base().runEasyTierCore(fileName)
  // 桌面实现已校验，这里再兜底一次：无有效 PID 视为启动失败，禁止上层写入运行态
  if (!Number.isInteger(pid) || pid <= 0) {
    throw new Error(t('newCommon.coreStartInvalidPid'))
  }
}

/**
 * 停止配置（Android：停 VPN + 内核实例；桌面：结束子进程）
 * @returns 是否停止成功（无 pid 的残留项视为成功，由调用方清理 UI 状态）
 */
export const stopConfig = async (item: RunningItem): Promise<boolean> => {
  if (isAndroid() && isTauri()) {
    // 多实例模型：只停这份配置的实例，共享 TUN 由 reconcile 按剩余成员重建
    return await stopMobileVpn(item.configFileName)
  }
  // 持久化恢复的记录会清空 PID（PID 可能已被系统复用）：按配置名重新扫描定位真实进程
  if (!item.pid || !Number.isInteger(item.pid) || item.pid <= 0) {
    const fresh = (await base().fetchRunningList([item.configFileName])).find(
      (i) => i.configFileName === item.configFileName
    )
    if (fresh?.pid) return base().killProcess(fresh.pid)
    // 没有对应进程：视为已停止，由调用方清理 UI 状态
    return true
  }
  return base().killProcess(item.pid)
}

/** 运行中列表（Android 来自进程内实例管理器，含虚拟 IP；桌面来自进程扫描） */
export const getRunningList = async (configNames: string[]): Promise<RunningItem[]> => {
  if (isAndroid() && isTauri()) {
    const list = await invoke<RunningInstance[]>('list_instances')
    return list
      .filter((i) => i.running && i.config_file)
      .map((i) => {
        const fileName = String(i.config_file)
        return {
          configFileName: fileName.replace(/\.toml$/, ''),
          fileName,
          instanceId: i.instance_id,
          virtualIp: i.virtual_ipv4 ? i.virtual_ipv4.split('/')[0] : undefined
        }
      })
  }
  return base().fetchRunningList(configNames)
}

/** 查询节点信息（与 `easytier-cli --output json node` 结构一致） */
export const queryNode = async (item: RunningItem): Promise<any> => {
  if (isAndroid()) {
    // Android 多实例：instance_id 指定目标实例；缺省时 Rust 侧回退到首个运行中实例
    const args = item.instanceId ? { instance_id: item.instanceId } : {}
    return await invoke('query_node', args)
  }
  const { runEasyTierCli } = await import('./shellUtil')
  const res = await runEasyTierCli(['-p', desktopRpcPortal(item), '--output', 'json', 'node'])
  return parseCliJson(res)
}

/**
 * 查询对等节点列表（与 `easytier-cli --output json peer` 结构一致，首项为本地节点）
 * @returns 节点数组；null 表示查询失败（CLI 偶发 RPC 超时），调用方应保留上一份快照
 */
export const queryPeer = async (item: RunningItem): Promise<any[] | null> => {
  if (isAndroid()) {
    const args = item.instanceId ? { instance_id: item.instanceId } : {}
    const res = await invoke('query_peer', args)
    return Array.isArray(res) ? res : null
  }
  const { runEasyTierCli } = await import('./shellUtil')
  const res = await runEasyTierCli(['-p', desktopRpcPortal(item), '--output', 'json', 'peer'])
  const parsed = parseCliJson(res)
  return Array.isArray(parsed) ? parsed : null
}

/**
 * 启动前端口冲突预检
 *
 * Android（已接受限制）：进程内多实例共享同一 VPN，但引导式配置默认 role=client，
 * `buildGuidedToml` 只写 peer、不写 listeners（并强制 bind_device=false），客户端配置
 * 没有入站监听端口，因此这类配置恒无冲突——预检在 Android 上直接返回空，属空操作。
 * 手工编辑 TOML 写入 listeners 的配置仍可能与运行实例冲突，这类冲突不做预检，由内核
 * 启动报错暴露（`crates/android` 的 `start_instance` 返回 Err / `list_instances.error_msg`，
 * 前端在启动失败提示中带上内核详情）。
 */
export const checkPortConflicts = async (fileName: string): Promise<PortConflict[]> => {
  // 浏览器 Mock 的 android 布局预览没有 Tauri 运行时，跳过预检
  if (isAndroid() && isTauri()) return checkAndroidPortConflicts(fileName)
  if (isAndroid()) return []
  return base().checkPortConflicts(fileName)
}

/** Android 多实例：从运行中配置与本配置的 TOML 计算本地绑定端口冲突 */
const checkAndroidPortConflicts = async (fileName: string): Promise<PortConflict[]> => {
  try {
    const { collectBindPorts, findPortConflicts } = await import('@/entities/config/portBindings')
    // 与兼容预检一致：走平台分发的读取（Android 读 appData/config，桌面/Mock 各自实现）
    const { readFileContent } = useMockData()
    const { CONFIG_PATH } = await import('@/shared/constants/easytier')
    const toml = await import('smol-toml')

    const instances = await invoke<RunningInstance[]>('list_instances')
    const others = instances.filter(
      (item) => item.running && item.config_file && item.config_file !== fileName
    )
    info(`端口预检:${fileName} 运行实例=${instances.length} 其他运行=${others.length}`)
    if (!others.length) return []

    const targetRaw = (await readFileContent(`${CONFIG_PATH}/${fileName}`, {
      throwOnError: true
    })) as string
    const targetPorts = collectBindPorts(toml.parse(targetRaw))
    info(`端口预检:${fileName} 目标端口=${JSON.stringify(targetPorts)}`)
    if (!targetPorts.length) return []

    const running: { configFile: string; ports: BindPort[] }[] = []
    for (const item of others) {
      try {
        const raw = (await readFileContent(`${CONFIG_PATH}/${item.config_file}`, {
          throwOnError: true
        })) as string
        const ports = collectBindPorts(toml.parse(raw))
        info(`端口预检:${item.config_file} 端口=${JSON.stringify(ports)}`)
        running.push({ configFile: item.config_file!, ports })
      } catch (e: any) {
        warn(`端口预检读取失败:${item.config_file}:${JSON.stringify(e)}`)
      }
    }
    const conflicts = findPortConflicts(targetPorts, running)
    info(`端口预检:${fileName} 冲突=${JSON.stringify(conflicts)}`)
    return conflicts
  } catch (e: any) {
    warn(`端口预检失败:${fileName}:${JSON.stringify(e)}`)
    return []
  }
}

/** 内核版本（Android：内置内核编译版本；桌面：easytier-cli -V；浏览器 mock：默认稳定版本） */
export const getCoreVersion = async (): Promise<string> => {
  // 浏览器（pnpm dev）无 Tauri 运行时：返回默认稳定版本，便于预览版本适配后的表单/提示
  // 必须先于平台分支判断：dev 下 ?platform=android 仅切换布局，Tauri 命令不可用
  if (!isTauri()) return DEFAULT_CORE_VERSION
  if (isAndroid()) {
    return await invoke<string>('get_core_version')
  }
  const { runEasyTierCli } = await import('./shellUtil')
  const res = await runEasyTierCli(['-V'])
  return String(res).trim()
}
