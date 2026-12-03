import { describe, expect, it } from 'vitest'
import { pickAutoConfigTarget } from '@/features/configs/lib/configSelection'

const config = (name: string): RunningItem => ({ configFileName: name })
const configs = [config('home-test'), config('HomeNet'), config('GameNet')]

const pick = (
  running: RunningItem[],
  options: { pinnedName?: string; lastRunName?: string; autoSelect?: boolean } = {}
) => pickAutoConfigTarget(configs, running, { autoSelect: true, ...options })

describe('pickAutoConfigTarget', () => {
  it('显式固定选择优先，即使该配置已停止', () => {
    const target = pick([config('HomeNet')], { pinnedName: 'home-test' })
    expect(target?.configFileName).toBe('home-test')
  })

  it('固定选择不存在时回落到运行中配置', () => {
    const target = pick([config('HomeNet')], { pinnedName: 'removed' })
    expect(target?.configFileName).toBe('HomeNet')
  })

  it('lastRun 不是运行中时，优先选第一个运行中的配置', () => {
    const target = pick([config('HomeNet')], { lastRunName: 'home-test' })
    expect(target?.configFileName).toBe('HomeNet')
  })

  it('lastRun 仍在运行则继续选它', () => {
    const target = pick([config('HomeNet'), config('GameNet')], { lastRunName: 'GameNet' })
    expect(target?.configFileName).toBe('GameNet')
  })

  it('多个运行中且无固定/lastRun 时，按列表顺序取第一个运行项', () => {
    const target = pick([config('GameNet'), config('HomeNet')])
    expect(target?.configFileName).toBe('HomeNet')
  })

  it('没有运行项时回落到 lastRun，再回落首项', () => {
    expect(pick([], { lastRunName: 'GameNet' })?.configFileName).toBe('GameNet')
    expect(pick([])?.configFileName).toBe('home-test')
  })

  it('窄屏不自动选中', () => {
    expect(pick([config('HomeNet')], { pinnedName: 'HomeNet', autoSelect: false })).toBeUndefined()
  })
})
