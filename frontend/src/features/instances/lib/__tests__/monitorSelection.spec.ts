import { describe, expect, it } from 'vitest'
import { resolveAndroidMonitorTarget, resolveMonitorTarget } from '../monitorSelection'

const home = { configFileName: 'home', fileName: 'home.toml' }
const office = { configFileName: 'office', fileName: 'office.toml' }
const runningOffice = { ...office, pid: 123, rpcPortal: '127.0.0.1:15888' }

describe('resolveMonitorTarget', () => {
  it('显式深链命中已停止配置时展示该配置，并不回退到运行实例', () => {
    expect(resolveMonitorTarget([home, office], [runningOffice], 'home', 'office', true)).toEqual(
      home
    )
  })

  it('显式深链命中运行配置时补齐运行态字段', () => {
    expect(resolveMonitorTarget([home, office], [runningOffice], 'office', '', false)).toEqual(
      runningOffice
    )
  })

  it('宽屏无显式目标时优先上次运行配置，其次首个运行配置', () => {
    expect(resolveMonitorTarget([home, office], [runningOffice], '', 'office', true)).toEqual(
      runningOffice
    )
    expect(resolveMonitorTarget([home, office], [runningOffice], '', 'home', true)).toEqual(
      runningOffice
    )
  })

  it('窄屏无显式目标时保持清单视图', () => {
    expect(
      resolveMonitorTarget([home, office], [runningOffice], '', 'office', false)
    ).toBeUndefined()
  })
})

const running = [{ configFileName: 'a.toml' }, { configFileName: 'b.toml' }] as any[]

describe('resolveAndroidMonitorTarget', () => {
  it('优先 ?name=', () => {
    expect(resolveAndroidMonitorTarget(running, 'b.toml', 'a.toml')?.configFileName).toBe('b.toml')
  })
  it('其次上次选中', () => {
    expect(resolveAndroidMonitorTarget(running, '', 'b.toml')?.configFileName).toBe('b.toml')
  })
  it('最后回退首个运行实例', () => {
    expect(resolveAndroidMonitorTarget(running, '', '')?.configFileName).toBe('a.toml')
  })
  it('无运行实例返回 undefined', () => {
    expect(resolveAndroidMonitorTarget([], 'a.toml', 'a.toml')).toBeUndefined()
  })
  it('?name= 未命中运行实例时回退到上次选中的运行实例', () => {
    expect(resolveAndroidMonitorTarget(running, 'stopped.toml', 'b.toml')?.configFileName).toBe(
      'b.toml'
    )
  })
  it('?name= 指向已停止配置时落到运行实例（与桌面 resolveMonitorTarget 分叉）', () => {
    // Android：目标必须运行中，深链指向已停止配置时改选另一个运行实例
    expect(resolveAndroidMonitorTarget([runningOffice], 'home', '')?.configFileName).toBe('office')
    // 桌面：深链允许停留在已停止配置的详情（展示未运行状态）
    expect(resolveMonitorTarget([home, office], [runningOffice], 'home', '', true)).toEqual(home)
  })
})
