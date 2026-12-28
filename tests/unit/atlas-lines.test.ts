import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { roamingOf } from '../../src/app/atlas-lines.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { open } from './maglev.shared.ts'

// 哪些线能坐车漫游。数据包已由 data:check 校验
const network = JSON.parse(readFileSync(new URL('../../data/shanghai/network.json', import.meta.url), 'utf8')) as ShanghaiNetwork
const routes = createShanghaiRoutes(network), roaming = roamingOf(network)

test('线网包里是 19 条线、44 条交路、523 站次；磁浮单列', () => {
  assert.equal(roaming.lines.length, 19)
  assert.equal(roaming.routes.length, 44)
  assert.equal(roaming.lines.reduce((sum, { stations }) => sum + stations.length, 0), 523)
  assert.ok(roaming.lines.every(({ mode }) => mode !== 'maglev') && roaming.routes.every(({ line }) => line !== 'maglev'))
  assert.equal(roaming.has('maglev'), false)
  for (const { id } of network.lines) assert.ok(roaming.has(id) && roaming.routes.some(({ line }) => line === id), id)
})

test('在龙阳路和机场换线，只给能漫游的线', () => {
  const linesAt = (station: string) => [...new Set(roaming.transfersAt(routes, station).map(({ line }) => line))].sort()
  assert.ok(routes.transfersAt('2/longyang-road').some(({ line }) => line === 'maglev'), '原始数据里仍查得到磁浮')
  assert.deepEqual(linesAt('2/longyang-road'), ['16', '18', '2', '7'])
  assert.deepEqual(linesAt('2/pudong-airport-terminal-1-and-2'), ['2'])
})

test('加开磁浮以后能坐着漫游，两座站的换乘也列得出来；原来 19 条线的不变', () => {
  const all = roamingOf(open)
  assert.deepEqual([all.lines.length, all.routes.length, all.has('maglev')], [20, 46, true])
  const linesAt = (station: string) => [...new Set(all.transfersAt(routes, station).map(({ line }) => line))].sort()
  assert.deepEqual(linesAt('maglev/longyang-road'), ['16', '18', '2', '7', 'maglev'])
  assert.deepEqual(linesAt('2/pudong-airport-terminal-1-and-2'), ['2', 'maglev'])
  assert.deepEqual(all.lines.slice(0, 19), roaming.lines)
})
