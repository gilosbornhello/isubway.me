import { DynamicDrawUsage, Group, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, Sphere, type BufferGeometry, type Material } from 'three'
import type { StreetKind } from '../line/street-scenes.ts'
import type { Block } from './city-blocks.ts'
import { ribbonGeometry, type Flat, type Rgb } from './city-geometry.ts'
import type { CityUniforms } from './city-material.ts'
import { frontsOf, type Fronts, type Prop } from './city-street-fronts.ts'
import { propMaterial, streetMaterial, yardMaterial } from './city-street-material.ts'
import { carsNear, closestOn, pointOn, ROW_M, rowsOf, WALK_M, type Car, type Street, type StreetPlan } from './city-street-plan.ts'
import { dyeOf, shapeGeometry, type ShapeKind } from './city-street-shapes.ts'
import { thinned } from './city-viaducts.ts'

// 沿途街景的画面：路面全网一张，楼、树、灯和车只摆镜头附近的，走远了换一批。同一种东西一次画完。

export interface StreetView { readonly focus: Flat; readonly distanceM: number; /** 游戏时间。车只跟着它走 */ readonly timeS: number }
export interface StreetLayer {
  readonly group: Group
  update(view: StreetView): void
  /** 现在摆着多少，给测试和核对用 */
  count(): { readonly cars: number; readonly props: number; readonly blocks: number; readonly trees: number }
  /** 镜头附近的都摆好了 */
  readonly isSettled: boolean
  dispose(): void
}
export interface StreetLayerOptions {
  readonly plan: StreetPlan
  /** 真实道路上的车流 */
  readonly roads: readonly Street[]
  readonly barges: readonly Block[]
  readonly uniforms: CityUniforms
  /** 楼和树用城市现成的材质和影子 */
  readonly addBlocks: (blocks: readonly Block[], role: 'near' | 'tree') => readonly Mesh[]
  readonly dropBlocks: (meshes: readonly Mesh[]) => void
}

/** 楼摆到这么远，要盖住 city.ts 里细楼的范围；小东西和车近得多 */
const BLOCKS_M = 2450, TREES_M = 1150, PROPS_M = 900, CARS_M = 760, PROP_SEEN_M = 760, BARGE_SEEN_M = 6000
/** 镜头挪这么远换一批。格点固定，同一处总是同一批 */
const MOVE_M = 200, JUMP_M = 900
/** 镜头比这远，小东西只有一两个像素 */
const FAR_M = 3800, STREET_SEEN_M = 14_000
/** 每帧最多花这么多毫秒摆楼，不让正在开的车顿住 */
const WORK_MS = 2.5
const MOST_CARS = 420, MOST_CELLS = 2600
/** 街和高架之间那条绿化的半宽。外缘 5 m 渐隐，要伸进街面底下 */
const VERGE_HALF_M = 8
const ORDER = { yard: -85, street: -77.5 } as const
const CARS: readonly Car['kind'][] = ['car', 'van', 'bus', 'truck'], PROPS: readonly Prop['kind'][] = ['container', 'crane', 'greenhouse', 'crop', 'busStop', 'lamp']

/** 街边的地是草、是硬地还是田：按这一种街景里绿地占几成 */
function groundOf({ id, front }: StreetKind): Rgb {
  const green = (front.grove ?? 0) + (id === 'estate' || id === 'town' ? 0.42 : id === 'tech' || id === 'campus' ? 0.4 : id === 'avenue' ? 0.26 : 0.08)
  return [Math.min(1, green), id === 'works' || id === 'port' ? 0 : id === 'lane' ? 1 : 0.6, id === 'field' ? 1 : id === 'village' ? 0.72 : 0]
}

interface Placed { readonly x: number; readonly z: number; readonly baseM: number; readonly turnRad: number; readonly size: readonly [number, number, number]; readonly tone: number }
/** 一种东西一个批次，位置每次重填 */
function createSwarm(base: BufferGeometry, material: Material, most: number, kind: ShapeKind) {
  const at = new InstancedBufferAttribute(new Float32Array(most * 4), 4), size = new InstancedBufferAttribute(new Float32Array(most * 4), 4), dye = new InstancedBufferAttribute(new Float32Array(most * 3), 3), geometry = new InstancedBufferGeometry()
  geometry.setIndex(base.index)
  for (const name of ['position', 'normal', 'color', 'face']) geometry.setAttribute(name, base.getAttribute(name))
  for (const [name, attribute] of [['at', at], ['size', size], ['dye', dye]] as const) geometry.setAttribute(name, attribute.setUsage(DynamicDrawUsage))
  geometry.instanceCount = 0
  geometry.boundingSphere = new Sphere()
  const mesh = new Mesh(geometry, material)
  mesh.frustumCulled = mesh.matrixAutoUpdate = false
  return {
    mesh,
    fill(list: readonly Placed[]): void {
      const count = Math.min(most, list.length)
      for (let i = 0; i < count; i++) {
        const own = list[i]
        if (!own) continue
        at.setXYZW(i, own.x, own.z, own.baseM, own.turnRad)
        size.setXYZW(i, ...own.size, own.tone)
        dye.setXYZ(i, ...dyeOf(kind, own.tone))
      }
      geometry.instanceCount = count
      for (const attribute of [at, size, dye]) attribute.needsUpdate = true
      mesh.visible = count > 0
    },
    dispose(): void { base.dispose(); geometry.dispose() },
  }
}

export function createStreets({ plan, roads, barges, uniforms, addBlocks, dropBlocks }: StreetLayerOptions): StreetLayer {
  const group = new Group(), near = propMaterial(uniforms, PROP_SEEN_M), wide = propMaterial(uniforms, BARGE_SEEN_M), paving = streetMaterial(uniforms), yard = yardMaterial(uniforms)
  const swarm = (kind: ShapeKind, most: number, material: Material = near) => { const own = createSwarm(shapeGeometry(kind), material, most, kind); group.add(own.mesh); return own }
  const cars = CARS.map((kind) => ({ kind, swarm: swarm(kind, MOST_CARS) })), props = PROPS.map((kind) => ({ kind, swarm: swarm(kind, kind === 'container' ? 3000 : 900) })), ships = swarm('barge', Math.max(1, barges.length), wide)
  ships.fill(barges.map((b) => ({ x: b.x, z: b.z, baseM: 0, turnRad: b.turnRad, size: [1, 1, 1], tone: b.tone })))

  const flat = (geometry: BufferGeometry, material: Material, order: number): Mesh => {
    const mesh = new Mesh(geometry, material)
    mesh.renderOrder = order
    mesh.matrixAutoUpdate = mesh.frustumCulled = false
    group.add(mesh)
    return mesh
  }
  const reachOf = (kind: StreetKind) => (rowsOf(kind) * ROW_M + 6) / 2
  /** 沿街往右偏 offM 的一条线，负的是靠轨道一侧 */
  const beside = (street: Street, offM: number) => thinned(street.at.map((m) => { const p = pointOn(street, m); return { x: p.x - Math.sin(p.turnRad) * offM, y: 0, z: p.z + Math.cos(p.turnRad) * offM } }), 0.4)
  const surfaces = [
    // 两种地合成一次画，先画的在下面。街和高架之间是绿化，不露出底下的田垄。郊外的田本来就种到桥边
    flat(ribbonGeometry([...plan.streets.filter(({ kind }) => kind.id !== 'field').map((street) => ({ points: beside(street, -WALK_M - VERGE_HALF_M + 5.5), halfM: VERGE_HALF_M, color: [0.9, 0.6, 0] as const })),
    // 直的一长段只留两头，全网几百公里也只有几万个面
    ...plan.streets.map((street) => { const reachM = reachOf(street.kind); return { halfM: reachM, color: groundOf(street.kind), points: beside(street, WALK_M + reachM - 0.5) } })]), yard, ORDER.yard),
    flat(ribbonGeometry(plan.streets.map(({ points }) => ({ points: thinned(points, 0.12), halfM: WALK_M, color: [1, 1, 1] }))), paving, ORDER.street),
  ]

  // ---- 镜头附近的楼、树和小东西 ----

  const cells = new Map<string, Fronts>()
  let anchor: Flat | null = null, work: Generator<void, () => void> | null = null, shown: { readonly blocks: readonly Mesh[]; readonly trees: readonly Mesh[] } = { blocks: [], trees: [] }
  let streetsHere: readonly Street[] = [], counted = { props: 0, blocks: 0, trees: 0 }, carCount = 0, isDisposed = false

  function* gather(at: Flat, blocksM: number): Generator<void, () => void> {
    const blocks: Block[] = [], trees: Block[] = [], own: Prop[] = [], isIn = (p: Flat, reachM: number) => Math.hypot(p.x - at.x, p.z - at.z) < reachM
    if (cells.size > MOST_CELLS) cells.clear()
    for (const street of plan.near(at.x, at.z, blocksM)) for (let m = 50; m < street.lengthM + 50; m += 100) {
      if (!isIn(pointOn(street, Math.min(m, street.lengthM)), blocksM)) continue
      const cell = frontsOf(street, m - 50, Math.min(street.lengthM, m + 49), plan, cells)
      for (const block of cell.blocks) blocks.push(block)
      for (const tree of cell.trees) if (isIn(tree, TREES_M)) trees.push(tree)
      for (const prop of cell.props) if (isIn(prop, PROPS_M)) own.push(prop)
      yield
    }
    // 相邻两次取格子会重复一格，同一份只摆一次
    const once = <T>(list: readonly T[]) => [...new Set(list)], [kept, wood, things] = [once(blocks), once(trees), once(own)]
    return () => {
      dropBlocks([...shown.blocks, ...shown.trees])
      shown = { blocks: kept.length > 0 ? addBlocks(kept, 'near') : [], trees: wood.length > 0 ? addBlocks(wood, 'tree') : [] }
      for (const { kind, swarm: batch } of props) batch.fill(things.filter((p) => p.kind === kind).map((p) => ({ x: p.x, z: p.z, baseM: p.baseM, turnRad: p.turnRad, size: ['busStop', 'lamp'].includes(kind) ? [1, 1, 1] : [p.alongM, p.heightM, p.acrossM], tone: p.tone })))
      counted = { props: things.length, blocks: kept.length, trees: wood.length }
    }
  }
  function arrange(focus: Flat): void {
    const movedM = anchor ? Math.max(Math.abs(focus.x - anchor.x), Math.abs(focus.z - anchor.z)) : Infinity
    if (movedM > MOVE_M * 0.75) {
      anchor = { x: Math.round(focus.x / MOVE_M) * MOVE_M, z: Math.round(focus.z / MOVE_M) * MOVE_M }
      // 换线、跳站一下子到了别处：先把跟前的摆好，不留着上一处的，远的再慢慢补
      if (movedM > JUMP_M) for (const first = gather(anchor, JUMP_M); ;) { const step = first.next(); if (step.done) { step.value(); break } }
      work = gather(anchor, BLOCKS_M)
      streetsHere = [...plan.near(anchor.x, anchor.z, CARS_M + MOVE_M), ...roads.filter((road) => { const at = anchor ?? focus, p = pointOn(road, closestOn(road, at.x, at.z)); return Math.hypot(p.x - at.x, p.z - at.z) < CARS_M + MOVE_M })]
    }
    if (!work) return
    const startMs = performance.now()
    // 一点点摆，摆好之前旧的先留着
    do {
      const step = work.next()
      if (!step.done) continue
      step.value()
      work = null
      return
    } while (performance.now() - startMs < WORK_MS)
  }

  return {
    group,
    update({ focus, distanceM, timeS }) {
      if (isDisposed) return
      const isNear = distanceM < FAR_M, isWorn = distanceM < STREET_SEEN_M
      for (const mesh of surfaces) mesh.visible = isWorn
      ships.mesh.visible = isWorn && barges.length > 0
      if (isWorn) arrange(focus)
      for (const mesh of [...shown.blocks, ...shown.trees]) mesh.visible = isWorn
      for (const { swarm: batch } of [...props, ...cars]) batch.mesh.visible = isNear
      if (!isNear) return
      const here = carsNear(streetsHere, focus, CARS_M, timeS)
      carCount = here.length
      for (const { kind, swarm: batch } of cars) batch.fill(here.filter((car) => car.kind === kind).map(({ x, y, z, turnRad, shown: s, tone }) => ({ x, z, baseM: y, turnRad, size: [s, s, s], tone })))
    },
    count: () => ({ ...counted, cars: carCount }),
    get isSettled() { return anchor !== null && work === null },
    dispose() {
      if (isDisposed) return
      isDisposed = true
      dropBlocks([...shown.blocks, ...shown.trees])
      for (const mesh of surfaces) mesh.geometry.dispose()
      for (const { swarm: batch } of [...props, ...cars, { swarm: ships }]) batch.dispose()
      for (const material of [near, wide, paving, yard]) material.dispose()
      cells.clear()
      group.removeFromParent()
      group.clear()
    },
  }
}
