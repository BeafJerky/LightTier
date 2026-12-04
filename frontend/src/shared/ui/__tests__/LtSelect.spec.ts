import { describe, expect, it, vi } from 'vitest'
import { createSSRApp, defineComponent, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import LtSelect from '../LtSelect.vue'

vi.mock('naive-ui', () => ({
  NSelect: defineComponent({
    emits: ['update:value'],
    setup(_, { attrs }) {
      return () => h('div', attrs)
    }
  })
}))

const options = [{ label: 'TCP', value: 'tcp' }]

describe('LtSelect validation contract', () => {
  it('associates an invalid select with its error message', async () => {
    const html = await renderToString(
      createSSRApp(LtSelect, {
        modelValue: 'tcp',
        options,
        invalid: true,
        ariaLabel: 'Protocol',
        ariaDescribedby: 'protocol-error'
      })
    )

    expect(html).toContain('lt-select--invalid')
    expect(html).toContain('aria-invalid="true"')
    expect(html).toContain('aria-describedby="protocol-error"')
  })

  it('does not expose validation state by default', async () => {
    const html = await renderToString(createSSRApp(LtSelect, { options }))

    expect(html).not.toContain('lt-select--invalid')
    expect(html).not.toContain('aria-invalid="true"')
    expect(html).not.toContain('aria-describedby=')
  })
})
