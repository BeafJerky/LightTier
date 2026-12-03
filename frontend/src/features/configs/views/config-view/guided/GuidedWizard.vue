<template>
  <CreamDialog
    :model-value="modelValue"
    :title="t('newGuided.title')"
    width="560px"
    :inline="inline"
    :before-close="beforeClose"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <div class="gw">
      <div class="gw-steps" role="list">
        <button
          v-for="item in stepDefs"
          :key="item.no"
          type="button"
          role="listitem"
          class="gw-step"
          :class="{ active: step === item.no, done: item.no < step }"
          :aria-current="step === item.no ? 'step' : undefined"
          :disabled="item.no >= step"
          @click="guided.goTo(item.no)"
        >
          <span class="gw-step-dot">{{ item.no }}</span>
          <span class="gw-step-label">{{ t(item.key) }}</span>
        </button>
      </div>

      <div class="gw-head">
        <h3 ref="headingRef" class="gw-title" tabindex="-1">{{ currentTitle }}</h3>
        <span class="gw-counter">{{
          t('newGuided.stepOf', { current: step, total: GUIDED_STEP_COUNT })
        }}</span>
      </div>

      <StepRole
        v-if="step === 1"
        :errors="guided.errors.value"
        :android-local-kernel="guided.isAndroidLocalKernel"
        @select-role="guided.selectRole"
      />
      <StepNetwork v-else-if="step === 2" :errors="guided.errors.value" />
      <StepConnect
        v-else-if="step === 3"
        :errors="guided.errors.value"
        :port-auto-avoided="guided.portAutoAvoided.value"
        :port-scan-failed="guided.portScanFailed.value"
      />
      <StepAddress v-else-if="step === 4" :errors="guided.errors.value" />
      <StepConfirm v-else />

      <div v-if="guided.saveFailed.value" class="gw-error-banner" role="alert">
        {{ t('newGuided.saveFailed') }}
      </div>
    </div>

    <template #footer>
      <div class="gw-footer">
        <LtButton variant="ghost" size="md" :disabled="guided.saving.value" @click="cancel">{{
          t('newCommon.cancel')
        }}</LtButton>
        <span class="gw-footer-spacer"></span>
        <LtButton
          v-if="step > 1"
          variant="ghost"
          size="md"
          :disabled="guided.saving.value"
          @click="guided.prev"
          >{{ t('newGuided.prev') }}</LtButton
        >
        <LtButton
          v-if="step === GUIDED_STEP_COUNT"
          variant="ghost"
          size="md"
          class="gw-advanced"
          :disabled="guided.saving.value"
          @click="guided.openAdvanced"
          >{{ t('newGuided.advanced') }}</LtButton
        >
        <LtButton
          v-if="step < GUIDED_STEP_COUNT"
          variant="primary"
          size="md"
          @click="guided.next"
          >{{ t('newGuided.next') }}</LtButton
        >
        <LtButton
          v-else
          variant="primary"
          size="md"
          :loading="guided.saving.value"
          @click="guided.save"
          >{{ guided.saving.value ? t('newCommon.saving') : t('newGuided.finish') }}</LtButton
        >
      </div>
    </template>
  </CreamDialog>

  <CreamDialog
    v-model="discardVisible"
    :title="t('newCommon.discardTitle')"
    width="380px"
    :history-close="!discardFromRoute"
  >
    <p class="gw-hint">{{ t('newCommon.discardMsg') }}</p>
    <template #footer>
      <LtButton variant="ghost" size="md" @click="settleDiscard(false)">{{
        t('newCommon.cancel')
      }}</LtButton>
      <LtButton variant="danger" size="md" @click="settleDiscard(true)">{{
        t('newCommon.discardConfirm')
      }}</LtButton>
    </template>
  </CreamDialog>
</template>

<script setup lang="ts">
import { computed, nextTick, provide, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import CreamDialog from '@/shared/ui/CreamDialog.vue'
import { LtButton } from '@/shared/ui'
import { GUIDED_STEP_COUNT } from '@/features/configs/lib/guidedConfig'
import { useGuidedConfig } from '@/features/configs/composables/useGuidedConfig'
import { GUIDED_MODEL_KEY } from './context'
import StepRole from './StepRole.vue'
import StepNetwork from './StepNetwork.vue'
import StepConnect from './StepConnect.vue'
import StepAddress from './StepAddress.vue'
import StepConfirm from './StepConfirm.vue'

defineOptions({ name: 'GuidedConfigWizard' })

const props = withDefaults(
  defineProps<{
    modelValue: boolean
    inline?: boolean
  }>(),
  { inline: false }
)

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  saved: [name: string, content: string, done: (ok: boolean) => void]
  advanced: [name: string, content: string]
}>()

const { t } = useI18n()

const guided = useGuidedConfig({
  emitSaved: (name, content, done) => emit('saved', name, content, done),
  onClose: () => emit('update:modelValue', false),
  onAdvanced: (name, content) => emit('advanced', name, content)
})

provide(GUIDED_MODEL_KEY, guided.model)

const { step } = guided

const stepDefs = [
  { no: 1, key: 'newGuided.stepRole' },
  { no: 2, key: 'newGuided.stepNetwork' },
  { no: 3, key: 'newGuided.stepConnect' },
  { no: 4, key: 'newGuided.stepAddress' },
  { no: 5, key: 'newGuided.stepConfirm' }
]

const currentTitle = computed(() => t(stepDefs[step.value - 1].key))
const headingRef = ref<HTMLElement | null>(null)

// --- 丢弃确认 ---
const discardVisible = ref(false)
const discardFromRoute = ref(false)
let discardResolve: ((value: boolean) => void) | null = null

const askDiscard = (): Promise<boolean> => {
  discardResolve?.(false)
  discardVisible.value = true
  return new Promise<boolean>((resolve) => {
    discardResolve = resolve
  })
}

const settleDiscard = (value: boolean) => {
  discardVisible.value = false
  const resolve = discardResolve
  discardResolve = null
  if (value) guided.commitDiscard()
  resolve?.(value)
}

// 放弃确认框被 Esc/遮罩/返回键关闭时视为取消，避免 beforeClose 永久悬挂
watch(discardVisible, (visible) => {
  if (!visible && discardResolve) {
    const resolve = discardResolve
    discardResolve = null
    resolve(false)
  }
})

const confirmDiscard = async (): Promise<boolean> => {
  if (!guided.isDirty.value) return true
  return askDiscard()
}

const beforeClose = async (): Promise<boolean> => {
  if (guided.saving.value) return false
  return confirmDiscard()
}

const cancel = async () => {
  if (guided.saving.value) return
  if (await confirmDiscard()) emit('update:modelValue', false)
}

watch(
  () => props.modelValue,
  (visible) => {
    if (!visible) {
      discardVisible.value = false
      discardResolve?.(false)
      discardResolve = null
      discardFromRoute.value = false
      return
    }
    guided.reset()
    void nextTick(() => headingRef.value?.focus())
  }
)

watch(step, () => {
  void nextTick(() => headingRef.value?.focus())
})

// 校验失败时把焦点移到第一个错误字段（步骤切换的标题聚焦会让位于错误字段）
watch(
  () => guided.errors.value,
  (errors) => {
    if (!Object.keys(errors).length) return
    void nextTick(() => {
      const target = document.querySelector<HTMLElement>(
        '.gw input[aria-invalid="true"], .gw [aria-invalid="true"] input'
      )
      target?.focus()
    })
  }
)

defineExpose({
  isDirty: () => guided.isDirty.value,
  // 路由守卫入口：确认面板不注入 history 条目（见 CreamDialog historyClose）
  confirmDiscardOnLeave: (): Promise<boolean> => {
    discardFromRoute.value = true
    return confirmDiscard()
  }
})
</script>

<style lang="less">
@import url('./guided.less');
</style>
