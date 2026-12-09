<template>
  <CreamDialog
    :model-value="visible"
    :title="title"
    width="380px"
    :before-close="beforeClose"
    @update:model-value="emit('update:visible', $event)"
  >
    <div class="sp-body" role="status" aria-live="polite">
      <span v-if="error" class="sp-mark sp-mark-error" aria-hidden="true"
        ><LtGlyph name="warning" :size="24"
      /></span>
      <span v-else-if="!running" class="sp-mark sp-mark-success" aria-hidden="true"
        ><LtGlyph name="check" :size="24"
      /></span>
      <span v-else class="sp-spinner" aria-hidden="true"></span>
      <p class="sp-text">{{ error || step }}</p>
    </div>
    <template v-if="error" #footer>
      <LtButton variant="primary" size="md" @click="emit('update:visible', false)">{{
        t('newCommon.close')
      }}</LtButton>
    </template>
  </CreamDialog>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import CreamDialog from '@/shared/ui/CreamDialog.vue'
import { LtButton, LtGlyph } from '@/shared/ui'

const props = defineProps<{
  visible: boolean
  title: string
  step: string
  error: string
  running: boolean
}>()

const emit = defineEmits<{ 'update:visible': [value: boolean] }>()
const { t } = useI18n()

// 操作进行中不允许关闭；成功自动关闭或由调用方关闭；失败后由用户关闭
const beforeClose = () => {
  if (props.running) return false
  emit('update:visible', false)
  return true
}
</script>

<style scoped>
.sp-body {
  display: flex;
  padding: var(--theme-space-2) 0 var(--theme-space-3);
  align-items: center;
  gap: var(--theme-space-3);
}

.sp-spinner {
  width: 18px;
  height: 18px;
  border: 2px solid var(--theme-border);
  border-top-color: var(--theme-accent-primary);
  border-radius: 50%;
  flex-shrink: 0;
  animation: sp-spin 0.8s linear infinite;
}

.sp-mark {
  display: inline-flex;
  width: 20px;
  height: 20px;
  font-size: 13px;
  font-weight: 700;
  color: var(--theme-color-danger);
  border: 1.5px solid var(--theme-color-danger);
  border-radius: 50%;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.sp-mark-success {
  color: var(--theme-accent-primary);
  border-color: var(--theme-accent-primary);
}

.sp-text {
  margin: 0;
  font-size: 13px;
  line-height: 1.6;
  color: var(--theme-text-primary);
}

@keyframes sp-spin {
  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .sp-spinner {
    animation-duration: 2s;
  }
}
</style>
