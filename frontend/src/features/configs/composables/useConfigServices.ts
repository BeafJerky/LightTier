/**
 * Windows 服务面板：服务状态缓存、安装/启停/卸载与安装前兼容性确认。
 * Android 无服务模型，面板整体隐藏，状态检测直接跳过。
 */
import { computed, reactive, ref, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { ServiceInstallConfig } from '@/entities/config/formTypes'
import { PREFIX_SVC } from '@/shared/constants/easytier'
import { useEasyTierStore } from '@/shared/store/easytier'
import { useMockData } from '@/shared/platform/mockData'
import { resolveServiceStatuses, clearServiceStatusCache } from '@/shared/lib/serviceStatusCache'
import { useRunningListSync } from '@/shared/composables/useRunningListSync'
import { useConfigCompatCheck } from '@/shared/composables/useConfigCompatCheck'
import * as coreApi from '@/shared/platform/coreApi'
import * as systemOps from '@/shared/platform/systemOps'
import { isTauri } from '@tauri-apps/api/core'

interface UseConfigServicesOptions {
  selectedConfig: Ref<RunningItem | null>
  confirm: (title: string, message: string) => Promise<boolean>
  isAndroidPlatform: boolean
}

// 服务状态缓存按 scope 存于 shared/lib：跨页面挂载复用，避免每次进入配置页重跑全部服务查询
const SERVICE_STATUS_SCOPE = 'config'

export function useConfigServices(options: UseConfigServicesOptions) {
  const { selectedConfig, isAndroidPlatform } = options
  const easyTierStore = useEasyTierStore()
  const { t } = useI18n()
  const {
    checkService,
    installService,
    uninstallService,
    startService,
    stopService,
    forceCleanupService
  } = useMockData()
  const { updateRunningList } = useRunningListSync()
  const { getCompatIssues } = useConfigCompatCheck()

  const svcDialogVisible = ref(false)
  const svcConfigName = ref('')
  const diagnosticsVisible = ref(false)
  const diagnosticsServiceName = ref('')
  const serviceStatusMap = ref<Map<string, string>>(new Map())
  const serviceManagerMap = ref<Map<string, 'nssm' | 'official' | 'none' | 'unknown'>>(new Map())
  // 冲突切换进度弹窗：停手动实例 → 启动服务 → 等待运行
  const serviceSwitch = reactive({
    visible: false,
    title: '',
    step: '',
    error: '',
    running: false
  })

  let progressStartedAt = 0

  const beginServiceProgress = (titleKey: string, stepKey: string) => {
    progressStartedAt = Date.now()
    serviceSwitch.title = t(titleKey)
    serviceSwitch.step = t(stepKey)
    serviceSwitch.error = ''
    serviceSwitch.running = true
    serviceSwitch.visible = true
  }

  const finishServiceProgress = (doneKey: string) => {
    // 快操作也保证进度弹窗至少可见约 1.3 秒，避免“点完没反馈”
    const remaining = Math.max(0, 600 - (Date.now() - progressStartedAt))
    window.setTimeout(() => {
      serviceSwitch.step = t(doneKey)
      serviceSwitch.running = false
      window.setTimeout(() => {
        serviceSwitch.visible = false
      }, 700)
    }, remaining)
  }

  const failServiceProgress = (errorKey: string, detail?: string | null) => {
    const base = t(errorKey)
    // 透出后端错误明细（如有），避免只剩笼统的“失败”
    serviceSwitch.error = detail ? `${base}：${detail}` : base
    serviceSwitch.running = false
  }

  const showServiceProgressError = (titleKey: string, errorKey: string) => {
    serviceSwitch.title = t(titleKey)
    serviceSwitch.step = ''
    serviceSwitch.error = t(errorKey)
    serviceSwitch.running = false
    serviceSwitch.visible = true
  }

  const currentServiceStatus = computed(() => {
    if (!selectedConfig.value) return ''
    // 未返回结果前保持空串（UI 显示“检测中”），不能默认成“未安装”误导用户去重复安装
    return serviceStatusMap.value.get(selectedConfig.value.configFileName) || ''
  })

  const currentServiceManager = computed(() => {
    if (!selectedConfig.value) return ''
    return serviceManagerMap.value.get(selectedConfig.value.configFileName) || ''
  })

  const detectServiceManager = async (
    configName: string
  ): Promise<'nssm' | 'official' | 'none' | 'unknown'> => {
    if (!isTauri()) return 'none'
    try {
      const { detectServiceInstallMethod } = await import('@/shared/platform/shellUtil')
      return await detectServiceInstallMethod(PREFIX_SVC + configName)
    } catch {
      return 'unknown'
    }
  }

  // 将 useMockData 返回的原始状态 key 映射为国际化字符串
  const mapServiceStatus = (key: string): string => {
    switch (key) {
      case 'running':
        return t('newCommon.running')
      case 'starting':
        return t('newCommon.starting')
      case 'stopped':
        return t('newConfig.stoppedStatus')
      case 'stopping':
        return t('newCommon.stopping')
      case 'paused':
        return t('newCommon.paused')
      case 'notInstalled':
        return t('newConfig.notInstalled')
      case 'unknown':
        return t('newSettings.unknown')
      default:
        // 未知状态归一到“未知”文案，避免把内部 key 直接展示给用户
        return t('newSettings.unknown')
    }
  }

  const formatCompatIssues = (
    issues: { code: string; params?: Record<string, unknown> }[]
  ): string => issues.map((i) => t(`coreCompat.${i.code}`, i.params || {})).join('\n')

  const applyServiceStatus = (configFileName: string, status: string) => {
    serviceStatusMap.value.set(configFileName, status)
  }

  const loadServiceStatus = async (configFileName: string, force = false) => {
    // Windows 服务专属能力；Android 无此模型（服务面板整体隐藏）
    if (isAndroidPlatform) return
    // 检测失败由 resolveServiceStatuses 回传 unknown 且不写缓存：
    // 不能伪装成“未安装”，unknown 会同时阻止删除，避免遗留孤儿服务
    await resolveServiceStatuses(
      SERVICE_STATUS_SCOPE,
      [configFileName],
      checkService,
      applyServiceStatus,
      { force }
    )
    const manager = await detectServiceManager(configFileName)
    serviceManagerMap.value.set(configFileName, manager)
  }

  // 手动重新检测：忽略 TTL 缓存，用于“未知/启动中/停止中”状态恢复
  const refreshServiceStatus = async () => {
    if (!selectedConfig.value) return
    const name = selectedConfig.value.configFileName
    // 先回到“检测中”，避免点击后长时间仍显示旧的未知状态
    serviceStatusMap.value.delete(name)
    await loadServiceStatus(name, true)
  }

  // 列表加载后刷新全部服务状态：优先回传 TTL 缓存，缺失项限流并发检测，不阻塞列表渲染
  const refreshServiceStatuses = () => {
    if (isAndroidPlatform) return
    void resolveServiceStatuses(
      SERVICE_STATUS_SCOPE,
      easyTierStore.configList.map((c) => c.configFileName),
      checkService,
      applyServiceStatus
    )
  }

  // 打开服务安装弹窗（选择 nssm / 官方服务等安装方式）
  const openServiceDialog = () => {
    if (!selectedConfig.value) return
    svcConfigName.value = selectedConfig.value.configFileName
    svcDialogVisible.value = true
  }

  // 打开服务诊断：只读 NSSM 事件日志与启动器日志，不修改 SCM 配置
  const openServiceDiagnostics = () => {
    if (!selectedConfig.value) return
    diagnosticsServiceName.value = PREFIX_SVC + selectedConfig.value.configFileName
    diagnosticsVisible.value = true
  }

  // 服务安装完成回调：安装后刷新该配置的服务状态
  const handleServiceInstalled = async (
    configName: string,
    serviceOptions: ServiceInstallConfig
  ) => {
    try {
      // 服务会以当前内核启动该配置：存在版本错误时先提示，避免装完即失败
      const errors = (await getCompatIssues(`${configName}.toml`)).filter(
        (i) => i.level === 'error'
      )
      if (errors.length) {
        const confirmed = await options.confirm(
          t('newConfig.compatBlockTitle'),
          t('newConfig.compatBlockMsg', {
            name: configName,
            issues: formatCompatIssues(errors)
          })
        )
        if (!confirmed) return
      }
      // 安装方式参数随当前内核版本适配（v2.7.0+ 使用 --core-args），避免重复探测
      beginServiceProgress('newConfig.svcProgressInstallTitle', 'newConfig.svcProgressInstallStep')
      const ok = await installService(configName, {
        ...serviceOptions,
        coreVersion: easyTierStore.detectedCoreVersion
      })
      await loadServiceStatus(configName, true)
      if (ok) {
        serviceManagerMap.value.set(
          configName,
          serviceOptions.installMethod === 'official' ? 'official' : 'nssm'
        )
        finishServiceProgress('newConfig.svcProgressInstallDone')
      } else {
        failServiceProgress('newConfig.svcProgressInstallFailed')
      }
    } catch {
      failServiceProgress('newConfig.svcProgressInstallFailed')
    }
  }

  // 运行实例以 runtime 快照为准（带 serviceName）；runtime 不可用时回退旧进程扫描
  const loadLiveInstances = async (configName: string): Promise<RunningItem[]> => {
    if (isTauri()) {
      try {
        const { useRuntimeStore } = await import('@/shared/store/runtime')
        const runtime = useRuntimeStore()
        if (await runtime.init()) {
          await runtime.refresh()
          return runtime.toRunningList().filter((r) => r.configFileName === configName)
        }
      } catch {
        // 回退旧扫描
      }
    }
    return coreApi.getRunningList([configName])
  }

  // 等待手动实例退出（用于冲突切换，最多 5 秒）
  const waitManualInstanceExit = async (configName: string): Promise<boolean> => {
    const deadline = Date.now() + 5000
    while (Date.now() < deadline) {
      let list: RunningItem[]
      try {
        list = await loadLiveInstances(configName)
      } catch {
        return false
      }
      if (!list.some((r) => !r.serviceName)) return true
      await new Promise((resolve) => setTimeout(resolve, 250))
    }
    return false
  }

  // 等待服务进入运行中（启动命令超时后继续等待真实状态）
  const waitServiceRunning = async (configName: string, timeoutMs = 20000): Promise<boolean> => {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 1000))
      await loadServiceStatus(configName, true)
      if (currentServiceStatus.value === 'running') return true
      if (currentServiceStatus.value !== 'starting' && currentServiceStatus.value !== 'stopping') {
        return false
      }
    }
    return false
  }

  // 等待 runtime 确认服务托管实例已运行（SCM RUNNING 只代表宿主进程，不代表内核已起）
  const waitServiceKernel = async (configName: string, timeoutMs = 30000): Promise<boolean> => {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      try {
        const list = await loadLiveInstances(configName)
        if (list.some((r) => r.configFileName === configName && r.serviceName)) return true
      } catch {
        // 扫描失败继续重试，直到超时
      }
      await new Promise((resolve) => setTimeout(resolve, 1000))
    }
    return false
  }

  // 启动 Windows 服务；存在同配置手动实例时先确认并停止，全程显示进度
  const handleStartService = async () => {
    if (!selectedConfig.value) return
    const configName = selectedConfig.value.configFileName
    // 预检以实时进程扫描为准，避免 runningList 投影尚未刷新时漏掉手动实例
    let manual: RunningItem | undefined
    if (isTauri()) {
      try {
        const fresh = await loadLiveInstances(configName)
        manual = fresh.find((r) => !r.serviceName)
      } catch {
        manual = easyTierStore.runningList.find(
          (r) => r.configFileName === configName && !r.serviceName
        )
      }
    }
    if (manual) {
      const confirmed = await options.confirm(
        t('newConfig.serviceConflictTitle'),
        t('newConfig.serviceConflictMsg', { name: configName })
      )
      if (!confirmed) return
      beginServiceProgress('newConfig.svcProgressTitle', 'newConfig.svcProgressStopping')
      let stopped: boolean
      try {
        stopped = await coreApi.stopConfig(manual)
      } catch {
        stopped = false
      }
      if (!stopped) {
        failServiceProgress('newConfig.svcProgressFailed')
        return
      }
      easyTierStore.removeRunningList(configName)
      await updateRunningList({ force: true })
      serviceSwitch.step = t('newConfig.svcProgressWaitingManual')
      if (!(await waitManualInstanceExit(configName))) {
        failServiceProgress('newConfig.svcProgressFailed')
        return
      }
    } else {
      beginServiceProgress('newConfig.svcProgressStartTitle', 'newConfig.svcProgressStarting')
    }

    let ok: boolean
    try {
      ok = await startService(configName)
    } catch {
      ok = false
    }
    await loadServiceStatus(configName, true)
    if (!ok && currentServiceStatus.value === 'starting') {
      ok = await waitServiceRunning(configName)
    }
    if (ok) {
      serviceSwitch.step = t('newConfig.svcProgressWaitingKernel')
      ok = await waitServiceKernel(configName)
    }
    if (ok) {
      finishServiceProgress('newConfig.svcProgressRunning')
    } else {
      failServiceProgress('newConfig.svcProgressFailed')
    }
    // 服务启停会改变内核运行状态：强制重扫，避免等待后端扫描周期
    await updateRunningList({ force: true })
  }

  // 强制结束无响应的 NSSM 宿主并刷新状态；返回清理结果与错误明细
  const forceCleanupAndRefresh = async (configName: string) => {
    let result: Awaited<ReturnType<typeof forceCleanupService>> | null = null
    let error: string | null = null
    try {
      result = await forceCleanupService(configName)
    } catch (caught) {
      error = caught instanceof Error ? caught.message : String(caught)
    }
    await loadServiceStatus(configName, true)
    if (result?.removed) applyServiceStatus(configName, 'notInstalled')
    return { result, error }
  }

  const forceCleanupDone = (result: { removed: boolean; state: string } | null): boolean =>
    !!result && (result.removed || result.state === 'stopped' || result.state === 'missing')

  // 手动强制清理：结束卡住的 NSSM 宿主，让 SCM 完成停止/删除
  const handleForceCleanup = async () => {
    if (!selectedConfig.value) return
    const configName = selectedConfig.value.configFileName
    const confirmed = await options.confirm(
      t('newConfig.forceCleanupTitle'),
      t('newConfig.forceCleanupMsg')
    )
    if (!confirmed) return
    beginServiceProgress('newConfig.forceCleanupTitle', 'newConfig.forceCleanupStep')
    const { result, error } = await forceCleanupAndRefresh(configName)
    if (forceCleanupDone(result)) {
      if (result?.removed) {
        clearServiceStatusCache(SERVICE_STATUS_SCOPE, configName)
        serviceManagerMap.value.set(configName, 'none')
      }
      finishServiceProgress('newConfig.forceCleanupDone')
    } else {
      failServiceProgress('newConfig.forceCleanupFailed', error)
    }
    await updateRunningList({ force: true })
  }

  // 停止 Windows 服务（停止后提示内核已断开）
  const handleStopService = async () => {
    if (!selectedConfig.value) return
    const configName = selectedConfig.value.configFileName
    beginServiceProgress('newConfig.svcProgressStopTitle', 'newConfig.svcProgressStopStep')
    let ok: boolean
    try {
      ok = await stopService(configName)
    } catch {
      ok = false
    }
    await loadServiceStatus(configName, true)
    if (!ok && currentServiceStatus.value === 'stopping') {
      let cleanupError: string | null = null
      if (easyTierStore.autoForceCleanupStuckService) {
        serviceSwitch.step = t('newConfig.autoForceCleanupStep')
        const cleaned = await forceCleanupAndRefresh(configName)
        cleanupError = cleaned.error
        if (forceCleanupDone(cleaned.result)) {
          if (cleaned.result?.removed) {
            clearServiceStatusCache(SERVICE_STATUS_SCOPE, configName)
            serviceManagerMap.value.set(configName, 'none')
          }
          ok = true
        }
      }
      if (!ok) {
        failServiceProgress('newConfig.svcProgressStopPending', cleanupError)
        await updateRunningList({ force: true })
        return
      }
    }
    if (ok) {
      finishServiceProgress('newConfig.svcProgressStopDone')
    } else {
      failServiceProgress('newConfig.svcProgressStopFailed')
    }
    // 服务启停会改变内核运行状态：强制重扫，避免等待后端扫描周期
    await updateRunningList({ force: true })
  }

  // 卸载 Windows 服务（二次确认后执行）；状态未知时走显式清理通道
  const handleUninstallService = async () => {
    if (!selectedConfig.value) return
    const configName = selectedConfig.value.configFileName
    const unknown = currentServiceStatus.value === 'unknown'
    const transitioning =
      currentServiceStatus.value === 'starting' || currentServiceStatus.value === 'stopping'
    const ok = await options.confirm(
      t(unknown ? 'newConfig.cleanupServiceTitle' : 'newConfig.uninstallTitle'),
      t(unknown ? 'newConfig.cleanupServiceMsg' : 'newConfig.uninstallMsg', {
        name: configName
      })
    )
    if (!ok) return
    beginServiceProgress(
      'newConfig.svcProgressUninstallTitle',
      'newConfig.svcProgressUninstallStep'
    )
    try {
      const result = await uninstallService(
        configName,
        unknown || transitioning ? { force: true } : undefined
      )
      if (result) {
        // 卸载成功后立即落定，避免状态查询仍失败时回退成“未知”
        applyServiceStatus(configName, 'notInstalled')
        clearServiceStatusCache(SERVICE_STATUS_SCOPE, configName)
        serviceManagerMap.value.set(configName, 'none')
        finishServiceProgress('newConfig.svcProgressUninstallDone')
        await updateRunningList({ force: true })
      } else {
        // 卸载卡住：服务通常已被标记删除，仅剩无响应的 NSSM 宿主
        let cleanupError: string | null = null
        if (
          easyTierStore.autoForceCleanupStuckService &&
          (currentServiceStatus.value === 'stopping' ||
            currentServiceStatus.value === 'starting' ||
            currentServiceStatus.value === 'unknown')
        ) {
          serviceSwitch.step = t('newConfig.autoForceCleanupStep')
          const cleaned = await forceCleanupAndRefresh(configName)
          cleanupError = cleaned.error
          if (forceCleanupDone(cleaned.result)) {
            applyServiceStatus(configName, 'notInstalled')
            clearServiceStatusCache(SERVICE_STATUS_SCOPE, configName)
            serviceManagerMap.value.set(configName, 'none')
            finishServiceProgress('newConfig.svcProgressUninstallDone')
            await updateRunningList({ force: true })
            return
          }
        }
        failServiceProgress('newConfig.svcProgressUninstallFailed', cleanupError)
        await loadServiceStatus(configName, true)
      }
    } catch {
      failServiceProgress('newConfig.svcProgressUninstallFailed')
    }
  }

  // 存量 NSSM 服务迁移到官方 CLI 原生 SCM
  const handleMigrateToOfficial = async () => {
    if (!selectedConfig.value) return
    const configName = selectedConfig.value.configFileName
    const serviceName = PREFIX_SVC + configName
    const manager = await detectServiceManager(configName)
    if (manager !== 'nssm') {
      showServiceProgressError('newConfig.migrateTitle', 'newConfig.migrateFailed')
      return
    }
    const status = currentServiceStatus.value
    if (status === 'starting' || status === 'stopping' || status === 'unknown') {
      showServiceProgressError('newConfig.migrateTitle', 'newConfig.migrateBusy')
      return
    }

    const readNssm = async (key: string): Promise<string> => {
      try {
        const result = await systemOps.runNssmCommand(['get', serviceName, key])
        return typeof result === 'string' ? result.trim() : ''
      } catch {
        return ''
      }
    }
    const [displayName, description, startMode, objectName] = await Promise.all([
      readNssm('DisplayName'),
      readNssm('Description'),
      readNssm('Start'),
      readNssm('ObjectName')
    ])
    if (objectName && !objectName.toLowerCase().includes('localsystem')) {
      showServiceProgressError('newConfig.migrateTitle', 'newConfig.migrateCustomAccount')
      return
    }

    const wasRunning = status === 'running' || status === 'paused'
    const enableAutostart = startMode ? startMode.toUpperCase().includes('AUTO') : true
    const confirmed = await options.confirm(t('newConfig.migrateTitle'), t('newConfig.migrateMsg'))
    if (!confirmed) return

    beginServiceProgress('newConfig.migrateTitle', 'newConfig.migrateStopping')
    if (wasRunning) {
      const stopped = await stopService(configName).catch(() => false)
      await loadServiceStatus(configName, true)
      if (!stopped || currentServiceStatus.value === 'stopping') {
        failServiceProgress('newConfig.migrateStopStuck')
        return
      }
    }

    serviceSwitch.step = t('newConfig.migrateUninstalling')
    const uninstalled = await uninstallService(configName).catch(() => false)
    if (!uninstalled) {
      failServiceProgress('newConfig.migrateFailed')
      await loadServiceStatus(configName, true)
      return
    }
    serviceManagerMap.value.set(configName, 'none')

    serviceSwitch.step = t('newConfig.migrateInstalling')
    const installed = await installService(configName, {
      installMethod: 'official',
      displayName: displayName || undefined,
      description: description || undefined,
      enableAutostart,
      username: '',
      password: '',
      coreVersion: easyTierStore.detectedCoreVersion
    }).catch(() => false)
    if (!installed) {
      // 官方安装失败时原 NSSM 已在上面卸载，明确告知用户需重新安装
      failServiceProgress('newConfig.migrateInstallFailedRemoved')
      await loadServiceStatus(configName, true)
      return
    }
    serviceManagerMap.value.set(configName, 'official')
    await loadServiceStatus(configName, true)

    if (wasRunning) {
      serviceSwitch.step = t('newConfig.migrateStarting')
      let started = await startService(configName).catch(() => false)
      await loadServiceStatus(configName, true)
      if (!started && currentServiceStatus.value === 'starting') {
        started = await waitServiceRunning(configName)
      }
      if (started) started = await waitServiceKernel(configName)
      if (!started) {
        // 官方服务已装但没起来；原 NSSM 已被移除，提示重试启动或看诊断
        failServiceProgress('newConfig.migrateStartFailed')
        await updateRunningList({ force: true })
        return
      }
    }
    finishServiceProgress('newConfig.migrateDone')
    await updateRunningList({ force: true })
  }

  return {
    svcDialogVisible,
    svcConfigName,
    diagnosticsVisible,
    diagnosticsServiceName,
    serviceStatusMap,
    currentServiceStatus,
    currentServiceManager,
    serviceSwitch,
    mapServiceStatus,
    loadServiceStatus,
    refreshServiceStatus,
    refreshServiceStatuses,
    openServiceDialog,
    openServiceDiagnostics,
    handleServiceInstalled,
    handleStartService,
    handleStopService,
    handleUninstallService,
    handleForceCleanup,
    handleMigrateToOfficial
  }
}
