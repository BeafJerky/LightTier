import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true }))
vi.mock('@tauri-apps/plugin-http', () => ({ fetch: vi.fn() }))

import { fetch } from '@tauri-apps/plugin-http'
import { createRemoteDomain } from '@/shared/store/easytier/remote'
import {
  MANAGER_INFO_API,
  MANAGER_INFO_MIRROR_URL,
  getMirrorUrl
} from '@/shared/constants/easytier'

const RELEASES = [{ tag_name: 'v2.10.5', assets: [] }]

const okResponse = (data: unknown) =>
  ({
    ok: true,
    status: 200,
    headers: new Headers(),
    json: async () => data
  }) as unknown as Response

const httpResponse = (status: number, headers: Record<string, string> = {}) =>
  ({
    ok: false,
    status,
    headers: new Headers(headers),
    json: async () => ({})
  }) as unknown as Response

const abortError = () => Object.assign(new Error('aborted'), { name: 'AbortError' })

const mirrorUrl = (index: number) => getMirrorUrl(MANAGER_INFO_MIRROR_URL[index], MANAGER_INFO_API)

afterEach(() => {
  vi.unstubAllGlobals()
  vi.mocked(fetch).mockReset()
})

describe('refreshManagerReleaseInfo', () => {
  it('优先走系统网络（跟随系统代理），成功时不触发直连', async () => {
    const systemFetch = vi.fn().mockResolvedValue(okResponse(RELEASES))
    vi.stubGlobal('window', { fetch: systemFetch })

    const releases = await createRemoteDomain().refreshManagerReleaseInfo()

    expect(releases).toEqual(RELEASES)
    expect(systemFetch).toHaveBeenCalledWith(MANAGER_INFO_API, expect.any(Object))
    expect(fetch).not.toHaveBeenCalled()
  })

  it('系统代理路径失败时回退 Rust 直连', async () => {
    const systemFetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'))
    vi.stubGlobal('window', { fetch: systemFetch })
    vi.mocked(fetch).mockResolvedValue(okResponse(RELEASES))

    const releases = await createRemoteDomain().refreshManagerReleaseInfo()

    expect(releases).toEqual(RELEASES)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenCalledWith(MANAGER_INFO_API, expect.any(Object))
  })

  it('官方接口直连重试仍失败时使用镜像兜底', async () => {
    vi.stubGlobal('window', { fetch: vi.fn().mockRejectedValue(new TypeError('offline')) })
    vi.mocked(fetch).mockImplementation(async (input) => {
      if (String(input) === MANAGER_INFO_API) throw new Error('blocked')
      return okResponse(RELEASES)
    })

    const releases = await createRemoteDomain().refreshManagerReleaseInfo()

    expect(releases).toEqual(RELEASES)
    // 官方直连重试两次后才轮到镜像
    expect(fetch).toHaveBeenCalledTimes(2 + MANAGER_INFO_MIRROR_URL.length)
    expect(fetch).toHaveBeenCalledWith(mirrorUrl(0), expect.any(Object))
  })

  it('全部超时抛出 timeout，供设置页提示网络/代理', async () => {
    vi.stubGlobal('window', { fetch: vi.fn().mockRejectedValue(abortError()) })
    vi.mocked(fetch).mockRejectedValue(abortError())

    await expect(createRemoteDomain().refreshManagerReleaseInfo()).rejects.toMatchObject({
      name: 'ManagerReleaseFetchError',
      kind: 'timeout'
    })
  })

  it('GitHub 限流（403 且配额为 0）单独归类', async () => {
    const limited = httpResponse(403, { 'x-ratelimit-remaining': '0' })
    vi.stubGlobal('window', { fetch: vi.fn().mockResolvedValue(limited) })
    vi.mocked(fetch).mockResolvedValue(limited)

    await expect(createRemoteDomain().refreshManagerReleaseInfo()).rejects.toMatchObject({
      kind: 'rateLimit',
      status: 403
    })
  })

  it('普通 HTTP 错误带出状态码', async () => {
    const notFound = httpResponse(404)
    vi.stubGlobal('window', { fetch: vi.fn().mockResolvedValue(notFound) })
    vi.mocked(fetch).mockResolvedValue(notFound)

    await expect(createRemoteDomain().refreshManagerReleaseInfo()).rejects.toMatchObject({
      kind: 'http',
      status: 404
    })
  })
})
