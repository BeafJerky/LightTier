import { describe, expect, it } from 'vitest'
import {
  buildWebCoreArgs,
  buildWebServiceArgsString,
  isValidWebHostname,
  isValidWebMachineId,
  normalizeWebHostname,
  normalizeWebMachineId,
  quoteServiceArg
} from '../webConfigIdentity'

describe('Web 配置设备标识', () => {
  it('未设置时不追加任何标识参数', () => {
    expect(buildWebCoreArgs('udp://web.example.com:11010/alice')).toEqual([
      '--config-server',
      'udp://web.example.com:11010/alice'
    ])
    expect(buildWebCoreArgs('udp://web.example.com:11010/alice', {})).toEqual([
      '--config-server',
      'udp://web.example.com:11010/alice'
    ])
  })

  it('按需追加 --hostname 与 --machine-id（去首尾空白）', () => {
    expect(
      buildWebCoreArgs('udp://web.example.com:11010/alice', {
        hostname: '  home-nas  ',
        machineId: ' 6f1c8e3a-0000-4000-8000-000000000000 '
      })
    ).toEqual([
      '--config-server',
      'udp://web.example.com:11010/alice',
      '--hostname',
      'home-nas',
      '--machine-id',
      '6f1c8e3a-0000-4000-8000-000000000000'
    ])
  })

  it('空白值视为未设置', () => {
    expect(buildWebCoreArgs('udp://h:1/u', { hostname: '   ', machineId: '\t' })).toEqual([
      '--config-server',
      'udp://h:1/u'
    ])
  })

  it('hostname 允许 Unicode 与空格，但拒绝超长、引号与控制字符', () => {
    expect(isValidWebHostname('家庭 NAS')).toBe(true)
    expect(isValidWebHostname('x'.repeat(64))).toBe(true)
    expect(isValidWebHostname('x'.repeat(65))).toBe(false)
    expect(isValidWebHostname('bad"name')).toBe(false)
    expect(isValidWebHostname('bad\nname')).toBe(false)
    expect(isValidWebHostname('bad\\name')).toBe(false)
    expect(isValidWebHostname('-bad')).toBe(false)
  })

  it('machineId 仅接受字母数字与 . _ : -', () => {
    expect(isValidWebMachineId('6f1c8e3a-0000-4000-8000-000000000000')).toBe(true)
    expect(isValidWebMachineId('abc_123:xyz.1')).toBe(true)
    expect(isValidWebMachineId('bad id')).toBe(false)
    expect(isValidWebMachineId('x'.repeat(65))).toBe(false)
    expect(isValidWebMachineId('bad/id')).toBe(false)
  })

  it('归一化：空串与未设置都返回 undefined', () => {
    expect(normalizeWebHostname('  home-nas ')).toBe('home-nas')
    expect(normalizeWebHostname('  ')).toBeUndefined()
    expect(normalizeWebHostname(undefined)).toBeUndefined()
    expect(normalizeWebMachineId(' mid-1 ')).toBe('mid-1')
    expect(normalizeWebMachineId('')).toBeUndefined()
  })

  it('服务参数串按需为含空格的值加引号', () => {
    expect(quoteServiceArg('--config-server')).toBe('--config-server')
    expect(quoteServiceArg('家庭 NAS')).toBe('"家庭 NAS"')
    expect(
      buildWebServiceArgsString(['--config-server', 'udp://h:1/u', '--hostname', '家庭 NAS'])
    ).toBe('--config-server udp://h:1/u --hostname "家庭 NAS"')
  })
})
