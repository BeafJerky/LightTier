import { describe, expect, it } from 'vitest'
import { formatTrayLatency, summarizeTray } from '@/shared/lib/traySummary'

const summary = (nodeCount: number, avgLatency: string) => ({ nodeCount, avgLatency })

describe('summarizeTray', () => {
  it('无运行配置时全为 0 / 空', () => {
    expect(summarizeTray([], { home: summary(3, '20ms') })).toEqual({
      runningCount: 0,
      nodeCount: 0,
      avgLatencyMs: null
    })
  })

  it('无摘要的运行配置按本机 1 个节点计', () => {
    expect(summarizeTray(['home', 'office'], {})).toEqual({
      runningCount: 2,
      nodeCount: 2,
      avgLatencyMs: null
    })
  })

  it('节点数求和，延迟取简单平均并忽略占位值', () => {
    const result = summarizeTray(['home', 'office', 'idle'], {
      home: summary(3, '20.0ms'),
      office: summary(5, '30.0ms'),
      idle: summary(2, '—')
    })
    expect(result.runningCount).toBe(3)
    expect(result.nodeCount).toBe(10)
    expect(result.avgLatencyMs).toBe(25)
  })

  it('只统计运行中的配置', () => {
    const result = summarizeTray(['home'], {
      home: summary(2, '10ms'),
      stopped: summary(9, '999ms')
    })
    expect(result.nodeCount).toBe(2)
    expect(result.avgLatencyMs).toBe(10)
  })
})

describe('formatTrayLatency', () => {
  it('保留一位小数，无样本显示占位符', () => {
    expect(formatTrayLatency(23.44)).toBe('23.4 ms')
    expect(formatTrayLatency(null)).toBe('—')
  })
})
