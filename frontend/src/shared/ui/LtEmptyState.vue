<template>
  <div class="lt-empty" :class="`lt-empty--${variant}`" role="status">
    <span v-if="icon" class="lt-empty__icon" aria-hidden="true"
      ><LtGlyph :name="icon" :size="22"
    /></span>
    <p class="lt-empty__title">{{ title }}</p>
    <span v-if="description" class="lt-empty__desc">{{ description }}</span>
    <div v-if="$slots.default" class="lt-empty__cta">
      <slot></slot>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 统一空态：card（卡片式，列表整块为空）/ inline（内联占位，详情未选中）。
 * 结构固定为「图标 + 标题 + 说明 + 操作」，全部走主题 token，暗色自适配。
 */
import LtGlyph, { type GlyphName } from './LtGlyph.vue'

withDefaults(
  defineProps<{
    variant?: 'card' | 'inline'
    icon?: GlyphName | ''
    title: string
    description?: string
  }>(),
  { variant: 'card', icon: '', description: '' }
)
</script>

<style scoped lang="less">
.lt-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  gap: 6px;
}

/* 卡片式：整块居中、限宽，避免整行空态拉成超宽卡片 */
.lt-empty--card {
  width: 100%;
  max-width: 520px;
  padding: 34px var(--theme-space-5);
  margin: 4px auto;
  background: var(--theme-bg-card);
  border: 1px solid var(--theme-border);
  border-radius: var(--theme-radius-xl);
  box-sizing: border-box;
}

/* 内联占位：无卡片、无边框 */
.lt-empty--inline {
  padding: var(--theme-space-10) var(--theme-space-5);
}

.lt-empty__icon {
  display: flex;
  width: 54px;
  height: 54px;
  margin-bottom: 2px;
  font-size: 24px;
  color: var(--theme-accent-primary);
  background: rgb(var(--theme-accent-primary-rgb, 232, 160, 160), 0.1);
  border-radius: var(--theme-radius-round);
  align-items: center;
  justify-content: center;
}

.lt-empty--inline .lt-empty__icon {
  width: auto;
  height: auto;
  margin-bottom: 4px;
  font-size: 40px;
  color: var(--theme-color-scrollbar);
  background: none;
}

.lt-empty__title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: var(--theme-text-primary);
}

.lt-empty--inline .lt-empty__title {
  font-weight: 500;
  color: var(--theme-text-secondary);
}

.lt-empty__desc {
  max-width: 280px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--theme-text-secondary);
}

.lt-empty__cta {
  margin-top: 8px;
}
</style>
