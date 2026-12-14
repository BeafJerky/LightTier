<template>
  <div
    class="nd"
    :class="{ 'nd-android': isAndroidPlatform, 'nd-list-empty': displayList.length === 0 }"
  >
    <div v-if="isQueued" class="nd-queue-bar">
      <span class="nd-queue-icon">⟳</span>
      <span class="nd-queue-text">
        {{ t('newOverview.queueStarting', { name: queueRunningName, left: queueLeftCount }) }}
      </span>
    </div>

    <template v-if="isAndroidPlatform">
      <!-- 安卓：连接状态优先，配置列表作为切换入口 -->
      <OverviewHero
        v-if="displayList.length > 0"
        :active="!!primaryRunning"
        :virtual-ip="heroVirtualIp"
        :caption="quickConnectCaption"
        :name="heroConfig?.configFileName"
        :description="heroDescription"
        :node-count="aggregate.nodeCount ?? undefined"
        :avg-latency="aggregate.avgLatency ?? undefined"
        :stop-label="runningConfigs.length > 1 ? t('newOverview.stopAll') : undefined"
        :running-count="runningCount"
        :stopped-count="stoppedCount"
        :total-count="totalCount"
        :disabled="isQueued"
        @stop="stopHero"
        @connect="connectHero"
        @monitor="openHeroMonitor"
        @config="openHeroConfig"
      />

      <section class="nda-config-section">
        <div class="nda-section-head">
          <h2 class="nda-section-title">{{ t('newOverview.myConfigs') }}</h2>
          <LtButton
            v-if="displayList.length > 0"
            variant="text"
            size="lg"
            circle
            class="nda-new-btn"
            :aria-label="t('newConfig.addConfig')"
            :title="t('newConfig.addConfig')"
            @click="goCreateConfig"
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              aria-hidden="true"
            >
              <path d="M12 5v14M5 12h14" />
            </svg>
          </LtButton>
        </div>

        <div class="nda-list lt-loading-host">
          <LoadingOverlay :show="easyTierStore.configListLoading" />
          <ConfigRow
            v-for="cfg in displayList"
            :key="cfg.configFileName"
            :cfg="cfg"
            :summary="summaryMap[cfg.configFileName]"
            :disabled="isQueued"
            @open="goConfigDetail"
            @toggle="toggleConfig"
          />

          <div
            v-if="displayList.length === 0 && !easyTierStore.configListLoading"
            class="nda-empty"
          >
            <span class="nda-empty-icon">
              <svg
                width="26"
                height="26"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.7"
                aria-hidden="true"
              >
                <circle cx="6" cy="12" r="2.4" />
                <circle cx="18" cy="6" r="2.4" />
                <circle cx="18" cy="18" r="2.4" />
                <path d="M8.2 11.1l7.6-4.1M8.2 12.9l7.6 4.1" />
              </svg>
            </span>
            <p class="nda-empty-title">{{ t('newOverview.emptyNoConfig') }}</p>
            <span class="nda-empty-desc">{{ t('newOverview.emptyNoConfigDesc') }}</span>
            <LtButton variant="primary" size="lg" class="nda-empty-cta" @click="goCreateConfig">
              {{ t('newCommon.createConfig') }}
            </LtButton>
          </div>
        </div>
      </section>
    </template>

    <template v-else>
      <OverviewHeader :running="runningCount" :stopped="stoppedCount" :total="totalCount" />

      <div class="nd-block nd-block-configs">
        <div v-if="displayList.length > 0" class="nd-grid-head">
          <span class="nd-grid-count">{{ t('newOverview.configsTotal', { n: totalCount }) }}</span>
          <LtButton variant="secondary" size="sm" class="nd-add-btn" @click="goCreateConfig">
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              aria-hidden="true"
            >
              <path d="M12 5v14M5 12h14" />
            </svg>
            {{ t('newCommon.createConfig') }}
          </LtButton>
        </div>
        <div
          class="nd-grid lt-loading-host"
          v-scroll-fade
          v-show="displayList.length > 0 || easyTierStore.configListLoading"
        >
          <LoadingOverlay :show="easyTierStore.configListLoading" />
          <ConfigCard
            v-for="cfg in displayList"
            :key="cfg.configFileName"
            :cfg="cfg"
            :summary="summaryMap[cfg.configFileName]"
            @open="goConfigDetail"
            @start="startAction"
            @stop="stopAction"
            @monitor="goMonitorDetail"
          />
        </div>
        <LtEmptyState
          v-if="displayList.length === 0 && !easyTierStore.configListLoading"
          :title="t('newOverview.emptyNoConfig')"
          :description="t('newOverview.emptyNoConfigDesc')"
        >
          <LtButton variant="primary" size="md" @click="goCreateConfig">{{
            t('newCommon.createConfig')
          }}</LtButton>
        </LtEmptyState>
      </div>
    </template>

    <!-- 自定义确认弹窗（替代原生 confirm） -->
    <CreamDialog v-model="cfmVisible" :title="cfmTitle" width="400px">
      <p class="nd-cfm-msg">{{ cfmMessage }}</p>
      <template #footer>
        <div class="nd-cfm-footer">
          <LtButton variant="ghost" @click="resolveConfirm(false)">
            {{ t('newCommon.cancel') }}
          </LtButton>
          <LtButton variant="primary" @click="resolveConfirm(true)">
            {{ t('newCommon.confirm') }}
          </LtButton>
        </div>
      </template>
    </CreamDialog>
  </div>
</template>

<script setup lang="ts">
/**
 * overview — 网络总览页（统计卡片 + 配置卡片网格）
 *
 * 核心职责：展示各配置的运行状态与监控摘要（5.2 monitorSummary），提供启动/停止入口。
 * 启动链路（与 config-view 的差异）：入队串行启动（useStartQueue）→ 端口冲突预检
 * → Android 多网络独立启停（共享同一 VPN，启动不影响其他运行配置）→ autoMetric 记录
 * → 失败回滚兜底。
 * 自动运行：首次加载时按持久化设置（store.autoRunNetworkSetting）自动启动指定配置。
 * 平台差异：Android 卡片展示虚拟 IP（无 PID）；桌面展示 PID。
 * Android hero（连接卡片）聚合全部运行配置：虚拟 IP 取首个运行配置并标注 +N 个额外网络，
 * 节点数/延迟跨网络汇总（任一运行配置摘要未就绪时整体显示占位符），多个运行配置时停止按钮
 * 变为「停止全部」。
 */
import { useEasyTierStore } from '@/shared/store/easytier'
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import CreamDialog from '@/shared/ui/CreamDialog.vue'
import LoadingOverlay from '@/shared/ui/LoadingOverlay.vue'
import { LtButton, LtEmptyState } from '@/shared/ui'
import { usePageConfirm } from '@/shared/ui/usePageConfirm'
import { useCreamToast } from '@/shared/ui/useCreamToast'
import { useI18n } from 'vue-i18n'
import { useStartQueue } from '@/features/instances/composables/useStartQueue'
import { isAndroid } from '@/shared/platform/platformUtil'
import { isTauri } from '@tauri-apps/api/core'
import { applyExitRouteFromFile } from '@/shared/platform/routeUtil'
import { useInstanceActions } from '@/shared/composables/useInstanceActions'
import { useRunningListSync } from '@/shared/composables/useRunningListSync'
import { useTrendBuffer } from '@/shared/composables/useTrendBuffer'
import { pickAutoRunTargets } from '@/features/instances/lib/autoRunTarget'
import { sleep } from '@/shared/platform/sysUtil'
import { aggregateRunningStats } from '@/features/instances/lib/runningAggregate'
import { stopMobileVpn, vpnMemberState } from '@/shared/platform/mobileVpn'
import OverviewHeader from './OverviewHeader.vue'
import OverviewHero from './OverviewHero.vue'
import ConfigCard from './ConfigCard.vue'
import ConfigRow from './ConfigRow.vue'

defineOptions({ name: 'NewOverview' })

const easyTierStore = useEasyTierStore()
const router = useRouter()
// 启动队列：避免并发启动导致端口抢占与状态错乱
const { runningFileName, queueLength, isQueued, enqueue } = useStartQueue()

const { show: toast } = useCreamToast()
const { t } = useI18n()
const isDesktopRuntime = isTauri() && !isAndroid()
const isAndroidPlatform = isAndroid()
// 出口路由结果提示：仅主动启动/停止时提示，自动运行保持安静
const notifyExitRouteResult = (
  result: { ok: boolean; reason?: string; message?: string },
  auto: boolean
) => {
  if (result.ok) {
    if (!auto) toast(t('newConfig.exitRouteAutoApplied'), 'success')
    return
  }
  if (result.reason === 'precondition') {
    toast(t('newConfig.exitRoutePrecondition'), 'warning', 4000)
  } else if (result.reason === 'no-exit') {
    toast(t('newConfig.exitRouteNoExit'), 'warning')
  } else if (result.reason === 'command') {
    const message = result.message
      ? t('newCommon.errorWithDetail', {
          message: t('newConfig.exitRouteFail'),
          detail: result.message
        })
      : t('newConfig.exitRouteFail')
    toast(message, 'error', 5000)
  }
}

// 自定义确认弹窗（替代原生 confirm，支持主题与键盘）
const {
  visible: cfmVisible,
  title: cfmTitle,
  message: cfmMessage,
  show: showConfirm,
  resolve: resolveConfirm
} = usePageConfirm()

// 顶部统计：运行中 / 已停止 / 配置总数
const runningCount = computed(() => easyTierStore.runningList.length)
const stoppedCount = computed(
  () => easyTierStore.configList.length - easyTierStore.runningList.length
)
const totalCount = computed(() => easyTierStore.configList.length)

// 5.2：监控摘要快照（monitor 轮询成功后写入，无缓存显示兜底）
const summaryMap = computed(() => easyTierStore.monitorSummaryMap)

// 配置卡片数据：合并运行状态（pid / 虚拟 IP）与端口冲突标记
const displayList = computed(() => {
  const runningSet = new Set(easyTierStore.runningList.map((r) => r.configFileName))
  const runMap = new Map(easyTierStore.runningList.map((r) => [r.configFileName, r]))
  const rejectedMap = new Map(vpnMemberState.rejected.map((item) => [item.instanceId, item]))
  return easyTierStore.configList.map((c) => {
    const run = runMap.get(c.configFileName)
    const rejected = run?.instanceId ? rejectedMap.get(run.instanceId) : undefined
    return {
      ...c,
      running: runningSet.has(c.configFileName),
      pid: run?.pid,
      instanceId: run?.instanceId,
      // Android：实例虚拟 IP（桌面恒为 undefined）
      virtualIp: run?.virtualIp,
      serviceName: run?.serviceName,
      // 运行但被内核拒绝接入共享 TUN（如网段重叠）
      vpnRejected: !!rejected,
      vpnRejectedReason: rejected?.message,
      vpnRejectedDetail: rejected?.detail,
      // 端口冲突定位：非空时卡片描红闪烁（conflictMap 由启动预检写入）
      conflictPorts: conflictMap.value[c.configFileName] || []
    }
  })
})

// Android 多网络：多个配置可同时运行（共享同一 VPN），hero 以首个运行配置为主对象并聚合其余配置
const runningConfigs = computed(() => displayList.value.filter((c) => c.running))
// hero 主对象优先取已接入 VPN 的实例：被网段冲突拒绝的成员不应代表"已连接"状态
const primaryRunning = computed(() => {
  const attached = new Set(vpnMemberState.attachedIds)
  return (
    runningConfigs.value.find((c) => c.instanceId && attached.has(c.instanceId)) ||
    runningConfigs.value[0] ||
    null
  )
})
const rejectedCount = computed(() => vpnMemberState.rejected.length)
const runningNames = computed(() => runningConfigs.value.map((c) => c.configFileName))
const aggregate = computed(() => aggregateRunningStats(runningNames.value, summaryMap.value))
// 摘要完整性：任一运行配置还没有摘要时聚合值全为 null，hero 显示占位符并提示待获取
const aggregatePending = computed(
  () => runningNames.value.length > 0 && !runningNames.value.every((name) => summaryMap.value[name])
)
const lastUsedName = computed(() => easyTierStore.lastRunConfig?.configFileName || '')
// 未连接时的推荐配置：优先上次使用，其次列表首项
const quickConnectConfig = computed(() => {
  if (primaryRunning.value) return primaryRunning.value
  return (
    displayList.value.find((c) => c.configFileName === lastUsedName.value) ||
    displayList.value[0] ||
    null
  )
})
const heroConfig = computed(() => primaryRunning.value || quickConnectConfig.value)
const quickConnectCaption = computed(() =>
  quickConnectConfig.value?.configFileName === lastUsedName.value
    ? t('newOverview.lastUsed')
    : t('newOverview.recommended')
)
// hero 主对象（首个运行配置）的单独摘要：仅用于判断「已连接但摘要未就绪」
const activeSummary = computed(() =>
  primaryRunning.value ? summaryMap.value[primaryRunning.value.configFileName] : undefined
)
// 多网络时虚拟 IP 只展示主网络并标注额外网络数（各网络地址不同，无法合并成单个地址）
const heroVirtualIp = computed(() => {
  if (!primaryRunning.value?.virtualIp) return undefined
  const extra = runningConfigs.value.length - 1
  return extra > 0 ? `${primaryRunning.value.virtualIp} +${extra}` : primaryRunning.value.virtualIp
})
const heroDescription = computed(() => {
  if (!primaryRunning.value) return t('newOverview.connectHint')
  const rejectedHint =
    rejectedCount.value > 0
      ? ` · ${t('newOverview.vpnRejectedHint', { n: rejectedCount.value })}`
      : ''
  if (runningConfigs.value.length > 1) {
    const hint = t('newOverview.multiRunningHint', { n: runningConfigs.value.length })
    // 摘要未齐（Android 只轮询首个实例）：附带待获取提示，避免把占位符当成真实数据
    const text = aggregatePending.value ? `${hint} · ${t('newOverview.summaryPending')}` : hint
    return `${text}${rejectedHint}`
  }
  return (
    (activeSummary.value ? t('newOverview.connectedHint') : t('newOverview.summaryPending')) +
    rejectedHint
  )
})

// 队列提示：正在启动的配置名与剩余排队数
const queueRunningName = computed(() => runningFileName.value.replace('.toml', ''))
const queueLeftCount = computed(() => Math.max(0, queueLength.value - 1))

// 端口冲突定位：configFileName → 冲突端口列表，驱动卡片描红闪烁（toast 生命周期内自动恢复）
const conflictMap = ref<Record<string, number[]>>({})
let conflictTimer: TimeoutHandle | null = null
// 清理冲突高亮定时器（重复冲突或页面卸载时调用，避免残留计时）
const clearConflictTimer = () => {
  if (conflictTimer) {
    clearTimeout(conflictTimer)
    conflictTimer = null
  }
}

const { updateRunningList } = useRunningListSync()

// 启动/停止链路（预检、失败回滚与清理由 useInstanceActions 统一实现）
const { startInstance, stopInstance } = useInstanceActions({
  confirm: showConfirm,
  compatMessageKey: 'newOverview.compatBlockConfirm',
  // Android 上 checkPortConflicts 恒返回空（进程内内核无进程表，见 coreApi），此项为空操作；
  // 手工写入 listeners 造成的冲突由内核启动报错兜底（已接受限制）。
  portConflictCheck: true,
  onPortConflict: (occupied) => {
    conflictMap.value = { ...conflictMap.value, ...occupied }
    clearConflictTimer()
    conflictTimer = setTimeout(() => {
      conflictMap.value = {}
    }, 4000)
  },
  onAutoCompatSkip: (configFileName, issues) => {
    toast(t('newOverview.compatAutoRunSkipped', { name: configFileName, issues }), 'warning', 7000)
  },
  exitRouteGuard: () => isDesktopRuntime,
  afterStart: async (item, auto) => {
    // 概览页 / 冷启动自动运行：与其他入口一致地应用出口节点路由
    if (!isDesktopRuntime) return
    const routeResult = await applyExitRouteFromFile(item.configFileName, item.fileName)
    notifyExitRouteResult(routeResult, auto)
  }
})

// 运行时状态刷新（FAB 已负责文件加载）
const refreshRuntimeState = async () => {
  await updateRunningList()
}

// 启动配置：入队串行执行，冲突/失败项跳过，不阻塞剩余队列
// auto=true 时用于冷启动自动运行：兼容错误只提示并跳过，不弹确认框
const startAction = async (item: RunningItem, opts: { auto?: boolean } = {}) => {
  if (!item.fileName) return
  await enqueue(item.fileName, (fileName) =>
    startInstance({ ...item, fileName }, { auto: opts.auto })
  )
}

const stopAction = (item: RunningItem) => stopInstance(item)

const goConfigDetail = (item: RunningItem) => {
  // 桌面配置页是列表+详情同页，带入 ?name= 由配置页选中目标；
  // Android 列表/详情为独立路由，走详情路由
  router.push({
    name: isAndroidPlatform ? 'NewConfigDetailView' : 'NewConfigView',
    query: { name: item.configFileName }
  })
}
const goMonitorDetail = (item: RunningItem) => {
  // 桌面监控页可切换实例，带入 ?name= 定位点击的运行实例；
  // Android 监控页无 ?name=，按运行态自动对齐选中实例（多网络时在页内切换）
  router.push(
    isAndroidPlatform
      ? { name: 'NewMonitor' }
      : { name: 'NewMonitor', query: { name: item.configFileName } }
  )
}
const toggleConfig = (item: RunningItem & { running: boolean }) => {
  if (item.running) void stopAction(item)
  else void startAction(item)
}
const connectHero = () => {
  if (quickConnectConfig.value) void startAction(quickConnectConfig.value)
}
// 断开：仅一个运行配置时停该配置；多网络时确认后一次停止全部实例并拆除共享 VPN
const stopHero = async () => {
  if (!runningConfigs.value.length) return
  if (runningConfigs.value.length === 1) {
    await stopAction(runningConfigs.value[0])
    return
  }
  const confirmed = await showConfirm(
    t('newOverview.stopAllTitle'),
    t('newOverview.stopAllConfirm', { n: runningConfigs.value.length })
  )
  if (!confirmed) return
  // 先取快照：随后 runningList 会被清空，逐个配置名是清理趋势缓冲的唯一依据
  const stoppedNames = runningNames.value
  const nativeRuntime = isTauri()
  let ok: boolean
  if (nativeRuntime) {
    ok = await stopMobileVpn()
  } else {
    // 浏览器 Mock（?platform=android 布局验收）没有 Tauri 运行时，
    // stopMobileVpn 内的 invoke 会抛错：退回逐个走 stopInstance 的降级实现。
    // stopInstance 已逐项提示成功/失败，这里不再补一次汇总 toast，避免重复弹窗。
    try {
      const targets = [...runningConfigs.value]
      const results = await Promise.all(targets.map((item) => stopAction(item)))
      ok = results.every(Boolean)
    } catch {
      ok = false
    }
  }
  if (ok) {
    stoppedNames.forEach((name) => easyTierStore.removeRunningList(name))
    await updateRunningList({ force: true })
    // 趋势缓冲是模块级 Map 且无 TTL，不清理会让下次打开监控时拼入上一轮采样点
    const { clearTrend } = useTrendBuffer()
    stoppedNames.forEach((name) => clearTrend(name))
    if (nativeRuntime) toast(t('newCommon.stoppedSuccess'), 'success')
  } else {
    // 可能只停了一部分：先按后端真实运行态重同步，再提示失败
    await updateRunningList({ force: true })
    toast(t('newCommon.stoppedFail'), 'error')
  }
}
const openHeroMonitor = () => {
  if (primaryRunning.value) goMonitorDetail(primaryRunning.value)
}
const openHeroConfig = () => {
  if (quickConnectConfig.value) goConfigDetail(quickConnectConfig.value)
}

// 空态 CTA：Android 直接进入新增页，桌面打开配置页并自动弹出新增弹窗
const goCreateConfig = () => {
  router.push(isAndroidPlatform ? '/new/config-add' : '/new/config?create=1')
}

// ===== 生命周期 =====
onMounted(async () => {
  // 注册当前页刷新回调（悬浮快捷菜单调用）
  easyTierStore.registerPageRefresh(refreshRuntimeState)
  // 会话结束时仍在运行的配置：updateRunningList 会用实际扫描结果覆盖持久化列表，
  // 重启后扫描为空，需在覆盖前取快照作为「上次运行的配置」
  const lastSessionRunning = easyTierStore.runningList.map((i) => i.configFileName)
  // 如果 store 尚未加载，先加载
  if (!easyTierStore.configListLoaded) {
    await easyTierStore.loadConfigFiles()
  }
  await updateRunningList()
  // 冷启动自动运行
  if (easyTierStore.isFirstLoad) {
    easyTierStore.isFirstLoad = false
    try {
      if (!easyTierStore.autoRunNetworkSetting) return
      // 如果已有运行中的配置，不自动运行
      if (easyTierStore.runningList.length > 0) return

      // 确定要自动运行的配置：显式指定 > 会话结束时仍在运行者 > 上次运行/选择/首项
      // Android 多网络：恢复会话结束时仍在运行的全部配置（按钮/设备只共用一个 VPN）
      const targets = pickAutoRunTargets(
        {
          configured: easyTierStore.autoRunConfigName,
          lastSessionRunning,
          available: easyTierStore.configList.map((c) => c.configFileName)
        },
        isAndroidPlatform
      )
      const fallback = easyTierStore.getLastRunConfigName()
      const names = targets.length ? targets : fallback ? [fallback] : []
      const items = names
        .map((name) => easyTierStore.configList.find((c) => c.configFileName === name))
        .filter((item): item is NonNullable<typeof item> => !!item)
      if (!items.length) return

      toast(
        items.length > 1
          ? t('newOverview.autoRunningMulti', { n: items.length })
          : t('newOverview.autoRunning'),
        'success',
        3000
      )
      for (let i = 0; i < items.length; i++) {
        await startAction(items[i], { auto: true })
        // 逐个启动，给内核/VPN 归一留出间隔（与 agent 恢复多实例一致）
        if (i < items.length - 1) await sleep(1500)
      }
    } catch (e) {
      console.warn('[AutoRun] 自动运行失败:', e)
    }
  }
})

onUnmounted(() => {
  easyTierStore.clearPageRefresh()
  clearConflictTimer()
})
</script>

<style scoped lang="less">
@import url('./styles/page.less');
</style>
