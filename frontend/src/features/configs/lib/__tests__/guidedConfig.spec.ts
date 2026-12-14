import { describe, expect, it } from 'vitest'
import * as toml from 'smol-toml'
import { parseConfigFormModel } from '@/features/configs/lib/configFormUtil'
import { isTomlSemanticEqual, normalizeToml } from '@/features/configs/lib/tomlNormalize'
import {
  applyGuidedRoleDefaults,
  buildGuidedToml,
  collectListenerPorts,
  createGuidedModel,
  findAvailableListenPort,
  isValidIpv4,
  isValidListenPort,
  isValidPeerUri,
  GUIDED_DEFAULT_SERVER_IPV4,
  type GuidedModel
} from '@/features/configs/lib/guidedConfig'

const serverModel = (): GuidedModel => ({
  ...createGuidedModel(false),
  role: 'server',
  configName: 'home-net',
  networkName: 'HomeNet',
  networkSecret: 'secret-123',
  listenPort: '11011',
  addressMode: 'static',
  ipv4: GUIDED_DEFAULT_SERVER_IPV4,
  privateMode: true
})

const clientModel = (): GuidedModel => ({
  ...createGuidedModel(false),
  role: 'client',
  configName: 'phone',
  networkName: 'HomeNet',
  networkSecret: 'secret-123',
  peers: ['tcp://1.2.3.4:11010', 'udp://example.com:11010'],
  addressMode: 'dhcp',
  ipv4: ''
})

describe('guidedConfig / 默认值', () => {
  it('桌面以未选角色进入，Android 本地内核固定客户端', () => {
    expect(createGuidedModel(false).role).toBeNull()
    expect(createGuidedModel(true).role).toBe('client')
  })

  it('服务器角色：静态地址 + 私有模式；客户端角色：DHCP', () => {
    const model = createGuidedModel(false)
    applyGuidedRoleDefaults(model, 'server')
    expect(model.addressMode).toBe('static')
    expect(model.ipv4).toBe(GUIDED_DEFAULT_SERVER_IPV4)
    expect(model.privateMode).toBe(true)

    applyGuidedRoleDefaults(model, 'client')
    expect(model.addressMode).toBe('dhcp')
    expect(model.ipv4).toBe('')
    expect(model.privateMode).toBe(false)
  })
})

describe('guidedConfig / 校验', () => {
  it('端口、IPv4、对端地址', () => {
    expect(isValidListenPort('11010')).toBe(true)
    expect(isValidListenPort('0')).toBe(false)
    expect(isValidListenPort('65536')).toBe(false)

    expect(isValidIpv4('10.126.126.1/24')).toBe(true)
    expect(isValidIpv4('10.126.126.1')).toBe(true)
    expect(isValidIpv4('10.126.126.1/33')).toBe(false)
    expect(isValidIpv4('10.126.126')).toBe(false)

    expect(isValidPeerUri('tcp://1.2.3.4:11010')).toBe(true)
    expect(isValidPeerUri('example.com:11010')).toBe(true)
    expect(isValidPeerUri('[fd00::1]:11010')).toBe(true)
    // 端口可省略：内核按协议默认端口连接
    expect(isValidPeerUri('tcp://example.com')).toBe(true)
    expect(isValidPeerUri('example.com')).toBe(true)
    expect(isValidPeerUri('wss://example.com')).toBe(true)
    expect(isValidPeerUri('[fd00::1]')).toBe(true)
    // 未加方括号的 IPv6 无法区分主机与端口
    expect(isValidPeerUri('fd00::1')).toBe(false)
    expect(isValidPeerUri('tcp://example.com:')).toBe(false)
    expect(isValidPeerUri('tcp://example.com:0')).toBe(false)
  })
})

describe('guidedConfig / 端口避让', () => {
  it('从现有配置收集监听端口', () => {
    const texts = [
      '[listeners]\n',
      'listeners = ["tcp://0.0.0.0:11010", "udp://0.0.0.0:11010"]\n',
      'listeners = ["11012", "wg://0.0.0.0:11013"]\n',
      'not toml'
    ]
    expect(collectListenerPorts(texts)).toEqual([11010, 11012, 11013])
  })

  it('默认端口被占用时顺延', () => {
    expect(findAvailableListenPort([])).toBe(11010)
    expect(findAvailableListenPort([11010])).toBe(11011)
    expect(findAvailableListenPort([11010, 11011, 11012])).toBe(11013)
  })
})

describe('guidedConfig / TOML 生成', () => {
  it('服务器角色输出静态地址、监听与私有模式', () => {
    const text = buildGuidedToml(serverModel(), { instanceId: 'uuid-1' })
    const parsed = toml.parse(text) as Record<string, any>

    expect(parsed.instance_id).toBe('uuid-1')
    expect(parsed.instance_name).toBe('home-net')
    expect(parsed.dhcp).toBe(false)
    expect(parsed.ipv4).toBe(GUIDED_DEFAULT_SERVER_IPV4)
    expect(parsed.listeners).toEqual(['tcp://0.0.0.0:11011', 'udp://0.0.0.0:11011'])
    expect(parsed.peer).toBeUndefined()
    expect(parsed.network_identity).toEqual({
      network_name: 'HomeNet',
      network_secret: 'secret-123'
    })
    expect(parsed.flags.private_mode).toBe(true)
    expect(parsed.flags.enable_exit_node).toBeUndefined()
    expect(parsed.flags.latency_first).toBe(true)
  })

  it('关闭私有模式时不写 private_mode', () => {
    const model = { ...serverModel(), privateMode: false }
    const parsed = toml.parse(buildGuidedToml(model, { instanceId: 'uuid-2' })) as Record<
      string,
      any
    >
    expect(parsed.flags.private_mode).toBeUndefined()
  })

  it('客户端角色输出对端数组、不写监听', () => {
    const parsed = toml.parse(buildGuidedToml(clientModel(), { instanceId: 'uuid-3' })) as Record<
      string,
      any
    >
    expect(parsed.dhcp).toBe(true)
    expect(parsed.ipv4).toBeUndefined()
    expect(parsed.listeners).toBeUndefined()
    expect(parsed.peer).toEqual([
      { uri: 'tcp://1.2.3.4:11010' },
      { uri: 'udp://example.com:11010' }
    ])
    expect(parsed.flags.private_mode).toBeUndefined()
  })

  it('Android 本地内核固定 bind_device=false', () => {
    const parsed = toml.parse(
      buildGuidedToml(clientModel(), { instanceId: 'uuid-4', androidLocalKernel: true })
    ) as Record<string, any>
    expect(parsed.flags.bind_device).toBe(false)
  })

  it('生成结果可被现有表单解析，且归一化前后语义一致', () => {
    for (const model of [serverModel(), clientModel()]) {
      const text = buildGuidedToml(model, { instanceId: 'uuid-5' })
      const form = parseConfigFormModel(text)
      expect(form).not.toBeNull()
      expect(form!.formData.instance_name).toBe(model.configName)
      expect(form!.networkName).toBe(model.networkName)

      const parsed = toml.parse(text) as Record<string, any>
      const normalized = normalizeToml(parsed, { mergeDefaults: false })
      expect(isTomlSemanticEqual(parsed, normalized)).toBe(true)
    }
  })
})
