import { describe, expect, it } from 'vitest'
import { isFnosGatewayPath } from '@/shared/lib/deployment'

describe('isFnosGatewayPath', () => {
  it('命中 fnOS 统一网关前缀', () => {
    expect(isFnosGatewayPath('/app/lighttier/')).toBe(true)
    expect(isFnosGatewayPath('/app/lighttier')).toBe(true)
    expect(isFnosGatewayPath('/app/lighttier/config')).toBe(true)
  })

  it('不误判根路径、自定义子路径与相似前缀', () => {
    expect(isFnosGatewayPath('/')).toBe(false)
    expect(isFnosGatewayPath('/lighttier/')).toBe(false)
    expect(isFnosGatewayPath('/app/lighttierx/')).toBe(false)
    expect(isFnosGatewayPath('/app/lighttier-other/')).toBe(false)
  })
})
