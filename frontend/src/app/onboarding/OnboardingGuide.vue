<template>
  <div
    class="og-overlay"
    role="dialog"
    aria-modal="true"
    aria-labelledby="og-title"
    @keydown="handleKeydown"
  >
    <div ref="cardRef" class="og-card" tabindex="-1">
      <!-- 步骤内容 -->
      <Transition name="og-step" mode="out-in">
        <div :key="step" class="og-body">
          <!-- 欢迎步 -->
          <div v-if="currentStep === 'welcome'" class="og-welcome">
            <img class="og-logo" src="./logo.png" alt="" />
            <h2 id="og-title" class="og-title">{{ t('newOnboarding.welcomeTitle') }}</h2>
            <p class="og-desc">{{ t('newOnboarding.welcomeDesc') }}</p>
          </div>

          <!-- 功能简介步 -->
          <div v-else-if="currentStep === 'features'" class="og-features">
            <h2 id="og-title" class="og-title">{{ t('newOnboarding.featuresTitle') }}</h2>
            <p class="og-sub">{{ t('newOnboarding.featuresDesc') }}</p>
            <div class="og-feature-grid">
              <div v-for="f in features" :key="f.title" class="og-feature">
                <!-- eslint-disable-next-line vue/no-v-html -- 图标为代码内静态 SVG，不含用户输入 -->
                <div class="og-feature-icon" v-html="f.icon"></div>
                <div class="og-feature-text">
                  <div class="og-feature-title">{{ f.title }}</div>
                  <div class="og-feature-desc">{{ f.desc }}</div>
                </div>
              </div>
            </div>
          </div>

          <!-- 本机名（仅在未设置且未勾选不再提示时出现） -->
          <div v-else-if="currentStep === 'hostname'" class="og-hostname">
            <h2 id="og-title" class="og-title">{{ t('newOnboarding.hostnameTitle') }}</h2>
            <p class="og-desc">{{ t('newOnboarding.hostnameDesc') }}</p>
            <LtInput
              v-model="hostnameInput"
              class="og-hostname-input"
              variant="filled"
              :maxlength="64"
              :placeholder="t('newOnboarding.hostnamePlaceholder')"
              :aria-label="t('newOnboarding.hostnameTitle')"
            />
            <label class="og-hostname-dismiss">
              <LtSwitch
                v-model="dismissHostnamePrompt"
                size="sm"
                :aria-label="t('newOnboarding.hostnameDontAsk')"
              />
              <span>{{ t('newOnboarding.hostnameDontAsk') }}</span>
            </label>
          </div>

          <!-- 内核获取方式（桌面可快捷安装，Android 编译期内置，agent 随服务镜像内置） -->
          <div v-else-if="currentStep === 'core'" class="og-install">
            <div class="og-badge">{{ coreBadge }}</div>
            <h2 id="og-title" class="og-title">{{ coreTitle }}</h2>
            <p class="og-desc">{{ coreDesc }}</p>

            <!-- agent：内核已内置，不提供下载按钮；换版本入口在设置 → 内核管理 -->
            <div v-if="platform === 'agent'" class="og-core-action">
              <p v-if="agentCore.status !== 'missing'" class="og-core-hint">
                {{ t('newOnboarding.agentCoreManageHint') }}
              </p>
            </div>

            <!-- 桌面且内核未就绪：提供快捷安装；Android/agent 已内置，浏览器预览无 Tauri API -->
            <div v-if="platform === 'desktop' && !isCoreReady" class="og-core-action">
              <p v-if="coreChecking" class="og-core-hint">
                {{ t('newOnboarding.coreDetecting') }}
              </p>
              <p v-else-if="!canQuickInstall" class="og-core-hint">
                {{ t('newOnboarding.coreBrowserHint') }}
              </p>
              <template v-else>
                <LtButton
                  variant="primary"
                  class="og-install-btn"
                  :disabled="quickBusy"
                  @click="quickInstallCore"
                >
                  {{ quickInstallButtonText }}
                </LtButton>
                <div v-if="quickInstallState === 'downloading'" class="og-download">
                  <div class="og-download-track">
                    <div
                      class="og-download-fill"
                      :style="{ width: (quickProgress ?? 0) + '%' }"
                    ></div>
                  </div>
                  <span class="og-download-text">{{ quickProgressText }}</span>
                </div>
                <p v-else class="og-core-hint">
                  {{ t('newOnboarding.quickInstallHint', { version: DEFAULT_CORE_VERSION }) }}
                </p>
                <p v-if="quickInstallState === 'error'" class="og-core-error" role="alert">
                  {{ t(quickInstallError) }}
                </p>
              </template>
            </div>
          </div>

          <!-- 完成步 -->
          <div v-else class="og-done">
            <div class="og-done-icon">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2.2"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path d="M4.5 12.5l5 5 10-11" />
              </svg>
            </div>
            <h2 id="og-title" class="og-title">{{ t('newOnboarding.doneTitle') }}</h2>
            <p class="og-desc">{{ doneDesc }}</p>
          </div>
        </div>
      </Transition>

      <!-- 底部操作区 -->
      <div class="og-footer">
        <template v-if="currentStep !== 'done'">
          <div class="og-dots">
            <LtButton
              v-for="i in stepOrder.length"
              :key="i"
              variant="text"
              size="md"
              circle
              class="og-dot-btn"
              :disabled="i === stepOrder.length"
              :aria-label="t('newOnboarding.stepLabel', { n: i })"
              :aria-current="i === step ? 'step' : undefined"
              @click="goToStep(i)"
            >
              <span class="og-dot" :class="{ active: i === step }"></span>
            </LtButton>
          </div>
          <div class="og-footer-actions">
            <LtButton v-if="step > 1" variant="ghost" @click="step--">
              {{ t('newOnboarding.prev') }}
            </LtButton>
            <LtButton variant="primary" @click="step++">
              {{ t('newOnboarding.next') }}
            </LtButton>
          </div>
        </template>
        <template v-else>
          <label class="og-check">
            <LtSwitch
              v-model="notShowAgain"
              size="sm"
              :aria-label="t('newOnboarding.notShowAgain')"
            />
            <span>{{ t('newOnboarding.notShowAgain') }}</span>
          </label>
          <div class="og-footer-actions">
            <LtButton v-if="!hasConfigs" variant="ghost" @click="finish">
              {{ t('newOnboarding.doneBtn') }}
            </LtButton>
            <LtButton variant="primary" @click="hasConfigs ? finish() : finishAndCreate()">
              {{ hasConfigs ? t('newOnboarding.doneBtn') : t('newOnboarding.createFirst') }}
            </LtButton>
          </div>
        </template>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * OnboardingGuide — 首次启动引导（4–5 步，含可选的「设置本机名」）
 *
 * 步骤：1 欢迎 → 2 功能简介 →（本机名，未设置且未跳过时）→ 内核获取方式（桌面可快捷
 * 安装，Android 编译期内置，agent 随服务镜像内置）→ 完成；桌面内核不再随安装包内置，内核步骤支持一键测速
 * 加速源、下载并安装默认版本。
 * 结束时勾选“下次不再显示”则写入 localStorage（settings.onboardingDone）持久化，
 * finish 事件交由父组件控制显隐。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { isTauri as isTauriRuntime } from '@tauri-apps/api/core'
import { getCoreDownloadUrl, getCoreFileName } from '@/shared/constants/easytier'
import { DEFAULT_CORE_VERSION } from '@/entities/kernel/kernelCompat'
import {
  resolveAgentCoreView,
  resolveAgentFeatureKinds,
  resolveOnboardingPlatform,
  type AgentCoreView,
  type AgentFeatureKind
} from '@/app/onboarding/onboardingState'
import { useCoreInstall } from '@/shared/composables/useCoreInstall'
import { useMirrorProbe } from '@/shared/composables/useMirrorProbe'
import { useEasyTierStore } from '@/shared/store/easytier'
import { LtButton, LtInput, LtSwitch } from '@/shared/ui'
import { formatBytes } from '@/shared/lib/monitorFormat'
import {
  backendCapabilities,
  backendMode,
  backendPackages,
  backendSettings
} from '@/shared/platform/backend'
import { downloadFile } from '@/shared/platform/fileUtil'
import { isAndroid } from '@/shared/platform/platformUtil'
import { getArch, getOsType } from '@/shared/platform/sysUtil'

const emit = defineEmits<{ finish: [] }>()

const { t } = useI18n()
const router = useRouter()
const easyTierStore = useEasyTierStore()

// 当前步骤序号（1 起）；圆点仅允许在非完成步之间跳转，最后一步通过“下一步”到达
const step = ref(1)
// 本机名步骤仅在未设置且未勾选不再提示时出现
const showHostnameStep =
  !easyTierStore.localHostname.trim() && !easyTierStore.hostnamePromptDismissed
// 步骤顺序：欢迎 → 功能 →（本机名）→ 内核 → 完成
const stepOrder: readonly string[] = showHostnameStep
  ? ['welcome', 'features', 'hostname', 'core', 'done']
  : ['welcome', 'features', 'core', 'done']
const currentStep = computed(() => stepOrder[step.value - 1])
// 本机名输入与“不再提示”：留空且勾选不再提示时持久化，避免下次再弹
const hostnameInput = ref(easyTierStore.localHostname)
const dismissHostnamePrompt = ref(false)
// Android：内核编译期内置，无需下载安装
const isAndroidPlatform = isAndroid()
// agent（浏览器直连 lighttier-agent）：内核随服务镜像内置，没有本机 Tauri 能力
const isAgentMode = backendMode() === 'agent'
// 平台分支：功能/内核/完成步的文案与操作按此选择
const platform = resolveOnboardingPlatform({ android: isAndroidPlatform, agent: isAgentMode })
// Web 配置只在服务端声明该能力时宣传；未放开时用另一项 agent 特性补位
const agentWebCapable = isAgentMode && backendCapabilities().web
// agent 内核状态由 packages 接口推导：浏览器探测值在 agent 下不是安装信号
const agentCore = ref<AgentCoreView>({ status: 'unknown', version: null })
// 是否已有配置：决定完成页主 CTA（创建第一个配置 / 结束引导）
const hasConfigs = computed(() => easyTierStore.configList.length > 0)
// 浏览器 Mock 的版本探测返回默认值，不代表真实安装；仅 Tauri 桌面探测成功才算内核就绪
const isCoreReady = computed(() =>
  platform === 'agent'
    ? agentCore.value.status === 'ready'
    : isTauriRuntime() && !!easyTierStore.detectedCoreVersion
)
// 仅桌面 Tauri 支持快捷安装（Android 与 agent 内核已内置，浏览器无 Tauri API）
const canQuickInstall = computed(() => platform === 'desktop' && isTauriRuntime())
// App 启动即触发内核探测，未出结果前不展示安装按钮，避免与探测结果打架
const coreChecking = computed(
  () => platform === 'desktop' && !isCoreReady.value && easyTierStore.coreVersionDetecting
)
// 下次不再显示（默认勾选：完成引导后不再出现，取消勾选则每次启动显示）
const notShowAgain = ref(true)

// 快捷安装内核：测速选源 → 下载默认版本 → 解压安装，进度与错误就地反馈
type QuickInstallState = 'idle' | 'probing' | 'downloading' | 'installing' | 'error'
const quickInstallState = ref<QuickInstallState>('idle')
// 失败提示保存 i18n key，语言切换后随模板重新翻译
const quickInstallError = ref('newOnboarding.quickInstallDownloadFail')
const quickReceived = ref(0)
const quickTotal = ref<number | null>(null)
const { installCore } = useCoreInstall()
const { downloadFromMirrors } = useMirrorProbe()

const quickBusy = computed(() =>
  ['probing', 'downloading', 'installing'].includes(quickInstallState.value)
)
const quickProgress = computed(() =>
  quickTotal.value && quickTotal.value > 0
    ? Math.min(100, Math.round((quickReceived.value / quickTotal.value) * 100))
    : null
)
const quickProgressText = computed(() => {
  const received = formatBytes(quickReceived.value)
  if (quickProgress.value === null) return received
  return `${quickProgress.value}% · ${received} / ${formatBytes(quickTotal.value)}`
})
const quickInstallButtonText = computed(() => {
  switch (quickInstallState.value) {
    case 'probing':
      return t('newOnboarding.quickInstallProbing')
    case 'downloading':
      return t('newOnboarding.quickInstallDownloading')
    case 'installing':
      return t('newOnboarding.quickInstallInstalling')
    case 'error':
      return t('newOnboarding.quickInstallRetry')
    default:
      return t('newOnboarding.quickInstall')
  }
})

// 内核步文案：桌面按探测结果切换就绪 / 待安装，Android 与 agent 内核已内置
const coreBadge = computed(() => {
  if (platform === 'agent') return t('newOnboarding.agentBuiltinBadge')
  if (platform === 'android') return t('newOnboarding.androidBuiltinBadge')
  return isCoreReady.value ? t('newOnboarding.coreReadyBadge') : t('newOnboarding.coreSetupBadge')
})
const coreTitle = computed(() => {
  if (platform === 'agent') return t('newOnboarding.agentBuiltinTitle')
  if (platform === 'android') return t('newOnboarding.androidBuiltinTitle')
  return isCoreReady.value ? t('newOnboarding.coreReadyTitle') : t('newOnboarding.coreSetupTitle')
})
const coreDesc = computed(() => {
  if (platform === 'agent') {
    if (agentCore.value.status === 'ready') {
      return t('newOnboarding.agentBuiltinDesc', { version: agentCore.value.version })
    }
    if (agentCore.value.status === 'missing') return t('newOnboarding.agentCoreMissingDesc')
    return t('newOnboarding.agentBuiltinDescNoVersion')
  }
  if (platform === 'android') return t('newOnboarding.androidBuiltinDesc')
  return isCoreReady.value
    ? t('newOnboarding.coreReadyDesc', { version: easyTierStore.detectedCoreVersion })
    : t('newOnboarding.coreSetupDesc')
})
const doneDesc = computed(() => {
  if (platform === 'agent') return t('newOnboarding.agentDoneDesc')
  if (platform === 'android') return t('newOnboarding.androidDoneDesc')
  return isCoreReady.value ? t('newOnboarding.installDoneDesc') : t('newOnboarding.corePendingDesc')
})

let quickInstallAbort: AbortController | null = null

const quickInstallCore = async () => {
  if (!canQuickInstall.value || quickBusy.value) return
  quickInstallAbort?.abort()
  const abortController = new AbortController()
  quickInstallAbort = abortController
  const version = DEFAULT_CORE_VERSION
  const filename = getCoreFileName(getOsType(), getArch(), version)
  quickInstallError.value = ''
  quickReceived.value = 0
  quickTotal.value = null
  try {
    quickInstallState.value = 'probing'
    // 按真实吞吐选源并逐源重试（与设置页同一规则：HEAD 快≠下载快）
    const downloaded = await downloadFromMirrors(
      (base) => getCoreDownloadUrl(base, version, filename),
      async (url, { lastAttempt }) => {
        quickInstallState.value = 'downloading'
        return downloadFile(
          url,
          (progress) => {
            quickReceived.value = progress.received
            quickTotal.value = progress.total
          },
          {
            responseTimeoutMs: 15000,
            stallTimeoutMs: 15000,
            // 最后一个候选不再按速度放弃：慢也比下载失败好
            minSpeedBps: lastAttempt ? 0 : 40 * 1024,
            signal: abortController.signal
          }
        )
      },
      { signal: abortController.signal }
    )
    if (abortController.signal.aborted) return
    if (!downloaded) {
      quickInstallState.value = 'error'
      quickInstallError.value = 'newOnboarding.quickInstallDownloadFail'
      return
    }
    quickInstallState.value = 'installing'
    const installed = await installCore(version)
    if (abortController.signal.aborted) return
    if (!installed) {
      quickInstallState.value = 'error'
      quickInstallError.value = 'newOnboarding.quickInstallInstallFail'
      return
    }
    // 安装流程会置停止标记，恢复后用户可正常启动实例
    easyTierStore.stopLoop = false
    quickInstallState.value = 'idle'
  } catch (e) {
    if (abortController.signal.aborted) return
    console.error('快捷安装内核失败:', e)
    quickInstallState.value = 'error'
    quickInstallError.value = 'newOnboarding.quickInstallDownloadFail'
  } finally {
    if (quickInstallAbort === abortController) quickInstallAbort = null
  }
}

// 焦点管理：打开时记录来源并聚焦引导卡片，关闭时还原
const cardRef = ref<HTMLElement | null>(null)
let prevFocus: HTMLElement | null = null

// 功能步的 agent 平台特性：Web 配置（能力位放开后）与两项服务端形态特性
const agentFeature = (kind: AgentFeatureKind) => {
  if (kind === 'web') {
    return {
      title: t('newOnboarding.feature3Title'),
      desc: t('newOnboarding.feature3Desc'),
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 2.5 15.4 0 18M12 3c-2.5 2.6-2.5 15.4 0 18"/></svg>'
    }
  }
  if (kind === 'managed') {
    return {
      title: t('newOnboarding.agentManagedTitle'),
      desc: t('newOnboarding.agentManagedDesc'),
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="4" y="4" width="16" height="6" rx="1.5"/><rect x="4" y="14" width="16" height="6" rx="1.5"/><path d="M8 7h.01M8 17h.01"/></svg>'
    }
  }
  return {
    title: t('newOnboarding.agentAccessTitle'),
    desc: t('newOnboarding.agentAccessDesc'),
    icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M6.5 6.5h.01M9.5 6.5h.01"/></svg>'
  }
}

// 核心功能简介（以快速上手为目标）；Web 配置与 Windows 服务仅桌面端，
// Android 展示主题与锁屏，agent 展示 Web 配置（能力位放开后）与服务端托管
const features = computed(() => {
  const common = [
    {
      title: t('newOnboarding.feature1Title'),
      desc: t('newOnboarding.feature1Desc'),
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="6" cy="6" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="12" cy="18" r="2.5"/><path d="M8.3 7.2l3.4 8.5M15.7 7.2l-3.4 8.5"/></svg>'
    },
    {
      title: t('newOnboarding.feature2Title'),
      desc: t('newOnboarding.feature2Desc'),
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M5 20V12M12 20V5M19 20v-6"/></svg>'
    }
  ]
  if (platform === 'agent') {
    return [...common, ...resolveAgentFeatureKinds(agentWebCapable).map(agentFeature)]
  }
  const platformFeatures =
    platform === 'android'
      ? [
          {
            title: t('newOnboarding.androidThemeTitle'),
            desc: t('newOnboarding.androidThemeDesc'),
            icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>'
          },
          {
            title: t('newOnboarding.androidLockTitle'),
            desc: t('newOnboarding.androidLockDesc'),
            icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>'
          }
        ]
      : [
          {
            title: t('newOnboarding.feature3Title'),
            desc: t('newOnboarding.feature3Desc'),
            icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 2.5 15.4 0 18M12 3c-2.5 2.6-2.5 15.4 0 18"/></svg>'
          },
          {
            title: t('newOnboarding.feature4Title'),
            desc: t('newOnboarding.feature4Desc'),
            icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="3.2"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M18.7 5.3l-2.1 2.1M7.4 16.6l-2.1 2.1"/></svg>'
          }
        ]
  return [...common, ...platformFeatures]
})

// 圆点跳转：只允许非完成步，完成步通过底部“下一步”到达
const goToStep = (i: number) => {
  if (i >= 1 && i <= stepOrder.length - 1) step.value = i
}

// 键盘焦点圈定：Tab/Shift+Tab 在引导卡片内循环，不逃逸到背景页面
const getFocusable = (): HTMLElement[] => {
  const root = cardRef.value
  if (!root) return []
  return Array.from(
    root.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
    )
  ).filter((el) => el.offsetParent !== null)
}

const handleKeydown = (e: KeyboardEvent) => {
  if (e.key !== 'Tab') return
  const root = cardRef.value
  if (!root) return
  const items = getFocusable()
  if (!items.length) {
    e.preventDefault()
    root.focus()
    return
  }
  const first = items[0]
  const last = items[items.length - 1]
  const active = document.activeElement
  if (!root.contains(active)) {
    e.preventDefault()
    first.focus()
    return
  }
  if (e.shiftKey && (active === first || active === root)) {
    e.preventDefault()
    last.focus()
  } else if (!e.shiftKey && active === last) {
    e.preventDefault()
    first.focus()
  }
}

// 按勾选状态持久化：勾选记为已完成；取消勾选则移除标记，下次启动仍显示。
// agent 额外写服务端，换地址打开也只提示一次；写失败保留本地结果，不阻断关闭。
const persistOnboardingChoice = () => {
  if (notShowAgain.value) {
    localStorage.setItem('settings.onboardingDone', 'true')
  } else {
    localStorage.removeItem('settings.onboardingDone')
  }
  if (isAgentMode) {
    backendSettings()
      .put({ onboardingDone: notShowAgain.value })
      .catch(() => {
        /* 服务端写入失败时本地标记仍然生效 */
      })
  }
}

// 本机名随引导保存：有值则写本机名；留空且勾选不再提示则记录跳过。
// agent 以服务端为准（跨浏览器一致），写入失败不阻断关闭。
const persistHostname = () => {
  const previous = easyTierStore.localHostname
  const value = hostnameInput.value.trim()
  const dismissed = !value && dismissHostnamePrompt.value
  easyTierStore.localHostname = value
  if (dismissed) easyTierStore.hostnamePromptDismissed = true
  if (!isAgentMode) return
  const patch: { localHostname?: string; hostnamePromptDismissed?: boolean } = {}
  if (value !== previous) patch.localHostname = value
  if (dismissed) patch.hostnamePromptDismissed = true
  if (Object.keys(patch).length) {
    backendSettings()
      .put(patch)
      .catch(() => {
        /* 服务端写入失败时本地已保存，下次打开设置可再改 */
      })
  }
}

// 结束引导
const finish = () => {
  persistHostname()
  persistOnboardingChoice()
  emit('finish')
}

// 结束引导并直达新建配置（桌面进入配置列表并打开新增弹窗，Android 进入新增页）
const finishAndCreate = () => {
  persistHostname()
  persistOnboardingChoice()
  emit('finish')
  router.push(isAndroidPlatform ? '/new/config-add' : '/new/config?create=1')
}

onMounted(() => {
  prevFocus = document.activeElement as HTMLElement | null
  // 完成页需要判断是否已有配置；尚未加载时补一次
  if (!easyTierStore.configListLoaded) {
    easyTierStore.loadConfigFiles()
  }
  // agent：内核随镜像内置，就绪状态只能由服务端 packages 推导；失败降级为通用文案
  if (isAgentMode) {
    backendPackages()
      .list()
      .then(
        (info) => {
          agentCore.value = resolveAgentCoreView(info, true)
        },
        () => {
          agentCore.value = { status: 'unknown', version: null }
        }
      )
  }
  nextTick(() => cardRef.value?.focus())
})

// 关闭引导后把焦点还原到打开前的元素
onBeforeUnmount(() => {
  quickInstallAbort?.abort()
  quickInstallAbort = null
  prevFocus?.focus?.()
})
</script>

<style scoped>
.og-overlay {
  position: fixed;
  top: 0;
  left: 0;
  z-index: 9000;
  display: flex;
  width: 100%;
  height: 100%;
  background: var(--theme-bg, #fdf8f4);
  justify-content: center;
  align-items: center;
}

.og-card {
  display: flex;
  width: 520px;
  max-width: calc(100vw - 64px);
  min-height: 380px;
  padding: 36px 40px 24px;
  background: var(--theme-bg-card, #fff);
  border: 1px solid var(--theme-border-light, #f5ede6);
  border-radius: var(--theme-radius-xl, 18px);
  box-shadow: var(--theme-shadow-md, 0 12px 36px rgb(74 55 40 / 7%));

  /* 全局 reset 仅对表单控件设 border-box；此处 width/max-width 需含 padding/border，
     否则窄屏下 100vw-64px 的上限只约束内容盒，卡片被撑到贴边 */
  box-sizing: border-box;
  animation: og-card-in var(--theme-duration-slow) var(--theme-ease-out);
  flex-direction: column;
}

/* 容器仅作为程序化焦点落点，不显示焦点环 */
.og-card:focus {
  outline: none;
}

@keyframes og-card-in {
  from {
    opacity: 0;
    transform: translateY(16px) scale(0.97);
  }

  to {
    opacity: 1;
    transform: none;
  }
}

.og-body {
  display: flex;
  flex: 1;
  min-height: 0;
}

/* 步骤切换动画 */
.og-step-enter-active {
  transition:
    opacity var(--theme-duration) var(--theme-ease-out),
    transform var(--theme-duration) var(--theme-ease-out);
}

.og-step-leave-active {
  transition:
    opacity var(--theme-duration-fast) var(--theme-ease-in),
    transform var(--theme-duration-fast) var(--theme-ease-in);
}

.og-step-enter-from {
  opacity: 0;
  transform: translateX(24px);
}

.og-step-leave-to {
  opacity: 0;
  transform: translateX(-24px);
}

/* 欢迎步 */
.og-welcome {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  width: 100%;
  text-align: center;
}

.og-logo {
  width: 64px;
  height: 64px;
  margin-bottom: 20px;
  object-fit: contain;
}

/* 功能简介步 */
.og-features {
  width: 100%;
}

.og-features .og-title,
.og-features .og-sub {
  text-align: center;
}

.og-sub {
  margin: 0 0 22px;
  font-size: 12px;
  color: var(--theme-text-secondary, #7a6e5e);
}

.og-feature-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}

.og-feature {
  display: flex;
  gap: 12px;
  padding: 14px;
  background: var(--theme-bg-tag, #f5ede6);
  border-radius: var(--theme-radius-md, 12px);
  align-items: flex-start;
}

.og-feature-icon {
  display: flex;
  width: 36px;
  height: 36px;
  color: var(--theme-accent-primary, #e8a0a0);
  background: rgb(var(--theme-accent-primary-rgb, 232, 160, 160), 0.12);
  border-radius: var(--theme-radius-sm, 10px);
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
}

.og-feature-icon svg {
  width: 20px;
  height: 20px;
}

.og-feature-title {
  font-family: var(--theme-font-display, 'Inter', sans-serif);
  font-size: 13px;
  font-weight: 600;
  color: var(--theme-text-primary, #4a3728);
}

.og-feature-desc {
  margin-top: 3px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--theme-text-secondary, #7a6e5e);
}

/* 本机名步骤：输入 + 不再提示 */
.og-hostname {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  width: 100%;
  text-align: center;
}

.og-hostname-input {
  width: 300px;
  max-width: 100%;
  margin-top: 18px;
}

.og-hostname-dismiss {
  display: flex;
  gap: 8px;
  align-items: center;
  margin-top: 14px;
  font-size: 12px;
  color: var(--theme-text-secondary, #756a5b);
  cursor: pointer;
  user-select: none;
}

/* 内核步 */
.og-install {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  width: 100%;
  text-align: center;
}

.og-badge {
  padding: 5px 16px;
  margin-bottom: 16px;
  font-family: var(--theme-font-display, 'Inter', sans-serif);
  font-size: 14px;
  font-weight: 600;
  letter-spacing: 0.5px;
  color: var(--theme-accent-primary, #e8a0a0);
  background: rgb(var(--theme-accent-primary-rgb, 232, 160, 160), 0.14);
  border-radius: var(--theme-radius-pill, 100px);
}

/* 快捷安装：按钮、下载进度与就地提示 */
.og-core-action {
  display: flex;
  flex-direction: column;
  gap: 10px;
  align-items: center;
  width: 100%;
  margin-top: 20px;
}

.og-install-btn {
  min-width: 160px;
}

.og-core-hint {
  max-width: 380px;
  margin: 0;
  font-size: 11px;
  line-height: 1.6;
  color: var(--theme-text-secondary, #7a6e5e);
}

.og-core-error {
  max-width: 380px;
  margin: 0;
  font-size: 11.5px;
  line-height: 1.6;
  color: var(--theme-color-danger, #e57373);
}

.og-download {
  display: flex;
  flex-direction: column;
  gap: 6px;
  align-items: center;
  width: 100%;
  max-width: 320px;
}

.og-download-track {
  width: 100%;
  height: 6px;
  overflow: hidden;
  background: var(--theme-border-light, #f5ede6);
  border-radius: var(--theme-radius-pill, 100px);
}

.og-download-fill {
  height: 100%;
  background: var(--theme-accent-primary, #e8a0a0);
  border-radius: inherit;
  transition: width var(--theme-duration-fast) var(--theme-ease-out);
}

.og-download-text {
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: var(--theme-text-secondary, #7a6e5e);
}

/* 完成步 */
.og-done {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  width: 100%;
  text-align: center;
}

.og-done-icon {
  display: flex;
  width: 56px;
  height: 56px;
  margin-bottom: 16px;
  color: var(--theme-color-success, #7fba8a);
  background: rgb(var(--theme-color-success-rgb, 127, 186, 138), 0.14);
  border-radius: var(--theme-radius-round, 50%);
  align-items: center;
  justify-content: center;
}

.og-done-icon svg {
  width: 28px;
  height: 28px;
}

/* 通用标题与描述 */
.og-title {
  margin: 0 0 8px;
  font-family: var(--theme-font-display, 'Inter', sans-serif);
  font-size: 20px;
  font-weight: 600;
  color: var(--theme-text-primary, #4a3728);
}

.og-desc {
  max-width: 380px;
  margin: 0;
  font-size: 13px;
  line-height: 1.7;
  color: var(--theme-text-secondary, #7a6e5e);
}

/* 底部操作区 */
.og-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-top: 20px;
  margin-top: 20px;
  border-top: 1px solid var(--theme-border-light, #f5ede6);
}

.og-dots {
  display: flex;
  gap: 0;
}

/* 完成步不能直接点击，保留进度指示 */
.og-dots .og-dot-btn:disabled {
  cursor: default;
  opacity: 1;
}

.og-dot {
  width: 8px;
  height: 8px;
  background: var(--theme-border, #ede4db);
  border-radius: var(--theme-radius-round, 50%);
  transition:
    width var(--theme-duration) var(--theme-ease-out),
    background-color var(--theme-duration) var(--theme-ease-out),
    border-radius var(--theme-duration) var(--theme-ease-out);
}

.og-dot.active {
  width: 22px;
  background: var(--theme-accent-primary, #e8a0a0);
  border-radius: var(--theme-radius-pill, 100px);
}

.og-footer-actions {
  display: flex;
  gap: 10px;
}

/* 单选框 */
.og-check {
  display: flex;
  gap: 8px;
  align-items: center;
  font-size: 12px;
  color: var(--theme-text-secondary, #7a6e5e);
  cursor: pointer;
  user-select: none;
}

/* 窄屏（含 Android）：收窄内边距、功能改单列、底栏允许换行，避免横向溢出 */
@media (height <= 480px) and (orientation: landscape) {
  .og-card {
    min-height: 344px;
    padding: 20px 32px 16px;
  }

  .og-logo {
    width: 52px;
    height: 52px;
    margin-bottom: 14px;
  }

  .og-sub {
    margin-bottom: 14px;
  }

  .og-feature-grid {
    gap: 10px;
  }

  .og-feature {
    gap: 10px;
    padding: 12px;
  }

  .og-badge {
    margin-bottom: 12px;
  }

  .og-core-action {
    margin-top: 14px;
  }

  .og-done-icon {
    width: 48px;
    height: 48px;
    margin-bottom: 12px;
  }

  .og-footer {
    padding-top: 12px;
    margin-top: 12px;
  }
}

@media (width <= 640px) {
  .og-card {
    padding: 28px 24px 20px;
  }

  .og-feature-grid {
    grid-template-columns: 1fr;
  }

  .og-footer {
    flex-wrap: wrap;
    gap: 12px;
  }

  .og-footer-actions {
    margin-left: auto;
  }
}
</style>
