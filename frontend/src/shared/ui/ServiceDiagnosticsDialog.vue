<template>
  <CreamDialog
    v-model="visible"
    :title="t('newConfig.serviceDiagnostics.title', { name: serviceName })"
    :subtitle="t('newConfig.serviceDiagnostics.subtitle')"
    width="680px"
  >
    <div class="sd-root">
      <div v-if="loading && !diagnosis" class="sd-empty">{{ t('newCommon.loading') }}</div>
      <div v-else-if="error && !diagnosis" class="sd-empty sd-empty-error">{{ error }}</div>
      <template v-else-if="diagnosis">
        <div class="sd-summary" :class="`sd-kind-${diagnosis.kind}`">
          <div class="sd-summary-main">
            <span class="sd-state">{{ stateText }}</span>
            <span class="sd-kind">{{ kindText }}</span>
            <span class="sd-manager">{{ managerText }}</span>
          </div>
          <p class="sd-desc">{{ kindDesc }}</p>
        </div>

        <div class="sd-metrics">
          <div class="sd-metric">
            <span class="sd-metric-label">{{ t('newConfig.serviceDiagnostics.lastExit') }}</span>
            <strong class="sd-metric-value">{{ exitCodeText }}</strong>
            <em class="sd-metric-hint">{{ exitKindText }}</em>
          </div>
          <div class="sd-metric">
            <span class="sd-metric-label">{{
              t('newConfig.serviceDiagnostics.lastExitTime')
            }}</span>
            <strong class="sd-metric-value">{{ formatTime(diagnosis.lastExitAt) }}</strong>
          </div>
          <div class="sd-metric">
            <span class="sd-metric-label">{{ t('newConfig.serviceDiagnostics.recentExits') }}</span>
            <strong class="sd-metric-value">{{ diagnosis.recentExitCount }}</strong>
            <em class="sd-metric-hint">{{ t('newConfig.serviceDiagnostics.recentWindow') }}</em>
          </div>
          <div class="sd-metric">
            <span class="sd-metric-label">{{
              t('newConfig.serviceDiagnostics.throttleDelay')
            }}</span>
            <strong class="sd-metric-value">{{ throttleText }}</strong>
          </div>
        </div>

        <div v-if="error" class="sd-alert sd-alert-error">{{ error }}</div>
        <div
          v-if="isNssm && diagnosis.config && !diagnosis.config.consistent"
          class="sd-alert sd-alert-error sd-config-alert"
        >
          <strong>{{ t('newConfig.serviceDiagnostics.configIssues') }}</strong>
          <ul class="sd-issues">
            <li v-for="issue in diagnosis.config.issues" :key="issue">
              {{ issueText(issue) }}
            </li>
          </ul>
          <LtButton variant="secondary" size="sm" :disabled="applying" @click="handleRepair">{{
            t('newConfig.serviceDiagnostics.repair')
          }}</LtButton>
        </div>
        <div v-if="diagnosis.eventError" class="sd-alert">
          {{
            t('newConfig.serviceDiagnostics.eventError', {
              error: diagnosis.eventError
            })
          }}
        </div>

        <div class="sd-section-title">{{ t('newConfig.serviceDiagnostics.events') }}</div>
        <div v-if="diagnosis.events.length === 0" class="sd-empty sd-empty-small">
          {{ t('newConfig.serviceDiagnostics.noEvents') }}
        </div>
        <div v-else class="sd-events">
          <div
            v-for="(event, index) in diagnosis.events"
            :key="`${event.time}-${event.id}-${index}`"
            class="sd-event"
            :class="levelClass(event.level)"
          >
            <span class="sd-event-time">{{ formatTime(event.time) }}</span>
            <span class="sd-event-id">#{{ event.id }}</span>
            <span class="sd-event-cat">{{
              t(`newConfig.serviceDiagnostics.category.${serviceEventCategory(event.id)}`)
            }}</span>
            <span class="sd-event-summary">{{ serviceEventSummary(event) }}</span>
          </div>
        </div>

        <div class="sd-paths">
          <div v-if="diagnosis.logPaths.kernelDir" class="sd-path-row">
            <span class="sd-path-label">{{ t('newConfig.serviceDiagnostics.kernelLog') }}</span>
            <code class="sd-path">{{ diagnosis.logPaths.kernelDir }}</code>
          </div>
          <div v-if="diagnosis.logPaths.bootstrap" class="sd-path-row">
            <span class="sd-path-label">{{ t('newConfig.serviceDiagnostics.bootstrapLog') }}</span>
            <code class="sd-path">{{ diagnosis.logPaths.bootstrap }}</code>
          </div>
          <div v-if="diagnosis.logPaths.stdio" class="sd-path-row">
            <span class="sd-path-label">{{ t('newConfig.serviceDiagnostics.stdioLog') }}</span>
            <code class="sd-path">{{ diagnosis.logPaths.stdio }}</code>
          </div>
          <div
            v-if="
              !diagnosis.logPaths.kernelDir &&
              !diagnosis.logPaths.bootstrap &&
              !diagnosis.logPaths.stdio
            "
            class="sd-path-row"
          >
            <span class="sd-path-label">{{ t('newConfig.serviceDiagnostics.logMissing') }}</span>
          </div>
        </div>
      </template>
    </div>

    <template #footer>
      <div class="sd-footer">
        <LtButton variant="ghost" size="sm" @click="visible = false">{{
          t('newCommon.close')
        }}</LtButton>
        <div class="sd-footer-actions">
          <LtButton variant="secondary" size="sm" :disabled="loading" @click="refresh(true)">{{
            t('newConfig.serviceDiagnostics.recheck')
          }}</LtButton>
          <LtButton
            v-if="diagnosis?.kind === 'app-exited'"
            variant="success"
            size="sm"
            :disabled="applying"
            @click="handleRestart"
            >{{ t('newConfig.serviceDiagnostics.restartService') }}</LtButton
          >
          <LtButton
            v-if="canContinue"
            variant="success"
            size="sm"
            :disabled="loading"
            @click="handleContinue"
            >{{ t('newConfig.serviceDiagnostics.continueService') }}</LtButton
          >
          <LtButton
            v-if="isNssm"
            variant="secondary"
            size="sm"
            :disabled="applying"
            @click="handleApplyDiagnostics"
            >{{ t('newConfig.serviceDiagnostics.applyDiagnostics') }}</LtButton
          >
          <LtButton variant="secondary" size="sm" @click="handleCopy">{{
            copied
              ? t('newConfig.serviceDiagnostics.copied')
              : t('newConfig.serviceDiagnostics.copy')
          }}</LtButton>
          <LtButton variant="secondary" size="sm" @click="handleExport">{{
            t('newConfig.serviceDiagnostics.export')
          }}</LtButton>
          <LtButton variant="primary" size="sm" @click="handleOpenDir">{{
            t('newConfig.serviceDiagnostics.openLogDir')
          }}</LtButton>
        </div>
      </div>
    </template>
  </CreamDialog>
</template>

<script setup lang="ts">
/**
 * ServiceDiagnosticsDialog — 服务诊断面板（实例服务与 Web 服务共用）
 *
 * 数据来自 Rust `sysops_service_diagnose`：结构化状态 + NSSM 事件日志 +
 * 启动器/stdio 日志路径。所有判定由后端给出，这里只负责国际化渲染与动作。
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import CreamDialog from '@/shared/ui/CreamDialog.vue'
import { LtButton } from '@/shared/ui'
import { useCreamToast } from '@/shared/ui/useCreamToast'
import {
  serviceEventCategory,
  serviceEventSummary,
  useServiceDiagnostics
} from '@/shared/composables/useServiceDiagnostics'

const props = withDefaults(
  defineProps<{
    modelValue: boolean
    serviceName: string
    configName?: string
  }>(),
  { configName: '' }
)

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
}>()

const { t } = useI18n()
const toast = useCreamToast()
const {
  diagnosis,
  loading,
  applying,
  error,
  refresh,
  continueService,
  restartService,
  applyDiagnostics,
  repairConfig,
  exportDiagnosis,
  openLogDir,
  openDirectory,
  copyDiagnosis
} = useServiceDiagnostics(computed(() => props.serviceName))

const copied = ref(false)
let copiedTimer: ReturnType<typeof setTimeout> | null = null

const visible = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit('update:modelValue', value)
})

const isNssm = computed(() => diagnosis.value?.query.managerKind === 'nssm')

const managerText = computed(() => {
  const manager = diagnosis.value?.query.managerKind || 'none'
  return t(`newConfig.serviceDiagnostics.manager.${manager}`)
})

const stateText = computed(() => {
  const state = diagnosis.value?.query.state || 'unknown'
  return t(`newConfig.serviceDiagnostics.state.${state}`)
})

const kindText = computed(() => {
  const kind = diagnosis.value?.kind || 'unknown'
  return t(`newConfig.serviceDiagnostics.kind.${kind}`)
})

const kindDesc = computed(() => {
  const kind = diagnosis.value?.kind || 'unknown'
  return t(`newConfig.serviceDiagnostics.kindDesc.${kind}`)
})

const exitCodeText = computed(() => {
  const code = diagnosis.value?.lastExitCode
  if (code === null || code === undefined) return '—'
  return `${code} (0x${(Number(code) >>> 0).toString(16).toUpperCase().padStart(8, '0')})`
})

const exitKindText = computed(() => {
  const kind = diagnosis.value?.lastExitKind || 'unknown'
  return t(`newConfig.serviceDiagnostics.exitKind.${kind}`)
})

const throttleText = computed(() => {
  const delay = diagnosis.value?.lastThrottleDelayMs
  if (delay === null || delay === undefined) return '—'
  return `${delay} ms`
})

const canContinue = computed(() => {
  const value = diagnosis.value
  if (!value || value.query.managerKind !== 'nssm') return false
  return value.query.state === 'paused' || value.kind === 'throttled' || value.kind === 'crash-loop'
})

const formatTime = (value: string | null): string => {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString()
}

const levelClass = (level: number): string => {
  if (level <= 2) return 'sd-level-error'
  if (level === 3) return 'sd-level-warn'
  return 'sd-level-info'
}

const handleContinue = async () => {
  const ok = await continueService()
  toast.show(
    t(
      ok
        ? 'newConfig.serviceDiagnostics.continueSuccess'
        : 'newConfig.serviceDiagnostics.continueFail'
    ),
    ok ? 'success' : 'error'
  )
}

const handleRestart = async () => {
  const ok = await restartService()
  toast.show(
    t(
      ok
        ? 'newConfig.serviceDiagnostics.restartSuccess'
        : 'newConfig.serviceDiagnostics.restartFail'
    ),
    ok ? 'success' : 'error'
  )
}

const handleApplyDiagnostics = async () => {
  const ok = await applyDiagnostics()
  toast.show(
    t(ok ? 'newConfig.serviceDiagnostics.applySuccess' : 'newConfig.serviceDiagnostics.applyFail'),
    ok ? 'success' : 'error'
  )
}

const issueText = (issue: string): string => {
  const key = `newConfig.serviceDiagnostics.issue.${issue}`
  return t(key)
}

const handleRepair = async () => {
  const ok = await repairConfig()
  toast.show(
    t(
      ok ? 'newConfig.serviceDiagnostics.repairSuccess' : 'newConfig.serviceDiagnostics.repairFail'
    ),
    ok ? 'success' : 'error'
  )
}

const handleExport = async () => {
  const path = await exportDiagnosis()
  if (!path) {
    toast.show(t('newConfig.serviceDiagnostics.exportFail'), 'error')
    return
  }
  toast.show(t('newConfig.serviceDiagnostics.exportSuccess', { path }), 'success', 5000)
}

const handleCopy = async () => {
  const ok = await copyDiagnosis()
  if (!ok) {
    toast.show(t('newConfig.serviceDiagnostics.copyFail'), 'error')
    return
  }
  copied.value = true
  if (copiedTimer) clearTimeout(copiedTimer)
  copiedTimer = setTimeout(() => {
    copied.value = false
  }, 2000)
}

const handleOpenDir = async () => {
  const paths = diagnosis.value?.logPaths
  let ok = false
  if (paths?.bootstrap || paths?.stdio) {
    ok = await openLogDir(paths.bootstrap || paths.stdio)
  } else if (paths?.kernelDir) {
    ok = await openDirectory(paths.kernelDir)
  }
  if (!ok) toast.show(t('newConfig.serviceDiagnostics.openLogFail'), 'error')
}

watch(
  () => props.modelValue,
  (open) => {
    if (open && props.serviceName) void refresh(true)
  }
)

watch(
  () => props.serviceName,
  () => {
    if (props.modelValue && props.serviceName) void refresh(true)
  }
)
</script>

<style scoped lang="less">
.sd-root {
  display: flex;
  flex-direction: column;
  gap: var(--theme-space-4);
}

.sd-empty {
  padding: var(--theme-space-6) var(--theme-space-4);
  font-family: var(--theme-font-body);
  font-size: 13px;
  color: var(--theme-text-muted);
  text-align: center;
}

.sd-empty-small {
  padding: var(--theme-space-4);
}

.sd-empty-error {
  color: var(--theme-color-danger);
}

.sd-summary {
  padding: var(--theme-space-4);
  background: var(--theme-bg-card);
  border: 1px solid var(--theme-border);
  border-radius: var(--theme-radius-xl);
}

.sd-summary-main {
  display: flex;
  align-items: center;
  gap: var(--theme-space-4);
  flex-wrap: wrap;
}

.sd-state {
  font-family: var(--theme-font-display);
  font-size: 16px;
  font-weight: 600;
  color: var(--theme-text-primary);
}

.sd-kind {
  padding: 2px 10px;
  font-size: 12px;
  color: var(--theme-text-secondary);
  background: var(--theme-bg-tag);
  border-radius: var(--theme-radius-pill);
}

.sd-manager {
  padding: 2px 8px;
  font-size: 11px;
  color: var(--theme-text-muted);
  border: 1px solid var(--theme-border);
  border-radius: var(--theme-radius-pill);
}

.sd-kind-normal .sd-kind {
  color: var(--theme-color-success-dark);
}

.sd-kind-crash-loop .sd-kind,
.sd-kind-throttled .sd-kind,
.sd-kind-exit-unexpected .sd-kind,
.sd-kind-launch-failed .sd-kind,
.sd-kind-start-failed .sd-kind,
.sd-kind-scm-unavailable .sd-kind,
.sd-kind-forced-stop .sd-kind,
.sd-kind-app-exited .sd-kind {
  color: var(--theme-color-danger);
}

.sd-desc {
  margin: var(--theme-space-4) 0 0;
  font-size: 13px;
  line-height: 1.6;
  color: var(--theme-text-secondary);
}

.sd-metrics {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--theme-space-4);
}

.sd-metric {
  display: flex;
  padding: var(--theme-space-4);
  background: var(--theme-bg-card);
  border: 1px solid var(--theme-border-light);
  border-radius: var(--theme-radius-xl);
  flex-direction: column;
  gap: 4px;
}

.sd-metric-label {
  font-size: 12px;
  color: var(--theme-text-muted);
}

.sd-metric-value {
  font-size: 14px;
  font-weight: 600;
  color: var(--theme-text-primary);
  word-break: break-all;
}

.sd-metric-hint {
  font-size: 12px;
  font-style: normal;
  color: var(--theme-text-muted);
}

.sd-alert {
  padding: 10px 12px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--theme-text-secondary);
  background: var(--theme-bg-tag);
  border-radius: var(--theme-radius-xl);
}

.sd-alert-error {
  color: var(--theme-color-danger);
  background: rgb(var(--theme-color-danger-rgb), 0.08);
}

.sd-config-alert {
  display: flex;
  flex-direction: column;
  gap: 8px;
  align-items: flex-start;
}

.sd-issues {
  padding-left: 18px;
  margin: 0;
  font-size: 12px;
  line-height: 1.6;
  color: var(--theme-color-danger);
}

.sd-section-title {
  font-family: var(--theme-font-display);
  font-size: 13px;
  font-weight: 600;
  color: var(--theme-text-primary);
}

.sd-events {
  display: flex;
  max-height: 260px;
  padding-right: 4px;
  overflow: auto;
  flex-direction: column;
  gap: 6px;
}

.sd-event {
  display: grid;
  padding: 8px 10px;
  font-size: 12px;
  background: var(--theme-bg-card);
  border: 1px solid var(--theme-border-light);
  border-radius: var(--theme-radius-sm);
  grid-template-columns: 150px 56px 92px minmax(0, 1fr);
  gap: var(--theme-space-4);
  align-items: baseline;
}

.sd-event-time {
  color: var(--theme-text-muted);
  font-variant-numeric: tabular-nums;
}

.sd-event-id {
  color: var(--theme-text-secondary);
  font-variant-numeric: tabular-nums;
}

.sd-event-cat {
  color: var(--theme-text-secondary);
}

.sd-event-summary {
  color: var(--theme-text-primary);
  word-break: break-all;
}

.sd-level-error {
  border-color: rgb(var(--theme-color-danger-rgb), 0.35);
}

.sd-level-error .sd-event-cat,
.sd-level-error .sd-event-summary {
  color: var(--theme-color-danger);
}

.sd-level-warn .sd-event-cat {
  color: var(--theme-accent-primary);
}

.sd-paths {
  display: flex;
  padding: var(--theme-space-4);
  background: var(--theme-bg-tag);
  border-radius: var(--theme-radius-xl);
  flex-direction: column;
  gap: 8px;
}

.sd-path-row {
  display: flex;
  gap: var(--theme-space-4);
  align-items: baseline;
  min-width: 0;
}

.sd-path-label {
  font-size: 12px;
  color: var(--theme-text-muted);
  flex: none;
}

.sd-path {
  min-width: 0;
  font-size: 12px;
  color: var(--theme-text-secondary);
  word-break: break-all;
}

.sd-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--theme-space-4);
  flex-wrap: wrap;
}

.sd-footer-actions {
  display: flex;
  align-items: center;
  gap: var(--theme-space-4);
  flex-wrap: wrap;
  justify-content: flex-end;
}

@media (width <= 560px) {
  .sd-metrics {
    grid-template-columns: 1fr;
  }

  .sd-event {
    grid-template-columns: auto auto minmax(0, 1fr);
    grid-template-areas:
      'time id cat'
      'summary summary summary';
    row-gap: 4px;
  }

  .sd-event-time {
    grid-area: time;
  }

  .sd-event-id {
    grid-area: id;
  }

  .sd-event-cat {
    grid-area: cat;
  }

  .sd-event-summary {
    grid-area: summary;
  }
}
</style>
