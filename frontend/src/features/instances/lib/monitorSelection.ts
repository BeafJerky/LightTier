export function resolveMonitorTarget(
  configs: RunningItem[],
  running: RunningItem[],
  requestedName: string,
  lastRunName: string,
  autoSelect: boolean
): RunningItem | undefined {
  const requested = configs.find((item) => item.configFileName === requestedName)
  if (requested) {
    const runtime = running.find((item) => item.configFileName === requestedName)
    return runtime ? { ...requested, ...runtime } : requested
  }
  if (!autoSelect) return undefined
  const last = running.find((item) => item.configFileName === lastRunName)
  const runtime = last || running[0]
  if (!runtime) return undefined
  const config = configs.find((item) => item.configFileName === runtime.configFileName)
  return config ? { ...config, ...runtime } : runtime
}

/**
 * Android 监控页目标选择（多实例运行时可切换）：
 * 显式 ?name= > 上次选中（store.lastSelectedConfig）> 首个运行实例。
 * 传入列表须已按运行态过滤，返回值一定是运行中的实例。
 */
export function resolveAndroidMonitorTarget(
  running: RunningItem[],
  requestedName: string,
  lastSelectedName: string
): RunningItem | undefined {
  if (requestedName) {
    const requested = running.find((item) => item.configFileName === requestedName)
    if (requested) return requested
  }
  if (lastSelectedName) {
    const last = running.find((item) => item.configFileName === lastSelectedName)
    if (last) return last
  }
  return running[0]
}
