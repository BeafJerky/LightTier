import { describe, expect, it, vi } from 'vitest'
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

  it('等待原生信号超时后失败，避免启动流程永久挂起', async () => {
    vi.useFakeTimers()
    try {
      const page = makePage()
      const startup = waitForAndroidPageLoad(page, 50)
      const assertion = expect(startup).rejects.toThrow('超时')
      await vi.advanceTimersByTimeAsync(60)
      await assertion
    } finally {
      vi.useRealTimers()
    }
  })
})
