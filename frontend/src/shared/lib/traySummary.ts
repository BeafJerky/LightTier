/**
 * 托盘摘要：把运行列表与监控健康摘要汇总成一行全局状态。
 * 纯函数，供 tooltip 与右键菜单状态行共用。
 */
export interface TraySummarySource {
  nodeCount: number
  avgLatency: string
}

export interface TraySummary {
  runningCount: number
  /** 各运行配置的节点数之和；尚无摘要时按本机 1 个计 */
  nodeCount: number
  /** 各运行配置可解析延迟的简单平均；无有效样本为 null */
  avgLatencyMs: number | null
}

export function summarizeTray(
  runningNames: readonly string[],
  summaries: Readonly<Record<string, TraySummarySource>>
): TraySummary {
  let nodeCount = 0
  const latencies: number[] = []
  for (const name of runningNames) {
    const summary = summaries[name]
    nodeCount += summary?.nodeCount ?? 1
    if (!summary) continue
    const latency = Number.parseFloat(summary.avgLatency)
    if (Number.isFinite(latency)) latencies.push(latency)
  }
  return {
    runningCount: runningNames.length,
    nodeCount,
    avgLatencyMs: latencies.length
      ? latencies.reduce((sum, value) => sum + value, 0) / latencies.length
      : null
  }
}

export const formatTrayLatency = (ms: number | null): string =>
  ms === null ? '—' : `${ms.toFixed(1)} ms`
