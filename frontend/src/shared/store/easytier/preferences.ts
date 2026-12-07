/**
 * 页面偏好域：P2P 通知、自动运行、刷新频率、锁屏密码校验串、更新策略等。
 * 整体随 pinia 持久化；isFirstLoad 与 startQueue 由持久化配置排除。
 */
import { ref } from 'vue'

export function createPreferencesDomain() {
  // 是否 通知 全部节点建立 P2P 连接  true:通知  false:不同值
  const p2pNotify = ref(true)
  // P2P 通知设置 true:开启  false:关闭
  const p2pNotifySetting = ref(true)
  // 启动后自动运行网络 true:开启  false:关闭
  const autoRunNetworkSetting = ref(false)
  // 启动后自动运行的网络配置名称
  const autoRunConfigName = ref('')
  // 刷新频率（秒）
  const refreshInterval = ref(3)
  // 是否是首次加载（用于自动运行逻辑）
  const isFirstLoad = ref(true)
  // 锁定密码：加盐 SHA-256 校验串（sha256$salt$hash），旧版明文由启动迁移升级
  const lockPassword = ref('')
  // 检查更新只认正式版（忽略 nightly 等预发布），默认开启
  const updateStableOnly = ref(true)
  // 默认服务安装方式：官方 CLI 原生 SCM（避免 NSSM 宿主停止卡死）；已有用户设置保持不回写
  const defaultServiceInstallMethod = ref<'nssm' | 'official'>('official')
  // 默认开机自启动
  const defaultEnableAutostart = ref(true)
  // 服务卡在停止中时自动结束无响应的 NSSM 宿主（不删除服务）
  const autoForceCleanupStuckService = ref(false)
  // 本机名：新建/导入配置时自动写入 hostname；空串表示未设置（agent 由服务端设置覆盖）
  const localHostname = ref('')
  // 引导屏「设置本机名」提示已被勾选不再提示
  const hostnamePromptDismissed = ref(false)

  const setRefreshInterval = (val: number) => {
    refreshInterval.value = val
  }

  return {
    p2pNotify,
    p2pNotifySetting,
    autoRunNetworkSetting,
    autoRunConfigName,
    refreshInterval,
    isFirstLoad,
    lockPassword,
    updateStableOnly,
    defaultServiceInstallMethod,
    defaultEnableAutostart,
    autoForceCleanupStuckService,
    localHostname,
    hostnamePromptDismissed,
    setRefreshInterval
  }
}
