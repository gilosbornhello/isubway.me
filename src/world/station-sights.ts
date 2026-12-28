import { finish, type Finish } from './materials.ts'
import type { Hall } from './station-hall.ts'
import { shade, type Kit, type Spot } from './station-pen.ts'
import { speckle, type Paint } from './station-walls.ts'

// 站外的景：地下站路面上的出入口、绿化屋顶；高架站旁的银杏、樱花、栾树和石库门式拱廊；站台端部的小棚。
// 都在站外或站台端头，不画进站台里。树有季节，这里固定成花叶最好认的样子，资料页里写明。

interface Tree { readonly crown: Finish; readonly tip: Finish; readonly highM: number; readonly wideM: number }
const TRUNK = finish(0x6e5a48, 0.9)
const TREES = {
  ginkgo: { crown: finish(0xd9a92b, 0.9), tip: finish(0xeac14c, 0.9), highM: 9.5, wideM: 2.1 },
  cherry: { crown: finish(0xe7b3c2, 0.9), tip: finish(0xf3d2da, 0.9), highM: 6, wideM: 2.2 },
  goldenrain: { crown: finish(0x7f9148, 0.9), tip: finish(0xc3694f, 0.9), highM: 15.6, wideM: 3.6 },
} as const satisfies Record<string, Tree>
const GRASS = finish(0x7f9a62, 0.95), LEAF = finish(0x5f8050, 0.95)

/** 树冠一团：绕一圈几个点，三层各在多高、多宽。每点再按位置进出一点，才不像切出来的球 */
const PUFF_SIDES = 6, PUFF_ROWS = [[0.16, 0.62], [0.46, 1], [0.8, 0.72]] as const
/** 一排超过这么多棵，每棵少一根枝、少一团叶：车站的面数有上限 */
const MANY_TREES = 14
/** 一棵树：树干分出几根主枝，枝头各托一团不规整的花叶，顶上再补两团 */
function drawTree(kit: Kit, m: number, lateral: number, footM: number, size: number, { crown, tip, highM, wideM }: Tree, limbs: number): void {
  const high = highM * size, wide = wideM * size, seed = Math.round(m * 7 + lateral * 3), roll = (i: number) => speckle(seed + i * 13, 7 + i % 5), forkM = footM + high * 0.32
  kit.post(m, lateral, [footM, forkM + high * 0.08], 0.024 * high, TRUNK, 5)
  const puff = (i: number, at: number, side: number, y: number, r: number, tall: number) => {
    const own = y - footM > high * 0.62 ? tip : crown, low: Spot = [at, side, y - tall * 0.5], top: Spot = [at, side, y + tall * 0.52]
    const rows = PUFF_ROWS.map(([t, wider], row) => Array.from({ length: PUFF_SIDES }, (_, k): Spot => {
      const a = 2 * Math.PI * (k + roll(i) + row * 0.5) / PUFF_SIDES, out = r * wider * (0.78 + 0.44 * roll(i * 31 + k * 5 + row))
      return [at + Math.cos(a) * out, side + Math.sin(a) * out, y + tall * (t - 0.5) + r * 0.16 * (roll(i * 17 + k + row * 9) - 0.5)]
    }))
    const [foot = [], waist = [], shoulder = []] = rows
    for (let k = 0; k < PUFF_SIDES; k++) {
      // 深浅只分四档，颜色种类才有限
      const j = (k + 1) % PUFF_SIDES, dapple = 0.92 + 0.04 * Math.floor(roll(i * 7 + k) * 4), [a, b, c, d, e, f] = [foot[k], foot[j], waist[k], waist[j], shoulder[k], shoulder[j]]
      if (!a || !b || !c || !d || !e || !f) return
      kit.face(a, b, d, c, shade(own, 0.76 * dapple))
      kit.face(c, d, f, e, shade(own, 0.94 * dapple))
      // 底和顶两瓣并一块，省一半
      const after = [foot[(k + 2) % PUFF_SIDES], shoulder[(k + 2) % PUFF_SIDES]]
      if (k % 2 === 0 && after[0] && after[1]) { kit.face(a, b, after[0], low, shade(own, 0.64)); kit.face(e, f, after[1], top, shade(own, 1.02)) }
    }
  }
  for (let i = 0; i < limbs; i++) {
    const a = 2 * Math.PI * (i + 0.6 * roll(i + 40)) / limbs, out = wide * (0.5 + 0.18 * roll(i + 50)), y = footM + high * (0.5 + 0.16 * roll(i + 60)), at = m + Math.cos(a) * out, side = lateral + Math.sin(a) * out
    kit.rod([m, lateral, forkM], [at, side, y], 0.012 * high, TRUNK)
    puff(i, at, side, y + high * 0.05, wide * (0.44 + 0.1 * roll(i + 70)) * (limbs > 3 ? 1 : 1.2), high * 0.34)
  }
  for (const [i, k] of limbs > 3 ? [[5, -1], [6, 1]] as const : [[5, 0]] as const) puff(i, m + k * wide * 0.24, lateral - k * wide * 0.16, footM + high * (0.76 + 0.05 * roll(i)), wide * 0.5, high * 0.4)
}

export function drawSights(kit: Kit, hall: Hall, paint: Paint): void {
  const { sights } = hall.design.style, lengthM = hall.toM - hall.fromM, isLeft = (hall.trackM ?? 0) < 0
  /** 站台、轨道往这一边最远伸到哪，再让开一点 */
  const outM = (k: -1 | 1): number => k * (Math.max(5, k * (hall.trackM ?? 0) + 2.9, k * (hall.bypassM ?? 0), k * (hall.across?.side ?? 0) * (hall.across?.farM ?? 0), ...hall.sides.map(({ side, farM }) => k * side * farM)) + 4.6), leftM = outM(-1), rightM = outM(1)
  // 虹口足球场站的樱花夹在站台边和 7.1 米外的楼墙中间：树冠最宽 3.4 米半径，立在正中，两边都碰不到
  const slimM = (k: number, i: number): number => (sights.includes('cherry') ? 0.4 * (speckle(i, 5) - 0.5) - 1.05 * k : 0.8 * (speckle(i, 5) - 0.5))
  for (const kind of ['ginkgo', 'cherry', 'goldenrain'] as const) if (sights.includes(kind)) {
    const everyM = kind === 'ginkgo' ? 7 : 8.5, count = Math.floor(lengthM / everyM), limbs = count > MANY_TREES ? 3 : 4
    for (let i = 0; i < count; i++) {
      const m = hall.fromM + (i + 0.5) * everyM, size = 0.86 + 0.28 * speckle(i, 3)
      // 右边靠车头的一段空着，跟车镜头从那里看过来
      for (const [at, isShown] of [[leftM, isLeft || i % 2 === 0], [rightM, m < hall.stopM - lengthM * 0.5]] as const) if (isShown) drawTree(kit, m, at + slimM(Math.sign(at), i), hall.footAt(m), size, TREES[kind], limbs)
    }
  }
  if (sights.includes('arcade')) drawArcade(kit, hall, leftM - 1, paint)
  if (sights.includes('shelter')) drawShelters(kit, hall, paint)
  if (hall.isUnder) drawEntrances(kit, hall, paint, sights.includes('greenroof'))
}

/** 石库门式的拱廊：一间一间，柱子、半圆拱、山花。在站外路边，另一头还接着走 */
function drawArcade(kit: Kit, hall: Hall, at: number, paint: Paint): void {
  const wideM = 4.2, count = Math.min(22, Math.floor((hall.toM - hall.fromM) / wideM)), backM = at - 3, brick = paint.accent, stone = paint.wall
  for (let i = 0; i < count; i++) {
    const fromM = hall.middleM + (i - count / 2) * wideM, toM = fromM + wideM, m = (fromM + toM) / 2, foot = hall.footAt(m), spring = foot + 2.5, r = wideM / 2 - 0.45, topM = foot + 5.2
    kit.box({ fromM: fromM - 0.45, toM: fromM + 0.45 }, [at - 0.3, at + 0.3], [foot, spring], stone)
    for (let k = 0; k < 8; k++) {
      const a = Math.PI * k / 8, b = Math.PI * (k + 1) / 8, p = [m - Math.cos(a) * r, spring + Math.sin(a) * r] as const, q = [m - Math.cos(b) * r, spring + Math.sin(b) * r] as const
      kit.face([p[0], at, p[1]], [q[0], at, q[1]], [q[0], at, topM], [p[0], at, topM], brick)
      kit.face([p[0], at + 0.04, p[1]], [q[0], at + 0.04, q[1]], [m - Math.cos(b) * (r + 0.28), at + 0.04, spring + Math.sin(b) * (r + 0.28)], [m - Math.cos(a) * (r + 0.28), at + 0.04, spring + Math.sin(a) * (r + 0.28)], stone)
    }
    for (const [a, b] of [[fromM, m - r], [m + r, toM]] as const) kit.face([a, at, spring], [b, at, spring], [b, at, topM], [a, at, topM], brick)
    kit.face([fromM, backM, foot], [toM, backM, foot], [toM, backM, topM], [fromM, backM, topM], shade(brick, 0.7))
    // 坡屋顶顺着街，每三间一道山墙：从站台、从车外往下看也认得出是一排老房子
    kit.box({ fromM, toM }, [at, at + 0.35], [topM, topM + 0.3], stone)
    kit.sheet({ fromM, toM }, [[backM - 0.4, topM], [(backM + at) / 2, topM + 1.5], [at + 0.45, topM + 0.2]], [shade(brick, 0.86), shade(brick, 1.12)])
    if (i % 3 === 0) kit.sheet({ fromM: fromM - 0.18, toM: fromM + 0.18 }, [[backM - 0.4, foot], [backM - 0.4, topM + 0.5], [(backM + at) / 2, topM + 2.2], [at + 0.4, topM + 0.7], [at + 0.4, foot]], [stone])
    if (i % 3 === 1) { kit.face([fromM, at + 0.05, topM + 0.3], [toM, at + 0.05, topM + 0.3], [m, at + 0.05, topM + 1.7], [m, at + 0.05, topM + 1.7], brick); kit.box({ fromM: m - 0.4, toM: m + 0.4 }, [at, at + 0.1], [topM + 0.5, topM + 0.95], stone) }
  }
}
/** 站台两头给司机挡雨的小棚 */
function drawShelters(kit: Kit, hall: Hall, paint: Paint): void {
  for (const { side, nearM } of hall.sides) for (const m of [hall.fromM + 3, hall.toM - 7.5]) {
    const range = { fromM: m, toM: m + 4.5 }, a = side * (nearM + 1.5), b = side * (nearM + 3.7), lat = a < b ? [a, b] as const : [b, a] as const, c = (a + b) / 2
    kit.sheet(range, [[lat[0], 3.9], [c, 4.7], [lat[1], 3.9]], [paint.accent, shade(paint.accent, 0.85)])
    kit.sheet(range, [[lat[0], 3.8], [c, 4.6], [lat[1], 3.8]], [paint.wall])
    for (const n of [m + 0.2, m + 4.2]) { kit.box({ fromM: n, toM: n + 0.1 }, side > 0 ? [b - 0.12, b] : [b, b + 0.12], [hall.topM, 3.9], paint.metal); kit.rod([n + 0.05, b, 3.8], [n + 0.05, a, 3.8], 0.05, paint.metal) }
  }
}
/** 路面上的出入口：玻璃小房子。剖口两边各一座，从车外往下看时站在坑沿上 */
function drawEntrances(kit: Kit, hall: Hall, paint: Paint, isGreen: boolean): void {
  const lengthM = hall.toM - hall.fromM
  for (const [side, at] of [[-1, hall.middleM + lengthM * 0.2], [-1, hall.middleM - lengthM * 0.24], [1, hall.middleM - lengthM * 0.24]] as const) {
    const range = { fromM: at - 4.5, toM: at + 4.5 }, foot = hall.footAt(at), lat = side < 0 ? [-18.4, -15] as const : [15, 18.4] as const
    kit.box(range, lat, [foot, foot + 0.6], paint.wall)
    kit.box({ fromM: range.fromM + 0.1, toM: range.toM - 0.1 }, [lat[0] + 0.1, lat[1] - 0.1], [foot + 0.6, foot + 2.9], paint.glass)
    kit.box({ fromM: range.fromM - 0.8, toM: range.toM + 0.4 }, [lat[0] - 0.4, lat[1] + 0.4], [foot + 2.9, foot + 3.2], paint.roof)
    kit.box({ fromM: range.fromM - 0.86, toM: range.fromM - 0.8 }, [lat[0] - 0.4, lat[1] + 0.4], [foot + 2.7, foot + 3.2], paint.line)
    kit.box({ fromM: range.fromM - 2.4, toM: range.fromM - 2.1 }, [lat[0] + 0.2, lat[0] + 1], [foot, foot + 3.6], paint.line)
    for (let m = range.fromM; m <= range.toM - 0.1; m += 2.2) for (const l of lat) kit.box({ fromM: m, toM: m + 0.1 }, [l - 0.05, l + 0.05], [foot + 0.6, foot + 2.9], paint.metal)
  }
  if (!isGreen) return
  // 起伏的绿化屋顶，中间开一条天窗，入口一顶尖尖的膜棚
  const foot = hall.footAt(hall.middleM), range = { fromM: hall.middleM - lengthM * 0.14, toM: hall.middleM + lengthM * 0.14 }, half = (range.toM - range.fromM) / 2
  const lift = (m: number) => foot + 0.4 + 4.4 * Math.cos((m - hall.middleM) / half * Math.PI / 2) ** 0.7
  kit.sheet(range, (m) => [[-15, foot], [-17.5, lift(m) * 0.75 + foot * 0.25], [-21, lift(m)], [-24, lift(m)], [-28, lift(m) * 0.7 + foot * 0.3], [-31, foot]], [LEAF, GRASS, paint.light, GRASS, LEAF], 4)
  const m = range.toM + 6
  for (let i = 0; i < 8; i++) { const a = Math.PI * i / 4, b = Math.PI * (i + 1) / 4, rim = (t: number, k: number) => [m + Math.cos(t) * 5, -21 + Math.sin(t) * 5, foot + (k % 2 ? 2.4 : 3.3)] as const; kit.face(rim(a, i), rim(b, i + 1), [m, -21, foot + 7.5], [m, -21, foot + 7.5], shade(paint.wall, i % 2 ? 1.12 : 0.96)) }
  kit.post(m, -21, [foot, foot + 7.6], 0.14, paint.metal, 6)
}
