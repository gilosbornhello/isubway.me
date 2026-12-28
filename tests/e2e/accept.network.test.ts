import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import type { Page } from 'playwright'
import { begin, enterMetro, frames, look, pick, pilot } from './metro.app.ts'
import { click, useSite } from './metro-rides.app.ts'

// docs/05 第 3.4、3.5 节：正式页面上写的，和 data/shanghai 的原始文件逐条对。
// 这里自己读 JSON、自己查，不借 src 里的查法，免得两边错成一样。

interface Named { readonly id: string; readonly name: { readonly zh: string } }
interface Route { readonly id: string; readonly line: string; readonly loop: 'inner' | 'outer' | null; readonly opposite: string; readonly lengthM: number; readonly stops: readonly { readonly station: string; readonly m: number }[] }
interface Rule { readonly side: 'left' | 'right' | 'both' | null; readonly level: string; readonly routes: readonly string[]; readonly stations: readonly string[]; readonly services?: readonly string[] }
interface Fact { readonly value: string | number; readonly level: string }
type LimitRow = readonly [toM: number, kmh: number, radiusM: number | null, source?: string]
const read = (name: string): unknown => JSON.parse(readFileSync(new URL(`../../data/shanghai/${name}.json`, import.meta.url), 'utf8'))
// 原始文件的形状由各自的单元用例核对，这里只取要比的几项
const map = read('network') as { readonly lines: readonly Named[]; readonly stations: readonly Named[]; readonly routes: readonly Route[] }
const marks = read('stop-marks') as { readonly routes: Readonly<Record<string, Readonly<Record<string, { readonly aheadM: number }>>>> }
// 车停的地方 = 地图停靠点 + 停车点资料里往前挪的米数，照资料写的办法自己加；限速表的里程原点不动
const network = { ...map, routes: map.routes.map((route) => ({ ...route, stops: route.stops.map((stop) => ({ ...stop, m: stop.m + (marks.routes[route.id]?.[stop.station]?.aheadM ?? 0) })) })) }
const doors = read('metro-doors') as { readonly lines: Readonly<Record<string, readonly Rule[]>> }
const fleets = read('metro-fleets') as { readonly classes: Readonly<Record<string, Readonly<Record<string, Fact>>>>; readonly fleets: Readonly<Record<string, Readonly<Record<string, Fact>> & { readonly line: string }>>; readonly routes: Readonly<Record<string, string>>; readonly services: Readonly<Record<string, readonly { readonly id: string; readonly name: string; readonly stops: Readonly<Record<string, readonly string[]>> }[]>> }
const cabs = read('metro-cabs') as { readonly levels: Readonly<Record<string, string>>; readonly ways: Readonly<Record<string, { readonly name: string }>>; readonly lines: Readonly<Record<string, Readonly<Record<string, { readonly value: string | number; readonly level: string }>>>> }
const limits = read('metro-limits') as { readonly routes: Readonly<Record<string, { readonly topKmh: number; readonly rows: readonly LimitRow[] }>> }

const must = <T>(value: T | undefined, what: string): T => value ?? assert.fail(`没有 ${what}`)
const stationName = (id: string): string => must(network.stations.find((own) => own.id === id), id).name.zh
const lineName = (id: string): string => must(network.lines.find((own) => own.id === id), id).name.zh
const routeOf = (id: string): Route => must(network.routes.find((own) => own.id === id), id)
/** 一条交路有几种开法时，选线页默认头一种。10 号线航中路的车平时只到新江湾城 */
const callsOf = ({ id, line, stops }: Route): readonly string[] => fleets.services[line]?.[0]?.stops[id] ?? stops.map(({ station }) => station)
const routeLabel = (route: Route): string => (route.loop ? (route.loop === 'inner' ? '内圈' : '外圈') : `${stationName(must(callsOf(route)[0], '起点'))} → ${stationName(must(callsOf(route).at(-1), '终点'))}`)
function sideOf(route: Route, station: string, service?: string): Rule['side'] {
  const found = must(doors.lines[route.line], route.line).filter((rule) => rule.routes.includes(route.id) && rule.stations.includes(station) && (!rule.services || (service !== undefined && rule.services.includes(service))))
  assert.equal(found.length, 1, `${route.id} ${station} 有 ${found.length} 条开门记录`)
  return must(found[0], station).side
}
const MARK = { left: '左门', right: '右门', both: '两侧', unknown: '未知' } as const
const fleetFact = (route: string, name: string): Fact => {
  const own = must(fleets.fleets[must(fleets.routes[route], route)], route), type = must(own.type, 'type').value
  return own[name] ?? must(fleets.classes[String(type)]?.[name], `${route} ${name}`)
}

const site = useSite(4207, 'accept-network')
async function open() {
  const visit = await site.visit()
  await enterMetro(visit.page)
  return visit
}
const words = async (page: Page, selector: string) => await page.locator(selector).first().textContent() ?? ''

describe('选线页和原始资料逐条对', { concurrency: 2 }, () => {
  test('44 条交路：站序、起讫、每站开门侧、过站不停，一个不差', async (t) => {
    const { page, end } = await open()
    let routeCount = 0, stopCount = 0
    const sides = new Map<string, number>()
    for (const { id: line } of network.lines) {
      await page.locator('.metro-pick').getByRole('button', { name: lineName(line), exact: true }).click()
      const own = network.routes.filter((route) => route.line === line)
      assert.deepEqual(await page.locator('.atlas-routes button').allTextContents(), own.map(routeLabel), line)
      for (const route of own) {
        await page.locator('.atlas-routes').getByRole('button', { name: routeLabel(route), exact: true }).click()
        const service = fleets.services[line]?.[0], calls = callsOf(route), ids = route.stops.map(({ station }) => station)
        const rows = await page.evaluate(`[...document.querySelectorAll('.atlas-stops > li')].map((row) => ({ name: row.querySelector('.atlas-stop').firstChild.textContent, side: row.querySelector('.metro-side')?.textContent ?? '通过' }))`)
        const wanted = ids.slice(ids.indexOf(must(calls[0], '起点')), ids.lastIndexOf(must(calls.at(-1), '终点')) + 1).map((station) => ({ name: stationName(station), side: !calls.includes(station) ? '通过' : MARK[sideOf(route, station, service?.id) ?? 'unknown'] }))
        assert.deepEqual(rows, wanted, route.id)
        routeCount++
        stopCount += wanted.length
        for (const { side } of wanted) sides.set(side, (sides.get(side) ?? 0) + 1)
      }
    }
    t.diagnostic(`${network.lines.length} 条线，${routeCount} 条交路，${stopCount} 个站次：${[...sides].map(([side, count]) => `${side} ${count}`).join('，')}`)
    assert.equal(routeCount, network.routes.filter(({ line }) => network.lines.some(({ id }) => id === line)).length)
    await end()
  })

  test('19 条线：车型、节数、长宽、每侧车门数、车速上限，平时怎么开，等级都照资料写', async (t) => {
    const { page, end } = await open()
    for (const { id: line } of network.lines) {
      await page.locator('.metro-pick').getByRole('button', { name: lineName(line), exact: true }).click()
      for (const route of network.routes.filter((own) => own.line === line && own.loop !== 'outer')) {
        await page.locator('.atlas-routes').getByRole('button', { name: routeLabel(route), exact: true }).click()
        const card = await words(page, '.metro-fleet'), fact = (name: string) => fleetFact(route.id, name)
        assert.ok(card.includes(`${fact('cars').value} 节`), `${route.id} ${card}`)
        const type = fact('type').value
        assert.ok(card.includes(type === 'APM' ? '胶轮' : `${type} 型`), `${route.id} ${card}`)
        assert.ok(card.includes(`全长 ${fact('lengthM').value} m，宽 ${fact('widthM').value} m，每节每侧 ${fact('doorsPerCar').value} 个门，上限 ${fact('topKmh').value} km/h`), `${route.id} ${card}`)
        // 推定的几项要点名写出来
        const guessed = ([['type', '车型'], ['cars', '节数'], ['lengthM', '全长'], ['widthM', '车宽'], ['doorsPerCar', '车门'], ['topKmh', '车速上限']] as const).filter(([name]) => fact(name).level === 'inferred').map(([, name]) => name)
        assert.ok(card.includes(guessed.length ? `推定：${guessed.join('、')}` : '这几项都有公开资料'), `${route.id} ${card}`)
      }
      const way = must(cabs.lines[line]?.way, `${line} 的开法`), said = await words(page, '.metro-way > strong')
      assert.equal(said, `${must(cabs.ways[way.value], String(way.value)).name} ${way.value}（${must(cabs.levels[way.level], way.level)}）`, line)
      const later = cabs.lines[line]?.later
      assert.equal(await words(page, '.metro-way-later'), later ? String(later.value) : '', line)
      assert.match(await words(page, '.metro-way'), /驾驶室：.+（(公开一手|公开二手|推定|未知)）。车头：.+（(公开一手|公开二手|推定|未知)）/, line)
      t.diagnostic(`${lineName(line)}：${said}`)
    }
    await end()
  })
})

/** 起讫各站：左、右、两侧、未知都有，有换乘站，也有高架、地下 */
const SITES = [
  ['1-xinzhuang-to-fujin-road', '1/xujiahui'], ['1-xinzhuang-to-fujin-road', '1/xinzhuang'], ['1-fujin-road-to-xinzhuang', '1/peoples-square'], ['1-fujin-road-to-xinzhuang', '1/gongkang-road'],
  ['3-shanghai-south-railway-station-to-north-jiangyang-road', '3/baoshan-road'], ['3-north-jiangyang-road-to-shanghai-south-railway-station', '3/baoshan-road'], ['4-inner', '4/baoshan-road'], ['4-outer', '4/baoshan-road'],
] as const
/** 其余 12 处按编号固定取：每种开门侧隔着挑，换了资料也不会专挑好看的 */
function moreSites(count: number): [string, string][] {
  const all = network.routes.filter(({ line }) => !['1', '3', '4', '16'].includes(line)).flatMap((route) => callsOf(route).slice(0, -1).map((station) => [route.id, station] as [string, string]))
  return Array.from({ length: count }, (_, i) => must(all[Math.floor((i + 0.5) * all.length / count)], `第 ${i} 处`))
}
const limitNear = (route: Route, m: number, slackM: number, trainM: number): Set<number> => {
  // 整列车都要守：从车尾到车头这一截里最低的。离分界不到 slackM 的两边都算对
  const rows = must(limits.routes[route.id], route.id).rows, at = (headM: number): number => {
    const from = headM - trainM
    return Math.min(...rows.flatMap(([toM, kmh], i) => ((rows[i - 1]?.[0] ?? -Infinity) <= headM && (i === rows.length - 1 ? Infinity : toM) > from ? [kmh] : [])))
  }
  return new Set([-1, -0.5, 0, 0.5, 1].map((part) => at(m + part * slackM)))
}

describe('在车上看到的和原始资料逐处对', { concurrency: 3 }, () => {
  const sites: readonly (readonly [string, string])[] = [...SITES, ...moreSites(12)]
  for (const [i, [routeId, station]] of sites.entries()) {
    const route = routeOf(routeId), name = `${String(i + 1).padStart(2, '0')}-${lineName(route.line)}-${stationName(station)}`
    test(`${name}：方向、停站、开门侧、限速照资料写，留下台面和车外的图`, async () => {
      const { page, end } = await open()
      await pick(page, { line: lineName(route.line), route: routeLabel(route), from: stationName(station) })
      await begin(page)
      const seen = await look(page), last = must(callsOf(route).at(-1), '终点')
      assert.deepEqual([seen.label, seen.station], ['停在', stationName(station)])
      assert.equal(await words(page, '.metro-toward'), route.loop ? (route.loop === 'inner' ? '内圈' : '外圈') : `往 ${stationName(last)}`)
      const side = sideOf(route, station), door = await words(page, '.metro-door')
      assert.match(door, side === null ? /^开门侧未知/ : side === 'both' ? /^两侧都开/ : side === 'left' ? /^开左门/ : /^开右门/)
      const at = must(route.stops.find((own) => own.station === station), station).m
      const shown = Number.parseFloat(await words(page, '.metro-limit-kmh')), allowed = limitNear(route, at, 2, Number(fleetFact(routeId, 'lengthM').value))
      assert.ok(allowed.has(shown), `限速牌写 ${shown}，资料是 ${[...allowed].join('/')}`)
      assert.equal(await words(page, '.metro-limit-level'), '推定')
      await site.shoot(page, `${name}-1台面-${MARK[side ?? 'unknown']}`)
      await click(page, /^看车外/)
      await frames(page, 14)
      await site.shoot(page, `${name}-2车外-${MARK[side ?? 'unknown']}`)
      await end()
    })
  }

  for (const [line, routeId, from, to] of [
    ['1', '1-fujin-road-to-xinzhuang', '人民广场', '陕西南路'], ['3', '3-north-jiangyang-road-to-shanghai-south-railway-station', '江杨北路', '友谊路'],
    ['8', null, null, null], ['12', null, null, null], ['17', null, null, null],
  ] as const) test(`${lineName(line)}：开着走，限速牌每一刻都和原始限速表一致，都写「推定」`, async (t) => {
    const route = routeId ? routeOf(routeId) : must(network.routes.find((own) => own.line === line), line)
    // 没有指定的，取限速变化最多的两站之间
    const rows = must(limits.routes[route.id], route.id).rows, changes = route.stops.slice(0, -1).map((stop, i) => rows.filter(([toM]) => toM > stop.m && toM < must(route.stops[i + 1], '下一站').m).length), busiest = changes.indexOf(Math.max(...changes))
    const first = from ?? stationName(must(route.stops[busiest], '站').station), end1 = to ?? stationName(must(route.stops[busiest + 1], '站').station)
    const { page, end } = await open()
    await pick(page, { line: lineName(line), route: routeLabel(route), from: first, to: end1 })
    await begin(page)
    // 每次数字变就记一笔，离站多远用画面上写的
    await page.evaluate(`(() => {
      const read = (name) => document.querySelector(name)?.textContent ?? ''
      window.signs = []
      const note = () => window.signs.push([read('.metro-next'), read('.metro-distance'), read('.metro-limit-kmh'), read('.metro-limit-level'), read('.metro-label')])
      new MutationObserver(note).observe(document.querySelector('.metro-top'), { subtree: true, childList: true, characterData: true })
    })()`)
    const over = await pilot(page, () => false, { cruiseKmh: 45 })
    assert.equal(over.dialog, `${end1}到了`)
    const signs = await page.evaluate('window.signs') as [string, string, string, string, string][], trainM = Number(fleetFact(route.id, 'lengthM').value), wrong: string[] = [], levels = new Set<string>(), values = new Set<number>()
    let checked = 0
    for (const [next, far, kmh, level, label] of signs) {
      const distance = Number.parseFloat(far.replace('−', '-')) * (far.endsWith('km') ? 1000 : 1), stop = route.stops.find(({ station }) => stationName(station) === next)
      if (Number.isNaN(distance) || !stop || label !== '下一站') continue
      const slackM = far.endsWith('km') ? 60 : 12, allowed = limitNear(route, stop.m - distance, slackM, trainM)
      if (allowed.size > 1) continue
      checked++
      levels.add(level)
      values.add(Number(kmh))
      if (!allowed.has(Number(kmh))) wrong.push(`离${next} ${far} 写 ${kmh}，资料 ${[...allowed].join()}`)
    }
    t.diagnostic(`${first} → ${end1}：对了 ${checked} 处，见过 ${[...values].join('、')}`)
    assert.deepEqual([...new Set(wrong)], [])
    assert.deepEqual([...levels], ['推定'])
    assert.ok(checked > 50 && values.size > 1, `只对了 ${checked} 处，限速 ${[...values].join()}`)
    await end()
  })
})

interface Researched { readonly field: string; readonly value: unknown; readonly level: string }
const researched = (JSON.parse(readFileSync(new URL('../../data/stations/research.json', import.meta.url), 'utf8')) as { readonly stations: Readonly<Record<string, readonly Researched[]>> }).stations

test('N10：隔着抽 10 站看车站介绍，启用日期、高架地下、开门侧、换乘和资料一致，查不到的写未知', async (t) => {
  const { page, end } = await open(), ids = Object.keys(researched), chosen = Array.from({ length: 10 }, (_, i) => must(ids[Math.floor((i + 0.5) * ids.length / 10)], `第 ${i} 站`))
  const STRUCTURE: Readonly<Record<string, string>> = { underground: '地下', elevated: '高架', surface: '地面' }, SIDE = { left: '左侧', right: '右侧', both: '两侧都开', unknown: '未知' } as const
  for (const id of chosen) {
    const [line = ''] = id.split('/'), route = must(network.routes.find((own) => own.line === line && callsOf(own).includes(id)), id)
    // 起点选它，终点不能选的站就改看反方向
    const from = callsOf(route).at(-1) === id ? must(network.routes.find((own) => own.id === route.opposite), id) : route
    await pick(page, { line: lineName(line), route: routeLabel(from), from: stationName(id) })
    await page.locator('.metro-picking-row .card-link').click()
    const card = page.locator('dialog.station-card')
    await card.locator('.card-full').waitFor()
    assert.equal(await card.locator('h1').textContent(), stationName(id))
    await card.locator('.card-full summary').click()
    // 同一项有几条时，后几条不重复写名字
    const rows = await page.evaluate<{ label: string; value: string; level: string }[]>(`(() => { let last = ''; return [...document.querySelectorAll('.card-facts > li')].map((row) => { last = row.querySelector('.card-label').textContent || last; return { label: last, value: row.querySelector('.card-value').textContent, level: row.querySelector('.card-level').textContent } }) })()`)
    const of = (label: string) => rows.filter((row) => row.label === label), fact = (field: string) => must(researched[id], id).find((own) => own.field === field)
    const opened = fact('opened')
    assert.ok(opened && of('启用日期').some(({ value, level }) => value.includes(String(opened.value)) && level.startsWith('公开')), `${id} 启用日期 ${JSON.stringify(of('启用日期'))}`)
    const structure = fact('structure')
    if (structure) assert.ok(of('地下或高架').some(({ value }) => value.includes(STRUCTURE[String(structure.value)] ?? '没有这种')), `${id} ${JSON.stringify(of('地下或高架'))}`)
    const sides = new Set(must(doors.lines[line], line).filter(({ stations }) => stations.includes(id)).map(({ side }) => SIDE[side ?? 'unknown']))
    for (const side of sides) assert.ok(of('开门侧').some(({ value }) => value.includes(side)), `${id} 开门侧 ${side}：${JSON.stringify(of('开门侧'))}`)
    for (const { value } of of('开门侧')) assert.ok([...sides].some((side) => value.includes(side)), `${id} 多写了 ${value}`)
    const transfers = fact('transfers')
    if (transfers && Array.isArray(transfers.value)) for (const own of transfers.value) assert.ok(of('可换乘').some(({ value }) => value.includes(own === 'pujiang' ? '浦江线' : String(own))), `${id} 换乘 ${String(own)}：${JSON.stringify(of('可换乘'))}`)
    for (const { label, value, level } of rows) assert.equal(value.endsWith('未知'), level === '未知', `${id} ${label} ${value} ${level}`)
    for (const field of ['深度', '站台门']) assert.ok(of(field).length > 0, `${id} 没有写${field}`)
    t.diagnostic(`${stationName(id)}（${lineName(line)}）：${rows.map(({ label, value, level }) => `${label} ${value}（${level}）`).join('，')}`)
    await site.shoot(page, `车站介绍-${id.replace('/', '-')}`)
    await page.keyboard.press('Escape')
  }
  await end()
})

test('示意和推定都写在明处：开法、开门、车辆、车站造型四份依据页，没有说成真实', async () => {
  const { page, end } = await open()
  for (const [name, wanted] of [['开法和驾驶室依据', /驾驶室和车头都是示意/], ['车辆依据', /只有这种车/], ['开门依据', /不是运营方确认/], ['车站造型依据', /都是示意，不是实测/]] as const) {
    await page.locator('.metro-panel').getByRole('button', { name, exact: true }).click()
    const dialog = page.locator('dialog[open]')
    await dialog.locator('ul').first().waitFor()
    const said = await dialog.innerText()
    assert.match(said, wanted, name)
    assert.doesNotMatch(said, /真实还原|司机培训/, name)
    await site.shoot(page, `依据-${name}`)
    await page.keyboard.press('Escape')
  }
  assert.match(await words(page, '.metro-mode-source'), /限速按弯道推定，不是各线真实限速/)
  await end()
})
