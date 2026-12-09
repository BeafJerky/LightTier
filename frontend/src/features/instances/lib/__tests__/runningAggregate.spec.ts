import { describe, expect, it } from 'vitest'
import { aggregateRunningStats } from '../runningAggregate'

describe('aggregateRunningStats', () => {
  it('汇总运行配置节点数与加权平均延迟', () => {
    const summary = {
      'a.toml': { nodeCount: 4, avgLatency: '20.0ms' },
      'b.toml': { nodeCount: 1, avgLatency: '50.0ms' }
    }
    expect(aggregateRunningStats(['a.toml', 'b.toml'], summary)).toEqual({
      nodeCount: 5,
      avgLatency: '26.0 ms'
    })
  })

  it('无数据返回 null，忽略占位延迟', () => {
    expect(aggregateRunningStats(['x.toml'], {})).toEqual({ nodeCount: null, avgLatency: null })
    expect(
      aggregateRunningStats(['x.toml'], { 'x.toml': { nodeCount: 2, avgLatency: '—' } })
    ).toEqual({ nodeCount: 2, avgLatency: null })
  })

  it('任一运行配置缺摘要时整体返回 null，不把部分数据当成总数', () => {
    const summary = { 'a.toml': { nodeCount: 4, avgLatency: '20.0ms' } }
    expect(aggregateRunningStats(['a.toml', 'b.toml'], summary)).toEqual({
      nodeCount: null,
      avgLatency: null
    })
    // 摘要补齐后才汇总
    expect(
      aggregateRunningStats(['a.toml', 'b.toml'], {
        ...summary,
        'b.toml': { nodeCount: 1, avgLatency: '50.0ms' }
      })
    ).toEqual({ nodeCount: 5, avgLatency: '26.0 ms' })
  })
})
