<script setup lang="ts">
export type GlyphName =
  | 'lock'
  | 'folder'
  | 'warning'
  | 'close'
  | 'plus'
  | 'check'
  | 'dot'
  | 'power'
  | 'search'

withDefaults(defineProps<{ name: GlyphName; size?: number }>(), { size: 16 })
</script>

<template>
  <svg
    class="lt-glyph"
    :width="size"
    :height="size"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.5"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    <template v-if="name === 'lock'">
      <rect x="4" y="10" width="16" height="10" rx="2" />
      <path d="M8 10V7a4 4 0 0 1 8 0v3" />
    </template>
    <template v-else-if="name === 'folder'">
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
    </template>
    <template v-else-if="name === 'warning'">
      <path d="M12 3.8 2.8 20h18.4z" />
      <path d="M12 9.2v4.6" />
      <circle cx="12" cy="17.1" r="0.9" fill="currentColor" stroke="none" />
    </template>
    <template v-else-if="name === 'close'">
      <path d="M6 6l12 12M18 6L6 18" />
    </template>
    <template v-else-if="name === 'plus'">
      <path d="M12 5v14M5 12h14" />
    </template>
    <template v-else-if="name === 'check'">
      <path d="M20 6 9 17l-5-5" />
    </template>
    <template v-else-if="name === 'search'">
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </template>
    <template v-else-if="name === 'power'">
      <path d="M12 3v9" />
      <path d="M6.3 6.3a8 8 0 1 0 11.4 0" />
    </template>
    <template v-else>
      <circle cx="12" cy="12" r="9" fill="currentColor" stroke="none" />
    </template>
  </svg>
</template>

<style scoped>
.lt-glyph {
  display: inline-block;
  vertical-align: -0.15em;
  flex: none;
}

.lt-glyph--lead {
  margin-right: 6px;
}
</style>
