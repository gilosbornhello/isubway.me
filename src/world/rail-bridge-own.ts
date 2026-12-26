import type { BridgeKind } from '../line/street-style.ts'
import { bridgeAt, legTopOf, lowOf, standsAlong } from './bridge-style.ts'
import { inkOf } from './city-style.ts'
import type { ExteriorPath } from './exterior-path.ts'
import { overlap, ticks, type Range } from './frame.ts'
import { finish, type Finish } from './materials.ts'
import type { BridgePart } from './rail-bridge.ts'
import { banded, brick, lay, railFinish } from './rail-view.ts'
import type { Pen, Shape } from './track-mesh.ts'

// 列车近旁的高架桥，照这座城自己的资料：明桥面钢板梁加两柱排架，或者一孔一孔的混凝土拱。

const TOP_M = -0.42, STEEL_AT_M = 1
const known = new WeakMap<BridgeKind, Readonly<Record<'body' | 'pier' | 'edge' | 'panel' | 'plank', Finish>>>()
function looksOf(kind: BridgeKind): Readonly<Record<'body' | 'pier' | 'edge' | 'panel' | 'plank', Finish>> {
  const own = known.get(kind), ink = (hex: string): Finish => (kind.deck === 'ties' ? finish(inkOf(hex), 0.6) : railFinish(inkOf(hex), 0.85, 'cast'))
  if (own) return own
  // 柱子是一块块方的，不带贴图坐标，用混凝土花纹会整根落在接缝的深色上
  const made = { body: ink(kind.color), pier: finish(inkOf(kind.pier), 0.8), edge: ink(kind.edge.color), panel: finish(inkOf(kind.edge.panel ?? kind.edge.color), 0.6), plank: finish(0x82796c, 0.9) }
  known.set(kind, made)
  return made
}
/** 工字的钢板梁，顺时针绕一圈 */
const plate = (x: number, lowM: number): Shape => { const foot = -lowM; return [[x - 0.03, TOP_M], [x + 0.03, TOP_M], [x + 0.03, foot + 0.05], [x + 0.18, foot + 0.05], [x + 0.18, foot], [x - 0.18, foot], [x - 0.18, foot + 0.05], [x - 0.03, foot + 0.05], [x - 0.03, TOP_M]] }

export function drawOwnBridge(pen: Pen, path: ExteriorPath, part: Range, kind: BridgeKind, { mate, view, footAt, wallsOf, drawn }: BridgePart): void {
  const { frame } = path, look = looksOf(kind), { near } = banded(part, view, { behindM: 20, aheadM: 100 }, { behindM: 75, aheadM: 75 }), isVault = kind.lowM[0] !== kind.lowM[1]
  const byAt = (m: number): readonly [number, number] => { const by = mate?.offsetAt(m) ?? 0; return [Math.min(0, by), Math.max(0, by)] }, lowAt = (m: number): number => { const own = bridgeAt(frame.at(m)); return lowOf(kind, own?.alongM ?? m, own?.gaps) }
  if (kind.deck === 'ties') for (const k of mate ? [0, 1] : [0]) for (const side of [-1, 1]) lay(pen, frame, part, [], { stepM: 6, finishes: [look.body], outline: (m) => plate((k ? mate?.offsetAt(m) ?? 0 : 0) + side * STEEL_AT_M, kind.lowM[0]) })
  else lay(pen, frame, part, [], {
    stepM: isVault ? kind.everyM / 10 : 6, tileM: 1, finishes: [look.body],
    outline: (m) => { const [a, b] = byAt(m), l = a - kind.sideM, r = b + kind.sideM, low = -lowAt(m); return [[l, TOP_M, 0], [r, TOP_M, r - l], [r, low, 1], [l, low, r - l], [l, TOP_M, 1]] },
  })
  for (const side of [-1, 1] as const) for (const wall of wallsOf(side)) { const own = overlap(wall, part); if (own) drawEdge(pen, path, own, side, kind, byAt, near) }
  // 柱子和全市那一份立在同一处，粗一点盖住它；坐在车里看不见自己桥下的
  const { alongM, acrossM } = kind.legs, topM = -legTopOf(kind), half = acrossM / 2 + 0.03
  for (const { m, asideM, isBack, stand } of standsAlong(frame.at, part, kind)) {
    if (drawn?.has(stand)) continue
    drawn?.add(stand)
    if (view?.isCab && m < view.atM + 90) continue
    const { legs, beam, beamM } = stand, own = { fromM: m - alongM / 2 - 0.03, toM: m + alongM / 2 + 0.03 }, at = (off: number): number => asideM + (isBack ? -off : off)
    for (const x of legs.map(at)) {
      brick(pen, frame, own, [x - half, x + half], [footAt(m), topM - beamM], look.pier)
      if (!isVault && near) brick(pen, frame, { fromM: own.fromM - 0.2, toM: own.toM + 0.2 }, [x - half - 0.2, x + half + 0.2], [footAt(m), footAt(m) + 0.3], look.pier)
    }
    const [a, b] = beam.map(at)
    if (beamM > 0 && a !== undefined && b !== undefined) brick(pen, frame, own, [Math.min(a, b) - 0.03, Math.max(a, b) + 0.03], [topM - beamM, topM], look.pier, false)
  }
  if (!near || kind.deck !== 'ties') return
  // 钢板梁腹板上的加劲肋，和两根梁之间的横撑
  for (const m of ticks(near, kind.everyM / 8)) for (const x of [-STEEL_AT_M, STEEL_AT_M]) brick(pen, frame, { fromM: m, toM: m + 0.04 }, [x - 0.14, x + 0.14], [-kind.lowM[0] + 0.05, TOP_M], look.body)
  if (!view?.isCab) for (const m of ticks(near, kind.everyM / 3)) brick(pen, frame, { fromM: m, toM: m + 0.1 }, [-STEEL_AT_M, STEEL_AT_M], [-kind.lowM[0] + 0.1, -kind.lowM[0] + 0.3], look.body, false)
}

/** 桥边：混凝土栏板一格一格嵌着彩色面板；钢桥是一条木板走道，外侧两道横栏 */
function drawEdge(pen: Pen, { frame }: ExteriorPath, range: Range, side: -1 | 1, kind: BridgeKind, byAt: (m: number) => readonly [number, number], near: Range | null): void {
  const look = looksOf(kind), { topM, isOpen, panel } = kind.edge, atM = (m: number): number => byAt(m)[side < 0 ? 0 : 1] + side * kind.sideM
  const box = (inM: number, outM: number, low: number, high: number) => (m: number): Shape => { const a = atM(m) - side * inM, b = atM(m) + side * outM, l = Math.min(a, b), r = Math.max(a, b); return [[l, high], [r, high], [r, low], [l, low], [l, high]] }
  if (!isOpen) {
    lay(pen, frame, range, [], { stepM: 6, tileM: 1, outline: box(0.3, 0, TOP_M, topM), finishes: [look.edge] })
    lay(pen, frame, range, [], { stepM: 6, outline: box(0.36, 0.1, topM, topM + 0.14), finishes: [look.edge] })
    if (panel) for (const m of ticks(range, kind.everyM / 6)) if (m + 2.4 < range.toM) lay(pen, frame, { fromM: m + 0.5, toM: m + 2.4 }, [], { stepM: 6, outline: box(-0.01, 0.03, TOP_M + 0.3, topM - 0.2), finishes: [look.panel] })
    return
  }
  lay(pen, frame, range, [], { stepM: 6, outline: box(0.95, 0, -0.26, -0.2), finishes: [look.plank] })
  for (const h of [topM * 0.5, topM]) lay(pen, frame, range, [], { stepM: 6, outline: box(0.03, 0.02, h - 0.05, h), finishes: [look.edge] })
  const own = near && overlap(range, near)
  if (own) for (const m of ticks(own, 2.4)) if (m + 0.06 < own.toM) { const at = atM(m); brick(pen, frame, { fromM: m, toM: m + 0.06 }, [at - 0.03, at + 0.03], [-0.3, topM], look.edge) }
}
