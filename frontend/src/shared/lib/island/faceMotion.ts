export interface FaceAnimationState {
  /** 用户设置：表情动画开关 */
  faceEnabled: boolean
  /** 应用动效减弱或系统 prefers-reduced-motion */
  reducedMotion: boolean
  /** 灵动岛处于紧凑通知/卡片/概览等活跃态（非 idle 胶囊） */
  active: boolean
  hovered: boolean
  focused: boolean
}

/**
 * 呼吸/眨眼只在被注意或有事件时播放。
 * 静置 idle 胶囊不再常驻无限动画，避免 WebView2 持续 60fps 合成造成 CPU 空转。
 */
export const shouldAnimateFace = (state: FaceAnimationState): boolean =>
  state.faceEnabled && !state.reducedMotion && (state.active || state.hovered || state.focused)
