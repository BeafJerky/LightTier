<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { isTauri as isTauriRuntime } from '@tauri-apps/api/core'
import { fetch as tauriFetch } from '@tauri-apps/plugin-http'
import CreamDialog from '@/shared/ui/CreamDialog.vue'
import { LtButton, LtGlyph, LtInput } from '@/shared/ui'
import { USER_AGENT } from '@/shared/constants/easytier'
import { DERP_MAP_MAX_BYTES, mergeDerpPeers, parseDerpMapText } from '@/entities/config/derpMap'

defineOptions({ name: 'ConfigDerpMapDialog' })

const props = defineProps<{ existingPeers: string[] }>()
const emit = defineEmits<{ add: [uris: string[]] }>()

const { t } = useI18n()
const FETCH_TIMEOUT_MS = 10_000
const fieldId = `derp-map-source-${Math.random().toString(36).slice(2, 8)}`

type ImportError =
  | 'invalid_source'
  | 'fetch_failed'
  | 'timeout'
  | 'too_large'
  | 'invalid_map'
  | 'no_nodes'

const visible = ref(false)
const source = ref('')
const loading = ref(false)
const error = ref<ImportError | ''>('')
const result = ref<{ added: number; skipped: number } | undefined>()

const ERROR_KEYS: Record<ImportError, string> = {
  invalid_source: 'newEdit.derpMapErrorInvalidSource',
  fetch_failed: 'newEdit.derpMapErrorFetchFailed',
  timeout: 'newEdit.derpMapErrorTimeout',
  too_large: 'newEdit.derpMapErrorTooLarge',
  invalid_map: 'newEdit.derpMapErrorInvalidMap',
  no_nodes: 'newEdit.derpMapErrorNoNodes'
}
const errorText = computed(() => (error.value ? t(ERROR_KEYS[error.value]) : ''))

const isTauriEnv = (): boolean => {
  try {
    return isTauriRuntime()
  } catch {
    return false
  }
}

const isSupportedMapUrl = (value: string): boolean => {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return false
  }
  if (url.protocol !== 'https:') return false
  if (url.username || url.password || url.hash || url.port === '0') return false
  return /^https:\/\/[^/\s]/i.test(value)
}

const fetchMapText = async (url: string): Promise<string> => {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
  const init: RequestInit & { connectTimeout?: number; maxRedirections?: number } = {
    method: 'GET',
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json, text/plain, */*' },
    connectTimeout: FETCH_TIMEOUT_MS,
    maxRedirections: 3,
    signal: controller.signal
  }
  try {
    // 桌面/Android 走 plugin-http 绕过 CORS；agent Web/浏览器预览退回全局 fetch
    const res = isTauriEnv() ? await tauriFetch(url, init) : await fetch(url, init as RequestInit)
    if (!res.ok) throw 'fetch_failed'
    const declared = Number(res.headers.get('content-length') ?? '')
    if (Number.isFinite(declared) && declared > DERP_MAP_MAX_BYTES) throw 'too_large'
    const text = await res.text()
    if (new TextEncoder().encode(text).length > DERP_MAP_MAX_BYTES) throw 'too_large'
    return text
  } catch (reason) {
    if (reason === 'fetch_failed' || reason === 'too_large') throw reason
    if (controller.signal.aborted || (reason as { name?: string })?.name === 'AbortError') {
      throw 'timeout'
    }
    throw 'fetch_failed'
  } finally {
    clearTimeout(timer)
  }
}

const open = () => {
  source.value = ''
  error.value = ''
  result.value = undefined
  loading.value = false
  visible.value = true
}

const clearFeedback = () => {
  error.value = ''
  result.value = undefined
}

const submit = async () => {
  if (loading.value) return
  const value = source.value.trim()
  if (!value) return
  loading.value = true
  error.value = ''
  result.value = undefined
  try {
    let text = value
    if (!value.startsWith('{') && !value.startsWith('[')) {
      if (!isSupportedMapUrl(value)) {
        error.value = 'invalid_source'
        return
      }
      text = await fetchMapText(value)
    }
    const parsed = parseDerpMapText(text)
    if (!parsed.ok) {
      error.value = parsed.error
      return
    }
    const merged = mergeDerpPeers(props.existingPeers, parsed.peers)
    if (merged.added > 0) emit('add', merged.toAdd)
    result.value = { added: merged.added, skipped: merged.skipped }
  } catch (code) {
    error.value = typeof code === 'string' ? (code as ImportError) : 'fetch_failed'
  } finally {
    loading.value = false
  }
}
</script>

<template>
  <div class="derp-map-entry">
    <LtButton variant="ghost" size="sm" @click="open">
      <LtGlyph name="plus" class="lt-glyph--lead" :size="14" />
      {{ t('newEdit.derpMapAdd') }}
    </LtButton>
    <CreamDialog v-model="visible" :title="t('newEdit.derpMapTitle')" width="560px">
      <div class="derp-map">
        <p class="derp-map-desc">{{ t('newEdit.derpMapPurpose') }}</p>
        <p class="derp-map-desc">{{ t('newEdit.derpMapServices') }}</p>
        <label class="derp-map-label" :for="fieldId">{{ t('newEdit.derpMapSourceLabel') }}</label>
        <LtInput
          v-model="source"
          class="derp-map-input"
          type="textarea"
          variant="outline"
          :input-id="fieldId"
          :aria-label="t('newEdit.derpMapSourceLabel')"
          :aria-invalid="!!error"
          :aria-describedby="error ? `${fieldId}-error` : undefined"
          :placeholder="t('newEdit.derpMapSourcePlaceholder')"
          :disabled="loading"
          :spellcheck="false"
          autocomplete="off"
          @update:model-value="clearFeedback"
        />
        <div v-if="error" :id="`${fieldId}-error`" class="derp-map-error" role="alert">
          {{ errorText }}
        </div>
        <div v-if="result" class="derp-map-success" role="status">
          {{ t('newEdit.derpMapSuccess', result) }}
        </div>
        <p class="derp-map-help">{{ t('newEdit.derpMapHelp') }}</p>
      </div>
      <template #footer>
        <div class="derp-map-footer">
          <LtButton variant="ghost" size="md" :disabled="loading" @click="visible = false">
            {{ t('newCommon.close') }}
          </LtButton>
          <LtButton
            variant="primary"
            size="md"
            :loading="loading"
            :disabled="loading || !source.trim()"
            @click="submit"
          >
            {{ t('newEdit.derpMapConfirm') }}
          </LtButton>
        </div>
      </template>
    </CreamDialog>
  </div>
</template>

<style scoped>
.derp-map-entry {
  align-self: flex-start;
}

.derp-map {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.derp-map-desc {
  margin: 0;
  font-size: 13px;
  line-height: 1.55;
  color: var(--theme-text-secondary, #7a6e5e);
}

.derp-map-label {
  font-size: 13px;
  font-weight: 500;
  color: var(--theme-text-primary, #3a332a);
}

.derp-map-input :deep(.n-input__textarea-el) {
  min-height: 108px;
  font-family: var(--theme-font-mono, 'JetBrains Mono', monospace);
  font-size: 12px;
  line-height: 1.5;
}

.derp-map-error {
  font-size: 12px;
  line-height: 1.5;
  color: var(--theme-color-error, #c26868);
}

.derp-map-success {
  font-size: 12px;
  line-height: 1.5;
  color: var(--theme-color-success-dark, #6aaa78);
}

.derp-map-help {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--theme-text-secondary, #7a6e5e);
}

.derp-map-footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
</style>
