import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'

// 末站的里程比轨道长，车开到头取位置就会抛错。资料里的里程取两位小数，截小交路时取两次，会多出 1 cm。

const DATA = new URL('../../data/', import.meta.url)
const cities = readdirSync(DATA).filter((name) => existsSync(new URL(`${name}/network.json`, DATA)))

test('扫到的城市里有上海和已经开城的深圳、广州', () => {
  for (const city of ['shanghai', 'shenzhen', 'guangzhou']) assert.ok(cities.includes(city), city)
})

for (const city of cities) test(`${city}：每条交路的末站不超过轨道长度，开到末站取得到位置`, () => {
  const network = JSON.parse(readFileSync(new URL(`${city}/network.json`, DATA), 'utf8')) as ShanghaiNetwork, routes = createShanghaiRoutes(network)
  assert.ok(network.routes.length > 0)
  const over = network.routes.flatMap(({ id, loop, lengthM, stops }) => {
    const last = stops.at(-1) ?? assert.fail(`${id} 没有站`)
    // 环线没有末端，里程绕回头一站
    if (loop) return []
    let isReached = true
    try { routes.route(id).poseAt(last.m) } catch { isReached = false }
    return last.m <= lengthM && isReached ? [] : [`${id} 末站 ${last.m}，轨道 ${lengthM}${isReached ? '' : '，取位置抛错'}`]
  })
  assert.deepEqual(over, [])
})
