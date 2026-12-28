import type { StreetTile, StreetTiles } from '../line/street-tiles.ts'
import type { CityMask } from '../line/shanghai-mask.ts'
import { TILE_M } from '../line/street-tiles-codec.ts'
import { isWithin, type Ring } from './building-shape.ts'
import type { Body } from './building-body.ts'
import { PART_FLOATS, wallGroups } from './building-parts.ts'
import { laidPlatform, wideBoreOf } from '../line/added-lines.ts'
import { berthKindOf } from '../line/metro-forms.ts'
import { doorOf, type DoorSide } from '../line/metro-doors.ts'
import { cityRaw } from '../line/city-facts.ts'
import { isNearSegment } from '../line/shanghai-mask.ts'
import type { MetroNetwork } from '../line/shanghai-schema.ts'
import { laidBeside, laidTracks } from '../line/round-tracks.ts'
import { resample, type Flat } from './city-geometry.ts'
import type { TrackHeights } from './city-heights.ts'
import { berthsOf } from '../line/stop-marks.ts'

// 示意的楼给真的让地方：楼画全了的片区整片让，只有零星几栋的，压着真楼和真路的那几栋让。

const CELL_M = 5, SIDE = TILE_M / CELL_M
/** 路边的人行道 */
const WALK_M = 3
const marks = new WeakMap<StreetTile, Uint8Array>()

/** 这几样真的用地上不长楼 */
const BARE: ReadonlySet<string> = new Set(['water', 'pitch', 'railway', 'plaza', 'park', 'garden', 'wetland'])
/** 一格里哪些小块被真楼、真路、水面和球场占了 */
function marksOf(tile: StreetTile): Uint8Array {
  for (const _ of markSteps(tile));
  return marks.get(tile) ?? new Uint8Array(SIDE * SIDE)
}
/** 先把一格占了哪些小块算好，分几步。算过的一步都不走 */
export function* markSteps(tile: StreetTile): Generator<void> {
  if (marks.has(tile)) return
  const own = new Uint8Array(SIDE * SIDE), [west, north] = tile.box
  const mark = (x: number, z: number): void => { const i = Math.floor((x - west) / CELL_M), j = Math.floor((z - north) / CELL_M); if (i >= 0 && j >= 0 && i < SIDE && j < SIDE) own[j * SIDE + i] = 1 }
  const along = (a: { x: number; z: number }, b: { x: number; z: number }, halfM: number): void => {
    const long = Math.hypot(b.x - a.x, b.z - a.z), n = Math.max(1, Math.ceil(long / CELL_M * 1.4)), sx = -(b.z - a.z) / (long || 1), sz = (b.x - a.x) / (long || 1), k = Math.ceil(halfM / CELL_M * 1.4)
    for (let i = 0; i <= n; i++) for (let j = -k; j <= k; j++) { const by = k === 0 ? 0 : j / k * halfM; mark(a.x + (b.x - a.x) * i / n + sx * by, a.z + (b.z - a.z) * i / n + sz * by) }
  }
  const fill = (ring: Ring): void => {
    ring.forEach((a, i) => { along(a, ring[(i + 1) % ring.length] ?? a, 0) })
    const xs = ring.map((p) => p.x), zs = ring.map((p) => p.z)
    for (let x = Math.min(...xs) + CELL_M / 2; x < Math.max(...xs); x += CELL_M) for (let z = Math.min(...zs) + CELL_M / 2; z < Math.max(...zs); z += CELL_M) if (isWithin(ring, { x, z })) mark(x, z)
  }
  for (const { ring } of tile.buildings) { fill(ring); yield }
  for (const { ring, kind } of tile.areas) if (BARE.has(kind)) { fill(ring); yield }
  for (const { points, widthM, tunnel, bridge } of tile.roads) if (!tunnel && !bridge) points.forEach((b, i) => { const a = points[i - 1]; if (a) along(a, b, widthM / 2 + WALK_M) })
  marks.set(tile, own)
}
export const samples = (ring: Ring) => ring.flatMap((a, i) => { const b = ring[(i + 1) % ring.length] ?? a, n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 6)); return Array.from({ length: n }, (_, k) => ({ x: a.x + (b.x - a.x) * k / n, z: a.z + (b.z - a.z) * k / n })) })

/** 真楼里不画的：压着露天轨道的（多半是高架站房，游戏自己画站台，不然车从屋顶里穿出来），和地标占着同一处的。遮罩里地标的占地有的记作 landmark，有的记作 water。不给 isOnTrack 就照遮罩整格地让，城里不这样用 */
const HELD: ReadonlySet<string> = new Set(['landmark', 'water'])
export function clearOf(mask: Pick<CityMask, 'coverAt'>, isOnTrack?: (body: Body) => boolean): (body: Body) => boolean {
  return (body) => {
    const { x, z, outer } = body
    if (HELD.has(mask.coverAt(x, z))) return false
    const seen = samples(outer).map((p) => mask.coverAt(p.x, p.z, 2))
    return !(isOnTrack ? isOnTrack(body) : seen.includes('track')) && seen.filter((cover) => HELD.has(cover)).length < seen.length * 0.3
  }
}

/**
 * 楼的外框离露天轨道中线多近才不画，各城一样。推定的画面口径，不是限界标准：
 * lineM 区间里，近处画的桥最宽到中线外 4.75 m（rail-bridge.ts 的栏板），取整；
 * 站台一段照 station-hall.ts、station-house.ts 画的外沿再留 1 m，依次是站台、吊着的站厅两头的楼梯、地面站的站楼、站厅的檐。
 * side 侧式开门的一侧。island 岛式开门的一侧，岛那边的一股轨道也算在里面。across 侧式对面的站台，画在对向轨道外面。back 岛式背后，behind 是对向那一股的背后
 * pairM 对向靠得比这还近的，rail-mate.ts 画的时候往外让到这么远，前后 easeN 段慢慢过渡，楼跟着多让；bareM 以内的对向在资料里算地下，画的时候照样跟着本线露天
 * 一个大洞走两股的，洞顶比轨面高约 7 m：埋得比 wideDeepM 浅的，洞壁里 wideM 以内都让
 * cutM 站台处轨面低过这么多，是路堑里的站，那里让到挡墙外沿 cutLineM（exterior-path.ts 的 stationWallM 加墙厚）。partM 是墙上的东西最多伸出多远；carM、deckM 是车顶在轨道面上、桥底在轨道面下多少
 */
const NEAR = { lineM: 5, stepM: 10, cellM: 60, deepM: 5, wideDeepM: 9, wideM: 8.5, pairM: 3.45, easeN: 8, bareM: 8, hangM: 2.3, cutM: 3, cutLineM: 6.2, partM: 4, carM: 3.8, deckM: 2.4, side: [8, 11, 20.4, 8.5], island: [15.5, 18, 27.7, 15.8], across: [11.5, 14.5, 11.5, 12.1], back: [5, 9, 5, 6.5], behind: [5, 9, 18, 5] } as const
/** 停在这座站：开哪一侧，是不是岛 */
interface Stand { readonly side: DoorSide | null; readonly isIsland: boolean }
const standOf = (route: string, station: string): Stand => { const { side } = doorOf(route, station), kind = berthKindOf(route, station, side); return { side, isIsland: kind ? kind === 'island' : side === 'left' } }
/** 往左、往右各让多远。左右按 a 到 b 的走向 */
type Reach = readonly [number, number]
/** index 是哪一股。reach 量完全网还会再放宽 */
interface Piece { readonly index: number; readonly a: Flat; readonly b: Flat; reach: Reach; /** 轨道面离地多高 */ readonly topM: number; /** 埋得浅的大洞 */ readonly isWide?: boolean; /** 所在的一股还没量过对向 */ run?: Piece[] | undefined }
/** 格子的行列合成一个数，一边最多这么多格 */
const CELLS = 2 ** 20
type Fleets = { readonly routes: Readonly<Record<string, string>>; readonly fleets: Readonly<Record<string, { readonly lengthM: { readonly value: number } }>> }
/** 点到一段轨道多远 */
function toSegment(x: number, z: number, { a, b }: Pick<Piece, 'a' | 'b'>): number {
  const dx = b.x - a.x, dz = b.z - a.z, t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)))
  return Math.hypot(x - a.x - dx * t, z - a.z - dz * t)
}
/** 楼压没压着轨道；awayM 是一点离桥边、站台和站房多远，最多答到 mostM */
export type OnTrack = ((body: Body) => boolean) & { awayM(x: number, z: number, mostM: number): number; /** 在埋得浅的大洞里面：洞顶比地面高，地面上的东西会伸进来 */ isInBore(x: number, z: number): boolean }
/** 量的是每一股轨道，所以三线、四线和道岔自然按最外侧那股算 */
export function* tracksOf({ hash, tracks, routes, stationTracks = [] }: Pick<MetroNetwork, 'tracks' | 'routes' | 'stationTracks'> & { readonly hash?: string | undefined }, heights: TrackHeights, standAt: (route: string, station: string) => Stand = standOf): Generator<void, OnTrack> {
  const cells = new Map<number, Piece[]>(), runs: Piece[][] = [], shut: { readonly piece: Piece; readonly mates: ReadonlySet<number> }[] = [], seen = new Set<number>(), raw = cityRaw('metro-fleets') as Fleets | undefined, { cellM, stepM, lineM } = NEAR // 格式由 metro-fleet.ts 查
  /** 这些点往外 far 米碰到的格子。行列合成一个数，全网几万段，拼文字太慢 */
  const cellsBy = (points: Ring, far: number): number[] => {
    let west = Infinity, east = -Infinity, north = Infinity, south = -Infinity
    for (const { x, z } of points) { west = Math.min(west, x); east = Math.max(east, x); north = Math.min(north, z); south = Math.max(south, z) }
    const keys: number[] = [], lastJ = Math.floor((south + far) / cellM)
    for (let i = Math.floor((west - far) / cellM); i <= Math.floor((east + far) / cellM); i++) for (let j = Math.floor((north - far) / cellM); j <= lastJ; j++) keys.push((i + CELLS / 2) * CELLS + j + CELLS / 2)
    return keys
  }
  const put = (piece: Piece): void => { for (const key of cellsBy([piece.a, piece.b], Math.max(...piece.reach))) { const list = cells.get(key); if (list) list.push(piece); else cells.set(key, [piece]) } }
  /** 离这一段的中点最近的另一股多远 */
  const gapOf = ({ index, a, b }: Piece, isOther: (index: number) => boolean): number => {
    const x = (a.x + b.x) / 2, z = (a.z + b.z) / 2
    let least = Infinity
    for (const key of cellsBy([{ x, z }], NEAR.bareM)) for (const own of cells.get(key) ?? []) if (own.index !== index && isOther(own.index)) least = Math.min(least, toSegment(x, z, own))
    return least
  }
  const laid = laidTracks({ hash, tracks }, 'far')
  for (const { id, line, opposite, tracks: own, stops, loop } of routes) {
    const mates = new Set(routes.find((other) => other.id === opposite)?.tracks), bore = wideBoreOf(id)
    const heightAt = heights.along(id), longM = raw?.fleets[raw.routes[id] ?? '']?.lengthM.value ?? 186, standM = laidPlatform(line), behindM = standM?.[0] ?? Math.ceil(longM) + 4, aheadM = standM?.[1] ?? Math.max(10, Math.min(18, Math.round(longM / 10)))
    const middleM = (aheadM - behindM) / 2, stands = berthsOf({ id, stops }, behindM, aheadM).map(({ stopM: m, station }) => ({ at: m, middleY: heightAt(m + middleM), ...standAt(id, station) }))
    /** 停车点往前 d 米，左右各让多远 */
    const zoneM = (d: number, { middleY, side, isIsland }: typeof stands[number], isOwn: boolean): Reach => {
      if (d < -behindM - stepM || d > aheadM + stepM) return [lineM, lineM]
      // 路堑里的露天站不画站楼、站厅和天桥，两侧的真楼本来就贴着挡墙
      if (middleY < -NEAR.cutM) return [NEAR.cutLineM, NEAR.cutLineM]
      // 站厅占站长的两成一边，最多 26 m；楼梯从它的两头再往外 13 m
      const stairM = Math.abs(d - middleM) - Math.min(26, (aheadM + behindM) * 0.2), k = middleY > NEAR.hangM ? (stairM > 16 + stepM ? 0 : stairM > -6 - stepM ? 1 : 3) : (isOwn || isIsland) && d < 51 + stepM - behindM ? 2 : 0
      const open = isIsland && !isOwn ? lineM : NEAR[isIsland ? 'island' : 'side'][k], back = NEAR[!isIsland ? 'across' : isOwn ? 'back' : 'behind'][k]
      return [side === 'right' ? back : open, side === 'left' ? back : open]
    }
    for (const [k, index] of own.entries()) {
      const isNew = !seen.has(index), startM = heights.startOf(id, index), next = own[k + 1]
      // 别的交路已经放过，整段又离站台都远：没有新东西，不必取密。头尾两段要接出站台，照旧看
      if (!isNew && k > 0 && next !== undefined && startM < heights.startOf(id, next)) {
        const nearM = behindM + stepM + 1, endM = heights.startOf(id, next)
        if (!stands.some(({ at }) => at > startM - nearM && at < endM + nearM)) continue
      }
      const isOpen = tracks[index]?.structure !== 'underground', track = laid(index), points = track.points.map(({ x, z }, i) => ({ x, z, m: startM + (track.at[i] ?? 0) }))
      let last: typeof points[number] | undefined
      const run: Piece[] = []
      seen.add(index)
      // 起点、终点站的站台顺着轨道画直，伸到轨道外面
      const beyond = (p?: typeof points[number], q?: typeof points[number]): typeof points => { const t = p && q ? behindM / (Math.hypot(p.x - q.x, p.z - q.z) || 1) : 0; return p && q && !loop ? [{ x: p.x + (p.x - q.x) * t, z: p.z + (p.z - q.z) * t, m: p.m + (p.m > q.m ? behindM : -behindM) }] : [] }
      if (k === own.length - 1) points.push(...beyond(points.at(-1), points.at(-2)))
      if (k === 0) points.unshift(...beyond(points[0], points[1]))
      const line = resample(points, stepM, (p, q, t) => ({ x: p.x + (q.x - p.x) * t, z: p.z + (q.z - p.z) * t, m: p.m + (q.m - p.m) * t }))
      // 只有这一段够得着的几座站才逐点看
      const fromM = (line[0]?.m ?? startM) - 1, endM = (line.at(-1)?.m ?? startM) + 1, reachM = behindM + stepM, close = stands.filter(({ at }) => at >= fromM - reachM && at <= endM + reachM)
      for (const [i, b] of line.entries()) {
        const a = last
        last = b
        if (!i || !a) continue
        const at = (a.m + b.m) / 2, reach: [number, number] = [lineM, lineM]
        // 对面的站台和站楼也照本线的里程画，车尾在这边的车头方向，所以照停车点翻过来再看一次
        for (const stand of close) if (Math.abs(at - stand.at) <= reachM) for (const isOwn of [true, false]) zoneM(isOwn ? at - stand.at : stand.at - at, stand, isOwn).forEach((far, side) => { reach[side] = Math.max(reach[side] ?? 0, far) })
        // 别的交路已经放过、又不在站台旁的，没有新东西
        if (!isNew && reach[0] <= lineM && reach[1] <= lineM) { if (i % 32 === 0) yield; continue }
        const topM = heightAt(at), isWide = !isOpen && bore !== undefined && at >= bore.fromM && at <= bore.toM, piece: Piece = { index, a, b, reach: isWide ? [NEAR.wideM, NEAR.wideM] : reach, topM, ...(isWide && { isWide }) }
        if (!isOpen && topM <= -(isWide ? NEAR.wideDeepM : NEAR.deepM)) { if (isNew) shut.push({ piece, mates }) } else if (isNew || Math.max(...reach) > lineM) { run.push(piece); put(piece) }
        if (i % 32 === 0) yield
      }
      runs.push(run)
    }
    yield
  }
  // 站里没有车走的那几股也画着桥面，高低跟旁边的取平
  for (const { points, structure, usedBy } of stationTracks) if (structure !== 'underground' && usedBy.length === 0) {
    const line = laidBeside({ hash, tracks }, points)
    line.forEach((b, i) => { const a = line[i - 1]; if (a) put({ index: -1, a, b, reach: [lineM, lineM], topM: cellsBy([a], 30).flatMap((key) => cells.get(key) ?? [])[0]?.topM ?? 0 }) })
    yield
  }
  for (const [i, { piece, mates }] of shut.entries()) { if (gapOf(piece, (own) => mates.has(own)) < NEAR.bareM) put(piece); if (i % 64 === 63) yield }
  for (const run of runs) for (const piece of run) piece.run = run
  yield
  /** 对向靠得太近的往外让。全网几万段，问到哪一股才量哪一股：进场时只问得到近处几股 */
  const widen = (run: readonly Piece[]): void => {
    const moreM = run.map((piece) => { piece.run = undefined; const gapM = gapOf(piece, () => true); return gapM > 0.3 && gapM < NEAR.pairM ? NEAR.pairM - gapM : 0 })
    run.forEach((piece, i) => { const byM = Math.max(...moreM.slice(Math.max(0, i - NEAR.easeN), i + NEAR.easeN + 1)); if (byM > 0) piece.reach = [Math.max(piece.reach[0], lineM + byM), Math.max(piece.reach[1], lineM + byM)] })
  }
  /** 楼看在 b 的哪一侧 */
  const sideOf = ({ x, z }: Flat, { a, b }: Piece): 0 | 1 => ((z - a.z) * (b.x - a.x) < (x - a.x) * (b.z - a.z) ? 0 : 1)
  const isInBore = (x: number, z: number): boolean => cellsBy([{ x, z }], 0).some((key) => (cells.get(key) ?? []).some((piece) => piece.isWide && toSegment(x, z, piece) < NEAR.wideM))
  const awayM = (x: number, z: number, mostM: number): number => {
    let least = mostM
    for (const key of cellsBy([{ x, z }], mostM)) for (const piece of cells.get(key) ?? []) {
      if (piece.run) widen(piece.run)
      least = Math.min(least, Math.max(0, toSegment(x, z, piece) - piece.reach[sideOf({ x, z }, piece)]))
    }
    return least
  }
  return Object.assign((body: Body): boolean => {
    const { outer } = body, near = [...new Set(cellsBy(outer, NEAR.partM).flatMap((key) => cells.get(key) ?? []))], spots = near.length ? samples(outer) : []
    for (const { run } of near) if (run) widen(run)
    const isBy = ({ x, z }: Flat, { a, b }: Piece, far: number): boolean => isNearSegment(x, z, a.x, a.z, b.x, b.z, far)
    // 中间：轨道从屋里开始或到头，外框离它再远也不画
    if (near.some((piece) => { const { a, reach } = piece; return spots.some((p) => isBy(p, piece, reach[sideOf(p, piece)])) || isWithin(outer, a) })) return true
    // 外框让开了，墙上伸出来的阳台、雨篷还可能够到桥边和车：高度对得上的也不画
    const close = near.filter((piece) => spots.some((p) => isBy(p, piece, lineM + NEAR.partM)))
    return close.length > 0 && wallGroups(body, 0).some(({ data, outX, outZ }) => {
      for (let i = 0; i < data.length; i += PART_FLOATS) {
        const [x = 0, z = 0, y = 0, , wideM = 0, tallM = 0, deepM = 0] = data.subarray(i), out = deepM + (data[i + 15] ?? 0)
        if ([-0.5, 0.5].some((k) => close.some((piece) => y < piece.topM + NEAR.carM && y + tallM > piece.topM - NEAR.deckM && isBy({ x: x + outX * out - outZ * wideM * k, z: z + outZ * out + outX * wideM * k }, piece, lineM)))) return true
      }
      return false
    })
  }, { awayM, isInBore })
}

/** loaded 是已经读好的几格。街道目录里写着楼画全了的，格子没读好也让，不然远处会冒出一排示意高楼；其余没读好的照样画示意的；水、湿地和树林除外，那里等读完也没有楼 */
export function takenBy(tiles: StreetTiles, loaded: readonly StreetTile[]): (body: Body) => boolean {
  const byKey = new Map(loaded.map((tile) => [`${Math.floor(tile.box[0] / TILE_M)},${Math.floor(tile.box[1] / TILE_M)}`, tile])), tileAt = (x: number, z: number) => byKey.get(`${Math.floor(x / TILE_M)},${Math.floor(z / TILE_M)}`)
  return ({ x, z, outer }) => {
    if (tiles.isBare(x, z) || tiles.covers(x, z)) return true
    return [{ x, z }, ...samples(outer)].some((p) => { const tile = tileAt(p.x, p.z); return tile !== undefined && marksOf(tile)[Math.floor((p.z - tile.box[1]) / CELL_M) * SIDE + Math.floor((p.x - tile.box[0]) / CELL_M)] === 1 })
  }
}
