<template>
  <div class="fab-root" ref="fabRoot" @keydown.esc="handleEscape">
    <!-- 展开菜单 -->
    <Transition name="fab-menu">
      <div
        v-if="menuOpen"
        ref="menuRef"
        class="fab-menu"
        role="menu"
        :aria-label="t('newCommon.quickActions')"
        @keydown="handleMenuKeydown"
      >
        <!-- 刷新配置 -->
        <LtButton variant="bare" class="fab-menu-item" role="menuitem" @click="handleRefresh">
          <svg
            class="fab-menu-icon"
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
          >
            <path d="M23 4v6h-6M1 20v-6h6" />
            <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
          </svg>
          <span>{{ t('newCommon.refreshConfig') }}</span>
        </LtButton>
        <!-- 检查更新：直达关于页并自动检查一次（agent 无应用内更新能力时隐藏） -->
        <LtButton
          v-if="showCheckUpdate"
          variant="bare"
          class="fab-menu-item"
          role="menuitem"
          @click="handleCheckUpdate"
        >
          <svg
            class="fab-menu-icon"
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <circle cx="12" cy="12" r="9" />
            <path d="M12 8v8" />
            <path d="M8.5 12.5 12 16l3.5-3.5" />
          </svg>
          <span>{{ t('newSettings.checkUpdate') }}</span>
        </LtButton>
        <!-- 打开配置目录：直达 resource/config，便于手动管理 TOML（agent 浏览器无本地目录） -->
        <LtButton
          v-if="showOpenConfigDir"
          variant="bare"
          class="fab-menu-item"
          role="menuitem"
          @click="handleOpenConfigDir"
        >
          <svg
            class="fab-menu-icon"
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
          </svg>
          <span>{{ t('newConfig.openConfigDir') }}</span>
        </LtButton>
      </div>
    </Transition>

    <!-- 主按钮 -->
    <LtButton
      variant="secondary"
      size="lg"
      circle
      class="fab-trigger"
      :class="{ active: menuOpen }"
      @click.stop="toggleMenu"
      :title="t('newCommon.quickActions')"
      :aria-label="t('newCommon.quickActions')"
      :aria-expanded="menuOpen"
      aria-haspopup="menu"
    >
      <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
      >
        <path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z" />
      </svg>
    </LtButton>
  </div>
</template>

<script setup lang="ts">
/**
 * FloatingMenu — 全局悬浮快捷菜单（FAB）
 *
 * 右下角悬浮主按钮，展开后提供“刷新配置”（并发重载普通配置与 Web 配置文件列表，
 * 再触发当前页运行时状态刷新）、“检查更新”（交给外壳打开设置-关于并自动检查）与
 * “打开配置目录”（交给系统文件管理器）；菜单展开时点击组件外部自动收起，
 * 组件卸载时移除全局点击监听。
 */
import { computed, ref, nextTick, onMounted, onBeforeUnmount } from 'vue'
import { useI18n } from 'vue-i18n'
import { isTauri as isTauriRuntime } from '@tauri-apps/api/core'
import { join, resourceDir } from '@tauri-apps/api/path'
import { useEasyTierStore } from '@/shared/store/easytier'
import { backendMode } from '@/shared/platform/backend'
import { useCreamToast } from '@/shared/ui/useCreamToast'
import { openPath } from '@/shared/platform/fileUtil'
import { CONFIG_PATH } from '@/shared/constants/easytier'
import { LtButton } from '@/shared/ui'

defineOptions({ name: 'FloatingMenu' })

const props = withDefaults(defineProps<{ modelValue?: boolean }>(), { modelValue: false })
const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  'check-update': []
}>()

const { t } = useI18n()
const { show: toast } = useCreamToast()
const easyTierStore = useEasyTierStore()

// agent：不提供应用内更新，但保留“检查更新”入口，由外壳改为打开 Release 页；
// 本地配置目录没有对应物，直接不渲染。
const isAgentMode = backendMode() === 'agent'
const showCheckUpdate = true
const showOpenConfigDir = !isAgentMode

const menuOpen = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit('update:modelValue', value)
})
const fabRoot = ref<HTMLElement | null>(null)
const menuRef = ref<HTMLElement | null>(null)

// 展开后聚焦首个菜单项：键盘用户可直接操作，Esc 也能从菜单内冒泡到根节点
const toggleMenu = async () => {
  const next = !menuOpen.value
  menuOpen.value = next
  if (!next) return
  await nextTick()
  menuRef.value?.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
}

// Esc 关闭并把焦点还给主按钮；外部点击关闭时不抢焦点
const handleEscape = () => {
  if (!menuOpen.value) return
  menuOpen.value = false
  fabRoot.value?.querySelector<HTMLElement>('.fab-trigger')?.focus()
}

// 方向键 / Home / End 在菜单项间循环移动焦点
const handleMenuKeydown = (e: KeyboardEvent) => {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
  const items = Array.from(menuRef.value?.querySelectorAll<HTMLElement>('[role="menuitem"]') || [])
  if (!items.length) return
  e.preventDefault()
  const current = items.indexOf(document.activeElement as HTMLElement)
  let next = 0
  if (e.key === 'ArrowDown') next = current < 0 ? 0 : (current + 1) % items.length
  else if (e.key === 'ArrowUp') {
    next = current < 0 ? items.length - 1 : (current - 1 + items.length) % items.length
  } else if (e.key === 'End') next = items.length - 1
  items[next].focus()
}

// 刷新配置（重新加载所有配置文件 + 刷新当前页运行时状态）
const handleRefresh = async () => {
  menuOpen.value = false
  await Promise.all([easyTierStore.loadConfigFiles(), easyTierStore.loadWebConfigFiles()])
  easyTierStore.triggerPageRefresh()
}

// 检查更新：桌面端设置以弹窗承载，由外壳负责定位“关于”并触发一次检查
const handleCheckUpdate = () => {
  menuOpen.value = false
  emit('check-update')
}

// 打开配置目录：与配置详情页同一条路径（resource/config）；浏览器预览无 Tauri IPC，不动作
const handleOpenConfigDir = async () => {
  menuOpen.value = false
  if (!isTauriRuntime()) return
  try {
    const opened = await openPath(await join(await resourceDir(), CONFIG_PATH))
    if (!opened) toast(t('newConfig.openDirFail'), 'error')
  } catch {
    toast(t('newConfig.openDirFail'), 'error')
  }
}

// 点击外部关闭菜单
const handleOutsideClick = (e: MouseEvent) => {
  const target = e.target as HTMLElement
  if (fabRoot.value && !fabRoot.value.contains(target)) {
    menuOpen.value = false
  }
}

onMounted(() => {
  // 全局监听点击，配合 contains 判断实现“点击外部收起”
  document.addEventListener('click', handleOutsideClick)
})

onBeforeUnmount(() => {
  // 卸载时移除监听，避免组件销毁后残留引用
  document.removeEventListener('click', handleOutsideClick)
})
</script>

<style scoped>
.fab-root {
  position: fixed;
  right: 24px;

  /* 避开 Android 手势条 / 底部安全区；桌面端该变量为 0，位置不变 */
  bottom: calc(24px + var(--lt-safe-area-bottom, 0px));
  z-index: 9000;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: var(--theme-space-2);
}

/* 主按钮 */
.fab-root .fab-trigger {
  width: 40px;
  height: 40px;
  max-width: 40px;
  min-width: 40px;
  color: var(--theme-text-secondary);
  background: var(--theme-bg-card);
  border: 1.5px solid var(--theme-border-light);
  opacity: 0.65;
  box-shadow: var(--theme-shadow-sm);
  transition:
    opacity var(--theme-duration) var(--theme-ease-out),
    color var(--theme-duration-fast) var(--theme-ease-out),
    background-color var(--theme-duration-fast) var(--theme-ease-out),
    border-color var(--theme-duration-fast) var(--theme-ease-out),
    box-shadow var(--theme-duration) var(--theme-ease-out),
    transform var(--theme-duration) var(--theme-ease-out);
}

.fab-root:hover .fab-trigger,
.fab-root .fab-trigger:hover,
.fab-root .fab-trigger:focus-visible,
.fab-root .fab-trigger.active {
  opacity: 1;
}

.fab-root .fab-trigger:hover {
  color: var(--theme-accent-primary);
  background: var(--theme-bg-card);
  border-color: var(--theme-accent-primary);
  transform: scale(1.08);
  box-shadow: var(--theme-shadow-md);
}

.fab-root .fab-trigger.active {
  color: var(--theme-accent-primary);
  background: var(--theme-bg-hover);
  border-color: var(--theme-accent-primary);
}

/* 菜单面板 */
.fab-menu {
  display: flex;
  min-width: 160px;
  padding: var(--theme-space-1);
  background: var(--theme-bg-card);
  border: 1.5px solid var(--theme-border);
  border-radius: var(--theme-radius-lg);
  box-shadow: var(--theme-shadow-md);
  flex-direction: column;
  gap: 2px;
  transform-origin: bottom right;
}

/* 菜单项 */
.fab-menu .fab-menu-item {
  width: 100%;
  padding: var(--theme-space-2) var(--theme-space-4);
  font-size: 12px;
  font-weight: 500;
  color: var(--theme-text-secondary);
  text-align: left;
  white-space: nowrap;
  border-radius: var(--theme-radius-sm);
  transition:
    color var(--theme-duration-fast) var(--theme-ease-out),
    background-color var(--theme-duration-fast) var(--theme-ease-out);
}

.fab-menu-item :deep(.n-button__content) {
  width: 100%;
  justify-content: flex-start;
  gap: var(--theme-space-2);
}

.fab-menu .fab-menu-item:hover {
  color: var(--theme-text-primary);
  background: var(--theme-bg-hover);
}

.fab-menu-icon {
  flex-shrink: 0;
  opacity: 0.7;
}

.fab-menu-item:hover .fab-menu-icon {
  color: var(--theme-accent-primary);
  opacity: 1;
}

/* 菜单动画 */
.fab-menu-enter-active {
  transition:
    opacity var(--theme-duration) var(--theme-ease-out),
    transform var(--theme-duration) var(--theme-ease-out);
}

.fab-menu-leave-active {
  transition:
    opacity var(--theme-duration-fast) var(--theme-ease-in),
    transform var(--theme-duration-fast) var(--theme-ease-in);
}

.fab-menu-enter-from,
.fab-menu-leave-to {
  opacity: 0;
  transform: translateY(8px) scale(0.96);
}

/* 触屏：没有 hover 可用于「唤起」，半透明会让入口几乎不可见；
   故常态即保持可见，并把尺寸提到 48dp 主操作按钮标准。
   桌面端（hover: hover）仍沿用 0.3 + 悬停显现的低干扰策略 */
@media (hover: none) {
  .fab-root .fab-trigger {
    width: 48px;
    height: 48px;
    max-width: 48px;
    min-width: 48px;
    opacity: 0.9;
  }
}
</style>
