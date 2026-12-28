// 全网示意桥墩让开车行道、路口和国铁股道：哪几根要挪、改成什么样。规则在 src/world/street-piers.ts，结果写进 data/<城市>/piers.json 和 piers.md。
// 用法：node --import tsx tools/piers.ts [--check] [城市 …]。不给城市就是能开的几座；别的城只报数，不写文件。
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resetCity, type CityFile } from '../src/line/city-facts.ts'
import { shapeOfTrain, trainsOf } from '../src/line/metro-cabs.ts'
import { BESIDE_LANE, LANE, LANES, nearIdOf, packMoves, PIER_SCHEMA, pierKey, type PierSpot } from '../src/line/pier-plan.ts'
import { createShanghaiRoutes } from '../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../src/line/shanghai-schema.ts'
import { besideTracks } from '../src/line/station-tracks.ts'
import type { Flat } from '../src/line/street-tiles.ts'
import { createTrackHeights } from '../src/world/city-heights.ts'
import { isOnOwnBridge } from '../src/world/city-sights-data.ts'
import { bridgeRuns, levelled, openTracks, piersAlong } from '../src/world/city-viaducts.ts'
import { berthOf, createRoutePath, withMate } from '../src/world/exterior-path.ts'
import { createBesides } from '../src/world/rail-beside.ts'
import { PIER_EVERY_M, pierHalfM, TWIN_M } from '../src/world/rail-bridge.ts'
import { createGround, findSpot, footOf, LEG, SLIM_M, underTracks } from '../src/world/street-piers.ts'
import { METRO_LOW_M, metroRoom } from '../src/world/main-rail-metro.ts'
import { readRise } from './city-rise.ts'
import { decodeAll, readStreetFiles } from './street-check.ts'

/** 三维里能开、又有街道的城。街上自己的高架写进 street-style.json 的几座另有 tools/bents.ts 管 */
const OPENED = ['shanghai', 'shenzhen', 'guangzhou', 'beijing']
/** 离开几米的两座桥各立各的墩。别的城还照原来的：只给其中一座立 */
const EACH: readonly string[] = ['shanghai']
/** 轨面离地不到这么高的不是桥，见 exterior-way.ts */
const LEAST_Y = 3
/** 起终点外面还画多远；环线车会跑过一圈多 */
const PAST_M = 400, LAPS = 2
/** 墩顶在轨面以下多少，和 city.ts 画的一致 */
const PIER_TOP_M = 2
interface Tally { piers: number; onRoad: number; onCross: number; onRail: number; onMetro: number; moved: number; slim: number; one: number; pair: number; gone: number; still: number }
const zero = (): Tally => ({ piers: 0, onRoad: 0, onCross: 0, onRail: 0, onMetro: 0, moved: 0, slim: 0, one: 0, pair: 0, gone: 0, still: 0 })

export function planPiers(city: string) {
  const dir = new URL(`../data/${city}/`, import.meta.url), network = JSON.parse(readFileSync(new URL('network.json', dir), 'utf8')) as ShanghaiNetwork, problems: string[] = []
  const FILES: readonly CityFile[] = ['metro-fleets', 'metro-cabs'], listed = FILES.map((name) => [name, new URL(`${name}.json`, dir)] as const).filter(([, url]) => existsSync(url))
  resetCity(city === 'shanghai' ? null : { id: city, files: Object.fromEntries(listed.map(([name, url]) => [name, JSON.parse(readFileSync(url, 'utf8')) as unknown])) })
  const tiles = decodeAll(readStreetFiles(fileURLToPath(new URL('streets', dir))), problems)
  if (problems.length) throw new Error(problems.join('\n'))
  const roads = tiles.flatMap((own) => own.roads), junctions = tiles.flatMap((own) => own.junctions), tracks = tiles.flatMap(({ rail }) => rail?.tracks ?? [])
  const heights = createTrackHeights(network, readRise(city)), metro = metroRoom(openTracks(network, heights, METRO_LOW_M))
  const ground = createGround({ roads, junctions, tracks }), only = { onRoad: createGround({ roads, junctions: [] }), onCross: createGround({ roads: [], junctions }), onRail: createGround({ roads: [], junctions: [], tracks }) }
  const place = (tally: Tally, topM: number, wideM: number, at: (alongM: number, asideM: number) => Flat): PierSpot | null | undefined => {
    const isBlocked = underTracks(metro, topM, at), spot = findSpot(wideM, at, ground, isBlocked), half = wideM / 2, foot = at(0, 0)
    tally.piers++
    if (isOnOwnBridge(foot)) { tally.gone++; return null }
    for (const kind of ['onRoad', 'onCross', 'onRail'] as const) if (only[kind].clearOf(foot, half) < half) tally[kind]++
    if (isBlocked(0, -half, half, false)) tally.onMetro++
    if (!spot) { tally.gone++; return null }
    const { alongM, isSlim, legs } = spot, reach = (legs.length ? LEG.wideM : isSlim ? SLIM_M : wideM) / 2
    if ((legs.length ? legs : [0]).some((aside) => ground.clearOf(at(alongM, aside), reach) < reach || isBlocked(alongM, aside - reach, aside + reach, false))) tally.still++
    if (!alongM && !isSlim && !legs.length) return undefined
    if (legs.length) tally[legs.length === 1 ? 'one' : 'pair']++
    else tally[isSlim ? 'slim' : 'moved']++
    return spot
  }

  const far = new Map<number, PierSpot | null>(), farTally = zero()
  piersAlong(bridgeRuns(levelled(openTracks(network, heights))), { topM: PIER_TOP_M, wideM: 2.4, thickM: 1.8, isEach: EACH.includes(city) }).forEach((pier, i) => {
    const spot = place(farTally, pier.baseM + pier.heightM, pier.northSouthM, (alongM, asideM) => footOf(pier, alongM, asideM))
    if (spot !== undefined) far.set(i, spot)
  })

  // 上海以外的配车从这座城的文件读；没有配车资料的线，照示意列车的站台长
  const fleets = existsSync(new URL('metro-fleets.json', dir)) ? readFileSync(new URL('metro-fleets.json', dir), 'utf8') : '', driven = new Set(OPENED.includes(city) && fleets ? Object.keys((JSON.parse(fleets) as { readonly routes: object }).routes) : [])
  const routes = createShanghaiRoutes(network), near: Record<string, number[]> = {}, nearTally = zero()
  for (const { id, opposite, line, through } of network.routes) for (const service of [undefined, ...(through ? through.services.slice(0, 1) : [])]) {
    const route = routes.route(id, service), other = routes.route(opposite, service), moves = new Map<number, PierSpot | null>(), { lengthM, loop } = route
    // 同一条线上几种车长短不同，站台长短跟着变，两股道合一座桥的范围也差一点：每种车会画到的都算上
    const berths = driven.has(id) ? [...new Map(trainsOf(id).map((train) => { const berth = berthOf(shapeOfTrain(train, line)); return [JSON.stringify(berth), berth] })).values()] : [undefined]
    const paths = berths.map((berth) => withMate(createRoutePath(route, heights.along(id, service), berth), route, other, heights.along(opposite, service))), [first] = paths
    if (!first?.mate) continue
    const { frame, mate } = first, besides = createBesides(first, besideTracks(network, id, service), (station) => route.stop(station).m, (x, z) => route.project(x, z).m)
    if ((besides?.list.length ?? 0) > LANES - BESIDE_LANE) throw new Error(`${id} 站里其余的股道有 ${besides?.list.length ?? 0} 股，记不下`)
    for (let index = Math.ceil(-PAST_M / PIER_EVERY_M); index * PIER_EVERY_M <= (loop ? lengthM * LAPS : lengthM) + PAST_M; index++) {
      const m = index * PIER_EVERY_M, by = mate.offsetAt(m), lanes = new Map<number, { readonly on: typeof frame; readonly asideOf: number }>(), own = { on: frame, asideOf: 0 }
      for (const { mate: each } of paths) {
        if (each?.isShared(m) && by !== null && Math.abs(by) <= TWIN_M) lanes.set(LANE.between, { on: frame, asideOf: by / 2 })
        else { lanes.set(LANE.own, own); if (by !== null) lanes.set(LANE.mate, { on: mate.frame, asideOf: 0 }) }
      }
      besides?.list.forEach((beside, i) => { const aside = beside.offsetAt(m); if (aside !== null && besides.hasPier(m, aside)) lanes.set(BESIDE_LANE + i, { on: beside.frame, asideOf: 0 }) })
      for (const [lane, { on, asideOf }] of [...lanes].sort(([a], [b]) => a - b)) {
        if (on.at(m).y < LEAST_Y) continue
        const spot = place(nearTally, on.at(m).y - PIER_TOP_M, 2 * pierHalfM(Math.abs(asideOf)), (alongM, asideM) => { const [x, , z] = on.at(m + alongM).place(asideOf + asideM, 0); return { x, z } })
        if (spot !== undefined) moves.set(pierKey(index, lane), spot)
      }
    }
    if (moves.size) near[nearIdOf(id, service !== undefined)] = packMoves(moves)
  }
  return { pack: { schema: PIER_SCHEMA, attribution: '© OpenStreetMap contributors', license: 'ODbL 1.0', ...(EACH.includes(city) && { isEach: true as const }), far: packMoves(far), near }, far: farTally, near: nearTally, ground }
}

const rowOf = (name: string, { piers, onRoad, onCross, onRail, onMetro, still, moved, slim, one, pair, gone }: Tally): string => `| ${[name, piers, onRoad, onCross, onRail, onMetro, still, moved, slim, one, pair, gone].join(' | ')} |`
function docOf(far: Tally, near: Tally, isEach: boolean): string {
  return `# 桥墩让开街道、国铁和底下的地铁

© OpenStreetMap contributors，ODbL 1.0。由 \`tools/piers.ts\` 生成，街道、线网或规则改了就重跑它。

- **位置全是推定**：桥墩实际立在哪里没有公开资料。先按 ${PIER_EVERY_M} m 一根排，再照下面的规则让开，规则在 \`src/world/street-piers.ts\`。
${isEach ? `- **并排的两座桥**：两股道离开 7.5 m 以上就是两座桥，各立各的墩。\n` : ''}- **让开什么**：地面上的车行道、路口中心 9 m 以内，和国铁股道中线两侧各 2.44 m（直线建筑限界半宽，公开标准）；桥从另一条地铁上面过的，底下那条也照这么宽让（推定）。桥上和地下的不算。
- **怎么让**：先在原处找，再顺着桥前后挪，最多 12 m。每一处依次试：正中一根、正中一根细的、桥面底下偏一点立一根、两边各一根加横梁、紧挨着桥立一根。都放不下就不画，这一跨加长。轨道、桥面、车站都不动。
- **远的**是全城那一层，每根一次；**近的**是列车前后那一段，按交路分开算，同一座桥上下行会各算一次；大站车走的股道不同，另算一份。站里没有车走的几股也算在内。

| 哪一层 | 共几根 | 原来压车行道 | 压路口 | 压国铁 | 压底下的地铁 | 现在还压着 | 只挪了位置 | 改细 | 偏一根 | 两边各一根 | 不画 |
|---|---|---|---|---|---|---|---|---|---|---|---|
${rowOf('远的', far)}
${rowOf('近的', near)}

\`piers.json\` 只记要改的，格式见 \`src/line/pier-plan.ts\`。
`
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const named = process.argv.slice(2).filter((own) => !own.startsWith('--')), isCheck = process.argv.includes('--check')
  for (const city of named.length ? named : OPENED) {
    if (!existsSync(new URL(`../data/${city}/streets`, import.meta.url))) { console.log(city, '没有街道数据'); continue }
    const { pack, far, near } = planPiers(city), text = `${JSON.stringify(pack).replaceAll('],"', '],\n"')}\n`
    console.log(rowOf(`${city} 远的`, far), '\n' + rowOf(`${city} 近的`, near), `\n${(text.length / 1024).toFixed(0)} KB`)
    if (!OPENED.includes(city)) continue
    for (const [name, own] of [['piers.json', text], ['piers.md', docOf(far, near, EACH.includes(city))]] as const) {
      const file = new URL(`../data/${city}/${name}`, import.meta.url)
      if (!isCheck) writeFileSync(file, own)
      else if (!existsSync(file) || readFileSync(file, 'utf8') !== own) throw new Error(`${city} 的 ${name} 和重算的不一样，重跑 tools/piers.ts`)
    }
  }
}
