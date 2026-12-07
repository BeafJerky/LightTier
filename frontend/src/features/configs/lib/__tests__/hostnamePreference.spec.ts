import { describe, expect, it } from 'vitest'
import {
  applyHostnameToToml,
  decideImportHostname
} from '@/features/configs/lib/hostnamePreference'

describe('decideImportHostname', () => {
  it('未设置本机名时不干预导入文件', () => {
    expect(decideImportHostname('', 'file-a')).toBe('none')
    expect(decideImportHostname('  ', '')).toBe('none')
  })

  it('本机名已设置且文件 hostname 为空时直接填充', () => {
    expect(decideImportHostname('home', '')).toBe('fill')
    expect(decideImportHostname('home', '   ')).toBe('fill')
  })

  it('本机名已设置且文件带 hostname 时询问', () => {
    expect(decideImportHostname('home', 'office')).toBe('ask')
    expect(decideImportHostname('home', 'home')).toBe('ask')
  })
})

describe('applyHostnameToToml', () => {
  it('替换已有的顶层 hostname 行并保留其余内容', () => {
    const input = 'instance_id = "x"\nhostname = "old"\ndhcp = true\n'
    expect(applyHostnameToToml(input, 'home')).toBe(
      'instance_id = "x"\nhostname = "home"\ndhcp = true\n'
    )
  })

  it('保留行尾注释', () => {
    const input = 'hostname = "old" # 设备名\ndhcp = true\n'
    expect(applyHostnameToToml(input, 'home')).toBe('hostname = "home" # 设备名\ndhcp = true\n')
  })

  it('没有 hostname 行时在文件开头补一行（保持顶层语义）', () => {
    const input = '\n[network]\ndhcp = true\n'
    expect(applyHostnameToToml(input, 'home')).toBe('hostname = "home"\n\n[network]\ndhcp = true\n')
  })

  it('转义引号与反斜杠', () => {
    expect(applyHostnameToToml('hostname = "x"\n', 'a"b\\c')).toBe('hostname = "a\\"b\\\\c"\n')
  })

  it('只替换第一处 hostname 行', () => {
    const input = 'hostname = "a"\n[secure_mode]\nhostname = "b"\n'
    expect(applyHostnameToToml(input, 'home')).toBe(
      'hostname = "home"\n[secure_mode]\nhostname = "b"\n'
    )
  })
})
