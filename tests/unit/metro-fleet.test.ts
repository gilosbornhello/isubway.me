import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createMetroSim, type MetroCommand, type MetroRules } from '../../src/core/metro.ts'
import { endsOf, METRO_RULES, opposite, planTrip, startsOf, type TripPlan } from '../../src/line/metro-drive.ts'
import { FLEET_CONFIG, fleetOf, fleetProblems, rulesOf, runOf, runsOf, serviceOf, servicesOf, shapeOf, terminiOf } from '../../src/line/metro-fleet.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'

// 各线的代表列车和 16 号线的三种开法：资料齐不齐、参数合不合理、用各自的车能不能逐站开完。
const network = JSON.parse(readFileSync(new URL('../../data/shanghai/network.json', import.meta.url), 'utf8')) as ShanghaiNetwork
const lineIds = new Set(network.lines.map(({ id }) => id)), routes = createShanghaiRoutes(network), drivable = network.routes.filter(({ line }) => lineIds.has(line))
const IDLE: MetroCommand = { handle: 0, emergency: false, creep: false, door: 'none', assist: false }
const TO_LAKE = '16-longyang-road-to-dishui-lake', TO_CITY = '16-dishui-lake-to-longyang-road'

interface Drive { readonly stopped: number[]; readonly skipped: number; readonly topKmh: number; readonly worstM: number; readonly seconds: number; readonly passKmh: readonly number[] }
/** 只用手柄开完一趟，记下过站时的车速 */
function driveAll({ stopsM, passes }: TripPlan, rules: MetroRules): Drive {
  const sim = createMetroSim(stopsM, rules), stopped: number[] = [], passKmh: number[] = []
  let isBraking = false, skipped = 0, topKmh = 0, worstM = 0
  for (let i = 0; i < 1_000_000; i++) {
    const { v, x, door, stop, needMs2, finished, timeS } = sim.snapshot()
    if (finished) return { stopped, skipped, topKmh, worstM, seconds: timeS, passKmh }
    if (v === 0) isBraking = false
    else if (needMs2 >= 0.7) isBraking = true
    topKmh = Math.max(topKmh, v * 3.6)
    const handle = !door.locked ? 0 : isBraking ? -Math.min(1000, Math.round(needMs2 / rules.serviceBrakeMs2 * 1000)) : stop.alignment === 'ok' ? 0 : 1000
    const wants = v !== 0 ? 'none' : door.state === 'closed' && stop.alignment === 'ok' ? 'open' : door.state === 'open' && door.boarded === 1 ? 'close' : 'none'
    for (const event of sim.step({ ...IDLE, handle, door: wants })) {
      if (event.type === 'arrived') { stopped.push(event.stop); worstM = Math.max(worstM, Math.abs(event.errorM)) }
      if (event.type === 'skipped') skipped++
      assert.notEqual(event.type, 'doorRefused')
    }
    const after = sim.snapshot()
    if (passes.some(({ m }) => x < m && after.x >= m)) passKmh.push(after.v * 3.6)
  }
  return assert.fail('一直没开完')
}

test('车辆资料：每个数有等级和来源，来源有网址、日期和适用范围；缺一样就报出来', () => {
  assert.deepEqual(fleetProblems(FLEET_CONFIG, network), [])
  type Raw = { sources: Record<string, { url?: string; scope?: string }>; fleets: Record<string, { cars: { source: string } }>; routes: Record<string, string>; services: Record<string, { stops: Record<string, string[]> }[]> }
  const spoil = (change: (raw: Raw) => void): string[] => { const raw = structuredClone(FLEET_CONFIG) as Raw; change(raw); return fleetProblems(raw, network) }
  assert.ok(spoil((raw) => { delete raw.sources['alstom-line1']?.scope }).length > 0)
  assert.ok(spoil((raw) => { const fleet = raw.fleets['6-4c']; if (fleet) fleet.cars.source = '没有这个' }).length > 0)
  assert.ok(spoil((raw) => { delete raw.routes['5-xinzhuang-to-minhang-development-zone'] }).length > 0, '少配一条交路')
  assert.ok(spoil((raw) => { raw.services['16']?.[1]?.stops[TO_LAKE]?.reverse() }).length > 0, '停站次序反了')
  assert.ok(spoil((raw) => { raw.services['16']?.[2]?.stops[TO_LAKE]?.splice(1, 0, '16/huinan') }).length > 0, '直达车中途停了')
})

test('44 条有向交路都有车，编组、长宽和车门各不相同；5 号线两支分开', () => {
  const formation = Object.fromEntries(drivable.map(({ id }) => { const { type, cars } = fleetOf(id); return [id, `${cars}${type}`] }))
  assert.equal(Object.keys(formation).length, 44)
  const byLine = (line: string) => [...new Set(drivable.filter((route) => route.line === line).map(({ id }) => formation[id]))].sort()
  const expected: Record<string, string[]> = {
    1: ['8A'], 2: ['8A'], 3: ['6A'], 4: ['6A'], 5: ['4C', '6C'], 6: ['4C'], 7: ['6A'], 8: ['7C'], 9: ['6A'], 10: ['6A'], 11: ['6A'], 12: ['6A'], 13: ['6A'], 14: ['8A'], 15: ['6A'], 16: ['6A'], 17: ['6A'], 18: ['6A'], pujiang: ['4APM'],
  }
  for (const line of lineIds) assert.deepEqual(byLine(line), expected[line], line)
  assert.equal(formation['5-xinzhuang-to-minhang-development-zone'], '4C')
  assert.equal(formation['5-fengxian-xincheng-to-xinzhuang'], '6C')
  for (const { id, opposite: back } of drivable) assert.equal(fleetOf(id).id, fleetOf(back).id, `${id} 掉头换了车`)
  for (const { id } of drivable) {
    const fleet = fleetOf(id), { formation: cars, carLengthM, lengthM, widthM, doorsPerCar, isTyred } = shapeOf(fleet), bodyM = cars.reduce((sum, kind) => sum + (carLengthM[kind] ?? NaN), 0)
    assert.equal(cars.length, fleet.cars)
    assert.ok(bodyM < lengthM && lengthM - bodyM < 3)
    assert.deepEqual([widthM, doorsPerCar, isTyred], fleet.id === '16-6a' ? [3, 3, false] : { A: [3, 5, false], C: [2.6, 4, false], APM: [2.85, 2, true] }[fleet.type as 'A' | 'C' | 'APM'])
  }
  assert.deepEqual([fleetOf('pujiang-huizhen-road-to-shendu-highway').lengthM, fleetOf('1-xinzhuang-to-fujin-road').lengthM], [51, 186.48])
  assert.deepEqual([...new Set(drivable.filter(({ id }) => fleetOf(id).isDriverless).map(({ line }) => line))], ['10', '14', '15', '18', 'pujiang'])
  // 17 号线全自动，但车上有人值守，不算无人驾驶
  assert.equal(fleetOf('17-hongqiao-railway-station-to-xicen').facts.automation?.value, 'GoA3')
})

test('按 2026-12-24 核对改过的车：16 号线 3 门、143.2 m，浦江线 80 km/h，C 型车、14 号线车长和 1 号线车高', () => {
  const sizes = { '16-longyang-road-to-dishui-lake': 143.2, '5-xinzhuang-to-fengxian-xincheng': 116.74, '5-xinzhuang-to-minhang-development-zone': 77.86, '6-gangcheng-road-to-oriental-sports-center': 77.86, '8-shiguang-road-to-shendu-highway': 136.18, '14-fengbang-to-guiqiao-road': 185.6 }
  for (const [route, lengthM] of Object.entries(sizes)) assert.equal(fleetOf(route).lengthM, lengthM, route)
  const tyred = fleetOf('pujiang-huizhen-road-to-shendu-highway')
  assert.deepEqual([tyred.topKmh, tyred.widthM, tyred.heightM, tyred.startAccelMs2, tyred.serviceBrakeMs2, tyred.emergencyBrakeMs2], [80, 2.85, 3.394, 1, 1, 1.3])
  assert.deepEqual([fleetOf('1-xinzhuang-to-fujin-road').heightM, fleetOf('16-longyang-road-to-dishui-lake').doorsPerCar], [3.86, 3])
  assert.match(fleetOf('8-shiguang-road-to-shendu-highway').remark ?? '', /6 节/)
})

test('44 条交路用各自的车逐站开完，停准，不超过自己的上限；11、16、17 号线真能开到 100 以上级别', (t) => {
  const reached = new Map<string, number>()
  for (const { id, line } of drivable) {
    const fleet = fleetOf(id), rules = rulesOf(fleet), plan = planTrip(routes.route(id)), { stopped, skipped, topKmh, worstM, seconds } = driveAll(plan, rules)
    assert.deepEqual([skipped, stopped.length], [0, plan.stations.length - 1], id)
    assert.ok(worstM <= rules.alignM, `${id} 差 ${worstM}`)
    assert.ok(topKmh <= fleet.topKmh + 1e-6, `${id} 超过上限`)
    reached.set(line, Math.max(reached.get(line) ?? 0, topKmh))
    t.diagnostic(`${id}：${fleet.name}，${stopped.length} 站，最快 ${topKmh.toFixed(1)} km/h，${Math.round(seconds / 60)} 分，最大误差 ${worstM.toFixed(2)} m`)
  }
  for (const [line, leastKmh] of [['11', 97], ['17', 97], ['16', 115], ['1', 77]] as const) assert.ok((reached.get(line) ?? 0) > leastKmh, `${line} 号线只到 ${reached.get(line)}`)
  assert.ok((reached.get('pujiang') ?? 99) <= 80)
})

test('原来的统一参数没有动：同一段路，新的 1 号线车只有动力制动不同', () => {
  const rules = rulesOf(fleetOf('1-xinzhuang-to-fujin-road'))
  assert.deepEqual([METRO_RULES.topSpeedMs * 3.6, METRO_RULES.serviceBrakeMs2, METRO_RULES.startAccelMs2], [80, 1, 1])
  assert.deepEqual([Math.round(rules.topSpeedMs * 3.6), rules.startAccelMs2, rules.serviceBrakeMs2, rules.emergencyBrakeMs2], [80, 1, 1.1, 1.3])
  assert.deepEqual([rules.alignM, rules.recoverM, rules.assistMs2, rules.boardS], [METRO_RULES.alignM, METRO_RULES.recoverM, METRO_RULES.assistMs2, METRO_RULES.boardS])
})

test('16 号线三种开法，两个方向：只停该停的，高速通过别的站，不算过站也不计停车', (t) => {
  assert.deepEqual(servicesOf('1-xinzhuang-to-fujin-road'), [])
  for (const [id, counts] of [[TO_LAKE, [13, 6, 2]], [TO_CITY, [13, 6, 2]]] as const) {
    const route = routes.route(id)
    assert.deepEqual(servicesOf(id).map(({ id: service }) => service), ['all', 'express', 'direct'])
    servicesOf(id).forEach((service, i) => {
      const plan = planTrip(route, undefined, undefined, service.stops), { stopped, skipped, passKmh, topKmh, worstM } = driveAll(plan, rulesOf(fleetOf(id)))
      assert.deepEqual(plan.stations, service.stops)
      assert.deepEqual([plan.stations.length, plan.passes.length, passKmh.length, skipped, stopped.length], [counts[i], 13 - (counts[i] ?? 0), 13 - (counts[i] ?? 0), 0, (counts[i] ?? 0) - 1], `${id} ${service.id}`)
      if (service.id !== 'all') assert.ok(Math.min(...passKmh) > 60, `${service.id} 过站只有 ${Math.min(...passKmh)}`)
      assert.ok(worstM <= METRO_RULES.alignM)
      t.diagnostic(`${id} ${service.name}：停 ${stopped.length}，通过 ${passKmh.length}，过站车速 ${passKmh.map(Math.round).join('/')}，最快 ${Math.round(topKmh)}`)
    })
  }
})

test('大站车的起讫只能选停的站；掉头换成反方向的停站表', () => {
  const route = routes.route(TO_LAKE), stops = serviceOf(TO_LAKE, 'express')?.stops ?? assert.fail()
  assert.ok(startsOf(route, stops).includes('16/xinchang') && !startsOf(route, stops).includes('16/east-zhoupu'))
  assert.deepEqual(endsOf(route, '16/xinchang', stops), ['16/huinan', '16/lingang-avenue', '16/dishui-lake'])
  assert.throws(() => planTrip(route, '16/east-zhoupu', undefined, stops))
  assert.throws(() => planTrip(route, '16/longyang-road', '16/shuyuan', stops))
  assert.deepEqual(planTrip(route, '16/luoshan-road', '16/xinchang', stops).passes.map(({ station }) => station), ['16/east-zhoupu', '16/heshahangcheng', '16/east-hangtou'])
  const back = opposite(routes, TO_LAKE, '16/huinan', serviceOf(TO_CITY, 'express')?.stops)
  assert.deepEqual([back.route.id, back.from], [TO_CITY, '16/huinan'])
})

test('10 号线航中路支线：默认是开到新江湾城的常态交路，开到基隆路的留着，标明不是常态', () => {
  const OUT = '10-hangzhong-road-to-jilong-road', BACK = '10-jilong-road-to-hangzhong-road', J = '10/xinjiangwancheng', JILONG = '10/jilong-road', HANGZHONG = '10/hangzhong-road'
  for (const id of [OUT, BACK]) {
    const [first, whole] = servicesOf(id)
    assert.deepEqual([servicesOf(id).length, first?.id, first?.stops.length, whole?.id, whole?.stops.length], [2, 'turnback', 27, 'all', 33])
    assert.equal(serviceOf(id)?.id, 'turnback')
    assert.match(whole?.note ?? '', /不是常态/)
    const plan = planTrip(routes.route(id), undefined, undefined, first?.stops), drive = driveAll(plan, rulesOf(fleetOf(id)))
    assert.deepEqual([plan.stations.length, plan.passes.length, drive.stopped.length, drive.skipped], [27, 0, 26, 0])
  }
  const info = (id: string) => routes.route(id).info
  assert.deepEqual([terminiOf(info(OUT), 'turnback'), terminiOf(info(BACK), 'turnback'), terminiOf(info(OUT), 'all'), terminiOf(info(OUT))], [[HANGZHONG, J], [J, HANGZHONG], [HANGZHONG, JILONG], [HANGZHONG, JILONG]])
  // 到新江湾城掉头，从本站开回航中路；另一条交路不受影响
  assert.deepEqual(opposite(routes, OUT, J, serviceOf(BACK, 'turnback')?.stops).from, J)
  assert.deepEqual(servicesOf('10-hongqiao-railway-station-to-jilong-road'), [])
  type Raw = { services: Record<string, { stops: Record<string, string[]> }[]> }
  const spoil = (change: (stops: Record<string, string[]>) => void): string => { const raw = structuredClone(FLEET_CONFIG) as Raw, stops = raw.services['10']?.[0]?.stops ?? assert.fail(); change(stops); return fleetProblems(raw, network).join() }
  assert.match(spoil((stops) => { stops[OUT]?.splice(5, 1) }), /连着的一段/)
  assert.match(spoil((stops) => { delete stops[BACK] }), /连着的一段/)
})

test('小交路：选线页写明时段，两个方向都是全程上连着的一段；能逐站开到底，再从终点站开回来', (t) => {
  // 期望值照核对表用中文另抄一遍，和资料里的编号互相核对
  const wanted = ['1 莘庄 上海火车站 工作日平峰', '3 上海南站 长江南路 早高峰以外', '6 港城路 高青路 工作日早高峰', '6 巨峰路 高青路 早高峰以外', '7 祁华路 花木路 工作日高峰和双休日', '8 延吉中路 东方体育中心 工作日平峰和双休日',
    '12 虹梅路 巨峰路 工作日早晚高峰', '13 金运路 华鹏路 工作日早晚高峰', '14 真新新村 蓝天路 工作日早晚高峰', '17 虹桥火车站 淀山湖大道 工作日早晚高峰', '18 沈梅路 长江南路 工作日早高峰', '18 沈梅路 康文路 工作日早晚高峰', '18 航头 长江南路 工作日晚高峰']
  /** 折返停哪一侧没有查到的 */
  const unsure = '巨峰路 高青路 祁华路 延吉中路 东方体育中心 华鹏路 真新新村 蓝天路 沈梅路'.split(' '), told = new Set<string>()
  const names = new Map(network.stations.map(({ id, name }) => [id, name.zh])), found = new Map<string, number>()
  for (const info of network.routes) for (const run of runsOf(info)) {
    const route = routes.route(info.id), [from = '', to = ''] = [run.stops[0], run.stops.at(-1)], ends = [names.get(from), names.get(to)], key = wanted.find((own) => { const [line, a = '', b = '', when] = own.split(' '); return line === info.line && ends.includes(a) && ends.includes(b) && when === run.when }) ?? assert.fail(`${info.id} ${ends.join('—')}`)
    found.set(key, (found.get(key) ?? 0) + 1)
    assert.ok(ends.every((name) => name && run.name.split('—').includes(name)), run.name)
    // 到终点站的不算折返在半路：东方体育中心在 8 号线是半路
    const said = /([^。]*)折返停哪一侧是推定。$/.exec(run.note)?.[1]?.split('、') ?? [], halfway = ends.filter((name, i) => name && unsure.includes(name) && ![info.stops[0]?.station, info.stops.at(-1)?.station].includes([from, to][i]))
    assert.deepEqual([...said].sort(), [...halfway].sort(), run.name)
    said.forEach((name) => told.add(name))
    const plan = planTrip(route, from, to), { stopped, skipped, worstM } = driveAll(plan, rulesOf(fleetOf(info.id)))
    assert.deepEqual([plan.stations, plan.passes, stopped.length, skipped], [run.stops, [], run.stops.length - 1, 0], run.name)
    assert.ok(worstM <= METRO_RULES.alignM)
    // 整班折返：从终点站原路开回，还是同一种小交路
    const back = opposite(routes, info.id, to)
    assert.deepEqual([back.from, runOf(back.route.info, back.from, from)?.name], [to, run.name])
    t.diagnostic(`${info.id} ${run.name}：${run.stops.length} 站`)
  }
  assert.deepEqual([...found].sort(), wanted.map((own) => [own, 2]).sort())
  assert.deepEqual([...told].sort(), [...unsure].sort())
})

test('小交路不是另一种开法：默认还是全程，自己截的一段不算；资料写错了要报', () => {
  const info = routes.route('1-xinzhuang-to-fujin-road').info
  assert.deepEqual([servicesOf(info.id), serviceOf(info.id)], [[], null])
  assert.equal(runOf(info, '1/xinzhuang', '1/shanghai-railway-station')?.when, '工作日平峰')
  assert.deepEqual([runOf(info, '1/xinzhuang', '1/fujin-road'), runOf(info, '1/xujiahui', '1/shanghai-railway-station'), runOf(info, '1/shanghai-railway-station', '1/xinzhuang')], [undefined, undefined, undefined])
  assert.deepEqual([...new Set(network.routes.filter((own) => runsOf(own).length === 0).map(({ line }) => line))], ['2', '4', '5', '9', '10', '11', '15', '16', 'pujiang', 'maglev'], '说法打架、只有一个来源的不加；2 号线广兰路的折返股道地图上没有')
  type Raw = { runs: Record<string, Record<string, unknown>[]> }
  const spoil = (change: (run: Record<string, unknown>) => void): string => { const raw = structuredClone(FLEET_CONFIG) as Raw; change(raw.runs['1']?.[0] ?? assert.fail()); return fleetProblems(raw, network).join() }
  for (const ends of [['1/xinzhuang', '1/fujin-road'], ['1/xinzhuang', '2/guanglan-road'], ['1/xinzhuang', '1/xinzhuang'], null]) assert.match(spoil((run) => { run.ends = ends }), /1 小交路的起讫不对/)
  assert.match(spoil((run) => { run.also = '没有这份' }), /1 有一种小交路没写全/)
  for (const key of ['name', 'when', 'note', 'source']) assert.match(spoil((run) => { delete run[key] }), /1 有一种小交路没写全/)
})
