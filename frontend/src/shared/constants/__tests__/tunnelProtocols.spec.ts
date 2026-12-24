import { describe, expect, it } from 'vitest'
import {
  DEFAULT_TUNNEL_PORTS,
  DERP_DEFAULT_PORT,
  PEER_TUNNEL_PROTOCOLS,
  TUNNEL_PROTOCOLS,
  defaultTunnelPort,
  isTunnelProtocol
} from '../tunnelProtocols'

describe('隧道协议元数据', () => {
  it('覆盖内核支持的全部常用隧道协议', () => {
    expect([...TUNNEL_PROTOCOLS]).toEqual(['tcp', 'udp', 'wg', 'quic', 'ws', 'wss'])
  })

  it('对端协议在白名单基础上包含 DERP，监听器白名单不包含', () => {
    expect([...PEER_TUNNEL_PROTOCOLS]).toEqual(['tcp', 'udp', 'wg', 'quic', 'ws', 'wss', 'derp'])
    expect(TUNNEL_PROTOCOLS).not.toContain('derp')
  })

  it('默认端口与内核 protocol_default_port 一致', () => {
    expect(DEFAULT_TUNNEL_PORTS).toEqual({
      tcp: 11010,
      udp: 11010,
      wg: 11011,
      quic: 11012,
      ws: 11011,
      wss: 11012
    })
    expect(defaultTunnelPort('WSS')).toBe(11012)
    expect(defaultTunnelPort('derp')).toBe(DERP_DEFAULT_PORT)
    expect(defaultTunnelPort('icmp')).toBeUndefined()
  })

  it('协议白名单判断大小写不敏感', () => {
    expect(isTunnelProtocol('quic')).toBe(true)
    expect(isTunnelProtocol('WS')).toBe(true)
    expect(isTunnelProtocol('derp')).toBe(false)
    expect(isTunnelProtocol('http')).toBe(false)
  })
})
