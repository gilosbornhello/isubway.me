import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { contentHash } from '../../src/line/hash.ts'
import { createProjection, unpackLine } from '../../src/line/shanghai-geo.ts'
import { UNKNOWN_FIELDS, type MetroRoute, type ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { buildNetwork } from '../../tools/shanghai-network.ts'
import { decodeGeo, type SourceFile } from '../../tools/shanghai-source.ts'
import { plainShanghai } from '../helpers/plain-network.ts'
import { isSwapped, MOVED, rawAt } from './shanghai-berths.shared.ts'

const read = (path: string) => JSON.parse(readFileSync(new URL(`../../data/${path}`, import.meta.url), 'utf8'))
const net: ShanghaiNetwork = read('shanghai/network.json')
const metro: SourceFile = read('shanghai/source/metro.json')
/** 不套用停靠站纠错的结果，用来检验原图事实；net 是纠错后的运行时数据 */
const untouched = buildNetwork(metro, read('lines/cn-shanghai-1/alignment.seed.json').origin, { version: 'test', attribution: 'x', license: 'x', licenseUrl: 'x', dataUrl: 'x' })
/** 没套结构资料之前的，用来核原始标签和逐点线形 */
const plain = plainShanghai(net)
const stationOf = new Map(net.stations.map((s) => [s.id, s]))
const nameOf = (id: string) => stationOf.get(id)?.name.zh ?? assert.fail(id)
const routesOf = (line: string) => net.routes.filter((r) => r.line === line)
const stopNames = (route: MetroRoute) => route.stops.map((s) => nameOf(s.station))
const from = (line: string, first: string, last: string) =>
  routesOf(line).find((r) => stopNames(r)[0] === first && stopNames(r).at(-1) === last) ?? assert.fail(`${line} ${first}→${last}`)
const mainRoutes = net.routes.filter((r) => net.lines.some((l) => l.id === r.line))

test('19 条线、44 条有向全停站交路；磁浮单列', () => {
  assert.deepEqual(net.lines.map((l) => l.id), [...Array.from({ length: 18 }, (_, i) => String(i + 1)), 'pujiang'])
  assert.equal(mainRoutes.length, 44)
  const count = Object.fromEntries(net.lines.map((l) => [l.id, l.routes.length]))
  assert.deepEqual([count['5'], count['10'], count['11']], [4, 4, 4])
  assert.ok(net.lines.filter((l) => !['5', '10', '11'].includes(l.id)).every((l) => l.routes.length === 2))
  assert.deepEqual(net.separateLines.map((l) => [l.id, l.mode, l.routes.length]), [['maglev', 'maglev', 2]])
  assert.equal(net.lines.find((l) => l.id === 'pujiang')?.mode, 'light_rail')
})

test('每条线的站数：原图与快照关系一致；运行时只有 9、14 号线因纠错不同', () => {
  const counts = (lines: ShanghaiNetwork['lines']) => Object.fromEntries(lines.map((l) => [l.id, l.stations.length]))
  const source = { 1: 28, 2: 31, 3: 29, 4: 26, 5: 19, 6: 28, 7: 33, 8: 30, 9: 34, 10: 37, 11: 40, 12: 32, 13: 31, 14: 31, 15: 30, 16: 13, 17: 14, 18: 31, pujiang: 6 }
  assert.deepEqual(counts(untouched.lines), source)
  assert.deepEqual(counts(net.lines), { ...source, 9: 35, 14: 30 })
})

test('分支、环线和起讫', () => {
  from('5', '莘庄', '奉贤新城'); from('5', '闵行开发区', '莘庄')
  from('10', '虹桥火车站', '基隆路'); from('10', '基隆路', '航中路')
  from('11', '嘉定北', '迪士尼'); from('11', '迪士尼', '花桥')
  from('17', '虹桥火车站', '西岑'); from('pujiang', '沈杜公路', '汇臻路')
  assert.deepEqual(routesOf('4').map((r) => [r.id, r.loop, r.stops.length]).sort(), [['4-inner', 'inner', 26], ['4-outer', 'outer', 26]])
  assert.ok(net.routes.filter((r) => r.line !== '4').every((r) => r.loop === null))
  // 内圈顺时针：靠右行车时在里侧
  assert.deepEqual(stopNames(routesOf('4').find((r) => r.loop === 'inner') ?? assert.fail()).slice(0, 4), ['宜山路', '虹桥路', '延安西路', '中山公园'])
})

test('官方通告核过的延伸：18 号线二期 5 站，2 号线蟠祥路·国家会计学院', () => {
  const north = stopNames(from('18', '航头', '康文路'))
  assert.deepEqual(north.slice(-6), ['长江南路', '通南路', '长江西路', '爱辉路', '呼兰路', '康文路'])
  assert.ok(!net.stations.some((s) => s.name.zh.includes('江杨南路')))
  const west = stopNames(from('2', '浦东1号2号航站楼', '蟠祥路·国家会计学院'))
  assert.equal(west.length, 31)
  assert.ok(net.stations.find((s) => s.name.zh === '蟠祥路·国家会计学院')?.aliases.includes('蟠祥路'))
})

test('两个方向站序互为倒序，环线按环比较', () => {
  for (const route of net.routes) {
    const other = net.routes.find((r) => r.id === route.opposite) ?? assert.fail(route.id)
    assert.equal(other.opposite, route.id)
    const a = route.stops.map((s) => s.station), b = other.stops.map((s) => s.station).reverse()
    const shift = route.loop ? b.indexOf(a[0] ?? '') : 0
    assert.deepEqual(a, [...b.slice(shift), ...b.slice(0, shift)], route.id)
    assert.equal(new Set(a).size, a.length, `${route.id} 有重复站`)
  }
})

/** 不用生成器的代码：从事实子集独立走一遍关系成员 */
function walkSource(route: MetroRoute) {
  const byId = new Map(metro.elements.map((e) => [`${e.type}/${e.id}`, e]))
  const relation = byId.get(`relation/${route.relation}`) ?? assert.fail()
  const project = createProjection(read('lines/cn-shanghai-1/alignment.seed.json').origin).toLocal
  const points: { x: number; y: number }[] = [], at = new Map<number, number>()
  let end = -1
  for (const id of relation.ways ?? []) {
    const way = byId.get(`way/${id}`) ?? assert.fail()
    const marks = way.marks ?? []
    assert.ok(end === -1 || marks[0]?.[1] === end, `${route.id} 在 way ${id} 断开或反向`)
    end = marks.at(-1)?.[1] ?? -1
    const line = unpackLine(way.line ?? []).map((p) => project(decodeGeo(p)))
    const base = points.length === 0 ? 0 : points.length - 1
    points.push(...(points.length === 0 ? line : line.slice(1)))
    for (const [index, node] of marks) if (!at.has(node)) at.set(node, base + index)
  }
  const along = [0]
  points.slice(1).forEach((p, i) => along.push((along[i] ?? 0) + Math.hypot(p.x - (points[i]?.x ?? 0), p.y - (points[i]?.y ?? 0))))
  return { points, along, at, stops: relation.stops ?? [] }
}

for (const [label, network] of [['原图', untouched], ['运行时', plain]] as const) test(`${label}：线形逐点取自关系成员，误差不超过 1 cm；停靠点里程误差不超过 5 cm`, () => {
  for (const route of network.routes) {
    const raw = walkSource(route)
    // 换过股道的几段另由 shanghai-berths.test.ts 对公开轨道核；其余每一点照旧对关系成员。原图没有换，id 对不上表
    const id = network === plain ? route.id : '', moved = MOVED[id]
    const all = route.tracks.flatMap((i, k) => unpackLine(network.tracks[i]?.points ?? []).slice(k === 0 ? 0 : 1))
    let along = 0
    const built = all.filter((p, i) => { const q = all[i - 1]; if (q) along += Math.hypot(p[0] - q[0], p[1] - q[1]) / 100; return rawAt(id, along) !== null })
    const kept = raw.points.filter((_, i) => !isSwapped(id, raw.along[i] ?? assert.fail()))
    assert.equal(built.length, kept.length, route.id)
    built.forEach(([x, y], i) => {
      const p = kept[i] ?? assert.fail()
      assert.ok(Math.hypot(x / 100 - p.x, y / 100 - p.y) <= 0.01, `${route.id} 第 ${i} 点`)
    })
    assert.ok(Math.abs(route.lengthM - (raw.along.at(-1) ?? 0) - (moved?.longerM ?? 0)) <= 0.05, route.id)
    // 停靠点和过站点合起来，正好是关系里的全部成员；推定位置没有节点，由 shanghai-corrections.test.ts 核对
    const mapped = [...route.stops, ...route.passes].sort((p, q) => p.m - q.m).flatMap(({ node, m }) => (node === null ? [] : [{ node, m }]))
    const nodes = raw.stops.map(([node]) => node).filter((node) => !isSwapped(id, raw.along[raw.at.get(node) ?? -1] ?? NaN))
    assert.equal(nodes.length, raw.stops.length - (moved?.swaps.length ?? 0), route.id)
    assert.equal(mapped.length, nodes.length - (route.loop ? 1 : 0), route.id)
    mapped.forEach((stop, i) => {
      assert.equal(stop.node, nodes[i])
      assert.ok(Math.abs((rawAt(id, stop.m) ?? NaN) - (raw.along[raw.at.get(stop.node) ?? -1] ?? NaN)) <= 0.05, `${route.id} ${stop.node}`)
    })
  }
})

test('4 号线首尾同点；3、4 号线在虹桥路至宝山路共用轨道', () => {
  for (const route of routesOf('4')) {
    const first = unpackLine(net.tracks[route.tracks[0] ?? -1]?.points ?? [])[0]
    const last = unpackLine(net.tracks[route.tracks.at(-1) ?? -1]?.points ?? []).at(-1)
    assert.deepEqual(first, last)
  }
  const shared = (a: string, b: string) => {
    const [p, q] = [a, b].map((id) => net.routes.find((r) => r.id === id) ?? assert.fail(id))
    const nodes = new Set(p?.stops.map((s) => s.node))
    return q?.stops.filter((s) => nodes.has(s.node)).map((s) => nameOf(s.station)) ?? []
  }
  const nine = ['虹桥路', '延安西路', '中山公园', '金沙江路', '曹杨路', '镇坪路', '中潭路', '上海火车站', '宝山路']
  assert.deepEqual(shared('3-shanghai-south-railway-station-to-north-jiangyang-road', '4-inner'), nine)
  // 外圈在宝山路用另一个停靠点，之后才并入 3 号线轨道
  assert.deepEqual(shared('3-north-jiangyang-road-to-shanghai-south-railway-station', '4-outer'), nine.slice(0, -1).reverse())
  const group = net.nameGroups.find((g) => g.name === '宝山路') ?? assert.fail()
  assert.ok(group.near && group.spreadM < 20)
})

test('短线、大站车、直达车只作记录，不混进全停站交路', () => {
  assert.deepEqual(net.otherServices.map((s) => [s.line, s.kind]).sort(), [['1', 'short'], ['1', 'short'], ['16', 'express'], ['16', 'express'], ['16', 'express'], ['16', 'express']])
  const used = new Set(net.routes.map((r) => r.relation))
  assert.ok(net.otherServices.every((s) => !used.has(s.relation) && s.note))
  assert.ok(routesOf('16').every((r) => r.stops.length === 13))
  const relations = metro.elements.filter((e) => e.type === 'relation').map((e) => e.id).sort()
  assert.deepEqual([...used, ...net.otherServices.map((s) => s.relation)].sort(), relations, '52 条关系每条都有去向')
})

test('地下、高架、地面、未知只按标签判断，layer 异常不当深度', () => {
  // 换股道换上去的轨道有自己的公开原件，一样查标签
  const added: SourceFile = read('shanghai/source/corrections/berths.json')
  const tagsIn = ({ elements }: SourceFile) => new Map(elements.filter((e) => e.type === 'way').map((e) => [e.id, e.tags]))
  const mapped = tagsIn(metro), addedTags = tagsIn(added)
  for (const track of plain.tracks) {
    const tagsOf = track.part ? addedTags : mapped
    const tags = tagsOf.get(track.way) ?? assert.fail()
    if (track.part && track.level === 'inferred') {
      // 没有桥隧标签的渡线照相邻正线推，要写明
      assert.ok(!tags['bridge'] && tags['tunnel'] !== 'yes' && track.note)
      assert.equal(track.layerTag, tags['layer'] ?? null)
      continue
    }
    if (track.structure === 'underground') assert.equal(tags['tunnel'], 'yes')
    else if (track.structure === 'elevated') assert.equal(tags['bridge'], 'yes')
    else assert.ok(!tags['bridge'] && tags['tunnel'] !== 'yes')
    assert.equal(track.level, { underground: 'public', elevated: 'public', surface: 'inferred', unknown: 'unknown' }[track.structure])
    assert.equal(track.layerTag, tags['layer'] ?? null)
  }
  assert.equal(net.tracks.find((t) => t.way === 1555339501)?.layerTag, '-51')
  assert.ok(net.findings.some((f) => f.line === '8' && f.note.includes('-51')))
  // 地图标签只说穿过楼体；两头都是地面，另一份资料按地面写，等级推定
  assert.equal(plain.tracks.find((t) => t.way === 1356811212)?.structure, 'unknown', '穿过楼体不等于地下')
  assert.deepEqual([net.tracks.find((t) => t.way === 1356811212)].map((t) => [t?.structure, t?.level]), [['surface', 'inferred']])
})

test('站名更正有依据；原图里疑似缺站只列待核，不编位置', () => {
  const fix = net.corrections.find((c) => c.node === 7116961652) ?? assert.fail()
  assert.deepEqual([fix.raw, fix.used, fix.station], ['东昌路', '浦东南路', '14/south-pudong-road'])
  assert.match(fix.evidence, /name:zh/)
  assert.deepEqual([...new Set(net.corrections.map((c) => c.used))], ['National Exhibition and Convention Center', '蟠祥路·国家会计学院', '浦东南路'])
  assert.deepEqual(net.stations.filter((s) => s.nameEnLevel === 'inferred').map((s) => s.name.zh), ['通南路', '长江西路', '爱辉路', '呼兰路'])
  const gap = untouched.findings.find((f) => f.line === '9' && f.kind === 'suspected-missing-station') ?? assert.fail()
  assert.match(gap.note, /金桥.*金海路/)
  assert.ok(!untouched.stations.some((s) => s.name.zh === '金吉路'))
})

test('同名异站分开：2 号线与 14 号线的浦东南路是两座站，徐家汇三线相近', () => {
  assert.equal(net.stations.filter((s) => s.name.zh === '浦东南路').length, 2)
  const group = (name: string) => net.nameGroups.find((g) => g.name === name) ?? assert.fail(name)
  assert.equal(group('浦东南路').near, false)
  assert.ok(group('浦东南路').spreadM > 550)
  assert.deepEqual([group('徐家汇').near, group('徐家汇').stations.length], [true, 3])
  assert.equal(group('龙阳路').stations.length, 5)
  assert.ok(net.nameGroups.every((g) => g.level === 'inferred' && g.note))
})

test('缺项明确写未知；只有三站样板标为可驾驶', () => {
  for (const field of UNKNOWN_FIELDS) assert.deepEqual([net.unknowns[field].value, net.unknowns[field].level], [null, 'unknown'])
  assert.deepEqual(net.drivable.map((d) => [d.line, d.pack, nameOf(d.fromStation), nameOf(d.toStation)]), [['1', 'cn-shanghai-1', '徐家汇', '常熟路']])
})

test('署名、许可和哈希', async () => {
  assert.equal(net.attribution, '© OpenStreetMap contributors')
  assert.equal(net.licenseUrl, 'https://opendatacommons.org/licenses/odbl/1-0/')
  assert.ok(net.sources['osm-metro']?.caveat.includes('2026-12-23'))
  assert.equal(net.hash, await contentHash(net))
})
