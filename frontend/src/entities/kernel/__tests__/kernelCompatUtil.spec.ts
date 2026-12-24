/**
 * kernelCompatUtil 单测：版本解析、能力推导与配置兼容校验
 */
import { describe, it, expect } from 'vitest'
import {
  checkConfigCompat,
  collectUnsupportedConfigEntries,
  compareCoreVersion,
  isCoreFlagSupported,
  isCoreFeatureSupported,
  isCoreTopLevelFieldSupported,
  parseCoreVersion,
  parseVersionTuple,
  resolveCoreCapabilities
} from '@/entities/kernel/kernelCompatUtil'
import {
  CORE_FLAG_ADDITIONS,
  CORE_FLAG_BASELINE,
  CORE_TOP_LEVEL_FIELD_BASELINE,
  type CoreFeature
} from '@/entities/kernel/kernelCompat'

describe('kernelCompatUtil / 版本解析', () => {
  it('解析 CLI 原始输出与纯版本号', () => {
    expect(parseCoreVersion('easytier-cli 2.6.4')).toBe('v2.6.4')
    expect(parseCoreVersion('2.7.0')).toBe('v2.7.0')
    expect(parseCoreVersion('v2.4.5')).toBe('v2.4.5')
    expect(parseVersionTuple('easytier-cli 2.6.4')).toEqual([2, 6, 4])
  })

  it('无法解析的输入返回 null（含 CLI 调用失败的 403）', () => {
    expect(parseCoreVersion('403')).toBeNull()
    expect(parseCoreVersion('')).toBeNull()
    expect(parseCoreVersion(undefined)).toBeNull()
    expect(resolveCoreCapabilities(null)).toBeNull()
  })

  it('版本比较按数字逐段进行', () => {
    expect(compareCoreVersion('v2.6.4', 'v2.6.3')).toBeGreaterThan(0)
    expect(compareCoreVersion('v2.4.5', 'v2.5.0')).toBeLessThan(0)
    expect(compareCoreVersion('2.7.0', 'v2.7.0')).toBe(0)
  })
})

describe('kernelCompatUtil / 能力推导', () => {
  it('v2.4.5：不含 v2.5.0 新增 flags，安全模式与 IPv6 公网地址不可用', () => {
    const caps = resolveCoreCapabilities('v2.4.5')!
    expect(caps.flags).not.toBeNull()
    expect(caps.flags!.has('latency_first')).toBe(true)
    expect(caps.flags!.has('p2p_only')).toBe(false)
    expect(caps.flags!.has('lazy_p2p')).toBe(false)
    expect(caps.flagsStrict).toBe(false)
    expect(isCoreFeatureSupported('secureMode', caps)).toBe(false)
    expect(isCoreFeatureSupported('ipv6PublicAddr', caps)).toBe(false)
    expect(caps.vpnPortalFormat).toBe('legacy')
    expect(caps.serviceCoreArgs).toBe('positional')
  })

  it('v2.5.0：新增 p2p_only 等 flags，但仍无安全模式', () => {
    const caps = resolveCoreCapabilities('v2.5.0')!
    expect(caps.flags!.has('p2p_only')).toBe(true)
    expect(caps.flags!.has('disable_tcp_hole_punching')).toBe(true)
    expect(caps.flags!.has('lazy_p2p')).toBe(false)
    expect(isCoreFeatureSupported('secureMode', caps)).toBe(false)
    expect(isCoreFeatureSupported('credentialCli', caps)).toBe(false)
  })

  it('v2.6.4：安全模式/IPv6 可用，v2.7.0 新 flags 不可用，旧 vpn portal 结构', () => {
    const caps = resolveCoreCapabilities('v2.6.4')!
    expect(caps.flags!.has('enable_udp_broadcast_relay')).toBe(true)
    expect(caps.flags!.has('prefer_peer_relay')).toBe(false)
    expect(caps.flagsStrict).toBe(false)
    expect(isCoreFeatureSupported('secureMode', caps)).toBe(true)
    expect(isCoreFeatureSupported('ipv6PublicAddr', caps)).toBe(true)
    expect(isCoreFeatureSupported('tcpStunServers', caps)).toBe(false)
    expect(caps.vpnPortalFormat).toBe('legacy')
    expect(caps.serviceCoreArgs).toBe('positional')
  })

  it('v2.7.0：严格 flags、全量白名单、新 vpn portal 与命名 core-args', () => {
    const caps = resolveCoreCapabilities('v2.7.0')!
    expect(caps.flags!.has('prefer_peer_relay')).toBe(true)
    expect(caps.flags!.has('socket_mark')).toBe(true)
    expect(caps.flags!.size).toBe(43)
    expect(caps.flagsStrict).toBe(true)
    expect(isCoreFeatureSupported('vpnPortalClients', caps)).toBe(true)
    expect(caps.vpnPortalFormat).toBe('v2.7')
    expect(caps.serviceCoreArgs).toBe('named')
  })

  it('v2.7.1：新增 UDP FEC flags，累计 46 个', () => {
    const caps = resolveCoreCapabilities('v2.7.1')!
    expect(caps.known).toBe(true)
    expect(caps.flags!.has('enable_udp_fec')).toBe(true)
    expect(caps.flags!.has('enable_udp_fec_kcp')).toBe(true)
    expect(caps.flags!.has('enable_udp_fec_quic')).toBe(true)
    expect(caps.flags!.size).toBe(46)
    expect(caps.flagsStrict).toBe(true)
  })

  it('v2.7.2：flags 累计仍 46 个，新增 DERP 与端口转发备注能力', () => {
    const caps = resolveCoreCapabilities('v2.7.2')!
    expect(caps.known).toBe(true)
    expect(caps.flags!.size).toBe(46)
    expect(caps.flagsStrict).toBe(true)
    expect(caps.vpnPortalFormat).toBe('v2.7')
    expect(isCoreFeatureSupported('derp', caps)).toBe(true)
    expect(isCoreFeatureSupported('portForwardComment', caps)).toBe(true)
    expect(isCoreFeatureSupported('derp', resolveCoreCapabilities('v2.7.1'))).toBe(false)
    expect(isCoreFeatureSupported('portForwardComment', resolveCoreCapabilities('v2.7.1'))).toBe(
      false
    )
  })

  it('v2.7.1 新顶层字段：dns / dhcpv6 在 v2.7.0 提示需要升级，v2.7.1 不提示', () => {
    const config = {
      dns: { domain: 'lan.example.com', zone: [] },
      dhcpv6: true
    }
    expect(checkConfigCompat(config, 'v2.7.0')).toEqual([
      {
        level: 'warning',
        code: 'fieldNeedsVersion',
        params: { field: 'dns', since: 'v2.7.1', version: 'v2.7.0' }
      },
      {
        level: 'warning',
        code: 'fieldNeedsVersion',
        params: { field: 'dhcpv6', since: 'v2.7.1', version: 'v2.7.0' }
      }
    ])
    expect(checkConfigCompat(config, 'v2.7.1')).toEqual([])
  })

  it('高于最高已知版本：跳过 flags 白名单校验（避免误报未来新增键）', () => {
    const caps = resolveCoreCapabilities('v2.8.0')!
    expect(caps.known).toBe(false)
    expect(caps.flags).toBeNull()
    expect(caps.flagsStrict).toBe(true)
    expect(isCoreFlagSupported('future_flag', caps)).toBe(true)
  })

  it('未知版本下功能判断宽松放行（显示字段，不隐藏）', () => {
    expect(isCoreFeatureSupported('secureMode', null)).toBe(true)
    expect(isCoreFlagSupported('anything', null)).toBe(true)
  })
})

describe('kernelCompatUtil / 版本可见性矩阵（官方 2.7.2 表单对齐）', () => {
  const VERSIONS = ['v2.4.5', 'v2.5.0', 'v2.6.4', 'v2.7.1', 'v2.7.2'] as const
  type Expected = readonly [boolean, boolean, boolean, boolean, boolean]
  const capsAt = (index: number) => resolveCoreCapabilities(VERSIONS[index] as string)!

  it('顶层字段：基线全放行，新增/移除按版本', () => {
    const matrix: Record<string, Expected> = {
      // 基线（官方 2.7.1 表单里的 IPv4、监听映射、端口转发、ACL、SOCKS5 服务端等）
      ipv4: [true, true, true, true, true],
      ipv6: [true, true, true, true, true],
      dhcp: [true, true, true, true, true], // CIDR 形态另由 dhcpCidr 门控
      hostname: [true, true, true, true, true],
      listeners: [true, true, true, true, true],
      mapped_listeners: [true, true, true, true, true],
      peer: [true, true, true, true, true],
      proxy_network: [true, true, true, true, true],
      routes: [true, true, true, true, true],
      exit_nodes: [true, true, true, true, true],
      port_forward: [true, true, true, true, true],
      socks5_proxy: [true, true, true, true, true],
      acl: [true, true, true, true, true],
      tcp_whitelist: [true, true, true, true, true],
      udp_whitelist: [true, true, true, true, true],
      stun_servers: [true, true, true, true, true],
      stun_servers_v6: [true, true, true, true, true],
      vpn_portal_config: [true, true, true, true, true], // 新旧结构由 vpnPortalFormat 判定
      // 引入版本
      secure_mode: [false, false, true, true, true],
      credential_file: [false, false, true, true, true],
      ipv6_public_addr_provider: [false, false, true, true, true],
      ipv6_public_addr_auto: [false, false, true, true, true],
      ipv6_public_addr_prefix: [false, false, true, true, true],
      source: [false, false, true, true, true],
      managed_credentials: [false, false, false, true, true],
      tcp_stun_servers: [false, false, false, true, true],
      dns: [false, false, false, true, true],
      dhcpv6: [false, false, false, true, true],
      // 移除版本
      rpc_portal_whitelist: [true, false, false, false, false]
    }
    for (const [field, expected] of Object.entries(matrix)) {
      expected.forEach((shouldSupport, index) => {
        expect(
          isCoreTopLevelFieldSupported(field, capsAt(index)),
          `${field} @ ${VERSIONS[index]}`
        ).toBe(shouldSupport)
      })
    }
  })

  it('功能能力：安全模式 / peer_public_key / v2.7.x 新特性', () => {
    const matrix: ReadonlyArray<readonly [CoreFeature, Expected]> = [
      ['secureMode', [false, false, true, true, true]],
      ['peerPublicKey', [false, false, true, true, true]],
      ['ipv6PublicAddr', [false, false, true, true, true]],
      ['configSource', [false, false, true, true, true]],
      ['tcpStunServers', [false, false, false, true, true]],
      ['managedCredentials', [false, false, false, true, true]],
      ['vpnPortalClients', [false, false, false, true, true]],
      ['dhcpCidr', [false, false, false, true, true]],
      ['magicDns', [false, false, false, true, true]],
      ['dhcpv6', [false, false, false, true, true]],
      ['udpFec', [false, false, false, true, true]],
      ['compressLzo', [false, false, false, true, true]],
      ['derp', [false, false, false, false, true]],
      ['portForwardComment', [false, false, false, false, true]],
      ['aclSetCli', [false, false, false, true, true]]
    ]
    for (const [feature, expected] of matrix) {
      expected.forEach((shouldSupport, index) => {
        expect(
          isCoreFeatureSupported(feature, capsAt(index)),
          `${feature} @ ${VERSIONS[index]}`
        ).toBe(shouldSupport)
      })
    }
  })

  it('flags：基线全放行，新增项按版本', () => {
    const matrix: Record<string, Expected> = {
      relay_network_whitelist: [true, true, true, true, true],
      dev_name: [true, true, true, true, true],
      mtu: [true, true, true, true, true],
      accept_dns: [true, true, true, true, true],
      bind_device: [true, true, true, true, true],
      enable_encryption: [true, true, true, true, true],
      disable_sym_hole_punching: [true, true, true, true, true],
      p2p_only: [false, true, true, true, true],
      disable_tcp_hole_punching: [false, true, true, true, true],
      lazy_p2p: [false, false, true, true, true],
      need_p2p: [false, false, true, true, true],
      instance_recv_bps_limit: [false, false, true, true, true],
      disable_upnp: [false, false, true, true, true],
      disable_relay_data: [false, false, true, true, true],
      enable_udp_broadcast_relay: [false, false, true, true, true],
      prefer_peer_relay: [false, false, false, true, true],
      enable_udp_fec: [false, false, false, true, true],
      enable_udp_fec_kcp: [false, false, false, true, true],
      enable_udp_fec_quic: [false, false, false, true, true]
    }
    for (const [flag, expected] of Object.entries(matrix)) {
      expected.forEach((shouldSupport, index) => {
        expect(isCoreFlagSupported(flag, capsAt(index)), `${flag} @ ${VERSIONS[index]}`).toBe(
          shouldSupport
        )
      })
    }
  })

  it('WireGuard 形态、DHCP 网段与 socks5 边界', () => {
    expect(VERSIONS.map((version) => resolveCoreCapabilities(version)!.vpnPortalFormat)).toEqual([
      'legacy',
      'legacy',
      'legacy',
      'v2.7',
      'v2.7'
    ])
    expect(VERSIONS.map((_, index) => isCoreFeatureSupported('dhcpCidr', capsAt(index)))).toEqual([
      false,
      false,
      false,
      true,
      true
    ])
    const allFlags = new Set<string>([
      ...CORE_FLAG_BASELINE,
      ...CORE_FLAG_ADDITIONS.flatMap((entry) => entry.flags)
    ])
    // socks5 服务端走顶层 socks5_proxy；flags 中不存在 socks5 键（v2.7.0+ 会拒绝未知 flag）
    expect(allFlags.has('socks5')).toBe(false)
    expect(CORE_TOP_LEVEL_FIELD_BASELINE).toContain('socks5_proxy')
    expect(CORE_TOP_LEVEL_FIELD_BASELINE).not.toContain('socks5')
  })

  it('基线注册表覆盖官方 2.7.2 表单用到的顶层字段', () => {
    expect(CORE_TOP_LEVEL_FIELD_BASELINE).toHaveLength(26)
    for (const field of [
      'ipv4',
      'ipv6',
      'mapped_listeners',
      'port_forward',
      'socks5_proxy',
      'acl',
      'tcp_whitelist',
      'udp_whitelist',
      'stun_servers',
      'stun_servers_v6',
      'listeners',
      'peer',
      'proxy_network',
      'routes',
      'exit_nodes'
    ]) {
      expect(CORE_TOP_LEVEL_FIELD_BASELINE).toContain(field)
    }
  })

  it('未登记字段与未知版本宽松放行', () => {
    expect(isCoreTopLevelFieldSupported('future_field', resolveCoreCapabilities('v2.4.5'))).toBe(
      true
    )
    expect(isCoreTopLevelFieldSupported('dns', null)).toBe(true)
  })
})

describe('kernelCompatUtil / 未兼容配置项收集', () => {
  it('v2.4.5：收集新增 flags 与尚未引入的顶层字段，保留原值', () => {
    const entries = collectUnsupportedConfigEntries(
      {
        rpc_portal: '0.0.0.0:15888',
        secure_mode: { enabled: true, local_private_key: 'K' },
        ipv6_public_addr_provider: true,
        bind_device: false,
        flags: {
          bind_device: false,
          p2p_only: true,
          prefer_peer_relay: true
        }
      },
      resolveCoreCapabilities('v2.4.5')
    )
    expect(entries.flags).toEqual({ p2p_only: true, prefer_peer_relay: true })
    expect(entries.topLevel).toEqual({
      secure_mode: { enabled: true, local_private_key: 'K' },
      ipv6_public_addr_provider: true
    })
    // rpc_portal 由 LightTier 转为 CLI 参数，桌面端仍生效，不归入未兼容
    expect('rpc_portal' in entries.topLevel).toBe(false)
  })

  it('v2.7.0：收集已移除的 rpc_portal_whitelist，但跳过 rpc_portal', () => {
    const entries = collectUnsupportedConfigEntries(
      {
        rpc_portal: '0.0.0.0:15888',
        rpc_portal_whitelist: ['127.0.0.1/32'],
        flags: { bind_device: true, prefer_peer_relay: true }
      },
      resolveCoreCapabilities('v2.7.0')
    )
    expect(entries.flags).toEqual({})
    expect(entries.topLevel).toEqual({ rpc_portal_whitelist: ['127.0.0.1/32'] })
  })

  it('Lzo 压缩算法：v2.7.0 报错，v2.7.1 放行；Zstd 不受影响', () => {
    const lzo = { flags: { data_compress_algo: 'Lzo' } }
    expect(checkConfigCompat(lzo, 'v2.7.0')).toContainEqual({
      level: 'error',
      code: 'compressAlgoNeedsVersion',
      params: { algo: 'Lzo', since: 'v2.7.1', version: 'v2.7.0' }
    })
    expect(checkConfigCompat(lzo, 'v2.7.1')).toEqual([])
    expect(checkConfigCompat({ flags: { data_compress_algo: 'Zstd' } }, 'v2.4.5')).toEqual([])
  })

  it('dhcp 网段写法：v2.6.4 归入未兼容并报错，v2.7.1 正常放行', () => {
    const config = { dhcp: '10.0.0.0/24' }
    expect(
      collectUnsupportedConfigEntries(config, resolveCoreCapabilities('v2.6.4')).topLevel
    ).toEqual({ dhcp: '10.0.0.0/24' })
    expect(
      collectUnsupportedConfigEntries(config, resolveCoreCapabilities('v2.7.1')).topLevel
    ).toEqual({})
    expect(checkConfigCompat(config, 'v2.6.4')).toContainEqual({
      level: 'error',
      code: 'dhcpCidrNeedsVersion',
      params: { since: 'v2.7.1', version: 'v2.6.4' }
    })
    expect(checkConfigCompat(config, 'v2.7.1')).toEqual([])
  })

  it('未知版本/null 能力集不锁定任何项（宽松降级，避免误伤）', () => {
    const config = {
      secure_mode: { enabled: true },
      flags: { future_flag: true }
    }
    expect(collectUnsupportedConfigEntries(config, null)).toEqual({ flags: {}, topLevel: {} })
    expect(collectUnsupportedConfigEntries(config, resolveCoreCapabilities('v2.8.0'))).toEqual({
      flags: {},
      topLevel: {}
    })
  })

  it('非法输入返回空结果', () => {
    expect(collectUnsupportedConfigEntries(null, resolveCoreCapabilities('v2.4.5'))).toEqual({
      flags: {},
      topLevel: {}
    })
    expect(collectUnsupportedConfigEntries([], resolveCoreCapabilities('v2.4.5'))).toEqual({
      flags: {},
      topLevel: {}
    })
  })
})

describe('kernelCompatUtil / 配置兼容校验', () => {
  it('未检测到版本时仅给出警告，不产生 error', () => {
    const issues = checkConfigCompat({ flags: { whatever: true } }, null)
    expect(issues).toHaveLength(1)
    expect(issues[0]).toMatchObject({ level: 'warning', code: 'unknownVersion' })
  })

  it('未知 flags：v2.6.4 警告，v2.7.0 报错', () => {
    const config = { flags: { future_flag: true } }
    const oldIssues = checkConfigCompat(config, 'v2.6.4')
    expect(oldIssues).toEqual([
      {
        level: 'warning',
        code: 'flagUnknownIgnored',
        params: { flag: 'future_flag', version: 'v2.6.4' }
      }
    ])
    const newIssues = checkConfigCompat(config, 'v2.7.0')
    expect(newIssues).toEqual([
      {
        level: 'error',
        code: 'flagUnknownStrict',
        params: { flag: 'future_flag', version: 'v2.7.0' }
      }
    ])
  })

  it('v2.7.0 旧 vpn_portal_config：client_cidr 报错，并提示缺失 wireguard_listen', () => {
    const issues = checkConfigCompat(
      { vpn_portal_config: { client_cidr: '10.144.0.0/16' } },
      'v2.7.0'
    )
    expect(issues.map((i) => i.code)).toEqual([
      'vpnClientCidrRemoved',
      'vpnWireguardListenRequired'
    ])
    expect(issues.every((i) => i.level === 'error')).toBe(true)
  })

  it('v2.7.0 新结构合法配置不产生问题', () => {
    const issues = checkConfigCompat(
      {
        vpn_portal_config: {
          enabled: true,
          wireguard_listen: '0.0.0.0:11010',
          clients: [{ name: 'alice', virtual_ip: '10.144.0.5/16', groups: [] }]
        }
      },
      'v2.7.0'
    )
    expect(issues).toEqual([])
  })

  it('旧内核缺失 client_cidr / wireguard_listen 均报错；新结构字段仅警告', () => {
    const missing = checkConfigCompat(
      { vpn_portal_config: { wireguard_listen: '0.0.0.0:11010' } },
      'v2.6.4'
    )
    expect(missing).toEqual([
      { level: 'error', code: 'vpnClientCidrRequired', params: { version: 'v2.6.4' } }
    ])
    const missingListen = checkConfigCompat(
      { vpn_portal_config: { client_cidr: '10.144.0.0/16' } },
      'v2.6.4'
    )
    expect(missingListen).toEqual([
      { level: 'error', code: 'vpnWireguardListenRequired', params: { version: 'v2.6.4' } }
    ])
    const mixed = checkConfigCompat(
      {
        vpn_portal_config: {
          client_cidr: '10.144.0.0/16',
          wireguard_listen: '0.0.0.0:11010',
          clients: []
        }
      },
      'v2.6.4'
    )
    expect(mixed.every((i) => i.level === 'warning')).toBe(true)
    expect(mixed[0].code).toBe('vpnFieldIgnored')
  })

  it('v2.7.0 客户端缺少 name / virtual_ip 时报错并给出字段路径', () => {
    const issues = checkConfigCompat(
      {
        vpn_portal_config: {
          wireguard_listen: '0.0.0.0:11010',
          clients: [{ groups: [] }, { name: 'bob', virtual_ip: '' }]
        }
      },
      'v2.7.0'
    )
    expect(issues).toEqual([
      {
        level: 'error',
        code: 'vpnFieldRequired',
        params: { field: 'vpn_portal_config.clients[0].name', version: 'v2.7.0' }
      },
      {
        level: 'error',
        code: 'vpnFieldRequired',
        params: { field: 'vpn_portal_config.clients[0].virtual_ip', version: 'v2.7.0' }
      },
      {
        level: 'error',
        code: 'vpnFieldRequired',
        params: { field: 'vpn_portal_config.clients[1].virtual_ip', version: 'v2.7.0' }
      }
    ])
  })

  it('顶层字段早于引入版本：给出 warning（不阻断）', () => {
    const issues = checkConfigCompat(
      {
        secure_mode: { enabled: true },
        ipv6_public_addr_auto: true,
        tcp_stun_servers: ['stun.example.com'],
        peer: [{ uri: 'tcp://a:1', peer_public_key: 'PK' }]
      },
      'v2.4.5'
    )
    const fields = issues.map((i) => i.params?.field)
    expect(fields).toEqual(
      expect.arrayContaining([
        'secure_mode',
        'ipv6_public_addr_auto',
        'tcp_stun_servers',
        'peer.peer_public_key'
      ])
    )
    expect(issues.every((i) => i.level === 'warning')).toBe(true)
  })

  it('rpc_portal 自 v2.5.0 起配置文件不再生效：提示由 CLI 传入，v2.4.5 不提示', () => {
    const config = { rpc_portal: '0.0.0.0:15888' }
    expect(checkConfigCompat(config, 'v2.4.5')).toEqual([])
    expect(checkConfigCompat(config, 'v2.5.0')).toEqual([
      {
        level: 'warning',
        code: 'rpcPortalCliOnly',
        params: { since: 'v2.5.0', version: 'v2.5.0' }
      }
    ])
  })

  it('超出已知版本区间：跳过 VPN 结构键级校验，避免误拦未来版本', () => {
    const issues = checkConfigCompat({ vpn_portal_config: { future_field: true } }, 'v2.8.0')
    expect(issues).toEqual([])
  })

  it('错误排在警告之前', () => {
    const issues = checkConfigCompat(
      {
        vpn_portal_config: { client_cidr: '10.0.0.0/8' },
        flags: { unknown_key: true }
      },
      'v2.7.0'
    )
    expect(issues[0].level).toBe('error')
  })
})

describe('kernelCompatUtil / v2.7.2 DERP 与端口转发备注', () => {
  const derpConfig = (overrides: Record<string, unknown> = {}) => ({
    network_identity: { network_name: 'private-mesh', network_secret: 'MeshSecret123456' },
    peer: [{ uri: 'derp://example.org:443' }],
    ...overrides
  })

  it('DERP 对端：v2.7.1 及更早报错，v2.7.2 合法配置放行', () => {
    expect(checkConfigCompat(derpConfig(), 'v2.7.1')).toEqual([
      {
        level: 'error',
        code: 'derpNeedsVersion',
        params: { since: 'v2.7.2', version: 'v2.7.1' }
      }
    ])
    expect(checkConfigCompat(derpConfig(), 'v2.7.2')).toEqual([])
    // 含中文密钥按 UTF-8 字节计数：5 个汉字（15 字节）+ 数字 1 = 16 字节，两类字符
    expect(
      checkConfigCompat(
        derpConfig({
          network_identity: { network_name: 'private-mesh', network_secret: '网络密码长1' }
        }),
        'v2.7.2'
      )
    ).toEqual([])
  })

  it('DERP 网络名称：长度 3–64 且不能是保留名', () => {
    expect(
      checkConfigCompat(
        derpConfig({
          network_identity: { network_name: 'ab', network_secret: 'MeshSecret123456' }
        }),
        'v2.7.2'
      )
    ).toEqual([{ level: 'error', code: 'derpNetworkNameLength', params: { version: 'v2.7.2' } }])
    expect(
      checkConfigCompat(
        derpConfig({
          network_identity: { network_name: ' Mesh ', network_secret: 'MeshSecret123456' }
        }),
        'v2.7.2'
      )
    ).toEqual([{ level: 'error', code: 'derpNetworkNameReserved', params: { version: 'v2.7.2' } }])
  })

  it('DERP 安全模式与密钥校验', () => {
    expect(
      checkConfigCompat(derpConfig({ secure_mode: { enabled: false } }), 'v2.7.2')
    ).toContainEqual({
      level: 'error',
      code: 'derpSecureModeDisabled',
      params: { version: 'v2.7.2' }
    })
    expect(
      checkConfigCompat(
        derpConfig({
          network_identity: { network_name: 'private-mesh' },
          secure_mode: { enabled: true }
        }),
        'v2.7.2'
      )
    ).toEqual([
      { level: 'error', code: 'derpCredentialUnsupported', params: { version: 'v2.7.2' } }
    ])
    expect(
      checkConfigCompat(
        derpConfig({ network_identity: { network_name: 'private-mesh' } }),
        'v2.7.2'
      )
    ).toEqual([{ level: 'error', code: 'derpSecretRequired', params: { version: 'v2.7.2' } }])
    expect(
      checkConfigCompat(
        derpConfig({
          network_identity: { network_name: 'private-mesh', network_secret: 'Short1' }
        }),
        'v2.7.2'
      )
    ).toEqual([
      { level: 'error', code: 'derpSecretTooShort', params: { min: 16, version: 'v2.7.2' } }
    ])
    expect(
      checkConfigCompat(
        derpConfig({
          network_identity: { network_name: 'private-mesh', network_secret: 'abcdefghijklmnop' }
        }),
        'v2.7.2'
      )
    ).toEqual([{ level: 'error', code: 'derpSecretClasses', params: { version: 'v2.7.2' } }])
  })

  it('端口转发备注：旧内核提示忽略，v2.7.2 放行', () => {
    const config = {
      port_forward: [
        { proto: 'tcp', bind_addr: '0.0.0.0:18080', dst_addr: '10.0.0.2:80', comment: '管理页面' }
      ]
    }
    expect(checkConfigCompat(config, 'v2.7.1')).toEqual([
      {
        level: 'warning',
        code: 'portForwardCommentNeedsVersion',
        params: { since: 'v2.7.2', version: 'v2.7.1' }
      }
    ])
    expect(checkConfigCompat(config, 'v2.7.2')).toEqual([])
  })
})
