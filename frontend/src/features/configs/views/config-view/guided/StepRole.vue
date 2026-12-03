<template>
  <div class="gw-field">
    <label class="gw-label" :for="nameId">{{ t('newGuided.configName') }}</label>
    <LtInput
      v-model="model.configName"
      variant="outline"
      :input-id="nameId"
      :placeholder="t('newGuided.configNamePlaceholder')"
      :aria-label="t('newGuided.configName')"
      :aria-invalid="!!errors.configName"
    />
    <p v-if="errors.configName" class="gw-error" role="alert">{{ t(errors.configName) }}</p>
  </div>

  <div class="gw-field">
    <span class="gw-label">{{ t('newGuided.roleTitle') }}</span>
    <div class="gw-roles">
      <button
        type="button"
        class="gw-role"
        :class="{ active: model.role === 'client' }"
        :aria-pressed="model.role === 'client'"
        @click="emit('selectRole', 'client')"
      >
        <span class="gw-role-title">
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            aria-hidden="true"
          >
            <path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7" />
            <path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7" />
          </svg>
          {{ t('newGuided.roleClient') }}
        </span>
        <span class="gw-role-desc">{{ t('newGuided.roleClientDesc') }}</span>
      </button>
      <button
        type="button"
        class="gw-role"
        :class="{ active: model.role === 'server' }"
        :aria-pressed="model.role === 'server'"
        :disabled="androidLocalKernel"
        @click="selectServer"
      >
        <span class="gw-role-title">
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            aria-hidden="true"
          >
            <rect x="3" y="4" width="18" height="7" rx="2" />
            <rect x="3" y="13" width="18" height="7" rx="2" />
            <path d="M7 7.5h.01M7 16.5h.01" />
          </svg>
          {{ t('newGuided.roleServer') }}
        </span>
        <span class="gw-role-desc">{{ t('newGuided.roleServerDesc') }}</span>
        <span v-if="androidLocalKernel" class="gw-role-warn">{{
          t('newGuided.roleServerAndroid')
        }}</span>
      </button>
    </div>
    <p v-if="errors.role" class="gw-error" role="alert">{{ t(errors.role) }}</p>
  </div>
</template>

<script setup lang="ts">
import { useId } from 'vue'
import { useI18n } from 'vue-i18n'
import { LtInput } from '@/shared/ui'
import { injectRequired } from '@/shared/lib/inject'
import { GUIDED_MODEL_KEY } from './context'
import type { GuidedRole } from '@/features/configs/lib/guidedConfig'

defineOptions({ name: 'GuidedStepRole' })

const props = defineProps<{
  errors: Record<string, string>
  androidLocalKernel: boolean
}>()

const emit = defineEmits<{ selectRole: [role: GuidedRole] }>()
const { t } = useI18n()
const model = injectRequired(GUIDED_MODEL_KEY, 'GuidedStepRole')
const nameId = `${useId()}-config-name`

const selectServer = () => {
  if (props.androidLocalKernel) return
  emit('selectRole', 'server')
}
</script>
