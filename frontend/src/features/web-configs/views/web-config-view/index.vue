<template>
  <div
    class="nwc-root"
    :class="{
      'nwc-android': isAndroidPlatform,
      'nwc-list-empty': isListEmpty,
      'nwc-detail-open': isAndroidPlatform
        ? isAndroidDetailRoute || (isWideLandscape && !!selectedConfig)
        : !!selectedConfig
    }"
  >
    <WebConfigList
      :items="webConfigList"
      :selected-name="selectedConfig?.configFileName ?? null"
      :loading="easyTierStore.webConfigListLoading"
      :is-android="isAndroidPlatform"
      @add="openAdd"
      @select="selectConfig"
      @start="startWeb"
      @stop="stopWeb"
    />

    <WebConfigDetail
      v-if="selectedConfig"
      :config="selectedConfig"
      :is-android="isAndroidPlatform"
      :service-status="currentServiceStatus"
      :service-manager="currentServiceManager"
      :service-supported="webServiceSupported"
      @back="closeWebDetail"
      @edit="openEdit"
      @open-console="openConsoleUrl"
      @start="handleDetailStart"
      @stop="handleDetailStop"
      @delete="deleteConfig"
      @install-service="openServiceDialog"
      @start-service="handleStartService"
      @stop-service="handleStopService"
      @uninstall-service="handleUninstallService"
      @recheck-service="handleRecheckService"
      @force-cleanup="handleForceCleanup"
      @migrate-service="handleMigrateToOfficial"
      @diagnostics="openServiceDiagnostics"
    />

    <div class="nwc-right" v-else-if="!isListEmpty">
      <div
        v-if="isAndroidPlatform && (loading || easyTierStore.webConfigListLoading)"
        class="nwc-empty"
      >
        <span class="nwc-state-spinner" aria-hidden="true"></span>
        <p>{{ t('newCommon.checking') }}</p>
      </div>
      <LtEmptyState v-else variant="inline" :title="t('newWebConfig.selectWebConfig')" />
    </div>
  </div>

  <!-- 编辑弹窗 -->
  <WebConfigForm
    v-model="formVisible"
    :config-data="formConfigData"
    :mode="formMode"
    :existing-names="configNameList"
    @saved="handleFormSaved"
  />

  <!-- 服务安装弹窗 -->
  <CreamDialog
    v-model="svcDialogVisible"
    :title="t('newWebConfig.installTitle', { name: selectedConfig?.configFileName })"
    width="480px"
  >
    <div class="nwc-svc-form">
      <div class="nwc-svc-field">
        <label class="wcf-label">{{ t('newConfig.installMethod') }}</label>
        <div
          class="nwc-svc-radio-group"
          role="radiogroup"
          :aria-label="t('newConfig.installMethod')"
        >
          <button
            type="button"
            class="nwc-svc-radio"
            role="radio"
            :aria-checked="svcForm.installMethod === 'nssm'"
            :class="{ active: svcForm.installMethod === 'nssm' }"
            @click="svcForm.installMethod = 'nssm'"
          >
            <span class="nwc-svc-radio-dot" aria-hidden="true"></span>
            <span>NSSM</span>
          </button>
          <button
            type="button"
            class="nwc-svc-radio"
            role="radio"
            :aria-checked="svcForm.installMethod === 'official'"
            :class="{ active: svcForm.installMethod === 'official' }"
            @click="svcForm.installMethod = 'official'"
          >
            <span class="nwc-svc-radio-dot" aria-hidden="true"></span>
            <span>{{ t('newWebConfig.officialCli') }}</span>
          </button>
        </div>
      </div>
      <div class="nwc-svc-field">
        <label class="wcf-label">{{ t('newWebConfig.displayName') }}</label>
        <LtInput
          v-model="svcForm.displayName"
          variant="outline"
          :placeholder="t('newWebConfig.displayNamePlaceholder')"
          :aria-label="t('newWebConfig.displayName')"
        />
      </div>
      <div class="nwc-svc-field">
        <label class="wcf-label">{{ t('newWebConfig.svcDesc') }}</label>
        <LtInput
          v-model="svcForm.description"
          variant="outline"
          :placeholder="t('newWebConfig.svcDescPlaceholder')"
          :aria-label="t('newWebConfig.svcDesc')"
        />
      </div>
      <template v-if="svcForm.installMethod === 'nssm'">
        <div class="nwc-svc-field">
          <label class="wcf-label">{{ t('newWebConfig.runUser') }}</label>
          <LtInput
            v-model="svcForm.username"
            variant="outline"
            :placeholder="t('newWebConfig.runUserPlaceholder')"
            :aria-label="t('newWebConfig.runUser')"
          />
        </div>
        <div class="nwc-svc-field" v-if="svcForm.username">
          <label class="wcf-label">{{ t('newWebConfig.userPassword') }}</label>
          <LtInput
            v-model="svcForm.password"
            type="password"
            variant="outline"
            :placeholder="t('newWebConfig.passwordPlaceholder')"
            :aria-label="t('newWebConfig.userPassword')"
          />
        </div>
      </template>
      <div v-else class="nwc-svc-field nwc-svc-field-row">
        <label class="wcf-label">{{ t('newSettings.defaultAutostart') }}</label>
        <LtSwitch
          v-model="svcForm.enableAutostart"
          :aria-label="t('newSettings.defaultAutostart')"
        />
      </div>
    </div>
    <template #footer>
      <div class="wcf-footer">
        <span class="wcf-footer-hint">{{ t('newWebConfig.installHint') }}</span>
        <div class="nwc-footer-actions">
          <LtButton variant="ghost" @click="svcDialogVisible = false">{{
            t('newCommon.cancel')
          }}</LtButton>
          <LtButton variant="primary" :disabled="svcInstalling" @click="handleServiceInstalled">{{
            svcInstalling ? t('newCommon.installing') : t('newWebConfig.install')
          }}</LtButton>
        </div>
      </div>
    </template>
  </CreamDialog>

  <!-- 确认弹窗 -->
  <CreamDialog v-model="cfmVisible" :title="cfmTitle" width="400px">
    <p class="cfm-msg">{{ cfmMessage }}</p>
    <template #footer>
      <div class="cfm-footer">
        <LtButton variant="ghost" @click="resolveConfirm(false)">{{
          t('newCommon.cancel')
        }}</LtButton>
        <LtButton variant="primary" @click="resolveConfirm(true)">{{
          t('newCommon.confirm')
        }}</LtButton>
      </div>
    </template>
  </CreamDialog>

  <ServiceDiagnosticsDialog
    v-model="serviceDiagnosticsVisible"
    :service-name="serviceDiagnosticsName"
    :config-name="selectedConfig?.configFileName || ''"
  />
  <ServiceProgressDialog
    v-model:visible="serviceSwitch.visible"
    :title="serviceSwitch.title"
    :step="serviceSwitch.step"
    :error="serviceSwitch.error"
    :running="serviceSwitch.running"
  />
</template>

<script setup lang="ts">
/**
 * web-config-view — Web 配置服务页（EasyTier config-server 管理，master-detail 布局）
 *
 * 与 config-view 的区别：这里管理的是 config-server（Web 控制台）而非内核实例——
 * - 配置列表持久化在独立 Web 配置文件（readWebConfigList / writeWebConfigList）
 * - 启动方式：以 `--config-server <url>` 拉起内核进程（runEasyTierCoreWeb）或注册为 Windows 服务
 * - 状态判定：进程扫描（命令行匹配 config-server URL）+ 服务状态，合并为卡片状态
 * 平台差异：窄屏 master-detail 互斥展示；控制台地址桌面端直接打开浏览器，
 * Android 仅管理配置，复制地址由用户自行打开，且不显示运行态与 Windows 服务管理。
 */
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { useEasyTierStore } from '@/shared/store/easytier'
import { useMockData } from '@/shared/platform/mockData'
import { backendMode, backendWeb } from '@/shared/platform/backend'
import { useCreamToast } from '@/shared/ui/useCreamToast'
import { openPath } from '@/shared/platform/fileUtil'
import { isAndroid } from '@/shared/platform/platformUtil'
import { useWideLandscape } from '@/shared/composables/useWideLandscape'
import CreamDialog from '@/shared/ui/CreamDialog.vue'
import ServiceDiagnosticsDialog from '@/shared/ui/ServiceDiagnosticsDialog.vue'
import ServiceProgressDialog from '@/shared/ui/ServiceProgressDialog.vue'
import { LtButton, LtInput, LtSwitch, LtEmptyState } from '@/shared/ui'
import { PREFIX_SVC_WEB } from '@/shared/constants/easytier'
import * as systemOps from '@/shared/platform/systemOps'
import { isTauri } from '@tauri-apps/api/core'
import WebConfigForm from './WebConfigForm.vue'
import WebConfigList from './WebConfigList.vue'
import WebConfigDetail from './WebConfigDetail.vue'
import { isWebChecking, isWebRunning, isWebServiceStatusPending } from '../../lib/webConfigStatus'
import { formatWebConfigServerUrl, isValidWebHost } from '../../lib/webConfigHost'
import { normalizeWebPath } from '@/shared/lib/webConfigPath'
import { resolveServiceStatuses, clearServiceStatusCache } from '@/shared/lib/serviceStatusCache'
import {
  buildWebCoreArgs,
  buildWebServiceArgsString,
  isValidWebHostname,
  isValidWebMachineId,
  normalizeWebHostname,
  normalizeWebMachineId
} from '@/shared/lib/webConfigIdentity'
import { mutateWebConfigList } from '@/shared/platform/webConfigStorage'
import type { FormWebData } from '@/entities/config/formTypes'

defineOptions({ name: 'NewWebConfigView' })

const { t } = useI18n()
const easyTierStore = useEasyTierStore()
const { show: toast } = useCreamToast()
const route = useRoute()
const router = useRouter()
const isAndroidPlatform = isAndroid()
// agent：整表读写、启停与运行态都由服务端托管，无本机进程扫描与 Windows 服务
const isAgentMode = backendMode() === 'agent'
const webServiceSupported = !isAgentMode
// 横屏宽屏：列表与详情左右分栏，选中走本地状态而非详情路由
const isWideLandscape = useWideLandscape()
// Android：详情为独立路由（系统返回键回列表）
const isAndroidDetailRoute = computed(
  () => isAndroidPlatform && route.name === 'NewWebConfigDetailView'
)
// Web 配置与服务操作统一从 useMockData 获取（Tauri 真实实现 / 浏览器 Mock 降级）
const {
  getRunningWebProcesses,
  runEasyTierCoreWeb,
  killProcess,
  checkWebService,
  installWebService,
  uninstallWebService,
  startWebService,
  stopWebService,
  forceCleanupWebService
} = useMockData()

const loading = ref(false)
// 启动中标志：避免连点重复拉起进程
const isStarting = ref(false)
// 当前选中配置（Web 配置卡片数据）
const selectedConfig = ref<FormWebData | null>(null)

// 类型化的 Web 配置列表
const webConfigList = computed(() => easyTierStore.configWebList)

// 空列表（加载完成且无配置）：列表空时详情列收起、空态占满（桌面与移动一致，与监控页对齐）
const isListEmpty = computed(
  () => webConfigList.value.length === 0 && !loading.value && !easyTierStore.webConfigListLoading
)

// 首帧即丢弃缓存/文件中的运行态快照：status/pid 必须由本次进程与服务扫描重新判定。
// 否则会先渲染上次会话的“运行中”，扫描完成后才跳回真实状态。
// agent 的 status 来自服务端实时响应，不需要这一步。
const markRuntimeChecking = () => {
  for (const item of webConfigList.value) {
    item.status = 'checking'
    item.pid = undefined
  }
}
if (!isAgentMode) markRuntimeChecking()

// 表单
const formVisible = ref(false)
const formMode = ref<'add' | 'edit'>('add')
const formConfigData = ref<FormWebData | null>(null)
const configNameList = computed(() => webConfigList.value.map((c) => c.configFileName))

// 服务
const svcDialogVisible = ref(false)
const svcInstalling = ref(false)
const serviceDiagnosticsVisible = ref(false)
const serviceDiagnosticsName = ref('')
const serviceStatusMap = ref<Map<string, string>>(new Map())
const serviceSwitch = reactive({ visible: false, title: '', step: '', error: '', running: false })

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

const failServiceProgress = (errorKey: string) => {
  serviceSwitch.error = t(errorKey)
  serviceSwitch.running = false
}

const showServiceProgressError = (titleKey: string, errorKey: string) => {
  serviceSwitch.title = t(titleKey)
  serviceSwitch.step = ''
  serviceSwitch.error = t(errorKey)
  serviceSwitch.running = false
  serviceSwitch.visible = true
}

const svcForm = ref({
  installMethod: 'official' as 'nssm' | 'official',
  username: '',
  password: '',
  displayName: '',
  description: '',
  enableAutostart: true
})
const currentServiceStatus = computed(() => {
  if (!selectedConfig.value) return ''
  // 未检测到结果时保持空串（显示“检测中”），不能默认成“未安装”误导用户
  return serviceStatusMap.value.get(selectedConfig.value.configFileName) || ''
})

// 服务管理器：NSSM 服务提供“改用官方 CLI”迁移入口
const serviceManagerMap = ref<Map<string, 'nssm' | 'official' | 'none' | 'unknown'>>(new Map())
const currentServiceManager = computed(() => {
  if (!selectedConfig.value) return ''
  return serviceManagerMap.value.get(selectedConfig.value.configFileName) || ''
})

const detectServiceManager = async (
  configFileName: string
): Promise<'nssm' | 'official' | 'none' | 'unknown'> => {
  if (!isTauri()) return 'none'
  try {
    const { detectServiceInstallMethod } = await import('@/shared/platform/shellUtil')
    return await detectServiceInstallMethod(PREFIX_SVC_WEB + configFileName)
  } catch {
    return 'unknown'
  }
}

const loadServiceManager = async (configFileName: string) => {
  const manager = await detectServiceManager(configFileName)
  serviceManagerMap.value.set(configFileName, manager)
}

// 选中详情时加载服务管理器（迁移按钮与官方/NSSM 分支依赖）
watch(
  () => selectedConfig.value?.configFileName,
  (name) => {
    if (name) void loadServiceManager(name)
  },
  { immediate: true }
)

// 单条服务状态重检：等待结果后再提示，避免 refreshWebList 的后台检测造成 Toast 判据滞后
const reloadWebServiceStatus = async (name: string, force = true) => {
  await resolveServiceStatuses(
    'web-config',
    [name],
    async (configFileName) => (await checkWebService(configFileName)) as string,
    (configFileName, serviceStatus) => {
      serviceStatusMap.value.set(configFileName, serviceStatus)
      // 服务运行态要同步到列表卡片，避免详情已更新而列表仍显示旧运行态
      const item = webConfigList.value.find((c) => c.configFileName === configFileName)
      if (!item) return
      if (serviceStatus === 'running') {
        item.status = 'runningService'
      } else if (item.status === 'runningService') {
        item.status = 'notRunning'
        item.pid = undefined
      }
    },
    { force }
  )
  await loadServiceManager(name)
}

// 确认弹窗
const cfmVisible = ref(false)
const cfmTitle = ref('')
const cfmMessage = ref('')
let cfmResolve: ((val: boolean) => void) | null = null
const showConfirm = (title: string, message: string): Promise<boolean> => {
  cfmTitle.value = title
  cfmMessage.value = message
  cfmVisible.value = true
  return new Promise<boolean>((resolve) => {
    cfmResolve = resolve
  })
}
const resolveConfirm = (val: boolean) => {
  cfmVisible.value = false
  cfmResolve?.(val)
  cfmResolve = null
}
// 防止通过遮罩层/ESC/关闭按钮关闭弹窗时 Promise 永不 resolve
watch(cfmVisible, (v) => {
  if (!v && cfmResolve) {
    cfmResolve(false)
    cfmResolve = null
  }
})

const isRunning = (item: FormWebData) => isWebRunning(item)
const isChecking = (item: FormWebData) => isWebChecking(item, isAndroidPlatform)

// ========== 数据加载 ==========
/**
 * 从进程命令行提取 --config-server 参数值（兼容 `--config-server <url>` 与 `--config-server=<url>`）
 * 用于结构化精确匹配：子串匹配会让 .../user1 误命中 .../user12 的进程
 */
const extractConfigServerUrl = (cmdLine: string): string | null => {
  const m = cmdLine.match(/--config-server(?:=|\s+)(\S+)/)
  if (!m) return null
  return m[1].replace(/^"|"$/g, '')
}
// 刷新运行时状态：进程扫描 + 服务状态合并到列表项，并恢复/初始化选中项（FAB 已负责文件加载）
// 服务检测不阻塞列表加载；刷新序号用于丢弃重叠刷新的过期回调
let runtimeRefreshSeq = 0
// agent：列表与运行态（status/pid）同源于服务端整表，刷新即重新拉表并重指选中项。
const syncAgentWebList = async (): Promise<void> => {
  const seq = ++runtimeRefreshSeq
  await easyTierStore.loadWebConfigFiles()
  if (seq !== runtimeRefreshSeq) return
  if (easyTierStore.webConfigListError) return
  const list = webConfigList.value
  // 列表已替换为全新对象：选中项立即指向新对象，避免详情继续渲染旧状态
  if (selectedConfig.value) {
    const selectedName = selectedConfig.value.configFileName
    selectedConfig.value = list.find((c) => c.configFileName === selectedName) || null
  } else if (!isAndroidPlatform && window.innerWidth > 900 && list.length > 0) {
    selectedConfig.value = list[0]
  }
}
const refreshWebRuntimeState = async (forceServiceStatus = false) => {
  // agent 不做进程扫描与服务检测：运行态直接采用服务端返回的 status/pid
  if (isAgentMode) {
    await syncAgentWebList()
    return
  }
  const seq = ++runtimeRefreshSeq
  const list = webConfigList.value
  // 记录上一轮状态：进程扫描失败时恢复，避免把“检测失败”显示成“未运行”
  const previous = list.map((item) => ({ item, status: item.status, pid: item.pid }))
  // 扫描完成前统一显示“检测中”，避免把上一轮/持久化状态当作当前状态
  for (const item of list) item.status = 'checking'
  // 列表已被重新加载替换为全新对象：选中项立即指向新对象，避免详情继续渲染旧状态
  if (selectedConfig.value) {
    const selectedName = selectedConfig.value.configFileName
    selectedConfig.value = list.find((c) => c.configFileName === selectedName) || null
  }
  // Android 无外部进程与 Windows 服务，跳过运行态探测
  if (isAndroidPlatform) {
    for (const item of list) {
      item.status = undefined
      item.pid = undefined
    }
    return
  }
  // 检测运行中的进程
  let runList: Awaited<ReturnType<typeof getRunningWebProcesses>>
  try {
    runList = await getRunningWebProcesses()
  } catch (e) {
    if (seq !== runtimeRefreshSeq) return
    console.warn('[RunningList] Web 进程扫描失败，保留上一份状态:', e)
    for (const p of previous) {
      p.item.status = p.status
      p.item.pid = p.pid
    }
    return
  }
  if (seq !== runtimeRefreshSeq) return
  for (const item of list) {
    let matched = false
    if (runList?.length) {
      for (const r of runList) {
        const cmd = r.commandLine || ''
        const pid = r.pid
        const expectedUrl = formatWebConfigServerUrl(item)
        // 精确比较 --config-server 的参数值（另保留 pid 记录匹配）
        if (extractConfigServerUrl(cmd) === expectedUrl || (item.pid && item.pid === pid)) {
          item.status = 'running'
          item.pid = pid
          matched = true
          break
        }
      }
    }
    if (!matched) {
      item.status = 'notRunning'
      // 进程已不存在：清掉旧 pid，避免展示过期 PID 或后续按失效 PID 误配
      item.pid = undefined
    }
  }
  // 服务状态先回传 TTL 缓存，缺失项并发检测；不阻塞列表渲染
  void resolveServiceStatuses(
    'web-config',
    list.map((item) => item.configFileName),
    async (configFileName) => (await checkWebService(configFileName)) as string,
    (configFileName, serviceStatus) => {
      if (seq !== runtimeRefreshSeq) return
      serviceStatusMap.value.set(configFileName, serviceStatus)
      if (serviceStatus === 'running') {
        const item = list.find((c) => c.configFileName === configFileName)
        if (item) item.status = 'runningService'
      }
    },
    { force: forceServiceStatus }
  )
  // 未选中时自动选中首项（桌面宽屏；Android 默认展示清单，由路由决定是否进入详情）
  if (!isAndroidPlatform && !selectedConfig.value && window.innerWidth > 900 && list.length > 0) {
    selectedConfig.value = list[0]
  }
}

// 重新加载 Web 配置列表并刷新运行时状态
// forceServiceStatus：服务安装/启停/卸载后强制重新检测，忽略 TTL 缓存
const refreshWebList = async (options: { forceServiceStatus?: boolean } = {}) => {
  loading.value = true
  try {
    if (isAgentMode) {
      await syncAgentWebList()
      if (easyTierStore.webConfigListError) toast(t('newWebConfig.loadFailed'), 'error', 6000)
      return
    }
    await easyTierStore.loadWebConfigFiles()
    if (easyTierStore.webConfigListError) {
      toast(t('newWebConfig.loadFailed'), 'error', 6000)
      return
    }
    await refreshWebRuntimeState(options.forceServiceStatus)
  } finally {
    loading.value = false
  }
}

const notifyWebListLoadFailed = () => toast(t('newWebConfig.loadFailed'), 'error', 6000)

// 选中配置卡片：Android 进入详情路由（由 syncDetailFromRoute 统一加载），宽屏同时展示右侧详情
const selectConfig = (item: FormWebData) => {
  // Android 宽屏分栏：列表常驻，本地选中即可（不跳详情路由，保留根工具栏与底栏）
  if (isAndroidPlatform && isWideLandscape.value) {
    selectedConfig.value = item
    return
  }
  if (isAndroidPlatform && !isAndroidDetailRoute.value) {
    router.push({ name: 'NewWebConfigDetailView', query: { name: item.configFileName } })
    return
  }
  selectedConfig.value = item
}

// 移动端 master-detail：从详情返回清单
const closeWebDetail = () => {
  if (isAndroidPlatform) {
    router.replace({ name: 'NewWebConfigView' })
    return
  }
  selectedConfig.value = null
}

// Android 详情路由 → 页面状态：进入时加载对应配置，返回列表时清空详情
const syncDetailFromRoute = async () => {
  if (!isAndroidPlatform) return
  if (!easyTierStore.webConfigListLoaded) await easyTierStore.loadWebConfigFiles()
  if (easyTierStore.webConfigListError) {
    notifyWebListLoadFailed()
    return
  }
  await refreshWebRuntimeState()
  if (!isAndroidDetailRoute.value) {
    selectedConfig.value = null
    return
  }
  const name = typeof route.query.name === 'string' ? route.query.name : ''
  if (!name) {
    router.replace({ name: 'NewWebConfigView' })
    return
  }
  const item = webConfigList.value.find((c) => c.configFileName === name)
  if (!item) {
    // 列表仍在加载时不做“配置不存在”判定，加载完成后由 webConfigListLoaded 监听重试
    if (!easyTierStore.webConfigListLoaded) return
    toast(t('newWebConfig.configNotFound'), 'warning')
    router.replace({ name: 'NewWebConfigView' })
    return
  }
  selectedConfig.value = item
}

// 路由切换（系统返回键 / 直接打开详情）时同步详情态
watch(
  () => [route.name, route.query.name],
  (next, prev) => {
    if (!isAndroidPlatform) return
    const [name] = next
    const [prevName] = prev
    if (name !== 'NewWebConfigDetailView' && prevName !== 'NewWebConfigDetailView') return
    void syncDetailFromRoute()
  }
)
// 配置列表加载完成（深链打开详情时列表可能滞后）后重试同步
watch(
  () => easyTierStore.webConfigListLoaded,
  (loaded) => {
    if (loaded && isAndroidDetailRoute.value && !selectedConfig.value) {
      void syncDetailFromRoute()
    }
  }
)

// ========== CRUD ==========

// 打开新增弹窗（表单组件受控：mode 决定标题与初始值）
const openAdd = () => {
  formMode.value = 'add'
  formConfigData.value = null
  formVisible.value = true
}

// 打开编辑弹窗（以当前配置作为表单初始值）
const openEdit = () => {
  if (!selectedConfig.value) return
  formMode.value = 'edit'
  formConfigData.value = selectedConfig.value
  formVisible.value = true
}

// 表单保存回调：读最新列表 → 新增/替换 → 整体写回（避免并发覆盖）；写盘成功后才关闭弹窗
const handleFormSaved = async (data: FormWebData, done: (ok: boolean) => void) => {
  const mode = formMode.value
  try {
    await mutateWebConfigList((list) => {
      const idx = list.findIndex((c) => c.configFileName === data.configFileName)
      if (mode === 'add') {
        list.push(data)
      } else if (idx !== -1) {
        list[idx] = data
      } else {
        list.push(data)
      }
    })
    toast(mode === 'add' ? t('newCommon.addSuccess') : t('newCommon.saveSuccess'), 'success')
    await refreshWebList()
    done(true)
  } catch {
    toast(mode === 'add' ? t('newCommon.addFail') : t('newCommon.saveFail'), 'error')
    done(false)
  }
}

// 删除配置（二次确认；写回列表后刷新）
const deleteConfig = async () => {
  if (!selectedConfig.value) return
  // 运行态未判定完成时不允许删除，避免误删仍在运行的配置
  if (isChecking(selectedConfig.value)) return
  // 进程/服务仍在使用时禁止删除，否则会留下无法从 UI 停止的孤儿进程或服务
  if (isRunning(selectedConfig.value)) {
    toast(t('newCommon.deleteBlockedRunning'), 'warning', 4000)
    return
  }
  // agent 无本机进程与 Windows 服务：运行态判定已在上面完成，服务相关拦截不适用
  if (!isAgentMode) {
    const svcStatus = serviceStatusMap.value.get(selectedConfig.value.configFileName)
    // 服务状态延后检测：尚无结果时不能当作“未安装服务”放行删除
    if (isWebServiceStatusPending(isAndroidPlatform, svcStatus)) {
      toast(t('newCommon.deleteBlockedChecking'), 'warning', 4000)
      return
    }
    if (svcStatus === 'unknown') {
      toast(t('newCommon.deleteBlockedServiceUnknown'), 'warning', 5000)
      return
    }
    if (svcStatus && svcStatus !== 'notInstalled') {
      toast(t('newCommon.deleteBlockedService'), 'warning', 4000)
      return
    }
  }
  const ok = await showConfirm(
    t('newWebConfig.deleteTitle'),
    t('newWebConfig.deleteMsg', { name: selectedConfig.value.configFileName })
  )
  if (!ok) return
  const name = selectedConfig.value.configFileName
  try {
    await mutateWebConfigList((list) => {
      const idx = list.findIndex((c) => c.configFileName === name)
      if (idx !== -1) list.splice(idx, 1)
    })
    toast(t('newCommon.deleteSuccess'), 'success')
    selectedConfig.value = null
    if (isAndroidDetailRoute.value) router.replace({ name: 'NewWebConfigView' })
    await refreshWebList()
  } catch {
    toast(t('newCommon.deleteFail'), 'error')
  }
}

// ========== 进程管理 ==========
// 设备标识校验：旧配置可能绕过表单，启动/装服务前再拦截一次
const webIdentityError = (item: FormWebData): string | null => {
  const hostname = normalizeWebHostname(item.hostname)
  if (hostname && !isValidWebHostname(hostname)) return 'newWebForm.hostnameInvalid'
  const machineId = normalizeWebMachineId(item.machineId)
  if (machineId && !isValidWebMachineId(machineId)) return 'newWebForm.machineIdInvalid'
  return null
}

const webPathError = (item: FormWebData): string | null =>
  normalizeWebPath(item.path) === null ? 'newWebForm.pathInvalid' : null

// 启动 Web 服务进程：以 `--config-server <url>` 拉起内核，并把新 pid 写回配置
const startWeb = async (item: FormWebData) => {
  if (isStarting.value) return
  // agent：内核由服务端拉起，前端只按配置名下发启动指令
  if (isAgentMode) {
    isStarting.value = true
    try {
      await backendWeb().start(item.configFileName)
      toast(t('newCommon.startSuccess'), 'success')
      await refreshWebList()
    } catch {
      toast(t('newCommon.startFail'), 'error', 6000)
    } finally {
      isStarting.value = false
    }
    return
  }
  const configFileName = item.configFileName
  // 服务托管保护：服务运行期间禁止再从手动入口启动同配置
  const svcState = serviceStatusMap.value.get(configFileName)
  if (svcState === 'running' || svcState === 'starting' || svcState === 'stopping') {
    toast(t('newConfig.serviceManagedStartBlocked'), 'error', 5000)
    return
  }
  isStarting.value = true
  let startedPid: number | null = null
  try {
    // 读取、拉起进程与 pid 落盘放在同一串行区：避免其他保存用旧快照覆盖 pid
    await mutateWebConfigList(async (list) => {
      const latest = list.find((config) => config.configFileName === configFileName)
      if (!latest) throw new Error(t('newWebConfig.configNotFound'))
      if (!isValidWebHost(latest.host)) throw new Error(t('newWebForm.hostInvalid'))
      const pathError = webPathError(latest)
      if (pathError) throw new Error(t(pathError))
      const identityError = webIdentityError(latest)
      if (identityError) throw new Error(t(identityError))
      const url = formatWebConfigServerUrl(latest)
      const identity = {
        hostname: normalizeWebHostname(latest.hostname),
        machineId: normalizeWebMachineId(latest.machineId)
      }
      const pid =
        identity.hostname || identity.machineId
          ? await runEasyTierCoreWeb(url, identity)
          : await runEasyTierCoreWeb(url)
      if (!Number.isInteger(pid) || pid <= 0) {
        throw new Error(t('newCommon.coreStartInvalidPid'))
      }
      startedPid = pid
      latest.pid = pid
      latest.status = 'running'
    })
    startedPid = null
    toast(t('newCommon.startSuccess'), 'success')
    await refreshWebList()
  } catch (e: any) {
    // 进程已启动但存储失败：回滚结束进程，避免留下 UI 无法管理的孤儿进程
    if (startedPid) {
      await killProcess(startedPid).catch(() => false)
    }
    const detail = typeof e === 'string' ? e : e?.message
    const base = t('newCommon.startFail')
    toast(detail ? t('newCommon.errorWithDetail', { message: base, detail }) : base, 'error', 6000)
  } finally {
    isStarting.value = false
  }
}

// 停止 Web 服务：优先按 Windows 服务停（服务进程由 SCM 管理，kill 会被自动拉起）；
// 普通进程则按 pid 结束
const stopWeb = async (item: FormWebData) => {
  // agent：停止由服务端按配置名执行，不再按 pid kill，也无服务分支
  if (isAgentMode) {
    try {
      await backendWeb().stop(item.configFileName)
      toast(t('newCommon.stoppedSuccess'), 'success')
    } catch {
      toast(t('newCommon.stoppedFail'), 'error')
    } finally {
      await refreshWebList()
    }
    return
  }
  const svcStatus = serviceStatusMap.value.get(item.configFileName)
  if (svcStatus === 'running' || svcStatus === 'paused') {
    try {
      const ok = await stopWebService(item.configFileName)
      toast(
        ok ? t('newCommon.stoppedSuccess') : t('newCommon.stoppedFail'),
        ok ? 'success' : 'error'
      )
    } catch {
      toast(t('newCommon.stoppedFail'), 'error')
    } finally {
      await reloadWebServiceStatus(item.configFileName)
      await refreshWebList()
    }
    return
  }
  // 服务状态不可用时不能按 PID 结束：SCM 可能立刻拉起进程，且界面会误判为“已停止”
  if (svcStatus === 'unknown' || item.status === 'runningService') {
    toast(t('newWebConfig.svcUnknownAction'), 'warning', 5000)
    await reloadWebServiceStatus(item.configFileName)
    return
  }
  if (svcStatus === 'starting' || svcStatus === 'stopping') {
    toast(t('newWebConfig.svcStateBusy'), 'warning', 4000)
    await reloadWebServiceStatus(item.configFileName)
    return
  }
  if (!item.pid) {
    toast(t('newWebConfig.stopFailNoPid'), 'error')
    return
  }
  try {
    const ok = await killProcess(item.pid)
    if (ok) {
      toast(t('newCommon.stoppedSuccess'), 'success')
    } else {
      toast(t('newCommon.stoppedFail'), 'error')
    }
  } catch {
    toast(t('newCommon.stoppedFail'), 'error')
  } finally {
    await refreshWebList()
  }
}

const handleDetailStart = () => {
  if (selectedConfig.value) void startWeb(selectedConfig.value)
}
const handleDetailStop = () => {
  if (selectedConfig.value) void stopWeb(selectedConfig.value)
}

// 打开 Web 控制台：桌面端交给系统浏览器；Android 无 shell open 能力，改为复制地址
const openConsoleUrl = async () => {
  const url = selectedConfig.value?.webUrl
  if (!url) return
  if (isAndroidPlatform) {
    try {
      await navigator.clipboard.writeText(url)
      toast(t('newWebConfig.consoleCopied'), 'success')
    } catch {
      toast(t('newWebConfig.consoleCopyFail'), 'error')
    }
    return
  }
  // agent：浏览器直接开新标签（无 plugin-shell，不存在桌面端双开问题）
  if (isAgentMode) {
    window.open(url, '_blank', 'noopener')
    return
  }
  openPath(url)
}

// ========== 服务管理 ==========
// 打开服务安装弹窗（默认值与当前配置绑定）
const openServiceDialog = () => {
  if (!selectedConfig.value) return
  svcForm.value = {
    // 安装方式与开机自启取设置页默认值，避免每次手动改
    installMethod: easyTierStore.defaultServiceInstallMethod ?? 'official',
    username: '',
    password: '',
    displayName: t('newWebConfig.svcDefaultWebName', { name: selectedConfig.value.configFileName }),
    description: t('newWebConfig.svcDefaultWebDesc', { name: selectedConfig.value.configFileName }),
    enableAutostart: easyTierStore.defaultEnableAutostart ?? true
  }
  svcDialogVisible.value = true
}

// 打开 Web 服务诊断：只读 NSSM 事件日志与启动器日志
const openServiceDiagnostics = () => {
  if (!selectedConfig.value) return
  serviceDiagnosticsName.value = PREFIX_SVC_WEB + selectedConfig.value.configFileName
  serviceDiagnosticsVisible.value = true
}

// 安装服务：拼装 `--config-server` 启动参数（含自定义显示名/描述与可选运行账户），安装后刷新状态
const handleServiceInstalled = async () => {
  if (!selectedConfig.value) return
  const cfg = selectedConfig.value
  // host 会被拼进内核启动参数；旧配置可能绕过表单校验，安装前再拦截一次
  if (!isValidWebHost(cfg.host)) {
    toast(t('newWebForm.hostInvalid'), 'error')
    return
  }
  if (webPathError(cfg)) {
    toast(t('newWebForm.pathInvalid'), 'error')
    return
  }
  const identityError = webIdentityError(cfg)
  if (identityError) {
    toast(t(identityError), 'error')
    return
  }
  svcInstalling.value = true
  try {
    const url = formatWebConfigServerUrl(cfg)
    const coreArgs = buildWebCoreArgs(url, cfg)
    const installMethod = svcForm.value.installMethod
    beginServiceProgress('newConfig.svcProgressInstallTitle', 'newConfig.svcProgressInstallStep')
    const ok = await installWebService(cfg.configFileName, buildWebServiceArgsString(coreArgs), {
      installMethod,
      // 官方 CLI 没有 TOML：核心参数逐项传给 service install
      coreArgs,
      enableAutostart: svcForm.value.enableAutostart,
      username: svcForm.value.username || undefined,
      password: svcForm.value.password || undefined,
      displayName: svcForm.value.displayName.trim() || undefined,
      description: svcForm.value.description.trim() || undefined,
      coreVersion: easyTierStore.detectedCoreVersion
    })
    svcDialogVisible.value = false
    if (ok) {
      serviceManagerMap.value.set(cfg.configFileName, installMethod)
      finishServiceProgress('newConfig.svcProgressInstallDone')
    } else {
      failServiceProgress('newConfig.svcProgressInstallFailed')
    }
    await refreshWebList({ forceServiceStatus: true })
  } catch {
    failServiceProgress('newConfig.svcProgressInstallFailed')
  } finally {
    svcInstalling.value = false
  }
}

const forceCleanupWebAndRefresh = async (name: string) => {
  const result = await forceCleanupWebService(name).catch(() => null)
  await reloadWebServiceStatus(name)
  if (result?.removed) {
    serviceStatusMap.value.set(name, 'notInstalled')
  }
  return result
}

const forceCleanupDone = (result: { removed: boolean; state: string } | null): boolean =>
  !!result && (result.removed || result.state === 'stopped' || result.state === 'missing')

const handleForceCleanup = async () => {
  if (!selectedConfig.value) return
  const name = selectedConfig.value.configFileName
  const confirmed = await showConfirm(
    t('newConfig.forceCleanupTitle'),
    t('newConfig.forceCleanupMsg')
  )
  if (!confirmed) return
  beginServiceProgress('newConfig.forceCleanupTitle', 'newConfig.forceCleanupStep')
  const result = await forceCleanupWebAndRefresh(name)
  if (forceCleanupDone(result)) {
    if (result?.removed) {
      clearServiceStatusCache('web-config', name)
      serviceManagerMap.value.set(name, 'none')
    }
    finishServiceProgress('newConfig.forceCleanupDone')
  } else {
    failServiceProgress('newConfig.forceCleanupFailed')
  }
  await refreshWebList()
}

// 启动 Windows 服务
const handleStartService = async () => {
  if (!selectedConfig.value) return
  const name = selectedConfig.value.configFileName
  // 同配置手动实例会与服务内核抢占端口/TUN：确认后先停手动实例，并显示切换进度
  const manual = webConfigList.value.find(
    (c) => c.configFileName === name && c.status === 'running' && c.pid
  )
  if (manual) {
    const confirmed = await showConfirm(
      t('newConfig.serviceConflictTitle'),
      t('newConfig.serviceConflictMsg', { name })
    )
    if (!confirmed) return
    beginServiceProgress('newConfig.svcProgressTitle', 'newConfig.svcProgressStopping')
    await stopWeb(manual)
    serviceSwitch.step = t('newConfig.svcProgressWaitingManual')
    const deadline = Date.now() + 5000
    for (;;) {
      const current = webConfigList.value.find((c) => c.configFileName === name)
      if (!current || current.status !== 'running' || !current.pid) break
      if (Date.now() >= deadline) {
        failServiceProgress('newConfig.svcProgressFailed')
        return
      }
      await new Promise((resolve) => setTimeout(resolve, 250))
      await refreshWebList()
    }
    serviceSwitch.step = t('newConfig.svcProgressStarting')
  } else {
    beginServiceProgress('newConfig.svcProgressStartTitle', 'newConfig.svcProgressStarting')
  }

  let ok: boolean
  try {
    ok = await startWebService(name)
  } catch {
    ok = false
  }
  await reloadWebServiceStatus(name)
  if (!ok && serviceStatusMap.value.get(name) === 'starting') {
    const deadline = Date.now() + 20000
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 1000))
      await reloadWebServiceStatus(name)
      const state = serviceStatusMap.value.get(name)
      if (state === 'running') {
        ok = true
        break
      }
      if (state !== 'starting' && state !== 'stopping') break
    }
  }
  if (ok) finishServiceProgress('newConfig.svcProgressRunning')
  else failServiceProgress('newConfig.svcProgressFailed')
  await refreshWebList()
}

// 停止 Windows 服务
const handleStopService = async () => {
  if (!selectedConfig.value) return
  const name = selectedConfig.value.configFileName
  beginServiceProgress('newConfig.svcProgressStopTitle', 'newConfig.svcProgressStopStep')
  let ok: boolean
  try {
    ok = await stopWebService(name)
  } catch {
    ok = false
  }
  await reloadWebServiceStatus(name)
  const state = serviceStatusMap.value.get(name)
  if (!ok && state === 'stopping' && easyTierStore.autoForceCleanupStuckService) {
    serviceSwitch.step = t('newConfig.autoForceCleanupStep')
    const result = await forceCleanupWebAndRefresh(name)
    if (forceCleanupDone(result)) {
      if (result?.removed) {
        clearServiceStatusCache('web-config', name)
        serviceManagerMap.value.set(name, 'none')
      }
      ok = true
    }
  }
  if (ok) finishServiceProgress('newConfig.svcProgressStopDone')
  else if (state === 'stopping') failServiceProgress('newConfig.svcProgressStopPending')
  else failServiceProgress('newConfig.svcProgressStopFailed')
  await refreshWebList()
}

// 手动重新检测：忽略 TTL 缓存，用于“未知/启动中/停止中”状态恢复
const handleRecheckService = async () => {
  if (!selectedConfig.value) return
  const name = selectedConfig.value.configFileName
  // 先回到“检测中”，避免点击后长时间仍显示旧的未知状态
  serviceStatusMap.value.delete(name)
  await reloadWebServiceStatus(name)
}

// 卸载 Windows 服务（二次确认后执行）；状态未知时走显式清理通道
const handleUninstallService = async () => {
  if (!selectedConfig.value) return
  const name = selectedConfig.value.configFileName
  const unknown = currentServiceStatus.value === 'unknown'
  const transitioning =
    currentServiceStatus.value === 'starting' || currentServiceStatus.value === 'stopping'
  const ok = await showConfirm(
    t(unknown ? 'newWebConfig.cleanupServiceTitle' : 'newWebConfig.uninstallTitle'),
    t(unknown ? 'newWebConfig.cleanupServiceMsg' : 'newWebConfig.uninstallMsg', { name })
  )
  if (!ok) return
  beginServiceProgress('newConfig.svcProgressUninstallTitle', 'newConfig.svcProgressUninstallStep')
  try {
    const result = await uninstallWebService(
      name,
      unknown || transitioning ? { force: true } : undefined
    )
    if (result) {
      finishServiceProgress('newConfig.svcProgressUninstallDone')
      // 卸载已成功：即使随后探测失败，也不能把界面回退成“未知”
      serviceStatusMap.value.set(name, 'notInstalled')
      clearServiceStatusCache('web-config', name)
      serviceManagerMap.value.set(name, 'none')
      const item = webConfigList.value.find((c) => c.configFileName === name)
      if (item && item.status === 'runningService') {
        item.status = 'notRunning'
        item.pid = undefined
      }
    } else {
      const stuck = serviceStatusMap.value.get(name)
      if (
        easyTierStore.autoForceCleanupStuckService &&
        (stuck === 'stopping' || stuck === 'starting' || stuck === 'unknown')
      ) {
        serviceSwitch.step = t('newConfig.autoForceCleanupStep')
        const cleaned = await forceCleanupWebAndRefresh(name)
        if (forceCleanupDone(cleaned)) {
          serviceStatusMap.value.set(name, 'notInstalled')
          clearServiceStatusCache('web-config', name)
          serviceManagerMap.value.set(name, 'none')
          finishServiceProgress('newConfig.svcProgressUninstallDone')
          await refreshWebList()
          return
        }
      }
      failServiceProgress('newConfig.svcProgressUninstallFailed')
      await reloadWebServiceStatus(name)
    }
  } catch {
    failServiceProgress('newConfig.svcProgressUninstallFailed')
  }
}

// 存量 NSSM 服务迁移到官方 CLI 原生 SCM
const handleMigrateToOfficial = async () => {
  if (!selectedConfig.value) return
  const cfg = selectedConfig.value
  if (webPathError(cfg)) {
    toast(t('newWebForm.pathInvalid'), 'error')
    return
  }
  const configFileName = cfg.configFileName
  const serviceName = PREFIX_SVC_WEB + configFileName
  const manager = await detectServiceManager(configFileName)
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
  const confirmed = await showConfirm(t('newConfig.migrateTitle'), t('newConfig.migrateMsg'))
  if (!confirmed) return

  beginServiceProgress('newConfig.migrateTitle', 'newConfig.migrateStopping')
  if (wasRunning) {
    const stopped = await stopWebService(configFileName).catch(() => false)
    await reloadWebServiceStatus(configFileName)
    if (!stopped || currentServiceStatus.value === 'stopping') {
      failServiceProgress('newConfig.migrateStopStuck')
      return
    }
  }

  serviceSwitch.step = t('newConfig.migrateUninstalling')
  const uninstalled = await uninstallWebService(configFileName).catch(() => false)
  if (!uninstalled) {
    failServiceProgress('newConfig.migrateFailed')
    await reloadWebServiceStatus(configFileName)
    return
  }
  serviceManagerMap.value.set(configFileName, 'none')

  serviceSwitch.step = t('newConfig.migrateInstalling')
  const url = formatWebConfigServerUrl(cfg)
  const coreArgs = buildWebCoreArgs(url, cfg)
  const installed = await installWebService(configFileName, buildWebServiceArgsString(coreArgs), {
    installMethod: 'official',
    coreArgs,
    enableAutostart,
    username: '',
    password: '',
    displayName: displayName || undefined,
    description: description || undefined,
    coreVersion: easyTierStore.detectedCoreVersion
  }).catch(() => false)
  if (!installed) {
    failServiceProgress('newConfig.migrateFailed')
    await reloadWebServiceStatus(configFileName)
    return
  }
  serviceManagerMap.value.set(configFileName, 'official')
  await reloadWebServiceStatus(configFileName)

  if (wasRunning) {
    serviceSwitch.step = t('newConfig.migrateStarting')
    let started = await startWebService(configFileName).catch(() => false)
    await reloadWebServiceStatus(configFileName)
    if (!started && currentServiceStatus.value === 'starting') {
      const deadline = Date.now() + 20000
      while (Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 1000))
        await reloadWebServiceStatus(configFileName)
        const state: string = currentServiceStatus.value
        if (state === 'running') {
          started = true
          break
        }
        if (state !== 'starting' && state !== 'stopping') break
      }
    }
    if (!started) {
      failServiceProgress('newConfig.migrateFailed')
      await refreshWebList({ forceServiceStatus: true })
      return
    }
  }
  finishServiceProgress('newConfig.migrateDone')
  await refreshWebList({ forceServiceStatus: true })
}

// ===== 生命周期 =====
onMounted(async () => {
  // 注册到全局刷新回调（悬浮菜单触发时同步）
  easyTierStore.registerPageRefresh(refreshWebRuntimeState)
  if (isAndroidPlatform) {
    // Android：详情由路由决定，加载后按 query 恢复选中项
    await syncDetailFromRoute()
    return
  }
  refreshWebList()
})

onUnmounted(() => {
  // 使在途的服务检测回调失效，避免卸载后写回已销毁页面的状态
  runtimeRefreshSeq++
  easyTierStore.clearPageRefresh()
})
</script>

<style scoped lang="less">
@import url('./styles/page.less');
</style>
