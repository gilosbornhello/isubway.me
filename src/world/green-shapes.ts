import type { Crown, TreeKind } from '../line/city-trees.ts'
import { chance } from './city-districts.ts'
import { DYE, FORMS, HERE, isBare, kindOf, SHAPES, TILE } from './green-species.ts'

// 树、灌木和院子小件的形体。全部拆成一片片四边形，每 24 片一份，存进一张数表；
// 着色器按编号取顶点，所以几十种东西一次画完。单位米，原点在地面，x 顺着东西的长边。

export type Vec = readonly [x: number, y: number, z: number]
export interface Quad { readonly at: readonly [Vec, Vec, Vec, Vec]; readonly normals: readonly [Vec, Vec, Vec, Vec]; /** 0 至 1，越里面越暗 */ readonly shade: number; /** 见 leafMat、BARK、paintMat */ readonly mat: number }
export const PIECE_QUADS = 24
export const PIECE_VERTICES = PIECE_QUADS * 4

/** 叶片：贴图第几格，颜色第几种。31 是照这一份自己的颜色 */
const OWN_DYE = 31
export const leafMat = (tile: number, dye: number = OWN_DYE): number => tile + dye * 16
export const BARK = 1100
export const PAINT = ['white', 'cream', 'stone', 'iron', 'roof', 'wood', 'blue', 'yellow', 'green', 'orange', 'brick', 'glass', 'concrete', 'rubber', 'pink', 'sky', 'water', 'pad'] as const
export type Paint = (typeof PAINT)[number]
const paintMat = (paint: Paint): number => 1000 + PAINT.indexOf(paint)
export const PAINT_RGB: Readonly<Record<Paint, Vec>> = {
  white: [0.9, 0.9, 0.87], cream: [0.85, 0.79, 0.68], stone: [0.7, 0.68, 0.64], iron: [0.27, 0.3, 0.32], roof: [0.38, 0.4, 0.42], wood: [0.58, 0.43, 0.3], blue: [0.33, 0.5, 0.64], yellow: [0.88, 0.68, 0.25], green: [0.34, 0.52, 0.42],
  orange: [0.84, 0.46, 0.27], brick: [0.63, 0.4, 0.33], glass: [0.37, 0.46, 0.51], concrete: [0.75, 0.74, 0.71], rubber: [0.2, 0.21, 0.22], pink: [0.85, 0.55, 0.56], sky: [0.56, 0.7, 0.82], water: [0.42, 0.55, 0.57], pad: [0.4, 0.55, 0.32],
}

const add = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const times = (a: Vec, k: number): Vec => [a[0] * k, a[1] * k, a[2] * k]
const less = (a: Vec, b: Vec): Vec => add(a, times(b, -1))
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const unit = (a: Vec): Vec => { const long = Math.hypot(...a) || 1; return times(a, 1 / long) }

// ---- 基本形 ----

const flat = (at: Quad['at'], mat: number, shade = 1, normal: Vec = unit(cross(less(at[1], at[0]), less(at[3], at[0])))): Quad => ({ at, normals: [normal, normal, normal, normal], shade, mat })
/** 长方体，不要底面。c 是底面中心 */
function box([x, y, z]: Vec, [w, h, d]: Vec, paint: Paint, shade = 1): Quad[] {
  const mat = paintMat(paint), [l, r, n, s, t] = [x - w / 2, x + w / 2, z - d / 2, z + d / 2, y + h]
  return [
    flat([[l, y, s], [r, y, s], [r, t, s], [l, t, s]], mat, shade, [0, 0, 1]), flat([[r, y, n], [l, y, n], [l, t, n], [r, t, n]], mat, shade, [0, 0, -1]),
    flat([[r, y, s], [r, y, n], [r, t, n], [r, t, s]], mat, shade, [1, 0, 0]), flat([[l, y, n], [l, y, s], [l, t, s], [l, t, n]], mat, shade, [-1, 0, 0]), flat([[l, t, s], [r, t, s], [r, t, n], [l, t, n]], mat, shade, [0, 1, 0]),
  ]
}
/** 从 a 到 b 的一段杆子或树枝，sides 边 */
function pole(a: Vec, b: Vec, ra: number, rb: number, sides: number, mat: number, shade = 1): Quad[] {
  const along = unit(less(b, a)), side = unit(cross(along, Math.abs(along[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0])), other = cross(along, side)
  const out = (k: number): Vec => { const t = k / sides * 2 * Math.PI; return add(times(side, Math.cos(t)), times(other, Math.sin(t))) }
  return Array.from({ length: sides }, (_, k) => {
    const p = out(k), q = out(k + 1)
    return { at: [add(a, times(p, ra)), add(a, times(q, ra)), add(b, times(q, rb)), add(b, times(p, rb))], normals: [p, q, q, p], shade, mat }
  })
}
const post = (x: number, z: number, h: number, r: number, paint: Paint, sides = 4): Quad[] => pole([x, 0, z], [x, h, z], r, r, sides, paintMat(paint))
/** 一片叶簇：中心、朝向、大小，光照用的法线另给 */
function card(c: Vec, face: Vec, spin: number, wide: number, high: number, mat: number, shade: number, normal: Vec): Quad {
  const n = unit(face), a = unit(cross(Math.abs(n[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0], n)), b = cross(n, a), cs = Math.cos(spin), sn = Math.sin(spin)
  const u = times(add(times(a, cs), times(b, sn)), wide / 2), v = times(add(times(b, cs), times(a, -sn)), high / 2)
  return flat([less(less(c, u), v), less(add(c, u), v), add(add(c, u), v), add(less(c, u), v)], mat, shade, unit(normal))
}
/** 竖着的一面，中心在 c，朝 turn */
const board = (c: Vec, wide: number, high: number, turn: number, mat: number, shade = 1): Quad => card(c, [Math.sin(turn), 0, Math.cos(turn)], 0, wide, high, mat, shade, [Math.sin(turn), 0.25, Math.cos(turn)])
const clothFace = (x: number, z: number, wide: number, high: number, paint: Paint): Quad => board([x, 1.85 - high / 2, z], wide, high, 0, paintMat(paint))

// ---- 树 ----

interface Puff { readonly c: Vec; readonly r: number; /** 压扁多少 */ readonly tall: number }
interface Skeleton { readonly wood: Quad[]; readonly puffs: readonly Puff[]; /** 每根枝从哪里到哪里，落叶以后细枝长在上面 */ readonly boughs: readonly (readonly [Vec, Vec])[] }

/** 主枝撑开的冠：几根枝、撑到半径几成、叶团在全高几成、叶团多扁 */
const ARMS: Readonly<Partial<Record<Crown, readonly [arms: number, wide: number, low: number, flat: number]>>> = { spread: [5, 0.64, 0.63, 0.72], round: [4, 0.56, 0.52, 0.88], high: [4, 0.55, 0.58, 0.88], oval: [4, 0.44, 0.42, 1.25], umbrella: [4, 0.62, 0.6, 0.72], weep: [4, 0.52, 0.68, 0.88] }
/** 一根直干的冠：分几层、每层伸到半径几成、叶团多扁。t 从下往上 0 至 1 */
const TIERS: Readonly<Partial<Record<Crown, readonly [tiers: number, reach: (t: number) => number, flat: number]>>> = { cone: [7, (t) => 1 - t * 0.86, 1.15], column: [5, (t) => Math.sin(Math.PI * (0.22 + 0.72 * t)) * 0.95, 1.15], tiered: [4, (t) => 1 - t * 0.55, 0.42] }
/** 树的骨架：主干、分枝和枝头的叶团。pick 是这个体形自己的随机数 */
function skeleton({ crown, heightM: H, crownM, forkAt, trunkM }: TreeKind, sides: number, pick: (use: number) => number): Skeleton {
  const R = crownM / 2, fork = H * forkAt * (0.92 + 0.16 * pick(0)), wood: Quad[] = [], puffs: Puff[] = [], boughs: [Vec, Vec][] = []
  const lean: Vec = [(pick(1) - 0.5) * 0.5, fork, (pick(2) - 0.5) * 0.5], branch = (a: Vec, b: Vec, r: number, thin = 0.45) => { boughs.push([a, b]); wood.push(...pole(a, b, r, r * thin, Math.max(3, sides - 2), BARK, 0.86)) }
  const spire = TIERS[crown]
  wood.push(...pole([0, -0.1, 0], [0, 0.35, 0], trunkM * 0.78, trunkM * 0.5, sides, BARK, 0.8), ...pole([0, 0.35, 0], lean, trunkM * 0.5, trunkM * 0.4, sides, BARK, 0.9))
  if (spire) {
    const [tiers, reachAt, flat] = spire, top: Vec = [lean[0] * 0.5, H * 0.93, lean[2] * 0.5]
    wood.push(...pole(lean, top, trunkM * 0.4, 0.04, Math.max(3, sides - 1), BARK, 0.85))
    boughs.push([lean, top])
    for (let i = 0; i < tiers; i++) {
      const t = (i + 0.35) / tiers, y = fork + (H * 0.94 - fork) * t, reach = R * reachAt(t), count = t > 0.8 ? 1 : 3
      for (let k = 0; k < count; k++) {
        const a = k / count * 2 * Math.PI + i * 1.1 + pick(10 + i * 4 + k), away = count === 1 ? 0 : reach * 0.52, c: Vec = [Math.cos(a) * away, y + (pick(50 + i * 4 + k) - 0.5) * 0.7, Math.sin(a) * away]
        if (count > 1 && k < 2) branch([0, y - reach * 0.25, 0], c, trunkM * 0.13)
        puffs.push({ c, r: Math.max(1.05, reach * 0.58), tall: flat })
      }
    }
    return { wood, puffs, boughs }
  }
  // 主枝斜着撑开，枝头各挑一团；中间再补一两团
  const [arms, wide, low, flatness] = ARMS[crown] ?? [4, 0.56, 0.52, 0.88]
  for (let k = 0; k < arms; k++) {
    const a = (k + 0.5 * pick(10 + k)) / arms * 2 * Math.PI, away = R * wide * (0.88 + 0.2 * pick(20 + k)), c: Vec = [Math.cos(a) * away, H * (low + 0.1 * (pick(30 + k) - 0.3)), Math.sin(a) * away]
    const elbow: Vec = [c[0] * 0.5, fork + (c[1] - fork) * 0.62, c[2] * 0.5]
    branch(lean, elbow, trunkM * 0.27, 0.72)
    branch(elbow, c, trunkM * 0.19)
    puffs.push({ c, r: R * (0.4 + 0.07 * pick(40 + k)), tall: flatness })
  }
  const tip: Vec = [R * 0.12 * (pick(5) - 0.5), H * 0.79, R * 0.12 * (pick(6) - 0.5)]
  branch(lean, tip, trunkM * 0.3)
  puffs.push({ c: tip, r: R * 0.52, tall: H * 0.2 / (R * 0.52) }, { c: [R * 0.3 * (pick(7) - 0.5), H * 0.6, R * 0.3 * (pick(8) - 0.5)], r: R * 0.45, tall: 0.8 })
  return { wood, puffs, boughs }
}

const FROND_RAD = 1.5
/** 单干顶冠：一根直干，顶上一圈大叶弯下来，每片叶轴两边垂着小叶 */
function palmQuads({ heightM: H, crownM, forkAt, trunkM, leafM, leaf }: TreeKind, isNear: boolean, seed: number): Quad[] {
  const quota = PIECE_QUADS * (isNear ? 10 : 2), sides = isNear ? 6 : 3, topM = H * forkAt, R = crownM / 2, joints = isNear ? 3 : 2, bend = (chance(seed, 1, 60) - 0.5) * 0.9, core = (y: number): Vec => [bend * (y / topM) ** 2, y, 0]
  const out = [...pole([0, -0.1, 0], core(topM * 0.4), trunkM * 0.62, trunkM * 0.44, sides, BARK, 0.86), ...pole(core(topM * 0.4), core(topM + 0.3), trunkM * 0.44, trunkM * 0.3, sides, BARK, 0.9)], fronds = Math.floor((quota - out.length) / joints / 2)
  for (let k = 0; k < fronds; k++) {
    // 里面的朝上，外面的往下垂
    const own = chance(seed, k, 61), a = k * 2.39996, up = 1.4 - 1.75 * k / fronds, long = R * (1.05 + 0.3 * own), side: Vec = [-Math.sin(a), 0, Math.cos(a)]
    // 叶轴从仰角 up 起，越往外越弯下来，一共弯 FROND_RAD
    const spine = (t: number): Vec => { const out = (Math.sin(up) - Math.sin(up - FROND_RAD * t)) / FROND_RAD * long; return add(core(topM + 0.2), [Math.cos(a) * out, (Math.cos(up - FROND_RAD * t) - Math.cos(up)) / FROND_RAD * long, Math.sin(a) * out]) }
    for (let i = 0; i < joints; i++) for (const s of [-1, 1]) {
      const p = spine(i / joints), q = spine((i + 1) / joints), drop = add(times(side, s * leafM * 0.2), [0, -leafM * 0.24, 0])
      out.push(flat([add(p, drop), add(q, drop), q, p], leafMat(TILE[leaf]), 0.62 + 0.38 * (i + 1) / joints, unit([Math.cos(a) * 0.5 + side[0] * s * 0.4, 0.8, Math.sin(a) * 0.5 + side[2] * s * 0.4])))
    }
  }
  while (out.length < quota) out.push(...out.slice(-1))
  return out
}

/** 落了叶的冠：每片画一丛细枝，都从树枝上长出去，所以看不到断开的 */
const twigQuads = (boughs: Skeleton['boughs'], R: number, quota: number, seed: number): Quad[] => Array.from({ length: quota }, (_, i): Quad => {
  const [from, to] = boughs[i % boughs.length] ?? [[0, 0, 0], [0, 1, 0]], along = less(to, from), t = 0.3 + 0.7 * Math.sqrt(chance(seed, i, 65)), up = 1 - (i + 0.5) / quota * 1.6, a = i * 2.39996, ring = Math.sqrt(1 - up * up)
  const c = add(from, times(along, t)), d = unit(add(times(unit(along), 0.75), [Math.cos(a) * ring, up * 0.6 + 0.2, Math.sin(a) * ring])), long = R * (quota < 40 ? 1.1 : 0.85) * (1 - 0.35 * t) * (0.85 + 0.3 * chance(seed, i, 66)), side = times(unit(cross(d, [Math.cos(a * 3), 0.3, Math.sin(a * 3)])), long * 0.5), end = times(d, long)
  return flat([less(c, side), add(c, side), add(add(c, side), end), add(less(c, side), end)], leafMat(TILE.mass), 0.75 + 0.25 * t, unit(add(d, [0, 0.3, 0])))
})

/** 近看 240 片、中看 48 片。同一个体形的枝叶长在同样的地方，换的时候不会挪位 */
export function treeQuads(id: string, shape: number, isNear: boolean): Quad[] {
  const index = Math.max(0, HERE.kinds.findIndex((kind) => kind.id === id)), kind = kindOf(index * SHAPES), seed = index * 16 + shape, pick = (use: number) => chance(seed, use, 60), { crown, leaf, heightM: H, crownM, leafM } = kind, R = crownM / 2
  if (crown === 'palm') return palmQuads(kind, isNear, seed)
  const { wood, puffs, boughs } = skeleton(kind, isNear ? 6 : 3, pick), bare = isBare(kind), limbs = isNear ? wood : wood.slice(0, bare && !TIERS[crown] ? 33 : 15), quota = PIECE_QUADS * (isNear ? 10 : 2) - limbs.length
  const areas = puffs.map(({ r }) => r * r), total = areas.reduce((a, b) => a + b, 0), out = [...limbs], tile = isNear || leaf === 'willow' || leaf === 'metasequoia' ? TILE[leaf] : TILE.mass
  const middle: Vec = [0, H * 0.6, 0], size = isNear ? leafM : Math.max(leafM * 1.5, Math.sqrt(total * 13 / quota))
  // 中看时主干两段六片、每根枝三片，没画出来的枝上不长
  if (bare) return [...limbs, ...twigQuads(isNear ? boughs : boughs.slice(0, (limbs.length - 6) / 3), R, quota, seed)]
  let used = 0
  puffs.forEach(({ c, r, tall }, k) => {
    const share = k === puffs.length - 1 ? quota - used : Math.min(quota - used, Math.round(quota * (areas[k] ?? 0) / total))
    used += share
    for (let i = 0; i < share; i++) {
      // 均匀撒在叶团的面上，底下少放
      const up = 1 - (i + 0.5) / share * 1.62, a = i * 2.39996 + k, ring = Math.sqrt(Math.max(0, 1 - up * up)), dir: Vec = [Math.cos(a) * ring, up, Math.sin(a) * ring], own = chance(seed * 64 + k, i, 61)
      const at = add(c, [dir[0] * r * 0.86, dir[1] * r * tall * 0.86, dir[2] * r * 0.86]), away = less(at, middle), outward = unit([away[0] / R, away[1] / (H * 0.4), away[2] / R])
      const normal = unit(add(add(times(dir, 0.7), times(outward, 0.6)), [0, 0.2, 0])), depth = Math.min(1, Math.hypot(away[0] / R, away[1] / (H * 0.42), away[2] / R)), shade = (0.5 + 0.5 * depth) * (0.78 + 0.22 * (dir[1] * 0.5 + 0.5)) * (0.9 + 0.2 * own)
      if (crown === 'weep') { // 柳条从枝头往下挂
        const longM = Math.min(at[1] - 0.7, size * (1.5 + 1.1 * own))
        out.push(board([at[0] * 1.06, at[1] - longM * 0.36, at[2] * 1.06], size * 1.05, longM, a + own, leafMat(tile), Math.min(1, shade)))
        continue
      }
      const face: Vec = [dir[0] + (chance(seed * 64 + k, i, 62) - 0.5) * 1.3, dir[1] * 0.8 + 0.35, dir[2] + (chance(seed * 64 + k, i, 63) - 0.5) * 1.3], own2 = size * (0.85 + 0.35 * own)
      out.push(card(at, face, own * 6.28, own2, own2, leafMat(tile), Math.min(1, shade), normal))
    }
  })
  return out
}

// ---- 灌木 ----

const tuft = (count: number, r: number, h: number, mat: number, seed: number, faceUp = 0.4): Quad[] => Array.from({ length: count }, (_, i) => {
  const a = i * 2.39996, own = chance(seed, i, 64), up = 1 - (i + 0.5) / count * 0.95, ring = Math.sqrt(1 - up * up), dir: Vec = [Math.cos(a) * ring, up, Math.sin(a) * ring], size = Math.min(r, h) * (0.85 + 0.3 * own)
  return card([dir[0] * r * 0.72, h * 0.12 + dir[1] * h * 0.62, dir[2] * r * 0.72], add(dir, [0, faceUp, 0]), own * 6.28, size, size, mat, 0.6 + 0.4 * up, add(dir, [0, 0.3, 0]))
})
/** 修平的绿篱：四面和顶都贴满叶子，再冒出几片打破直边 */
function hedge(longM: number, deepM: number, highM: number): Quad[] {
  const mat = leafMat(TILE.hedge), out: Quad[] = []
  for (const part of [-0.25, 0.25]) {
    const x = part * longM
    for (const side of [-1, 1]) out.push(card([x, highM / 2, side * deepM / 2], [0, 0.1, side], 0, longM / 2 * 1.1, highM * 1.1, mat, 0.76, [0, 0.35, side]))
    out.push(card([x, highM, 0], [0, 1, 0], 0, longM / 2 * 1.1, deepM * 1.16, mat, 1, [0, 1, 0]))
  }
  for (const end of [-1, 1]) out.push(card([end * longM / 2, highM / 2, 0], [end, 0.1, 0], 0, deepM * 1.1, highM * 1.1, mat, 0.78, [end, 0.3, 0]))
  for (let i = 0; i < 16; i++) { const own = chance(3, i, 65), side = i % 2 ? 1 : -1; out.push(card([(i + 0.5) / 16 * longM - longM / 2, highM * (0.72 + 0.32 * own), side * deepM * 0.42], [own - 0.5, 0.7, side], own * 6, 0.62, 0.62, mat, 0.86 + 0.14 * own, [0, 0.8, side * 0.6])) }
  return out
}

// ---- 院子和水边的小件 ----

const beam = (a: Vec, b: Vec, r: number, paint: Paint, sides = 3): Quad[] => pole(a, b, r, r, sides, paintMat(paint))
const ring8 = (r: number, y: number): Vec[] => Array.from({ length: 9 }, (_, k) => { const a = k / 8 * 2 * Math.PI; return [Math.cos(a) * r, y, Math.sin(a) * r] })
const at = (list: readonly Vec[], i: number): Vec => list[i] ?? [0, 0, 0]
/** 一圈面：从半径 r0、高 y0 到 r1、y1 */
const skirt = (r0: number, y0: number, r1: number, y1: number, paint: Paint, shade = 1): Quad[] => { const a = ring8(r0, y0), b = ring8(r1, y1); return Array.from({ length: 8 }, (_, k) => flat([at(a, k + 1), at(a, k), at(b, k), at(b, k + 1)], paintMat(paint), shade)) }
const count = <T>(n: number, make: (i: number) => T[]): T[] => Array.from({ length: n }, (_, i) => make(i)).flat()
const railing = (longM: number, highM: number, paint: Paint, dye: number): Quad[] => [...count(3, (i) => box([(i - 1) * longM / 2 * 0.98, 0, 0], [0.1, highM + 0.08, 0.1], paint).slice(0, 4)), board([0, highM * 0.5, 0], longM, highM, 0, leafMat(TILE.bars, dye)), ...box([0, highM, 0], [longM, 0.07, 0.11], paint)]

export interface Thing { readonly quads: readonly Quad[]; /** 占地：长、高、深 */ readonly size: Vec; /** 多远还画 */ readonly seenM: number; /** 影子有几成深，0 是不要影子 */ readonly shadow: number }
const thing = (size: Vec, quads: readonly Quad[], seenM = 120, shadow = 1): Thing => ({ quads, size, seenM, shadow })

export const THINGS = {
  hedge: thing([3, 0.85, 0.9], hedge(3, 0.9, 0.85), 130, 0.7),
  ball: thing([1.5, 1.35, 1.5], tuft(24, 0.78, 1.35, leafMat(TILE.hedge), 7), 130, 0.8),
  fatsia: thing([1.8, 1.1, 1.8], tuft(20, 0.95, 1.05, leafMat(TILE.fatsia, DYE.fatsia), 8, 0.9), 90, 0),
  bed: thing([4, 0.8, 4], [...skirt(2, 0, 2, 0.38, 'stone', 0.9), ...skirt(2, 0.38, 1.8, 0.38, 'concrete'), ...tuft(8, 1.75, 0.85, leafMat(TILE.flower), 9, 1.8)], 120, 0.6),
  ivy: thing([1, 1, 1], count(4, (side) => { const a = side * Math.PI / 2; return count(6, (i) => [board([Math.sin(a) * 0.53, (Math.floor(i / 2) + 0.42) / 3.1, Math.cos(a) * 0.53].map((v, k) => (k === 1 ? v : v + (i % 2 ? 0.24 : -0.24) * (k === 0 ? Math.cos(a) : -Math.sin(a)))) as unknown as Vec, 0.58, 0.4, a, leafMat(TILE.ivy, DYE.ivy), 0.7 + 0.1 * (i % 4))]) }), 150, 0),
  reed: thing([2, 1.9, 1.4], count(10, (i) => [board([(chance(5, i, 66) - 0.5) * 1.5, 0.85 + 0.2 * chance(5, i, 67), (chance(5, i, 68) - 0.5) * 0.9], 1.1, 1.7 + 0.4 * chance(5, i, 67), i * 0.7, leafMat(TILE.reed, DYE.reed), 0.9)]), 110, 0),
  lotus: thing([4, 0.6, 3], [...count(5, (i) => { const r = 0.32 + 0.24 * chance(6, i, 69), x = (chance(6, i, 70) - 0.5) * 3.2, z = (chance(6, i, 71) - 0.5) * 2.3, y = i % 3 === 0 ? 0.35 : 0.03; return [0, 1, 2].map((k) => { const s = (n: number): Vec => { const a = (k * 2 + n) / 6 * 2 * Math.PI; return [x + Math.cos(a) * r, y, z + Math.sin(a) * r] }; return flat([[x, y, z], s(0), s(1), s(2)], paintMat('pad'), 0.8 + 0.2 * chance(6, i, 72), [0, 1, 0]) }) }), ...count(9, (k) => { const i = Math.floor(k / 3), c: Vec = [i - 1, 0.36, (i % 2) - 0.5], p = (n: number, r: number, y: number): Vec => { const b = (k + n) / 3 * 2 * Math.PI; return [c[0] + Math.cos(b) * r, y, c[2] + Math.sin(b) * r] }; return [flat([c, p(0, 0.1, 0.46), p(0.5, 0.2, 0.62), p(1, 0.1, 0.46)], paintMat('pink'), 1, [0, 1, 0])] })], 90, 0),
  wall: thing([6, 2.1, 0.3], [...box([0, 0, 0], [6, 1.9, 0.2], 'cream'), ...box([0, 1.9, 0], [6, 0.13, 0.36], 'roof'), ...box([-2.9, 0, 0], [0.42, 2.15, 0.42], 'stone'), ...box([0, 0, 0], [6, 0.35, 0.26], 'stone').slice(0, 4), ...box([-2.9, 2.15, 0], [0.54, 0.12, 0.54], 'roof')], 150),
  fence: thing([6, 1.7, 0.3], [...box([0, 0, 0], [6, 0.42, 0.26], 'stone'), board([-1.5, 1.02, 0], 3, 1.2, 0, leafMat(TILE.bars, DYE.iron)), board([1.5, 1.02, 0], 3, 1.2, 0, leafMat(TILE.bars, DYE.iron)), ...box([-2.9, 0, 0], [0.36, 1.85, 0.36], 'stone'), ...box([-2.9, 1.85, 0], [0.46, 0.1, 0.46], 'concrete')], 150, 0.5),
  gate: thing([12, 3.6, 3], [...count(2, (i) => box([i ? 4.4 : -4.4, 0, 0], [0.8, 3.2, 0.8], 'stone').concat(box([i ? 4.4 : -4.4, 3.2, 0], [1.05, 0.2, 1.05], 'roof'))), ...box([6.2, 0, 0], [2.4, 2.5, 2.2], 'cream'), ...box([6.2, 2.5, 0], [2.9, 0.22, 2.7], 'roof'), ...box([6.2, 0.95, 0], [2.44, 0.95, 2.24], 'glass').slice(0, 4), ...box([1.9, 0.95, 0.3], [4.6, 0.12, 0.1], 'orange'), board([-2.1, 0.62, 0], 4, 1.2, 0, leafMat(TILE.bars, DYE.white))], 190),
  bikes: thing([9, 2.5, 2.4], [...count(4, (i) => post((i - 1.5) * 2.8, -0.85, 2.3, 0.05, 'green', 3)), ...[0, 1, 2].map((k): Quad => { const p = (n: number): [number, number] => [-1.2 + n * 0.85, 2.18 + Math.sin(n / 3 * Math.PI) * 0.34], [z0, y0] = p(k), [z1, y1] = p(k + 1); return flat([[-4.6, y0, z0], [4.6, y0, z0], [4.6, y1, z1], [-4.6, y1, z1]], paintMat('blue'), 1) }), ...count(4, (i) => beam([(i - 1.5) * 2.8, 2.1, -0.9], [(i - 1.5) * 2.8, 2.3, 1.1], 0.04, 'green')), ...count(9, (i) => [board([(i - 4) * 0.92, 0.52, 0.05], 1.7, 1.05, Math.PI / 2 + 0.12, leafMat(TILE.bike, i % 3 ? DYE.bike : DYE.iron))]), ...box([0, 0, 1.2], [9, 0.08, 0.12], 'concrete').slice(0, 2)], 120, 0.8),
  washing: thing([4.4, 1.95, 0.9], [...post(-2.1, 0, 1.95, 0.04, 'iron', 3), ...post(2.1, 0, 1.95, 0.04, 'iron', 3), ...beam([-2.1, 1.88, -0.25], [2.1, 1.88, -0.25], 0.02, 'iron'), ...beam([-2.1, 1.88, 0.25], [2.1, 1.88, 0.25], 0.02, 'iron'), clothFace(-1.4, -0.25, 1.1, 1.3, 'white'), clothFace(-0.2, -0.25, 0.7, 0.8, 'sky'), clothFace(1.1, -0.25, 1.3, 1.45, 'pink'), clothFace(-1, 0.25, 0.6, 0.75, 'orange'), clothFace(0.3, 0.25, 0.9, 1.2, 'cream'), clothFace(1.4, 0.25, 0.55, 0.85, 'blue')], 100, 0.35),
  gym: thing([7, 2.2, 2.6], [...count(2, (i) => [...post(-2.7, i ? 0.35 : -0.35, 1.35, 0.045, 'blue', 3), ...post(-1, i ? 0.35 : -0.35, 1.35, 0.045, 'blue', 3), ...beam([-2.9, 1.35, i ? 0.35 : -0.35], [-0.8, 1.35, i ? 0.35 : -0.35], 0.04, 'yellow')]), ...post(1, 0, 1.5, 0.07, 'blue'), ...beam([0.4, 1.25, 0], [1.6, 1.25, 0], 0.04, 'yellow'), ...beam([0.7, 1.2, 0], [0.55, 0.28, 0.3], 0.035, 'yellow'), ...beam([1.3, 1.2, 0], [1.45, 0.28, -0.3], 0.035, 'yellow'), ...box([0.55, 0.2, 0.3], [0.5, 0.06, 0.2], 'rubber'), ...box([1.45, 0.2, -0.3], [0.5, 0.06, 0.2], 'rubber'), ...post(3, 0, 2.1, 0.06, 'blue'), ...skirt(0.42, 1.35, 0.36, 1.43, 'yellow')], 110, 0.35),
  slide: thing([6, 3.6, 2.4], [...count(4, (i) => post(-1.6 + (i % 2) * 1.4, i < 2 ? -0.7 : 0.7, 2.6, 0.06, 'yellow', 3)), ...box([-0.9, 1.4, 0], [1.6, 0.12, 1.6], 'blue'), ...[0, 1, 2, 3].map((k): Quad => { const c = [[-1.8, -0.9], [0, -0.9], [0, 0.9], [-1.8, 0.9]] as const, a = c[k] ?? c[0], b = c[(k + 1) % 4] ?? c[0]; return flat([[a[0], 2.55, a[1]], [b[0], 2.55, b[1]], [-0.9, 3.5, 0], [-0.9, 3.5, 0]], paintMat('orange'), 1) }), ...[-0.32, 0.32].map((z) => flat([[-0.1, 1.5, z], [2.7, 0.28, z], [2.7, 0.55, z], [-0.1, 1.85, z]], paintMat('orange'))), flat([[-0.1, 1.5, 0.32], [2.7, 0.28, 0.32], [2.7, 0.28, -0.32], [-0.1, 1.5, -0.32]], paintMat('yellow')), flat([[-2.6, 0, 0.4], [-2.6, 0, -0.4], [-1.7, 1.45, -0.4], [-1.7, 1.45, 0.4]], leafMat(TILE.bars, DYE.white)), board([-0.9, 1.9, 0.72], 1.4, 0.8, 0, leafMat(TILE.bars, DYE.white)), board([-0.9, 1.9, -0.72], 1.4, 0.8, 0, leafMat(TILE.bars, DYE.white))], 120, 0.6),
  bins: thing([6, 2.8, 3], [...box([-0.6, 0, -0.3], [4.4, 2.5, 2.3], 'white'), ...box([-0.6, 2.5, -0.1], [4.9, 0.18, 3], 'roof'), ...count(4, (i) => box([-2.1 + i * 1, 0, 1.15], [0.6, 1, 0.62], (['iron', 'green', 'blue', 'orange'] as const)[i] ?? 'iron')), ...box([-0.6, 1.5, 0.87], [3.6, 0.7, 0.06], 'green').slice(0, 1)], 120),
  pavilion: thing([5, 4.4, 5], [...skirt(2.5, 0, 2.5, 0.3, 'stone'), ...skirt(2.5, 0.3, 0, 0.3, 'concrete'), ...count(6, (i) => { const a = i / 6 * 2 * Math.PI; return post(Math.cos(a) * 1.85, Math.sin(a) * 1.85, 2.75, 0.1, 'brick', 3) }), ...skirt(2.75, 2.85, 1.5, 3.25, 'roof'), ...skirt(1.5, 3.25, 0.06, 4.4, 'roof', 0.92), ...skirt(1.95, 2.55, 1.95, 2.8, 'brick', 0.8)], 190),
  pergola: thing([8, 2.9, 3], [...count(8, (i) => post((i % 4 - 1.5) * 2.4, i < 4 ? -1.1 : 1.1, 2.5, 0.12, 'white', 3)), ...beam([-4, 2.55, -1.1], [4, 2.55, -1.1], 0.09, 'wood'), ...beam([-4, 2.55, 1.1], [4, 2.55, 1.1], 0.09, 'wood'), ...count(8, (i) => [board([(i - 3.5) * 1.05, 2.68, 0], 3, 0.14, Math.PI / 2, paintMat('wood'))]), ...count(7, (i) => [card([(i - 3) * 1.15, 2.85, (chance(8, i, 73) - 0.5) * 0.9], [0.1, 1, 0.1], i, 1.9, 1.9, leafMat(TILE.goldenrain, DYE.hedge), 0.95, [0, 1, 0])]), ...count(3, (i) => [board([(i - 1) * 2.3, 2.25, 1.1], 1.5, 0.8, 0, leafMat(TILE.flower, DYE.violet))])], 140, 0.8),
  bench: thing([1.8, 0.85, 0.6], [...box([-0.7, 0, 0], [0.1, 0.42, 0.45], 'iron').slice(0, 4), ...box([0.7, 0, 0], [0.1, 0.42, 0.45], 'iron').slice(0, 4), ...box([0, 0.42, 0], [1.8, 0.06, 0.5], 'wood'), ...box([0, 0.55, -0.26], [1.8, 0.32, 0.05], 'wood')], 70, 0.8),
  rock: thing([2.4, 1.6, 1.6], [...pole([0, -0.1, 0], [0.15, 0.9, 0], 1.05, 0.72, 6, paintMat('stone'), 0.85), ...pole([0.15, 0.9, 0], [0.3, 1.6, 0.1], 0.72, 0.16, 6, paintMat('stone')), ...pole([-1, -0.1, 0.4], [-0.9, 0.55, 0.4], 0.5, 0.2, 5, paintMat('stone'), 0.92)], 110),
  rail: thing([4, 1.1, 0.12], railing(4, 1.02, 'concrete', DYE.white), 150, 0.4),
  /** 长 1 米、宽 1 米的小桥，按河宽拉长 */
  bridge: thing([1, 1, 1], count(5, (i) => { const y = (t: number) => 0.12 + 0.62 * Math.sin(t * Math.PI), a = i / 5, b = (i + 1) / 5, xa = a - 0.5, xb = b - 0.5; return [flat([[xa, y(a), 0.5], [xb, y(b), 0.5], [xb, y(b), -0.5], [xa, y(a), -0.5]], paintMat('concrete'), 1, [0, 1, 0]), ...[-0.5, 0.5].flatMap((z) => [flat([[xa, y(a) - 0.22, z], [xb, y(b) - 0.22, z], [xb, y(b), z], [xa, y(a), z]], paintMat('stone'), 0.85, [0, 0, Math.sign(z)]), flat([[xa, y(a), z * 0.95], [xb, y(b), z * 0.95], [xb, y(b) + 0.5, z * 0.95], [xa, y(a) + 0.5, z * 0.95]], leafMat(TILE.bars, DYE.white), 1, [0, 0, Math.sign(z)])])] }), 260, 0.8),
  goal: thing([7.4, 2.5, 1.8], [...post(-3.6, 0, 2.44, 0.07, 'white'), ...post(3.6, 0, 2.44, 0.07, 'white'), ...beam([-3.66, 2.44, 0], [3.66, 2.44, 0], 0.07, 'white', 4), ...beam([-3.6, 2.4, 0], [-3.6, 0, -1.6], 0.04, 'white'), ...beam([3.6, 2.4, 0], [3.6, 0, -1.6], 0.04, 'white')], 220, 0.25),
  hoop: thing([1.8, 3.9, 2.4], [...pole([0, 0, -1.2], [0, 3.1, -1.2], 0.12, 0.1, 5, paintMat('blue')), ...beam([0, 3.05, -1.2], [0, 3.3, 0], 0.07, 'blue', 4), ...box([0, 2.9, 0], [1.8, 1.05, 0.06], 'white'), ...box([0, 3.02, 0.05], [0.6, 0.45, 0.03], 'orange').slice(0, 1), ...skirt(0.23, 3.02, 0.23, 3.07, 'orange')], 180, 0.4),
  digger: thing([8, 4.6, 2.8], [...box([0, 0, -0.95], [3.4, 0.8, 0.55], 'rubber'), ...box([0, 0, 0.95], [3.4, 0.8, 0.55], 'rubber'), ...box([-0.4, 0.9, 0], [2.9, 1.1, 2.3], 'yellow'), ...box([0.4, 2, 0.55], [1.3, 1.2, 1], 'glass'), ...box([0.4, 3.2, 0.55], [1.45, 0.1, 1.15], 'yellow'), ...pole([0.8, 1.6, -0.3], [3, 4.3, -0.3], 0.28, 0.2, 4, paintMat('yellow')), ...pole([3, 4.3, -0.3], [4.3, 1.6, -0.3], 0.2, 0.14, 4, paintMat('yellow')), ...box([4.2, 0.7, -0.3], [0.8, 0.9, 1], 'iron')], 220),
  stack: thing([6, 1.6, 2.6], [...box([-1.4, 0, 0], [2.6, 1.3, 2.2], 'brick'), ...box([1.6, 0, -0.6], [2.8, 0.5, 1], 'wood'), ...box([1.6, 0.5, -0.5], [2.6, 0.4, 0.7], 'wood', 0.9), ...box([1.5, 0, 0.8], [2.4, 0.9, 0.9], 'concrete')], 160),
  /** 两只箱子并排，上面再压一只。拉长就是大箱子 */
  crates: thing([6.1, 5.2, 5], [...box([0, 0, -1.25], [6.1, 2.55, 2.4], 'blue'), ...box([0, 0, 1.25], [6.1, 2.55, 2.4], 'orange'), ...box([0.3, 2.6, -1.25], [6.1, 2.55, 2.4], 'green'), ...box([3.06, 0.1, 1.25], [0.03, 2.3, 0.08], 'iron')], 260),
  forklift: thing([3.6, 2.2, 1.3], [...box([-0.5, 0.25, 0], [1.9, 0.85, 1.15], 'yellow'), ...box([-0.5, 0, 0], [1.7, 0.4, 1.25], 'rubber').slice(0, 4), ...count(2, (i) => beam([0.4, 0, i ? 0.35 : -0.35], [0.4, 2.2, i ? 0.35 : -0.35], 0.06, 'iron')), ...count(2, (i) => box([1, 0.1, i ? 0.3 : -0.3], [1.1, 0.06, 0.12], 'iron').slice(0, 5)), ...box([-0.6, 2.05, 0], [1.4, 0.08, 1.1], 'iron')], 130),
  flag: thing([1.8, 9.2, 0.3], [...post(0, 0, 9, 0.07, 'white'), ...box([0, 0, 0], [0.7, 0.35, 0.7], 'stone'), flat([[0.08, 8.8, 0], [1.75, 8.7, 0.1], [1.75, 7.6, 0.1], [0.08, 7.7, 0]], paintMat('orange'))], 240, 0.15),
  /** 地下车库的口子：两道矮墙夹着坡道，上面一片雨棚 */
  ramp: thing([12, 3.2, 6.4], [...count(2, (i) => box([0, 0, i ? 3.05 : -3.05], [12, 1, 0.3], 'stone')), ...box([0, 0, 0], [11.6, 0.05, 5.8], 'roof').slice(-1), ...box([-5.8, 0, 0], [0.3, 2.4, 5.8], 'rubber'), ...count(4, (i) => post(i < 2 ? -5 : 1.5, i % 2 ? 3 : -3, 3, 0.07, 'white', 3)), ...box([-1.8, 3, 0], [8.4, 0.12, 6.8], 'sky')], 190),
  /** 出入口的雨棚，贴着墙，朝 z 伸出去 */
  canopy: thing([7, 3.4, 3], [...box([0, 3.1, 0], [7, 0.22, 3], 'glass'), ...box([0, 3.05, 1.45], [7.1, 0.34, 0.12], 'white').slice(0, 4), ...count(2, (i) => post(i ? 3 : -3, 1.2, 3.1, 0.09, 'white', 4)), ...box([0, 0, -0.2], [6, 0.14, 2.8], 'concrete')], 170, 0.8),
  cabin: thing([9, 3, 3.2], [...box([0, 0, 0], [9, 2.7, 3], 'white'), ...box([0, 2.7, 0], [9.4, 0.18, 3.4], 'blue'), ...count(3, (i) => box([(i - 1) * 2.9 + 0.5, 1, 1.5], [1.3, 1, 0.05], 'glass').slice(0, 1)), ...count(3, (i) => box([(i - 1) * 2.9 - 0.8, 0, 1.5], [0.85, 2, 0.05], 'blue').slice(0, 1)), ...box([0, 0.35, 1.5], [9, 0.12, 0.03], 'blue').slice(0, 1)], 220),
  lamp: thing([0.5, 3.4, 0.5], [...post(0, 0, 3.1, 0.05, 'iron'), ...skirt(0.2, 3.1, 0.2, 3.35, 'white').filter((_, i) => i % 2 === 0), ...skirt(0.3, 3.35, 0, 3.5, 'iron')], 90, 0),
  vines: thing([5, 1.8, 1.2], [...count(4, (i) => [...beam([(i - 1.5) * 1.5, 0, -0.5], [(i - 1.5) * 1.5, 1.8, 0], 0.03, 'wood')]), ...count(8, (i) => [card([(i - 3.5) * 0.62, 0.95 + 0.3 * (i % 2), i % 2 ? 0.2 : -0.25], [0, 0.4, i % 2 ? 1 : -1], 0.3 * i, 1.2, 1.3, leafMat(TILE.goldenrain, DYE.hedge), 0.9, [0, 0.6, i % 2 ? 0.6 : -0.6])])], 90, 0.6),
} satisfies Record<string, Thing>
export type ThingKind = keyof typeof THINGS

// ---- 数表 ----

export interface Pieces { /** 每一份占一行，每个顶点两格：位置和材质，法线和明暗 */ readonly data: Float32Array; readonly rows: number; /** 树：近看从第几行起、中看从第几行起 */ readonly near: readonly number[]; readonly mid: readonly number[]; readonly things: Readonly<Record<ThingKind, { readonly row: number; readonly count: number }>> }
export const NEAR_PIECES = 10, MID_PIECES = 2
export const TABLE_WIDTH = PIECE_VERTICES * 2

/** 按编号摆好全部形体，分很多小步 */
export function* buildPieces(): Generator<void, Pieces & { readonly trees: readonly (readonly Quad[])[] }> {
  const rows: Float32Array[] = [], trees: Quad[][] = [], near: number[] = [], mid: number[] = []
  const put = (quads: readonly Quad[]): { row: number; count: number } => {
    const row = rows.length, pieces = Math.max(1, Math.ceil(quads.length / PIECE_QUADS))
    for (let p = 0; p < pieces; p++) {
      const line = new Float32Array(TABLE_WIDTH * 4)
      quads.slice(p * PIECE_QUADS, (p + 1) * PIECE_QUADS).forEach(({ at: corners, normals, shade, mat }, q) => corners.forEach((corner, k) => { line.set([...corner, mat, ...(normals[k] ?? [0, 1, 0]), shade], (q * 4 + k) * 8) }))
      rows.push(line)
    }
    return { row, count: pieces }
  }
  for (let form = 0; form < FORMS; form++) {
    const { id } = kindOf(form), full = treeQuads(id, form % SHAPES, true)
    trees.push(full)
    near.push(put(full).row)
    mid.push(put(treeQuads(id, form % SHAPES, false)).row)
    yield
  }
  const things = Object.fromEntries(Object.entries(THINGS).map(([kind, { quads }]) => [kind, put(quads)])) as Pieces['things'] // 键就是 THINGS 的键
  yield
  const data = new Float32Array(rows.length * TABLE_WIDTH * 4)
  rows.forEach((line, i) => data.set(line, i * line.length))
  return { data, rows: rows.length, near, mid, things, trees }
}
