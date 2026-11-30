export interface QualitySample {
  avgLatencyMs: number
  lossRate: number
  peerCount: number
}

export type QualityLevel = 'good' | 'fair' | 'poor'

const POOR_LATENCY_MS = 150
const POOR_LOSS_RATE = 2
const GOOD_LATENCY_MS = 100
const GOOD_LOSS_RATE = 1

/** 启动/重启后的宽限期：建链阶段的短暂高延迟不判劣化 */
export const QUALITY_STARTUP_GRACE_MS = 30_000
/** 相邻采样间隔超过该值时视为断档（实例重启、订阅中断），重新累计连续次数 */
export const QUALITY_SAMPLE_GAP_MS = 15_000
/** 劣化需持续的最短时长：监控页 3s 采样时，避免几秒抖动直接弹卡 */
export const QUALITY_MIN_POOR_SPAN_MS = 10_000

export function classifyQuality(sample: QualitySample): QualityLevel {
  if (sample.peerCount <= 0) return 'good'
  if (sample.avgLatencyMs >= POOR_LATENCY_MS || sample.lossRate >= POOR_LOSS_RATE) {
    return 'poor'
  }
  if (sample.avgLatencyMs < GOOD_LATENCY_MS && sample.lossRate < GOOD_LOSS_RATE) {
    return 'good'
  }
  return 'fair'
}

/**
 * 两次连续越界、且跨度不小于 10s 才提示，避免采样抖动/建链瞬时高延迟反复弹卡；
 * 两次连续恢复才撤销。采样断档超过 15s 时清空连续计数，按新窗口重新判定。
 */
export class QualityEpisode {
  private activeState = false
  private poorCount = 0
  private goodCount = 0
  private firstPoorAt = 0
  private lastSampleAt: number | null = null

  get active(): boolean {
    return this.activeState
  }

  push(level: QualityLevel, now = Date.now()): 'enter' | 'recover' | null {
    if (this.lastSampleAt !== null && now - this.lastSampleAt > QUALITY_SAMPLE_GAP_MS) {
      // 断档后不沿用旧窗口的连续计数；已激活状态保留，恢复仍需两次 good
      this.poorCount = 0
      this.goodCount = 0
      this.firstPoorAt = 0
    }
    this.lastSampleAt = now

    if (!this.activeState) {
      if (level === 'poor') {
        if (this.poorCount === 0) this.firstPoorAt = now
        this.poorCount += 1
      } else {
        this.poorCount = 0
        this.firstPoorAt = 0
      }
      if (this.poorCount < 2 || now - this.firstPoorAt < QUALITY_MIN_POOR_SPAN_MS) return null
      this.activeState = true
      this.poorCount = 0
      this.goodCount = 0
      return 'enter'
    }

    this.goodCount = level === 'good' ? this.goodCount + 1 : 0
    if (this.goodCount < 2) return null
    this.activeState = false
    this.goodCount = 0
    this.poorCount = 0
    return 'recover'
  }
}
