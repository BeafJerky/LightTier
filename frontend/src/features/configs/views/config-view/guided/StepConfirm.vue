<template>
  <div class="gw-summary">
    <div class="gw-summary-row">
      <span class="gw-summary-key">{{ t('newGuided.summaryRole') }}</span>
      <span class="gw-summary-val">{{
        model.role === 'server' ? t('newGuided.roleServer') : t('newGuided.roleClient')
      }}</span>
    </div>
    <div class="gw-summary-row">
      <span class="gw-summary-key">{{ t('newGuided.summaryName') }}</span>
      <span class="gw-summary-val">{{ model.configName.trim() }}</span>
    </div>
    <div class="gw-summary-row">
      <span class="gw-summary-key">{{ t('newGuided.summaryNetwork') }}</span>
      <span class="gw-summary-val">{{ model.networkName.trim() }}</span>
    </div>
    <div class="gw-summary-row">
      <span class="gw-summary-key">{{ t('newGuided.summarySecret') }}</span>
      <span class="gw-summary-val gw-summary-actions">
        <span>{{ secretVisible ? model.networkSecret : '••••••••' }}</span>
        <LtButton
          variant="text"
          size="sm"
          :aria-label="secretVisible ? t('newGuided.hideSecret') : t('newGuided.showSecret')"
          @click="secretVisible = !secretVisible"
          >{{ secretVisible ? t('newGuided.hideSecret') : t('newGuided.showSecret') }}</LtButton
        >
      </span>
    </div>
    <div class="gw-summary-row">
      <span class="gw-summary-key">{{
        model.role === 'server' ? t('newGuided.summaryListen') : t('newGuided.summaryPeers')
      }}</span>
      <span class="gw-summary-val">{{ connectText }}</span>
    </div>
    <div class="gw-summary-row">
      <span class="gw-summary-key">{{ t('newGuided.summaryAddress') }}</span>
      <span class="gw-summary-val">{{ addressText }}</span>
    </div>
  </div>

  <div v-if="model.role === 'server'" class="gw-switch-row">
    <div class="gw-switch-text">
      <span class="gw-switch-title">{{ t('newGuided.privateMode') }}</span>
      <span class="gw-hint">{{ t('newGuided.privateModeDesc') }}</span>
    </div>
    <LtSwitch v-model="model.privateMode" :aria-label="t('newGuided.privateMode')" />
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { LtButton, LtSwitch } from '@/shared/ui'
import { injectRequired } from '@/shared/lib/inject'
import { GUIDED_MODEL_KEY } from './context'

defineOptions({ name: 'GuidedStepConfirm' })

const { t } = useI18n()
const model = injectRequired(GUIDED_MODEL_KEY, 'GuidedStepConfirm')
const secretVisible = ref(false)

const connectText = computed(() => {
  if (model.role === 'server') return `tcp/udp :${model.listenPort.trim()}`
  return model.peers
    .map((peer) => peer.trim())
    .filter(Boolean)
    .join(', ')
})

const addressText = computed(() =>
  model.addressMode === 'static' ? model.ipv4.trim() : t('newGuided.addressDhcp')
)
</script>
