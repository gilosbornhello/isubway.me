import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { after, test } from 'node:test'
import { BufferGeometry, DoubleSide, Mesh, MeshBasicMaterial, Raycaster, Vector3, type Vector2 } from 'three'
import { BEIJING } from '../../src/line/cities/beijing.ts'
import { TOKYO } from '../../src/line/cities/tokyo.ts'
import { MOSCOW } from '../../src/line/cities/moscow.ts'
import { NEWYORK } from '../../src/line/cities/newyork.ts'
import { GUANGZHOU } from '../../src/line/cities/guangzhou.ts'
import { SHENZHEN } from '../../src/line/cities/shenzhen.ts'
import { openEntry, type CityEntry } from '../../src/line/city-entry.ts'
import { resetCity } from '../../src/line/city-facts.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiCity, ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { eyeOf } from '../../src/world/camera.ts'
import { openSection } from '../../src/world/city.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { buildLandmarks } from '../../src/world/city-landmarks.ts'
import { createCityUniforms, type CityUniforms } from '../../src/world/city-material.ts'
import { drawSights } from '../../src/world/city-sights.ts'
import { sectionPoints, zoomSceneOf } from '../../src/world/city-view.ts'
import { createRoutePath } from '../../src/world/exterior.ts'
import { CHASE_AT, createZoomRig, distanceAt } from '../../src/world/zoom.ts'
import { readRise } from '../../tools/city-rise.ts'

// 车停在或开过地标外形里面、下面时，从车外看：地标在镜头这一侧剖开，镜头不在任何外形里，看得见车。

const read = <T>(city: string, path: string): T => JSON.parse(readFileSync(new URL(`../../data/${city}/${path}`, import.meta.url), 'utf8')) as T
after(() => resetCity())
const CELL_M = 40, EYE_CLEAR_M = 8, STEP_M = 80

/** 和 city-material.ts 的 openSight 同一条规则 */
function isCut({ cover: { value: [p0, p1, p2] }, sightM: { value: s } }: CityUniforms, at: Vector3): boolean {
  if (!p0 || !p1 || !p2) return false
  const awayFrom = (p: Vector2, q: Vector2) => { const dx = q.x - p.x, dz = q.y - p.y, t = Math.max(0, Math.min(1, ((at.x - p.x) * dx + (at.z - p.y) * dz) / Math.max(dx * dx + dz * dz, 1e-4))); return Math.hypot(at.x - p.x - dx * t, at.z - p.y - dz * t) }
  const a = awayFrom(p0, p1), b = awayFrom(p1, p2), [from, to] = a < b ? [p0, p1] : [p1, p2]
  return at.y > s.x && Math.min(a, b) < ((to.x - from.x) * (at.z - p1.y) > (to.y - from.y) * (at.x - p1.x) ? s.y : s.z)
}

interface Found { readonly name: string; /** 车头正上方盖着地标 */ readonly isUnder: boolean; readonly before: number; readonly after: number; readonly near: number }
function look(city: string, places: ShanghaiCity['landmarks']): Found[] {
  const network = read<ShanghaiNetwork>(city, 'network.json'), routes = createShanghaiRoutes(network), heights = createTrackHeights(network, readRise(city)), names = new Map(network.stations.map(({ id, name }) => [id, name.zh]))
  const { geometry } = buildLandmarks(places, (pen) => drawSights(pen)), position = geometry.getAttribute('position'), index = geometry.index ?? assert.fail()
  const cells = new Map<string, number[]>()
  for (let t = 0; t < index.count; t += 3) {
    const v = [0, 1, 2].map((k) => index.getX(t + k)), xs = v.map((i) => position.getX(i)), zs = v.map((i) => position.getZ(i))
    for (let i = Math.floor(Math.min(...xs) / CELL_M); i <= Math.floor(Math.max(...xs) / CELL_M); i++) for (let j = Math.floor(Math.min(...zs) / CELL_M); j <= Math.floor(Math.max(...zs) / CELL_M); j++) {
      const key = `${i},${j}`, own = cells.get(key)
      if (own) own.push(...v); else cells.set(key, v)
    }
  }
  const material = new MeshBasicMaterial({ side: DoubleSide }), out = new Map<string, Found>()
  const seen = new Set<string>()
  for (const { id, stops } of network.routes) {
    const route = routes.route(id), path = createRoutePath(route, heights.along(id)), berths = stops.map(({ station }) => ({ m: route.stop(station).m, name: names.get(station) ?? station }))
    const between = Array.from({ length: Math.floor(route.lengthM / STEP_M) }, (_, i) => (i + 1) * STEP_M).map((m) => ({ m, name: `${berths.filter((stop) => stop.m <= m).at(-1)?.name ?? ''}以后` }))
    for (const { m, name } of [...berths, ...between]) {
      const here = path.frame.at(m), spotKey = `${name}${Math.round(here.x / STEP_M)},${Math.round(here.z / STEP_M)}`
      if (seen.has(spotKey)) continue
      seen.add(spotKey)
      // 屋顶可能有几百米宽，先看近处有没有地标
      const own: number[] = []
      for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) own.push(...cells.get(`${Math.floor(here.x / CELL_M) + i},${Math.floor(here.z / CELL_M) + j}`) ?? [])
      if (own.length === 0) { if (!out.has(name)) out.set(name, { name, isUnder: false, before: 0, after: 0, near: Infinity }); continue }
      const mesh = new Mesh(new BufferGeometry().setAttribute('position', position).setIndex(own), material), rig = createZoomRig(), where = zoomSceneOf(path, m, eyeOf(path.frame, m))
      rig.jump(CHASE_AT)
      for (let i = 0; i < 200; i++) rig.advance(1 / 30, where)
      const pose = rig.pose(where), eye = new Vector3(pose.x, pose.y - path.groundY, pose.z), uniforms = createCityUniforms(), ray = new Raycaster()
      const { points, aboveM } = sectionPoints(path, m)
      uniforms.eyeAt.value.copy(eye); uniforms.coverM.value.set(aboveM, 34)
      points.forEach(({ x, z }, i) => uniforms.cover.value[i]?.set(x, z))
      openSection(uniforms, distanceAt(CHASE_AT), 1)
      let before = 0, after = 0, near = Infinity
      const cast = (way: Vector3, isEye: boolean): void => {
        const longM = way.length()
        ray.set(eye, way.normalize()); ray.far = longM
        const hits = ray.intersectObject(mesh)
        if (hits.length > 0) before++
        const left = hits.filter(({ point }) => !isCut(uniforms, point))
        if (isEye) near = Math.min(near, ...left.map(({ distance }) => distance)); else if (left.length > 0) after++
      }
      // 车身两侧和车顶；地下的只看得到车顶附近
      for (let back = 4; back < 60; back += 8) for (const high of [2, 3.8]) { const at = path.frame.at(m - back); cast(new Vector3(at.x, at.y + high - path.groundY, at.z).sub(eye), false) }
      // 头顶有没有盖着，四面有没有贴着墙
      cast(new Vector3(0, 60, 0), true)
      for (let k = 0; k < 16; k++) for (const up of [-0.3, 0, 0.4]) cast(new Vector3(Math.cos(k * Math.PI / 8), up, Math.sin(k * Math.PI / 8)).multiplyScalar(EYE_CLEAR_M * 1.2), true)
      ray.set(new Vector3(here.x, here.y - path.groundY + 4, here.z), new Vector3(0, 1, 0)); ray.far = 500
      const isUnder = ray.intersectObject(mesh).length > 0
      mesh.geometry.dispose()
      const old = out.get(name)
      out.set(name, { name, isUnder: isUnder || old?.isUnder === true, before: Math.max(before, old?.before ?? 0), after: Math.max(after, old?.after ?? 0), near: Math.min(near, old?.near ?? Infinity) })
    }
  }
  return [...out.values()]
}

const MUST: Readonly<Record<string, readonly string[]>> = { shanghai: ['虹桥火车站', '虹桥2号航站楼', '浦东1号2号航站楼', '上海南站', '上海火车站'], shenzhen: ['深圳北站', '机场'], guangzhou: ['广州南站'], beijing: ['北京南站', '大兴机场'] }
for (const [city, entry] of [['shanghai', null], ['shenzhen', SHENZHEN], ['guangzhou', GUANGZHOU], ['beijing', BEIJING], ['tokyo', TOKYO], ['newyork', NEWYORK], ['moscow', MOSCOW]] as readonly (readonly [string, CityEntry | null])[]) test(`${city}：停在地标里的站，车外镜头看得见车`, async (t) => {
  let places: ShanghaiCity['landmarks'] = []
  resetCity()
  if (entry) await openEntry(entry, async (url) => JSON.parse(await readFile(new URL(url), 'utf8')) as unknown)
  else places = read<ShanghaiCity>(city, 'city.json').landmarks
  const found = look(city, places)
  t.diagnostic(found.filter(({ isUnder, before }) => isUnder || before > 0).map(({ name, isUnder, before, after, near }) => `${name}${isUnder ? '（在下面）' : ''} ${before}→${after} ${near === Infinity ? '' : near.toFixed(1)}`).join('；'))
  for (const name of MUST[city] ?? []) assert.ok(found.some((own) => own.name.includes(name)), `${name} 没有查到`)
  assert.deepEqual(found.filter(({ after, near }) => after > 0 || near < EYE_CLEAR_M), [])
})
