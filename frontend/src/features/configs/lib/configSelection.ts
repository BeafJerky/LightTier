/**
 * 无显式目标时，配置页自动选中的兜底规则。
 *
 * 显式选择（列表点击 / 总览卡片带 ?name）优先保持；
 * 否则优先运行中的配置：lastRun 仍在运行则用它，否则第一个运行项；
 * 都没有运行项时才回落到 lastRun（可能是已停止的测试配置）或首项。
 * 避免服务托管/自动启动的配置在列表里“明明在跑”，页面却选中一个已停止的旧配置。
 */
export function pickAutoConfigTarget(
  configs: readonly RunningItem[],
  running: readonly RunningItem[],
  options: { pinnedName?: string; lastRunName?: string; autoSelect: boolean }
): RunningItem | undefined {
  if (!options.autoSelect) return undefined
  const pinned = options.pinnedName
    ? configs.find((item) => item.configFileName === options.pinnedName)
    : undefined
  if (pinned) return pinned
  const runningNames = new Set(running.map((item) => item.configFileName))
  const last = options.lastRunName
    ? configs.find((item) => item.configFileName === options.lastRunName)
    : undefined
  if (last && runningNames.has(last.configFileName)) return last
  const firstRunning = configs.find((item) => runningNames.has(item.configFileName))
  return firstRunning || last || configs[0]
}
