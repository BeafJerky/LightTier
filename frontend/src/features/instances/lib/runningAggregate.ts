/**
 * 总览 hero 运行态聚合（Android 多网络共用同一 VPN）
 *
 * 多个配置并行运行时，顶部连接卡片展示聚合结果：
 * - 节点数：各运行配置 nodeCount 求和；
 * - 平均延迟：按节点数加权（无节点数的配置按权重 1），避免小网络被大网络淹没。
 * 无数据的配置跳过；占位延迟（如 em dash）不计入平均。
 */
export interface RunningSummaryLike {
  nodeCount?: number
  avgLatency?: string
}

export interface RunningAggregate {
  /** 汇总节点数；所有运行配置都没有摘要时为 null */
  nodeCount: number | null
  /** 加权平均延迟（"26.0ms"）；无可解析延迟时为 null */
  avgLatency: string | null
}

export function aggregateRunningStats(
  runningNames: string[],
  summaryMap: Record<string, RunningSummaryLike | undefined>
): RunningAggregate {
  let nodeCount = 0
  let latencyWeight = 0
  let latencyAcc = 0
  let hasNodes = false
  let hasLatency = false
  for (const name of runningNames) {
    const summary = summaryMap[name]
    if (!summary) continue
    if (typeof summary.nodeCount === 'number') {
      nodeCount += summary.nodeCount
      hasNodes = true
    }
    const parsed = summary.avgLatency ? Number.parseFloat(summary.avgLatency) : Number.NaN
    if (Number.isFinite(parsed)) {
      const weight = Math.max(1, summary.nodeCount ?? 1)
      latencyAcc += parsed * weight
      latencyWeight += weight
      hasLatency = true
    }
  }
  return {
    nodeCount: hasNodes ? nodeCount : null,
    avgLatency: hasLatency ? `${(latencyAcc / latencyWeight).toFixed(1)}ms` : null
  }
}
