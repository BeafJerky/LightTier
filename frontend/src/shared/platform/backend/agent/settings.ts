/**
 * agent 设置（Task 10 实现）。
 *
 * 端点：`GET|PUT /api/v1/settings`，字段 `autoStartLastRunning` / `noTun` / `logLevel` /
 * `coreMirror` / `onboardingDone`。
 * `PUT` 为部分更新：只发送调用方改动的字段，服务端返回完整设置；这里丢弃响应体，
 * 调用方按需重新 `get()`（对应原生路径“写本地后立即生效”的语义）。
 */
import { request } from '../http'
import type { Backend } from '../types'

type SettingsWire = {
  autoStartLastRunning?: unknown
  noTun?: unknown
  logLevel?: unknown
  coreMirror?: unknown
  onboardingDone?: unknown
  localHostname?: unknown
  hostnamePromptDismissed?: unknown
}

export type AgentSettings = Awaited<ReturnType<Backend['settings']['get']>>

const normalize = (payload: SettingsWire | undefined): AgentSettings => ({
  autoStartLastRunning: payload?.autoStartLastRunning === true,
  noTun: payload?.noTun === true,
  logLevel: typeof payload?.logLevel === 'string' && payload.logLevel ? payload.logLevel : 'info',
  // 空串 = 官方直连；老 agent 未返回该字段时同样按直连处理
  coreMirror: typeof payload?.coreMirror === 'string' ? payload.coreMirror : '',
  // 老 agent 未返回该字段时按“未完成”处理，与旧版每次打开都提示的行为一致
  onboardingDone: payload?.onboardingDone === true,
  // 老 agent 未返回时按未设置处理：不干预新建/导入，也不弹引导提示
  localHostname: typeof payload?.localHostname === 'string' ? payload.localHostname : '',
  hostnamePromptDismissed: payload?.hostnamePromptDismissed === true
})

export const agentSettings: Backend['settings'] = {
  get: async () => normalize(await request<SettingsWire>('/api/v1/settings')),

  put: async (patch) => {
    const body: SettingsWire = {}
    if (patch.autoStartLastRunning !== undefined) {
      body.autoStartLastRunning = patch.autoStartLastRunning
    }
    if (patch.noTun !== undefined) body.noTun = patch.noTun
    if (patch.logLevel !== undefined) body.logLevel = patch.logLevel
    if (patch.coreMirror !== undefined) body.coreMirror = patch.coreMirror
    if (patch.onboardingDone !== undefined) body.onboardingDone = patch.onboardingDone
    if (patch.localHostname !== undefined) body.localHostname = patch.localHostname
    if (patch.hostnamePromptDismissed !== undefined) {
      body.hostnamePromptDismissed = patch.hostnamePromptDismissed
    }
    await request('/api/v1/settings', { method: 'PUT', body })
  }
}
