import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { after, test } from 'node:test'
import { BEIJING } from '../../src/line/cities/beijing.ts'
import { SHENZHEN } from '../../src/line/cities/shenzhen.ts'
import { openEntry } from '../../src/line/city-entry.ts'
import { resetCity } from '../../src/line/city-facts.ts'
import { cabProblems } from '../../src/line/metro-cabs-check.ts'
import { autoLevelOf, levelName, lineCabOf, routeNoteOf, wayOf, wayTitle } from '../../src/line/metro-cabs.ts'
import { fleetOf } from '../../src/line/metro-fleet.ts'
import { dutyLines } from '../../src/line/metro-practice.ts'
import { wayLine } from '../../src/ui/metro-auto.ts'

// 小交路的一句说明，和没有查到自动化等级的线：画面怎么写、怎么开。
const read = async (url: string): Promise<unknown> => JSON.parse(await readFile(new URL(url), 'utf8'))
type Network = Parameters<typeof cabProblems>[1] & { readonly routes: readonly { readonly id: string; readonly line: string }[] }
const networkOf = async (city: string): Promise<Network> => await read(new URL(`../../data/${city}/network.json`, import.meta.url).href) as Network
after(() => resetCity())

test('深圳：只有推定的和写了出处年份的小交路才有一句说明，两个方向一样', async () => {
  resetCity()
  await openEntry(SHENZHEN, read)
  const said = (await networkOf('shenzhen')).routes.flatMap(({ id, line }) => { const note = routeNoteOf(id); return note ? [[line, note.value, levelName(note.level)]] : [] })
  const old = ['3', '2018 年的资料，现在还开不开没查到', '推定'], notice = '2026 年 9 月运营公告写的三种交路之一，地图上也有'
  assert.deepEqual(said.filter(([line]) => line === '3'), [old, old, old, old])
  assert.deepEqual(said.filter(([line]) => line !== '3').map(([line, value]) => [line, value]).sort(), [['2', notice], ['2', notice], ['8', notice], ['8', notice]])
})

test('没有查到等级的三条线：不说是几级，照有司机的开，不进值守名单', async () => {
  for (const [entry, lines] of [[SHENZHEN, ['6b']], [BEIJING, ['11', '13']]] as const) {
    resetCity()
    await openEntry(entry, read)
    const network = await networkOf(entry.id)
    assert.deepEqual(network.lines.map(({ id }) => id).filter((id) => lineCabOf(id).way.value === 'unknown').sort(), [...lines])
    for (const line of lines) {
      const { way } = lineCabOf(line), route = network.routes.find((own) => own.line === line) ?? assert.fail(line)
      assert.equal(way.level, 'unknown', line)
      assert.ok(!way.sources.includes('design') && way.note?.endsWith('先按有司机开'), line)
      assert.equal(wayTitle(way.value), '自动化等级没有查到，先按有司机开')
      assert.match(wayLine(line, fleetOf(route.id)), / · 自动化等级没有查到，先按有司机开$/)
      assert.equal(autoLevelOf(line), 'GoA2')
      assert.deepEqual([wayOf('unknown').steps, wayOf('unknown').who], [wayOf('GoA2').steps, wayOf('GoA2').who])
      assert.ok(!dutyLines().some(({ ride }) => ride.line === line), line)
    }
  }
})

test('核对会挡住：值写未知、等级却写推定的，和没有来源的交路说明', async () => {
  const raw = await read(new URL('../../data/shenzhen/metro-cabs.json', import.meta.url).href) as { lines: Record<string, { way: { level: string; sources: string[] } }>; routes: Record<string, { sources: string[] }> }, network = await networkOf('shenzhen')
  const spoil = (change: (own: typeof raw) => void): string[] => { const own = structuredClone(raw); change(own); return cabProblems(own, network, new Map()) }
  assert.deepEqual(spoil(() => undefined), [])
  assert.ok(spoil(({ lines }) => { const way = lines['6b']?.way ?? assert.fail(); way.level = 'inferred'; way.sources.push('design') }).some((said) => said.includes('没有查到等级')))
  assert.ok(spoil(({ routes }) => { (routes['3-huaxin-to-shuanglong'] ?? assert.fail()).sources = [] }).some((said) => said.includes('的说明 没有来源')))
})
