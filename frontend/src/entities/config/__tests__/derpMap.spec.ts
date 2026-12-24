import { describe, expect, it } from 'vitest'
import { isDerpPeerUri, mergeDerpPeers, normalizeDerpPeerKey, parseDerpMapText } from '../derpMap'

const map = (nodes: unknown[], extraRegion = '') =>
  `{"Regions":{"1":{"RegionID":1,"Nodes":${JSON.stringify(nodes)}}${extraRegion}}}`

describe('derpMap / 解析', () => {
  it('跳过 STUNOnly，DERPPort 缺省 443，保留自定义端口', () => {
    const result = parseDerpMapText(
      map([
        { RegionID: 1, HostName: 'skip.example', STUNOnly: true },
        { RegionID: 1, HostName: 'one.example', DERPPort: 0 },
        { RegionID: 1, HostName: 'two.example', DERPPort: 8443 }
      ])
    )
    expect(result).toEqual({
      ok: true,
      peers: ['derp://one.example:443', 'derp://two.example:8443']
    })
  })

  it('拒绝非法主机、节点 ID 不匹配与 InsecureForTests', () => {
    for (const nodes of [
      [{ RegionID: 1, HostName: 'bad/host' }],
      [{ RegionID: 2, HostName: 'one.example' }],
      [{ RegionID: 1, HostName: 'one.example', InsecureForTests: true }],
      [{ RegionID: 1, HostName: '-bad.example' }],
      [{ RegionID: 1, HostName: 'a..b' }]
    ]) {
      expect(parseDerpMapText(map(nodes))).toEqual({ ok: false, error: 'invalid_map' })
    }
  })

  it('空 map、无可用节点与非法 JSON', () => {
    expect(parseDerpMapText('{"Regions":{}}')).toEqual({ ok: false, error: 'no_nodes' })
    expect(parseDerpMapText('{}')).toEqual({ ok: false, error: 'invalid_map' })
    expect(parseDerpMapText('not json')).toEqual({ ok: false, error: 'invalid_map' })
    expect(parseDerpMapText(map([{ RegionID: 1, HostName: 'x.example', STUNOnly: true }]))).toEqual(
      { ok: false, error: 'no_nodes' }
    )
    expect(parseDerpMapText('{"Regions":{"0":{"RegionID":0,"Nodes":[]}}}')).toEqual({
      ok: false,
      error: 'invalid_map'
    })
  })

  it('限制 Region 与节点数量', () => {
    const nodes = Array.from({ length: 33 }, () => ({ RegionID: 1, HostName: 'a.example' }))
    expect(parseDerpMapText(map(nodes))).toEqual({ ok: false, error: 'invalid_map' })
  })
})

describe('derpMap / 对端归一化与去重', () => {
  it('识别 derp 对端', () => {
    expect(isDerpPeerUri('derp://relay.example')).toBe(true)
    expect(isDerpPeerUri(' DERP://relay.example:443 ')).toBe(true)
    expect(isDerpPeerUri('tcp://relay.example:11010')).toBe(false)
    expect(isDerpPeerUri(undefined)).toBe(false)
  })

  it('去重键归一化大小写与默认端口', () => {
    expect(normalizeDerpPeerKey('DERP://Relay.Example')).toBe('derp://relay.example:443')
    expect(normalizeDerpPeerKey('derp://relay.example:8443/')).toBe('derp://relay.example:8443')
    expect(normalizeDerpPeerKey('TCP://Host:11010')).toBe('tcp://host:11010')
  })

  it('合并时跳过已有节点并统计重复项', () => {
    const result = mergeDerpPeers(
      ['derp://one.example:443', 'tcp://198.51.100.1:11010'],
      ['derp://ONE.example', 'derp://two.example:8443', 'derp://two.example:8443']
    )
    expect(result).toEqual({
      toAdd: ['derp://two.example:8443'],
      added: 1,
      skipped: 2
    })
  })
})
