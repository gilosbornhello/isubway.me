import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { gzipSync } from 'node:zlib'
import { unpackLine } from '../../src/line/shanghai-geo.ts'
import { buildFeet, footOf, undoFloatPredictor } from '../../tools/city-sights-foot.ts'
import { describe } from '../../tools/city-sights-md.ts'
import type { Fact, Sights, Unknown } from '../../tools/city-sights-schema.ts'
import { chainsOf, seaOf, slimRing } from '../../tools/city-sights-sea.ts'
import { blocksOf, ringToLineM, seenFrom, structureOf, type Stop } from '../../tools/city-sights-view.ts'
import { buildSights, frameOf, lineName, MOST_BYTES, readFacts, readFeet, readRailPieces, readSightPack } from '../../tools/city-sights.ts'
import { decodeAll, readStreetFiles } from '../../tools/street-check.ts'
import type { Step } from '../../tools/street-encode.ts'
import { areaOf, boxOf, isInRing, isSimple, type Ring } from '../../tools/street-shape.ts'

// 深圳、广州、北京、东京、纽约、莫斯科的地标、水面和山：每个数有来源或理由，位置互相不打架，和街道里的楼对得上号。还没进画面，由画地标的那条线来接。

const DATA = join(import.meta.dirname, '../../data'), CITIES = ['shenzhen', 'guangzhou', 'beijing', 'tokyo', 'newyork', 'moscow'].filter((city) => existsSync(join(DATA, city, 'city-sights.json')))
const json = <T>(...path: string[]): T => JSON.parse(readFileSync(join(DATA, ...path), 'utf8')) as T
const ringOf = (flat: readonly number[]): Ring => unpackLine(flat).map(([x, y]): Step => [x / 100, -y / 100])
const spotOf = ([x = 0, y = 0]: readonly number[]): Step => [x / 100, -y / 100]
interface RailFile { stops: { name: string }[]; tracks: { structure: string; points: number[] }[] }

test('海岸线：海在右手边，断在边上的沿边接成圈，海里的岛是洞', () => {
  const at = new Map<number, Step>([[1, [-10, 50]], [2, [50, 50]], [3, [110, 50]], [4, [40, 70]], [5, [40, 80]], [6, [60, 80]], [7, [60, 70]]])
  const way = (id: number, refs: number[]) => ({ id, refs, tags: { natural: 'coastline' } })
  // 岸从西到东，右手边是南；岛绕着走时水也在右手边，地图上是逆时针
  const pack = { ways: [way(1, [1, 2]), way(2, [2, 3]), way(3, [4, 5, 6, 7, 4])], at: (id: number) => { const p = at.get(id); return p ? { lat: p[1], lon: p[0] } : null } }
  assert.deepEqual(chainsOf(pack.ways), [[1, 2, 3], [4, 5, 6, 7, 4]])
  const [sea, ...rest] = seaOf(pack, ({ lat, lon }) => [lon, lat], { x0: 0, z0: 0, x1: 100, z1: 100 })
  assert.equal(rest.length, 0)
  assert.equal(Math.abs(areaOf(sea?.outer ?? [])), 5000)
  assert.ok(isInRing(sea?.outer ?? [], 50, 90) && !isInRing(sea?.outer ?? [], 50, 10))
  assert.equal(sea?.holes.length, 1)
})

test('水边化简：不超过给的误差，也不自交', () => {
  // 一条细长的水湾，两岸各有小弯，粗化简会让两岸碰上
  const bank = Array.from({ length: 60 }, (_, i): Step => [i * 10, 8 * Math.sin(i / 2)]), ring = [...bank, ...bank.map(([x, z]): Step => [x, z + 3]).reverse()], slim = slimRing(ring, 20)
  assert.ok(isSimple(slim) && slim.length < ring.length)
  assert.deepEqual(slimRing([[0, 0], [50, 1], [100, 0], [100, 100], [0, 100]], 5), [[0, 0], [100, 0], [100, 100], [0, 100]])
})

test('外接矩形：宽的一边由东向南转多少度', () => {
  assert.deepEqual(frameOf([[0, 0], [40, 0], [40, 10], [0, 10]]), { at: [2000, -500], turnDeg: 0, wideM: 40, deepM: 10 })
  const c = Math.cos(Math.PI / 6), s = Math.sin(Math.PI / 6), turned = ([[0, 0], [40, 0], [40, 10], [0, 10]] as const).map(([x, z]): Step => [x * c - z * s, x * s + z * c])
  assert.equal(frameOf(turned).turnDeg, 30)
})

test('看得见：高楼挡在中间就不算，地下站不算，太小不算', () => {
  const stop = (name: string, x: number, structure: Stop['structure']): Stop => ({ name, line: '1号线', at: [x, 0], structure })
  const stops = [stop('近', -1000, 'elevated'), stop('地下', -900, 'underground'), stop('远', -30000, 'elevated')], target = { at: [0, 0] as Step, baseM: 0, topM: 300, rings: [[[-20, -20], [20, -20], [20, 20], [-20, 20]] as Ring] }
  const wall = (heightM: number) => blocksOf([{ id: 1, ring: [{ x: -500, z: -50 }, { x: -480, z: -50 }, { x: -480, z: 50 }, { x: -500, z: 50 }], heightM, heightLevel: 'public', use: 'office', useLevel: 'public' }])
  const names = (heightM: number, humps: Parameters<typeof seenFrom>[3] = []) => seenFrom(stops, target, wall(heightM), humps).map(({ name }) => name)
  assert.deepEqual(names(50), ['近'])
  assert.deepEqual(names(150), [])
  assert.deepEqual(names(50, [{ at: [-500, 0], topM: 400, radiusM: 300 }]), [])
  assert.equal(structureOf({ railway: 'subway', layer: '-2' }), 'underground')
})

test('山脚：取一圈里偏低的数；低处的测高点优先，半山腰的步道标高不算', () => {
  // 山顶 100 m，400 m 外是平地；东边半圈的楼把地表抬到 60 m
  const top = { lat: 30, lon: 110, m: 100 }, east = (m: number) => ({ lat: 30, lon: 110 + m / (111_320 * Math.cos(Math.PI / 6)) }), heightAt = ({ lon }: { lon: number }) => (lon > 110 ? 60 : 20)
  assert.equal(footOf(top, heightAt, []).footM.value, 20)
  const slope = { osm: 'node/1', m: 58, ...east(400) }, low = { osm: 'node/2', m: 24, ...east(-400) }, faraway = { osm: 'node/3', m: 5, ...east(-900) }, off = { osm: 'node/4', m: 50, ...east(-420) }
  assert.deepEqual([footOf(top, heightAt, [slope]).footM.value, footOf(top, heightAt, [slope]).survey], [20, undefined])
  const both = footOf(top, heightAt, [slope, low, faraway, off])
  assert.deepEqual([both.footM.value, both.survey?.osm, both.apart.map(({ osm }) => osm)], [24, 'node/2', ['node/4']])
})

test('高程文件的浮点差分：还原成原来的数', () => {
  const heights = [12.5, -3, 943.75], bytes = new Uint8Array(12), view = new DataView(new ArrayBuffer(4))
  heights.forEach((own, x) => { view.setFloat32(0, own); for (let k = 0; k < 4; k++) bytes[k * 3 + x] = view.getUint8(k) })
  assert.deepEqual([...undoFloatPredictor(bytes.map((own, i) => own - (bytes[i - 1] ?? 0)), 3)], heights)
})

for (const city of CITIES) {
  const own = json<Sights>(city, 'city-sights.json'), facts = readFacts(join(DATA, city)), { sights, bridges, hills, lakes, sources } = own
  // 没有站场股道的城市，用线网自己的轨道
  const rails = existsSync(join(DATA, city, 'streets/rails.json')) ? json<RailFile>(city, 'streets/rails.json') : { stops: [], ...json<Pick<RailFile, 'tracks'>>(city, 'network.json') }, openTracks = rails.tracks.filter(({ structure }) => structure !== 'underground').map(({ points }) => ringOf(points)), files = readStreetFiles(join(DATA, city, 'streets'))
  const rings = sights.flatMap(({ name, parts }) => parts.map(({ outline }) => ({ name, ring: ringOf(outline) })))

  test(`${city}：每个公开数都指到一条登记过的来源，推定和不知道的都写了理由`, () => {
    const list: [string, Fact | Unknown][] = [
      ...sights.flatMap(({ name, parts, floors, built, baseM }): [string, Fact | Unknown][] => [...parts.map(({ topM }): [string, Fact] => [name, topM]), [name, floors], [name, built], ...(baseM ? [[name, baseM] as [string, Fact]] : [])]),
      ...bridges.flatMap(({ name, topM, mainSpanM, cablesPerSide, built }): [string, Fact | Unknown][] => [[name, topM], [name, mainSpanM], [name, built], ...(cablesPerSide ? [[name, cablesPerSide] as [string, Fact]] : [])]),
      ...hills.flatMap(({ name, topM, radiusM }): [string, Fact][] => [[name, topM], [name, radiusM]]),
    ], used = new Set(['osm', ...hills.flatMap(({ footM }) => [footM.source ?? '', ...(footM.other ?? []).map(({ source }) => source)])])
    for (const [name, fact] of list) {
      if (fact.value === 'unknown') { assert.ok(fact.why.length > 4, name); continue }
      assert.ok(fact.value > 0, name)
      for (const key of [...(fact.level === 'public' || fact.source !== undefined ? [fact.source ?? ''] : []), ...(fact.other ?? []).map(({ source }) => source)]) { assert.ok(sources[key], `${name} 的来源 ${key} 没有登记`); used.add(key) }
      if (fact.level === 'inferred') assert.ok((fact.why ?? '').length > 6, `${name} 没写推定理由`)
    }
    for (const { name, shape } of sights) { if (shape.level === 'public') { assert.ok(sources[shape.source ?? ''], name); used.add(shape.source ?? '') } else assert.ok((shape.why ?? '').length > 6, name) }
    assert.deepEqual(Object.keys(sources).filter((key) => !used.has(key)), [], '登记了却没用到的来源')
    for (const { publisher, title, url, checked } of Object.values(sources)) assert.ok(publisher && title && /^https:\/\/[^/]+\/.+/.test(url) && /^\d{4}-\d\d-\d\d$/.test(checked), url)
  })

  // 北京多几处：补了故宫、天坛、天安门广场这一批
  const most = city === 'beijing' ? 30 : 20
  test(`${city}：12 到 ${most} 处，编号不重复，三项外形都写了，压缩后不超过 40 KB`, () => {
    assert.ok(sights.length >= 12 && sights.length <= most)
    const ids = [...sights, ...bridges, ...hills, ...lakes].map(({ id }) => id)
    assert.equal(new Set(ids).size, ids.length)
    for (const id of ids) assert.match(id, /^[a-z0-9-]+$/)
    for (const { osm } of [...sights.flatMap(({ parts }) => parts), ...bridges, ...hills, ...lakes.filter(({ kind }) => kind !== 'sea')]) assert.match(osm, /^(way|relation|node)\/\d+$/)
    for (const { name, look, shape } of sights) assert.ok([look, shape.plan, shape.taper, shape.crown].every((text) => text.length > 1), name)
    assert.ok(gzipSync(readFileSync(join(DATA, city, 'city-sights.json')), { level: 9 }).length <= MOST_BYTES)
  })

  test(`${city}：外框不自交、不互相叠，不落水；宽深和外框相符`, () => {
    for (const { name, ring } of rings) {
      assert.ok(ring.length >= 3 && isSimple(ring), name)
      for (const other of rings) if (other.ring !== ring) assert.ok(!ring.some(([x, z]) => isInRing(other.ring, x, z)) || other.name === name, `${name} 压着${other.name}`)
    }
    for (const { name, parts, overWater } of sights) for (const { at, wideM, deepM, outline } of parts) {
      const ring = ringOf(outline), [x, z] = spotOf(at)
      assert.ok(wideM >= deepM && Math.abs(areaOf(ring)) <= wideM * deepM * 1.01, name)
      if (overWater) { assert.match(name, /桥$/); continue }
      for (const lake of lakes) assert.ok(!isInRing(ringOf(lake.outline), x, z) || lake.holes.some((hole) => isInRing(ringOf(hole), x, z)), `${name} 落在${lake.name}里`)
    }
  })

  test(`${city}：水面不自交，洞在里面`, () => {
    for (const { name, outline, holes, areaKm2 } of lakes) {
      const ring = ringOf(outline)
      assert.ok(isSimple(ring) && areaKm2 > 0, name)
      for (const hole of holes) { const inner = ringOf(hole), hit = inner.filter(([x, z]) => isInRing(ring, x, z)).length; assert.ok(hit > inner.length / 2, `${name} 的岛在外面`) }
    }
  })

  test(`${city}：山脚不压露天轨道；露天轨道穿过外框的都标了`, () => {
    for (const { name, at, radiusM } of hills) { const spot = spotOf(at); for (const line of openTracks) assert.ok(ringToLineM([[spot, spot, spot]], line) > radiusM.value, `${name} 压着轨道`) }
    // 两份轨道同出一源，但取的日子不同，差几米不算
    for (const { name, parts, overOpenTrack, near } of sights) if (!overOpenTrack) assert.ok(near.openDistanceM > 0, name); else assert.ok(openTracks.some((line) => ringToLineM(parts.map(({ outline }) => ringOf(outline)), line) === 0), name)
  })

  test(`${city}：车站都在线网里`, () => {
    const network = json<{ stations: { name: { zh: string } }[] }>(city, 'network.json'), known = new Set([...rails.stops.map(({ name }) => name), ...network.stations.map(({ name }) => name.zh)].map((name) => name.replace(/站$/, '')))
    for (const { name, near, seenFrom: { stations, count } } of sights) {
      assert.ok(count >= stations.length && stations.length <= 8, name)
      for (const station of [near.station, ...stations]) assert.ok(known.has(station), `${name}：没有${station}站`)
    }
  })

  test(`${city}：让开的楼按编号找得到，而且真的叠着；没列的不在外框正中`, () => {
    assert.equal(own.streetsVersion, files.index.version, '街道换了版，要重跑 tools/city-sights.ts')
    const buildings = decodeAll(files, []).flatMap((tile) => tile.buildings.map((building) => ({ tile: tile.key, building, ring: building.ring.map(({ x, z }): Step => [x, z]) }))), byId = new Map(buildings.map((one) => [`${one.tile}/${one.building.id}`, one]))
    for (const { name, parts, streets } of sights) {
      const outlines = parts.map(({ outline }) => ringOf(outline))
      for (const { tile, id } of streets) {
        const one = byId.get(`${tile}/${id}`)
        assert.ok(one, `${name} 的 ${tile}/${id} 不在了，要重跑 tools/city-sights.ts`)
        const a = boxOf(one.ring)
        assert.ok(outlines.some((ring) => { const b = boxOf(ring); return a.x0 < b.x1 && a.x1 > b.x0 && a.z0 < b.z1 && a.z1 > b.z0 }), name)
      }
      const listed = new Set(streets.map(({ tile, id }) => `${tile}/${id}`))
      for (const part of parts) { const [x, z] = spotOf(part.at); for (const { tile, building, ring } of buildings) if (!listed.has(`${tile}/${building.id}`) && isInRing(ring, x, z)) assert.fail(`${name} 正中还有 ${tile}/${building.id}`) }
    }
  })

  test(`${city}：说明和数据是同一次生成的，没有写招牌和敏感地点`, () => {
    const text = readFileSync(join(DATA, city, 'city-sights.md'), 'utf8'), bytes = gzipSync(readFileSync(join(DATA, city, 'city-sights.json')), { level: 9 }).length
    assert.equal(text, describe(facts, own, bytes, readFeet(join(DATA, city))))
    assert.doesNotMatch(JSON.stringify([sights, bridges, hills, lakes]), /军事|部队|军营|看守所|监狱|雷达站|玉泉山|中南海|商标|标志牌/)
  })

  const cache = process.env['OSM_CACHE']
  test(`${city}：由提取包重跑，结果一样`, { skip: cache && existsSync(join(cache, facts.extract)) ? false : '本机没有提取包' }, () => {
    assert.deepEqual(JSON.parse(JSON.stringify(buildSights(facts, readSightPack(facts, cache ?? ''), files, readRailPieces(join(DATA, city)), readFeet(join(DATA, city))))), own)
  })

  test(`${city}：山画的高度是海拔减山脚海拔，立在山上的塔跟着减；Copernicus 的声明原句都在`, () => {
    for (const { name, topM, footM, riseM, radiusM } of hills) {
      assert.ok(footM.level === 'inferred' && (footM.why ?? '').length > 6 && footM.value >= 0, name)
      assert.ok(Math.abs(topM.value - footM.value - riseM) < 0.06 && riseM > 20, `${name} 高出山脚 ${riseM} m`)
      assert.ok(radiusM.value <= riseM * 4, name)
    }
    for (const { name, baseM, baseRiseM } of sights) assert.ok(baseM ? baseRiseM !== undefined && baseRiseM > 0 && baseRiseM <= baseM.value : baseRiseM === undefined, name)
    if (hills.length === 0) { assert.equal(own.notices, undefined, '没有用高程，不写它的声明'); return }
    const text = readFileSync(join(DATA, city, 'city-sights.md'), 'utf8')
    assert.equal(own.notices?.length, 2)
    for (const line of own.notices ?? []) assert.ok(text.includes(line))
    assert.match(own.notices?.join() ?? '', /produced using Copernicus WorldDEM™-90 © DLR e\.V\. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved/)
  })

  const dem = process.env['DEM_CACHE']
  test(`${city}：山脚海拔由高程原件重跑，结果一样`, { skip: cache && dem && existsSync(join(cache, facts.extract)) && existsSync(join(dem, 'glo-90')) ? false : '本机没有高程原件' }, () => {
    assert.deepEqual(JSON.parse(JSON.stringify(buildFeet(city, cache ?? '', dem ?? ''))), readFeet(join(DATA, city)))
  })
}

test('线路名：按各城的写法取，合开的交路和邻城的不算', () => {
  const { lineNames } = readFacts(join(DATA, 'shenzhen'))
  assert.equal(lineName({ lineNames }, '地铁 6号线支线：深理工 -> 光明城'), '6 号线支线')
  assert.equal(lineName({ lineNames }, '深圳地铁13号线: 后海 → 德雅路'), '13 号线')
  assert.equal(lineName({ lineNames }, '地铁 2&8号线：溪涌 → 赤湾') || null, null)
  assert.equal(lineName({ lineNames }, '港鐵東鐵綫 MTR East Rail Line'), null)
})
