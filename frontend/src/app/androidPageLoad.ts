export const waitForAndroidPageLoad = (
  page: {
    document: { documentElement: { dataset: DOMStringMap } }
    addEventListener: EventTarget['addEventListener']
  } = window
): Promise<void> => {
  if (page.document.documentElement.dataset.lighttierAndroidPageLoaded === 'true') {
    return Promise.resolve()
  }

  return new Promise((resolve) => {
    page.addEventListener('lighttier:android-page-loaded', () => resolve(), { once: true })
  })
}
