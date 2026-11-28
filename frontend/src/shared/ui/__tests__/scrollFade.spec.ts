import { describe, expect, it } from 'vitest'
import { computeFadeOpacity } from '../scrollFade'

describe('scrollFade', () => {
  it('不可滚动时两侧渐隐都关闭', () => {
    expect(computeFadeOpacity(0, 0)).toEqual({ top: 0, bottom: 0 })
  })

  it('顶部随下滚 0→40px 连续渐显', () => {
    expect(computeFadeOpacity(0, 400).top).toBe(0)
    expect(computeFadeOpacity(10, 400).top).toBeCloseTo(0.25)
    expect(computeFadeOpacity(20, 400).top).toBeCloseTo(0.5)
    expect(computeFadeOpacity(40, 400).top).toBe(1)
    expect(computeFadeOpacity(200, 400).top).toBe(1)
  })

  it('底部在有裁切时常亮，接近底部连续渐隐', () => {
    expect(computeFadeOpacity(0, 400).bottom).toBe(1)
    expect(computeFadeOpacity(360, 400).bottom).toBe(1)
    expect(computeFadeOpacity(380, 400).bottom).toBeCloseTo(0.5)
    expect(computeFadeOpacity(390, 400).bottom).toBeCloseTo(0.25)
    expect(computeFadeOpacity(400, 400).bottom).toBe(0)
  })
})
