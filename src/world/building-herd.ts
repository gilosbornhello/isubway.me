import { BufferAttribute, BufferGeometry, DataTexture, DynamicDrawUsage, FloatType, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, NearestFilter, RGBAFormat, type Material } from 'three'
import type { Block } from './city-blocks.ts'
import type { Flat, Point } from './city-geometry.ts'
import type { CityUniforms } from './city-material.ts'
import type { Lot, Sight } from './city-sight.ts'
import { realBody, schematicBody, type Body, type FrontWall, type RealShape } from './building-body.ts'
import { BACK, CONTACT, footMaterial, FORM, GONE, partMaterial, roofMaterial, shadeMaterial, wallMaterial, type BuildingUniforms } from './building-material.ts'
import { PART_FLOATS, roofGroups, SHAPES, TRIANGLES, wallGroups, type Group, type Shape } from './building-parts.ts'
import { insetRing, type Patch, type PatchKind } from './building-shape.ts'
import { signTexture } from './building-signs.ts'
import { STYLES } from './building-styles.ts'

// 所有的细楼：一批批加进来，每帧只把看得见的墙、屋面、影子和近处部件抄进缓冲，十来次画完。
// 抄进去的比正好看得见的多一圈，镜头小动时不必重抄；多抄的都在画面外、背着镜头，或已经收成零，所以抄多抄少画面都一样。

export interface BuildingView { readonly focus: Flat; readonly eye: Point; /** 细楼画到多远。0 只画一直在的 */ readonly reachM: number; /** 真楼画到多远 */ readonly realM: number; readonly sight: Sight | null }
export interface BuildingCount { readonly bodies: number; readonly parts: number; readonly triangles: number }
export interface BuildingHerd {
  readonly meshes: readonly Mesh[]
  /** isAlways 是有资料的那几片，多远都不收起来 */
  add(blocks: readonly Block[], isAlways?: boolean): Lot
  /** 先不画，用 warm 备好料、把 isShown 打开才画 */
  addReal(shapes: readonly RealShape[], rules?: RealRules): Lot
  /** 示意的楼哪些该给真楼让开。换了一格真数据就再说一遍，只重看这个框里的 */
  yieldTo(isTaken: (body: Body) => boolean, box: readonly [west: number, north: number, east: number, south: number]): void
  /** 先判好 yieldTo 要问的，分几步，画面不动。随后拿同一个 isTaken 去 yieldTo 就不用再问 */
  weigh(isTaken: (body: Body) => boolean, box: Parameters<BuildingHerd['yieldTo']>[1]): Generator<void>
  /** 提前备料，做完返回 true。不给 lot 就是全部 */
  /** eye 是到时候从哪里看，不给就是现在的镜头：在跟前的连屋顶、墙面的小件一起备 */
  warm(budgetMs: number, lot?: Lot, eye?: Point): boolean
  drop(lot: Lot): void
  crop(view: BuildingView): void
  /** 把店招的字写好。搭城时单占一步，没叫过的头一次画以前自己补上 */
  paintSigns(): void
  /** 这一帧一栋也不画，也不花工夫去挑 */
  hide(): void
  /** 离这里 reachM 以内各有多少，给测试和核对用 */
  count(at: Flat, reachM: number): BuildingCount
  /** 部件看得见的距离打了几折 */
  readonly partScale: number
  dispose(): void
}

/** 镜头挪这么远就重抄一遍；背着镜头的墙、收起来的部件都按这个留余量，要大于它 */
const MOVE_M = 9, SPARE_M = 12
/** 女儿墙在着色器里收平的距离以外，换成少两片的墙 */
const RAIL_M = 380
/** 立面上的部件最远看多远、屋顶上的最远看多远 */
const WALL_PARTS_M = 440, ROOF_PARTS_M = 1200
/** 部件提前这么远开始备 */
const AHEAD_M = 120
/** 镜头四周朝着镜头的部件合计最多这么多个三角形，超了，看得见的距离一起缩短。画面里大约占三四成 */
const MOST_PART_TRIANGLES = 130_000
/** 镜头低于这么高算在地上或高架上；离视线这么远以内的楼会压低 */
const LOW_EYE_M = 20, GIVE_WAY_M = 60
/** 影子和墙脚：小到看不出时不画 */
const SHADOW_M = 1500
/** 还没到跟前的楼，每帧最多花这么多毫秒备料 */
const WORK_MS = 1.2
/** 一片楼的外框按各栋的一个点算，楼本身最多再伸出去这么远 */
const LOT_SPARE_M = 300
/** 垫在下面的裙房最多比上面的塔楼多伸出这么远 */
const HOST_M = 90
const FACES: Readonly<Record<PatchKind, number>> = { deck: 0, tile: 1, gable: 2, metal: 3, glass: 4 }
const BINS = 48

/** 画的时候一次抄一整份：几个数一份，在哪几个属性里 */
const WALL_FLOATS = 8, PATCH_FLOATS = 16
interface Kept {
  readonly body: Body; readonly block: Block | null; readonly id: number; readonly walls: Float32Array; readonly roofs: Float32Array; readonly shades: Float32Array; readonly feet: Float32Array
  /** 连影子在内的外框：西、东、低、高、北、南 */ readonly box: readonly [number, number, number, number, number, number]
  onWalls: readonly Group[] | null; onRoof: readonly Group[] | null
  refs: number; isHeld: boolean; readonly isAlways: boolean; readonly isReal: boolean; /** 这里有真楼 */ isTaken: boolean
}
export interface RealRules { /** 答否的不画 */ readonly isClear?: ((body: Body) => boolean) | undefined; /** 这面墙底下开不开店 */ readonly facesStreet?: (wall: FrontWall) => boolean }
type Source = { readonly block: Block } | { readonly real: RealShape; readonly rules: RealRules }
interface OwnLot extends Lot { readonly pending: Source[]; readonly kept: Kept[]; readonly isAlways: boolean; wasShown: boolean }

// ---- 单位形 ----

function geometryOf(list: readonly { readonly corners: readonly (readonly [number, number, number])[]; readonly normal: readonly [number, number, number]; readonly face: number }[]): BufferGeometry {
  const position: number[] = [], normal: number[] = [], face: number[] = [], index: number[] = []
  for (const { corners, normal: n, face: f } of list) {
    const first = position.length / 3
    for (const corner of corners) { position.push(...corner); normal.push(...n); face.push(f) }
    for (let i = 2; i < corners.length; i++) index.push(first, first + i - 1, first + i)
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(position), 3)).setAttribute('normal', new BufferAttribute(new Float32Array(normal), 3)).setAttribute('face', new BufferAttribute(new Float32Array(face), 1))
  return geometry.setIndex(new BufferAttribute(new Uint16Array(index), 1))
}
const wallGeometry = (hasRail: boolean): BufferGeometry => geometryOf([
  { corners: [[0, 0, 0], [1, 0, 0], [1, 2, 0], [0, 2, 0]], normal: [0, 0, 1], face: 0 },
  ...(hasRail ? [{ corners: [[0, 2, 0], [1, 2, 0], [1, 2, 1], [0, 2, 1]], normal: [0, 1, 0], face: 2 }, { corners: [[1, 1, 1], [0, 1, 1], [0, 2, 1], [1, 2, 1]], normal: [0, 0, -1], face: 3 }] as const : []),
])
const patchGeometry = (): BufferGeometry => geometryOf([{ corners: [[0, 0, 0], [1, 0, 0], [2, 0, 0], [3, 0, 0]], normal: [0, 1, 0], face: 0 }])
function shapeGeometry(shape: Shape): BufferGeometry {
  const h = 0.5
  if (shape === 'box') return geometryOf([
    { corners: [[-h, 0, 1], [h, 0, 1], [h, 1, 1], [-h, 1, 1]], normal: [0, 0, 1], face: 0 }, { corners: [[h, 0, 1], [h, 0, 0], [h, 1, 0], [h, 1, 1]], normal: [1, 0, 0], face: 1 }, { corners: [[-h, 0, 0], [-h, 0, 1], [-h, 1, 1], [-h, 1, 0]], normal: [-1, 0, 0], face: 1 },
    { corners: [[-h, 1, 1], [h, 1, 1], [h, 1, 0], [-h, 1, 0]], normal: [0, 1, 0], face: 2 }, { corners: [[-h, 0, 0], [h, 0, 0], [h, 0, 1], [-h, 0, 1]], normal: [0, -1, 0], face: 3 },
  ])
  if (shape === 'tray') {
    const k = h - 0.03, z = 0.93, y = 0.12
    return geometryOf([
      { corners: [[-h, 0, 1], [h, 0, 1], [h, 1, 1], [-h, 1, 1]], normal: [0, 0, 1], face: 0 }, { corners: [[h, 0, 1], [h, 0, 0], [h, 1, 0], [h, 1, 1]], normal: [1, 0, 0], face: 1 }, { corners: [[-h, 0, 0], [-h, 0, 1], [-h, 1, 1], [-h, 1, 0]], normal: [-1, 0, 0], face: 1 },
      { corners: [[k, y, z], [-k, y, z], [-k, 1, z], [k, 1, z]], normal: [0, 0, -1], face: 4 }, { corners: [[k, y, 0], [k, y, z], [k, 1, z], [k, 1, 0]], normal: [-1, 0, 0], face: 4 }, { corners: [[-k, y, z], [-k, y, 0], [-k, 1, 0], [-k, 1, z]], normal: [1, 0, 0], face: 4 },
      { corners: [[-k, y, z], [k, y, z], [k, y, 0], [-k, y, 0]], normal: [0, 1, 0], face: 2 }, { corners: [[-h, 0, 0], [h, 0, 0], [h, 0, 1], [-h, 0, 1]], normal: [0, -1, 0], face: 3 },
    ])
  }
  const rim = Array.from({ length: 8 }, (_, i) => { const a = i / 8 * 2 * Math.PI; return [Math.sin(a) * h, Math.cos(a) * h] as const })
  return geometryOf([
    ...rim.map(([x, z], i) => { const [p, q] = rim[(i + 1) % 8] ?? [0, 0], long = Math.hypot(x + p, z + q); return { corners: [[x, 0, z], [p, 0, q], [p, 1, q], [x, 1, z]], normal: [(x + p) / long, 0, (z + q) / long], face: 1 } as const }),
    { corners: rim.map(([x, z]) => [x, 1, z] as const), normal: [0, 1, 0], face: 2 },
  ])
}

/** 一种形的缓冲：不够时换一份大的，每次从头填 */
function createBatch(base: BufferGeometry, looks: readonly { readonly material: Material; readonly order: number }[], names: readonly string[], name: string) {
  const geometry = new InstancedBufferGeometry(), each = names.length * 4
  geometry.setIndex(base.index)
  for (const key of ['position', 'normal', 'face']) geometry.setAttribute(key, base.getAttribute(key))
  geometry.instanceCount = 0
  let room = 0, lists: InstancedBufferAttribute[] = [], count = 0
  const meshes = looks.map(({ material, order }) => {
    const mesh = new Mesh(geometry, material)
    mesh.renderOrder = order
    mesh.name = name
    mesh.matrixAutoUpdate = mesh.frustumCulled = mesh.visible = false
    return mesh
  })
  const grow = (most: number): void => {
    room = Math.ceil(most * 1.5) + 64
    const old = lists
    geometry.dispose()
    lists = names.map((key, k) => {
      const next = new InstancedBufferAttribute(new Float32Array(room * 4), 4).setUsage(DynamicDrawUsage)
      next.array.set((old[k]?.array as Float32Array | undefined)?.subarray(0, count * 4) ?? [])
      geometry.setAttribute(key, next)
      return next
    })
  }
  return {
    meshes,
    begin(): void { count = 0 },
    /** data 里从第 from 份起抄一份 */
    push(data: Float32Array, from: number): void {
      if (count >= room) grow(count + 1)
      const at = from * each
      for (let k = 0; k < lists.length; k++) { const out = (lists[k] as InstancedBufferAttribute).array, i = count * 4, j = at + k * 4; out[i] = data[j] ?? 0; out[i + 1] = data[j + 1] ?? 0; out[i + 2] = data[j + 2] ?? 0; out[i + 3] = data[j + 3] ?? 0 } // k 不出界
      count++
    },
    end(): void {
      geometry.instanceCount = count
      for (const mesh of meshes) mesh.visible = count > 0
      if (count > 0) for (const list of lists) { list.clearUpdateRanges(); list.addUpdateRange(0, count * 4); list.needsUpdate = true }
    },
    dispose(): void { base.dispose(); geometry.dispose(); for (const { material } of looks) material.dispose() },
  }
}

/** 平铺的外框，从 list 的第 at 个数起 */
function isBoxInside(list: Float32Array, at: number, planes: Sight['exact']): boolean {
  for (const p of planes) if (p[0] * (list[p[0] > 0 ? at + 1 : at] ?? 0) + p[1] * (list[p[1] > 0 ? at + 3 : at + 2] ?? 0) + p[2] * (list[p[2] > 0 ? at + 5 : at + 4] ?? 0) + p[3] < 0) return false
  return true
}
const isInside = ([west, east, low, high, north, south]: Kept['box'], planes: Sight['exact']): boolean => {
  for (const [a, b, c, d] of planes) if (a * (a > 0 ? east : west) + b * (b > 0 ? high : low) + c * (c > 0 ? south : north) + d < 0) return false
  return true
}

/** 一组部件在不在画面里，按外接球 */
const isInView = ({ x, y, z, radiusM }: Group, planes: Sight['exact']): boolean => { for (const [a, b, c, d] of planes) if (a * x + b * y + c * z + d < -radiusM) return false; return true }

/** 以 eye 为圆心 aroundM 以内，now 看得见的是不是都在 then 里。镜头只挪了一点时，用它省掉逐栋再看 */
function isCovered(now: Sight['exact'], then: Sight['ample'], eye: Point, aroundM: number): boolean {
  return now.length === then.length && now.every(([a, b, c, d], i) => {
    const [e, f, g, h] = then[i] ?? [0, 0, 0, -Infinity]
    return Math.hypot(a - e, b - f, c - g) * aroundM + (a - e) * eye.x + (b - f) * eye.y + (c - g) * eye.z + d - h <= 0
  })
}

export function createBuildings(uniforms: CityUniforms, sun: Point, order: { readonly shadow: number; readonly contact: number }): BuildingHerd {
  const { texels, perRow, rows } = FORM, capacity = perRow * rows, table = new Float32Array(capacity * texels * 4), forms = new DataTexture(table, perRow * texels, rows, RGBAFormat, FloatType)
  forms.minFilter = forms.magFilter = NearestFilter
  forms.needsUpdate = true
  const signs = signTexture(), own: BuildingUniforms = { forms: { value: forms }, signs: { value: signs.texture }, partScale: { value: 1 }, realM: { value: 0 } }
  const batches = {
    near: createBatch(wallGeometry(true), [{ material: wallMaterial(uniforms, own), order: 0 }], ['at', 'size'], '楼：近处的墙'),
    far: createBatch(wallGeometry(false), [{ material: wallMaterial(uniforms, own), order: 0 }], ['at', 'size'], '楼：远处的墙'),
    roof: createBatch(patchGeometry(), [{ material: roofMaterial(uniforms, own), order: 0 }], ['at', 'to', 'high', 'size'], '楼：屋面'),
    shade: createBatch(patchGeometry(), [{ material: shadeMaterial(uniforms, own), order: order.shadow }], ['at', 'to', 'high', 'size'], '楼：影子'),
    foot: createBatch(patchGeometry(), [{ material: footMaterial(uniforms, own), order: order.contact }], ['at', 'to', 'high', 'size'], '楼：墙脚'),
  }
  const partSkin = partMaterial(uniforms, own), parts = SHAPES.map((shape) => createBatch(shapeGeometry(shape), [{ material: partSkin, order: 0 }], ['at', 'size', 'code', 'dye'], `楼：部件 ${shape}`))
  const all = [...Object.values(batches), ...parts], lots: OwnLot[] = [], known = new Map<Block | number, Kept>(), free = Array.from({ length: capacity }, (_, i) => capacity - 1 - i), dirtyRows = new Set<number>()
  let isStale = true, at: Point = { x: Infinity, y: 0, z: 0 }, focusThen: Flat = at, ampleThen: Sight['ample'] | null = null, reachThen = -1, realThen = -1, scaleThen = 1, scaleAt = '', taken: ((body: Body) => boolean) | null = null, isDisposed = false
  /** 够得着、却在画面外的外框，平铺着，每帧过一遍很快 */
  let outside = new Float32Array(6 * 4096), outsideCount = 0
  const leanX = -sun.x / sun.y, leanZ = -sun.z / sun.y

  // ---- 备料：一栋楼变成几份缓冲 ----

  function patchFloats(patches: readonly Patch[], id: number, turnRad: number, radiusM: number): Float32Array {
    return Float32Array.from(patches.flatMap(({ at: [a, b, c, d], y, kind }) => [a.x, a.z, b.x, b.z, c.x, c.z, d.x, d.z, ...y, id, FACES[kind], turnRad, radiusM]))
  }
  /** 裙房上的塔楼、塔楼上的小间，各垫着哪一栋。下面的让开或压低时，上面的跟着，不会悬在半空 */
  const under = new WeakMap<Block, Block>(), underOf = (block: Block | null): Block | null => (block && under.get(block)) ?? null
  /** 排布时先下后上，所以往前找最近的、顶面正好接得上的一栋 */
  function stack(blocks: readonly Block[]): void {
    blocks.forEach((block, i) => {
      if (block.baseM <= 0 || under.has(block)) return
      for (let j = i - 1; j >= Math.max(0, i - 12); j--) {
        const low = blocks[j]
        if (low && Math.abs(low.baseM + low.heightM - block.baseM) < 0.1 && Math.hypot(low.x - block.x, low.z - block.z) < HOST_M) { under.set(block, low); return }
      }
    })
  }
  /** 叠在别人上面的，长起来、压下去都照最底下那一栋的位置算，整摞一起动 */
  function footOf(body: Body, block: Block | null): Body {
    const host = hostOf(block)
    return host ? footOf(host, underOf(block)) : body
  }
  const hostOf = (block: Block | null): Body | null => { const under = underOf(block); return under && (known.get(under)?.body ?? schematicBody(under)) }
  function write(id: number, body: Body, block: Block | null, mode: number): void {
    const { topM, baseM, seed, look } = body, { x, z, radiusM } = footOf(body, block), { wall, trim, roof } = look
    table.set([
      x, z, radiusM, topM, seed, look.bayM, look.storeyM, STYLES.indexOf(look.style), ...wall, look.groundM, ...trim, look.parapetM, ...roof, mode, look.wide, look.sill, look.tall, look.recessM,
      look.period, look.span, look.phase, look.closed, look.cooled, look.lit, look.wear, baseM,
    ], id * texels * 4)
    dirtyRows.add(Math.floor(id / perRow))
  }
  const modeOf = ({ isAlways, isTaken, isReal }: Pick<Kept, 'isAlways' | 'isTaken' | 'isReal'>): number => (isAlways ? 1 : 0) + (isTaken ? 2 : 0) + (isReal ? 4 : 0)
  /** 自己压着真的，或者下面垫着的那一栋让开了 */
  function isGivingWay(body: Body, block: Block | null, by = taken): boolean {
    if (!by) return false
    if (by(body)) return true
    const host = hostOf(block)
    return host ? isGivingWay(host, underOf(block), by) : false
  }
  let weighed: { readonly by: (body: Body) => boolean; readonly found: Map<Kept, boolean> } | null = null
  /** 框里的示意楼 */
  function* sketchesIn([west, north, east, south]: Parameters<BuildingHerd['yieldTo']>[1]): Generator<Kept> {
    for (const kept of known.values()) {
      const { x, z, radiusM } = kept.body, reachM = radiusM + (underOf(kept.block) ? HOST_M : 0)
      if (!kept.isReal && x + reachM >= west && x - reachM <= east && z + reachM >= north && z - reachM <= south) yield kept
    }
  }
  function keep(source: Source, isAlways: boolean): Kept | null {
    const key = 'block' in source ? source.block : source.real.id, old = known.get(key)
    if (old) return old
    if (free.length === 0) for (const [name, { refs, id }] of known) if (refs === 0) { known.delete(name); free.push(id); if (free.length > 200) break }
    const body = 'block' in source ? schematicBody(source.block) : realBody(source.real, source.rules.facesStreet), isDrawn = body && (!('real' in source) || (source.rules.isClear?.(body) ?? true)), id = isDrawn ? free.pop() : undefined
    if (!body || id === undefined) return null
    const isReal = 'real' in source, block = 'block' in source ? source.block : null, isTaken = !isReal && isGivingWay(body, block)
    write(id, body, block, modeOf({ isAlways, isTaken, isReal }))
    const { walls, roof, outer, topM, peakM, baseM, radiusM, frame, look: { parapetM } } = body, m = radiusM + 4, highM = peakM + 6, ground = (p: Flat, q: Flat, r: Flat, s: Flat, top: number): Patch => ({ at: [p, q, r, s], y: [baseM, baseM, top, top], kind: 'deck' })
    const outside = baseM > 0 ? null : insetRing(outer, -CONTACT.outM)
    // 只有背着太阳的墙才投出新的影子，屋面压下来补上中间
    const shades = [...walls.filter(({ outX, outZ }) => outX * leanX + outZ * leanZ > 0).map(({ a, b }) => ground(a, b, b, a, topM + parapetM)), ...roof.filter(({ kind }) => kind !== 'glass').map((patch): Patch => (parapetM > 0 ? { ...patch, y: patch.y.map((y) => y + parapetM) as [number, number, number, number] } : patch))] // 四个数还是四个
    const feet = outside ? outer.map((a, i): Patch => { const j = (i + 1) % outer.length, [b, c, d] = [outer[j], outside[j], outside[i]] as [Flat, Flat, Flat]; return ground(a, b, c, d, 0) }) : [] // 两圈点数相同
    const kept: Kept = {
      body, block, id, isAlways, isReal, isTaken, refs: 0, isHeld: false, onWalls: null, onRoof: null, walls: Float32Array.from(walls.flatMap(({ a, b, role, index, hasShops }) => [a.x, a.z, b.x, b.z, baseM, topM, id, role + (hasShops ? 4 : 0) + 8 * index])),
      roofs: patchFloats(roof, id, frame.turnRad, radiusM), shades: patchFloats(shades, id, 0, radiusM), feet: patchFloats(feet, id, 0, radiusM),
      box: [body.x - m + Math.min(0, leanX * highM), body.x + m + Math.max(0, leanX * highM), -1, highM, body.z - m + Math.min(0, leanZ * highM), body.z + m + Math.max(0, leanZ * highM)],
    }
    known.set(key, kept)
    return kept
  }
  const spotOf = (source: Source): Flat => ('block' in source ? source.block : source.real.ring[0] ?? { x: 0, z: 0 })
  /** 看得见的马上备好；圈外的慢慢来 */
  function prepare(focus: Flat, reachM: number): void {
    const startMs = performance.now()
    let isBusy = false
    for (const lot of lots) {
      const { pending, kept, isAlways, isShown } = lot
      if (pending.length === 0 || !isShown) continue
      const later: Source[] = []
      for (const source of pending) {
        const { x, z } = spotOf(source), isNow = Math.hypot(x - focus.x, z - focus.z) < reachM + SPARE_M
        if (!isNow && (isBusy ||= performance.now() - startMs > WORK_MS)) { later.push(source); continue }
        const own = keep(source, isAlways)
        if (own) { own.refs++; kept.push(own); if (isNow) isStale = true }
      }
      pending.length = 0
      pending.push(...later)
      if (isBusy && later.length > 0) continue
    }
  }

  // ---- 每帧：挑出看得见的 ----

  const isReached = ({ body, isAlways, isReal, isTaken }: Kept, { focus, eye, reachM, realM }: BuildingView, spareM: number): boolean => {
    const awayM = Math.hypot(body.x - focus.x, body.z - focus.z)
    return (isAlways ? eye.y > GONE.lowM - SPARE_M || awayM < GONE.fromM + body.topM * GONE.perM + spareM : awayM < reachM + spareM) && (!isReal || awayM < realM + spareM) && (!isTaken || awayM > realM * BACK.from - spareM)
  }
  function eachShown(visit: (kept: Kept) => void): void { for (const { isShown, kept } of lots) if (isShown) for (const own of kept) visit(own) }
  /** 画面里有没有还没抄进去的。只看上次抄的时候够得着、却在画面外的那些 */
  function hasMissing({ focus, eye, reachM, sight }: BuildingView): boolean {
    if (!sight || !ampleThen) return Boolean(sight) !== Boolean(ampleThen)
    if (isCovered(sight.exact, ampleThen, eye, reachM + LOT_SPARE_M + Math.hypot(eye.x - focus.x, eye.y, eye.z - focus.z))) return false
    for (let i = 0; i < outsideCount; i++) if (isBoxInside(outside, i * 6, sight.exact)) return true
    return false
  }
  const awayFrom = (eye: Point, { x, z, radiusM, topM }: Body): number => Math.hypot(Math.max(0, Math.hypot(x - eye.x, z - eye.z) - radiusM), Math.max(0, eye.y - topM))
  const toGroupM = (eye: Point, { x, y, z, radiusM }: Group): number => { const dx = x - eye.x, dy = y - eye.y, dz = z - eye.z; return Math.max(0, Math.sqrt(dx * dx + dy * dy + dz * dz) - radiusM) }
  const isFacing = (eye: Point, { onWall, x, z, outX, outZ }: Group, spareM: number): boolean => !onWall || (eye.x - x) * outX + (eye.z - z) * outZ > -spareM

  /** 部件太多时看得见的距离一起打折。只看镜头在哪里，不看朝哪边，转头时不会变 */
  function scaleFor(eye: Point, near: readonly Kept[]): number {
    const bins = new Float64Array(BINS)
    for (const { onWalls, onRoof } of near) for (const list of [onWalls, onRoof]) if (list) for (const group of list) {
      const ratio = toGroupM(eye, group) / group.seenM
      if (ratio < 1 && isFacing(eye, group, 0)) { const bin = Math.floor(ratio * BINS); bins[bin] = (bins[bin] ?? 0) + group.count * TRIANGLES[group.shape] }
    }
    let sum = 0
    for (let i = 0; i < BINS; i++) { const own = bins[i] ?? 0; if (sum + own > MOST_PART_TRIANGLES) return Math.max(0.25, (i + (MOST_PART_TRIANGLES - sum) / own) / BINS); sum += own }
    return 1
  }
  /** 再走近一点就够得着的，先记下来，每帧做几栋的部件，免得走到了挤在一帧里 */
  let soon: Kept[] = []
  function foresee(eye: Point): void {
    const startMs = performance.now()
    while (soon.length > 0 && performance.now() - startMs < WORK_MS) {
      const kept = soon.pop()
      if (!kept || kept.refs === 0) continue
      const awayM = awayFrom(eye, kept.body)
      if (awayM < ROOF_PARTS_M + AHEAD_M) kept.onRoof ??= roofGroups(kept.body, kept.id)
      if (awayM < WALL_PARTS_M + AHEAD_M) kept.onWalls ??= wallGroups(kept.body, kept.id)
    }
  }
  function gather(view: BuildingView): Kept[] {
    const { eye } = view, near: Kept[] = []
    soon = []
    // 走远了的部件不留着
    for (const kept of nearNow) { const awayM = awayFrom(eye, kept.body); if (awayM > WALL_PARTS_M * 2) kept.onWalls = null; if (awayM > ROOF_PARTS_M * 1.3) kept.onRoof = null }
    if (eye.y > ROOF_PARTS_M) return near
    for (const lot of lots) if (lot.isShown && lot.awayM(eye) < ROOF_PARTS_M + AHEAD_M + LOT_SPARE_M) for (const kept of lot.kept) {
      const awayM = awayFrom(eye, kept.body)
      if ((!kept.onRoof && awayM > ROOF_PARTS_M && awayM < ROOF_PARTS_M + AHEAD_M) || (!kept.onWalls && awayM > WALL_PARTS_M && awayM < WALL_PARTS_M + AHEAD_M)) soon.push(kept)
      if (awayM > ROOF_PARTS_M || !isReached(kept, view, 0)) continue
      kept.onRoof ??= roofGroups(kept.body, kept.id)
      if (awayM < WALL_PARTS_M) kept.onWalls ??= wallGroups(kept.body, kept.id)
      near.push(kept)
    }
    return near
  }

  /** 从地上仰头看不见的平屋面。挡视线的会压低，屋面可能落到镜头下面，那一带照画；圆圈大小同着色器里的 standing。只看镜头在哪里，不看朝哪边 */
  function isRoofHidden({ x, z, radiusM, topM, baseM, look }: Body, { eye, focus }: BuildingView): boolean {
    if (eye.y > LOW_EYE_M || baseM > 0 || look.roofKind !== 'flat' || topM < eye.y + SPARE_M) return false
    const dx = focus.x - eye.x, dz = focus.z - eye.z, t = Math.max(0, Math.min(1, ((x - eye.x) * dx + (z - eye.z) * dz) / Math.max(dx * dx + dz * dz, 1)))
    return Math.hypot(x - eye.x - dx * t, z - eye.z - dz * t) - radiusM > GIVE_WAY_M + SPARE_M * 2
  }
  function pick(view: BuildingView): void {
    const { eye, sight } = view, { near, far, roof, shade, foot } = batches
    for (const batch of all) batch.begin()
    outsideCount = 0
    for (const { kept: list, isShown } of lots) for (const kept of list) {
      const { body, box, walls, roofs, shades, feet } = kept
      kept.isHeld = false
      if (!isShown || !isReached(kept, view, SPARE_M * 3)) continue
      kept.isHeld = !sight || isInside(box, sight.ample)
      if (!kept.isHeld) {
        if (outsideCount * 6 >= outside.length) { const more = new Float32Array(outside.length * 2); more.set(outside); outside = more }
        outside.set(box, 6 * outsideCount++)
        continue
      }
      const awayM = awayFrom(eye, body), batch = awayM < RAIL_M + SPARE_M && body.look.parapetM > 0 ? near : far
      body.walls.forEach(({ a, outX, outZ }, i) => {
        // 女儿墙的里侧从屋顶上方看得见，那一面背着镜头也要画
        const asideM = (eye.x - a.x) * outX + (eye.z - a.z) * outZ
        if (asideM > -SPARE_M || (batch === near && eye.y > body.topM - SPARE_M)) batch.push(walls, i)
      })
      if (!isRoofHidden(body, view)) for (let i = 0; i < roofs.length / PATCH_FLOATS; i++) roof.push(roofs, i)
      // 从高处看，矮楼的影子只有几个像素，不画
      if (awayM < SHADOW_M || (eye.y > 400 && body.topM > eye.y / 170)) for (let i = 0; i < shades.length / PATCH_FLOATS; i++) shade.push(shades, i)
      if (awayM < CONTACT.seenM) for (let i = 0; i < feet.length / PATCH_FLOATS; i++) foot.push(feet, i)
    }
    const scale = own.partScale.value + 0.05
    for (const { onWalls, onRoof, isHeld } of nearNow) if (isHeld) for (const list of [onWalls, onRoof]) if (list) for (const group of list) {
      const { shape, count, data, seenM } = group
      if (toGroupM(eye, group) > seenM * scale + SPARE_M || !isFacing(eye, group, SPARE_M) || (sight && !isInView(group, sight.ample))) continue
      const batch = parts[SHAPES.indexOf(shape)]
      if (batch) for (let i = 0; i < count; i++) {
        const j = i * PART_FLOATS, dx = (data[j] ?? 0) - eye.x, dy = (data[j + 2] ?? 0) - eye.y, dz = (data[j + 1] ?? 0) - eye.z, mostM = (data[j + 7] ?? 0) * scale + SPARE_M
        if (dx * dx + dy * dy + dz * dz < mostM * mostM) batch.push(data, i)
      }
    }
    for (const batch of all) batch.end()
    at = { ...eye }
    focusThen = { x: view.focus.x, z: view.focus.z }
    ampleThen = sight?.ample ?? null
    reachThen = view.reachM
    realThen = view.realM
    scaleThen = own.partScale.value
    isStale = false
  }
  let nearNow: Kept[] = []

  function add(sources: Source[], isAlways: boolean): Lot {
    let west = Infinity, east = -Infinity, north = Infinity, south = -Infinity
    for (const source of sources) { const { x, z } = spotOf(source); west = Math.min(west, x); east = Math.max(east, x); north = Math.min(north, z); south = Math.max(south, z) }
    const lot: OwnLot = { pending: sources, kept: [], isAlways, isShown: true, wasShown: true, awayM: ({ x, z }) => Math.hypot(Math.max(west - x, x - east, 0), Math.max(north - z, z - south, 0)) }
    lots.push(lot)
    isStale = true
    return lot
  }

  return {
    meshes: all.flatMap(({ meshes }) => meshes),
    get partScale() { return own.partScale.value },
    add(blocks, isAlways = false) { stack(blocks); return add(blocks.map((block) => ({ block })), isAlways) },
    addReal(shapes, rules = {}) {
      const lot = add(shapes.map((real) => ({ real, rules })), false)
      lot.isShown = false
      return lot
    },
    *weigh(isTaken, box) {
      const found = new Map<Kept, boolean>()
      for (const kept of [...sketchesIn(box)]) { found.set(kept, isGivingWay(kept.body, kept.block, isTaken)); if (found.size % 8 === 0) yield }
      weighed = { by: isTaken, found }
    },
    yieldTo(isTaken, box) {
      const found = weighed?.by === isTaken ? weighed.found : null
      taken = isTaken
      weighed = null
      for (const kept of sketchesIn(box)) {
        const now = found?.get(kept) ?? isGivingWay(kept.body, kept.block)
        if (now === kept.isTaken) continue
        kept.isTaken = now
        write(kept.id, kept.body, kept.block, modeOf(kept))
        isStale = true
      }
    },
    warm(budgetMs, only, eye = at) {
      const startMs = performance.now()
      for (const lot of lots) if (!only || lot === only) while (lot.pending.length > 0) {
        if (performance.now() - startMs > budgetMs) return false
        const own = keep(lot.pending.pop() as Source, lot.isAlways) // 刚看过不是空的
        if (!own) continue
        own.refs++
        lot.kept.push(own)
        // 一亮出来就在跟前的，部件也先备好，免得挤在一帧里
        const awayM = awayFrom(eye, own.body)
        if (awayM < ROOF_PARTS_M) own.onRoof ??= roofGroups(own.body, own.id)
        if (awayM < WALL_PARTS_M) own.onWalls ??= wallGroups(own.body, own.id)
      }
      return true
    },
    drop(lot) {
      const index = lots.findIndex((one) => one === lot)
      if (index < 0) return
      for (const kept of lots[index]?.kept ?? []) if (--kept.refs === 0) kept.onWalls = kept.onRoof = null
      lots.splice(index, 1)
      isStale = true
    },
    hide() {
      if (isStale && all.every(({ meshes }) => meshes.every((mesh) => !mesh.visible))) return
      for (const batch of all) { batch.begin(); batch.end() }
      isStale = true
    },
    paintSigns: signs.paint,
    crop(view) {
      signs.paint()
      if (isDisposed) return
      const { focus, eye, reachM, realM } = view
      own.realM.value = realM
      prepare(focus, reachM)
      for (const lot of lots) if (lot.wasShown !== lot.isShown) { lot.wasShown = lot.isShown; isStale = true }
      const isMoved = Math.hypot(eye.x - at.x, eye.y - at.y, eye.z - at.z) > MOVE_M || Math.hypot(focus.x - focusThen.x, focus.z - focusThen.z) > MOVE_M || Math.abs(reachM - reachThen) > SPARE_M || Math.abs(realM - realThen) > SPARE_M
      let isShort = isStale || isMoved
      if (isShort) nearNow = gather(view)
      else foresee(eye)
      // 两米一格地算，一格只差百分之一以内，看不出来
      const cell = { x: Math.round(eye.x / 2) * 2, y: Math.round(eye.y / 2) * 2, z: Math.round(eye.z / 2) * 2 }, cellKey = `${cell.x},${cell.y},${cell.z}`
      if (isShort || cellKey !== scaleAt) { own.partScale.value = scaleFor(cell, nearNow); scaleAt = cellKey }
      if (Math.abs(own.partScale.value - scaleThen) > 0.03) isShort = true
      if (!isShort) isShort = hasMissing(view)
      if (isShort) pick(view)
      if (dirtyRows.size > 0) {
        // 只传改过的几行
        const each = perRow * texels * 4
        for (const row of dirtyRows) forms.addUpdateRange(row * each, each)
        forms.needsUpdate = true
        dirtyRows.clear()
      }
    },
    count({ x, z }, reachM) {
      let bodies = 0, count = 0, triangles = 0
      eachShown(({ body, id, isTaken }) => {
        if (isTaken || Math.hypot(body.x - x, body.z - z) > reachM) return
        bodies++
        for (const group of [...wallGroups(body, id), ...roofGroups(body, id)]) { count += group.count; triangles += group.count * TRIANGLES[group.shape] }
      })
      return { bodies, parts: count, triangles }
    },
    dispose() {
      if (isDisposed) return
      isDisposed = true
      for (const batch of all) batch.dispose()
      forms.dispose()
      own.signs.value?.dispose()
      lots.length = 0
      known.clear()
    },
  }
}
