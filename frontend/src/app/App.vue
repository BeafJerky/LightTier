<script lang="ts" setup>
/**
 * 应用根组件
 *
 * 职责：全局容器（ConfigGlobal）+ 锁屏门禁 + 首次引导屏，以及平台初始化：
 * - 桌面：托盘注册、窗口状态恢复与越界校正、最小化到托盘、聚焦时重新锁屏
 * - Android：VPN 事件监听注册、回前台同步 VPN 状态、edge-to-edge 安全区（CSS 变量注入）
 */
import ConfigGlobal from '@/app/providers/ConfigGlobal/index.vue'
import OnboardingGuide from '@/app/onboarding/OnboardingGuide.vue'
import StartupTasks from '@/app/StartupTasks.vue'
import { LtButton, LtGlyph, LtInput } from '@/shared/ui'
import { useEasyTierStore } from '@/shared/store/easytier'
import { checkDir } from '@/shared/platform/fileUtil'
import { initTray } from '@/shared/platform/trayUtil'
import { restoreStateCurrent, StateFlags } from '@tauri-apps/plugin-window-state'
// 引入 Tauri API（getCurrentWindow 供窗口显隐/聚焦事件，currentMonitor 供窗口越界校正）
import { currentMonitor, getCurrentWindow } from '@tauri-apps/api/window'
import { emit } from '@tauri-apps/api/event'
import { isTauri as isTauriRuntime } from '@tauri-apps/api/core'
import { isAndroid } from '@/shared/platform/platformUtil'
import { migrateLockPassword, verifyLockPassword } from '@/shared/platform/lockUtil'
import { installContextMenuGuard } from '@/shared/lib/contextMenuGuard'
import { registerMobileVpnListeners, syncMobileVpnStatus } from '@/shared/platform/mobileVpn'
import { backendMode, backendSettings } from '@/shared/platform/backend'
import { resolveOnboardingGate } from '@/app/onboarding/onboardingState'
import { useAgentSessionStore } from '@/shared/store/agentSession'
import { nextTick, onBeforeMount, onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()

const easytierStore = useEasyTierStore()

const isLocked = ref(false)
const inputPassword = ref('')
const lockError = ref(false)
const lockInputRef = ref<InstanceType<typeof LtInput> | null>(null)
const isFirstLoad = ref(true)
let unlistenFocus: (() => void) | null = null
let uninstallContextMenuGuard: (() => void) | null = null
// Android：托盘/窗口状态插件仅桌面注册；VPN 事件监听需在此注册
const isAndroidPlatform = isAndroid()
// 浏览器 Mock 无 Tauri API：托盘/窗口/资源目录初始化全部跳过
const isTauriPlatform = isTauriRuntime()
// agent 模式（浏览器直连 lighttier-agent）没有托盘 / 窗口 / 资源目录 / 锁屏：
// 下列平台初始化整段跳过，登录门禁由路由守卫负责；首次引导只在会话已认证后显示
const isAgentMode = backendMode() === 'agent'
// 首次引导屏：桌面/Android 只看本地标记；agent 登录后以服务端状态为准（见下方同步）
const showOnboarding = ref(
  !isAgentMode && localStorage.getItem('settings.onboardingDone') !== 'true'
)
// agent 会话状态：引导需等登录 / 初始化完成后才出现，避免盖住登录页
const agentSession = useAgentSessionStore()
let onVisibilityChange: (() => void) | null = null

// agent：引导完成状态存服务端，跨地址/浏览器只提示一次；
// 本地已完成而服务端未记录（老用户升级）时静默回写，避免再看一次引导。
const syncAgentOnboarding = async () => {
  const localDone = localStorage.getItem('settings.onboardingDone') === 'true'
  let serverDone: boolean | null = null
  try {
    const settings = await backendSettings().get()
    serverDone = settings.onboardingDone
    // 本机名与引导提示状态以服务端为准，供新建/导入与引导屏同步读取
    easytierStore.localHostname = settings.localHostname
    easytierStore.hostnamePromptDismissed = settings.hostnamePromptDismissed
  } catch {
    /* 读取失败回退本地标记，不阻断进入应用 */
  }
  const gate = resolveOnboardingGate({ agent: true, serverDone, localDone })
  if (gate.syncServer) {
    backendSettings()
      .put({ onboardingDone: true })
      .catch(() => {
        /* 回写失败下次登录重试 */
      })
  }
  showOnboarding.value = gate.show
}

watch(
  () => agentSession.authenticated,
  (authenticated) => {
    if (isAgentMode && authenticated) void syncAgentOnboarding()
  },
  { immediate: true }
)

// 锁定窗口：清空输入并显示锁屏（聚焦监听 / 首次启动共用）
const lockNow = () => {
  isLocked.value = true
  inputPassword.value = ''
  lockError.value = false
}

// 校验密码解锁；store 存的是加盐校验串（sha256$salt$hash，旧版明文在启动时迁移，绝不存明文）
const unlock = () => {
  if (verifyLockPassword(inputPassword.value, easytierStore.lockPassword)) {
    isLocked.value = false
    inputPassword.value = ''
    lockError.value = false
    isFirstLoad.value = false
  } else {
    lockError.value = true
    // 保持焦点并选中已输入内容，方便直接重输
    nextTick(() => {
      lockInputRef.value?.focus()
      lockInputRef.value?.select()
    })
  }
}

watch(isLocked, (v) => {
  if (v) {
    nextTick(() => lockInputRef.value?.focus())
  }
})

onBeforeMount(async () => {
  // agent 模式：无托盘 / 窗口状态 / 资源目录 / 锁屏密码，整段跳过
  if (isAgentMode) return
  // 桌面 Tauri：托盘与窗口状态恢复（对应插件仅在桌面注册）
  if (!isAndroidPlatform && isTauriPlatform) {
    initTray()
    uninstallContextMenuGuard = installContextMenuGuard()
    restoreStateCurrent(StateFlags.ALL).catch(() => {
      /* 窗口状态恢复失败不阻断启动 */
    })
  }
  // Tauri（桌面/Android）：资源目录就绪；浏览器 Mock 跳过
  if (isTauriPlatform) {
    checkDir().catch(() => {
      /* 资源目录创建失败不阻断启动 */
    })
    easytierStore.setConfigPath().catch(() => {
      /* 配置路径读取失败时保留空值，由 Mock/文件操作降级 */
    })
  }
  // 锁屏密码迁移（M-06）：旧版明文持久化值升级为加盐校验串（已是哈希/为空则不变）
  easytierStore.lockPassword = migrateLockPassword(easytierStore.lockPassword)
})

onMounted(async () => {
  // 探测已安装内核版本（非阻塞）：表单/CLI/服务安装按此版本适配
  // 必须在 agent 早退之前：agent 模式没有窗口/托盘，但同样要显示内核版本适配提示
  easytierStore.detectCoreVersion().catch(() => {
    /* 探测失败保留 null，按宽松策略展示全部字段 */
  })

  // agent 模式：不显示桌面窗口、不恢复源码目录、不锁屏、不跑托盘驻留逻辑
  if (isAgentMode) return
  // 桌面 Tauri：显示窗口、校正越界位置并通知后端（浏览器 Mock 无窗口 API）
  if (isTauriPlatform && !isAndroidPlatform) {
    // 显示窗口（配置文件中设置为初始不可见，现在前端已加载完成）
    getCurrentWindow()
      .show()
      .catch((e) => {
        console.error('Failed to show window:', e)
      })

    // 5.14 兜底 B：窗口状态恢复后校验是否越出屏幕（多显示器/分辨率变化场景），越界则居中，避免窗口"丢失"
    currentMonitor()
      .then(async (monitor) => {
        if (!monitor) return
        const win = getCurrentWindow()
        const pos = await win.outerPosition()
        const size = await win.outerSize()
        const outOfScreen =
          pos.x + size.width < monitor.position.x ||
          pos.y + size.height < monitor.position.y ||
          pos.x > monitor.position.x + monitor.size.width ||
          pos.y > monitor.position.y + monitor.size.height
        if (outOfScreen) {
          await win.center()
          console.log('[WindowState] restored position out of screen, centered')
        }
      })
      .catch(() => {
        /* 窗口监控获取失败时保持原位置 */
      })

    // 发送事件通知后端，前端已准备就绪
    emit('frontend-ready').catch((e) => {
      console.error('Failed to emit frontend-ready event:', e)
    })
  }

  // 检查是否需要锁定（首次启动）
  if (easytierStore.lockPassword && isFirstLoad.value) {
    lockNow()
  }

  // 窗口重新聚焦时重新锁定（覆盖托盘唤醒 hide→show、从其他窗口切回等场景；仅桌面 Tauri）
  if (isTauriPlatform && !isAndroidPlatform) {
    getCurrentWindow()
      .onFocusChanged(({ payload }) => {
        if (payload && easytierStore.lockPassword && !isLocked.value) {
          lockNow()
        }
      })
      .then((unlisten) => {
        unlistenFocus = unlisten
      })
      .catch((e) => {
        console.error('Failed to listen focus event:', e)
      })
  }

  // Android：注册 VPN 插件事件监听（vpn_service_start → TUN fd 注入），首帧后再同步一次 VPN 状态
  // 浏览器 Mock 下 ?platform=android 仅用于布局验收，无 Tauri 事件系统
  if (isAndroidPlatform && isTauriPlatform) {
    registerMobileVpnListeners().catch((e) => {
      console.error('Failed to register mobile vpn listeners:', e)
    })
    // 启动期同步会派发到主线程，与 onPageLoaded 抢插件锁（tauri#14694 交叉死锁）；
    // 调用已改走不持锁的应用命令，这里再延后到首帧，降低启动竞态。
    const syncVpnAfterFirstPaint = () => {
      window.setTimeout(() => {
        syncMobileVpnStatus()
      }, 300)
    }
    if (document.readyState === 'complete') {
      syncVpnAfterFirstPaint()
    } else {
      window.addEventListener('load', syncVpnAfterFirstPaint, { once: true })
    }
    // 回到前台时重新同步（覆盖系统设置里手动断开 VPN 的场景）
    onVisibilityChange = () => {
      if (!document.hidden) syncMobileVpnStatus()
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
  }

  // 检查是否启动后最小化到托盘（桌面 Tauri 专属行为）
  const minimizeOnStart = localStorage.getItem('settings.minimizeOnStart') === 'true'
  if (minimizeOnStart && !isAndroidPlatform && isTauriPlatform) {
    const window = getCurrentWindow()
    await window.hide().catch((e) => {
      console.error('Failed to hide window:', e)
    })
  }
})

onUnmounted(() => {
  unlistenFocus?.()
  uninstallContextMenuGuard?.()
  if (onVisibilityChange) {
    document.removeEventListener('visibilitychange', onVisibilityChange)
    onVisibilityChange = null
  }
})
</script>

<template>
  <ConfigGlobal>
    <RouterView v-if="!isLocked" />
    <div v-else class="lock-screen">
      <div class="lock-card">
        <div class="lock-icon"><LtGlyph name="lock" :size="22" /></div>
        <h2 class="lock-title">{{ t('newLock.title') }}</h2>
        <p class="lock-sub">{{ t('newLock.subtitle') }}</p>
        <LtInput
          ref="lockInputRef"
          v-model="inputPassword"
          class="lock-input"
          :class="{ error: lockError }"
          variant="filled"
          type="password"
          size="lg"
          :placeholder="t('newLock.placeholder')"
          :aria-label="t('newLock.passwordLabel')"
          autocomplete="current-password"
          :aria-invalid="lockError"
          :aria-describedby="lockError ? 'lock-error' : undefined"
          @input="lockError = false"
          @keyup.enter="unlock"
        />
        <p v-if="lockError" id="lock-error" class="lock-error" role="alert">
          {{ t('newLock.error') }}
        </p>
        <LtButton
          variant="primary"
          size="lg"
          block
          class="lock-btn"
          :disabled="!inputPassword"
          @click="unlock"
        >
          {{ t('newLock.unlock') }}
        </LtButton>
      </div>
    </div>
    <!-- 首次引导屏：解锁后显示（锁屏优先级更高；agent 需已认证，避免盖住登录页） -->
    <OnboardingGuide
      v-if="(!isAgentMode || agentSession.authenticated) && !isLocked && showOnboarding"
      @finish="showOnboarding = false"
    />
    <!-- 启动后台任务：出口路由残留清理反馈（需在 NotificationProvider 内；agent 模式跳过） -->
    <StartupTasks v-if="!isAgentMode" />
  </ConfigGlobal>
</template>

<style lang="less">
.size {
  width: 100%;
  height: 100%;
}

html,
body {
  padding: 0 !important;
  margin: 0;
  overflow: hidden;
  .size;

  #app {
    .size;

    padding: var(--lt-safe-area-top, 0) var(--lt-safe-area-right, 0) var(--lt-safe-area-bottom, 0)
      var(--lt-safe-area-left, 0);

    /* Android edge-to-edge 安全区：原生侧把系统栏/挖孔尺寸注入四边变量（桌面端为 0） */
    box-sizing: border-box;
  }
}

.lock-screen {
  position: fixed;
  top: 0;
  left: 0;
  z-index: 9999;
  display: flex;
  width: 100%;
  height: 100%;
  background: var(--theme-bg, #faf6f2);
  justify-content: center;
  align-items: center;
}

.lock-card {
  width: 340px;
  padding: 40px 36px;
  text-align: center;
  background: var(--theme-bg-card, #fff);
  border: 1px solid var(--theme-border-light, #f5ede6);
  border-radius: var(--theme-radius-xl, 18px);
  box-shadow: var(--theme-shadow-md, 0 8px 32px rgb(0 0 0 / 10%));
  animation: lock-card-in var(--theme-duration-slow) var(--theme-ease-out);
}

@keyframes lock-card-in {
  from {
    opacity: 0;
    transform: translateY(12px) scale(0.97);
  }

  to {
    opacity: 1;
    transform: none;
  }
}

.lock-icon {
  display: flex;
  width: 48px;
  height: 48px;
  margin: 0 auto 14px;
  font-size: 22px;
  color: var(--theme-accent-primary, #e8a0a0);
  background: rgb(var(--theme-accent-primary-rgb, 232, 160, 160), 0.12);
  border-radius: var(--theme-radius-round, 50%);
  align-items: center;
  justify-content: center;
}

.lock-title {
  margin: 0 0 6px;
  font-family: var(--theme-font-display, 'Inter', sans-serif);
  font-size: 17px;
  font-weight: 600;
  color: var(--theme-text-primary, #4a3728);
}

.lock-sub {
  margin: 0 0 20px;
  font-size: 12px;
  color: var(--theme-text-secondary, #7a6e5e);
}

.lock-input.error :deep(.n-input__border),
.lock-input.error :deep(.n-input__state-border) {
  border-color: var(--theme-color-danger, #e57373);
}

.lock-error {
  margin: 8px 0 0;
  font-size: 11px;
  color: var(--theme-color-danger, #e57373);
}

.lock-btn {
  margin-top: 16px;
}
</style>
