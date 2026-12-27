// 普查示意楼：照游戏的做法在一座城的轨道两边排示意街区，去掉让开的，数剩下的有几栋落在水面、岛、广场和公园里。
// 真实的面取自原始包，不是成品，所以成品漏了哪一片也数得出来。只读不写。
// 用法：OSM_CACHE=… node --import tsx tools/street-sketch.ts data/beijing/streets/source.json [换一份成品的目录] [--around]
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { bareGround } from '../src/line/city-network-load.ts'
import type { CityEntry } from '../src/line/city-entry.ts'
import { openCity } from '../src/line/city-facts.ts'
import { createCityMask, type CityMask } from '../src/line/shanghai-mask.ts'
import { createShanghaiRoutes } from '../src/line/shanghai-route.ts'
import type { ShanghaiCity, ShanghaiCorridor, ShanghaiNetwork } from '../src/line/shanghai-schema.ts'
import { createStreetTiles } from '../src/line/street-tiles-load.ts'
import { GROUND, readAreas, readIslands } from './street-areas.ts'
import { decodeAll, readStreetFiles } from './street-check.ts'
import { boxOf, createGrid, isInRing } from './street-shape.ts'
import { readCity, readConfig, steps } from './street-source.ts'
import { wildIn } from './street-wild.ts'

/** 真实街道读到这么远，再远的楼反正不让 */
const NEAR_M = 1400, STEP_M = 1000, MOST_PLACES = 20
/** 地标和市中心地下站周围看这么远；示意楼到这么高就算显眼 */
const AROUND_M = 300, HIGH_M = 40
type What = '岛' | '水面' | '湿地' | '树林' | '广场' | '公园'
interface Spot { readonly what: What; readonly osm: string; readonly name: string | undefined; count: number; x: number; z: number }

/** 各城入口里写的中心和资料，入口没写的游戏就读不到，这里也不读。没有入口的城还没接进游戏，用线网原点 */
async function entryOf(id: string): Promise<Pick<CityEntry, 'centre' | 'files'> | undefined> {
  const path = new URL(`../src/line/cities/${id}.ts`, import.meta.url)
  if (!existsSync(path)) return undefined
  return Object.values(await import(path.href) as Record<string, unknown>).find((own): own is CityEntry => typeof own === 'object' && own !== null && 'centre' in own && 'files' in own)
}

/** 排一遍示意楼，去掉让开的 */
async function sketch(configPath: string, made: string) {
  const { config, dir } = readConfig(configPath), home = dirname(dir), read = <T>(name: string): T => JSON.parse(readFileSync(join(home, `${name}.json`), 'utf8')) as T, network = read<ShanghaiNetwork>('network')
  const isShanghai = config.city === 'shanghai'
  if (!isShanghai) {
    const entry = await entryOf(config.city), files = Object.fromEntries(Object.keys(entry?.files ?? {}).map((name) => [name, read<unknown>(name)]))
    openCity({ id: config.city, name: config.name, ...(entry && { centre: entry.centre }), files })
  }
  // 这几个模块一载入就定下是哪座城
  const [{ createBlocks }, { createAreas, quartersAt }, { schematicBody }, { takenBy }, { createStreetPlan }, { sightGrounds, sightCores }] = await Promise.all([import('../src/world/city-blocks.ts'), import('../src/world/city-districts-areas.ts'), import('../src/world/building-body.ts'), import('../src/world/building-yield.ts'), import('../src/world/city-street-plan.ts'), import('../src/world/city-sights-data.ts')])
  const { city, corridor: mapped } = isShanghai ? { city: read<ShanghaiCity>('city'), corridor: read<ShanghaiCorridor>('corridor') } : bareGround(network), corridor = { ...mapped, water: [...mapped.water, ...sightGrounds()] }
  const routes = createShanghaiRoutes(network), names = new Map(network.stations.map(({ id, name }) => [id, name.zh]))
  const stops = network.routes.flatMap((info) => { const route = routes.route(info.id); return info.stops.map(({ m, station }) => { const { x, z } = route.poseAt(Math.min(m, route.lengthM)); return { x, z, name: names.get(station) ?? '' } }) })
  const mask = createCityMask(city, corridor, network)
  let plan = null
  try { const work = createStreetPlan({ network, city, corridor }); for (;;) { const step = work.next(); if (step.done) { plan = step.value; break } } } catch { /* 没有街景资料的城排不出沿途街道，只少让几栋 */ }
  const beside: CityMask = { ...mask, coverAt: (x, z, marginM = 0) => { const own = mask.coverAt(x, z, marginM); return own === 'open' && plan?.reserves(x, z, marginM) ? 'road' : own } }
  const blocks = createBlocks({ mask: beside, stops, areas: createAreas(quartersAt(stops)), cores: city.landmarks.flatMap(({ at, heightM }) => (at && (heightM.value ?? 0) >= 300 ? [{ x: at[0] / 100, z: -at[1] / 100 }] : [])).concat(sightCores(300)) })

  // 轨道每 100 m 一点，落在哪些 1 km 方格附近就从那里取一圈街区
  const near = new Set<string>(), tracks = createGrid<{ x: number; z: number }>(steps(NEAR_M))
  for (const { id } of network.routes) { const route = routes.route(id); for (let m = 0; m < route.lengthM; m += 100) { const { x, z } = route.poseAt(m), key = `${Math.round(x / 100)},${Math.round(z / 100)}`; if (near.has(key)) continue; near.add(key); tracks.add({ x, z }, { x0: steps(x), x1: steps(x), z0: steps(z), z1: steps(z) }) } }
  const isNear = (x: number, z: number): boolean => tracks.near({ x0: steps(x), x1: steps(x), z0: steps(z), z1: steps(z) }, steps(NEAR_M)).some((own) => Math.hypot(own.x - x, own.z - z) <= NEAR_M)
  const centres = new Set([...near].map((key) => { const [i = 0, j = 0] = key.split(',').map(Number); return `${Math.round(i * 100 / STEP_M)},${Math.round(j * 100 / STEP_M)}` })), cells = new Map<number, readonly Parameters<typeof schematicBody>[0][]>()
  for (const key of centres) { const [i = 0, j = 0] = key.split(',').map(Number); for (const cell of blocks.nearCells(i * STEP_M, j * STEP_M, NEAR_M + STEP_M)) cells.set(cell.key, cell.blocks) }

  const street = readStreetFiles(made), problems: string[] = [], tiles = decodeAll(street, problems), taken = takenBy(createStreetTiles(street.index, { tile: () => Promise.reject(new Error('用不着')) }), tiles)
  if (problems.length > 0) throw new Error(problems.join('\n'))
  const every = [...cells.values()].flat().filter(({ x, z }) => isNear(x, z)), all = every.filter(({ baseM }) => baseM === 0), isLeft = (block: (typeof every)[number]) => { const body = schematicBody(block); return body !== null && !taken(body) }, left = all.filter(isLeft)
  return { config, home, network, city, routes, names, stops, street, tiles, all, left, high: () => every.filter((block) => block.baseM + block.heightM >= HIGH_M && isLeft(block)) }
}

export async function survey(configPath: string, cache: string, made = dirname(resolve(configPath))): Promise<string> {
  const { config, stops, street, tiles, all, left } = await sketch(configPath, made)

  // 没配 open 的城（上海只报不改），普查时也照同样的远近看
  const whole = readCity(configPath, cache, { open: config.open ?? { note: '普查', reachM: NEAR_M } }), areas = readAreas(whole, []), grid = createGrid<{ what: What; osm: string; name: string | undefined; holes: readonly (readonly (readonly [number, number])[])[]; ring: readonly (readonly [number, number])[] }>(steps(400))
  readIslands(whole, areas).forEach((ring, i) => grid.add({ what: '岛', osm: `island/${i}`, name: undefined, holes: [], ring }, boxOf(ring)))
  for (const { kind, osm, name, shape: { outer, holes } } of areas) if (GROUND.has(kind)) grid.add({ what: kind === 'water' ? '水面' : kind === 'wetland' ? '湿地' : kind === 'plaza' ? '广场' : '公园', osm, name, holes, ring: outer }, boxOf(outer))
  const RANK: readonly What[] = ['岛', '水面', '湿地', '树林', '广场', '公园'], found = new Map<string, Spot>(), sums = new Map<What, number>()
  // 地图没画、只有海岸线或影像说得出的水、湿地和树林，按最近的站归在一起
  const wildAt = wildIn(whole), wildSpot = (x: number, z: number) => {
    const kind = wildAt(steps(x), steps(z)), stop = kind && [...stops].sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z))[0]
    return kind ? { what: ({ water: '水面', wetland: '湿地', wood: '树林' } as const)[kind], osm: `${kind}/${stop?.name}`, name: undefined } : undefined
  }
  for (const { x, z } of left) {
    const px = steps(x), pz = steps(z), own = grid.near({ x0: px, x1: px, z0: pz, z1: pz }).filter(({ ring, holes }) => isInRing(ring, px, pz) && !holes.some((hole) => isInRing(hole, px, pz))).sort((a, b) => RANK.indexOf(a.what) - RANK.indexOf(b.what))[0] ?? wildSpot(x, z)
    if (!own) continue
    sums.set(own.what, (sums.get(own.what) ?? 0) + 1)
    const spot = found.get(own.osm) ?? { what: own.what, osm: own.osm, name: own.name, count: 0, x: 0, z: 0 }
    spot.count++; spot.x += x; spot.z += z
    found.set(own.osm, spot)
  }
  const rows = [...found.values()].sort((a, b) => b.count - a.count || (a.osm < b.osm ? -1 : 1)).slice(0, MOST_PLACES).map(({ what, name, count, x: sx, z: sz }) => {
    const x = sx / count, z = sz / count, stop = [...stops].sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z))[0]
    return `| ${what}${name ? ` ${name}` : ''} | ${count} | ${stop?.name ?? ''} | ${Math.round(x - (stop?.x ?? 0))}，${Math.round(z - (stop?.z ?? 0))} |`
  })
  return [`${config.name}：轨道两边 ${NEAR_M} m 内示意楼 ${left.length} 栋（不让时 ${all.length}），真实楼 ${tiles.reduce((sum, own) => sum + own.buildings.length, 0)} 栋，资料 ${Math.round(street.index.tiles.reduce((sum, own) => sum + own[2], 0) / 1000)} KB`,
    `落在${RANK.map((what) => `${what} ${sums.get(what) ?? 0}`).join('、')}，共 ${[...sums.values()].reduce((a, b) => a + b, 0)} 栋`, '', '| 在哪里 | 栋 | 最近的站 | 东，南 m |', '|---|---:|---|---:|', ...rows].join('\n')
}

/** 地标和地下站旁边，真楼少又冒出高的示意楼的地方：那里多半是没取资料，不是现场空着。不读原始包 */
export async function around(configPath: string, made = dirname(resolve(configPath))): Promise<string> {
  const { config, home, network, city, routes, tiles, high } = await sketch(configPath, made), path = join(home, 'city-sights.json')
  const file = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) as { readonly sights: readonly { readonly name: string; readonly parts?: readonly { readonly at?: readonly [number, number] }[] }[] } : { sights: [] }
  const sights = [...file.sights.map(({ name, parts }) => ({ name, at: parts?.[0]?.at })), ...city.landmarks.map(({ name, at }) => ({ name: name.zh, at }))]
  const places = sights.flatMap(({ name, at }) => (at ? [{ what: '地标', name, x: at[0] / 100, z: -at[1] / 100 }] : [])), seen = new Set<string>()
  for (const info of network.routes) { const route = routes.route(info.id); for (const { m, station } of info.stops) { const { x, z, structure } = route.poseAt(Math.min(m, route.lengthM)); if (structure === 'underground' && !seen.has(station)) { seen.add(station); places.push({ what: '地下站', name: network.stations.find(({ id }) => id === station)?.name.zh ?? station, x, z }) } } }
  const real = tiles.flatMap(({ buildings }) => buildings.map(({ ring }) => ring[0])), tall = high()
  const rows = places.flatMap(({ what, name, x, z }) => {
    const count = (list: readonly ({ readonly x: number; readonly z: number } | undefined)[]) => list.filter((own) => own && Math.hypot(own.x - x, own.z - z) <= AROUND_M).length, highs = count(tall)
    return highs > 0 ? [{ what, name, highs, real: count(real), x, z }] : []
  }).sort((a, b) => b.highs - a.highs || a.real - b.real)
  return [`${config.name}：看了 ${places.length} 处，${rows.length} 处 ${AROUND_M} m 内有 ${HIGH_M} m 以上的示意楼`, '', '| 哪里 | 示意高楼 | 真楼 | x，z m |', '|---|---:|---:|---:|', ...rows.map(({ what, name, highs, real: own, x, z }) => `| ${what} ${name} | ${highs} | ${own} | ${Math.round(x)}，${Math.round(z)} |`)].join('\n')
}

if (process.argv[1]?.endsWith('street-sketch.ts')) {
  const [, , config = '', made] = process.argv.filter((own) => own !== '--around'), cache = process.env['OSM_CACHE'], isAround = process.argv.includes('--around')
  if (!config || !cache && !isAround) throw new Error('要给配置文件和 OSM_CACHE；加 --around 只看地标和地下站旁边，不用 OSM_CACHE')
  console.log(isAround ? await around(config, made) : await survey(config, cache ?? '', made))
}
