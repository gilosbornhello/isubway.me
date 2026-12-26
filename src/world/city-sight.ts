import { BufferAttribute, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, Matrix4, Mesh, Vector4, type BufferGeometry, type Material, type PerspectiveCamera } from 'three'
import type { Flat, Point } from './city-geometry.ts'

// 只把镜头看得见的一份交给显卡。整座城市是几张大网格，不挑的话，背后的楼也照样逐个顶点算一遍。
// 东西按原来的次序切成小段，每段记一个外框；看得见的段依次抄进一份缓冲，所以叠放次序和画面都不变。

/** 朝里的平面 a·x + b·y + c·z + d ≥ 0，长度已归一 */
type Plane = readonly [a: number, b: number, c: number, d: number]
/** 镜头看得见的范围，城市坐标。exact 是正好这么大，ample 往外多留一圈，镜头小动时不必重抄 */
export interface Sight { readonly exact: readonly Plane[]; readonly ample: readonly Plane[] }
interface Box { west: number; east: number; low: number; high: number; north: number; south: number }

/** exact 也放宽一点：细线在着色器里会加粗到一两个像素 */
const EXACT = { wider: 1.02, spareM: 3 } as const, AMPLE = { wider: 1.08, spareM: 45 } as const
const matrix = new Matrix4(), widen = new Matrix4(), row = new Vector4()

/** at 是城市原点在镜头坐标里的位置 */
export function sightOf(camera: PerspectiveCamera, at: Point): Sight {
  camera.updateMatrixWorld()
  const planesOf = ({ wider, spareM }: { readonly wider: number; readonly spareM: number }): Plane[] => {
    matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(widen.makeTranslation(at.x, at.y, at.z)).premultiply(widen.makeScale(1 / wider, 1 / wider, 1)).transpose()
    const [x, y, z, w] = [0, 4, 8, 12].map((i) => new Vector4().fromArray(matrix.elements, i))
    if (!x || !y || !z || !w) return []
    return [[x, 1], [x, -1], [y, 1], [y, -1], [z, -1]].map(([side, sign]): Plane => {
      row.copy(w).addScaledVector(side as Vector4, sign as number)
      const long = Math.hypot(row.x, row.y, row.z) || 1
      return [row.x / long, row.y / long, row.z / long, row.w / long + spareM]
    })
  }
  return { exact: planesOf(EXACT), ample: planesOf(AMPLE) }
}
const nearestM = (b: Float64Array, i: number, { x, z }: Flat): number => Math.hypot(Math.max((b[i] ?? 0) - x, x - (b[i + 1] ?? 0), 0), Math.max((b[i + 4] ?? 0) - z, z - (b[i + 5] ?? 0), 0))
const farthestM = (b: Float64Array, i: number, { x, z }: Flat): number => Math.hypot(Math.max((b[i + 1] ?? 0) - x, x - (b[i] ?? 0)), Math.max((b[i + 5] ?? 0) - z, z - (b[i + 4] ?? 0)))
/** 外框有没有一角在里面。宁可多算，不会漏 */
function isInSight(b: Float64Array, i: number, planes: readonly Plane[]): boolean {
  for (const p of planes) if (p[0] * (b[p[0] > 0 ? i + 1 : i] ?? 0) + p[1] * (b[p[1] > 0 ? i + 3 : i + 2] ?? 0) + p[2] * (b[p[2] > 0 ? i + 5 : i + 4] ?? 0) + p[3] < 0) return false
  return true
}

/** 一份东西切成的段。每帧要逐段看一遍，所以平铺在数组里：boxes 每段六个数，西、东、低、高、北、南 */
interface Runs { readonly length: number; readonly boxes: Float64Array; readonly from: Uint32Array; readonly count: Uint32Array; /** 现在抄进去了没有 */ readonly held: Uint8Array }
/** 次序不动，挨得近的连成一段 */
function runsOf(total: number, boxOf: (i: number, out: Box) => void, spanM: number, most: number): Runs {
  const runs: (Box & { readonly from: number; count: number })[] = [], own: Box = { west: 0, east: 0, low: 0, high: 0, north: 0, south: 0 }
  for (let i = 0; i < total; i++) {
    boxOf(i, own)
    const run = runs.at(-1)
    if (run && run.count < most && Math.max(run.east, own.east) - Math.min(run.west, own.west) <= spanM && Math.max(run.south, own.south) - Math.min(run.north, own.north) <= spanM) {
      run.count++
      run.west = Math.min(run.west, own.west); run.east = Math.max(run.east, own.east); run.low = Math.min(run.low, own.low)
      run.high = Math.max(run.high, own.high); run.north = Math.min(run.north, own.north); run.south = Math.max(run.south, own.south)
    } else runs.push({ ...own, from: i, count: 1 })
  }
  return {
    length: runs.length, boxes: Float64Array.from(runs.flatMap(({ west, east, low, high, north, south }) => [west, east, low, high, north, south])),
    from: Uint32Array.from(runs, ({ from }) => from), count: Uint32Array.from(runs, ({ count }) => count), held: new Uint8Array(runs.length),
  }
}

/** 着色器里按离目标多远缩成零的，不必交出去：比 beyondM 远，或比 withinM 近 */
export interface Shrunk { readonly focus: Flat; readonly beyondM?: number; readonly withinM?: number }
/** 这一批自己缩没得更早 */
const sooner = (shrunk: Shrunk | null, beyondM: number | undefined): Shrunk | null => (shrunk && beyondM !== undefined ? { ...shrunk, beyondM: Math.min(shrunk.beyondM ?? Infinity, beyondM) } : shrunk)
const isShrunkAway = (b: Float64Array, i: number, { focus, beyondM, withinM }: Shrunk, spareM: number): boolean =>
  (beyondM !== undefined && nearestM(b, i, focus) - spareM > beyondM) || (withinM !== undefined && farthestM(b, i, focus) + spareM < withinM)
/** 看得见的少到上次的这么多，就重抄一遍，免得一直带着多余的 */
const SHRUNK_TO = 0.6

/** 记着抄进去的是哪些段；不够用了才重抄 */
function createPicker<T extends { readonly runs: Runs; readonly isShown: boolean; readonly beyondM?: number | undefined }>(copy: (own: T, from: number, count: number, to: number) => void, done: (count: number) => void) {
  let neededThen = 0, isStale = true
  return {
    spoil(): void { isStale = true },
    pick(all: readonly T[], sight: Sight | null, shrunk: Shrunk | null): void {
      let needed = 0, isShort = isStale
      for (const { isShown, beyondM, runs: { length, boxes, count, held } } of all) if (isShown) {
        const own = sooner(shrunk, beyondM)
        for (let i = 0; i < length; i++) {
          if (sight && (!isInSight(boxes, i * 6, sight.exact) || (own && isShrunkAway(boxes, i * 6, own, 0)))) continue
          needed += count[i] ?? 0
          if (held[i] === 0) isShort = true
        }
      }
      if (!isShort && needed >= neededThen * SHRUNK_TO) return
      let total = 0
      for (const own of all) {
        const { isShown, runs: { length, boxes, from, count, held } } = own, away = sooner(shrunk, own.beyondM)
        for (let i = 0; i < length; i++) {
          held[i] = isShown && !(sight && (!isInSight(boxes, i * 6, sight.ample) || (away && isShrunkAway(boxes, i * 6, away, AMPLE.spareM)))) ? 1 : 0
          if (held[i] === 0) continue
          copy(own, from[i] ?? 0, count[i] ?? 0, total)
          total += count[i] ?? 0
        }
      }
      neededThen = needed
      isStale = false
      done(total)
    },
  }
}
const uploadFirst = (attribute: BufferAttribute, count: number): void => {
  attribute.clearUpdateRanges()
  attribute.addUpdateRange(0, count)
  attribute.needsUpdate = true
}

export interface Cropped { readonly mesh: Mesh; crop(sight: Sight | null): void }
const FACE_RUN = { spanM: 1200, most: 600 } as const
/** 一张大网格只画看得见的三角形。带子只存中线，往两边撑开多宽从 halfM、across、mark 算，见 ribbonGeometry */
export function cropped(mesh: Mesh): Cropped {
  const { geometry } = mesh, whole = geometry.index, at = geometry.getAttribute('position'), [half, across, mark] = ['halfM', 'across', 'mark'].map((name) => (geometry.hasAttribute(name) ? geometry.getAttribute(name) : null))
  if (!whole) throw new Error('没有索引的网格不能裁')
  const all = whole.array.slice(), index = new BufferAttribute(whole.array, 1).setUsage(DynamicDrawUsage)
  geometry.setIndex(index)
  mesh.frustumCulled = false
  const sideOf = (v: number): number => (half && across && mark ? half.getX(v) * Math.hypot(across.getX(v), across.getY(v)) * (1 + 2 * Math.abs(mark.getX(v))) : 0)
  const runs = runsOf(all.length / 3, (i, out) => {
    out.west = out.low = out.north = Infinity; out.east = out.high = out.south = -Infinity
    for (let k = i * 3; k < i * 3 + 3; k++) {
      const v = all[k] ?? 0, x = at.getX(v), y = at.getY(v), z = at.getZ(v), sideM = sideOf(v)
      out.west = Math.min(out.west, x - sideM); out.east = Math.max(out.east, x + sideM); out.low = Math.min(out.low, y); out.high = Math.max(out.high, y)
      out.north = Math.min(out.north, z - sideM); out.south = Math.max(out.south, z + sideM)
    }
  }, FACE_RUN.spanM, FACE_RUN.most)
  const picker = createPicker<{ readonly runs: Runs; readonly isShown: boolean }>(
    (_, from, count, to) => { index.array.set(all.subarray(from * 3, (from + count) * 3), to * 3) },
    (count) => {
      geometry.setDrawRange(0, count * 3)
      uploadFirst(index, count * 3)
      // 一个也看不见就连这次绘制也省掉。mesh.visible 归 city.ts 管，这里用图层
      if (count > 0) mesh.layers.enable(0)
      else mesh.layers.disable(0)
    },
  )
  const own = [{ runs, isShown: true }]
  return { mesh, crop: (sight) => { picker.pick(own, sight, null) } }
}

/** 同一种形体摆的一批。isShown 为假时整批不画 */
export interface Lot { isShown: boolean; /** 离这一批占的那块地多远，在里面是 0 */ awayM(from: Flat): number }
export interface Herd {
  readonly meshes: readonly Mesh[]
  /** at、size 每份四个数：x、z、底高、转角；东西、高、南北、种类。beyondM：着色器在这么远以外把这一批缩没 */
  add(at: Float32Array, size: Float32Array, beyondM?: number): Lot
  drop(lot: Lot): void
  crop(sight: Sight | null, shrunk?: Shrunk | null): void
}
export interface Look { readonly base: BufferGeometry; readonly material: Material; readonly order: number }
const HERD_RUN = { spanM: 420, most: 64 } as const
/** 墙脚暗部、坡顶比楼本身多出来的 */
const AROUND_M = 8

/** 同一类的楼不管分几批加进来，都并成一次画。sun 指向太阳，影子朝反方向压到地上 */
export function createHerd(looks: readonly Look[], sun: Point): Herd {
  const shared = new Map<BufferGeometry, InstancedBufferGeometry>(), lots: (Lot & { readonly at: Float32Array; readonly size: Float32Array; readonly runs: Runs; readonly beyondM: number | undefined; wasShown: boolean })[] = []
  let room = 0, at = new InstancedBufferAttribute(new Float32Array(0), 4), size = at
  const meshes = looks.map(({ base, material, order }) => {
    const geometry = shared.get(base) ?? new InstancedBufferGeometry()
    if (!shared.has(base)) {
      geometry.setIndex(base.index ?? [...Array(base.getAttribute('position').count).keys()])
      for (const name of ['position', 'normal', 'roof']) if (base.hasAttribute(name)) geometry.setAttribute(name, base.getAttribute(name))
      geometry.instanceCount = 0
      shared.set(base, geometry)
    }
    const mesh = new Mesh(geometry, material)
    mesh.renderOrder = order
    mesh.matrixAutoUpdate = mesh.frustumCulled = mesh.visible = false
    return mesh
  })
  /** 显卡里的缓冲不能变长，不够时换一份大的 */
  function makeRoom(): void {
    let most = 0
    for (const own of lots) most += own.at.length / 4
    if (most <= room) return
    room = Math.ceil(most * (room > 0 ? 1.4 : 1))
    at = new InstancedBufferAttribute(new Float32Array(room * 4), 4).setUsage(DynamicDrawUsage)
    size = new InstancedBufferAttribute(new Float32Array(room * 4), 4).setUsage(DynamicDrawUsage)
    for (const geometry of shared.values()) { geometry.dispose(); geometry.setAttribute('at', at).setAttribute('size', size) }
  }
  const picker = createPicker<(typeof lots)[number]>(
    (lot, from, count, to) => {
      at.array.set(lot.at.subarray(from * 4, (from + count) * 4), to * 4)
      size.array.set(lot.size.subarray(from * 4, (from + count) * 4), to * 4)
    },
    (count) => {
      for (const geometry of shared.values()) geometry.instanceCount = count
      for (const mesh of meshes) mesh.visible = count > 0
      if (count > 0) for (const attribute of [at, size]) uploadFirst(attribute, count * 4)
    },
  )

  return {
    meshes,
    add(at, size, beyondM) {
      const leanX = -sun.x / sun.y, leanZ = -sun.z / sun.y
      let west = Infinity, east = -Infinity, north = Infinity, south = -Infinity
      const runs = runsOf(at.length / 4, (i, out) => {
        const x = at[i * 4] ?? 0, z = at[i * 4 + 1] ?? 0, high = (at[i * 4 + 2] ?? 0) + (size[i * 4 + 1] ?? 0), half = Math.hypot(size[i * 4] ?? 0, size[i * 4 + 2] ?? 0) / 2 + AROUND_M
        west = Math.min(west, x); east = Math.max(east, x); north = Math.min(north, z); south = Math.max(south, z)
        out.west = x - half + Math.min(0, leanX * high); out.east = x + half + Math.max(0, leanX * high)
        out.north = z - half + Math.min(0, leanZ * high); out.south = z + half + Math.max(0, leanZ * high)
        out.low = -1; out.high = high + AROUND_M
      }, HERD_RUN.spanM, HERD_RUN.most)
      const lot = { at, size, runs, beyondM, wasShown: true, isShown: true, awayM: ({ x, z }: Flat) => Math.hypot(Math.max(west - x, x - east, 0), Math.max(north - z, z - south, 0)) }
      lots.push(lot)
      picker.spoil()
      return lot
    },
    drop(lot) {
      const index = lots.findIndex((own) => own === lot)
      if (index < 0) return
      lots.splice(index, 1)
      picker.spoil()
    },
    crop(sight, shrunk = null) {
      makeRoom()
      for (const lot of lots) if (lot.wasShown !== lot.isShown) { lot.wasShown = lot.isShown; picker.spoil() }
      picker.pick(lots, sight, shrunk)
    },
  }
}
