import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { roamingOf, separateInfoOf } from '../../src/app/atlas-lines.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'

// 哪些线能坐车漫游，哪些只看资料。数据包已由 data:check 校验
const network = JSON.parse(readFileSync(new URL('../../data/shanghai/network.json', import.meta.url), 'utf8')) as ShanghaiNetwork
const routes = createShanghaiRoutes(network), roaming = roamingOf(network)

test('能漫游的是 19 条线、44 条交路、523 站次；磁浮不在里面', () => {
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

test('磁浮单列：两端、能换的线、长度、高低和资料提示都来自数据', () => {
  const infos = separateInfoOf(network, routes), [maglev] = infos
  assert.ok(maglev && infos.length === 1)
  assert.equal(maglev.name, '磁浮线')
  assert.deepEqual(maglev.ends.map(({ name }) => name), ['龙阳路', '浦东1号2号航站楼'])
  assert.deepEqual(maglev.ends.map(({ lines }) => lines), [['2 号线', '7 号线', '16 号线', '18 号线'], ['2 号线']])
  assert.ok(Math.abs(maglev.betweenM - 29_061.3) < 0.1, `${maglev.betweenM}`)
  assert.ok(maglev.structures.length > 0 && Math.abs(maglev.structures.reduce((sum, { lengthM }) => sum + lengthM, 0) - 29_863.8) < 0.1)
  assert.deepEqual(maglev.notes, ['有 5757.7 m 没有折点，按直线走'])
})
