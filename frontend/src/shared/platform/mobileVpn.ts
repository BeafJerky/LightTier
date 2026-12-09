/**
 * Android VPN 编排（多实例共享 TUN，对齐官方 easytier-gui mobile_vpn.ts）
 *
 * 流程：运行实例 → 等虚拟 IP → get_mobile_tun_config 合并地址/路由 → 启停 VpnService
 *      → vpn_service_start 事件回 fd → set_tun_fd 挂载共享 TUN。
 * 所有 reconcile 串行执行，新的代际会让旧流程自动退出。
 *
 * VPN 调用统一走应用命令（vpn_prepare_vpn / vpn_start_vpn / vpn_stop_vpn / vpn_status），
 * 不直接 invoke `plugin:vpnservice|*`：插件命令在 IPC 线程持有 plugins 锁并阻塞等待主线程，
 * 与 onPageLoaded 抢锁会死锁（tauri#14694）。
 * 仅在 Android 平台调用（桌面端走子进程模型，见 shellUtil.ts）。
 */
import { reactive } from 'vue'
import { addPluginListener, invoke, type PluginListener } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import { error, info, warn } from '@tauri-apps/plugin-log'
import { useCreamToast } from '@/shared/ui/useCreamToast'
import { useEasyTierStore } from '@/shared/store/easytier'
import { t } from '@/shared/i18n/t'
import { sleep } from './sysUtil'
import {
  normalizeVpnTarget,
  parseMemberError,
  pickReconcileMembers,
  vpnTargetsEqual,
  type NativeMobileTunConfig,
  type VpnTarget
} from './mobileVpnModel'

// 本应用包名（VPN 排除自身流量，避免回环）
const APP_PACKAGE = 'com.lighttier.app'
// 与官方移动端一致：TUN MTU 1300（留出外层加密开销）
const VPN_MTU = 1300
// 成员未就绪（等虚拟 IP / 合并配置不可用）时的重试节奏
const RECONCILE_INTERVAL_MS = 2000
const RECONCILE_MAX_ATTEMPTS = 60
// 等待 VPN 服务事件 / TUN 挂载结果的超时
const VPN_START_TIMEOUT_MS = 3000
// 实例进入运行态的等待窗口（保证启动反馈及时；虚拟 IP 与 VPN 接管在后台进行）
const INSTANCE_READY_TIMEOUT_MS = 15000
const POLL_INTERVAL = 500

/** 与 Rust 侧 list_instances 返回结构一致 */
export interface RunningInstance {
  instance_id: string
  config_file: string | null
  instance_name: string
  network_name: string
  running: boolean
  /** "10.126.126.1/24"，实例未就绪时为 null */
  virtual_ipv4: string | null
  error_msg: string | null
  /** 配置 flags.no_tun：启用时不参与共享 TUN */
  no_tun: boolean
}

export interface StartMobileVpnResult {
  instanceId: string
  /** 本次调用是否已完成 VPN 接管（接管在后台进行，恒为 false，进度见 syncMobileVpnStatus） */
  vpnStarted: boolean
}

/** 未接入 VPN 的成员（内核拒绝：网段重叠等），供总览/配置行展示 */
export interface RejectedMember {
  instanceId: string
  configName: string
  cidr?: string
  otherName?: string
  /** 一行结论（toast 用） */
  message: string
  /** 完整处理建议（配置行提示用） */
  detail?: string
}

/** VPN 成员状态（供 UI 响应式读取） */
export const vpnMemberState = reactive({
  /** 当前实际挂入共享 TUN 的实例 */
  attachedIds: [] as string[],
  /** 被内核拒绝、仅运行但未接入 VPN 的成员 */
  rejected: [] as RejectedMember[]
})

/** VPN 运行状态（前端镜像：已接管的目标 + 已挂载的成员） */
const curStatus: { running: boolean; target: VpnTarget | null } = {
  running: false,
  target: null
}
// 当前已挂载 TUN 的实例集合（排序后），用于判断成员是否变化
let attachedIds: string[] = []
// 本次启动要挂载的成员集合（vpn_service_start 事件回 fd 时使用）
let startingIds: string[] | undefined
// set_tun_fd 的挂起结果：事件回调里发起，启动流程等待它拿到真实合并配置
let attachment: Promise<NativeMobileTunConfig> | null = null
// reconcile 代际：新代际让旧流程在检查点自动退出
let generation = 0
let attempts = 0
let reconcileTimer: ReturnType<typeof setTimeout> | null = null
let queue: Promise<void> = Promise.resolve()
const pluginListeners: PluginListener[] = []
const eventUnlisteners: UnlistenFn[] = []
// 成员错误摘要：同一条错误只提示一次
let attachEpoch = 0
// 刚由启动入口报告过失败的实例：reconcile 的失败摘要短时间内不再重复提示
const recentStartFailures = new Map<string, number>()
let memberErrorDigest = ''
// instance_id -> config_file：提示文案里用配置名而不是 UUID
let configFiles = new Map<string, string>()
// 监听注册的在途 Promise：并发/重复调用共享同一次注册，避免事件被注册两遍
let listenersPromise: Promise<void> | null = null

const toast = () => useCreamToast()
const store = () => useEasyTierStore()

/** 记录最近一次 list_instances 的 id → 配置名映射（提示文案用） */
function rememberConfigFiles(instances: RunningInstance[]) {
  configFiles = new Map(
    instances
      .filter((item): item is RunningInstance & { config_file: string } => !!item.config_file)
      .map((item) => [item.instance_id, item.config_file])
  )
}

/** 实例的展示名：优先配置名（去掉 .toml），未知时退回短 id */
function labelOf(instanceId: string) {
  const file = configFiles.get(instanceId)
  if (file) return file.replace(/\.toml$/, '')
  return instanceId.slice(0, 8)
}

function clearTimer() {
  if (reconcileTimer) {
    clearTimeout(reconcileTimer)
    reconcileTimer = null
  }
}

/** 把内核拒绝原因翻译成可读文案，并记录到 vpnMemberState（供 UI 持久展示） */
function reportMembers(cfg: NativeMobileTunConfig) {
  const rejected: RejectedMember[] = cfg.rejected.map(({ instance_id, error: reason }) => {
    const parsed = parseMemberError(reason)
    const name = labelOf(instance_id)
    if (parsed.kind === 'overlap') {
      const other = labelOf(parsed.otherInstanceId)
      return {
        instanceId: instance_id,
        configName: name,
        cidr: parsed.cidr,
        otherName: other,
        message: t('newOverview.vpnMemberOverlap', { name, other, cidr: parsed.cidr }),
        detail: t('newOverview.vpnMemberOverlapDetail', { name, other, cidr: parsed.cidr })
      }
    }
    return {
      instanceId: instance_id,
      configName: name,
      message: t('newOverview.vpnMemberRejected', { name, detail: reason })
    }
  })
  vpnMemberState.rejected = rejected
  if (!rejected.length) {
    // 冲突解除后允许下次再次提示同一错误
    memberErrorDigest = ''
    return
  }
  const digest = rejected
    .map((item) => item.message)
    .sort()
    .join('\n')
  if (digest === memberErrorDigest) return
  memberErrorDigest = digest
  toast().error(digest, 8000)
}

// ---------- VPN 基础调用 ----------

async function requestVpnPermission(): Promise<boolean> {
  const ret: any = await invoke('vpn_prepare_vpn')
  if (ret?.errorMsg) throw new Error(ret.errorMsg)
  return ret?.granted ?? true
}

/** 停止 VPN 服务（先 detach TUN 再停服务；失败不阻断停止流程） */
async function stopVpnService() {
  try {
    await invoke('set_tun_fd', { fd: 0, instance_ids: null })
  } catch {
    // detach 失败不阻断停止
  }
  try {
    await invoke('vpn_stop_vpn')
  } catch (e: any) {
    warn(`停止 VPN 服务失败:${JSON.stringify(e)}`)
  }
  curStatus.running = false
  curStatus.target = null
  attachedIds = []
}

/** 等待 VPN 服务事件上报 running（超时抛 vpn_start_timeout） */
async function waitVpnRunning(timeoutMs: number) {
  const start = Date.now()
  while (!curStatus.running) {
    if (Date.now() - start > timeoutMs) throw new Error('vpn_start_timeout')
    await sleep(50)
  }
}

/** 等待 vpn_service_start 事件里发起的 set_tun_fd 结果 */
async function waitAttachment(timeoutMs: number): Promise<NativeMobileTunConfig> {
  const start = Date.now()
  while (!attachment) {
    if (Date.now() - start > timeoutMs) throw new Error('vpn_attach_timeout')
    await sleep(50)
  }
  return attachment
}

async function startVpnService(target: VpnTarget) {
  const request = {
    ipv4Addrs: target.addresses,
    routes: target.routes,
    dns: target.dns,
    disallowedApplications: [APP_PACKAGE],
    mtu: VPN_MTU
  }
  attachment = null
  info(`启动 VPN 服务:${JSON.stringify(request)}`)
  let ret: any = await invoke('vpn_start_vpn', { request })
  if (ret?.errorMsg === 'need_prepare') {
    // 未授权：走系统授权流程后重试
    const granted = await requestVpnPermission()
    if (!granted) throw new Error('vpn_permission_denied')
    ret = await invoke('vpn_start_vpn', { request })
  }
  if (ret?.errorMsg) throw new Error(ret.errorMsg)

  // 等 vpn_service_start 事件回 fd：事件回调里发起 set_tun_fd，这里等它的真实合并结果
  await waitVpnRunning(VPN_START_TIMEOUT_MS)
  curStatus.target = target
  const cfg = await waitAttachment(VPN_START_TIMEOUT_MS)
  if (!cfg.instance_ids.length) throw new Error('vpn_no_member_attached')
}

// ---------- VPN 服务事件（插件 → 前端） ----------

const onVpnServiceStart = async (payload: any) => {
  info(`VPN 服务已启动:${JSON.stringify(payload)}`)
  curStatus.running = true
  const fd = payload?.fd
  if (!fd) return
  // 事件回调里发起挂载，启动流程通过 attachment 等待结果
  const ids = startingIds
  attachment = invoke<NativeMobileTunConfig>('set_tun_fd', {
    fd,
    instance_ids: ids ?? null
  })
  try {
    const cfg = await attachment
    reportMembers(cfg)
    attachedIds = [...cfg.instance_ids].sort()
    vpnMemberState.attachedIds = [...attachedIds]
    attachEpoch += 1
    if (!cfg.instance_ids.length) await stopVpnService()
  } catch (e: any) {
    error(`TUN fd 注入失败:${JSON.stringify(e)}`)
    await stopVpnService()
  }
}

const onVpnServiceStop = () => {
  info('VPN 服务已停止')
  const epoch = attachEpoch
  curStatus.running = false
  curStatus.target = null
  attachedIds = []
  vpnMemberState.attachedIds = []
  vpnMemberState.rejected = []
  // 系统回收 / 服务被杀时内核仍持有已被系统关闭的 fd：序列化地尽力解绑。
  // 若排队期间已有新 fd 挂载（epoch 变化），跳过解绑，避免误伤新连接。
  void enqueue(async () => {
    if (epoch !== attachEpoch) return
    try {
      await invoke('set_tun_fd', { fd: 0, instance_ids: null })
    } catch (e: any) {
      warn(`VPN 停止后解绑 TUN 失败:${JSON.stringify(e)}`)
    }
  })
}

/** 成员未就绪时排程重试（带次数上限，避免 DHCP 永不就绪时空转） */
function scheduleReconcile(reason: string) {
  if (reconcileTimer) return
  if (attempts >= RECONCILE_MAX_ATTEMPTS) {
    warn(`VPN reconcile 达到重试上限（${reason}）`)
    return
  }
  attempts += 1
  reconcileTimer = setTimeout(() => {
    reconcileTimer = null
    void requestVpnReconcile()
  }, RECONCILE_INTERVAL_MS)
}

/** 轮询等待实例进入运行态；实例带 error_msg（已启动失败）时提前返回 */
async function waitInstanceRunning(
  instanceId: string,
  timeoutMs: number
): Promise<RunningInstance | null> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    try {
      const list = await invoke<RunningInstance[]>('list_instances')
      rememberConfigFiles(list)
      const instance = list.find((item) => item.instance_id === instanceId)
      if (instance?.error_msg || instance?.running) return instance
    } catch (e: any) {
      // 实例刚启动时查询可能失败，继续等待
      warn(`查询实例状态失败:${JSON.stringify(e)}`)
    }
    await sleep(POLL_INTERVAL)
  }
  return null
}

/**
 * 归一：按当前运行实例重建共享 TUN 目标。
 * 成员未就绪（等虚拟 IP / 合并地址为空）→ 排程重试；目标与当前一致 → 直接返回。
 */
async function reconcile(gen: number) {
  if (gen !== generation) return
  let instances: RunningInstance[]
  try {
    instances = await invoke<RunningInstance[]>('list_instances')
  } catch (e: any) {
    // 查询本身失败（内核初始化中 / IPC 忙）不能就此终止归一：排程重试，否则 TUN 会停在旧目标
    warn(`查询实例列表失败:${JSON.stringify(e)}`)
    scheduleReconcile('list_instances_failed')
    return
  }
  if (gen !== generation) return
  rememberConfigFiles(instances)
  const { usable, waiting, failed } = pickReconcileMembers(instances)

  if (failed.length) {
    const now = Date.now()
    for (const [id, at] of recentStartFailures) {
      if (now - at > 60_000) recentStartFailures.delete(id)
    }
    // 启动入口刚刚已用同一文案提示过的实例，不在这里重复弹
    const visible = failed.filter(({ id }) => !recentStartFailures.has(id))
    const detail = visible.map(({ id, error: reason }) => `${labelOf(id)}: ${reason}`).join('\n')
    if (detail && detail !== memberErrorDigest) {
      memberErrorDigest = detail
      toast().error(t('newOverview.startFailAndroid') + `（${detail}）`, 6000)
    }
  }

  if (!usable.length && !waiting.length) {
    if (curStatus.running) await stopVpnService()
    return
  }
  if (waiting.length) {
    // 还有成员没拿到虚拟 IP：等 DHCP 就绪后由事件或本次重试继续
    // 若此时没有任何可挂载成员，已挂载的 TUN 必然失效（原成员已停止），
    // 必须释放，否则流量会打进无人读取的 TUN，形成无自愈黑洞
    if (!usable.length && curStatus.running) await stopVpnService()
    scheduleReconcile('wait_virtual_ip')
    return
  }

  let cfg: NativeMobileTunConfig
  try {
    cfg = await invoke<NativeMobileTunConfig>('get_mobile_tun_config', {
      instance_ids: usable
    })
  } catch (e: any) {
    warn(`合并 TUN 配置失败:${JSON.stringify(e)}`)
    scheduleReconcile('tun_config_failed')
    return
  }
  if (gen !== generation) return
  reportMembers(cfg)
  if (!cfg.addresses.length) {
    scheduleReconcile('tun_address_unavailable')
    return
  }

  const target = normalizeVpnTarget(cfg)
  const membersChanged =
    JSON.stringify([...cfg.instance_ids].sort()) !== JSON.stringify(attachedIds)
  const upToDate = curStatus.running && !membersChanged && vpnTargetsEqual(curStatus.target, target)
  if (upToDate) {
    attempts = 0
    return
  }

  attempts = 0
  if (curStatus.running) await stopVpnService()
  if (gen !== generation) return
  startingIds = [...cfg.instance_ids]
  try {
    await startVpnService(target)
    store().triggerPageRefresh()
  } catch (e: any) {
    const msg = typeof e === 'string' ? e : (e?.message ?? JSON.stringify(e))
    warn(`VPN 接管失败:${msg}`)
    toast().info(t('newOverview.androidVpnNotAttached'), 6000)
    await stopVpnService()
  } finally {
    startingIds = undefined
  }
}

/** reconcile 串行队列：并发触发（事件 + 轮询）不会交叉执行 */
function enqueue(task: () => Promise<void>): Promise<void> {
  const run = queue.catch(() => {}).then(task)
  queue = run.catch((e) => warn(`VPN reconcile 失败:${JSON.stringify(e)}`))
  // 返回已吞掉异常的链：调用方 `void requestVpnReconcile()` 不会留下未处理拒绝
  return queue
}

/** 触发一次 reconcile（DHCP / 代理网段事件、启动与停止流程用） */
export function requestVpnReconcile(): Promise<void> {
  const gen = ++generation
  clearTimer()
  return enqueue(() => reconcile(gen))
}

// ---------- 对外主入口 ----------

/** 注册插件事件与内核事件监听（幂等，应用启动时调用） */
export const registerMobileVpnListeners = (): Promise<void> => {
  if (!listenersPromise) {
    listenersPromise = registerListenersOnce().catch(async (e) => {
      // 注册失败允许下次重试，否则一次 IPC 抖动就让监听永久缺失；
      // 先回收已注册的部分，避免重试时同一事件被监听两遍
      await releaseMobileVpnListeners()
      listenersPromise = null
      throw e
    })
  }
  return listenersPromise
}

/** 回收已注册的监听（失败清理与可选 teardown 共用） */
async function releaseMobileVpnListeners() {
  for (const listener of pluginListeners.splice(0)) {
    try {
      await listener.unregister()
    } catch {
      // 回收失败不影响重试
    }
  }
  for (const unlisten of eventUnlisteners.splice(0)) {
    try {
      unlisten()
    } catch {
      // 同上
    }
  }
}

/** 真正的注册逻辑：并发调用共享 listenersPromise，不会重复监听 */
async function registerListenersOnce() {
  pluginListeners.push(
    await addPluginListener('vpnservice', 'vpn_service_start', onVpnServiceStart)
  )
  pluginListeners.push(await addPluginListener('vpnservice', 'vpn_service_stop', onVpnServiceStop))
  // 虚拟 IP 变化 / 代理网段变化：重新归一共享 TUN 目标
  eventUnlisteners.push(await listen<string>('dhcp_ip_changed', () => void requestVpnReconcile()))
  eventUnlisteners.push(
    await listen<string>('proxy_cidrs_updated', () => void requestVpnReconcile())
  )
  // IPv6 / 公网地址变化与内核事件丢弃后的兜底归一
  eventUnlisteners.push(
    await listen<string>('vpn_members_changed', () => void requestVpnReconcile())
  )
}

/**
 * 启动配置（Android 多实例模型：不再自动停止其他实例）
 * 1. 启动内核实例——实例进入运行态即视为启动成功
 * 2. 共享 TUN 归一转后台（等虚拟 IP / 合并地址，DHCP 未就绪时持续重试，不误报启动失败）
 */
export const startMobileVpn = async (configFileName: string): Promise<StartMobileVpnResult> => {
  await registerMobileVpnListeners()
  generation += 1 // 取消进行中的 reconcile
  const instanceId = await invoke<string>('start_instance', { config_file: configFileName })
  info(`内核实例已启动:${instanceId}`)

  // 等待实例进入运行态：失败时快速给出真实错误，成功则立即反馈（虚拟 IP 转后台等待）
  const instance = await waitInstanceRunning(instanceId, INSTANCE_READY_TIMEOUT_MS)
  if (instance?.error_msg) {
    // 启动入口会立即弹错误；reconcile 的失败摘要短时间内不再重复同一实例
    recentStartFailures.set(instanceId, Date.now())
    throw new Error(instance.error_msg)
  }
  if (!instance) warn(`实例在 ${INSTANCE_READY_TIMEOUT_MS / 1000}s 内未进入运行态，转为后台等待`)

  void requestVpnReconcile()
  return { instanceId, vpnStarted: false }
}

/**
 * 停止配置（按文件名定位实例）；不传文件名时停止全部。
 */
export const stopMobileVpn = async (configFileName?: string): Promise<boolean> => {
  generation += 1
  clearTimer()
  try {
    if (configFileName) {
      // 只摘掉该配置对应实例：共享 TUN 的其余成员由随后的 reconcile 重建
      // 调用方可能传不带扩展名的配置名（RunningItem.configFileName），这里两种写法都认
      const exact = configFileName.endsWith('.toml') ? configFileName : `${configFileName}.toml`
      const list = await invoke<RunningInstance[]>('list_instances')
      rememberConfigFiles(list)
      const matches = list.filter(
        (i) => i.config_file === configFileName || i.config_file === exact
      )
      // 失败残留的 Stopped 条目与真正运行的实例可能同名（同配置重试后旧条目未清），
      // 优先停运行中的那个，避免被死条目挡住导致停不掉
      const target = matches.find((i) => i.running) ?? matches[0]
      if (target) await invoke('stop_instance', { instance_id: target.instance_id })
    } else {
      await stopVpnService()
      await invoke('stop_instance', {})
    }
    info(configFileName ? `内核实例已停止:${configFileName}` : '全部内核实例已停止')
    void requestVpnReconcile()
    return true
  } catch (e: any) {
    warn(`停止配置失败:${JSON.stringify(e)}`)
    return false
  }
}

/** 同步 VPN 运行状态（应用启动 / 回到前台时调用） */
export const syncMobileVpnStatus = async () => {
  try {
    const status: any = await invoke('vpn_status')
    curStatus.running = status?.running ?? false
    if (status?.ipv4Addrs?.length) {
      // 原生侧只回地址集合：成员按已挂载集合补齐，随后由 reconcile 校正
      curStatus.target = normalizeVpnTarget({
        instance_ids: attachedIds,
        addresses: status.ipv4Addrs,
        routes: status.routes ?? [],
        dns: status.dns ?? null
      })
    }
  } catch (e: any) {
    warn(`同步 VPN 状态失败:${JSON.stringify(e)}`)
  }
  void requestVpnReconcile()
}
