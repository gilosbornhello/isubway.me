import { Group, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, PlaneGeometry, type BufferGeometry, type Material } from 'three'
import { linesFor } from '../line/joined-lines.ts'
import { laidTracks } from '../line/round-tracks.ts'
import type { ShanghaiRoutes } from '../line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../line/shanghai-schema.ts'
import { resample, ribbonGeometry, type Flat, type Point, type Ribbon } from './city-geometry.ts'
import type { TrackHeights } from './city-heights.ts'
import type { Spot } from './city-labels.ts'
import { simplified } from './city-viaducts.ts'
import { metroMaterial, rgb, stopMaterial, type CityUniforms, type LineUniforms } from './city-material.ts'

// 全网线路图：浮在城市上面的一层。地面和高架画实线，地下画虚线，表示只是投影。

/** 自己配的一套颜色，只为在冷灰底上分得开，与运营方的线路色无关 */
export const LINE_COLOURS: Readonly<Record<string, number>> = {
  1: 0x1f8f7d, 2: 0xc4553b, 3: 0x3c6fb4, 4: 0xd08a1f, 5: 0x7a9a35, 6: 0x9b4f86, 7: 0x2f7fa3, 8: 0xa8433f, 9: 0x5f62b8, 10: 0x4f9a52,
  11: 0xb8622a, 12: 0x3a5f78, 13: 0xc2587c, 14: 0x6f7d2c, 15: 0x7b55a8, 16: 0x2a9a9c, 17: 0x9a6b3f, 18: 0x4a86c9, 20: 0x2c8a6e, '6b': 0xb06a95, pujiang: 0x7c6f8e, maglev: 0x59666c,
  // 北京
  19: 0x8c6bb5, fangshan: 0xb58a3a, batong: 0x4aa595, daxing: 0xdba552, changping: 0xa85f9a, yizhuang: 0xc0507a, yanfang: 0xc46f45, 'daxing-airport': 0x3d72a8, s1: 0x8a6a4c, xijiao: 0x5a9440,
  // 东京
  ginza: 0xc98a2b, marunouchi: 0xb8443f, 'marunouchi-branch': 0xd0726a, hibiya: 0x7f8a8c, tozai: 0x2f87ab, chiyoda: 0x3f8f58, yurakucho: 0xa08a52, hanzomon: 0x7d6bb8, namboku: 0x2a998c, fukutoshin: 0x8a5a38, asakusa: 0xc25a8a, mita: 0x3465a8, shinjuku: 0x7da544, oedo: 0x9c2f6e,
  // 纽约
  a: 0xb0552e, af: 0xc98566, b: 0x2f7fb0, c: 0x2f8f6a, d: 0x4f9a52, e: 0x7a4fa0, f: 0x8a3f6e, fx: 0xb5759c, g: 0xa0593c, j: 0x3c8f96, z: 0x6fa3a6, l: 0xc0507a, m: 0x3f6f9a, n: 0x5f62b8, q: 0x2a9a9c, r: 0x9b4552, w: 0x6a8fc4,
  gs: 0x7c6f3a, fs: 0xa07a2f, h: 0x5b7f3a, '6x': 0xb57aa3, '7x': 0x6397ad, si: 0x4a6fa0,
  // 莫斯科
  '4a': 0x6fa8c9, '8a': 0xc7a348, mcc: 0xb5533c,
  // 广州
  '3b': 0x6a8fc4, '12w': 0x3a5f78, '12e': 0x5b8299, '14b': 0x98a14e, 21: 0x6b4c8f, 22: 0xb5703a, apm: 0x2f94b5, gf: 0x9c8a2e, f2: 0xb0455f, f3: 0x54707c,
}
const FALLBACK = 0x59666c
/** 在全城视角里约 4 像素一点 */
const SAMPLE_M = 320
/** 镜头升到这么高就换一档更简的线。容许偏镜头高的四千分之一，1080 线的画面上约三分之一个像素。圆顺的弯道点很密，不收全城要十万个三角形 */
export const LINE_LEVELS_M = [500, 1000, 1400, 12_000] as const
const OFF_K = 1 / 4000

export interface StationSpot extends Flat { readonly id: string; readonly line: string; readonly name: string; readonly y: number }
export interface AsideSpot extends Flat { readonly line: string; readonly name: string }
/** 标在线路的这一处：靠外一半，周围空 */
const ASIDE_AT = 0.62
type LineRibbon = Ribbon & { readonly points: readonly Point[] }
type Network = Pick<ShanghaiNetwork, 'lines' | 'separateLines' | 'routes' | 'tracks' | 'stations' | 'hash'>

/** 每线每站一处，取第一个停它的方向 */
export function stationSpots(network: Network, routes: ShanghaiRoutes, heights: TrackHeights): StationSpot[] {
  const names = new Map(network.stations.map(({ id, name }) => [id, name.zh]))
  return network.lines.flatMap(({ id: line, stations, routes: own }) => stations.flatMap((id): StationSpot[] => {
    for (const routeId of own) {
      const route = routes.route(routeId), stop = route.info.stops.find(({ station }) => station === id)
      if (!stop) continue
      const { x, z } = route.poseAt(stop.m)
      return [{ id, line, name: names.get(id) ?? id, x, z, y: heights.along(routeId)(stop.m) }]
    }
    return []
  }))
}

export interface NetworkLines {
  readonly group: Group
  readonly spots: readonly StationSpot[]
  /** 单列的线（磁浮）标在哪里。它们没有站名，只标线名 */
  readonly asides: readonly AsideSpot[]
  /** 沿全部线路隔一段取一点，标签靠它躲开线路 */
  readonly samples: readonly Spot[]
  /** 单独突出一条，null 是一视同仁 */
  highlight(line: string | null): void
  /** 0 看不见，1 完整。拉近到能看见轨道本身时收起来。eyeM 是镜头离地多高，越高画得越简 */
  setPresence(presence: number, eyeM?: number): void
  dispose(): void
}

export function createNetworkLines({ network, routes, heights, uniforms }: { readonly network: Network; readonly routes: ShanghaiRoutes; readonly heights: TrackHeights; readonly uniforms: CityUniforms }): NetworkLines {
  const group = new Group(), all = [...network.lines, ...network.separateLines], tags = new Map(all.map(({ id }, i) => [id, i]))
  // 贯通的线同一个号，突出一条就一起突出
  for (const route of network.routes) for (const id of linesFor(network, route)) tags.set(id, tags.get(route.line) ?? 0)
  const users = new Map<number, string[]>()
  const colourOf = (line: string) => rgb(LINE_COLOURS[line] ?? FALLBACK)
  for (const { line, tracks } of network.routes) for (const track of tracks) {
    const list = users.get(track) ?? []
    if (!list.includes(line)) users.set(track, [...list, line])
  }
  const under: LineRibbon[] = [], open: LineRibbon[] = []
  const drawn = new Set<string>(), laid = laidTracks(network, 'far')
  for (const route of network.routes) {
    if (!tags.has(route.line)) continue
    const heightAt = heights.along(route.id)
    for (const index of route.tracks) {
      const track = network.tracks[index], key = `${route.line}/${index}`
      if (!track || drawn.has(key)) continue
      drawn.add(key)
      const isUnder = track.structure === 'underground', { points, at } = laid(index), first = points[0], last = points.at(-1), startM = heights.startOf(route.id, index)
      const lifted = points.map((p, i) => ({ ...p, y: isUnder ? 0 : Math.max(0, heightAt(startM + (at[i] ?? 0))) }))
      // 两个方向的轨道走向相反，统一成一个朝向，并排的次序才一致
      const sign = first && last && (last.x - first.x) * 0.8 + (last.z - first.z) * 0.6 < 0 ? -1 : 1, sharing = users.get(index) ?? []
      ;(isUnder ? under : open).push({ points: lifted, halfM: 4, color: colourOf(route.line), shift: sign * (sharing.indexOf(route.line) - (sharing.length - 1) / 2), tag: tags.get(route.line) ?? 0 })
    }
  }

  const lines: LineUniforms = { chosen: { value: -1 }, presence: { value: 1 } }, spots = stationSpots(network, routes, heights)
  const asides = network.separateLines.flatMap(({ id, name, routes: [first] }): AsideSpot[] => {
    if (!first) return []
    const route = routes.route(first), { x, z } = route.poseAt(route.lengthM * ASIDE_AT)
    return [{ line: id, name: name.zh, x, z }]
  })
  // 上下行离得近，取一边就够；同一处只留一点
  const samples = [...new Map([...under, ...open].flatMap(({ points }) => resample(points, SAMPLE_M, (a, b, t) => ({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, y: 0 }))).map((p) => [`${Math.round(p.x / SAMPLE_M)},${Math.round(p.z / SAMPLE_M)}`, { x: p.x, y: 0, z: p.z }])).values()]
  const materials = [metroMaterial(uniforms, lines, true), metroMaterial(uniforms, lines, false), stopMaterial(uniforms, lines)] as const
  const geometries = [ribbonGeometry(under), ribbonGeometry(open), stopsGeometry(spots, tags, colourOf)]
  /** 从高处看的几档，镜头真升上去才算，进场不等它 */
  const levels = [geometries.slice(0, 2)]
  const levelAt = (eyeM: number): readonly BufferGeometry[] => {
    const wanted = LINE_LEVELS_M.filter((fromM) => eyeM >= fromM).length
    // 中间跳过的几档不补：直接从低处跳到高处时只算要用的那一档
    return levels[wanted] ??= [under, open].map((list) => ribbonGeometry(list.map((line) => ({ ...line, points: simplified(line.points, (LINE_LEVELS_M[wanted - 1] ?? 0) * OFF_K) }))))
  }
  const add = (geometry: BufferGeometry, material: Material, order: number) => {
    const mesh = new Mesh(geometry, material)
    mesh.frustumCulled = false
    mesh.renderOrder = order
    group.add(mesh)
    return mesh
  }
  const meshes = geometries.map((geometry, i) => add(geometry, materials[i] ?? materials[2], 100 + i))
  return {
    group, spots, asides, samples,
    highlight(line) { lines.chosen.value = line === null ? -1 : tags.get(line) ?? -1 },
    setPresence(presence, eyeM = 0) {
      lines.presence.value = presence
      group.visible = presence > 0.01
      if (group.visible) levelAt(eyeM).forEach((geometry, i) => { const mesh = meshes[i]; if (mesh) mesh.geometry = geometry })
    },
    dispose() {
      group.removeFromParent()
      for (const item of new Set([...geometries, ...levels.flat(), ...materials])) item?.dispose()
    },
  }
}

function stopsGeometry(spots: readonly StationSpot[], tags: ReadonlyMap<string, number>, colourOf: (line: string) => readonly number[]): BufferGeometry {
  const plane = new PlaneGeometry(1, 1), geometry = new InstancedBufferGeometry()
  geometry.setIndex(plane.index)
  geometry.setAttribute('position', plane.getAttribute('position'))
  geometry.setAttribute('at', new InstancedBufferAttribute(new Float32Array(spots.flatMap(({ x, y, z }) => [x, Math.max(0, y), z])), 3))
  geometry.setAttribute('tag', new InstancedBufferAttribute(new Float32Array(spots.map(({ line }) => tags.get(line) ?? 0)), 1))
  geometry.setAttribute('color', new InstancedBufferAttribute(new Float32Array(spots.flatMap(({ line }) => [...colourOf(line)])), 3))
  geometry.instanceCount = spots.length
  return geometry
}
