import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import type { Page } from 'playwright'
import { loadNetwork } from '../../src/line/city-network-load.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { TILE_M, tileKey } from '../../src/line/street-tiles-codec.ts'
import { START_REACH_M, type StreetIndex } from '../../src/line/street-tiles-load.ts'
import { begin, enterMetro, frames, pick } from './metro.app.ts'
import { arriveInCab, useSite } from './metro-rides.app.ts'

// 真实街道真的用上了没有。只数请求不算：预先下载也会要同样的文件。画布上的记号是读到、解开、楼已经摆出来的那几格，拿它和目录对。生产构建、真 Chrome。

const { visit, shoot } = useSite(4242, 'street-used')
const LONG = { timeout: 180_000 }
/** 镜头对着车身，不正好在车站中心，离边线这么近的格子有没有都行 */
const SLACK_M = 200
const read = (name: string): unknown => JSON.parse(readFileSync(new URL(`../../data/${name}.json`, import.meta.url), 'utf8'))
const TOLD = /没有读到，先画示意的/

interface Place { readonly name: string; readonly city: 'shanghai' | 'shenzhen'; readonly route: string; readonly station: string; readonly query: string; readonly choice?: Parameters<typeof pick>[1] }
const PLACES: readonly Place[] = [
  { name: '上海地面线，1 号线莘庄', city: 'shanghai', route: '1-xinzhuang-to-fujin-road', station: '1/xinzhuang', query: '', choice: { line: '1 号线', route: '莘庄 → 富锦路' } },
  { name: '上海高架线，3 号线虹口足球场', city: 'shanghai', route: '3-shanghai-south-railway-station-to-north-jiangyang-road', station: '3/hongkou-football-stadium', query: '?ride=3' },
  { name: '磁浮线，龙阳路', city: 'shanghai', route: '', station: '', query: '', choice: { line: '磁浮线', route: '龙阳路 → 浦东1号2号航站楼' } },
  { name: '深圳高架线，6 号线光明大街', city: 'shenzhen', route: '6-science-museum-to-songgang', station: '6/guangming-st', query: '?city=shenzhen&ride=6' },
]

/** 照目录算：一定要有的，和可以有的 */
async function listed({ city, route, station }: Place): Promise<{ readonly must: readonly string[]; readonly may: readonly string[] }> {
  const network = city === 'shanghai' ? await loadNetwork((url) => Promise.resolve(JSON.parse(readFileSync(new URL(url), 'utf8')))) : read(`${city}/network`) as ShanghaiNetwork
  const own = createShanghaiRoutes(network).route(route || (network.routes.find(({ line, name }) => line === network.lines.at(-1)?.id && /龙阳路.+浦东/.test(name.zh))?.id ?? assert.fail('磁浮的交路')))
  const { x, z } = own.poseAt(own.stop(station || (own.info.stops[0]?.station ?? '')).m), { tiles } = read(`${city}/streets/index`) as StreetIndex
  const within = (reachM: number) => tiles.filter(([i, j]) => Math.hypot(Math.max(i * TILE_M - x, 0, x - (i + 1) * TILE_M), Math.max(j * TILE_M - z, 0, z - (j + 1) * TILE_M)) <= reachM).map(([i, j]) => tileKey(i, j))
  return { must: within(START_REACH_M - SLACK_M), may: within(START_REACH_M + SLACK_M) }
}
const usedIn = async (page: Page): Promise<string[]> => (await page.locator('.metro canvas').first().getAttribute('data-tiles') ?? '').split(' ').filter(Boolean)
/** 读文件、解压是真的在等，摆楼要一帧一帧来 */
async function settle(page: Page, isDone: (used: readonly string[]) => boolean, most = 900): Promise<string[]> {
  let used = await usedIn(page)
  for (let i = 0; i < most && !isDone(used); i++) { await page.waitForTimeout(20); await frames(page, 2, 20); used = await usedIn(page) }
  return used
}
async function go(page: Page, { choice }: Place): Promise<void> {
  if (!choice) return arriveInCab(page)
  await enterMetro(page)
  await pick(page, choice)
  await page.getByRole('button', { name: /^手动驾驶/ }).first().click()
  await begin(page)
}

describe('真实街道用上了', { concurrency: 2 }, () => {
  for (const place of PLACES) test(`${place.name}：站边的格子都读到、解开、摆出来了，和目录对得上`, LONG, async (t) => {
    const { must, may } = await listed(place), { page, end } = await visit(place.query)
    assert.ok(must.length > 0, '目录里这一带没有格子，换个地方')
    await go(page, place)
    const used = await settle(page, (own) => must.every((key) => own.includes(key)))
    t.diagnostic(`用上 ${used.length} 格，目录里一定要有 ${must.length} 格`)
    await shoot(page, place.name)
    assert.ok(used.length > 0, '一格也没有用上')
    assert.deepEqual(must.filter((key) => !used.includes(key)), [], '目录里有、没用上')
    assert.deepEqual(used.filter((key) => !may.includes(key)), [], '用上的不是这一带的')
    await end()
  })

  const place = PLACES[1] ?? assert.fail('3 号线')
  test('格子都没有了：照样进得去，界面不说，控制台只留一条错', LONG, async () => {
    const told: string[] = [], { page } = await visit(place.query, { prepare: (own) => { own.on('console', (m) => { if (m.type() === 'error' && TOLD.test(m.text())) told.push(m.text()) }); return own.route('**/streets/tiles/*.bin', (route) => route.fulfill({ status: 404, body: '' })) } })
    await go(page, place)
    for (let i = 0; i < 300 && told.length === 0; i++) { await page.waitForTimeout(20); await frames(page, 1, 20) }
    await frames(page, 20)
    assert.equal(told.length, 1, told.join('\n'))
    assert.deepEqual(await usedIn(page), [])
    assert.equal(await page.locator('dialog[open]').count(), 0)
    assert.doesNotMatch(await page.locator('body').innerText(), TOLD)
    await page.context().close()
  })

  test('头两次断网、后来通了：不算失败，格子照样用上', LONG, async () => {
    const told: string[] = [], asked = new Map<string, number>(), { must } = await listed(place)
    const { page } = await visit(place.query, { prepare: (own) => { own.on('console', (m) => { if (TOLD.test(m.text())) told.push(m.text()) }); return own.route('**/streets/tiles/*.bin', (route) => {
      const url = route.request().url(), nth = (asked.get(url) ?? 0) + 1
      asked.set(url, nth)
      return nth <= 2 ? route.abort('connectionreset') : route.continue()
    }) } })
    await go(page, place)
    const used = await settle(page, (own) => must.every((key) => own.includes(key)))
    assert.deepEqual(must.filter((key) => !used.includes(key)), [])
    assert.deepEqual(told, [])
    await page.context().close()
  })
})
