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

/** 一弧度多少像素、镜头在哪里：算得出一段里最大的一份在画面上有几个像素 */
export interface Scale { readonly eye: Point; readonly pxPerRad: number }
/** 只画看得出细处的，还是只画小得只剩一种颜色的 */
type Part = 'clear' | 'tiny'
/** 刚好小下去的先不拿走，免得一直重抄。多画一遍也看不出：颜色几乎一样，影子几乎是零 */
const TINY_SPARE = 0.93
/** 着色器里按离目标多远缩成零的，不必交出去：比 beyondM 远，或比 withinM 近 */
export interface Shrunk { readonly focus: Flat; readonly beyondM?: number; readonly withinM?: number }
/** 这一批自己缩没得更早 */
const sooner = (shrunk: Shrunk | null, beyondM: number | undefined): Shrunk | null => (shrunk && beyondM !== undefined ? { ...shrunk, beyondM: Math.min(shrunk.beyondM ?? Infinity, beyondM) } : shrunk)
const isShrunkAway = (b: Float64Array, i: number, { focus, beyondM, withinM }: Shrunk, spareM: number): boolean =>
  (beyondM !== undefined && nearestM(b, i, focus) - spareM > beyondM) || (withinM !== undefined && farthestM(b, i, focus) + spareM < withinM)
/** 离镜头多远的平方。每帧要问几千段，不开方 */
function awaySquared(b: Float64Array, i: number, { x, y, z }: Point): number {
  const dx = Math.max((b[i] ?? 0) - x, x - (b[i + 1] ?? 0), 0), dy = Math.max((b[i + 2] ?? 0) - y, y - (b[i + 3] ?? 0), 0), dz = Math.max((b[i + 4] ?? 0) - z, z - (b[i + 5] ?? 0), 0)
  return dx * dx + dy * dy + dz * dz
}
/** 看得见的少到上次的这么多，就重抄一遍，免得一直带着多余的 */
const SHRUNK_TO = 0.6

/** 记着抄进去的是哪些段；不够用了才重抄 */
function createPicker<T extends { readonly runs: Runs; readonly isShown: boolean; readonly beyondM?: number | undefined }>(copy: (own: T, from: number, count: number, to: number) => void, done: (count: number) => void, isBarred: (own: T, i: number, isSpare: boolean) => boolean = () => false) {
  let neededThen = 0, isStale = true
  return {
    spoil(): void { isStale = true },
    pick(all: readonly T[], sight: Sight | null, shrunk: Shrunk | null): void {
      let needed = 0, isShort = isStale
      for (const one of all) if (one.isShown) {
        const { beyondM, runs: { length, boxes, count, held } } = one, own = sooner(shrunk, beyondM)
        for (let i = 0; i < length; i++) {
          if (sight && (!isInSight(boxes, i * 6, sight.exact) || (own && isShrunkAway(boxes, i * 6, own, 0)))) continue
          if (isBarred(one, i, false)) { // 归另一份画了。连宽限也过了还抄着的，得拿走
            if (held[i] === 1 && isBarred(one, i, true)) isShort = true
            continue
          }
          needed += count[i] ?? 0
          if (held[i] === 0) isShort = true
        }
      }
      if (!isShort && needed >= neededThen * SHRUNK_TO) return
      let total = 0
      for (const own of all) {
        const { isShown, runs: { length, boxes, from, count, held } } = own, away = sooner(shrunk, own.beyondM)
        // 挨着的几段一次抄完
        let start = 0, waiting = 0
        for (let i = 0; i < length; i++) {
          held[i] = isShown && !(sight && (!isInSight(boxes, i * 6, sight.ample) || (away && isShrunkAway(boxes, i * 6, away, AMPLE.spareM)))) && !isBarred(own, i, true) ? 1 : 0
          if (held[i] === 1) {
            if (waiting === 0) start = from[i] ?? 0
            waiting += count[i] ?? 0
          }
          if (waiting > 0 && (held[i] === 0 || i === length - 1)) {
            copy(own, start, waiting, total)
            total += waiting
            waiting = 0
          }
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
  /** scale 给了，小得只剩一种颜色的才改用 tiny 那几层 */
  crop(sight: Sight | null, shrunk?: Shrunk | null, scale?: Scale | null): void
}
export interface Look { readonly base: BufferGeometry; readonly material: Material; readonly order: number }
const HERD_RUN = { spanM: 420, most: 64 } as const
/** 楼宽不到 fadePx 个像素，着色器就把它化成一种颜色，影子是零（city-building.ts 的 FAR_SEEN）。到 mostPx 时才显出不到 0.5 %，乘上颜色的差不到 1/255 的一半，仍当一种颜色画 */
export const TINY = { fadePx: 2, mostPx: 3.1 } as const
/** 分清楚和小的两份画时，段要切得细：一段里有一座大的，整段都得当清楚的 */
const FINE_RUN = 6
/** 墙脚暗部、坡顶比楼本身多出来的 */
const AROUND_M = 8

type Placed = Lot & { readonly at: Float32Array; readonly size: Float32Array; readonly runs: Runs; readonly beyondM: number | undefined; /** 每段里最宽的一份多宽 */ readonly widestM: Float32Array }
/** 几层一起画的一份缓冲。part 是只管哪些，null 全管 */
function createDraw(looks: readonly Look[], part: Part | null) {
  const shared = new Map<BufferGeometry, InstancedBufferGeometry>(), lots: { readonly lot: Placed; readonly runs: Runs; readonly beyondM: number | undefined; readonly isShown: boolean; wasShown: boolean }[] = []
  let room = 0, at = new InstancedBufferAttribute(new Float32Array(0), 4), size = at, scale: Scale | null = null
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
    for (const { lot } of lots) most += lot.at.length / 4
    if (most <= room) return
    room = Math.ceil(most * (room > 0 ? 1.4 : 1))
    at = new InstancedBufferAttribute(new Float32Array(room * 4), 4).setUsage(DynamicDrawUsage)
    size = new InstancedBufferAttribute(new Float32Array(room * 4), 4).setUsage(DynamicDrawUsage)
    for (const geometry of shared.values()) { geometry.dispose(); geometry.setAttribute('at', at).setAttribute('size', size) }
  }
  /** 照这一段离镜头最近的地方算，所以只会把小的当成清楚的，不会反过来 */
  function isBarred({ lot, runs }: (typeof lots)[number], i: number, isSpare: boolean): boolean {
    if (part === null) return false
    if (scale === null) return part === 'tiny'
    // 一座楼多少像素 = pxPerRad × 宽 ÷ 距离，两边平方了比
    const wide = scale.pxPerRad * (lot.widestM[i] ?? 0), mostPx = part === 'tiny' || !isSpare ? TINY.mostPx : TINY.mostPx * TINY_SPARE, isTiny = wide * wide <= mostPx * mostPx * awaySquared(runs.boxes, i * 6, scale.eye)
    return part === 'tiny' ? !isTiny : isTiny
  }
  const picker = createPicker<(typeof lots)[number]>(
    ({ lot }, from, count, to) => {
      at.array.set(lot.at.subarray(from * 4, (from + count) * 4), to * 4)
      size.array.set(lot.size.subarray(from * 4, (from + count) * 4), to * 4)
    },
    (count) => {
      for (const geometry of shared.values()) geometry.instanceCount = count
      for (const mesh of meshes) mesh.visible = count > 0
      if (count > 0) for (const attribute of [at, size]) uploadFirst(attribute, count * 4)
    },
    isBarred,
  )
  return {
    meshes,
    add(lot: Placed): void {
      lots.push({ lot, runs: { ...lot.runs, held: new Uint8Array(lot.runs.length) }, beyondM: lot.beyondM, get isShown() { return lot.isShown }, wasShown: true })
      picker.spoil()
    },
    drop(lot: Lot): void {
      const index = lots.findIndex((own) => own.lot === lot)
      if (index < 0) return
      lots.splice(index, 1)
      picker.spoil()
    },
    crop(sight: Sight | null, shrunk: Shrunk | null, next: Scale | null): void {
      scale = next
      makeRoom()
      for (const own of lots) if (own.wasShown !== own.isShown) { own.wasShown = own.isShown; picker.spoil() }
      picker.pick(lots, sight, shrunk)
    },
  }
}

/** 同一类的楼不管分几批加进来，都并成一次画。sun 指向太阳，影子朝反方向压到地上。tiny 是小得只剩一种颜色以后改用的几层 */
export function createHerd(looks: readonly Look[], sun: Point, tiny: readonly Look[] = []): Herd {
  const draws = tiny.length > 0 ? [createDraw(looks, 'clear'), createDraw(tiny, 'tiny')] : [createDraw(looks, null)]
  return {
    meshes: draws.flatMap(({ meshes }) => meshes),
    add(at, size, beyondM) {
      const leanX = -sun.x / sun.y, leanZ = -sun.z / sun.y
      let west = Infinity, east = -Infinity, north = Infinity, south = -Infinity
      const runs = runsOf(at.length / 4, (i, out) => {
        const x = at[i * 4] ?? 0, z = at[i * 4 + 1] ?? 0, high = (at[i * 4 + 2] ?? 0) + (size[i * 4 + 1] ?? 0), half = Math.hypot(size[i * 4] ?? 0, size[i * 4 + 2] ?? 0) / 2 + AROUND_M
        west = Math.min(west, x); east = Math.max(east, x); north = Math.min(north, z); south = Math.max(south, z)
        out.west = x - half + Math.min(0, leanX * high); out.east = x + half + Math.max(0, leanX * high)
        out.north = z - half + Math.min(0, leanZ * high); out.south = z + half + Math.max(0, leanZ * high)
        out.low = -1; out.high = high + AROUND_M
      }, HERD_RUN.spanM, tiny.length > 0 ? FINE_RUN : HERD_RUN.most)
      const widestM = Float32Array.from(runs.from, (from, run) => { let most = 0; for (let i = from; i < from + (runs.count[run] ?? 0); i++) most = Math.max(most, size[i * 4] ?? 0, size[i * 4 + 2] ?? 0); return most })
      const lot: Placed = { at, size, runs, beyondM, widestM, isShown: true, awayM: ({ x, z }: Flat) => Math.hypot(Math.max(west - x, x - east, 0), Math.max(north - z, z - south, 0)) }
      for (const draw of draws) draw.add(lot)
      return lot
    },
    drop(lot) { for (const draw of draws) draw.drop(lot) },
    crop(sight, shrunk = null, scale = null) { for (const draw of draws) draw.crop(sight, shrunk, scale) },
  }
}
