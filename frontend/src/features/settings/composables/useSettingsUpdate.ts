/**
 * 关于页：应用版本、检查更新（5.11）与应用内更新下载安装。
 *
 * 检查更新按 GitHub Release 列表比对，默认只认正式版；应用内更新按同一加速源
 * 把安装包下载到 resource/update，完成后一键拉起安装器（Rust 侧复制到临时目录再启动，
 * 避免安装器覆盖运行中的自身被文件锁挡住）。浏览器预览走新标签页下载，Android 不展示。
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useCreamToast } from '@/shared/ui/useCreamToast'
import { useEasyTierStore } from '@/shared/store/easytier'
import {
  ManagerReleaseFetchError,
  type ManagerReleaseFailureKind
} from '@/shared/store/easytier/remote'
import { useIslandStore } from '@/shared/store/island'
import { pickLatestManagerRelease } from '@/shared/lib/releaseUtil'
import type { useMirrorProbe } from '@/shared/composables/useMirrorProbe'
import { MIRROR_SOURCE_KEY } from '@/shared/composables/useMirrorProbe'
import { downloadFile, listFiles, readFileContent } from '@/shared/platform/fileUtil'
import { formatBytes } from '@/shared/lib/monitorFormat'
import { getAppVersion, getOsType, compareVersions } from '@/shared/platform/sysUtil'
import {
  UPDATE_PATH,
  MANAGER_REPO_URL,
  MANAGER_INFO_MIRROR_URL,
  getMirrorUrl
} from '@/shared/constants/easytier'
import {
  pickManagerInstaller,
  verifyManagerPackage,
  type ReleaseAsset
} from '@/shared/platform/updateUtil'
import { invoke, isTauri as isTauriRuntime } from '@tauri-apps/api/core'
import { saveWindowState, StateFlags } from '@tauri-apps/plugin-window-state'
import pkg from '../../../../../package.json'
import type { SettingsConfirm } from './settingsTypes'

/** 检查更新入口开关：GitHub Release 已发布，入口开放 */
export const UPDATE_CHECK_ENABLED = true

/** Rust 侧“只有单个镜像可核验”的信号前缀，与 crates/desktop/src/update.rs 保持一致 */
const SINGLE_SOURCE_CONFIRM_PREFIX = 'NEED_SINGLE_SOURCE_CONFIRM|'

interface SettingsUpdateOptions {
  confirm: SettingsConfirm
  mirror: ReturnType<typeof useMirrorProbe>
  isDesktopRuntime: boolean
  isAndroidPlatform: boolean
}

type AndroidInstallStatus =
  | 'started'
  | 'permission'
  | 'missing'
  | 'invalid'
  | 'error'
  | 'unavailable'

declare global {
  interface Window {
    /** MainActivity 注入的系统安装器桥（仅 Android） */
    LTAndroidInstaller?: { installApk: (fileName: string) => string }
  }
}

export function useSettingsUpdate(options: SettingsUpdateOptions) {
  const { confirm, mirror, isDesktopRuntime, isAndroidPlatform } = options
  const store = useEasyTierStore()
  const island = useIslandStore()
  const toast = useCreamToast()
  const { t } = useI18n()
  const { probing: mirrorProbing, downloadFromMirrors } = mirror

  // 应用版本：getAppVersion() 为权威值，浏览器预览回退构建期版本号
  const appVersion = ref('...')
  const loadAppVersion = async () => {
    try {
      appVersion.value = await getAppVersion()
    } catch {
      // 浏览器预览无 Tauri IPC：回退构建期版本号，让“检查更新”在 Mock 下也能判出更新
      appVersion.value = pkg.version
    }
  }

  // 关于：检查更新（5.11，版本基准用 getAppVersion() 权威值）
  // 三态：有更新（版本号 + 前往下载）/ 已是最新 / 请求失败或空列表（错误提示，重试按钮复用检查按钮）
  const checkingUpdate = ref(false)
  const updateCheckError = ref(false)
  const updateCheckHintKind = ref<ManagerReleaseFailureKind | ''>('')
  const updateCheckHintStatus = ref<number | null>(null)
  // 提示分两行：第一行说清失败发生在哪（哪几跳没通/被谁拦），第二行给用户可执行的动作
  const UPDATE_CHECK_REASON_KEYS: Record<ManagerReleaseFailureKind | '', string> = {
    timeout: 'newSettings.checkUpdateFailTimeout',
    rateLimit: 'newSettings.checkUpdateFailRateLimit',
    http: 'newSettings.checkUpdateFailHttp',
    network: 'newSettings.checkUpdateFailNetwork',
    invalid: 'newSettings.checkUpdateFailInvalid',
    '': 'newSettings.checkUpdateFailGeneric'
  }
  const UPDATE_CHECK_ADVICE_KEYS: Record<ManagerReleaseFailureKind | '', string> = {
    timeout: 'newSettings.checkUpdateFailAdviceNetwork',
    rateLimit: 'newSettings.checkUpdateFailAdviceRateLimit',
    http: 'newSettings.checkUpdateFailAdviceHttp',
    network: 'newSettings.checkUpdateFailAdviceNetwork',
    invalid: 'newSettings.checkUpdateFailAdviceInvalid',
    '': 'newSettings.checkUpdateFailAdviceGeneric'
  }
  const updateCheckHint = computed(() => {
    if (!updateCheckError.value) return ''
    if (updateCheckHintKind.value === 'http' && updateCheckHintStatus.value)
      return t('newSettings.checkUpdateFailHttp', { status: updateCheckHintStatus.value })
    return t(UPDATE_CHECK_REASON_KEYS[updateCheckHintKind.value])
  })
  const updateCheckAdvice = computed(() =>
    updateCheckError.value ? t(UPDATE_CHECK_ADVICE_KEYS[updateCheckHintKind.value]) : ''
  )
  const resetUpdateCheckHint = () => {
    updateCheckHintKind.value = ''
    updateCheckHintStatus.value = null
  }
  const latestManagerVersion = ref('')
  const hasManagerUpdate = computed(() => {
    if (
      updateCheckError.value ||
      !latestManagerVersion.value ||
      !appVersion.value ||
      appVersion.value === '...' ||
      appVersion.value === t('newSettings.unknown')
    )
      return false
    return compareVersions(latestManagerVersion.value, appVersion.value) > 0
  })
  const updateDesc = computed(() => {
    if (updateCheckError.value) return t('newSettings.checkUpdateFail')
    if (hasManagerUpdate.value)
      return t('newSettings.updateAvailable', { version: latestManagerVersion.value })
    if (latestManagerVersion.value) return t('newSettings.upToDateDesc')
    return t('newSettings.checkUpdateDesc')
  })

  // 切换更新通道：清掉上次结果，避免“只更新稳定版”下仍显示 nightly 版本号
  const handleUpdateStableOnlyToggle = (value: boolean) => {
    store.updateStableOnly = value
    latestManagerVersion.value = ''
    updateCheckError.value = false
    resetUpdateCheckHint()
    // 切换通道后让灵动岛的 24h 缓存一并失效，避免旧通道结果继续提示
    island.invalidateManagerUpdate()
    island.dismissSource('update:manager')
    resetManagerUpdateState()
  }

  const handleCheckUpdate = async () => {
    checkingUpdate.value = true
    updateCheckError.value = false
    resetUpdateCheckHint()
    // 每次重新检查都丢弃上一次的资产与下载状态，避免拿旧版本的包安装
    resetManagerUpdateState()
    const generation = managerUpdateGeneration
    const islandGeneration = island.beginManagerUpdateCheck()
    const isCurrent = () =>
      generation === managerUpdateGeneration && island.isManagerUpdateCheckCurrent(islandGeneration)
    try {
      const data = await store.refreshManagerReleaseInfo()
      if (!isCurrent()) return
      // 空列表是接口异常，不能误报“已是最新”
      if (!Array.isArray(data) || data.length === 0) throw new Error('empty release list')
      // 默认只认正式版：nightly 等预发布只在该开关关闭时参与比较
      const latest = pickLatestManagerRelease(data, store.updateStableOnly)
      if (!latest) {
        latestManagerVersion.value = ''
        island.absorbManagerRelease('')
        island.dismissSource('update:manager')
        toast.success(t('newSettings.upToDate'))
        return
      }
      const latestVersion = latest.tag_name || ''
      if (!latestVersion) throw new Error('missing tag_name')
      latestManagerVersion.value = latestVersion
      island.absorbManagerRelease(latestVersion)
      latestManagerAssets.value = Array.isArray(latest.assets) ? latest.assets : null
      if (hasManagerUpdate.value) {
        // 手动检查由 toast 给出即时结果，岛上只补角标；后台发现更新时才主动展开
        island.notify({
          type: 'update',
          title: t('newIsland.managerUpdate', { version: latestVersion }),
          detail: t('newIsland.managerUpdateDesc'),
          sourceKey: 'update:manager',
          action: { kind: 'open-settings', tab: 'about' },
          quiet: true
        })
        island.markManagerUpdatePresented(latestVersion)
        toast.info(t('newSettings.updateAvailable', { version: latestManagerVersion.value }))
        // 应用目录里已有同版本安装包时直接进入“立即安装”，不必重复下载
        void restoreManagerUpdatePackage(generation)
      } else {
        island.dismissSource('update:manager')
        toast.success(t('newSettings.upToDate'))
      }
    } catch (e) {
      if (!isCurrent()) return
      console.error('检查更新失败:', e)
      latestManagerVersion.value = ''
      updateCheckError.value = true
      if (e instanceof ManagerReleaseFetchError) {
        updateCheckHintKind.value = e.kind
        updateCheckHintStatus.value = e.status ?? null
      }
      toast.error(t('newSettings.checkUpdateFail'))
    } finally {
      island.finishManagerUpdateCheck(islandGeneration)
      if (generation === managerUpdateGeneration) checkingUpdate.value = false
    }
  }

  // 安卓 WebView 不处理 target="_blank" 的新窗口请求，链接必须经 plugin-shell 走系统浏览器
  const openExternalLink = async (url: string) => {
    // 浏览器预览没有 plugin-shell：直接用新标签页打开，避免静默失败
    if (!isTauriRuntime()) {
      window.open(url, '_blank', 'noopener')
      return
    }
    try {
      await invoke('open_external_url', { url })
    } catch (e) {
      console.error('打开外部链接失败:', e)
      toast.error(t('newSettings.openLinkFail'))
    }
  }

  const handleOpenManagerReleases = () => openExternalLink(MANAGER_REPO_URL)

  // === 应用内更新（5.11 的检查更新下载环节）
  const latestManagerAssets = ref<ReleaseAsset[] | null>(null)
  // 仅 Windows 桌面走 exe 应用内更新；浏览器预览按桌面 UI 展示，便于验证布局
  const isWindowsDesktop = (() => {
    if (isAndroidPlatform) return false
    if (!isDesktopRuntime) return true
    try {
      return getOsType() === 'windows'
    } catch {
      return false
    }
  })()
  // Android 走 APK 应用内下载 + 系统安装器
  const updatePlatform: 'windows' | 'android' | 'other' = isAndroidPlatform
    ? 'android'
    : isWindowsDesktop
      ? 'windows'
      : 'other'
  const updating = ref(false)
  const launchingInstaller = ref(false)
  // 是否进入实际下载阶段（自动测速阶段不展示 0% 进度条）
  const updateActive = ref(false)
  const updateDownloaded = ref(false)
  const updateReceived = ref(0)
  const updateTotal = ref<number | null>(null)
  // 未指定加速源时的自动测速每个设置会话只尝试一次
  let autoUpdateProbeAttempted = false
  let managerUpdateGeneration = 0

  const managerInstaller = computed(() =>
    pickManagerInstaller(latestManagerAssets.value, updatePlatform)
  )
  const canInAppUpdate = computed(() => hasManagerUpdate.value && !!managerInstaller.value)
  const updatePercent = computed<number | null>(() => {
    if (!updateTotal.value) return null
    return Math.min(100, Math.max(0, Math.round((updateReceived.value / updateTotal.value) * 100)))
  })
  const updateProgressText = computed(() => {
    const total = updateTotal.value
    if (updatePercent.value === null || !total) {
      return t('newSettings.downloadProgressReceived', { size: formatBytes(updateReceived.value) })
    }
    return t('newSettings.downloadProgressPercent', {
      percent: updatePercent.value,
      received: formatBytes(updateReceived.value),
      total: formatBytes(total)
    })
  })
  const updateDownloadBtnText = computed(() => {
    if (mirrorProbing.value) return t('newSettings.mirrorProbing')
    return updating.value ? t('newSettings.downloading') : t('newSettings.downloadUpdate')
  })
  const inAppUpdateDesc = computed(() => {
    // Android 的文件落在私有目录，路径对用户无意义，改用流程说明
    if (updatePlatform === 'android') {
      return updateDownloaded.value
        ? t('newSettings.updatePackageReadyAndroid')
        : t('newSettings.updateSavePathAndroid')
    }
    return updateDownloaded.value
      ? t('newSettings.updatePackageReady', { path: UPDATE_PATH })
      : t('newSettings.updateSavePath', { path: UPDATE_PATH })
  })

  const resetManagerUpdateState = () => {
    managerUpdateGeneration += 1
    latestManagerAssets.value = null
    updating.value = false
    launchingInstaller.value = false
    updateActive.value = false
    updateDownloaded.value = false
    updateReceived.value = 0
    updateTotal.value = null
  }

  // 复用应用目录里已有的同版本安装包（上次下载后未安装即可直接安装，无需重复下载）
  const restoreManagerUpdatePackage = async (generation: number) => {
    const asset = managerInstaller.value
    if (!asset || !isTauriRuntime()) return
    try {
      const names = await listFiles(UPDATE_PATH, true)
      if (generation !== managerUpdateGeneration || !names.includes(asset.fileName)) return
      const bytes = await readFileContent(`${UPDATE_PATH}/${asset.fileName}`, {
        asBinary: true,
        throwOnError: true
      })
      if (generation !== managerUpdateGeneration) return
      if (!(bytes instanceof Uint8Array) || !verifyManagerPackage(bytes, asset.sha256)) {
        console.warn('缓存更新包摘要校验失败，需要重新下载:', asset.fileName)
        return
      }
    } catch (e) {
      console.warn('读取缓存更新包失败，需要重新下载:', asset.fileName, e)
      return
    }
    updateDownloaded.value = true
    updateTotal.value = asset.size
    updateReceived.value = asset.size ?? 0
  }

  const handleDownloadManagerUpdate = async () => {
    if (updating.value) return
    const asset = managerInstaller.value
    if (!asset) {
      toast.warning(t('newSettings.updateAssetMissing'))
      return
    }
    // 浏览器预览写不了本地目录：走新标签页下载，保证入口不静默失败
    if (!isTauriRuntime()) {
      openExternalLink(asset.url)
      return
    }
    const generation = managerUpdateGeneration
    updating.value = true
    try {
      if (!localStorage.getItem(MIRROR_SOURCE_KEY) && !autoUpdateProbeAttempted) {
        autoUpdateProbeAttempted = true
        toast.info(t('newSettings.mirrorAutoSelecting'))
      }
      updateReceived.value = 0
      updateTotal.value = asset.size
      updateActive.value = true
      // 下载前按真实吞吐选源并逐个尝试：HEAD 很快但 GET 不动的镜像会被排到后面，
      // 停滞/低速/半包会自动换下一个源，不再一次失败就结束
      const ok = await downloadFromMirrors(
        (base) => getMirrorUrl(base, asset.url),
        (url, { lastAttempt }) =>
          downloadFile(
            url,
            (progress) => {
              if (generation !== managerUpdateGeneration) return
              updateReceived.value = progress.received
              updateTotal.value = progress.total ?? asset.size
            },
            // 以官方包体长度兜底校验：半包（浏览器中断、镜像截断）不落盘
            {
              dir: UPDATE_PATH,
              expectedSize: asset.size,
              expectedSha256: asset.sha256,
              responseTimeoutMs: 15000,
              stallTimeoutMs: 15000,
              // 最后一个候选不再按速度放弃：慢也比下载失败好
              minSpeedBps: lastAttempt ? 0 : 40 * 1024
            }
          ),
        { onSwitch: () => toast.info(t('newSettings.mirrorSwitching')) }
      )
      if (generation !== managerUpdateGeneration) return
      if (ok) {
        updateDownloaded.value = true
        toast.success(
          isAndroidPlatform
            ? t('newSettings.updateDownloadSuccessAndroid')
            : t('newSettings.updateDownloadSuccess', { path: UPDATE_PATH })
        )
      } else {
        toast.error(t('newSettings.updateDownloadFail'))
      }
    } catch (e) {
      if (generation !== managerUpdateGeneration) return
      console.error('下载更新失败:', e)
      toast.error(t('newSettings.updateDownloadFail') + ': ' + String(e))
    } finally {
      if (generation === managerUpdateGeneration) {
        updating.value = false
        updateActive.value = false
      }
    }
  }

  // Android：APK 已下载到应用数据目录（Tauri AppData → dataDir/resource/update），
  // 交系统安装器（桥内复制到 cacheDir 后经 FileProvider 共享）。
  // 没有“安装未知应用”权限时，桥会先拉起系统设置页，用户授权后再点一次即可。
  const runAndroidInstaller = (fileName: string) => {
    let status: AndroidInstallStatus
    try {
      status =
        (window.LTAndroidInstaller?.installApk(fileName) as AndroidInstallStatus) ?? 'unavailable'
    } catch (e) {
      console.error('启动安卓安装器失败:', e)
      status = 'error'
    }
    if (status === 'started') {
      toast.success(t('newSettings.installerLaunchedAndroid'))
      return
    }
    if (status === 'permission') {
      toast.warning(t('newSettings.installPermissionNeeded'))
      return
    }
    if (status === 'missing' || status === 'invalid') {
      // 本地包被清理、篡改或摘要非法：回到“下载更新”态
      updateDownloaded.value = false
      toast.error(
        status === 'missing'
          ? t('newSettings.installPackageMissing')
          : t('newSettings.installLaunchFail')
      )
      return
    }
    toast.error(t('newSettings.installLaunchFail'))
  }

  const handleRunManagerInstaller = async () => {
    const asset = managerInstaller.value
    if (!asset || !updateDownloaded.value) {
      toast.warning(t('newSettings.updatePackageNotDownloaded'))
      return
    }
    if (updatePlatform === 'android') {
      runAndroidInstaller(asset.fileName)
      return
    }
    if (!(await confirm(t('newSettings.runInstallerTitle'), t('newSettings.runInstallerMsg')))) {
      return
    }
    launchingInstaller.value = true
    // 安装阶段摘要由 Rust 重新获取：官方 API 优先，失败后查镜像；单源一致时先确认再带固定摘要重试
    const runInstaller = (allowSingleSource: boolean, confirmedDigest?: string) =>
      invoke('launch_update_installer', {
        installer: asset.fileName,
        mirrorBases: MANAGER_INFO_MIRROR_URL,
        allowSingleSource,
        ...(confirmedDigest ? { confirmedDigest } : {})
      })
    try {
      // 安装器会在启动后约 1.5 秒结束本进程，先落盘窗口状态（与托盘“退出”同一处理）
      await saveWindowState(StateFlags.ALL)
      try {
        await runInstaller(false)
      } catch (e) {
        const message = String(e)
        if (!message.startsWith(SINGLE_SOURCE_CONFIRM_PREFIX)) throw e
        const [, digest, source] = message.split('|')
        const proceed =
          digest &&
          (await confirm(
            t('newSettings.installSingleSourceTitle'),
            t('newSettings.installSingleSourceMsg', { source: source || '-' })
          ))
        if (!proceed) {
          launchingInstaller.value = false
          return
        }
        await runInstaller(true, digest)
      }
      toast.success(t('newSettings.installerLaunched'))
    } catch (e) {
      console.error('启动安装器失败:', e)
      launchingInstaller.value = false
      toast.error(t('newSettings.installLaunchFail') + ': ' + String(e))
    }
  }

  return {
    appVersion,
    loadAppVersion,
    checkingUpdate,
    updateCheckError,
    updateCheckHint,
    updateCheckAdvice,
    latestManagerVersion,
    hasManagerUpdate,
    updateDesc,
    handleUpdateStableOnlyToggle,
    handleCheckUpdate,
    openExternalLink,
    handleOpenManagerReleases,
    canInAppUpdate,
    updating,
    launchingInstaller,
    updateActive,
    updateDownloaded,
    updatePercent,
    updateProgressText,
    updateDownloadBtnText,
    inAppUpdateDesc,
    handleDownloadManagerUpdate,
    handleRunManagerInstaller,
    mirrorProbing
  }
}
