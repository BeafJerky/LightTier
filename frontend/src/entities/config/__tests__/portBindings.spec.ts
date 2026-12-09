import { describe, expect, it } from 'vitest'
import { collectBindPorts, findPortConflicts } from '../portBindings'

describe('collectBindPorts', () => {
  it('提取 listeners / rpc_portal / socks5 / wg listen / port_forward', () => {
    const ports = collectBindPorts({
      listeners: ['tcp://0.0.0.0:11010', 'udp://0.0.0.0:11010', 'wg://0.0.0.0:11011'],
      rpc_portal: '15888',
      socks5_proxy: 'socks5://0.0.0.0:1080',
      vpn_portal_config: { wireguard_listen: '0.0.0.0:51820' },
      port_forward: [
        { bind_addr: '0.0.0.0:8080', dst_addr: '10.0.0.2:80', proto: 'tcp' },
        { bind_addr: '0.0.0.0:5353', dst_addr: '10.0.0.2:53', proto: 'udp' }
      ]
    })
    expect(ports).toContainEqual({ port: 11010, proto: 'tcp' })
    expect(ports).toContainEqual({ port: 11010, proto: 'udp' })
    expect(ports).toContainEqual({ port: 11011, proto: 'udp' })
    expect(ports).toContainEqual({ port: 15888, proto: 'tcp' })
    expect(ports).toContainEqual({ port: 1080, proto: 'tcp' })
    expect(ports).toContainEqual({ port: 51820, proto: 'udp' })
    expect(ports).toContainEqual({ port: 8080, proto: 'tcp' })
    expect(ports).toContainEqual({ port: 5353, proto: 'udp' })
  })

  it('忽略无效项与 mapped_listeners，并按端口+协议去重', () => {
    const ports = collectBindPorts({
      listeners: ['tcp://0.0.0.0:9000', 'tcp://0.0.0.0:9000', 'not-a-url'],
      mapped_listeners: ['tcp://203.0.113.10:9000'],
      rpc_portal: '',
      port_forward: [{ bind_addr: 'tcp://0.0.0.0:9000', dst_addr: '10.0.0.2:80', proto: 'tcp' }]
    })
    expect(ports).toEqual([{ port: 9000, proto: 'tcp' }])
  })

  it('非对象或空配置返回空数组', () => {
    expect(collectBindPorts(null)).toEqual([])
    expect(collectBindPorts('x')).toEqual([])
    expect(collectBindPorts({})).toEqual([])
  })

  it('URL 无法解析时退回端口正则（兼容部分 Android WebView）', () => {
    const ports = collectBindPorts({
      listeners: ['tcp://bad host:39100', 'udp://also bad:39200']
    })
    expect(ports).toContainEqual({ port: 39100, proto: 'tcp' })
    expect(ports).toContainEqual({ port: 39200, proto: 'udp' })
  })
})

describe('findPortConflicts', () => {
  it('同端口同协议冲突，不同协议不冲突', () => {
    const conflicts = findPortConflicts(
      [
        { port: 11010, proto: 'tcp' },
        { port: 51820, proto: 'udp' }
      ],
      [
        { configFile: 'a.toml', ports: [{ port: 11010, proto: 'udp' }] },
        {
          configFile: 'b.toml',
          ports: [
            { port: 11010, proto: 'tcp' },
            { port: 51820, proto: 'udp' }
          ]
        }
      ]
    )
    expect(conflicts).toEqual([
      { port: 11010, conflictConfig: 'b.toml' },
      { port: 51820, conflictConfig: 'b.toml' }
    ])
  })

  it('同一配置重复端口只报一次', () => {
    const conflicts = findPortConflicts(
      [
        { port: 9000, proto: 'tcp' },
        { port: 9000, proto: 'tcp' }
      ],
      [{ configFile: 'a.toml', ports: [{ port: 9000, proto: 'tcp' }] }]
    )
    expect(conflicts).toHaveLength(1)
  })
})
