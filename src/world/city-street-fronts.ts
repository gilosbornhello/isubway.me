import type { Front, StreetKind } from '../line/street-scenes.ts'
import { STREET } from '../line/street-scenes.ts'
import type { Block } from './city-blocks.ts'
import { chance } from './city-districts.ts'
import type { Flat } from './city-geometry.ts'
import { pointOn, ROW_M, rowsOf, WALK_M, type Street, type StreetPlan } from './city-street-plan.ts'

// 沿街摆什么：每 100 米一格，按这一段的比例挑店面、板楼、农舍、大棚、堆场，再种树、立灯。
// 全由街道编号和格子号决定，走到哪里、从哪个方向来都是同一批。不代表任何真实房屋。

export type PropKind = 'container' | 'crane' | 'greenhouse' | 'crop' | 'busStop' | 'lamp'
export interface Prop extends Flat { readonly kind: PropKind; readonly baseM: number; readonly alongM: number; readonly acrossM: number; readonly heightM: number; readonly turnRad: number; readonly tone: number }
export interface Fronts { readonly blocks: readonly Block[]; readonly props: readonly Prop[]; readonly trees: readonly Block[] }

export const FRONT_CELL_M = 100
/** 人行道外沿到墙 */
const YARD_M = 3
const FRONT_FROM_M = WALK_M + YARD_M
const WIDE_M: Readonly<Record<Front, number>> = { shop: 34, lane: 50, slab: 50, tower: 46, office: 50, hall: 48, shed: 50, yard: 50, house: 25, greenhouse: 50, crop: 50, grove: 25 }
/** 一格里放得下几份，凑满 100 m */
const CROP_GAP_M = 3
/** 集装箱的外形尺寸，标准 12.2 m 箱 */
const BOX = { alongM: 12.2, acrossM: 2.44, heightM: 2.6 } as const

/** 地块里的一样东西：along 顺着街，across 从人行道往外 */
interface Item { readonly along: number; readonly across: number; readonly alongM: number; readonly acrossM: number; readonly heightM: number; readonly baseM?: number }
interface Lot { readonly front: Front; readonly wideM: number; readonly pick: (use: number) => number; readonly kind: StreetKind }
interface Made { readonly blocks?: readonly (Item & { readonly kind: Block['kind'] })[]; readonly props?: readonly (Item & { readonly kind: PropKind; readonly tone?: number })[]; readonly trees?: readonly { readonly along: number; readonly across: number; readonly sizeM: number }[] }

const grove = (count: number, pick: Lot['pick'], wideM: number, fromM = 3, deepM = ROW_M - 6): NonNullable<Made['trees']> =>
  Array.from({ length: count }, (_, i) => ({ along: (pick(60 + i) - 0.5) * (wideM - 4), across: fromM + pick(90 + i) * deepM, sizeM: 5 + 4.5 * pick(120 + i) }))

const MAKE: Readonly<Record<Front, (lot: Lot) => Made>> = {
  shop: ({ wideM, pick, kind }) => {
    const lowM = 7.5 + 3.5 * Math.floor(pick(1) * 3)
    return { blocks: [{ kind: 'shop', along: 0, across: 7, alongM: wideM - 1.5, acrossM: 13, heightM: lowM }, ...(pick(2) < 0.6 ? [{ kind: 'slab', along: 0, across: 32, alongM: wideM - 5, acrossM: 12.5, heightM: Math.max(17, heightOf(kind, pick(3), 0.7)) } as const] : [])], trees: grove(3, pick, wideM, 16, 7) }
  },
  // 两排弄堂房子，中间是巷子；沿街一排底层开店
  lane: ({ wideM, pick }) => ({
    blocks: [{ kind: 'shop', along: 0, across: 5, alongM: wideM - 1.5, acrossM: 9, heightM: 7 + 2.5 * pick(1) }, ...[17, 29, 41].flatMap((across, row) => [-0.25, 0.25].map((share, i) => ({ kind: 'lane', along: share * wideM, across, alongM: wideM / 2 - 3.5, acrossM: 8.2, heightM: 7.5 + 3 * pick(4 + row * 2 + i) } as const)))],
  }),
  slab: ({ wideM, pick, kind }) => ({
    blocks: [...(pick(1) < 0.7 ? [{ kind: 'shop', along: 0, across: 5, alongM: wideM - 2, acrossM: 8, heightM: 4.6 } as const] : []), ...[17, 38].map((across, row) => ({ kind: 'slab', along: 0, across, alongM: wideM - 6 - 6 * pick(2 + row), acrossM: 12.2, heightM: heightOf(kind, pick(4), row ? 1 : 0.8) } as const))],
    trees: grove(6, pick, wideM, 25, 5),
  }),
  tower: ({ wideM, pick, kind }) => {
    const heightM = heightOf(kind, 0.35 + 0.65 * pick(1)), along = (pick(2) - 0.5) * 10, body = { along, across: 25, alongM: 26 + 6 * pick(3), acrossM: 17 }
    return { blocks: [{ kind: 'shop', along: 0, across: 5, alongM: wideM - 3, acrossM: 9, heightM: 8.5 }, { kind: 'tower', ...body, heightM }, { kind: 'crown', ...body, alongM: 11, acrossM: 8, heightM: 4.5, baseM: heightM }], trees: grove(6, pick, wideM, 36, 7) }
  },
  office: ({ wideM, pick, kind }) => {
    const lowM = 11 + 6 * pick(1), highM = Math.max(16, heightOf(kind, 0.3 + 0.7 * pick(2)) - lowM), shaft = { along: (pick(3) - 0.5) * 8, across: 21, alongM: 32, acrossM: 25 }
    return { blocks: [{ kind: 'podium', along: 0, across: 20, alongM: wideM - 5, acrossM: 34, heightM: lowM }, { kind: 'office', ...shaft, heightM: highM, baseM: lowM }, { kind: 'crown', ...shaft, alongM: 18, acrossM: 14, heightM: 5, baseM: lowM + highM }], trees: grove(4, pick, wideM, 39, 4) }
  },
  hall: ({ wideM, pick, kind }) => ({ blocks: [{ kind: 'podium', along: 0, across: 25, alongM: wideM - 14 * pick(1) - 6, acrossM: 18, heightM: Math.min(22, heightOf(kind, pick(2), 0.7)) }], trees: grove(7, pick, wideM, 1, 11) }),
  shed: ({ wideM, pick, kind }) => ({ blocks: [{ kind: 'shed', along: 0, across: 24, alongM: wideM - 3, acrossM: 32, heightM: heightOf(kind, pick(1)) }], trees: grove(3, pick, wideM, 1, 3) }),
  yard: ({ wideM, pick }) => ({
    props: [
      ...[8, 11.2, 14.4, 24, 27.2, 30.4].flatMap((across, row) => [-1.5, -0.5, 0.5, 1.5].flatMap((slot, i) => Array.from({ length: Math.floor(pick(10 + row * 4 + i) * 5) }, (_, level) => ({ kind: 'container', along: slot * (BOX.alongM + 0.25), across, ...BOX, baseM: level * BOX.heightM, tone: pick(40 + row * 16 + i * 4 + level) } as const)))),
      ...(pick(1) < 0.5 ? [{ kind: 'crane', along: (pick(2) - 0.5) * 26, across: 11.2, alongM: 9, acrossM: 14, heightM: 17.5, tone: wideM / 100 } as const] : []),
    ],
  }),
  house: ({ wideM, pick }) => ({
    blocks: [0, 1].flatMap((row) => (pick(1 + row) < 0.82 ? [{ kind: 'house', along: (pick(3 + row) - 0.5) * (wideM - 15), across: 10 + row * 21 + 4 * pick(5 + row), alongM: 10 + 4 * pick(7 + row), acrossM: 8.5, heightM: 5.6 + 2.8 * Math.floor(pick(9 + row) * 2) } as const] : [])),
    trees: grove(4, pick, wideM, 17, 6),
  }),
  greenhouse: ({ wideM, pick }) => ({ props: [-2.5, -1.5, -0.5, 0.5, 1.5, 2.5].map((slot) => ({ kind: 'greenhouse', along: slot * (wideM / 6.1), across: 22, alongM: 6.8, acrossM: 38, heightM: 2.9, tone: pick(1) } as const)) }),
  crop: ({ wideM, pick }) => ({ props: [{ kind: 'crop', along: 0, across: 22, alongM: wideM - CROP_GAP_M, acrossM: ROW_M - 6, heightM: 0.25 + 0.5 * pick(1), tone: pick(2) }], trees: pick(3) < 0.55 ? Array.from({ length: 7 }, (_, i) => ({ along: (i / 7 - 0.43) * wideM, across: 43.4, sizeM: 4.5 + 3 * pick(20 + i) })) : [] }),
  grove: ({ wideM, pick }) => ({ trees: grove(Math.round(wideM / 2.6), pick, wideM) }),
}
const heightOf = ({ heightM: [low, high] }: StreetKind, share: number, scale = 1): number => (low + (high - low) * share ** 1.3) * scale

/** 按比例挑一种 */
function frontAt({ front }: StreetKind, share: number): Front {
  let left = share
  const all = Object.entries(front) as [Front, number][] // 键由 streetProblems 核对过
  for (const [name, part] of all) { left -= part; if (left < 0) return name }
  return all[0]?.[0] ?? 'grove'
}

/** 第 index 格。row 0 贴着人行道，往外一排排数 */
function makeCell(street: Street, index: number, plan: StreetPlan): Fronts {
  const { id, kind, lengthM } = street, cellM = lengthM / Math.max(1, Math.round(lengthM / FRONT_CELL_M)), startM = index * cellM, blocks: Block[] = [], props: Prop[] = [], trees: Block[] = []
  const placeAt = (m: number, across: number) => { const p = pointOn(street, Math.max(0, Math.min(lengthM, m))); return { x: p.x - Math.sin(p.turnRad) * across, z: p.z + Math.cos(p.turnRad) * across, turnRad: p.turnRad } }
  /** 每隔 8 m 以内查一点，横穿过来的街漏不掉 */
  const isClear = (at: Flat & { readonly turnRad: number }, alongM: number, acrossM: number) => {
    const c = Math.cos(at.turnRad), s = Math.sin(at.turnRad), n = Math.ceil(alongM / 8), k = Math.ceil(acrossM / 8)
    for (let i = 0; i <= n; i++) for (let j = 0; j <= k; j++) {
      const right = (i / n - 0.5) * alongM, down = (j / k - 0.5) * acrossM
      if (!plan.isFree(street, at.x + right * c - down * s, at.z + right * s + down * c, 0.6)) return false
    }
    return true
  }
  const plant = (at: Flat, sizeM: number, tone: number) => { trees.push({ x: at.x, z: at.z, eastWestM: sizeM, northSouthM: sizeM, heightM: sizeM * 1.25, baseM: 0, turnRad: tone * 6, kind: 'mass', tone }) }

  for (let row = 0; row < rowsOf(kind); row++) {
    // 沿街一排用本段的比例；村镇和堆场后面几排是田和树
    for (let along = 0, n = 0; along < cellM - 20; n++) {
      const seed = id * 64 + index, use = 200 * row + 9 * n, front = frontAt(kind, chance(seed, use, 50)), wideM = Math.min(cellM - along, WIDE_M[front]), middleM = startM + along + wideM / 2
      along += wideM
      if (chance(seed, use, 51) > kind.filled) continue
      const made = MAKE[front]({ front, wideM, kind, pick: (key) => chance(seed, use, 100 + key) }), offM = FRONT_FROM_M + row * ROW_M
      let isHostKept = true
      for (const [k, { kind: shape, along: by, across, alongM, acrossM, heightM, baseM = 0 }] of (made.blocks ?? []).entries()) {
        const at = placeAt(middleM + by, offM + across), isOn = baseM > 0
        if (isOn ? !isHostKept : !isClear(at, alongM, acrossM)) { if (shape !== 'shop') isHostKept = false; continue }
        const [low, high] = kind.tone
        blocks.push({ x: at.x, z: at.z, eastWestM: alongM, northSouthM: acrossM, heightM, baseM, turnRad: at.turnRad, kind: shape, tone: low + (high - low) * chance(seed, use, 52 + (isOn ? 0 : k)) })
      }
      for (const { kind: shape, along: by, across, alongM, acrossM, heightM, baseM = 0, tone = 0.5 } of made.props ?? []) {
        const at = placeAt(middleM + by, offM + across)
        if (isClear(at, alongM, acrossM)) props.push({ kind: shape, x: at.x, z: at.z, baseM, alongM, acrossM, heightM, turnRad: at.turnRad, tone })
      }
      for (const { along: by, across, sizeM } of made.trees ?? []) { const at = placeAt(middleM + by, offM + across); if (plan.isFree(street, at.x, at.z, 2) && isOffWalls(at, blocks)) plant(at, sizeM, chance(seed, use, 400 + Math.round(across * 7 + by))) }
    }
  }

  // 人行道上：靠墙一排行道树，靠轨道一侧立灯；每隔几百米一个公交站
  const toM = startM + cellM, walkM = STREET.halfM + STREET.walkM * 0.55, stops = index % 5 === 2 && kind.busShare > 0.1
  for (let i = Math.ceil(startM / kind.treeM); i * kind.treeM < toM; i++) {
    const m = i * kind.treeM, right = placeAt(m, walkM), left = placeAt(m + kind.treeM / 2, -walkM), isStop = stops && Math.abs(m - startM - cellM / 2) < 11
    if (!isStop && m > 6 && m < lengthM - 6) plant(right, 5.5 + 2.6 * chance(id, i, 60), chance(id, i, 61))
    if (chance(id, i, 62) < 0.72 && m < lengthM - 12) plant(left, 4.2 + 1.6 * chance(id, i, 63), chance(id, i, 64))
  }
  const lamp = (m: number, across: number, turn: number) => { const at = placeAt(m, across); props.push({ kind: 'lamp', ...at, turnRad: at.turnRad + turn, baseM: 0, alongM: 1, acrossM: 1, heightM: 1, tone: 0.5 }) }
  for (let i = Math.ceil(startM / kind.lampM); i * kind.lampM < toM; i++) { const m = i * kind.lampM + 3; if (m < lengthM - 3) lamp(m, (STREET.halfM + 0.5), 0) }
  if (stops) { const at = placeAt(startM + cellM / 2, STREET.halfM + 1.9); props.push({ kind: 'busStop', ...at, baseM: 0, alongM: 9, acrossM: 1.7, heightM: 2.7, tone: chance(id, index, 65) }) }
  return { blocks, props, trees }
}
const isOffWalls = ({ x, z }: Flat, blocks: readonly Block[]) => blocks.every((b) => {
  const c = Math.cos(b.turnRad), s = Math.sin(b.turnRad), dx = x - b.x, dz = z - b.z
  return Math.abs(dx * c + dz * s) > b.eastWestM / 2 + 2.2 || Math.abs(dz * c - dx * s) > b.northSouthM / 2 + 2.2
})

/** 沿街 fromM 至 toM 碰到的各格 */
export function frontsOf(street: Street, fromM: number, toM: number, plan: StreetPlan, kept?: Map<string, Fronts>): Fronts {
  const count = Math.max(1, Math.round(street.lengthM / FRONT_CELL_M)), cellM = street.lengthM / count, cells: Fronts[] = []
  for (let i = Math.max(0, Math.floor(fromM / cellM)); i < Math.min(count, Math.ceil(toM / cellM)); i++) {
    const key = `${street.id}:${i}`, cell = kept?.get(key) ?? makeCell(street, i, plan)
    kept?.set(key, cell)
    cells.push(cell)
  }
  return { blocks: cells.flatMap((c) => c.blocks), props: cells.flatMap((c) => c.props), trees: cells.flatMap((c) => c.trees) }
}
