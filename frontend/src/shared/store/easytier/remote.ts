/**
 * 远端数据域：管理器发布信息、公共共享节点、STUN 服务器与监控摘要快照。
 * 网络失败只回退缓存/默认值，不阻断页面；本地缓存不参与持久化状态迁移。
 */
import { ref } from 'vue'
import {
  MANAGER_INFO_API,
  MANAGER_INFO_MIRROR_URL,
  MONITOR_LIST,
  USER_AGENT,
  getMirrorUrl
} from '@/shared/constants/easytier'
import { PEER_CACHE_KEY } from '@/shared/lib/cacheUtil'
import {
  clearStunCache,
  mergeStunServers,
  readStunCache,
  requestStunServers,
  writeStunCache
} from '@/shared/platform/stunServerUtil'
import type { ReleaseAsset } from '@/shared/platform/updateUtil'
import { isTauri } from '@tauri-apps/api/core'
import { fetch } from '@tauri-apps/plugin-http'

export interface MonitorSummary {
  nodeCount: number
  avgLatency: string
}

/** GitHub Releases 列表项中检查更新所需的最小字段 */
export interface ManagerRelease {
  tag_name?: string
  prerelease?: boolean
  draft?: boolean
  assets?: ReleaseAsset[]
}

/** 公共共享节点缓存读取（uptime 接口失败时兜底，不参与业务状态持久化） */
const readPeerCache = (): unknown[] => {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(PEER_CACHE_KEY) ?? '[]')
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

/** 检查更新失败原因：设置页据此提示网络/代理状态，不再只有一句通用失败 */
export type ManagerReleaseFailureKind = 'timeout' | 'rateLimit' | 'http' | 'network' | 'invalid'

export class ManagerReleaseFetchError extends Error {
  readonly kind: ManagerReleaseFailureKind
  readonly status?: number

  constructor(kind: ManagerReleaseFailureKind, message: string, status?: number) {
    super(message)
    this.name = 'ManagerReleaseFetchError'
    this.kind = kind
    this.status = status
  }
}

/** 单次请求超时与整轮上限：网络不通时也要有限等待，避免“检查中”无限挂起 */
const RELEASE_ATTEMPT_TIMEOUT_MS = 7000
const RELEASE_TOTAL_TIMEOUT_MS = 20000
const RELEASE_DIRECT_ATTEMPTS = 2

/**
 * system = WebView/浏览器 fetch（WebView2 跟随 Windows 系统代理）；
 * direct = plugin-http（Rust 直连，只认环境变量代理，不读系统代理设置）。
 */
type ReleaseTransport = 'system' | 'direct'

const fetchReleasesOnce = async (
  url: string,
  transport: ReleaseTransport,
  timeoutMs: number
): Promise<ManagerRelease[]> => {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const init: RequestInit & { connectTimeout?: number; maxRedirections?: number } = {
    method: 'GET',
    headers: {
      'User-Agent': USER_AGENT,
      Accept: 'application/vnd.github+json'
    },
    signal: controller.signal,
    connectTimeout: timeoutMs,
    maxRedirections: 5
  }
  try {
    const response = transport === 'direct' ? await fetch(url, init) : await window.fetch(url, init)
    if (!response.ok) {
      const status = response.status
      // 未认证接口 60 次/小时/IP：限流要和“被网关拦截的 403”分开提示
      if (
        (status === 403 || status === 429) &&
        response.headers.get('x-ratelimit-remaining') === '0'
      )
        throw new ManagerReleaseFetchError('rateLimit', `HTTP ${status}`, status)
      throw new ManagerReleaseFetchError('http', `HTTP error! status: ${status}`, status)
    }
    let data: unknown
    try {
      data = await response.json()
    } catch {
      throw new ManagerReleaseFetchError('invalid', 'release list is not JSON')
    }
    if (!Array.isArray(data) || data.length === 0)
      throw new ManagerReleaseFetchError('invalid', 'empty release list')
    return data as ManagerRelease[]
  } catch (error) {
    if (error instanceof ManagerReleaseFetchError) throw error
    if ((error as { name?: string } | null)?.name === 'AbortError')
      throw new ManagerReleaseFetchError('timeout', 'request timeout')
    // 浏览器 fetch 的网络失败是 TypeError；plugin-http 可能抛字符串
    throw new ManagerReleaseFetchError('network', String((error as Error)?.message ?? error))
  } finally {
    clearTimeout(timer)
    controller.abort()
  }
}

/** 多源失败归纳：限流 > 超时 > HTTP 状态 > 内容异常 > 网络错误 */
const summarizeReleaseFailures = (
  failures: ManagerReleaseFetchError[]
): ManagerReleaseFetchError => {
  const pick = (kind: ManagerReleaseFailureKind) => failures.find((error) => error.kind === kind)
  return (
    pick('rateLimit') ??
    pick('timeout') ??
    [...failures].reverse().find((error) => error.kind === 'http') ??
    pick('invalid') ??
    failures[failures.length - 1]
  )
}

export function createRemoteDomain() {
  // 监控摘要快照：configName → 节点数/平均延迟
  // monitor 页约 3s 写当前选中项；全局健康采样约 10s 写全部运行实例（灵动岛与总览共用）
  const monitorSummaryMap = ref<Record<string, MonitorSummary>>({})
  const publicPeerList = ref<any[]>([])
  const stunServerList = ref<string[]>([])
  // 缓存的节点信息（页面切换时保留，避免重新轮询）
  const cachedNodeInfo = ref<any>({})
  // 缓存的 peer 信息（页面切换时保留，避免重新轮询）
  const cachedPeerInfo = ref<PeerInfo[]>([])

  const setMonitorSummary = (configName: string, summary: MonitorSummary) => {
    monitorSummaryMap.value = { ...monitorSummaryMap.value, [configName]: summary }
  }
  const clearMonitorSummary = (configName: string) => {
    const next = { ...monitorSummaryMap.value }
    delete next[configName]
    monitorSummaryMap.value = next
  }

  // 检查更新：先走系统网络（WebView2/浏览器跟随系统代理），再退 Rust 直连与镜像。
  // 镜像只作官方不可达时的兜底；安装包摘要仍由安装阶段从官方 API 重新获取，信任根不变。
  const refreshManagerReleaseInfo = async (): Promise<ManagerRelease[]> => {
    const failures: ManagerReleaseFetchError[] = []
    const deadline = Date.now() + RELEASE_TOTAL_TIMEOUT_MS
    const tauri = isTauri()

    const attempt = async (url: string, transport: ReleaseTransport) => {
      const timeoutMs = Math.min(RELEASE_ATTEMPT_TIMEOUT_MS, deadline - Date.now())
      if (timeoutMs < 500)
        throw new ManagerReleaseFetchError('timeout', 'update check deadline exceeded')
      return fetchReleasesOnce(url, transport, timeoutMs)
    }
    const record = async (
      run: () => Promise<ManagerRelease[]>
    ): Promise<ManagerRelease[] | null> => {
      try {
        return await run()
      } catch (error) {
        failures.push(error as ManagerReleaseFetchError)
        return null
      }
    }

    if (typeof window !== 'undefined' && typeof window.fetch === 'function') {
      const data = await record(() => attempt(MANAGER_INFO_API, 'system'))
      if (data) return data
    }

    // Rust 直连与系统代理互不依赖：系统代理配置损坏时仍可直连成功
    if (tauri) {
      for (let i = 0; i < RELEASE_DIRECT_ATTEMPTS; i++) {
        const data = await record(() => attempt(MANAGER_INFO_API, 'direct'))
        if (data) return data
      }
    }

    const mirrorTransport: ReleaseTransport = tauri ? 'direct' : 'system'
    // 镜像并发尝试，谁先成功用谁；慢源不拖住已成功的检查
    const mirrored = await Promise.any(
      MANAGER_INFO_MIRROR_URL.map((base) => {
        const request = attempt(getMirrorUrl(base, MANAGER_INFO_API), mirrorTransport)
        request.catch((error) => failures.push(error as ManagerReleaseFetchError))
        return request
      })
    ).catch(() => null)
    if (mirrored) return mirrored

    throw summarizeReleaseFailures(failures)
  }

  // 公共共享节点列表（uptime 监控数据）：成功即更新缓存，失败回退上次成功结果
  const getPublicPeerList = async () => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 10000)
    try {
      const response = await fetch(MONITOR_LIST, {
        method: 'GET',
        headers: {
          'User-Agent': USER_AGENT,
          accept: 'application/json, text/plain, */*',
          Referer: 'https://uptime.easytier.cn/'
        },
        signal: controller.signal
      })
      const payload = await response.json()
      const items = payload?.success ? payload.data?.items : null
      if (Array.isArray(items)) {
        publicPeerList.value = items
        localStorage.setItem(PEER_CACHE_KEY, JSON.stringify(items))
        return items
      }
    } catch (error) {
      console.warn('[peers] 公共节点拉取失败，使用缓存', error)
    } finally {
      clearTimeout(timer)
    }
    publicPeerList.value = readPeerCache()
    return publicPeerList.value
  }

  // 清除远端临时缓存后同步重置内存副本（下次使用时会自然重新拉取远端数据）
  const resetRemoteCache = () => {
    publicPeerList.value = []
    stunServerList.value = []
    localStorage.removeItem(PEER_CACHE_KEY)
    clearStunCache(localStorage)
  }

  // STUN 列表：缓存命中先返回并后台刷新，未命中则同步拉取；失败只回退默认服务器
  let stunRefreshTask: Promise<string[]> | null = null
  const refreshStunServers = async (): Promise<string[]> => {
    if (stunRefreshTask) return stunRefreshTask
    stunRefreshTask = (async () => {
      const merged = mergeStunServers(await requestStunServers())
      stunServerList.value = merged
      writeStunCache(merged, localStorage)
      return merged
    })().finally(() => {
      stunRefreshTask = null
    })
    return stunRefreshTask
  }
  const getStunServers = async (): Promise<string[]> => {
    const cached = readStunCache(localStorage)
    if (cached.length === 0) return refreshStunServers()
    stunServerList.value = mergeStunServers(cached)
    void refreshStunServers()
    return stunServerList.value
  }

  return {
    monitorSummaryMap,
    setMonitorSummary,
    clearMonitorSummary,
    publicPeerList,
    stunServerList,
    cachedNodeInfo,
    cachedPeerInfo,
    refreshManagerReleaseInfo,
    getPublicPeerList,
    resetRemoteCache,
    getStunServers,
    refreshStunServers
  }
}
