import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { afterEach, test } from 'node:test'
import { InstancedMesh, Vector3, type BufferGeometry } from 'three'
import { resetCity } from '../../src/line/city-facts.ts'
import { fleetOf, shapeOf } from '../../src/line/metro-fleet.ts'
import { mainGaugeOf, powerOf, powerProblems, railOf } from '../../src/line/metro-power.ts'
import type { CityPack } from '../../src/line/city-pack.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { createCityUniforms } from '../../src/world/city-material.ts'
import { openTracks, verges } from '../../src/world/city-viaducts.ts'
import { berthOf, createExterior, createRoutePath, WAY_QUADS, type ExteriorPath } from '../../src/world/exterior.ts'
import { withMate } from '../../src/world/exterior-path.ts'
import type { TrackFrame } from '../../src/world/frame.ts'
import { mainRailAround, PART, planMainRail, type MainTrack } from '../../src/world/main-rail.ts'
import { thirdRailAt, thirdRailSpans, THIRD_RAIL, TOP_RAIL } from '../../src/world/power-draw.ts'
import { powerParts, powerSentence } from '../../src/ui/power-note.ts'
import { contactOf, mainRailGauge, supplyOf, trackLooksOf } from '../../src/world/power-supply.ts'
import { railAtOf } from '../../src/world/rail-gauge.ts'

// 画出来的两根钢轨、车轮和第三轨，跟各线资料里的轨距、取电面一致。逐条线量网格上的点，不看算式。
afterEach(() => resetCity())
const read = (city: string, name: string): unknown => JSON.parse(readFileSync(new URL(`../../data/${city}/${name}.json`, import.meta.url), 'utf8'))
const CITIES = ['shanghai', 'beijing', 'shenzhen', 'guangzhou', 'tokyo', 'newyork', 'moscow'] as const
function openCity(city: string): ShanghaiNetwork {
  resetCity(city === 'shanghai' ? null : { id: city, files: { 'metro-fleets': read(city, 'metro-fleets'), 'metro-power': read(city, 'metro-power') } })
  return read(city, 'network') as ShanghaiNetwork
}
/** 资料里的轨距。没有走行轨的是 null；上海没有逐线写，都是 1435 */
const gaugesOf = (city: string): ((line: string) => number | null) => {
  if (city === 'shanghai') return () => 1435
  const { lines } = read(city, 'pack') as CityPack
  return (line) => lines[line]?.gaugeMm.value ?? null
}
interface Point { readonly at: Vector3; readonly lateral: number; readonly height: number; readonly aheadM: number }
/** 网格上的点换到一条中线上：离中线多远、离轨面多高 */
function along(points: readonly Vector3[], frame: TrackFrame, m: number): Point[] {
  const origin = frame.at(m), sin = Math.sin(origin.heading), cos = Math.cos(origin.heading)
  return points.flatMap((at) => {
    const aheadM = (at.x - origin.x) * sin - (at.z - origin.z) * cos
    if (Math.abs(aheadM) > 14) return []
    const own = frame.at(m + aheadM)
    return [{ at, aheadM, lateral: (at.x - own.x) * Math.cos(own.heading) + (at.z - own.z) * Math.sin(own.heading), height: at.y - own.y }]
  })
}
/** 照量轨距的办法：轨顶下 16 mm 处，两根轨头内侧面之间最近的距离，毫米 */
function gaugeOf(points: readonly Point[], guessM: number): number {
  const widthAt = (heightM: number): number => {
    const level = points.filter(({ height, lateral }) => Math.abs(height - heightM) < 0.0012 && Math.abs(Math.abs(lateral) - guessM) < 0.03), left = level.filter(({ lateral }) => lateral < 0), right = level.filter(({ lateral }) => lateral > 0)
    return Math.min(...left.flatMap((a) => right.map((b) => a.at.distanceTo(b.at))))
  }
  const top = widthAt(-0.002), low = widthAt(-0.04)
  return 1000 * (top + (low - top) * 14 / 38)
}
const verticesOf = (geometry: BufferGeometry): Vector3[] => { const at = geometry.getAttribute('position'); return Array.from({ length: geometry.drawRange.count / 6 * 4 }, (_, i) => new Vector3().fromBufferAttribute(at, i)) }

for (const city of CITIES) test(`${city}：逐条线，本线和对面的两根钢轨、车轮照资料的轨距，第三轨照资料的取电面`, (t) => {
  const network = openCity(city), routes = createShanghaiRoutes(network), heights = createTrackHeights(network), gaugeIn = gaugesOf(city), lines = new Set<string>()
  let most = 0
  for (const { id, line, stops } of network.routes) {
    // 上海磁浮只在图上，没有配车
    if (lines.has(line) || !network.lines.some((own) => own.id === line)) continue
    lines.add(line)
    const wantMm = gaugeIn(line), route = routes.route(id), other = routes.route(route.info.opposite), shape = shapeOf(fleetOf(id)), looks = trackLooksOf(line)
    const path: ExteriorPath = { ...withMate(createRoutePath(route, heights.along(id), berthOf(shape)), route, other, heights.along(other.id)), ...looks }
    const exterior = createExterior({ path, vehicle: shape, uniforms: createCityUniforms() })
    // 对面的轨道只在两股并着走的地方画，挑一处两股离得不远的
    const middles = stops.slice(1).map(({ m }, i) => (m + (stops[i]?.m ?? 0)) / 2), m = middles.find((own) => Math.abs(path.mate?.offsetAt(own) ?? 99) < 7) ?? middles[0] ?? 0, origin = path.frame.at(m)
    exterior.update({ frontM: m, doorProgress: 0, origin, grown: 1, lidM: 6.2, isAlone: true })
    const way = verticesOf(exterior.way.geometry), all = way.map((p) => p.clone().add(new Vector3(origin.x, origin.y, origin.z)))
    most = Math.max(most, way.length / 4)
    const own = along(all, path.frame, m), say = `${city} ${line}`
    if (shape.isTyred || wantMm === null) { exterior.dispose(); assert.equal(railOf(line)?.gaugeMm, undefined, say); if (shape.isTyred) assert.equal(own.some(({ lateral, height }) => Math.abs(Math.abs(lateral) - THIRD_RAIL.lateralM) < 0.05 && Math.abs(height - THIRD_RAIL.contactM) < 0.01), false, `${say} 走导向梁，旁边没有第三轨`); continue }
    const guessM = wantMm / 2000 + 0.0002
    assert.ok(Math.abs(gaugeOf(own, guessM) - wantMm) < 1.5, `${say} 本线 ${gaugeOf(own, guessM)}，资料 ${wantMm}`)
    const { mate } = path, awayM = mate?.offsetAt(m)
    if (mate && awayM && Math.abs(awayM) < 7 && Math.abs(awayM) > 3) { const there = along(all, mate.frame, m), mm = gaugeOf(there, guessM); if (Number.isFinite(mm)) assert.ok(Math.abs(mm - wantMm) < 1.5, `${say} 对面 ${mm}，资料 ${wantMm}`) }
    // 车轮踏面骑在钢轨正上方；第三轨和靴子
    const cars = exterior.group.children.flatMap((mesh) => (mesh instanceof InstancedMesh && mesh.name !== 'pantographs' ? verticesOf((mesh as InstancedMesh<BufferGeometry>).geometry) : []))
    const railM = railAtOf(looks), wheels = cars.filter(({ y }) => y < 0.05 && y > -0.001).map(({ x }) => Math.abs(x))
    assert.ok(wheels.length > 0 && Math.abs((Math.min(...wheels) + Math.max(...wheels)) / 2 - railM) < 0.002, `${say} 车轮 ${Math.min(...wheels)}—${Math.max(...wheels)}，钢轨 ${railM}`)
    if (supplyOf(line) === 'third-rail') {
      const isTop = contactOf(line) === 'top', at = thirdRailAt(path), topM = isTop ? TOP_RAIL.contactM : THIRD_RAIL.contactM, near = (wantM: number, within: number) => own.filter(({ lateral, height }) => Math.abs(Math.abs(lateral) - at) < within && Math.abs(height - wantM) < 0.004)
      assert.equal(path.isTopContact ?? false, isTop, say)
      if (thirdRailSpans(path).some(({ fromM, toM }) => m > fromM + 20 && m < toM - 20)) {
        assert.ok(near(topM, 0.045).length > 0, `${say} 第三轨的接触面`)
        // 防护板：从上面取电的平架在轨上，中间空 8 cm；从下面取电的贴着轨顶盖着
        assert.equal(near(TOP_RAIL.contactM + TOP_RAIL.gapM, 0.11).length > 0, isTop, `${say} 防护板`)
      }
      const shoes = cars.filter(({ x, y }) => Math.abs(Math.abs(x) - at) < 0.06 && y < 0.3), lowM = Math.min(...shoes.map(({ y }) => y)), highM = Math.max(...shoes.map(({ y }) => y))
      assert.ok(shoes.length > 0 && (isTop ? lowM > topM && lowM < topM + 0.01 && highM < topM + TOP_RAIL.gapM : highM < topM && highM > topM - 0.01), `${say} 靴子 ${lowM}—${highM}，接触面 ${topM}`)
    }
    exterior.dispose()
  }
  assert.deepEqual([...lines].sort(), network.lines.filter(({ id }) => network.routes.some(({ line }) => line === id)).map(({ id }) => id).sort())
  t.diagnostic(`最多 ${most} 块`)
  assert.ok(most < WAY_QUADS)
})

test('取电面照核对过的说法：北京 7 号线从下面、别的 750 V 从上面，燕房线两说并列，磁浮和导向梁不算', () => {
  const by = (city: string, side: string): string[] => { const network = openCity(city); return network.lines.map(({ id }) => id).filter((id) => powerOf(id)?.value === 'third-rail' && railOf(id)?.contact?.value === side).sort() }
  assert.deepEqual([by('beijing', 'top').length, by('beijing', 'bottom'), by('beijing', 'beam')], [15, ['7'], ['s1']])
  assert.deepEqual([railOf('yanfang')?.contact?.value, railOf('yanfang')?.contact?.claims?.map(({ value }) => value), contactOf('yanfang'), supplyOf('s1')], [null, ['top', 'bottom'], 'top', null])
  assert.deepEqual([by('tokyo', 'top'), by('shenzhen', 'bottom'), by('guangzhou', 'bottom'), railOf('apm')?.contact?.value], [['ginza', 'marunouchi', 'marunouchi-branch'], ['3', '6'], ['14', '14b', '21', '4', '5', '6'], null])
  const newyork = openCity('newyork'); assert.ok(newyork.lines.every(({ id }) => railOf(id)?.contact?.value === 'top' && railOf(id)?.contact?.level === 'inferred'))
  assert.deepEqual([by('moscow', 'bottom').length, by('shanghai', 'bottom')], [17, ['16', '17']])
})

test('全城图上贴地的钢轨也跟着轨距；普通的 1435 mm 不写', () => {
  const marksOf = (city: string) => { const network = openCity(city); return new Set(verges(openTracks(network, createTrackHeights(network), undefined, (line) => trackLooksOf(line).gaugeM)).map(({ color }) => color[2])) }
  assert.deepEqual(marksOf('shanghai'), new Set([0]))
  assert.deepEqual(marksOf('moscow'), new Set([-railAtOf({ gaugeM: 1.52 })]))
  assert.ok([...marksOf('tokyo')].includes(-railAtOf({ gaugeM: 1.067 })))
})

test('沿途国铁和私铁：东京照线名分 1067、1372、1435，画出来也是', () => {
  openCity('tokyo')
  assert.deepEqual(['山手線', undefined, '東北新幹線', '京成本線', '京浜急行電鉄本線', '京王電鉄京王線', '京王電鉄井の頭線'].map((name) => mainRailGauge(name)), [1.067, 1.067, 1.435, 1.435, 1.435, 1.372, 1.067])
  openCity('shanghai')
  assert.deepEqual([mainGaugeOf('京沪线'), mainRailGauge(undefined)], [null, null])
  const trackOf = (gaugeM?: number): MainTrack => ({ id: 1, points: [{ x: 0, z: 0 }, { x: 0, z: -100 }], power: 'none', bridge: false, tunnel: false, layer: 0, ends: [-1, -1], ...(gaugeM && { gaugeM }) })
  for (const gaugeM of [undefined, 1.067, 1.372, 1.52]) {
    const { quads } = mainRailAround(planMainRail({ tracks: [trackOf(gaugeM)], points: [], platforms: [], roadsOn: () => [], coverAt: () => Infinity, isRoofed: () => false }), { x: 0, z: -50 })
    const xs = quads.filter(({ part, normal }) => part === PART.steel && normal[1] === 1).flatMap(({ corners }) => corners.map(({ x }) => Math.abs(x))), bed = quads.find(({ part }) => part === PART.ballast) ?? assert.fail()
    assert.ok(Math.abs(2 * Math.min(...xs) - (gaugeM ?? 1.435)) < 0.003, `${gaugeM} ${2 * Math.min(...xs)}`)
    // 着色器里的轨线画在 0.7525，要落在同一处
    const [corner] = bed.corners, [mark] = bed.at
    assert.ok(corner && mark && Math.abs(0.7525 * (corner.x / mark[0]) - railAtOf(gaugeM === undefined ? {} : { gaugeM })) < 1e-9)
  }
})

test('坏资料早报：第三轨的线漏写取电面、未知却给了值、推定没有理由、只并列一种说法、轨距写成米', () => {
  type Raw = { rails: Record<string, { gaugeMm?: unknown; contact?: Record<string, unknown> }> }
  const { lines } = read('beijing', 'network') as ShanghaiNetwork, spoil = (change: (raw: Raw) => void): string => { const raw = structuredClone(read('beijing', 'metro-power')) as Raw; change(raw); return powerProblems(raw, lines).join() }
  const contactIn = (raw: Raw, id: string) => raw.rails[id]?.contact ?? assert.fail(id)
  assert.equal(spoil(() => {}), '')
  assert.match(spoil((raw) => { delete raw.rails['1']?.contact }), /1 没有写从第三轨的哪一面取电/)
  assert.match(spoil((raw) => { contactIn(raw, 'yanfang')['value'] = 'top' }), /yanfang 从哪一面取电/)
  assert.match(spoil((raw) => { delete contactIn(raw, '18')['note'] }), /18 从哪一面取电/)
  assert.match(spoil((raw) => { (contactIn(raw, 'yanfang')['claims'] as unknown[]).pop() }), /yanfang 从哪一面取电/)
  assert.match(spoil((raw) => { const own = raw.rails['1']; if (own) own.gaugeMm = 1.435 }), /1 的轨距不对/)
})

test('每座城的供电文件都过检查，轨距和 pack 对得上', () => {
  for (const city of ['bangkok', 'berlin', 'chicago', 'delhi', 'hongkong', 'istanbul', 'london', 'madrid', 'moscow', 'osaka', 'riyadh', 'tehran', 'sfbay', 'tokyo', 'washington', 'wuhan']) {
    if (!existsSync(new URL(`../../data/${city}/network.json`, import.meta.url))) continue
    const { lines } = read(city, 'network') as ShanghaiNetwork, power = read(city, 'metro-power') as { lines: Record<string, { value: unknown }>; rails?: Record<string, { gaugeMm?: number }> }, gaugeIn = gaugesOf(city)
    assert.deepEqual(powerProblems(power, lines), [], city)
    for (const { id } of lines) if (gaugeIn(id) !== null && power.lines[id]?.value !== 'guide-rail') assert.equal(power.rails?.[id]?.gaugeMm ?? 1435, gaugeIn(id), `${city} ${id}`)
  }
})

test('供电轨还没有画的线，画面不画第三轨，页面上也不说第三轨', () => {
  for (const [city, line] of [['beijing', 's1'], ['guangzhou', 'apm']] as const) {
    openCity(city)
    assert.equal(supplyOf(line), null, line)
    assert.equal(powerSentence(line), '供电轨在这条线上还没有画', line)
  }
  for (const city of ['beijing', 'guangzhou', 'shenzhen', 'tokyo', 'newyork', 'moscow']) for (const { id } of openCity(city).lines) assert.equal(powerParts(id)?.name === '第三轨', supplyOf(id) === 'third-rail', `${city} ${id}`)
})
