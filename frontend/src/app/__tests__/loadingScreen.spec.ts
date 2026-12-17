import { afterEach, describe, expect, it, vi } from 'vitest'
import { dismissLoadingScreen } from '@/app/loadingScreen'

const makeEl = () => {
  const animations = [{ cancel: vi.fn() }, { cancel: vi.fn() }]
  const el = {
    remove: vi.fn(),
    getAnimations: vi.fn(() => animations),
    classList: { add: vi.fn() }
  }
  return { el, animations }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('loadingScreen 移除开屏层', () => {
  it('immediate 分支移除前取消层内全部动画', async () => {
    const { el, animations } = makeEl()
    vi.stubGlobal('document', { getElementById: () => el })

    await dismissLoadingScreen({ immediate: true })

    expect(el.getAnimations).toHaveBeenCalledWith({ subtree: true })
    animations.forEach((animation) => expect(animation.cancel).toHaveBeenCalledTimes(1))
    expect(el.remove).toHaveBeenCalledTimes(1)
  })

  it('有动效句柄时先走 exit 并 dispose，再取消残留动画并移除节点', async () => {
    const { el, animations } = makeEl()
    const splash = {
      ready: Promise.resolve(),
      exit: vi.fn(async () => {}),
      dispose: vi.fn(),
      startedAt: Date.now() - 1000,
      style: 'refined'
    }
    vi.stubGlobal('document', { getElementById: () => el })
    vi.stubGlobal('window', {
      __ltSplash: splash,
      localStorage: { getItem: () => 'off' }
    })

    await dismissLoadingScreen()

    expect(splash.exit).toHaveBeenCalledTimes(1)
    expect(splash.dispose).toHaveBeenCalledTimes(1)
    animations.forEach((animation) => expect(animation.cancel).toHaveBeenCalledTimes(1))
    expect(el.remove).toHaveBeenCalledTimes(1)
  })
})
