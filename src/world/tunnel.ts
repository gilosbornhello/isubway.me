import { BufferGeometry, Color, Float32BufferAttribute, InstancedBufferAttribute, InstancedMesh, Matrix4, Vector3, type Material, type Object3D } from 'three'
import { contains, sweep, ticks, without, type Outline, type Quad, type Range, type Section, type TrackFrame } from './frame.ts'
import { LAMP_HALF_LENGTH_M, lampMs } from './lights.ts'
import { BLOCKS_PER_RING, CENTRE_HEIGHT_M, finish, INNER_RADIUS_M, LAMP, scatter, STAIN_EVERY_M, tubeRow, type Finish, type TunnelMaterials } from './materials.ts'
import { boundsOf, createSurfaceMesh, drawBar, drawBed, drawCap, drawFasteners, drawRails, loft, rectangle, type Pen, type Shape } from './track-mesh.ts'

// 隧道。前一半是灰盒：圆管加每 10 m 一圈浅色环；后一半是正式隧道：管片实例加沿线构件。

const SIDES = 16
const STEP_M = 2.5
const RING_EVERY_M = 10
const RING_WIDTH_M = 0.5
const RING_DEPTH_M = 0.08
/** 端墙外缘要盖住车站方厅最远的角 */
const PORTAL_RADIUS_M = 14

const RING = new Color(0xb4c3ce)
const RING_FACE = new Color(0xd3dee6)
const PORTAL = new Color(0x56636e)
/** 顶部亮、下部暗，左右略有差别，圆管才有体积感 */
const WALL = Array.from({ length: SIDES }, (_, i) => {
  const angle = (i + 0.5) / SIDES * 2 * Math.PI
  return new Color(0x4d5b67).multiplyScalar(0.72 + 0.3 * Math.cos(angle) + 0.1 * Math.sin(angle))
})

/** 从顶部起，按行车方向看顺时针一圈 */
const circle = (radiusM: number): Outline => Array.from({ length: SIDES + 1 }, (_, i) => {
  const angle = i / SIDES * 2 * Math.PI
  return [radiusM * Math.sin(angle), CENTRE_HEIGHT_M + radiusM * Math.cos(angle)] as const
})
const TUBE = circle(INNER_RADIUS_M)
const RING_INNER = circle(INNER_RADIUS_M - RING_DEPTH_M)
const PORTAL_OUTER = circle(PORTAL_RADIUS_M)

/** halls 是车站方厅占去的里程，那里不画圆管，两头各画一面端墙 */
export function drawTunnel(quad: Quad, frame: TrackFrame, range: Range, halls: readonly Range[]): void {
  for (const part of without(range, halls)) {
    sweep(quad, frame, part, { stepM: STEP_M, outline: TUBE, colors: WALL })
    for (const m of ticks(part, RING_EVERY_M)) {
      const ring = { fromM: m, toM: Math.min(m + RING_WIDTH_M, part.toM) }
      sweep(quad, frame, ring, { stepM: RING_WIDTH_M, outline: RING_INNER, colors: WALL.map(() => RING) })
      drawAnnulus(quad, frame, m, RING_INNER, TUBE, RING_FACE)
    }
  }
  for (const m of halls.flatMap(({ fromM, toM }) => [fromM, toM])) {
    if (contains(range, m)) drawAnnulus(quad, frame, m, TUBE, PORTAL_OUTER, PORTAL)
  }
}

function drawAnnulus(quad: Quad, frame: TrackFrame, m: number, inner: Outline, outer: Outline, color: Color): void {
  const { place } = frame.at(m)
  const a = inner.map(([lateral, height]) => place(lateral, height))
  const b = outer.map(([lateral, height]) => place(lateral, height))
  for (let i = 0; i < SIDES; i++) {
    const p = a[i], q = a[i + 1], r = b[i + 1], s = b[i]
    if (p && q && r && s) quad(p, q, r, s, color)
  }
}

// ---- 正式隧道 ----

/** 环宽 1 m 见 docs/02 第 11.2 节 */
const RING_LENGTH_M = 1
const RING_SIDES = 32
/** 每道接缝背后垫一圈，前后各盖这么宽。弯道外侧两环会张开约 8.5 mm，看进去是它而不是空的 */
export const SKIRT_M = 0.03
/** 要贴得很紧：贴着墙看过去视线几乎是平的，离得远了会从它前面溜过去，一动就闪黑点 */
const SKIRT_DEPTH_M = 0.0002
/** 相邻各环深浅略有不同，推定 */
const RING_TONES = [0.86, 1.06] as const
/** 60 m 一段最多 60 环，两头被站切断时各多一环 */
const RINGS_PER_SEGMENT = 62
const BED_QUADS_PER_SEGMENT = 400
/** 除管片和道床以外的全部构件 */
const PART_QUADS_PER_SEGMENT = 5200

const CONCRETE = finish(0x8b8f8d, 0.85)

export interface TunnelSegment {
  /** 顶点相对填充时给的 origin，由调用方摆到位 */
  readonly objects: readonly Object3D[]
  fill(range: Range, origin: Section): void
  dispose(): void
}
export interface SegmentOptions {
  readonly frame: TrackFrame
  /** 车站方厅占去的里程，那里没有管片，两头各有一面端墙 */
  readonly halls: readonly Range[]
  /** 右侧标牌的里程，要有支架 */
  readonly signMs: readonly number[]
  readonly materials: TunnelMaterials
}

/** 一段正式隧道。回收时换个里程再填，显存一直是同一块 */
export function createTunnelSegment({ frame, halls, signMs, materials }: SegmentOptions): TunnelSegment {
  const rings = createRings(materials.ring)
  const bed = createSurfaceMesh(BED_QUADS_PER_SEGMENT, materials.bed), parts = createSurfaceMesh(PART_QUADS_PER_SEGMENT, materials.parts)

  return {
    objects: [rings.mesh, bed.mesh, parts.mesh],
    fill(range, origin) {
      const near = remember(frame), bounds = boundsOf(frame, range, origin, PORTAL_RADIUS_M + 1)
      rings.fill(near, without(range, halls), origin)
      rings.mesh.boundingSphere = bounds
      bed.refill(origin, bounds, (pen) => drawBed(pen, near, range, halls))
      parts.refill(origin, bounds, (pen) => {
        drawRails(pen, near, range, halls)
        drawFasteners(pen, near, range, halls)
        for (const draw of [drawPortals, drawLamps, drawWalkway, drawCables, drawCatenary]) draw(pen, near, range, halls)
        drawSignMounts(pen, near, range, halls, signMs)
      })
    },
    dispose() {
      for (const item of [rings, bed, parts]) item.dispose()
    },
  }
}

/** 同一处横截面一段里要用很多次，算超高又慢，记下来 */
function remember(frame: TrackFrame): TrackFrame {
  const known = new Map<number, Section>()
  return {
    ...frame,
    at(m) {
      const section = known.get(m) ?? frame.at(m)
      known.set(m, section)
      return section
    },
  }
}

// ---- 沿线构件。位置和尺寸都为推定，只保证不侵入车体限界 ----

const GALVANISED = finish(0x8d9599, 0.42, 0.8)
const HOUSING = finish(0x4a5052, 0.5, 0.5)
const LIT = finish(0xf1fff3, 0.6, 0, 1.1)
const DECKS = [finish(0x6f7472, 0.7), finish(0x626765, 0.62), finish(0x787c78, 0.75)] as const
const DECK_SHADE = finish(0x1c1e1e, 0.9)
const DECK_SIDE = finish(0x5a5f5e, 0.85)
const YELLOW = finish(0xb98a1c, 0.6)
const CABLES = [finish(0x1b1d1e, 0.4), finish(0x2b2f31, 0.48), finish(0x33272a, 0.45)] as const
const COPPER = finish(0xb98563, 0.28, 1)
const INSULATOR = finish(0x5e2c1e, 0.25)

/** 管片内壁在这个高度离中线多远 */
const wallAt = (heightM: number) => Math.sqrt(INNER_RADIUS_M * INNER_RADIUS_M - (heightM - CENTRE_HEIGHT_M) * (heightM - CENTRE_HEIGHT_M))
/** 固定件埋进墙里这么多，不留缝 */
const EMBED_M = 0.03
const inTunnel = (range: Range, halls: readonly Range[], everyM: number, offsetM = 0): number[] => {
  const at = ticks({ fromM: range.fromM - offsetM, toM: range.toM - offsetM }, everyM).map((m) => m + offsetM)
  return at.filter((m) => !halls.some((hall) => contains(hall, m)))
}
const tube = (lateral: number, height: number, radiusM: number, sides: number): Shape => Array.from({ length: sides + 1 }, (_, i) => {
  const angle = i / sides * 2 * Math.PI
  return [lateral + radiusM * Math.sin(angle), height + radiusM * Math.cos(angle)] as const
})

/** 灯具断面：radial 离圆心多远，side 沿圆周偏多少 */
const lampPoint = (radialM: number, sideM: number) =>
  [radialM * Math.sin(LAMP.angle) + sideM * Math.cos(LAMP.angle), CENTRE_HEIGHT_M + radialM * Math.cos(LAMP.angle) - sideM * Math.sin(LAMP.angle)] as const
const LAMP_BACK = [lampPoint(INNER_RADIUS_M + EMBED_M, -0.13), lampPoint(INNER_RADIUS_M + EMBED_M, 0.13)]
const LAMP_BROW = [lampPoint(INNER_RADIUS_M - 0.09, -0.13), lampPoint(INNER_RADIUS_M - 0.09, 0.13)]
const LAMP_FACE = [lampPoint(INNER_RADIUS_M - 0.2, -0.09), lampPoint(INNER_RADIUS_M - 0.2, 0.09)]
const LAMP_OUTLINE: Shape = [LAMP_BACK, LAMP_BROW, LAMP_FACE].flatMap(([, right]) => (right ? [right] : []))
  .concat([LAMP_FACE, LAMP_BROW, LAMP_BACK].flatMap(([left]) => (left ? [left] : [])))
const CONDUIT = tube(...lampPoint(INNER_RADIUS_M - 0.03, -0.2), 0.02, 4)

/** 左上方一排灯，中间一根线管串起来。离车站太近放不下整盏的不装 */
export function drawLamps(pen: Pen, frame: TrackFrame, range: Range, halls: readonly Range[]): void {
  for (const part of without(range, halls)) loft(pen, frame, part, [], { outline: CONDUIT, finishes: [HOUSING], isRound: true })
  for (const m of lampMs(frame, halls).filter((at) => contains(range, at))) {
    const body = { fromM: m - LAMP_HALF_LENGTH_M, toM: m + LAMP_HALF_LENGTH_M }
    loft(pen, frame, body, [], { outline: LAMP_OUTLINE, finishes: [HOUSING, LIT, LIT, LIT, HOUSING] })
    drawCap(pen, frame, body.fromM, LAMP_FACE, LAMP_BROW, LIT)
    drawCap(pen, frame, body.fromM, LAMP_BROW, LAMP_BACK, HOUSING)
  }
}

/** 疏散平台：右侧，台面高度、边缘离中线、栏杆高度 */
const DECK_HEIGHT_M = 0.95
const DECK_EDGE_M = 1.8
const DECK_THICK_M = 0.12
const HANDRAIL_HEIGHT_M = 1.95
const WALKWAY_BEAM: Shape = [[DECK_EDGE_M, DECK_HEIGHT_M - DECK_THICK_M], [DECK_EDGE_M, DECK_HEIGHT_M], [DECK_EDGE_M + 0.08, DECK_HEIGHT_M]]
/** 台面一块块铺，深浅不一，缝里看得见下面的托梁 */
const DECK_PANEL: Shape = [[DECK_EDGE_M + 0.08, DECK_HEIGHT_M], [wallAt(DECK_HEIGHT_M) + EMBED_M, DECK_HEIGHT_M]]
const DECK_PANEL_M = 2
const DECK_GAP_M = 0.025
const DECK_UNDER: Shape = [[DECK_EDGE_M + 0.06, DECK_HEIGHT_M - 0.06], [wallAt(DECK_HEIGHT_M) + EMBED_M, DECK_HEIGHT_M - 0.06]]
const HANDRAIL = tube(wallAt(HANDRAIL_HEIGHT_M) - 0.09, HANDRAIL_HEIGHT_M, 0.022, 5)
const DECK_BRACKET = rectangle(DECK_EDGE_M + 0.1, wallAt(0.6) + EMBED_M, 0.6, DECK_HEIGHT_M - DECK_THICK_M)
const HANDRAIL_BRACKET = rectangle(wallAt(HANDRAIL_HEIGHT_M) - 0.09, wallAt(HANDRAIL_HEIGHT_M) + EMBED_M, HANDRAIL_HEIGHT_M - 0.045, HANDRAIL_HEIGHT_M - 0.02)

export function drawWalkway(pen: Pen, frame: TrackFrame, range: Range, halls: readonly Range[]): void {
  for (const part of without(range, halls)) {
    loft(pen, frame, part, [], { outline: WALKWAY_BEAM, finishes: [DECK_SIDE, YELLOW] })
    loft(pen, frame, part, [], { outline: DECK_UNDER, finishes: [DECK_SHADE] })
    for (const m of [part.fromM, ...ticks(part, DECK_PANEL_M).filter((tick) => tick > part.fromM)]) {
      const panel = { fromM: m, toM: Math.min(Math.floor(m / DECK_PANEL_M + 1) * DECK_PANEL_M - DECK_GAP_M, part.toM) }
      loft(pen, frame, panel, [], { outline: DECK_PANEL, finishes: [DECKS[Math.floor(scatter(Math.floor(m / DECK_PANEL_M), 1, 17) * DECKS.length)] ?? DECKS[0]] })
    }
    loft(pen, frame, part, [], { outline: HANDRAIL, finishes: [GALVANISED], isRound: true })
  }
  for (const m of inTunnel(range, halls, 2, 0.5)) {
    const foot = { fromM: m, toM: m + 0.06 }
    drawBar(pen, frame, foot, [], { outline: DECK_BRACKET, finishes: [DECK_SIDE] })
    drawBar(pen, frame, foot, [], { outline: HANDRAIL_BRACKET, finishes: [GALVANISED] })
  }
}

/** 电缆架：左侧，每环一副立柱，各层托臂的高度 */
const SHELF_HEIGHTS_M = [0.7, 1, 1.3, 1.6, 1.9]
const SHELF_REACH_M = 0.32
const POST_HEIGHTS_M = [2.05, 1.5, 0.95, 0.5]
/** 立柱贴着弧面，所以分几节折过去 */
const POST: Shape = POST_HEIGHTS_M.map((height) => [-wallAt(height) + 0.06, height])
const POST_WALL: Shape = POST_HEIGHTS_M.map((height) => [-wallAt(height) - EMBED_M, height])
const SHELVES = SHELF_HEIGHTS_M.map((height) => rectangle(-wallAt(height) - EMBED_M, -wallAt(height) + SHELF_REACH_M, height - 0.025, height).slice(0, 3))
const CABLE_RUNS = SHELF_HEIGHTS_M.flatMap((height, shelf) => [0.13, 0.24].map((offWallM, i) => {
  const radiusM = scatter(shelf, i, 13) > 0.5 ? 0.032 : 0.023
  return { outline: tube(-wallAt(height) + offWallM, height + radiusM, radiusM, 5), finishes: [CABLES[(shelf * 2 + i) % CABLES.length] ?? CABLES[0]], isRound: true }
}))

export function drawCables(pen: Pen, frame: TrackFrame, range: Range, halls: readonly Range[]): void {
  for (const part of without(range, halls)) for (const run of CABLE_RUNS) loft(pen, frame, part, [], run)
  // 立在环的正中，不压环缝
  for (const m of inTunnel(range, halls, RING_LENGTH_M, RING_LENGTH_M / 2)) {
    const width = { fromM: m, toM: m + 0.05 }
    loft(pen, frame, width, [], { outline: POST, finishes: [GALVANISED] })
    drawCap(pen, frame, m, flat(POST_WALL), flat(POST), GALVANISED)
    for (const outline of SHELVES) drawBar(pen, frame, width, [], { outline, finishes: [GALVANISED] })
  }
}
const flat = (shape: Shape): Outline => shape.map(([lateral, height]) => [lateral, height])

/** 接触线高度、左右拉出值、支座间距。支座在两灯正中 */
const CONTACT_HEIGHT_M = 4.05
const CARRIER_HEIGHT_M = 4.27
const STAGGER_M = 0.15
const SUPPORT_EVERY_M = 10
/** 站内顶比隧道高，吊杆要长一些 */
const HANGER_TOP_M = { tunnel: 4.6, hall: 4.85 } as const

/** 相邻两个支座一左一右，中间拉直，受电弓滑板才磨得匀 */
function staggerAt(m: number): number {
  const turn = (m / SUPPORT_EVERY_M - 0.5) / 2, half = Math.abs(turn - Math.floor(turn) - 0.5)
  return STAGGER_M * (4 * half - 1)
}

export function drawCatenary(pen: Pen, frame: TrackFrame, range: Range, halls: readonly Range[]): void {
  for (const height of [CONTACT_HEIGHT_M, CARRIER_HEIGHT_M]) {
    loft(pen, frame, range, halls, { outline: (m) => tube(staggerAt(m), height, 0.011, 4), finishes: [COPPER], onTrack: true, isRound: true })
  }
  for (const m of ticks({ fromM: range.fromM - SUPPORT_EVERY_M / 2, toM: range.toM - SUPPORT_EVERY_M / 2 }, SUPPORT_EVERY_M).map((at) => at + SUPPORT_EVERY_M / 2)) {
    const x = staggerAt(m), top = halls.some((hall) => contains(hall, m)) ? HANGER_TOP_M.hall : HANGER_TOP_M.tunnel
    const bar = (halfWidthM: number, bottom: number, upper: number, lengthM: number, face: Finish) => drawBar(
      pen, frame, { fromM: m - lengthM / 2, toM: m + lengthM / 2 }, halls, { outline: rectangle(x - halfWidthM, x + halfWidthM, bottom, upper), finishes: [face], onTrack: true })
    bar(0.018, CONTACT_HEIGHT_M, 4.34, 0.05, GALVANISED)
    bar(0.05, 4.34, 4.46, 0.1, INSULATOR)
    bar(0.03, 4.46, top, 0.06, GALVANISED)
  }
}

/** 车站的右侧标牌中心在这里，见 station.ts；右墙在 2.9 m */
const SIGN_LATERAL_M = 1.97
const SIGN_HEIGHT_M = 2.55
const HALL_WALL_M = 2.9

/** 标牌后面一根横撑，伸到墙里 */
export function drawSignMounts(pen: Pen, frame: TrackFrame, range: Range, halls: readonly Range[], signMs: readonly number[]): void {
  for (const m of signMs) {
    if (!contains(range, m)) continue
    const wall = halls.some((hall) => contains(hall, m)) ? HALL_WALL_M : wallAt(SIGN_HEIGHT_M)
    drawBar(pen, frame, { fromM: m + 0.02, toM: m + 0.06 }, halls, { outline: rectangle(SIGN_LATERAL_M, wall + EMBED_M, SIGN_HEIGHT_M - 0.03, SIGN_HEIGHT_M + 0.03), finishes: [GALVANISED] })
  }
}

// ---- 管片 ----

/** 与管片同样分面，端墙的洞口才正好贴住 */
const ringOutline = (radiusM: number): Outline => Array.from({ length: RING_SIDES + 1 }, (_, i) => {
  const angle = i / RING_SIDES * 2 * Math.PI
  return [radiusM * Math.sin(angle), CENTRE_HEIGHT_M + radiusM * Math.cos(angle)] as const
})

/** 端墙都朝站内 */
function drawPortals(pen: Pen, frame: TrackFrame, range: Range, halls: readonly Range[]): void {
  const inner = ringOutline(INNER_RADIUS_M), outer = ringOutline(PORTAL_RADIUS_M)
  for (const { fromM, toM } of halls) {
    if (contains(range, toM)) drawCap(pen, frame, toM, inner, outer, CONCRETE, { isHall: true })
    if (contains(range, fromM)) drawCap(pen, frame, fromM, inner, outer, CONCRETE, { isHall: true, isAway: true })
  }
}

/** 一环，线路方向为 −z。两条带子：管片本身，和垫在远端接缝背后的搭接边 */
function createRingGeometry(ringMs: InstancedBufferAttribute, chainMs: InstancedBufferAttribute): BufferGeometry {
  const rows = [
    { z: 0, radiusM: INNER_RADIUS_M }, { z: RING_LENGTH_M, radiusM: INNER_RADIUS_M },
    { z: RING_LENGTH_M - SKIRT_M, radiusM: INNER_RADIUS_M + SKIRT_DEPTH_M }, { z: RING_LENGTH_M + SKIRT_M, radiusM: INNER_RADIUS_M + SKIRT_DEPTH_M },
  ]
  const position: number[] = [], normal: number[] = [], uv: number[] = [], uv1: number[] = [], index: number[] = []
  for (const { z, radiusM } of rows) {
    ringOutline(radiusM).forEach(([x, y], i) => {
      const turn = i / RING_SIDES
      position.push(x, y, -z)
      normal.push(-Math.sin(turn * 2 * Math.PI), -Math.cos(turn * 2 * Math.PI), 0)
      // 错开半块，正上方是一块的中间而不是纵缝
      uv.push(turn * BLOCKS_PER_RING + 0.5, z / RING_LENGTH_M)
      uv1.push(z / LAMP.everyM, tubeRow(turn))
    })
  }
  for (const row of [0, 2]) {
    for (let i = 0; i < RING_SIDES; i++) {
      const a = row * (RING_SIDES + 1) + i, b = a + 1, d = a + RING_SIDES + 1, c = d + 1
      index.push(a, d, c, a, c, b)
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(position, 3))
  geometry.setAttribute('normal', new Float32BufferAttribute(normal, 3))
  geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2))
  geometry.setAttribute('uv1', new Float32BufferAttribute(uv1, 2))
  geometry.setAttribute('ringM', ringMs)
  geometry.setAttribute('chainM', chainMs)
  geometry.setIndex(index)
  return geometry
}

function createRings(material: Material) {
  /** ringM 只用来对水渍，数值小；chainM 是真里程，算灯光用 */
  const ringMs = new InstancedBufferAttribute(new Float32Array(RINGS_PER_SEGMENT), 1), chainMs = new InstancedBufferAttribute(new Float32Array(RINGS_PER_SEGMENT), 1)
  const geometry = createRingGeometry(ringMs, chainMs)
  const mesh = new InstancedMesh(geometry, material, RINGS_PER_SEGMENT)
  const matrix = new Matrix4(), right = new Vector3(), up = new Vector3(0, 1, 0), back = new Vector3(), tone = new Color()

  return {
    mesh,
    fill(frame: TrackFrame, parts: readonly Range[], origin: Section): void {
      let count = 0
      for (const part of parts) {
        const starts = [part.fromM, ...ticks(part, RING_LENGTH_M).filter((m) => m > part.fromM)]
        for (const [i, m] of starts.entries()) {
          if (count >= RINGS_PER_SEGMENT) throw new RangeError(`管片超过 ${RINGS_PER_SEGMENT} 环`)
          const here = frame.at(m), next = frame.at(starts[i + 1] ?? part.toM)
          right.set(Math.cos(here.heading), 0, Math.sin(here.heading))
          back.set(here.x - next.x, here.y - next.y, here.z - next.z)
          matrix.makeBasis(right, up, back).setPosition(here.x - origin.x, here.y - origin.y, here.z - origin.z)
          mesh.setMatrixAt(count, matrix)
          mesh.setColorAt(count, tone.setScalar(RING_TONES[0] + (RING_TONES[1] - RING_TONES[0]) * scatter(Math.floor(m), 0, 7)))
          ringMs.setX(count, m % STAIN_EVERY_M)
          chainMs.setX(count, m)
          count++
        }
      }
      mesh.count = count
      mesh.visible = count > 0
      mesh.instanceMatrix.needsUpdate = true
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
      ringMs.needsUpdate = chainMs.needsUpdate = true
    },
    dispose() {
      geometry.dispose()
      mesh.dispose()
    },
  }
}
