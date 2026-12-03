<template>
  <div class="gw-field">
    <span class="gw-label">{{ t('newGuided.addressTitle') }}</span>
    <div class="gw-seg" role="group" :aria-label="t('newGuided.addressTitle')">
      <button
        type="button"
        :class="{ active: model.addressMode === 'dhcp' }"
        :aria-pressed="model.addressMode === 'dhcp'"
        @click="model.addressMode = 'dhcp'"
        >{{ t('newGuided.addressDhcp') }}</button
      >
      <button
        type="button"
        :class="{ active: model.addressMode === 'static' }"
        :aria-pressed="model.addressMode === 'static'"
        @click="model.addressMode = 'static'"
        >{{ t('newGuided.addressStatic') }}</button
      >
    </div>
  </div>

  <div v-if="model.addressMode === 'static'" class="gw-field">
    <label class="gw-label" :for="ipv4Id">{{ t('newGuided.ipv4Label') }}</label>
    <LtInput
      v-model="model.ipv4"
      variant="outline"
      :input-id="ipv4Id"
      :placeholder="t('newGuided.ipv4Placeholder')"
      :aria-label="t('newGuided.ipv4Label')"
      :aria-invalid="!!errors.ipv4"
    />
    <p v-if="errors.ipv4" class="gw-error" role="alert">{{ t(errors.ipv4) }}</p>
    <p class="gw-hint">{{ t('newGuided.addressHintStatic') }}</p>
  </div>
  <p v-else class="gw-hint">
    {{
      model.role === 'server'
        ? t('newGuided.addressHintDhcpServer')
        : t('newGuided.addressHintDhcp')
    }}
  </p>

  <p v-if="model.role === 'server'" class="gw-hint">{{ t('newGuided.addressHintServer') }}</p>
</template>

<script setup lang="ts">
import { useId } from 'vue'
import { useI18n } from 'vue-i18n'
import { LtInput } from '@/shared/ui'
import { injectRequired } from '@/shared/lib/inject'
import { GUIDED_MODEL_KEY } from './context'

defineOptions({ name: 'GuidedStepAddress' })

defineProps<{
  errors: Record<string, string>
}>()

const { t } = useI18n()
const model = injectRequired(GUIDED_MODEL_KEY, 'GuidedStepAddress')
const ipv4Id = `${useId()}-ipv4`
</script>
