import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { AUTO_OFF, autoAsk, stepAuto, switchOn, type AutoPlan, type AutoState } from '../../src/core/metro-auto.ts'
import { createMetroSim, startOf } from '../../src/core/metro.ts'
import { cityProblems, cityRulesOf, sourceGaps, readSides, type CityFiles, type CityNetwork, type CityPack } from '../../src/line/city-pack.ts'
import { AUTO_PLAY } from '../../src/line/metro-cabs.ts'
import { planTrip } from '../../src/line/metro-drive.ts'
import { tripLimits, type LimitPack } from '../../src/line/metro-limits.ts'
import { createShanghaiRoutes, type RoutePose } from '../../src/line/shanghai-route.ts'
import { cityUrl } from '../../tools/city-network.ts'
import { BUILT, buildCity, cityGaps, readFiles } from '../../tools/city-packs.ts'
import { inferLimits } from '../../tools/metro-limits.ts'
import { lineFiles } from '../helpers/city.ts'

// 深圳 6 号线：第一座照 docs/07 转进来的城。全网在 shenzhen-network.test.ts，这里只留 6 号线。还没有接进游戏，这里只核资料，和拿现有内核能不能开完。
const files = lineFiles(readFiles('shenzhen'), '6'), pack = files.pack as CityPack, network = files.network as CityNetwork, limits = files.limits as LimitPack
const routes = createShanghaiRoutes(network), sideOf = readSides(files.doors), ids = network.routes.map(({ id }) => id)
const nameOf = (station: string): string => network.stations.find(({ id }) => id === station)?.name.zh ?? assert.fail(station)
const near = (got: number, want: number, share: number, name: string): void => assert.ok(Math.abs(got / want - 1) <= share, `${name}：${got} 与 ${want}`)

test('重建两遍逐字节一样，也和仓库里的一样；逐份核对没有问题', async () => {
  const [once, again] = [await buildCity('shenzhen'), await buildCity('shenzhen')]
  assert.deepEqual(once, again)
  for (const name of BUILT) assert.ok(readFileSync(cityUrl('shenzhen', `${name}.json`), 'utf8') === once[name], name)
  assert.deepEqual(cityProblems(files), [])
})

test('站序：两个方向各 27 站，和另找来的站表逐站相同', () => {
  assert.deepEqual(ids, ['6-science-museum-to-songgang', '6-songgang-to-science-museum'])
  const [down, up] = network.routes.map(({ stops }) => stops.map(({ station }) => nameOf(station)))
  assert.equal(down?.length, 27)
  assert.deepEqual([down?.[0], down?.[7], down?.[14], down?.[26]], ['科学馆', '深圳北站', '长圳', '松岗'])
  assert.deepEqual(down, pack.lines['6']?.stationOrder.value)
  assert.deepEqual(up, [...down ?? []].reverse())
})

test('里程：地图量得的和公开的 49.39 km 差不到 3%，两个方向差不到 0.5%，每站都往前', () => {
  const [down, up] = network.routes
  for (const { id, lengthM, stops } of network.routes) {
    near(lengthM, 49_390, 0.03, id)
    stops.forEach(({ m }, i) => assert.ok(i === 0 || m > (stops[i - 1]?.m ?? Infinity), `${id} 第 ${i} 站`))
  }
  near(down?.lengthM ?? 0, up?.lengthM ?? 0, 0.005, '两个方向')
})

test('开门侧：长圳、公明广场、松岗开右侧，其余开左侧，两个方向一样；开错一侧不开门', () => {
  for (const { id, stops } of network.routes) assert.deepEqual(stops.filter(({ station }) => sideOf(id, station) === 'right').map(({ station }) => nameOf(station)).sort(), ['公明广场', '松岗', '长圳'], id)
  for (const { id, stops } of network.routes) assert.equal(stops.filter(({ station }) => sideOf(id, station) === 'left').length, 24, id)
  const from = { ...startOf([0, 1000]), x: 1000, stop: 1, door: 'closed' as const }, sim = createMetroSim([0, 1000], cityRulesOf(files.fleets, '6-science-museum-to-songgang'), from, ['left', 'right'])
  const events = sim.step({ handle: 0, emergency: false, creep: false, door: 'openLeft', assist: false })
  assert.deepEqual(events.map((event) => event.type === 'doorRefused' && event.reason), ['wrongSide'])
})

test('限速推定：半径 400 m 的弯手算 78.3，取 75；每段不高于按自己半径手算的数，盖满全程', () => {
  // V = √((120 + 61) × 400 / 11.8) = √6135.6 = 78.3 km/h，往下取到 5 的倍数
  const arc = { lengthM: 1200, loop: false, poseAt: (m: number): RoutePose => ({ m, x: 400 * (1 - Math.cos(m / 400)), z: -400 * Math.sin(m / 400), headingRad: m / 400, structure: 'underground' }) }
  assert.deepEqual(inferLimits(arc, 100).map(([toM, kmh]) => [toM, kmh]), [[1200, 75]])
  for (const { id, lengthM } of network.routes) {
    const rows = limits.routes[id]?.rows ?? assert.fail(id)
    assert.equal(rows.at(-1)?.[0], lengthM, id)
    // 照地图轨道写的只许是这两段：深圳北站一带 80，红山到上芬 60。[从, 到, km/h]
    const onMap = { '6-science-museum-to-songgang': [[12254.67, 13750.94, 80], [14341.76, 15455.82, 60]], '6-songgang-to-science-museum': [[33129.07, 34238.27, 60], [34829.02, 36324.04, 80]] }[id] ?? assert.fail(id)
    assert.deepEqual(rows.flatMap(([toM, kmh, , source], i) => (source === 'map-cap' ? [[rows[i - 1]?.[0] ?? 0, toM, kmh]] : [])), onMap, id)
    for (const [toM, kmh, radiusM, source] of rows) assert.ok(source === 'map-cap' || (kmh <= 100 && (radiusM === null ? kmh === 100 : kmh <= Math.sqrt(181 * radiusM / 11.8))), `${id} 到 ${toM}：${kmh}，半径 ${radiusM}`)
  }
})

test('停车距离：内核开出来的和手算差不到 1%', (t) => {
  const rules = cityRulesOf(files.fleets, '6-science-museum-to-songgang')
  // 手算用的数单独抄一遍，配车改了这里会报：常用制动 1.0，紧急 1.3，冲动 1.0，滚动阻力 0.015，100 km/h 时空气阻力 0.035 × (100/80)²
  const top = 100 / 3.6, roll = 0.015, air = 0.035 * 1.25 ** 2 / top ** 2
  const byHand = (kmh: number, brake: number, rampS: number): number => {
    const v0 = kmh / 3.6, r0 = roll + air * v0 * v0
    // 前 rampS 秒制动匀速加上来，阻力当作不变；之后制动不变，∫ v dv / (A + B v²)
    const v1 = v0 - r0 * rampS - brake * rampS / 2, rampM = v0 * rampS - r0 * rampS ** 2 / 2 - brake * rampS ** 2 / 6, a = brake + roll
    return rampM + Math.log((a + air * v1 * v1) / a) / (2 * air)
  }
  for (const kmh of [100, 80, 60, 40]) for (const emergency of [false, true]) {
    const sim = createMetroSim([0, 5000], rules, { ...startOf([0, 5000]), v: kmh / 3.6, door: 'closed', stop: 1 })
    while (sim.snapshot().v > 0) sim.step({ handle: -1000, emergency, creep: false, door: 'none', assist: false })
    const got = sim.snapshot().x, want = emergency ? byHand(kmh, 1.3, 0) : byHand(kmh, 1, 1)
    near(got, want, 0.01, `${kmh} km/h ${emergency ? '紧急' : '常用'}`)
    t.diagnostic(`${kmh} km/h ${emergency ? '紧急' : '常用'}制动：内核 ${got.toFixed(1)} m，手算 ${want.toFixed(1)} m`)
  }
})

test('两个方向照平时的方式都开得完，停得准，不超推定限速；同样输入两遍结果逐位相同', (t) => {
  for (const id of ids) {
    const ride = (): { hash: string; opened: number; worstM: number; seconds: number; topKmh: number } => {
      const plan = planTrip(routes.route(id)), rules = cityRulesOf(files.fleets, id), own = limits.routes[id] ?? assert.fail(id), slow = tripLimits(own, plan, false)
      const sim = createMetroSim(plan.stopsM, rules, undefined, plan.stations.map((station) => sideOf(id, station))), auto: AutoPlan = { level: 'GoA2', rules, play: AUTO_PLAY, stops: plan.stopsM.length, limits: slow, lengthM: 140 }
      let state: AutoState = switchOn(AUTO_OFF, sim.snapshot(), 0), waited = 0, opened = 0, worstM = 0, topKmh = 0
      for (let i = 0; i < 1_500_000; i++) {
        const now = sim.snapshot()
        if (now.finished) return { hash: sim.hash(), opened, worstM, seconds: now.timeS, topKmh }
        waited = autoAsk(state, now, auto) ? waited + 1 : 0
        const isPressed = waited >= 40, next = stepAuto(state, now, sim.save().drive, isPressed, auto)
        if (isPressed) waited = 0
        state = next.state
        for (const event of sim.step(next.command)) {
          assert.ok(!['doorRefused', 'skipped', 'endBrake'].includes(event.type), `${id} ${event.type} 在第 ${event.stop} 站`)
          if (event.type === 'arrived') worstM = Math.max(worstM, Math.abs(event.errorM))
          if (event.type === 'doorOpened') opened++
        }
        const { x, v } = sim.snapshot(), most = Math.min(...slow.filter(({ fromM, toM }) => x > fromM && x - 140 < toM).map(({ kmh }) => kmh))
        assert.ok(v * 3.6 <= most, `${id} 在 ${x.toFixed(0)} m 开到 ${(v * 3.6).toFixed(1)}，限速 ${most}`)
        topKmh = Math.max(topKmh, v * 3.6)
      }
      return assert.fail(`${id} 一直没开完`)
    }
    const first = ride()
    assert.deepEqual(ride(), first)
    assert.equal(first.opened, 26)
    assert.ok(first.worstM <= 0.5, `${id} 差 ${first.worstM}`)
    t.diagnostic(`${id}：${(first.seconds / 60).toFixed(0)} 分，最快 ${first.topKmh.toFixed(0)} km/h，最大误差 ${first.worstM.toFixed(2)} m`)
  }
})

test('每个来源都写全网址、取用日期、许可和等级，缺一项就报错；公开的数不能引用推定的来源', () => {
  assert.deepEqual(cityGaps('shenzhen'), [])
  for (const [key, words] of [['url', '网址'], ['accessed', '取用日期'], ['licence', '许可'], ['level', '等级']] as const) {
    for (const [name, own] of Object.entries(files)) {
      const spoiled = structuredClone(own) as { sources: Record<string, Record<string, unknown>> }, [id = '', source] = Object.entries(spoiled.sources)[0] ?? []
      delete source?.[key]
      assert.ok(sourceGaps(name, spoiled).includes(`${name} 的来源 ${id} 缺${words}`), `${name} ${key}`)
    }
    const extract = structuredClone(pack) as unknown as { extract: Record<string, unknown> }
    delete extract.extract[key]
    assert.deepEqual(sourceGaps('pack', extract), [`pack 的来源 extract 缺${words}`])
  }
  const loud = structuredClone(pack) as unknown as { lines: Record<string, { tracks: { level: string } }> }, line = loud.lines['6'] ?? assert.fail()
  line.tracks = { ...line.tracks, level: 'public', source: 'design' } as typeof line.tracks
  assert.match(sourceGaps('pack', loud).join(), /来源 design 却是推定/)
})

type Loose = Record<string, any> // 坏样例要往任意深处改，写不出确切类型
const spoil = (edit: (own: Loose) => void): string[] => { const own = structuredClone(files) as unknown as Loose; edit(own); return cityProblems(own as unknown as CityFiles) }
test('坏资料说得出错在哪里', () => {
  const cases: readonly [string, RegExp, (own: Loose) => void][] = [
    ['少写一项', /cabSignal 没有写/, ({ pack: own }) => { delete own.lines['6'].cabSignal }],
    ['没查到却填了数', /gradient 的等级和有没有值不符/, ({ pack: own }) => { own.lines['6'].gradient.value = 0 }],
    ['推定没写理由', /tracks 没有写理由/, ({ pack: own }) => { delete own.lines['6'].tracks.note }],
    ['地图量的写成公开', /等级只能写推定/, ({ pack: own }) => { own.lines['6'].lengthKm.how = 'map' }],
    ['禁止再分发的来源', /禁止再分发/, ({ pack: own }) => { own.sources.jtys.reuse = 'none' }],
    ['开门资料里禁止再分发的来源', /doors：来源 en-changzhen 禁止再分发/, ({ doors }) => { doors.sources['en-changzhen'].reuse = 'none' }],
    ['站序对调', /站序和 6 号线的站表不同/, ({ pack: own }) => { own.lines['6'].stationOrder.value.reverse(); [own.lines['6'].stationOrder.value[3], own.lines['6'].stationOrder.value[4]] = [own.lines['6'].stationOrder.value[4], own.lines['6'].stationOrder.value[3]] }],
    ['公开里程对不上', /公开里程 52/, ({ pack: own }) => { own.lines['6'].lengthKm.value = 52 }],
    ['漏一站开门侧', /changzhen（all）没有写/, ({ doors }) => { doors.lines['6'] = doors.lines['6'].filter((rule: Loose) => !rule.stations.includes('6/changzhen')) }],
    ['开门侧和站台形式打架', /6\/changzhen：站台形式和开门侧说不通/, ({ doors }) => { doors.lines['6'].find((rule: Loose) => rule.stations.includes('6/changzhen')).side = 'left' }],
    ['限速缺尾巴', /限速：.*只盖到/, ({ limits: own }) => { own.routes[ids[0] ?? ''].rows.pop() }],
    ['车比线路快', /车速上限高过全线最高速度/, ({ pack: own }) => { own.lines['6'].maxSpeedKmh.value = 80 }],
    ['拿上海的格式冒充', /格式不对/, ({ power }) => { power.schema = 'itrain.shanghai-power/1' }],
  ]
  for (const [name, wanted, edit] of cases) assert.match(spoil(edit).join('\n'), wanted, name)
})

test('靠左行车的线，岛式开右、侧式开左', () => {
  const left = spoil(({ pack: own }) => { own.lines['6'].runningSide.value = 'left' })
  assert.equal(left.filter((words) => words.includes('说不通')).length, 54)
  assert.deepEqual(spoil(({ pack: own, doors }) => { own.lines['6'].runningSide.value = 'left'; for (const rule of doors.lines['6']) rule.side = rule.side === 'left' ? 'right' : 'left' }), [])
})
