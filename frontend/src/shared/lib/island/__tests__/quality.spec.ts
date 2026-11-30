import { describe, expect, it } from 'vitest'
import { classifyQuality, QualityEpisode } from '../quality'

describe('classifyQuality', () => {
  it('无远端节点视为正常，避免空网络误报', () => {
    expect(classifyQuality({ avgLatencyMs: 999, lossRate: 9, peerCount: 0 })).toBe('good')
  })

  it('延迟或丢包达到阈值即降级', () => {
    expect(classifyQuality({ avgLatencyMs: 160, lossRate: 0, peerCount: 2 })).toBe('poor')
    expect(classifyQuality({ avgLatencyMs: 20, lossRate: 2.1, peerCount: 2 })).toBe('poor')
  })

  it('满足双条件才算恢复良好，中间值保持 fair', () => {
    expect(classifyQuality({ avgLatencyMs: 90, lossRate: 0.2, peerCount: 2 })).toBe('good')
    expect(classifyQuality({ avgLatencyMs: 120, lossRate: 0.2, peerCount: 2 })).toBe('fair')
  })
})

describe('QualityEpisode', () => {
  it('连续两次 poor 且跨度满 10s 才进入异常，只触发一次', () => {
    const episode = new QualityEpisode()
    expect(episode.push('poor', 1_000)).toBeNull()
    expect(episode.push('poor', 11_000)).toBe('enter')
    expect(episode.push('poor', 21_000)).toBeNull()
    expect(episode.active).toBe(true)
  })

  it('两次 poor 间隔不足 10s 时继续等待，持续劣化后仍会提示', () => {
    const episode = new QualityEpisode()
    expect(episode.push('poor', 1_000)).toBeNull()
    expect(episode.push('poor', 4_000)).toBeNull()
    expect(episode.push('poor', 7_000)).toBeNull()
    expect(episode.push('poor', 11_000)).toBe('enter')
  })

  it('采样断档超过 15s 后清空连续计数，不沿用断档前的 poor', () => {
    const episode = new QualityEpisode()
    expect(episode.push('poor', 1_000)).toBeNull()
    expect(episode.push('poor', 20_000)).toBeNull()
    expect(episode.push('poor', 30_000)).toBe('enter')
  })

  it('中间夹一次 fair 会重置连续计数', () => {
    const episode = new QualityEpisode()
    episode.push('poor', 1_000)
    episode.push('fair', 5_000)
    expect(episode.push('poor', 9_000)).toBeNull()
    expect(episode.active).toBe(false)
  })

  it('连续两次 good 才恢复', () => {
    const episode = new QualityEpisode()
    episode.push('poor', 1_000)
    episode.push('poor', 11_000)
    expect(episode.push('good', 21_000)).toBeNull()
    expect(episode.push('good', 31_000)).toBe('recover')
    expect(episode.active).toBe(false)
  })

  it('恢复后可以再次进入异常', () => {
    const episode = new QualityEpisode()
    episode.push('poor', 1_000)
    episode.push('poor', 11_000)
    episode.push('good', 21_000)
    episode.push('good', 31_000)
    episode.push('poor', 41_000)
    expect(episode.push('poor', 51_000)).toBe('enter')
  })
})
