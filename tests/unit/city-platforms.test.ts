import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isPlatform, platformSide, type PlatformEdge } from '../../tools/city-platforms.ts'

const edge = (side: PlatformEdge['side'], m: number, tags: PlatformEdge['tags'], n = 13): PlatformEdge => ({ id: `${side}${m}`, side, m, n, tags })
const PLATFORM = { railway: 'platform', public_transport: 'platform' }, TRACK = { railway: 'subway', tunnel: 'yes' }, ROAD = { highway: 'secondary', name: '新港西路' }

test('轨道、道路不能当站台', () => {
  for (const tags of [TRACK, { railway: 'rail' }, { railway: 'light_rail' }, { railway: 'tram' }, ROAD, { highway: 'platform', public_transport: 'platform' }, { highway: 'bus_stop', public_transport: 'platform' }, {}]) assert.equal(isPlatform(tags), false, JSON.stringify(tags))
  for (const tags of [PLATFORM, { railway: 'platform' }, { railway: 'platform_edge' }, { public_transport: 'platform' }, { railway: 'subway', public_transport: 'platform', area: 'yes' }]) assert.equal(isPlatform(tags), true, JSON.stringify(tags))
  // 合肥 2 号线：对面那股道离 3.9 米，旁边没有画站台
  assert.equal(platformSide([edge('left', 0, TRACK), edge('left', 3.9, TRACK)]), null)
  assert.equal(platformSide([edge('left', 0.8, ROAD)]), null)
})

test('自己这股道离 0 米，算左算右都不影响旁边的站台', () => {
  for (const side of ['left', 'right', '跨轨'] as const) assert.equal(platformSide([edge(side, 0, TRACK), edge('left', 1.5, PLATFORM)])?.side, 'left')
})

test('两侧都有站台、碰到太少、离得太远、还在建的都不取', () => {
  assert.equal(platformSide([edge('left', 1.5, PLATFORM), edge('right', 5.9, PLATFORM)]), null)
  assert.equal(platformSide([edge('left', 1.5, PLATFORM), edge('right', 6.1, PLATFORM)])?.side, 'left')
  assert.equal(platformSide([edge('left', 1.5, PLATFORM, 7)]), null)
  assert.equal(platformSide([edge('left', 4.1, PLATFORM)]), null)
  const building = { railway: 'construction', public_transport: 'platform' }
  assert.equal(platformSide([edge('left', 1.5, building)]), null)
  assert.equal(platformSide([edge('left', 1.5, PLATFORM), edge('right', 2, building)]), null)
})
