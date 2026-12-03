import { describe, expect, it } from 'vitest'
import * as toml from 'smol-toml'
import { createNewConfigToml, randomConfigId } from '@/features/configs/lib/newConfigDraft'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

describe('newConfigDraft', () => {
  it('生成合法 UUID，且每次不同', () => {
    const first = randomConfigId()
    const second = randomConfigId()
    expect(first).toMatch(UUID_PATTERN)
    expect(second).toMatch(UUID_PATTERN)
    expect(first).not.toBe(second)
  })

  it('初始 TOML 含 instance_id 与 dhcp，且不写 rpc_portal', () => {
    const text = createNewConfigToml()
    const parsed = toml.parse(text) as Record<string, any>
    expect(parsed.instance_id).toMatch(UUID_PATTERN)
    expect(parsed.dhcp).toBe(true)
    expect(parsed.rpc_portal).toBeUndefined()
  })
})
