<template>
  <div class="ssv-page" :class="{ 'ssv-android': isAndroidPlatform }">
    <section v-for="group in groups" :key="group.key" class="ssv-group-wrap">
      <div v-if="group.label" class="ssv-group-label">{{ group.label }}</div>
      <div class="ssv-group">
        <LtButton
          v-for="row in group.rows"
          :key="row.key"
          variant="bare"
          class="ssv-row"
          @click="handleRow(row)"
        >
          <span class="ssv-icon">
            <svg
              width="17"
              height="17"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.9"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path :d="row.icon" />
            </svg>
          </span>
          <span class="ssv-text">
            <span class="ssv-title">{{ row.title }}</span>
            <span class="ssv-desc">{{ row.desc }}</span>
          </span>
          <svg
            class="ssv-chev"
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            aria-hidden="true"
          >
            <path d="M9 18l6-6-6-6" />
          </svg>
        </LtButton>
      </div>
    </section>

    <!-- 语言切换：短操作走底部面板 -->
    <CreamDialog v-model="langSheetVisible" :title="t('newSettings.language')" width="380px">
      <div class="ssv-lang-list" role="radiogroup" :aria-label="t('newSettings.language')">
        <LtButton
          v-for="item in langMap"
          :key="item.lang"
          variant="bare"
          class="ssv-lang-option"
          :class="{ active: currentLang === item.lang }"
          role="radio"
          :aria-checked="currentLang === item.lang"
          @click="switchLang(item.lang)"
        >
          <span>{{ item.name }}</span>
          <svg
            v-if="currentLang === item.lang"
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2.2"
            aria-hidden="true"
          >
            <path d="M20 6L9 17l-5-5" />
          </svg>
        </LtButton>
      </div>
    </CreamDialog>
    <CreamDialog v-model="splashSheetVisible" :title="t('newSettings.splash')" width="420px">
      <div class="ssv-splash-sheet">
        <div class="ssv-sheet-label">{{ t('newSettings.splashStyle') }}</div>
        <div class="ssv-lang-list" role="radiogroup" :aria-label="t('newSettings.splashStyle')">
          <LtButton
            v-for="opt in splashStyleOptions"
            :key="opt.value"
            variant="bare"
            class="ssv-lang-option"
            :class="{ active: splashStyle === opt.value }"
            role="radio"
            :aria-checked="splashStyle === opt.value"
            @click="selectSplashStyle(opt.value)"
          >
            <span>{{ opt.label }}</span>
            <svg
              v-if="splashStyle === opt.value"
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2.2"
              aria-hidden="true"
            >
              <path d="M20 6L9 17l-5-5" />
            </svg>
          </LtButton>
        </div>
        <div class="ssv-sheet-label">{{ t('newSettings.splashPacing') }}</div>
        <div class="ssv-lang-list" role="radiogroup" :aria-label="t('newSettings.splashPacing')">
          <LtButton
            v-for="opt in splashPacingOptions"
            :key="opt.value"
            variant="bare"
            class="ssv-lang-option"
            :class="{ active: splashPacing === opt.value }"
            role="radio"
            :aria-checked="splashPacing === opt.value"
            @click="selectSplashPacing(opt.value)"
          >
            <span>{{ opt.label }}</span>
            <svg
              v-if="splashPacing === opt.value"
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2.2"
              aria-hidden="true"
            >
              <path d="M20 6L9 17l-5-5" />
            </svg>
          </LtButton>
        </div>
        <p class="ssv-sheet-hint">{{ t('newSettings.splashHint') }}</p>
      </div>
    </CreamDialog>
    <HelpDialog v-model="helpVisible" />
  </div>
</template>

<script setup lang="ts">
/** settings-view — Android 设置首页：分组列表，点击进入全屏分类子页 */
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import CreamDialog from '@/shared/ui/CreamDialog.vue'
import HelpDialog from '@/shared/ui/help/HelpDialog.vue'
import { LtButton } from '@/shared/ui'
import { useEasyTierStore } from '@/shared/store/easytier'
import { useLocaleStore } from '@/shared/store/locale'
import { changeLocale } from '@/shared/i18n'
import { useThemeLoader } from '@/shared/composables/useThemeLoader'
import { getAppVersion } from '@/shared/platform/sysUtil'
import pkg from '@/../../package.json'
import { isAndroid } from '@/shared/platform/platformUtil'
import {
  readSplashPacing,
  readSplashStyle,
  writeSplashPacing,
  writeSplashStyle,
  type SplashPacing,
  type SplashStyle
} from '@/shared/lib/splashPrefs'

defineOptions({ name: 'NewSettingsView' })

const ICONS = {
  core: 'M3 5h18v6H3zM3 13h18v6H3zM7 7.5h.01M7 15.5h.01',
  theme:
    'M12 8a4 4 0 100 8 4 4 0 000-8zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
  general: 'M4 6h16M4 12h10M4 18h7',
  data: 'M4 7v10c0 2 1 3 3 3h10c2 0 3-1 3-3V7M5 6c0-1 3-2 7-2s7 1 7 2-3 2-7 2-7-1-7-2zM9 12h6M9 16h6',
  security: 'M5 11h14v10H5zM8 11V8a4 4 0 118 0v3',
  language: 'M4 5h9M8 3v2M6 5c0 4 3 7 7 8M11 5c0 4-3 7-7 8M14 21l4-9 4 9M16 17h4',
  about: 'M12 3a9 9 0 100 18 9 9 0 000-18zM12 11v5M12 8h.01',
  help: 'M12 3a9 9 0 100 18 9 9 0 000-18zM9.1 9a3 3 0 114.8 2.4c-.9.7-1.9 1.2-1.9 2.6M12 17h.01',
  splash: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z'
} as const

type RowKey = keyof typeof ICONS

interface SettingsRow {
  key: RowKey | 'language'
  title: string
  desc: string
  icon: string
}

const router = useRouter()
const isAndroidPlatform = isAndroid()
const { t } = useI18n()
const store = useEasyTierStore()
const localeStore = useLocaleStore()
const { currentTheme, currentThemeLabel } = useThemeLoader()

const appVersion = ref('...')
const langSheetVisible = ref(false)
const helpVisible = ref(false)
const splashSheetVisible = ref(false)
const splashStyle = ref<SplashStyle>(readSplashStyle())
const splashPacing = ref<SplashPacing>(readSplashPacing())
const splashStyleOptions = computed<{ label: string; value: SplashStyle }[]>(() => [
  { label: t('newSettings.splashClassic'), value: 'classic' },
  { label: t('newSettings.splashRefined'), value: 'refined' },
  { label: t('newSettings.splashPoster'), value: 'poster' }
])
const splashPacingOptions = computed<{ label: string; value: SplashPacing }[]>(() => [
  { label: t('newSettings.splashPacingFull'), value: 'full' },
  { label: t('newSettings.splashPacingFast'), value: 'fast' },
  { label: t('newSettings.splashPacingOff'), value: 'off' }
])
const selectSplashStyle = (value: SplashStyle) => {
  splashStyle.value = value
  writeSplashStyle(value)
}
const selectSplashPacing = (value: SplashPacing) => {
  splashPacing.value = value
  writeSplashPacing(value)
}

const langMap = computed(() => localeStore.getLocaleMap)
const currentLang = computed(() => localeStore.getCurrentLocale.lang)
const currentLangName = computed(
  () => langMap.value.find((l) => l.lang === currentLang.value)?.name || '中文'
)

const themeLabel = computed(() => {
  const name = currentTheme.value
  if (name === 'cream') return t('newTheme.cream')
  if (name === 'dark') return t('newTheme.dark')
  return currentThemeLabel.value || name
})

const groups = computed(() => {
  const coreDesc = store.coreVersionDetecting
    ? t('newCommon.checking')
    : store.detectedCoreVersion
      ? `EasyTier ${store.detectedCoreVersion}`
      : t('newSettings.notInstalled')

  const rows: Record<RowKey | 'language', SettingsRow> = {
    core: { key: 'core', title: t('newSettings.coreMgmt'), desc: coreDesc, icon: ICONS.core },
    theme: { key: 'theme', title: t('newLayout.theme'), desc: themeLabel.value, icon: ICONS.theme },
    general: {
      key: 'general',
      title: t('newSettings.general'),
      desc: t('newSettings.generalDesc'),
      icon: ICONS.general
    },
    data: {
      key: 'data',
      title: t('newSettings.dataMgmt'),
      desc: t('newSettings.dataDesc'),
      icon: ICONS.data
    },
    security: {
      key: 'security',
      title: t('newSettings.security'),
      desc: store.lockPassword
        ? t('newSettings.lockPasswordEnabled')
        : t('newSettings.lockPasswordDisabled'),
      icon: ICONS.security
    },
    language: {
      key: 'language',
      title: t('newSettings.language'),
      desc: currentLangName.value,
      icon: ICONS.language
    },
    about: {
      key: 'about',
      title: t('newSettings.about'),
      desc: `LightTier v${appVersion.value}`,
      icon: ICONS.about
    },
    help: {
      key: 'help',
      title: t('help.title'),
      desc: t('help.entryDesc'),
      icon: ICONS.help
    },
    splash: {
      key: 'splash',
      title: t('newSettings.splash'),
      desc: t('newSettings.splashDesc'),
      icon: ICONS.splash
    }
  }

  return [
    {
      key: 'primary',
      label: isAndroidPlatform ? t('newSettings.groupPrimary') : '',
      rows: [rows.core, rows.theme]
    },
    {
      key: 'runtime',
      label: t('newSettings.groupRuntime'),
      rows: [rows.general, rows.data, rows.security]
    },
    {
      key: 'app',
      label: t('newSettings.groupApp'),
      rows: [rows.language, rows.splash, rows.help, rows.about]
    }
  ]
})

const handleRow = (row: SettingsRow) => {
  if (row.key === 'help') {
    helpVisible.value = true
    return
  }
  if (row.key === 'splash') {
    splashSheetVisible.value = true
    return
  }
  if (row.key === 'language') {
    langSheetVisible.value = true
    return
  }
  router.push(`/new/settings/${row.key}`)
}

const switchLang = async (lang: LocaleType) => {
  if (lang === currentLang.value) {
    langSheetVisible.value = false
    return
  }
  await changeLocale(lang)
  // 整页刷新，确保所有已缓存文案完整切换
  window.location.reload()
}

onMounted(async () => {
  if (!store.detectedCoreVersion) store.detectCoreVersion().catch(() => {})
  try {
    appVersion.value = await getAppVersion()
  } catch {
    // 浏览器 Mock 无 Tauri 版本 API：回退构建期版本号，与桌面 About 保持一致
    appVersion.value = pkg.version
  }
})
</script>

<style scoped>
.ssv-page {
  display: flex;
  padding-bottom: var(--theme-space-2);
  flex-direction: column;
  gap: var(--theme-space-4);
  font-family: var(--theme-font-body);
}

.ssv-group-wrap {
  display: flex;
  flex-direction: column;
  gap: var(--theme-space-2);
}

.ssv-group-label {
  padding: 0 2px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 1.4px;
  color: var(--theme-text-secondary);
  text-transform: uppercase;
}

/* 手机单列：首组无需标题；进入两列/三列后与“运行/应用”对齐显示 */
@media (width < 768px) {
  .ssv-group-wrap:first-child .ssv-group-label {
    display: none;
  }
}

.ssv-group {
  overflow: hidden;
  background: var(--theme-bg-card);
  border: 1px solid var(--theme-border);
  border-radius: var(--theme-radius-lg, 14px);
}

.ssv-group .ssv-row {
  width: 100%;
  min-height: 60px;
  padding: 12px 14px 12px 12px;
  color: var(--theme-text-primary);
  text-align: left;
  justify-content: flex-start;
  gap: 12px;
  transition: background-color var(--theme-duration-fast) var(--theme-ease-out);
}

.ssv-group .ssv-row :deep(.n-button__content) {
  width: 100%;
  justify-content: flex-start;
  gap: 12px;
}

.ssv-row + .ssv-row {
  border-top: 1px solid var(--theme-border-light);
}

.ssv-group .ssv-row:active {
  background: var(--theme-bg-hover);
}

.ssv-icon {
  display: flex;
  width: 36px;
  height: 36px;
  color: var(--theme-accent-primary);
  background: rgb(var(--theme-accent-primary-rgb, 232, 160, 160), 0.12);
  border-radius: 11px;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
}

.ssv-text {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-direction: column;
  gap: 2px;
}

.ssv-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--theme-text-primary);
}

.ssv-desc {
  overflow: hidden;
  font-size: 11px;
  color: var(--theme-text-secondary);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ssv-chev {
  color: var(--theme-text-muted);
  opacity: 0.55;
  flex-shrink: 0;
}

.ssv-lang-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.ssv-lang-list .ssv-lang-option {
  width: 100%;
  min-height: 48px;
  padding: 0 var(--theme-space-4);
  font-size: 14px;
  font-weight: 500;
  color: var(--theme-text-secondary);
  text-align: left;
  border-radius: var(--theme-radius-md);
  transition: var(--theme-transition-interactive);
}

.ssv-lang-option :deep(.n-button__content) {
  width: 100%;
  justify-content: space-between;
}

.ssv-lang-list .ssv-lang-option:active {
  background: var(--theme-bg-hover);
}

.ssv-lang-list .ssv-lang-option.active {
  color: var(--theme-accent-primary);
  background: var(--theme-bg-active);
}

/* 启动动画面板 */
.ssv-splash-sheet {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.ssv-sheet-label {
  margin-top: 4px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 1.2px;
  color: var(--theme-text-secondary);
  text-transform: uppercase;
}

.ssv-sheet-hint {
  margin: 6px 0 0;
  font-size: 11px;
  line-height: 1.5;
  color: var(--theme-text-muted);
}

/* Android 宽屏：按宽度而非方向分栏——平板竖屏 800dp 用两列，宽横屏再升三列 */
@media (width >= 768px) {
  .ssv-page.ssv-android {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    align-items: start;
    gap: var(--theme-space-4);
  }
}

@media (width >= 1024px) {
  .ssv-page.ssv-android {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}
</style>
