import { describe, expect, it, vi } from 'vitest'
import { useGuidedConfig } from '@/features/configs/composables/useGuidedConfig'

vi.mock('@/shared/platform/platformUtil', () => ({
  isAndroid: () => true,
  isWindows: () => false
}))
vi.mock('@/shared/platform/backend', () => ({
  backendMode: () => 'local',
  backendConfigs: () => ({ read: vi.fn() })
}))
vi.mock('@/shared/platform/mockData', () => ({
  useMockData: () => ({ readFileContent: vi.fn() })
}))
vi.mock('@/shared/store/easytier', () => ({
  useEasyTierStore: () => ({ configList: [], detectedCoreVersion: 'v2.7.0' })
}))

const createGuided = (saveOk: boolean) => {
  const emitSaved = vi.fn((_name: string, _content: string, done: (ok: boolean) => void) => {
    done(saveOk)
  })
  const onClose = vi.fn()
  const onAdvanced = vi.fn()
  const guided = useGuidedConfig({ emitSaved, onClose, onAdvanced })

  guided.model.role = 'client'
  guided.model.configName = 'testnet'
  guided.model.networkName = 'mynet'
  guided.model.networkSecret = 'secret123'
  guided.model.peers = ['1.2.3.4:11010']
  return { guided, emitSaved, onClose }
}

describe('useGuidedConfig 保存基线', () => {
  it('保存成功后应清除未保存状态，避免路由离开时误弹放弃确认', async () => {
    const { guided, onClose } = createGuided(true)
    expect(guided.isDirty.value).toBe(true)

    await guided.save()

    expect(onClose).toHaveBeenCalledOnce()
    expect(guided.isDirty.value).toBe(false)
  })

  it('保存失败时保留未保存状态', async () => {
    const { guided, onClose } = createGuided(false)

    await guided.save()

    expect(onClose).not.toHaveBeenCalled()
    expect(guided.saveFailed.value).toBe(true)
    expect(guided.isDirty.value).toBe(true)
  })
})
