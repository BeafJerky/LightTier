import { describe, expect, it } from 'vitest'
import { waitForAndroidPageLoad } from '../androidPageLoad'

const makePage = (loaded = false) =>
  Object.assign(new EventTarget(), {
    document: {
      documentElement: { dataset: { lighttierAndroidPageLoaded: loaded ? 'true' : undefined } }
    }
  })

describe('Android WebView 启动', () => {
  it('浏览器 load 事件触发后仍等待原生页面加载信号', async () => {
    const page = makePage()
    let started = false
    const startup = waitForAndroidPageLoad(page).then(() => {
      started = true
    })

    page.dispatchEvent(new Event('load'))
    await Promise.resolve()
    expect(started).toBe(false)

    page.dispatchEvent(new Event('lighttier:android-page-loaded'))
    await startup
    expect(started).toBe(true)
  })

  it('原生信号先到达时立即继续启动', async () => {
    await expect(waitForAndroidPageLoad(makePage(true))).resolves.toBeUndefined()
  })
})
