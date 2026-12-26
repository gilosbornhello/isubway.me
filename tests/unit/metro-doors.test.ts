import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { DOOR_CONFIG, doorOf, doorProblems, doorSourceOf, platformOf, stationFormOf, type DoorSide } from '../../src/line/metro-doors.ts'
import { servicesOf, type ServiceId } from '../../src/line/metro-fleet.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'

// 每条交路、每座站、每种开法开哪一侧。期望值照任务书用中文站名另抄一遍，和配置里的编号互相核对。
const network = JSON.parse(readFileSync(new URL('../../data/shanghai/network.json', import.meta.url), 'utf8')) as ShanghaiNetwork
const lineIds = new Set(network.lines.map(({ id }) => id)), drivable = network.routes.filter(({ line }) => lineIds.has(line))
const nameOf = (id: string): string => network.stations.find((station) => station.id === id)?.name.zh ?? assert.fail(id)
const idOf = (line: string, name: string): string => network.stations.find((station) => station.line === line && station.name.zh === name)?.id ?? assert.fail(`${line} 没有 ${name}`)

/** 每条线：两个方向都固定的左、右各几座，右侧（或较少的一侧）是哪几座，其余要另外说明的站 */
interface Expected { readonly left: number; readonly right: number; readonly few: 'left' | 'right'; readonly names: string; readonly special: string }
const EXPECTED: Readonly<Record<string, Expected>> = {
  1: { left: 15, right: 12, few: 'right', names: '莘庄 外环路 莲花路 锦江乐园 汶水路 彭浦新村 共康路 通河新村 呼兰路 共富新村 宝安公路 友谊西路', special: '富锦路' },
  2: { left: 24, right: 5, few: 'right', names: '创新中路 华夏东路 川沙 凌空路 浦东1号2号航站楼', special: '虹桥2号航站楼 广兰路' },
  3: { left: 3, right: 25, few: 'left', names: '上海南站 中山公园 上海火车站', special: '江杨北路' },
  4: { left: 17, right: 6, few: 'right', names: '虹桥路 延安西路 金沙江路 曹杨路 镇坪路 中潭路', special: '宝山路 南浦大桥 临平路' },
  5: { left: 5, right: 13, few: 'left', names: '奉浦大道 环城东路 望园路 金海湖 奉贤新城', special: '东川路' },
  6: { left: 8, right: 20, few: 'left', names: '巨峰路 浦电路 蓝村路 上海儿童医学中心 临沂新村 高科西路 东明路 高青路', special: '' },
  7: { left: 28, right: 2, few: 'right', names: '罗南新村 昌平路', special: '美兰湖 花木路 上大路' },
  8: { left: 23, right: 6, few: 'right', names: '市光路 嫩江路 翔殷路 黄兴公园 曲阳路 耀华路', special: '人民广场' },
  9: { left: 28, right: 4, few: 'right', names: '松江大学城 洞泾 泗泾 马当路', special: '中春路 桂林路 曹路' },
  10: { left: 21, right: 12, few: 'right', names: '虹桥火车站 虹桥1号航站楼 宋园路 一大会址·新天地 四川北路 邮电新村 四平路 双江路 高桥西 高桥 港城路 基隆路', special: '航中路 虹桥2号航站楼 龙溪路 新江湾城' },
  11: { left: 23, right: 13, few: 'right', names: '光明路 上海汽车城 昌吉东路 上海赛车场 嘉定北 白银路 马陆 陈翔公路 云锦路 浦三路 秀沿路 康新公路 花桥', special: '嘉定新城 南翔 曹杨路 真如' },
  12: { left: 27, right: 5, few: 'right', names: '龙华中路 天潼路 国际客运中心 隆昌路 金海路', special: '' },
  13: { left: 28, right: 2, few: 'right', names: '大渡河路 南京西路', special: '世博大道' },
  14: { left: 27, right: 2, few: 'right', names: '一大会址·黄陂南路 源深路', special: '曹杨路' },
  15: { left: 28, right: 0, few: 'right', names: '', special: '长风公园 古浪路' },
  16: { left: 2, right: 4, few: 'right', names: '周浦东 鹤沙航城 新场 惠南', special: '航头东 野生动物园 惠南东 书院 临港大道 龙阳路 滴水湖' },
  17: { left: 10, right: 4, few: 'right', names: '汇金路 赵巷 嘉松中路 虹桥火车站', special: '' },
  18: { left: 28, right: 0, few: 'right', names: '', special: '御桥 平凉路 康文路' },
  pujiang: { left: 1, right: 4, few: 'left', names: '汇臻路', special: '沈杜公路' },
}
const words = (list: string): string[] => list.split(' ').filter(Boolean).sort()

test('19 线 523 个分线站、44 条交路、16 号线三种开法：每一项恰好一条记录，各线左右数目和名单与任务书一致', (t) => {
  assert.deepEqual(doorProblems(DOOR_CONFIG, network), [])
  assert.equal(drivable.length, 44)
  let calls = 0, unknown = 0
  for (const { id: line, stations } of network.lines) {
    const own = drivable.filter((route) => route.line === line), expected = EXPECTED[line] ?? assert.fail(line), fixed: Record<string, string[]> = { left: [], right: [], other: [] }
    for (const station of stations) {
      const sides = new Set(own.filter(({ stops }) => stops.some((stop) => stop.station === station)).flatMap(({ id }) => servicesFor(id).map((service) => doorOf(id, station, service).side)))
      const [only] = sides
      fixed[sides.size === 1 && only && only !== 'both' ? only : 'other']?.push(nameOf(station))
    }
    assert.deepEqual([fixed.left?.length, fixed.right?.length], [expected.left, expected.right], `${line} 号线的数目`)
    assert.deepEqual(fixed[expected.few]?.sort(), words(expected.names), `${line} 号线的名单`)
    assert.deepEqual(fixed.other?.sort(), words(expected.special), `${line} 号线要另外说明的站`)
    const facts = own.flatMap(({ id, stops }) => servicesFor(id).flatMap((service) => stops.map(({ station }) => doorOf(id, station, service)))), none = facts.filter(({ side }) => side === null)
    const count = (side: DoorSide) => facts.filter((fact) => fact.side === side).length
    calls += own.reduce((sum, { stops }) => sum + stops.length, 0)
    unknown += none.length
    t.diagnostic(`${line}：${stations.length} 站，${own.length} 条交路，左 ${count('left')}，右 ${count('right')}，两侧 ${count('both')}，未知 ${none.length}（含各种开法）`)
  }
  t.diagnostic(`共 ${calls} 站次，未知 ${unknown} 项`)
})
const servicesFor = (route: string): ServiceId[] => { const all = servicesOf(route).map(({ id }) => id); return all.length ? all : ['all'] }

test('分方向、分支线、分开法的站逐条对：两侧同开和「左或右说不准」分得开', () => {
  const U2 = null, LAKE = '16-longyang-road-to-dishui-lake'
  const cases: readonly (readonly [string, string, string, DoorSide | null, ServiceId?])[] = [
    ['1-xinzhuang-to-fujin-road', '1', '富锦路', 'right'], ['1-fujin-road-to-xinzhuang', '1', '富锦路', U2],
    ['2-panxiang-road-shanghai-national-accounting-institute-to-pudong-airport-terminal-1-and-2', '2', '虹桥2号航站楼', 'both'], ['2-pudong-airport-terminal-1-and-2-to-panxiang-road-shanghai-national-accounting-institute', '2', '虹桥2号航站楼', 'left'],
    ['2-panxiang-road-shanghai-national-accounting-institute-to-pudong-airport-terminal-1-and-2', '2', '广兰路', 'right'], ['2-pudong-airport-terminal-1-and-2-to-panxiang-road-shanghai-national-accounting-institute', '2', '广兰路', 'left'],
    ['3-shanghai-south-railway-station-to-north-jiangyang-road', '3', '江杨北路', 'left'], ['3-north-jiangyang-road-to-shanghai-south-railway-station', '3', '江杨北路', 'right'], ['11-disney-resort-to-huaqiao', '11', '花桥', 'right'], ['11-huaqiao-to-disney-resort', '11', '花桥', 'right'],
    ['4-inner', '4', '宝山路', 'right'], ['4-outer', '4', '宝山路', 'left'], ['4-inner', '4', '南浦大桥', 'right'], ['4-outer', '4', '南浦大桥', 'left'], ['4-inner', '4', '临平路', 'left'], ['4-outer', '4', '临平路', 'right'],
    ['5-xinzhuang-to-fengxian-xincheng', '5', '东川路', 'left'], ['5-fengxian-xincheng-to-xinzhuang', '5', '东川路', 'left'], ['5-xinzhuang-to-minhang-development-zone', '5', '东川路', 'right'], ['5-minhang-development-zone-to-xinzhuang', '5', '东川路', 'right'],
    ['7-huamu-road-to-meilan-lake', '7', '美兰湖', 'left'], ['7-meilan-lake-to-huamu-road', '7', '花木路', 'right'], ['7-huamu-road-to-meilan-lake', '7', '上大路', 'right'], ['7-meilan-lake-to-huamu-road', '7', '上大路', 'left'],
    ['8-shiguang-road-to-shendu-highway', '8', '人民广场', 'both'], ['8-shendu-highway-to-shiguang-road', '8', '人民广场', 'left'],
    ['9-shanghai-songjiang-railway-station-to-caolu', '9', '中春路', 'left'], ['9-caolu-to-shanghai-songjiang-railway-station', '9', '桂林路', 'right'], ['9-shanghai-songjiang-railway-station-to-caolu', '9', '曹路', 'right'], ['9-caolu-to-shanghai-songjiang-railway-station', '9', '曹路', 'left'],
    ['10-jilong-road-to-hangzhong-road', '10', '航中路', 'right'], ['10-hangzhong-road-to-jilong-road', '10', '航中路', 'left'], ['10-hongqiao-railway-station-to-jilong-road', '10', '虹桥2号航站楼', 'both'], ['10-jilong-road-to-hongqiao-railway-station', '10', '虹桥2号航站楼', 'right'],
    ['10-hangzhong-road-to-jilong-road', '10', '龙溪路', 'left'], ['10-jilong-road-to-hangzhong-road', '10', '龙溪路', 'right'], ['10-hongqiao-railway-station-to-jilong-road', '10', '龙溪路', 'right'], ['10-jilong-road-to-hongqiao-railway-station', '10', '龙溪路', 'right'],
    ['10-hongqiao-railway-station-to-jilong-road', '10', '新江湾城', 'left'], ['10-jilong-road-to-hongqiao-railway-station', '10', '新江湾城', 'left'], ['10-hangzhong-road-to-jilong-road', '10', '新江湾城', U2], ['10-jilong-road-to-hangzhong-road', '10', '新江湾城', U2],
    ['11-huaqiao-to-disney-resort', '11', '嘉定新城', 'left'], ['11-disney-resort-to-huaqiao', '11', '嘉定新城', 'right'], ['11-north-jiading-to-disney-resort', '11', '嘉定新城', 'right'], ['11-disney-resort-to-north-jiading', '11', '嘉定新城', 'right'],
    ['11-huaqiao-to-disney-resort', '11', '南翔', 'left'], ['11-disney-resort-to-north-jiading', '11', '曹杨路', 'right'], ['11-north-jiading-to-disney-resort', '11', '真如', 'right'], ['11-disney-resort-to-huaqiao', '11', '真如', 'left'], ['11-disney-resort-to-huaqiao', '11', '三林', 'left'],
    ['13-zhangjiang-road-to-jinyun-road', '13', '世博大道', 'left'], ['13-jinyun-road-to-zhangjiang-road', '13', '世博大道', 'right'], ['14-fengbang-to-guiqiao-road', '14', '曹杨路', 'left'], ['14-guiqiao-road-to-fengbang', '14', '曹杨路', 'right'],
    ['15-gucun-park-to-zizhu-hi-tech-park', '15', '古浪路', 'left'], ['15-zizhu-hi-tech-park-to-gucun-park', '15', '长风公园', 'right'],
    ['16-longyang-road-to-dishui-lake', '16', '书院', 'right'], ['16-dishui-lake-to-longyang-road', '16', '临港大道', 'left'],
    ...(['16-longyang-road-to-dishui-lake', '16-dishui-lake-to-longyang-road'] as const).flatMap((id) => [
      [id, '16', '龙阳路', U2, 'all'], [id, '16', '龙阳路', id === LAKE ? 'left' : 'right', 'express'], [id, '16', '龙阳路', id === LAKE ? 'left' : 'right', 'direct'], [id, '16', '滴水湖', U2, 'all'], [id, '16', '滴水湖', id === LAKE ? 'left' : 'right', 'express'], [id, '16', '滴水湖', id === LAKE ? 'left' : 'right', 'direct'], [id, '16', '惠南', 'right', 'express'],
    ] as const),
    ['18-hangtou-to-kangwen-road', '18', '御桥', 'left'], ['18-kangwen-road-to-hangtou', '18', '御桥', 'right'], ['18-hangtou-to-kangwen-road', '18', '平凉路', 'right'], ['18-hangtou-to-kangwen-road', '18', '康文路', 'right'], ['18-kangwen-road-to-hangtou', '18', '康文路', 'left'],
    ['pujiang-huizhen-road-to-shendu-highway', 'pujiang', '沈杜公路', 'both'], ['pujiang-shendu-highway-to-huizhen-road', 'pujiang', '沈杜公路', 'both'],
  ]
  for (const [route, line, name, side, service] of cases) {
    const fact = doorOf(route, idOf(line, name), service)
    assert.equal(fact.side, side, `${route} ${name} ${service ?? ''}`)
    // 未知的要说得出为什么，也不能标成有资料
    assert.deepEqual([fact.level === 'unknown', fact.why !== null], side === null ? [true, true] : [false, false], `${route} ${name}`)
    assert.ok(fact.source !== null && doorSourceOf(fact.source).url.startsWith('https://'))
  }
})

test('没登记过的站、交路、开法一律未知，不按「其余都在左边」去猜', () => {
  for (const fact of [doorOf('1-xinzhuang-to-fujin-road', '1/将来的站'), doorOf('19-新线', '1/xujiahui'), doorOf('1-xinzhuang-to-fujin-road', '9/xujiahui')]) assert.deepEqual([fact.side, fact.why, fact.level, fact.source], [null, 'absent', 'unknown', null])
})

interface RawRule { side: string | null; why?: string; level: string; source: string; routes: string[]; stations: string[]; note?: string }
interface RawDoors { sources: Record<string, Record<string, string>>; lines: Record<string, RawRule[]>; platforms: { station: string }[]; forms: { source: string }[] }
/** 换资料时会出的差错，逐种弄坏一份副本 */
test('坏资料早报：缺站、重复、写错编号、站不在这条交路上、没有来源、未知却写了侧、新增了站', () => {
  const spoil = (change: (raw: RawDoors) => void, pack: ShanghaiNetwork = network): string => { const raw = structuredClone(DOOR_CONFIG) as RawDoors; change(raw); return doorProblems(raw, pack).join('；') }
  const first = (raw: RawDoors, line: string): RawRule => raw.lines[line]?.[0] ?? assert.fail()
  assert.match(spoil((raw) => { first(raw, '1').stations.shift() }), /没有写/)
  assert.match(spoil((raw) => { const rule = first(raw, '1'); raw.lines['1']?.push({ ...rule, side: 'right', stations: rule.stations.slice(0, 1) }) }), /写了两次/)
  assert.match(spoil((raw) => { first(raw, '3').stations.push('3/没有这站') }), /没有车站/)
  assert.match(spoil((raw) => { first(raw, '5').stations.push('5/wenjing-road') }), /写了两次|不停/)
  assert.match(spoil((raw) => { first(raw, '7').routes.push('8-shiguang-road-to-shendu-highway') }), /不是这条线的交路/)
  assert.match(spoil((raw) => { first(raw, '12').source = '没有这个' }), /来源/)
  assert.match(spoil((raw) => { delete raw.sources['wiki-4']?.scope }), /缺 scope/)
  assert.match(spoil((raw) => { first(raw, '13').side = '左' }), /侧/)
  assert.match(spoil((raw) => { const rule = first(raw, '14'); rule.side = null }), /未知/)
  assert.match(spoil((raw) => { delete raw.lines['15'] }), /15/)
  // 推出来的侧不写怎么推，也不收
  assert.match(spoil((raw) => { const rule = raw.lines['3']?.find(({ level }) => level === 'inferred') ?? assert.fail(); delete rule.note }), /没有等级或来源/)
  assert.match(spoil((raw) => { const [form] = raw.forms; if (form) form.source = 'x' }), /来源/)
  const grown = structuredClone(network), route = grown.routes.find(({ id }) => id === '18-hangtou-to-kangwen-road') ?? assert.fail()
  route.stops.push({ station: '18/south-jiangyang-road', node: null, m: route.lengthM })
  assert.match(spoil(() => undefined, grown), /18\/south-jiangyang-road.*没有写/)
})

test('宝山路分方向的站台号、港城路同层换乘、西岑折扇屋顶都有出处；站台号不拿来推开门侧', () => {
  const at = '3/baoshan-road'
  assert.deepEqual([platformOf('3-shanghai-south-railway-station-to-north-jiangyang-road', at), platformOf('3-north-jiangyang-road-to-shanghai-south-railway-station', at), platformOf('4-inner', '4/baoshan-road'), platformOf('4-outer', '4/baoshan-road')].map((fact) => fact?.value), ['3', '2', '3', '1'])
  assert.equal(platformOf('1-xinzhuang-to-fujin-road', '1/xujiahui'), null)
  assert.deepEqual([stationFormOf('6/gangcheng-road')?.form, stationFormOf('10/gangcheng-road')?.form, stationFormOf('17/xicen')?.form, stationFormOf('17/zhujiajiao')], ['same-level', 'same-level', 'fan-roof', null])
  assert.equal(stationFormOf('6/gangcheng-road')?.with, '10')
})
