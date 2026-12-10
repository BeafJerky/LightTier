import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_SPLASH_PACING,
  DEFAULT_SPLASH_STYLE,
  readSplashPacing,
  readSplashStyle,
  writeSplashPacing,
  writeSplashStyle
} from '@/shared/lib/splashPrefs'

const createStorage = (): Storage => {
  const map = new Map<string, string>()
  return {
    get length() {
      return map.size
    },
    clear: () => map.clear(),
    getItem: (key: string) => (map.has(key) ? map.get(key)! : null),
    key: (index: number) => Array.from(map.keys())[index] ?? null,
    removeItem: (key: string) => void map.delete(key),
    setItem: (key: string, value: string) => void map.set(key, String(value))
  }
}

describe('splashPrefs', () => {
  let storage: Storage

  beforeEach(() => {
    storage = createStorage()
    vi.stubGlobal('window', { localStorage: storage })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('缺省时使用精致版与完整播放', () => {
    expect(readSplashStyle()).toBe(DEFAULT_SPLASH_STYLE)
    expect(readSplashPacing()).toBe(DEFAULT_SPLASH_PACING)
  })

  it('非法取值回落到默认值', () => {
    storage.setItem('splash-style', 'unknown')
    storage.setItem('splash-pacing', 'later')
    expect(readSplashStyle()).toBe(DEFAULT_SPLASH_STYLE)
    expect(readSplashPacing()).toBe(DEFAULT_SPLASH_PACING)
  })

  it('写入后按裸字符串保存，供首屏脚本直接读取', () => {
    writeSplashStyle('poster')
    writeSplashPacing('off')
    expect(storage.getItem('splash-style')).toBe('poster')
    expect(storage.getItem('splash-pacing')).toBe('off')
    expect(readSplashStyle()).toBe('poster')
    expect(readSplashPacing()).toBe('off')
  })
})
