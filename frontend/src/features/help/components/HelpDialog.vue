<template>
  <CreamDialog
    v-model="visible"
    :title="t('help.title')"
    :subtitle="t('help.subtitle')"
    width="880px"
    height="760px"
  >
    <div class="help-wrap">
      <div v-if="loading" class="help-state">{{ t('help.loading') }}</div>
      <div v-else-if="failed" class="help-state">{{ t('help.loadFailed') }}</div>
      <article
        ref="articleRef"
        class="help-md"
        :class="{ 'is-hidden': loading || failed }"
        @click="onContentClick"
      ></article>
    </div>
  </CreamDialog>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { invoke, isTauri as isTauriRuntime } from '@tauri-apps/api/core'
import CreamDialog from '@/shared/ui/CreamDialog.vue'

const props = defineProps<{ modelValue: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [value: boolean] }>()

const { t, locale } = useI18n()

const visible = computed({
  get: () => props.modelValue,
  set: (value) => emit('update:modelValue', value)
})

const articleRef = ref<HTMLElement | null>(null)
const loading = ref(false)
const failed = ref(false)
let renderSeq = 0

const cssToken = (name: string, fallback: string): string => {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  return value || fallback
}

const loadDoc = async (): Promise<string> => {
  if (locale.value.startsWith('en')) {
    return (await import('@/features/help/content/help.en.md?raw')).default
  }
  return (await import('@/features/help/content/help.zh-CN.md?raw')).default
}

const renderContent = async () => {
  const seq = ++renderSeq
  loading.value = true
  failed.value = false
  try {
    const [{ marked }, md] = await Promise.all([import('marked'), loadDoc()])
    if (seq !== renderSeq) return
    const article = articleRef.value
    if (!article) return

    article.innerHTML = marked.parse(md, { gfm: true, breaks: false }) as string

    const blocks = Array.from(article.querySelectorAll<HTMLElement>('code.language-mermaid'))
    if (blocks.length) {
      const mermaid = (await import('mermaid')).default
      if (seq !== renderSeq) return
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        theme: 'base',
        themeVariables: {
          background: cssToken('--theme-bg-card', '#ffffff'),
          primaryColor: cssToken('--theme-bg-tag', '#f6ede4'),
          primaryTextColor: cssToken('--theme-text-primary', '#4a3728'),
          primaryBorderColor: cssToken('--theme-border', '#e8dcd1'),
          lineColor: cssToken('--theme-text-muted', '#8e8272'),
          secondaryColor: cssToken('--theme-bg', '#fcf5ee'),
          tertiaryColor: cssToken('--theme-bg-card', '#ffffff'),
          tertiaryTextColor: cssToken('--theme-text-primary', '#4a3728'),
          clusterBkg: cssToken('--theme-bg', '#fcf5ee'),
          clusterBorder: cssToken('--theme-border', '#e8dcd1'),
          edgeLabelBackground: cssToken('--theme-bg-card', '#ffffff'),
          fontSize: '13px'
        }
      })

      for (let i = 0; i < blocks.length; i++) {
        if (seq !== renderSeq) return
        const block = blocks[i]
        try {
          const { svg } = await mermaid.render(`lt-help-${seq}-${i}`, block.textContent || '')
          if (seq !== renderSeq) return
          const wrap = document.createElement('div')
          wrap.className = 'help-mermaid'
          wrap.innerHTML = svg
          block.closest('pre')?.replaceWith(wrap)
        } catch (error) {
          console.warn('帮助图表渲染失败:', error)
        }
      }
    }

    if (seq === renderSeq) loading.value = false
  } catch (error) {
    console.error('帮助内容加载失败:', error)
    if (seq === renderSeq) {
      failed.value = true
      loading.value = false
    }
  }
}

const onContentClick = async (event: MouseEvent) => {
  const target = event.target
  if (!(target instanceof Element)) return
  const anchor = target.closest('a')
  if (!anchor) return
  const href = anchor.getAttribute('href') || ''
  if (!href || href.startsWith('#')) return
  event.preventDefault()
  if (!/^https?:\/\//i.test(href)) return
  if (!isTauriRuntime()) {
    window.open(href, '_blank', 'noopener')
    return
  }
  try {
    await invoke('open_external_url', { url: href })
  } catch (error) {
    console.error('打开外部链接失败:', error)
  }
}

watch(
  () => props.modelValue,
  async (open) => {
    if (!open) return
    await nextTick()
    void renderContent()
  }
)

watch(locale, () => {
  if (props.modelValue) void renderContent()
})

onBeforeUnmount(() => {
  renderSeq++
})
</script>

<style scoped lang="less">
.help-wrap {
  min-height: 100%;
}

.help-state {
  display: flex;
  padding: 56px 0;
  font-size: 13px;
  color: var(--theme-text-secondary);
  justify-content: center;
}

.help-md {
  max-width: 760px;
  margin: 0 auto;
  font-size: 13px;
  line-height: 1.75;
  color: var(--theme-text-primary);
}

.help-md.is-hidden {
  display: none;
}

.help-md :deep(h1) {
  margin: 0 0 12px;
  font-size: 20px;
  font-weight: 600;
  line-height: 1.3;
}

.help-md :deep(h2) {
  padding-bottom: 6px;
  margin: 28px 0 10px;
  font-size: 15px;
  font-weight: 600;
  border-bottom: 1px solid var(--theme-border-light);
}

.help-md :deep(h3) {
  margin: 20px 0 8px;
  font-size: 14px;
  font-weight: 600;
}

.help-md :deep(p) {
  margin: 8px 0;
}

.help-md :deep(ul),
.help-md :deep(ol) {
  padding-left: 20px;
  margin: 8px 0;
}

.help-md :deep(li) {
  margin: 4px 0;
}

.help-md :deep(strong) {
  font-weight: 600;
  color: var(--theme-text-primary);
}

.help-md :deep(code) {
  padding: 1px 5px;
  font-family: var(--theme-font-mono);
  font-size: 12px;
  background: var(--theme-bg-tag);
  border-radius: 4px;
}

.help-md :deep(pre) {
  padding: 10px 12px;
  overflow: auto;
  background: var(--theme-bg-tag);
  border-radius: var(--theme-radius-md);
}

.help-md :deep(pre code) {
  padding: 0;
  background: transparent;
}

.help-md :deep(table) {
  width: 100%;
  margin: 10px 0;
  font-size: 12px;
  border-collapse: collapse;
}

.help-md :deep(th),
.help-md :deep(td) {
  padding: 7px 10px;
  text-align: left;
  overflow-wrap: break-word;
  vertical-align: top;
  border: 1px solid var(--theme-border-light);
  overflow-wrap: break-word;
}

.help-md :deep(th) {
  font-weight: 600;
  color: var(--theme-text-secondary);
  background: var(--theme-bg-tag);
}

.help-md :deep(blockquote) {
  padding: 8px 12px;
  margin: 12px 0;
  color: var(--theme-text-secondary);
  background: rgb(var(--theme-bg-rgb, 252, 245, 238), 0.6);
  border-left: 3px solid var(--theme-accent-primary);
  border-radius: 0 var(--theme-radius-sm) var(--theme-radius-sm) 0;
}

.help-md :deep(hr) {
  margin: 20px 0;
  border: 0;
  border-top: 1px solid var(--theme-border-light);
}

.help-md :deep(a) {
  color: var(--theme-accent-primary);
  text-decoration: underline;
  text-underline-offset: 2px;
}

.help-md :deep(.help-mermaid) {
  padding: 12px;
  margin: 14px 0;
  overflow-x: auto;
  text-align: center;
  background: var(--theme-bg);
  border: 1px solid var(--theme-border-light);
  border-radius: var(--theme-radius-md);
}

.help-md :deep(.help-mermaid svg) {
  height: auto;
  max-width: 100%;
}
</style>
