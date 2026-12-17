import { describe, expect, it, vi } from 'vitest'
import {
  PAGE_HIDDEN_ANIMATION_CLASS,
  bindHostWindowVisibility,
  bindVisibilityAnimationPause
} from '@/shared/lib/pageVisibility'

const createDoc = (initial: 'visible' | 'hidden') => {
  const classes = new Set<string>()
  const listeners = new Set<() => void>()
  const doc = {
    visibilityState: initial as DocumentVisibilityState,
    documentElement: {
      classList: {
        toggle: (name: string, force?: boolean) => {
          const next = force ?? !classes.has(name)
          if (next) classes.add(name)
          else classes.delete(name)
          return next
        },
        remove: (name: string) => classes.delete(name)
      }
    },
    addEventListener: vi.fn((_type: string, handler: () => void) => listeners.add(handler)),
    removeEventListener: vi.fn((_type: string, handler: () => void) => listeners.delete(handler))
  }
  const setVisibility = (state: 'visible' | 'hidden') => {
    doc.visibilityState = state
    listeners.forEach((handler) => handler())
  }
  return { doc: doc as unknown as Document, classes, setVisibility, listeners }
}

describe('pageVisibility', () => {
  it('按可见性切换暂停类：隐藏加类、可见移除、初始状态立即同步', () => {
    const { doc, classes, setVisibility } = createDoc('hidden')
    const binding = bindVisibilityAnimationPause(doc)
    expect(classes.has(PAGE_HIDDEN_ANIMATION_CLASS)).toBe(true)

    setVisibility('visible')
    expect(classes.has(PAGE_HIDDEN_ANIMATION_CLASS)).toBe(false)

    setVisibility('hidden')
    expect(classes.has(PAGE_HIDDEN_ANIMATION_CLASS)).toBe(true)
    binding.dispose()
  })

  it('dispose 后移除监听与类名，不再响应可见性变化', () => {
    const { doc, classes, setVisibility, listeners } = createDoc('visible')
    const binding = bindVisibilityAnimationPause(doc)
    binding.dispose()
    expect(listeners.size).toBe(0)
    setVisibility('hidden')
    expect(classes.has(PAGE_HIDDEN_ANIMATION_CLASS)).toBe(false)
  })

  it('宿主窗口隐藏信号与 document 可见性取或，任一隐藏即暂停', () => {
    const { doc, classes, setVisibility } = createDoc('visible')
    const binding = bindVisibilityAnimationPause(doc)

    binding.setWindowHidden(true)
    expect(classes.has(PAGE_HIDDEN_ANIMATION_CLASS)).toBe(true)

    setVisibility('hidden')
    binding.setWindowHidden(false)
    expect(classes.has(PAGE_HIDDEN_ANIMATION_CLASS)).toBe(true)

    setVisibility('visible')
    expect(classes.has(PAGE_HIDDEN_ANIMATION_CLASS)).toBe(false)
    binding.dispose()
  })

  it('注册监听后主动读取宿主可见性：首帧事件丢失时仍能按初始隐藏状态暂停', async () => {
    const { doc, classes } = createDoc('visible')
    const binding = bindVisibilityAnimationPause(doc)
    const handlerRef: { current?: (hidden: boolean) => void } = {}

    await bindHostWindowVisibility(binding, {
      subscribe: async (handler) => {
        handlerRef.current = handler
      },
      readHidden: async () => true
    })

    expect(handlerRef.current).toBeTypeOf('function')
    expect(classes.has(PAGE_HIDDEN_ANIMATION_CLASS)).toBe(true)
    binding.dispose()
  })

  it('初始读取完成前事件先到达时以事件为准，过期读取不覆盖', async () => {
    const { doc, classes } = createDoc('visible')
    const binding = bindVisibilityAnimationPause(doc)
    await bindHostWindowVisibility(binding, {
      subscribe: async (handler) => {
        handler(false)
      },
      readHidden: async () => true
    })

    expect(classes.has(PAGE_HIDDEN_ANIMATION_CLASS)).toBe(false)
    binding.dispose()
  })
})
