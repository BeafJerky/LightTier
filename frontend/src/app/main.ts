import { isTauri } from '@tauri-apps/api/core'
import { isAndroid } from '@/shared/platform/platformUtil'
import { waitForAndroidPageLoad } from './androidPageLoad'

const start = async () => {
  if (isTauri() && isAndroid()) await waitForAndroidPageLoad()
  await import('./bootstrap')
}

start().catch(async (error) => {
  console.error('应用启动失败:', error)
  try {
    const { dismissLoadingScreen } = await import('./loadingScreen')
    await dismissLoadingScreen({ immediate: true })
  } catch {
    /* 加载层模块不可用时忽略，避免遮蔽启动错误 */
  }
})
