<template>
  <div class="gw-field">
    <label class="gw-label" :for="nameId">{{ t('newGuided.networkName') }}</label>
    <LtInput
      v-model="model.networkName"
      variant="outline"
      :input-id="nameId"
      placeholder="network_name"
      :aria-label="t('newGuided.networkName')"
      :aria-invalid="!!errors.networkName"
    />
    <p v-if="errors.networkName" class="gw-error" role="alert">{{ t(errors.networkName) }}</p>
  </div>

  <div class="gw-field">
    <label class="gw-label" :for="secretId">{{ t('newGuided.networkSecret') }}</label>
    <div class="gw-row">
      <LtInput
        v-model="model.networkSecret"
        variant="outline"
        :input-id="secretId"
        :type="secretVisible ? 'text' : 'password'"
        placeholder="network_secret"
        :aria-label="t('newGuided.networkSecret')"
        :aria-invalid="!!errors.networkSecret"
      />
      <LtButton
        variant="ghost"
        size="md"
        :title="secretVisible ? t('newGuided.hideSecret') : t('newGuided.showSecret')"
        :aria-label="secretVisible ? t('newGuided.hideSecret') : t('newGuided.showSecret')"
        @click="secretVisible = !secretVisible"
        >{{ secretVisible ? t('newGuided.hideSecret') : t('newGuided.showSecret') }}</LtButton
      >
    </div>
    <div v-if="model.role === 'server'" class="gw-actions">
      <LtButton variant="ghost" size="sm" @click="generateSecret">{{
        t('newGuided.generateSecret')
      }}</LtButton>
      <LtButton variant="ghost" size="sm" :disabled="!model.networkSecret" @click="copySecret">{{
        t('newGuided.copySecret')
      }}</LtButton>
    </div>
    <p v-if="errors.networkSecret" class="gw-error" role="alert">{{ t(errors.networkSecret) }}</p>
    <p v-else-if="copyState === 'ok'" class="gw-check" role="status">
      {{ t('newGuided.copied') }}
    </p>
    <p v-else-if="copyState === 'fail'" class="gw-error" role="status">
      {{ t('newGuided.copyFail') }}
    </p>
    <p class="gw-hint">
      {{
        model.role === 'server' ? t('newGuided.serverSecretHint') : t('newGuided.clientSecretHint')
      }}
    </p>
  </div>
</template>

<script setup lang="ts">
import { useId, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { LtButton, LtInput } from '@/shared/ui'
import { injectRequired } from '@/shared/lib/inject'
import { generateNetworkSecret } from '@/features/configs/lib/secret'
import { GUIDED_MODEL_KEY } from './context'

defineOptions({ name: 'GuidedStepNetwork' })

defineProps<{
  errors: Record<string, string>
}>()

const { t } = useI18n()
const model = injectRequired(GUIDED_MODEL_KEY, 'GuidedStepNetwork')
const nameId = `${useId()}-network-name`
const secretId = `${useId()}-network-secret`
const secretVisible = ref(false)
const copyState = ref<'idle' | 'ok' | 'fail'>('idle')
let copyTimer: ReturnType<typeof setTimeout> | undefined

const generateSecret = () => {
  model.networkSecret = generateNetworkSecret()
  secretVisible.value = true
  copyState.value = 'idle'
}

const copySecret = async () => {
  if (!model.networkSecret) return
  clearTimeout(copyTimer)
  try {
    await navigator.clipboard.writeText(model.networkSecret)
    copyState.value = 'ok'
  } catch {
    copyState.value = 'fail'
  }
  copyTimer = setTimeout(() => {
    copyState.value = 'idle'
  }, 1800)
}
</script>
