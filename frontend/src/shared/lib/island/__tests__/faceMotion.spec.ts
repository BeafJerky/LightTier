import { describe, expect, it } from 'vitest'
import { shouldAnimateFace } from '../faceMotion'

const base = {
  faceEnabled: true,
  reducedMotion: false,
  active: false,
  hovered: false,
  focused: false
}

describe('shouldAnimateFace', () => {
  it('静置空闲胶囊不播放呼吸/眨眼', () => {
    expect(shouldAnimateFace(base)).toBe(false)
  })

  it('通知/卡片活跃态、悬停、键盘聚焦时播放', () => {
    expect(shouldAnimateFace({ ...base, active: true })).toBe(true)
    expect(shouldAnimateFace({ ...base, hovered: true })).toBe(true)
    expect(shouldAnimateFace({ ...base, focused: true })).toBe(true)
  })

  it('表情动画关闭或减弱动效时不播放', () => {
    expect(shouldAnimateFace({ ...base, hovered: true, faceEnabled: false })).toBe(false)
    expect(shouldAnimateFace({ ...base, hovered: true, reducedMotion: true })).toBe(false)
    expect(shouldAnimateFace({ ...base, active: true, reducedMotion: true })).toBe(false)
  })
})
