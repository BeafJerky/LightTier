/**
 * configFormUtil 单测：TOML ⇄ 表单模型互转
 * 覆盖 5.6 敏感字段掩码回显，以及 v2.6.4 [secure_mode] 表映射与旧版平铺字段迁移
 */
import { describe, it, expect } from 'vitest'
import * as toml from 'smol-toml'
import { SECRET_MASK } from '@/entities/config/defaultData'
import {
  buildConfigFormModel,
  emptyFormModel,
  parseConfigFormModel,
  type ConfigFormModel
} from '@/features/configs/lib/configFormUtil'

// 解析 → 构建 → 再解析（模拟“表单改完切代码再保存”路径）
const roundTrip = (content: string, mutate?: (m: ConfigFormModel) => void): Record<string, any> => {
  const model = parseConfigFormModel(content)
  expect(model).not.toBeNull()
  if (mutate) mutate(model!)
  const { toml: built } = buildConfigFormModel(model!)
  return toml.parse(built) as Record<string, any>
}

describe('configFormUtil', () => {
  it('emptyFormModel 返回默认值（dhcp 开、安全模式关、flags 空对象）', () => {
    const m = emptyFormModel()
    expect(m.formData.dhcp).toBe(true)
    expect(m.formData.flags).toEqual({})
    expect(m.secureModeEnabled).toBe(false)
    expect(m.listeners).toEqual([])
    expect(m.secretDisplays).toEqual({})
  })

  it('非法 TOML 返回 null（调用方保留代码区原样）', () => {
    expect(parseConfigFormModel('hostname = [unclosed')).toBeNull()
  })

  it('解析基本字段：hostname/instance_name/dhcp/rpc_portal/network_identity', () => {
    const content = [
      'hostname = "node-a"',
      'instance_name = "inst"',
      'dhcp = false',
      'rpc_portal = "0.0.0.0:15888"',
      '[network_identity]',
      'network_name = "net1"',
      'network_secret = "sec1"'
    ].join('\n')
    const m = parseConfigFormModel(content)!
    expect(m.formData.hostname).toBe('node-a')
    expect(m.formData.instance_name).toBe('inst')
    expect(m.formData.dhcp).toBe(false)
    expect(m.formData.rpc_portal).toBe('0.0.0.0:15888')
    expect(m.networkName).toBe('net1')
    expect(m.networkSecret).toBe('sec1')
  })

  it('解析列表字段：listeners / peer / routes / exit_nodes / stun_servers', () => {
    const content = [
      'listeners = ["tcp://0.0.0.0:11000"]',
      'routes = ["10.0.0.0/8"]',
      'exit_nodes = ["10.0.0.1/24"]',
      'stun_servers = ["stun1.example.com", "stun2.example.com"]',
      '[[peer]]',
      'uri = "tcp://host:11010"'
    ].join('\n')
    const m = parseConfigFormModel(content)!
    expect(m.listeners).toEqual(['tcp://0.0.0.0:11000'])
    expect(m.peers).toEqual(['tcp://host:11010'])
    expect(m.routes).toEqual(['10.0.0.0/8'])
    expect(m.exitNodes).toEqual(['10.0.0.1/24'])
    expect(m.stunServers).toBe('stun1.example.com, stun2.example.com')
  })

  it('peer 额外字段（peer_public_key，v2.6.0+）表单往返不丢失', () => {
    const content = [
      '[[peer]]',
      'uri = "tcp://a:11010"',
      'peer_public_key = "PK"',
      '[[peer]]',
      'uri = "tcp://b:11010"'
    ].join('\n')
    const m = parseConfigFormModel(content)!
    expect(m.peerExtras).toEqual([{ peer_public_key: 'PK' }, {}])
    const { toml: built } = buildConfigFormModel(m)
    const parsed = toml.parse(built) as any
    expect(parsed.peer).toEqual([
      { uri: 'tcp://a:11010', peer_public_key: 'PK' },
      { uri: 'tcp://b:11010' }
    ])
  })

  it('解析 [secure_mode] 表：开启开关、私钥掩码回显、公钥/凭据文件进表单', () => {
    const content = [
      'credential_file = "/tmp/cred"',
      '[secure_mode]',
      'enabled = true',
      'local_private_key = "REAL_KEY"',
      'local_public_key = "PUB"'
    ].join('\n')
    const m = parseConfigFormModel(content)!
    expect(m.secureModeEnabled).toBe(true)
    expect(m.secretDisplays.local_private_key).toBe(SECRET_MASK)
    expect(m.secretBackup.local_private_key).toBe('REAL_KEY')
    // 敏感值不进入 formData（避免意外渲染/序列化）
    expect(m.formData.local_private_key).toBeUndefined()
    expect(m.formData.local_public_key).toBe('PUB')
    expect(m.formData.credential_file).toBe('/tmp/cred')
  })

  it('掩码未改动时保存写回原值（表单→代码→落盘不丢密钥）', () => {
    const content = ['[secure_mode]', 'enabled = true', 'local_private_key = "REAL_KEY"'].join('\n')
    const parsed = roundTrip(content)
    expect(parsed.secure_mode).toMatchObject({ enabled: true, local_private_key: 'REAL_KEY' })
  })

  it('掩码被替换为新值时保存写入新值', () => {
    const content = ['[secure_mode]', 'enabled = true', 'local_private_key = "REAL_KEY"'].join('\n')
    const parsed = roundTrip(content, (m) => {
      m.secretDisplays.local_private_key = 'NEW_KEY'
    })
    expect(parsed.secure_mode.local_private_key).toBe('NEW_KEY')
  })

  it('掩码被清空时保存移除私钥但保留安全模式开关', () => {
    const content = [
      'hostname = "h"',
      '[secure_mode]',
      'enabled = true',
      'local_private_key = "REAL_KEY"'
    ].join('\n')
    const parsed = roundTrip(content, (m) => {
      m.secretDisplays.local_private_key = ''
    })
    expect(parsed.secure_mode).toEqual({ enabled: true })
    expect(parsed.hostname).toBe('h')
  })

  it('新输入的敏感值经构建后进入 secretBackup（二次构建不丢）', () => {
    const model = parseConfigFormModel('hostname = "h"')!
    model.secureModeEnabled = true
    model.secretDisplays.local_private_key = 'fresh-value'
    const first = buildConfigFormModel(model)
    expect(toml.parse(first.toml)).toMatchObject({
      secure_mode: { enabled: true, local_private_key: 'fresh-value' }
    })
    expect(first.secretBackup.local_private_key).toBe('fresh-value')
    // 二次构建（显示值仍为明文）同样写回
    model.secretBackup = first.secretBackup
    const second = buildConfigFormModel(model)
    expect(toml.parse(second.toml)).toMatchObject({
      secure_mode: { enabled: true, local_private_key: 'fresh-value' }
    })
  })

  it('旧版平铺字段迁移：[flags].secure_mode + 顶层密钥改写为 [secure_mode] 表', () => {
    const content = [
      'local_private_key = "K"',
      'local_public_key = "P"',
      'credential = "CLI_ONLY"',
      'credential_file = "/tmp/cred"',
      '[flags]',
      'secure_mode = true',
      'latency_first = true'
    ].join('\n')
    const m = parseConfigFormModel(content)!
    expect(m.secureModeEnabled).toBe(true)
    // secure_mode 已迁移，不再作为自定义 Flag 编辑
    expect(m.flagsKeys).not.toContain('secure_mode')
    // latency_first 已升级为高级开关，不再出现在自定义 Flags 行
    expect(m.flagsKeys).not.toContain('latency_first')
    expect((m.formData.flags as any).latency_first).toBe(true)
    const parsed = roundTrip(content)
    expect(parsed.secure_mode).toMatchObject({
      enabled: true,
      local_private_key: 'K',
      local_public_key: 'P'
    })
    // credential 是 CLI-only，TOML 中不落盘
    expect(parsed.credential).toBeUndefined()
    expect(parsed.flags?.secure_mode).toBeUndefined()
    expect(parsed.credential_file).toBe('/tmp/cred')
  })

  it('仅有旧版顶层密钥而无开关时不启用安全模式，保存时清理无效字段', () => {
    const content = 'local_private_key = "K"\nlocal_public_key = "P"'
    const m = parseConfigFormModel(content)!
    expect(m.secureModeEnabled).toBe(false)
    const { toml: built } = buildConfigFormModel(m)
    const parsed = toml.parse(built) as any
    expect(parsed.secure_mode).toBeUndefined()
    expect(parsed.local_private_key).toBeUndefined()
    expect(parsed.local_public_key).toBeUndefined()
  })

  it('安全模式关闭时不落盘 [secure_mode] 与 credential_file', () => {
    const content = [
      'credential_file = "/tmp/cred"',
      '[secure_mode]',
      'enabled = false',
      'local_private_key = "K"'
    ].join('\n')
    const parsed = roundTrip(content)
    expect(parsed.secure_mode).toBeUndefined()
    expect(parsed.credential_file).toBeUndefined()
  })

  it('[lighttier] 私有段原样保留：表单模式保存不丢失', () => {
    const content = ['hostname = "h"', '[lighttier]', 'exit_route_enabled = true'].join('\n')
    const m = parseConfigFormModel(content)!
    expect(m.passthrough.lighttier).toEqual({ exit_route_enabled: true })
    const parsed = roundTrip(content)
    expect(parsed.lighttier).toEqual({ exit_route_enabled: true })
  })

  it('vpn_portal_config 进入表单模型，managed_credentials 继续原样透传', () => {
    const content = [
      'hostname = "h"',
      '[[managed_credentials]]',
      'name = "cred"',
      '[vpn_portal_config]',
      'enabled = true',
      'wireguard_listen = "0.0.0.0:11013"',
      '[[vpn_portal_config.clients]]',
      'name = "phone"',
      'virtual_ip = "10.14.14.2"'
    ].join('\n')
    const m = parseConfigFormModel(content)!
    expect(m.passthrough.vpn_portal_config).toBeUndefined()
    expect(m.vpnPortal).toMatchObject({
      enabled: true,
      wireguardListen: '0.0.0.0:11013'
    })
    const parsed = roundTrip(content)
    expect(parsed.vpn_portal_config).toMatchObject({
      enabled: true,
      wireguard_listen: '0.0.0.0:11013',
      clients: [{ name: 'phone', virtual_ip: '10.14.14.2' }]
    })
    expect(parsed.managed_credentials).toEqual([{ name: 'cred' }])
  })

  it('子网代理建模：cidr / mapped_cidr / allow 往返保留，空行与删行不落盘', () => {
    const content = [
      'hostname = "h"',
      '[[proxy_network]]',
      'cidr = "192.168.1.0/24"',
      'allow = ["tcp", "icmp"]',
      '[[proxy_network]]',
      'cidr = "10.1.0.0/16"',
      'mapped_cidr = "172.16.0.0/16"'
    ].join('\n')
    const m = parseConfigFormModel(content)!
    expect(m.proxies).toEqual(['192.168.1.0/24', '10.1.0.0/16->172.16.0.0/16'])
    expect(m.passthrough.proxy_network).toBeUndefined()

    const parsed = roundTrip(content)
    expect(parsed.proxy_network).toEqual([
      { cidr: '192.168.1.0/24', allow: ['tcp', 'icmp'] },
      { cidr: '10.1.0.0/16', mapped_cidr: '172.16.0.0/16' }
    ])

    const emptied = roundTrip(content, (model) => {
      model.proxies = []
      model.proxyExtras = []
    })
    expect(emptied.proxy_network).toBeUndefined()
  })

  it('虚拟 IPv4、监听映射与端口转发：解析、写回与空值剔除', () => {
    const content = [
      'ipv4 = "10.126.126.9"',
      'mapped_listeners = ["tcp://public.example.com:11010"]',
      '[[port_forward]]',
      'proto = "udp"',
      'bind_addr = "0.0.0.0:12345"',
      'dst_addr = "10.126.126.1:23456"'
    ].join('\n')
    const m = parseConfigFormModel(content)!
    expect(m.formData.ipv4).toBe('10.126.126.9')
    expect(m.mappedListeners).toEqual(['tcp://public.example.com:11010'])
    expect(m.portForwards).toEqual([
      { proto: 'udp', bind_addr: '0.0.0.0:12345', dst_addr: '10.126.126.1:23456' }
    ])
    // 已建模字段不得再进入 passthrough（避免双写）
    expect(m.passthrough.mapped_listeners).toBeUndefined()
    expect(m.passthrough.port_forward).toBeUndefined()

    const parsed = roundTrip(content)
    expect(parsed.ipv4).toBe('10.126.126.9')
    expect(parsed.mapped_listeners).toEqual(['tcp://public.example.com:11010'])
    expect(parsed.port_forward).toEqual([
      { proto: 'udp', bind_addr: '0.0.0.0:12345', dst_addr: '10.126.126.1:23456' }
    ])

    const emptied = roundTrip(content, (model) => {
      model.formData.ipv4 = ''
      model.mappedListeners = ['', ' ']
      model.portForwards = [{ proto: 'tcp', bind_addr: '', dst_addr: '10.0.0.1:80' }]
    })
    expect('ipv4' in emptied).toBe(false)
    expect(emptied.mapped_listeners).toBeUndefined()
    expect(emptied.port_forward).toBeUndefined()
  })

  it('端口转发备注（v2.7.2+）：解析、写回、空值剔除并保留其他字段', () => {
    const content = [
      '[[port_forward]]',
      'proto = "tcp"',
      'bind_addr = "0.0.0.0:18080"',
      'dst_addr = "10.0.0.2:80"',
      'comment = "管理页面"',
      'extra_note = "keep"'
    ].join('\n')
    const m = parseConfigFormModel(content)!
    expect(m.portForwards).toEqual([
      {
        proto: 'tcp',
        bind_addr: '0.0.0.0:18080',
        dst_addr: '10.0.0.2:80',
        comment: '管理页面',
        extra_note: 'keep'
      }
    ])
    const parsed = roundTrip(content)
    expect(parsed.port_forward).toEqual([
      {
        proto: 'tcp',
        bind_addr: '0.0.0.0:18080',
        dst_addr: '10.0.0.2:80',
        comment: '管理页面',
        extra_note: 'keep'
      }
    ])
    const trimmed = roundTrip(content, (model) => {
      model.portForwards[0].comment = '  新备注  '
    })
    expect(trimmed.port_forward[0].comment).toBe('新备注')
    const cleared = roundTrip(content, (model) => {
      model.portForwards[0].comment = '   '
    })
    expect('comment' in cleared.port_forward[0]).toBe(false)
  })

  it('WireGuard 门户 v2.7：解析、分组拆分与停用保留', () => {
    const content = [
      '[vpn_portal_config]',
      'enabled = true',
      'wireguard_listen = "0.0.0.0:51820"',
      'wireguard_private_key = "KEY"',
      '[[vpn_portal_config.clients]]',
      'name = "phone"',
      'virtual_ip = "10.44.0.2/24"',
      'groups = ["admin", "ops"]'
    ].join('\n')
    const m = parseConfigFormModel(content)!
    expect(m.vpnPortal.enabled).toBe(true)
    expect(m.vpnPortal.legacy).toBe(false)
    expect(m.vpnPortal.wireguardListen).toBe('0.0.0.0:51820')
    expect(m.vpnPortal.privateKey).toBe('KEY')
    expect(m.vpnPortal.clients).toEqual([
      { name: 'phone', virtual_ip: '10.44.0.2/24', groups: 'admin ops' }
    ])
    expect(m.passthrough.vpn_portal_config).toBeUndefined()

    const parsed = roundTrip(content)
    expect(parsed.vpn_portal_config).toEqual({
      enabled: true,
      wireguard_listen: '0.0.0.0:51820',
      wireguard_private_key: 'KEY',
      clients: [{ name: 'phone', virtual_ip: '10.44.0.2/24', groups: ['admin', 'ops'] }]
    })

    const disabled = roundTrip(content, (model) => {
      model.vpnPortal.enabled = false
    })
    expect(disabled.vpn_portal_config.enabled).toBe(false)
    expect(disabled.vpn_portal_config.clients).toHaveLength(1)
  })

  it('WireGuard 门户旧结构：client_cidr 保留，停用移除整表', () => {
    const content = [
      '[vpn_portal_config]',
      'client_cidr = "10.44.0.0/16"',
      'wireguard_listen = "0.0.0.0:51820"'
    ].join('\n')
    const m = parseConfigFormModel(content)!
    expect(m.vpnPortal.legacy).toBe(true)
    expect(m.vpnPortal.enabled).toBe(true)
    expect(m.vpnPortal.legacyClientCidr).toBe('10.44.0.0/16')

    const parsed = roundTrip(content)
    expect(parsed.vpn_portal_config).toEqual({
      client_cidr: '10.44.0.0/16',
      wireguard_listen: '0.0.0.0:51820'
    })

    const disabled = roundTrip(content, (model) => {
      model.vpnPortal.enabled = false
    })
    expect(disabled.vpn_portal_config).toBeUndefined()
  })

  it('ACL：链/规则/组解析与写回，枚举支持数字与字符串，停用移除整表', () => {
    const content = [
      '[acl.acl_v1]',
      '[[acl.acl_v1.chains]]',
      'name = "in"',
      'chain_type = 1',
      'description = "inbound"',
      'enabled = true',
      'default_action = 2',
      '[[acl.acl_v1.chains.rules]]',
      'name = "allow-ssh"',
      'enabled = true',
      'protocol = 1',
      'ports = ["22"]',
      'source_ips = ["10.0.0.0/8"]',
      'action = 1',
      'stateful = true',
      '[acl.acl_v1.group]',
      'members = ["peer-key"]',
      '[[acl.acl_v1.group.declares]]',
      'group_name = "admin"',
      'group_secret = "secret"'
    ].join('\n')
    const m = parseConfigFormModel(content)!
    expect(m.acl.enabled).toBe(true)
    expect(m.acl.chains).toHaveLength(1)
    expect(m.acl.chains[0]).toMatchObject({
      name: 'in',
      chainType: 1,
      defaultAction: 2
    })
    expect(m.acl.chains[0].rules[0]).toMatchObject({
      name: 'allow-ssh',
      protocol: 1,
      ports: '22',
      sourceIps: '10.0.0.0/8',
      action: 1,
      stateful: true
    })
    expect(m.acl.declares).toEqual([{ groupName: 'admin', groupSecret: 'secret' }])
    expect(m.acl.members).toBe('peer-key')

    const parsed = roundTrip(content)
    expect(parsed.acl.acl_v1.chains[0]).toMatchObject({
      name: 'in',
      chain_type: 1,
      default_action: 2
    })
    expect(parsed.acl.acl_v1.chains[0].rules[0]).toMatchObject({
      name: 'allow-ssh',
      description: '',
      priority: 0,
      protocol: 1,
      ports: ['22'],
      source_ips: ['10.0.0.0/8'],
      destination_ips: [],
      source_ports: [],
      action: 1,
      rate_limit: 0,
      burst_limit: 0,
      stateful: true,
      source_groups: [],
      destination_groups: []
    })
    expect(parsed.acl.acl_v1.group).toMatchObject({
      declares: [{ group_name: 'admin', group_secret: 'secret' }],
      members: ['peer-key']
    })

    const disabled = roundTrip(content, (model) => {
      model.acl.enabled = false
    })
    expect(disabled.acl).toBeUndefined()
  })

  it('ACL 字符串枚举：TCP/Allow/Inbound 解析为数字码', () => {
    const content = [
      '[acl.acl_v1]',
      '[[acl.acl_v1.chains]]',
      'name = "in"',
      'chain_type = "Inbound"',
      'default_action = "Drop"',
      '[[acl.acl_v1.chains.rules]]',
      'name = "r"',
      'protocol = "TCP"',
      'action = "Allow"'
    ].join('\n')
    const m = parseConfigFormModel(content)!
    expect(m.acl.chains[0].chainType).toBe(1)
    expect(m.acl.chains[0].defaultAction).toBe(2)
    expect(m.acl.chains[0].rules[0].protocol).toBe(1)
    expect(m.acl.chains[0].rules[0].action).toBe(1)
  })

  it('ACL 空链也写 rules 与空数组：满足 v2.4.5 的必填字段', () => {
    const model = emptyFormModel()
    model.acl = {
      enabled: true,
      chains: [
        {
          name: 'inbound',
          chainType: 1,
          description: '',
          enabled: true,
          defaultAction: 2,
          rules: [
            {
              name: 'r',
              description: '',
              priority: '0',
              enabled: true,
              protocol: 5,
              ports: '',
              sourceIps: '',
              destinationIps: '',
              sourcePorts: '',
              action: 1,
              rateLimit: '',
              burstLimit: '',
              stateful: false,
              sourceGroups: '',
              destinationGroups: ''
            }
          ]
        }
      ],
      declares: [],
      members: ''
    }
    const { toml: built } = buildConfigFormModel(model)
    const parsed = toml.parse(built) as any
    expect(parsed.acl.acl_v1.chains[0].rules[0]).toMatchObject({
      description: '',
      destination_ips: [],
      source_ports: [],
      source_groups: [],
      destination_groups: [],
      rate_limit: 0,
      burst_limit: 0
    })
    expect(parsed.acl.acl_v1.chains[0].rules).toHaveLength(1)
  })

  it('数值 flags：mtu / instance_recv_bps_limit 字符串输入落盘为数字', () => {
    const model = emptyFormModel()
    model.formData.flags = {
      mtu: '1300',
      instance_recv_bps_limit: '1000000',
      dev_name: 'et0'
    }
    const { toml: built } = buildConfigFormModel(model)
    const parsed = toml.parse(built) as any
    expect(parsed.flags.mtu).toBe(1300)
    expect(parsed.flags.instance_recv_bps_limit).toBe(1000000)
    expect(parsed.flags.dev_name).toBe('et0')
  })

  it('公网 IPv6 顶层字段（v2.6.2+）解析与写回', () => {
    const content = [
      'ipv6_public_addr_provider = true',
      'ipv6_public_addr_auto = true',
      'ipv6_public_addr_prefix = "2001:db8::/48"'
    ].join('\n')
    const m = parseConfigFormModel(content)!
    expect(m.formData.ipv6_public_addr_provider).toBe(true)
    expect(m.formData.ipv6_public_addr_auto).toBe(true)
    expect(m.formData.ipv6_public_addr_prefix).toBe('2001:db8::/48')
    const parsed = roundTrip(content)
    expect(parsed.ipv6_public_addr_provider).toBe(true)
    expect(parsed.ipv6_public_addr_auto).toBe(true)
    expect(parsed.ipv6_public_addr_prefix).toBe('2001:db8::/48')
  })

  it('旧版 flags._enable_exit_route 迁移到 [lighttier]，不再作为自定义 Flag 暴露', () => {
    const content = ['[flags]', '_enable_exit_route = true', 'latency_first = true'].join('\n')
    const m = parseConfigFormModel(content)!
    expect(m.flagsKeys).not.toContain('_enable_exit_route')
    expect(m.flagsKeys).not.toContain('latency_first')
    expect((m.formData.flags as any).latency_first).toBe(true)
    const parsed = roundTrip(content)
    expect(parsed.lighttier).toEqual({ exit_route_enabled: true })
    expect(parsed.flags?._enable_exit_route).toBeUndefined()
    expect(parsed.flags?.latency_first).toBe(true)
  })

  it('旧版顶层 config_exit_nodes_route 迁移到 [lighttier]', () => {
    const content = ['hostname = "h"', 'config_exit_nodes_route = true'].join('\n')
    const parsed = roundTrip(content)
    expect(parsed.lighttier).toEqual({ exit_route_enabled: true })
    expect('config_exit_nodes_route' in parsed).toBe(false)
    expect(parsed.hostname).toBe('h')
  })

  it('flags 类型推断：true/false/整数/小数/字符串/空值默认 true', () => {
    const model = emptyFormModel()
    model.flagsKeys = [
      'flag_bool',
      'flag_false',
      'flag_int',
      'flag_float',
      'flag_str',
      'flag_empty'
    ]
    model.flagsVals = ['true', 'false', '42', '3.14', 'hello', '']
    const { toml: built } = buildConfigFormModel(model)
    const parsed = toml.parse(built) as any
    expect(parsed.flags).toEqual({
      flag_bool: true,
      flag_false: false,
      flag_int: 42,
      flag_float: 3.14,
      flag_str: 'hello',
      flag_empty: true
    })
  })

  it('空值剔除：空的 listeners/network_identity/stun_servers 不落盘', () => {
    const model = emptyFormModel()
    const { toml: built } = buildConfigFormModel(model)
    const parsed = toml.parse(built) as any
    expect(parsed.listeners).toBeUndefined()
    expect(parsed.stun_servers).toBeUndefined()
    expect(parsed.routes).toBeUndefined()
    // rpc_portal 自 v2.5.0 起移除，表单空值不应写出该字段
    expect(parsed.rpc_portal).toBeUndefined()
    // network_identity 的 network_name 为内核必填：空值应整表剔除，避免写出缺字段的空表
    expect(parsed.network_identity).toBeUndefined()
  })

  it('仅有 network_secret 时不写 [network_identity]（network_name 必填，缺表头字段会被内核拒绝）', () => {
    const model = emptyFormModel()
    model.networkSecret = 'sec-only'
    const { toml: built } = buildConfigFormModel(model)
    const parsed = toml.parse(built) as any
    expect(parsed.network_identity).toBeUndefined()
  })

  it('动态 flags 解析时排除固定高级字段（避免同 key 双处编辑）', () => {
    const content = ['[flags]', 'disable_quic_input = true', 'my_custom_flag = "v"'].join('\n')
    const m = parseConfigFormModel(content)!
    expect(m.flagsKeys).toContain('my_custom_flag')
    expect(m.flagsKeys).not.toContain('disable_quic_input')
    // 固定字段在 formData.flags 中保留
    expect((m.formData.flags as any).disable_quic_input).toBe(true)
  })

  it('lockedFlags / lockedTopLevel 最后写入：覆盖同名字段并保留显式 false', () => {
    const model = emptyFormModel()
    // 模拟 EditDialog 将未兼容项从表单剔除后交给构建
    model.formData.flags = { bind_device: false }
    model.lockedFlags = { bind_device: true, prefer_peer_relay: false, future_flag: 'v' }
    model.lockedTopLevel = {
      secure_mode: { enabled: true, local_public_key: 'PUB' },
      tcp_stun_servers: ['stun.example.com'],
      source: ''
    }
    const { toml: built } = buildConfigFormModel(model)
    const parsed = toml.parse(built) as any
    expect(parsed.flags.bind_device).toBe(true)
    expect(parsed.flags.prefer_peer_relay).toBe(false)
    expect(parsed.flags.future_flag).toBe('v')
    expect(parsed.secure_mode).toEqual({ enabled: true, local_public_key: 'PUB' })
    expect(parsed.tcp_stun_servers).toEqual(['stun.example.com'])
    // 原值为空字符串也不因表单清洗被删除
    expect(parsed.source).toBe('')
  })

  it('仅有 lockedFlags 时也能写出 [flags] 表', () => {
    const model = emptyFormModel()
    model.lockedFlags = { future_flag: false }
    const { toml: built } = buildConfigFormModel(model)
    expect((toml.parse(built) as any).flags).toEqual({ future_flag: false })
  })

  it('v2.7.1 DHCP 网段写法：解析为开关+网段并原样写回', () => {
    const content = 'dhcp = "10.14.0.0/24"'
    const m = parseConfigFormModel(content)!
    expect(m.formData.dhcp).toBe(true)
    expect(m.dhcpCidr).toBe('10.14.0.0/24')
    const parsed = roundTrip(content)
    expect(parsed.dhcp).toBe('10.14.0.0/24')
  })

  it('DHCP 开关关闭时不写网段；布尔开启改为网段后写字符串', () => {
    const off = roundTrip('dhcp = true', (m) => {
      m.formData.dhcp = false
      m.dhcpCidr = '10.0.0.0/24'
    })
    expect(off.dhcp).toBe(false)

    const on = roundTrip('dhcp = true', (m) => {
      m.dhcpCidr = '10.9.0.0/24'
    })
    expect(on.dhcp).toBe('10.9.0.0/24')
  })

  it('v2.7.1 DHCPv6：布尔与网段写法解析/写回，关闭时移除字段', () => {
    const enabled = parseConfigFormModel('dhcpv6 = true')!
    expect(enabled.dhcpv6Enabled).toBe(true)
    expect(enabled.dhcpv6Cidr).toBe('')

    const cidr = parseConfigFormModel('dhcpv6 = "fc00::/64"')!
    expect(cidr.dhcpv6Enabled).toBe(true)
    expect(cidr.dhcpv6Cidr).toBe('fc00::/64')
    expect(roundTrip('dhcpv6 = "fc00::/64"').dhcpv6).toBe('fc00::/64')

    const off = roundTrip('dhcpv6 = true', (m) => {
      m.dhcpv6Enabled = false
    })
    expect(off.dhcpv6).toBeUndefined()
  })

  it('v2.7.1 Magic DNS：域名、区域、记录与 TTL=0 原样往返', () => {
    const content = [
      '[dns]',
      'domain = "et.net."',
      '[[dns.zone]]',
      'origin = "example.test."',
      'ttl = 0',
      'records = [',
      '  { name = "host", type = "A", value = "10.14.14.2", ttl = 0 },',
      '  { name = "mail", type = "MX", value = "10 mail.example.test." }',
      ']'
    ].join('\n')
    const m = parseConfigFormModel(content)!
    expect(m.dns.domain).toBe('et.net.')
    expect(m.dns.zones).toHaveLength(1)
    expect(m.dns.zones[0]).toMatchObject({ origin: 'example.test.', ttl: '0' })
    expect(m.dns.zones[0].records[0]).toMatchObject({ name: 'host', type: 'A', ttl: '0' })

    expect(roundTrip(content).dns).toEqual({
      domain: 'et.net.',
      zone: [
        {
          origin: 'example.test.',
          ttl: 0,
          records: [
            { name: 'host', type: 'A', value: '10.14.14.2', ttl: 0 },
            { name: 'mail', type: 'MX', value: '10 mail.example.test.' }
          ]
        }
      ]
    })
  })

  it('Magic DNS 空值清理：无 origin 的区域、缺 name/type/value 的记录不落盘', () => {
    const model = emptyFormModel()
    model.dns = {
      domain: '',
      zones: [
        { origin: ' ', ttl: '10', records: [{ name: 'a', type: 'A', ttl: '', value: '1.2.3.4' }] },
        {
          origin: ' example.test. ',
          ttl: 'abc',
          records: [
            { name: '', type: 'A', ttl: '', value: '1.2.3.4' },
            { name: 'www', type: 'A', ttl: '', value: ' ' },
            { name: 'www', type: 'A', ttl: ' 5 ', value: '1.2.3.4' }
          ]
        }
      ]
    }
    const parsed = toml.parse(buildConfigFormModel(model).toml) as any
    expect(parsed.dns).toEqual({
      zone: [
        { origin: 'example.test.', records: [{ name: 'www', type: 'A', value: '1.2.3.4', ttl: 5 }] }
      ]
    })
  })

  it('未填写任何 Magic DNS 内容时不写 [dns] 表', () => {
    const parsed = toml.parse(buildConfigFormModel(emptyFormModel()).toml) as any
    expect(parsed.dns).toBeUndefined()
  })

  it('完整往返：解析→构建→再解析，关键字段保持一致', () => {
    const content = [
      'hostname = "node-b"',
      'instance_name = "dev"',
      'dhcp = false',
      'socks5_proxy = "socks5://127.0.0.1:1080"',
      'credential_file = "C:/cred.dat"',
      'listeners = ["tcp://0.0.0.0:11000"]',
      'routes = ["10.1.0.0/16"]',
      '[secure_mode]',
      'enabled = true',
      'local_private_key = "PRIV"',
      'local_public_key = "PUB"'
    ].join('\n')
    const parsed = roundTrip(content)
    expect(parsed.hostname).toBe('node-b')
    expect(parsed.instance_name).toBe('dev')
    expect(parsed.dhcp).toBe(false)
    expect(parsed.socks5_proxy).toBe('socks5://127.0.0.1:1080')
    expect(parsed.credential_file).toBe('C:/cred.dat')
    expect(parsed.secure_mode).toEqual({
      enabled: true,
      local_private_key: 'PRIV',
      local_public_key: 'PUB'
    })
    expect(parsed.listeners).toEqual(['tcp://0.0.0.0:11000'])
    expect(parsed.routes).toEqual(['10.1.0.0/16'])
  })
})

describe('machine_id', () => {
  it('解析已有机器 ID：进入表单并从 passthrough 移出', () => {
    const model = parseConfigFormModel('hostname = "node-a"\nmachine_id = "fixed-id"')
    expect(model).not.toBeNull()
    expect(model!.formData.machine_id).toBe('fixed-id')
    expect(model!.passthrough.machine_id).toBeUndefined()
  })

  it('非空时写入 TOML，空值/空格时不落盘', () => {
    const withId = roundTrip('hostname = "node-a"\nmachine_id = "fixed-id"')
    expect(withId.machine_id).toBe('fixed-id')

    const cleared = roundTrip('hostname = "node-a"\nmachine_id = "fixed-id"', (m) => {
      m.formData.machine_id = '   '
    })
    expect(cleared.machine_id).toBeUndefined()

    const absent = roundTrip('hostname = "node-a"')
    expect(absent.machine_id).toBeUndefined()
  })
})
