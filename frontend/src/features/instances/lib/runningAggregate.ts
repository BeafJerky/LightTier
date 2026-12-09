/**
 * 总览 hero 运行态聚合（Android 多网络共用同一 VPN）
 *
 * 多个配置并行运行时，顶部连接卡片展示聚合结果：
 * - 节点数：各运行配置 nodeCount 求和；
 * - 平均延迟：按节点数加权（无节点数的配置按权重 1），避免小网络被大网络淹没。
 * 占位延迟（如 em dash）不计入平均。
 *
 * 完整性门槛：只要有一个运行配置还没有摘要，就不输出任何聚合值（全部回落 null）。
 * 摘要由监控页轮询与桌面健康采样写入，Android 上只轮询首个运行实例，缺项时若照常求和
 * 会把「部分网络」伪装成「全部网络」的总数；宁可让 UI 显示占位符 + 待获取提示。
 */
export interface RunningSummaryLike {
  nodeCount?: number
  avgLatency?: string
}

export interface RunningAggregate {
  /** 汇总节点数；任一运行配置缺摘要、或都没有 nodeCount 时为 null */
  nodeCount: number | null
  /** 加权平均延迟（"26.0ms"）；任一运行配置缺摘要、或无可解析延迟时为 null */
  avgLatency: string | null
}

export function aggregateRunningStats(
  runningNames: string[],
  summaryMap: Record<string, RunningSummaryLike | undefined>
): RunningAggregate {
  // 摘要未全部就绪：不给出「看起来完整」的总数（见文件头完整性门槛说明）
  const summaries: RunningSummaryLike[] = []
  for (const name of runningNames) {
    const summary = summaryMap[name]
    if (!summary) return { nodeCount: null, avgLatency: null }
    summaries.push(summary)
  }
  let nodeCount = 0
  let latencyWeight = 0
  let latencyAcc = 0
  let hasNodes = false
  let hasLatency = false
  for (const summary of summaries) {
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
    avgLatency: hasLatency ? `${(latencyAcc / latencyWeight).toFixed(1)} ms` : null
  }
}
