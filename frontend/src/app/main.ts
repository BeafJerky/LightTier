import { isTauri } from '@tauri-apps/api/core'
import { isAndroid } from '@/shared/platform/platformUtil'
import { waitForAndroidPageLoad } from './androidPageLoad'

const start = async () => {
  if (isTauri() && isAndroid()) await waitForAndroidPageLoad()
  await import('./bootstrap')
}

start().catch((error) => console.error('应用启动失败:', error))
