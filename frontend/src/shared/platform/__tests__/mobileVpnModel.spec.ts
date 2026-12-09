import { describe, expect, it } from 'vitest'
import {
  normalizeVpnTarget,
  parseMemberError,
  pickReconcileMembers,
  vpnTargetsEqual
} from '../mobileVpnModel'

describe('mobileVpnModel', () => {
  it('normalizeVpnTarget 排序并折叠空 dns', () => {
    const target = normalizeVpnTarget({
      instance_ids: ['b', 'a'],
      addresses: ['10.0.0.2/24', '10.0.0.1/24'],
      routes: ['10.1.0.0/24', '10.0.0.0/24'],
      dns: null
    })
    expect(target.instanceIds).toEqual(['a', 'b'])
    expect(target.addresses).toEqual(['10.0.0.1/24', '10.0.0.2/24'])
    expect(target.routes).toEqual(['10.0.0.0/24', '10.1.0.0/24'])
    expect(target.dns).toBeUndefined()
  })

  it('vpnTargetsEqual 对成员/地址/路由/DNS 任一差异敏感', () => {
    const base = normalizeVpnTarget({
      instance_ids: ['a'],
      addresses: ['10.0.0.1/24'],
      routes: [],
      dns: '100.100.100.101'
    })
    expect(vpnTargetsEqual(base, { ...base })).toBe(true)
    expect(vpnTargetsEqual(base, { ...base, instanceIds: ['a', 'b'] })).toBe(false)
    expect(vpnTargetsEqual(base, { ...base, addresses: ['10.0.0.9/24'] })).toBe(false)
    expect(vpnTargetsEqual(base, { ...base, routes: ['10.9.0.0/24'] })).toBe(false)
    expect(vpnTargetsEqual(base, { ...base, dns: undefined })).toBe(false)
    expect(vpnTargetsEqual(null, base)).toBe(false)
  })

  it('pickReconcileMembers 分离可挂载/等待/失败并忽略 no_tun', () => {
    const result = pickReconcileMembers([
      {
        instance_id: 'a',
        config_file: 'a.toml',
        running: true,
        virtual_ipv4: '10.0.0.1/24',
        no_tun: false,
        error_msg: null
      },
      {
        instance_id: 'b',
        config_file: 'b.toml',
        running: true,
        virtual_ipv4: null,
        no_tun: false,
        error_msg: null
      },
      {
        instance_id: 'c',
        config_file: 'c.toml',
        // 启动失败的实例在管理器中就是 Stopped：仍须按 error_msg 报失败
        running: false,
        virtual_ipv4: null,
        no_tun: false,
        error_msg: 'listen failed'
      },
      {
        instance_id: 'd',
        config_file: 'd.toml',
        running: true,
        virtual_ipv4: '10.0.0.4/24',
        no_tun: true,
        error_msg: null
      },
      {
        instance_id: 'e',
        config_file: null,
        running: true,
        virtual_ipv4: '10.0.0.5/24',
        no_tun: false,
        error_msg: null
      },
      {
        instance_id: 'f',
        config_file: 'f.toml',
        running: false,
        virtual_ipv4: null,
        no_tun: false,
        error_msg: null
      }
    ])
    expect(result.usable).toEqual(['a'])
    expect(result.waiting).toEqual(['b'])
    // c 是已停止的失败实例：必须报失败而不是被当成“未运行”丢弃
    expect(result.failed).toEqual([{ id: 'c', error: 'listen failed' }])
    expect(result.waiting).not.toContain('f')
  })
})

describe('parseMemberError', () => {
  it('解析共享 TUN 网段重叠错误', () => {
    expect(
      parseMemberError(
        'shared virtual NIC destination 192.168.5.0/24 overlaps member 9c91a684-e467-4ce8-a235-b21905b1608e destination 192.168.5.27'
      )
    ).toEqual({
      kind: 'overlap',
      cidr: '192.168.5.0/24',
      otherInstanceId: '9c91a684-e467-4ce8-a235-b21905b1608e'
    })
  })

  it('其他错误回退为 other', () => {
    expect(parseMemberError('failed to listen: permission denied')).toEqual({ kind: 'other' })
  })
})
