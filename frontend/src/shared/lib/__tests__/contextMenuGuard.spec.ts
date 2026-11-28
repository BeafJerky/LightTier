import { afterEach, describe, expect, it, vi } from 'vitest'
import { installContextMenuGuard, keepsNativeContextMenu } from '../contextMenuGuard'

const fakeTarget = (insideEditable: boolean) =>
  ({ closest: () => (insideEditable ? ({} as Element) : null) }) as unknown as EventTarget

describe('contextMenuGuard', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('非编辑区域保留浏览器默认菜单', () => {
    expect(keepsNativeContextMenu(fakeTarget(false))).toBe(false)
    expect(keepsNativeContextMenu(null)).toBe(false)
  })

  it('输入框与编辑器保留原生菜单', () => {
    expect(keepsNativeContextMenu(fakeTarget(true))).toBe(true)
  })

  it('安装后编辑区外阻止默认右键菜单，卸载后恢复', () => {
    const listeners = new Map<string, (event: MouseEvent) => void>()
    vi.stubGlobal('window', {
      addEventListener: (type: string, handler: (event: MouseEvent) => void) =>
        listeners.set(type, handler),
      removeEventListener: (type: string) => listeners.delete(type)
    })

    const uninstall = installContextMenuGuard()
    const handler = listeners.get('contextmenu')
    expect(handler).toBeTypeOf('function')

    const blocked = { target: fakeTarget(false), preventDefault: vi.fn() } as unknown as MouseEvent
    handler?.(blocked)
    expect(blocked.preventDefault).toHaveBeenCalledOnce()

    const allowed = { target: fakeTarget(true), preventDefault: vi.fn() } as unknown as MouseEvent
    handler?.(allowed)
    expect(allowed.preventDefault).not.toHaveBeenCalled()

    uninstall()
    expect(listeners.has('contextmenu')).toBe(false)
  })
})
