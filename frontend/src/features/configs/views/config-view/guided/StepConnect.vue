<template>
  <template v-if="model.role === 'client'">
    <div class="gw-field">
      <span class="gw-label">{{ t('newGuided.peerTitle') }}</span>
      <div v-for="(uri, index) in model.peers" :key="`peer-${index}`" class="gw-peer-row">
        <LtSelect
          class="gw-proto"
          :model-value="protoOf(uri)"
          :options="protoOptions(uri)"
          variant="outline"
          size="sm"
          :aria-label="`${t('newGuided.peerTitle')} ${index + 1}`"
          @update:model-value="updateProto(index, $event)"
        />
        <LtInput
          :model-value="restOf(uri)"
          variant="outline"
          placeholder="1.2.3.4:11010"
          :aria-label="`${t('newGuided.peerTitle')} ${index + 1}`"
          @update:model-value="updateRest(index, $event)"
        />
        <LtButton
          variant="text"
          size="md"
          circle
          :title="t('newGuided.removePeer')"
          :aria-label="t('newGuided.removePeer')"
          @click="removePeer(index)"
          ><LtGlyph name="close" :size="14"
        /></LtButton>
      </div>
      <LtButton variant="ghost" size="sm" class="gw-add" @click="addPeer">{{
        t('newGuided.addPeer')
      }}</LtButton>
      <p v-if="errors.peers" class="gw-error" role="alert">{{ t(errors.peers) }}</p>
      <p class="gw-hint">{{ t('newGuided.peerHint') }}</p>
    </div>
  </template>

  <template v-else>
    <div class="gw-field">
      <label class="gw-label" :for="portId">{{ t('newGuided.listenPort') }}</label>
      <LtInput
        v-model="model.listenPort"
        variant="outline"
        :input-id="portId"
        inputmode="numeric"
        :maxlength="5"
        placeholder="11010"
        :aria-label="t('newGuided.listenPort')"
        :aria-invalid="!!errors.listenPort"
      />
      <p v-if="errors.listenPort" class="gw-error" role="alert">{{ t(errors.listenPort) }}</p>
      <p v-else-if="portAutoAvoided" class="gw-check" role="status">
        {{
          t('newGuided.portAutoAvoided', {
            port: portAutoAvoided.from,
            next: portAutoAvoided.to
          })
        }}
      </p>
      <p v-if="portScanFailed" class="gw-hint">{{ t('newGuided.portScanFail') }}</p>
      <p class="gw-hint">{{ t('newGuided.listenPortHint') }}</p>
    </div>
  </template>
</template>

<script setup lang="ts">
import { useId } from 'vue'
import { useI18n } from 'vue-i18n'
import { LtButton, LtGlyph, LtInput, LtSelect } from '@/shared/ui'
import { joinTunnelUri, splitTunnelUri } from '@/features/configs/lib/tunnelUri'
import { injectRequired } from '@/shared/lib/inject'
import { GUIDED_MODEL_KEY } from './context'

defineOptions({ name: 'GuidedStepConnect' })

defineProps<{
  errors: Record<string, string>
  portAutoAvoided: { from: number; to: number } | null
  portScanFailed: boolean
}>()

const { t } = useI18n()
const model = injectRequired(GUIDED_MODEL_KEY, 'GuidedStepConnect')
const portId = `${useId()}-listen-port`

const GUIDED_PROTOCOLS = ['tcp', 'udp', 'ws', 'wss']
const protoOf = (uri: string) => splitTunnelUri(uri).proto
const restOf = (uri: string) => splitTunnelUri(uri).rest
const protoOptions = (uri: string) => {
  const current = protoOf(uri)
  const values = [...GUIDED_PROTOCOLS]
  if (current && !values.includes(current)) values.push(current)
  return values.map((value) => ({ label: value, value }))
}

const updateProto = (index: number, proto: string | number | null) => {
  model.peers[index] = joinTunnelUri(String(proto ?? ''), restOf(model.peers[index]))
}
const updateRest = (index: number, rest: string) => {
  model.peers[index] = joinTunnelUri(protoOf(model.peers[index]), rest)
}
const addPeer = () => model.peers.push('')
const removePeer = (index: number) => {
  model.peers.splice(index, 1)
  if (!model.peers.length) model.peers.push('')
}
</script>
