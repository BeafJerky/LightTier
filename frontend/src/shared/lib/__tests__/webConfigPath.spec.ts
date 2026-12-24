import { describe, expect, it } from 'vitest'
import { normalizeWebPath } from '@/shared/lib/webConfigPath'

describe('normalizeWebPath', () => {
  it('空值与根路径归一化为空', () => {
    expect(normalizeWebPath(undefined)).toBe('')
    expect(normalizeWebPath(null)).toBe('')
    expect(normalizeWebPath('')).toBe('')
    expect(normalizeWebPath('   ')).toBe('')
    expect(normalizeWebPath('/')).toBe('')
  })

  it('补前导斜杠并去掉尾部斜杠', () => {
    expect(normalizeWebPath('et')).toBe('/et')
    expect(normalizeWebPath('/et')).toBe('/et')
    expect(normalizeWebPath('/et/')).toBe('/et')
    expect(normalizeWebPath(' et/admin ')).toBe('/et/admin')
    expect(normalizeWebPath('/a/b_c-d.e~f')).toBe('/a/b_c-d.e~f')
  })

  it('拒绝空段、点段、空白与 URL 定界符', () => {
    for (const value of [
      '//et',
      '/et//x',
      '/et/../x',
      '/et/./x',
      '/et?x=1',
      '/et#x',
      '/et x',
      '/et%20x',
      '/中文',
      `/${'a'.repeat(257)}`
    ]) {
      expect(normalizeWebPath(value), value).toBeNull()
    }
  })
})
