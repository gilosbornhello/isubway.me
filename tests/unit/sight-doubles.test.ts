import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { bareGround } from '../../src/line/city-network-load.ts'
import { openCity, resetCity, type CityFile } from '../../src/line/city-facts.ts'
import { createCityMask } from '../../src/line/shanghai-mask.ts'
import type { Landmark, ShanghaiCity, ShanghaiCorridor, ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { realBody } from '../../src/world/building-body.ts'
import { isWithin, type Ring } from '../../src/world/building-shape.ts'
import { clearOf } from '../../src/world/building-yield.ts'
import { pathPoints } from '../../src/line/shanghai-city.ts'
import { buildLandmarks } from '../../src/world/city-landmarks.ts'
import { SIGHT_DATA, sightGrounds } from '../../src/world/city-sights-data.ts'
import { decodeAll, readStreetFiles } from '../../tools/street-check.ts'

// 地标有自己的外形。街道资料里同一栋楼的真实外框不能再画一遍。

after(() => resetCity())
const at = (city: string, file: string): URL => new URL(`../../data/${city}/${file}`, import.meta.url)
const read = <T>(city: string, name: string): T => JSON.parse(readFileSync(at(city, `${name}.json`), 'utf8')) as T
/** 真楼最多有这么大一部分伸进地标外框：两份资料的边线差一两米，或者是和地标连着的另一栋 */
const MOST_SHARE = 0.1, STEP_M = 1.5
const boxOf = (ring: Ring) => ({ x0: Math.min(...ring.map(({ x }) => x)), x1: Math.max(...ring.map(({ x }) => x)), z0: Math.min(...ring.map(({ z }) => z)), z1: Math.max(...ring.map(({ z }) => z)) })

type Spot = { x: number; z: number }
type Shape = { readonly name: string; readonly rings: readonly { readonly ring: Ring; readonly fromM: number }[] }
/** 老登记里的地标没有外框，照画出来的形体俯视量，fromM 是离地多高：挑檐底下的矮房和它不打架，贴地的铺装也不算 */
const LOW_M = 3
function drawnRings(landmark: Landmark): Shape['rings'] {
  const { geometry } = buildLandmarks([landmark]), at = geometry.getAttribute('position'), index = geometry.index ?? assert.fail()
  return Array.from({ length: index.count / 3 }, (_, i) => [0, 1, 2].map((k) => index.getX(i * 3 + k)))
    .filter((corners) => Math.max(...corners.map((k) => at.getY(k))) > LOW_M)
    .map((corners) => ({ ring: corners.map((k): Spot => ({ x: at.getX(k), z: at.getZ(k) })), fromM: Math.min(...corners.map((k) => at.getY(k))) }))
    .filter(({ ring: [a, b, c] }) => a && b && c && Math.abs((b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x)) > 0.5)
}

/** 每处地标，压着它的真楼有几栋不画，还画着的伸进来多少 */
function doublesOf(city: string): { name: string; hidden: number; most: number }[] {
  resetCity()
  const files: Partial<Record<CityFile, unknown>> = { 'city-sights': read(city, 'city-sights'), 'sight-shapes': read(city, 'sight-shapes') }
  if (city !== 'shanghai') openCity({ id: city, files })
  const network = read<ShanghaiNetwork>(city, 'network'), { city: ground, corridor } = city === 'shanghai' ? { city: read<ShanghaiCity>(city, 'city'), corridor: read<ShanghaiCorridor>(city, 'corridor') } : bareGround(network)
  const isClear = clearOf(createCityMask(ground, { ...corridor, water: [...corridor.water, ...sightGrounds()] }, network))
  const houses = decodeAll(readStreetFiles(fileURLToPath(at(city, 'streets'))), []).flatMap(({ buildings }) => buildings).map((house) => ({ house, box: boxOf(house.ring) }))
  const shapes: Shape[] = [...ground.landmarks.filter((one) => one.at).map((one) => ({ name: one.name.zh, rings: drawnRings(one) })), ...SIGHT_DATA.sights.map(({ name, parts }) => ({ name, rings: parts.map(({ outline }) => ({ ring: pathPoints([...outline]), fromM: 0 })) }))]
  return shapes.map(({ name, rings }) => {
    const outlines = rings.map((own) => ({ ...own, box: boxOf(own.ring) }))
    let hidden = 0, most = 0
    for (const { house, box } of houses) {
      const hit = outlines.filter((own) => own.fromM < house.heightM && own.box.x0 < box.x1 && own.box.x1 > box.x0 && own.box.z0 < box.z1 && own.box.z1 > box.z0)
      if (hit.length === 0) continue
      let all = 0, inside = 0
      for (let x = box.x0 + STEP_M / 2; x < box.x1; x += STEP_M) for (let z = box.z0 + STEP_M / 2; z < box.z1; z += STEP_M) if (isWithin(house.ring, { x, z })) { all++; if (hit.some(({ ring }) => isWithin(ring, { x, z }))) inside++ }
      if (inside === 0) continue
      const body = realBody(house)
      if (body && isClear(body)) most = Math.max(most, inside / all)
      else hidden++
    }
    return { name, hidden, most }
  })
}

for (const [city, famous] of Object.entries({ shanghai: '上海中心大厦', shenzhen: '平安金融中心', guangzhou: '广州塔', beijing: '国家大剧院', tokyo: '东京晴空塔', newyork: '法院广场一号', moscow: '联邦大厦' })) test(`${city}：地标有自己的外形，真楼的外框不再画一遍`, () => {
  const all = doublesOf(city)
  for (const { name, most } of all) assert.ok(most <= MOST_SHARE, `${name} 压着一栋还在画的真楼，伸进来 ${(most * 100).toFixed(0)}%`)
  // 街道资料里确实有这一栋，是让开了才没画，不是本来就没有
  assert.ok((all.find(({ name }) => name === famous)?.hidden ?? 0) > 0, famous)
})
