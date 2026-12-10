<template>
  <CreamDialog
    :model-value="modelValue"
    :title="t('newGuided.modeTitle')"
    width="460px"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <div class="amc-list">
      <button type="button" class="amc-card" @click="choose('guided')">
        <span class="amc-icon" aria-hidden="true">
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
          >
            <path d="M4 6h9M4 12h6M4 18h9" stroke-linecap="round" />
            <path d="m16 15 2.5 2.5L22 14" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        </span>
        <span class="amc-text">
          <span class="amc-title">
            {{ t('newGuided.modeGuided') }}
            <span class="amc-badge">{{ t('newGuided.recommended') }}</span>
          </span>
          <span class="amc-desc">{{ t('newGuided.modeGuidedDesc') }}</span>
        </span>
      </button>
      <button type="button" class="amc-card" @click="choose('full')">
        <span class="amc-icon" aria-hidden="true">
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
          >
            <rect x="4" y="4" width="16" height="16" rx="3" />
            <path d="M8 9h8M8 13h8M8 17h5" stroke-linecap="round" />
          </svg>
        </span>
        <span class="amc-text">
          <span class="amc-title">{{ t('newGuided.modeFull') }}</span>
          <span class="amc-desc">{{ t('newGuided.modeFullDesc') }}</span>
        </span>
      </button>
    </div>
    <template #footer>
      <LtButton variant="ghost" size="md" @click="emit('update:modelValue', false)">{{
        t('newCommon.cancel')
      }}</LtButton>
    </template>
  </CreamDialog>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import CreamDialog from '@/shared/ui/CreamDialog.vue'
import { LtButton } from '@/shared/ui'

defineOptions({ name: 'AddModeChooser' })

defineProps<{ modelValue: boolean }>()
const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  choose: [mode: 'guided' | 'full']
}>()

const { t } = useI18n()

const choose = (mode: 'guided' | 'full') => {
  emit('choose', mode)
  emit('update:modelValue', false)
}
</script>

<style scoped>
.amc-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.amc-card {
  display: flex;
  padding: 14px;
  color: var(--theme-text-primary);
  text-align: left;
  background: var(--theme-bg-card);
  border: 1.5px solid var(--theme-border);
  border-radius: var(--theme-radius-lg, 14px);
  align-items: flex-start;
  gap: 12px;
  transition: var(--theme-transition-colors);
}

.amc-card:hover {
  border-color: var(--theme-accent-primary);
}

.amc-icon {
  display: inline-flex;
  width: 36px;
  height: 36px;
  color: var(--theme-accent-primary);
  background: rgb(var(--theme-accent-primary-rgb, 232, 160, 160), 0.12);
  border-radius: var(--theme-radius-md, 10px);
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.amc-text {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 4px;
}

.amc-title {
  display: flex;
  font-size: 13.5px;
  font-weight: 600;
  align-items: center;
  gap: 8px;
}

.amc-badge {
  padding: 1px 7px;
  font-size: 10px;
  font-weight: 600;
  color: var(--theme-accent-primary);
  background: rgb(var(--theme-accent-primary-rgb, 232, 160, 160), 0.12);
  border-radius: var(--theme-radius-pill);
}

.amc-desc {
  font-size: 11.5px;
  line-height: 1.5;
  color: var(--theme-text-secondary);
}
</style>
