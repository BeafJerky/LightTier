export const ANDROID_PAGE_LOAD_TIMEOUT_MS = 8000

export const waitForAndroidPageLoad = (
  page: {
    document: { documentElement: { dataset: DOMStringMap } }
    addEventListener: EventTarget['addEventListener']
    removeEventListener: EventTarget['removeEventListener']
  } = window,
  timeoutMs: number = ANDROID_PAGE_LOAD_TIMEOUT_MS
): Promise<void> => {
  if (page.document.documentElement.dataset.lighttierAndroidPageLoaded === 'true') {
    return Promise.resolve()
  }

  return new Promise((resolve, reject) => {
    const onLoaded = () => {
      clearTimeout(timer)
      resolve()
    }
    const timer = setTimeout(() => {
      page.removeEventListener('lighttier:android-page-loaded', onLoaded)
      reject(new Error('等待 Android 页面加载事件超时'))
    }, timeoutMs)
    page.addEventListener('lighttier:android-page-loaded', onLoaded, { once: true })
  })
}
