import { BoxGeometry, BufferAttribute, CylinderGeometry, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, type ShaderMaterial } from 'three'
import type { Flat, Point, Rgb } from './city-geometry.ts'
import { OPEN_SIGHT, make, type CityUniforms } from './city-material.ts'
import type { Sight } from './city-sight.ts'

// 地标近处的构件：柱、索、桁架、台阶、栏杆、灯。每件都是从一点到另一点的一根，方的一批、圆的一批，只画两次。
// 每件记着多远还看得清，再远就慢慢变细收没，走近走远都不跳；整组够不着的不交给显卡。

export interface PartStyle {
  /** 多远看不见了，m。不给就按粗细算 */ readonly seenM?: number
  /** 末端缩到几成 */ readonly taper?: number
  /** 竖着的件朝哪，弧度 */ readonly turn?: number
  /** 夜里自己亮多少 */ readonly lamp?: number
  readonly isRound?: boolean
}
const SIDES = 8, FLOATS = 16, CELL_M = 70, PER_M = 420, LEAST_M = 70, MOST_M = 1500
/** 归到同一组里一起取舍：同一格、看得见的距离差不多 */
const RANGES = [130, 260, 520, 1000, MOST_M] as const
interface Bunch { readonly isRound: boolean; readonly seenM: number; readonly list: number[]; west: number; east: number; low: number; high: number; north: number; south: number }

/** 在地标自己的坐标里摆构件，用法和 Pen 一样 */
export class Parts {
  private readonly bunches = new Map<string, Bunch>()
  x = 0
  z = 0
  yaw = 0
  baseM = 0
  within(x: number, z: number, yaw: number, draw: () => void): void {
    const old = [this.x, this.z, this.yaw] as const, c = Math.cos(this.yaw), s = Math.sin(this.yaw)
    this.x += x * c - z * s; this.z += x * s + z * c; this.yaw += yaw
    draw()
    ;[this.x, this.z, this.yaw] = old
  }
  /** wideM 是横向，highM 是另一个方向 */
  rod(from: Rgb, to: Rgb, wideM: number, color: Rgb, highM = wideM, { seenM, taper = 1, turn = 0, lamp = 0, isRound = false }: PartStyle = {}): void {
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw), put = ([x, y, z]: Rgb): Rgb => [this.x + x * c - z * s, y + this.baseM, this.z + x * s + z * c], a = put(from), b = put(to)
    const longM = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), seen = seenM ?? Math.max(LEAST_M, Math.min(MOST_M, Math.sqrt(Math.max(wideM, highM) * Math.min(4, longM)) * PER_M)), range = RANGES.find((m) => seen <= m) ?? MOST_M
    const key = `${isRound ? 1 : 0},${range},${Math.floor((a[0] + b[0]) / 2 / CELL_M)},${Math.floor((a[2] + b[2]) / 2 / CELL_M)}`
    let own = this.bunches.get(key)
    if (!own) this.bunches.set(key, own = { isRound, seenM: range, list: [], west: Infinity, east: -Infinity, low: Infinity, high: -Infinity, north: Infinity, south: -Infinity })
    own.list.push(...a, turn + this.yaw, b[0] - a[0], b[1] - a[1], b[2] - a[2], taper, wideM, highM, Math.min(seen, range), lamp, ...color, 0)
    const spare = Math.max(wideM, highM)
    own.west = Math.min(own.west, a[0] - spare, b[0] - spare); own.east = Math.max(own.east, a[0] + spare, b[0] + spare); own.low = Math.min(own.low, a[1] - spare, b[1] - spare)
    own.high = Math.max(own.high, a[1] + spare, b[1] + spare); own.north = Math.min(own.north, a[2] - spare, b[2] - spare); own.south = Math.max(own.south, a[2] + spare, b[2] + spare)
  }
  /** 竖着的一块，中心在 x、z */
  box(x: number, z: number, wideM: number, deepM: number, fromM: number, toM: number, color: Rgb, style: PartStyle = {}): void {
    this.rod([x, fromM, z], [x, toM, z], wideM, color, deepM, { seenM: Math.max(LEAST_M, Math.min(MOST_M, Math.sqrt([wideM, deepM, toM - fromM].sort((a, b) => b - a).slice(0, 2).reduce((a, b) => a * b, 1)) * PER_M * 0.6)), ...style })
  }
  post(x: number, z: number, radiusM: number, fromM: number, toM: number, color: Rgb, style: PartStyle = {}): void {
    this.rod([x, fromM, z], [x, toM, z], radiusM * 2, color, radiusM * 2, { isRound: true, ...style })
  }
  all(): readonly Bunch[] { return [...this.bunches.values()] }
}

/** 单位件：横截面在 x、z，从 y 0 到 1 */
const partMaterial = (uniforms: CityUniforms): ShaderMaterial => make(uniforms, `
  attribute vec4 at; attribute vec4 way; attribute vec4 size; attribute vec4 dye;
  varying vec3 vNormal; varying vec3 vColor; varying float vLamp; varying float vUp;
  void main() {
    float longM = max(length(way.xyz), 1e-3), awayM = distance(eyeAt, at.xyz + way.xyz * 0.5), grown = 1.0 - smoothstep(size.z * 0.72, size.z * 0.96, awayM), slim = mix(1.0, way.w, position.y);
    if (at.y < 1.5) grown *= smoothstep(0.0, 3.0, slotGap(at.xz, 12.0) - 2.0);
    vec3 up = way.xyz / longM, side = abs(up.y) > 0.99 ? vec3(cos(at.w), 0.0, sin(at.w)) : normalize(vec3(-up.z, 0.0, up.x)), out3 = normalize(cross(side, up));
    float wide = size.x * slim * grown, high = size.y * slim * grown;
    vec3 p = at.xyz + way.xyz * position.y + side * position.x * wide + out3 * position.z * high;
    vNormal = normalize(side * normal.x + up * normal.y + out3 * normal.z); vColor = dye.rgb; vLamp = size.w; vUp = position.y;
    if (grown < 0.01) p = vec3(at.x, -9.0, at.z);
    put(p);
  }`, `
  varying vec3 vNormal; varying vec3 vColor; varying float vLamp; varying float vUp;
  ${OPEN_SIGHT}
  void main() {
    openSight();
    vec3 n = normalize(vNormal), c = haze(lit(vColor, n));
    gl_FragColor = vec4(mix(c, hazeGlow(vec3(1.0, 0.9, 0.7)), min(vLamp, 1.0) * night), 1.0);
  }`)

export interface PartField {
  readonly meshes: readonly Mesh[]
  /** 这会儿交给显卡多少件 */
  count(): number
  update(eye: Point, sight: Sight | null): void
  dispose(): void
}
/** 走到哪摆哪：只抄看得见、够得着的组 */
export function createPartField(uniforms: CityUniforms, parts: Parts): PartField {
  const material = partMaterial(uniforms), all = parts.all().map((own) => ({ ...own, data: new Float32Array(own.list), isHeld: false }))
  const box = new BoxGeometry(1, 1, 1).translate(0, 0.5, 0), drum = new CylinderGeometry(0.5, 0.5, 1, SIDES, 1).translate(0, 0.5, 0)
  // 起头那一端总贴着别的东西，盖子不画；次序是侧面、末端、起端
  if (drum.index) drum.setIndex(new BufferAttribute(drum.index.array.slice(0, SIDES * 9), 1))
  const bins = [false, true].map((isRound) => {
    const base = isRound ? drum : box, geometry = new InstancedBufferGeometry(), own = all.filter((bunch) => bunch.isRound === isRound)
    geometry.setIndex(base.index)
    for (const name of ['position', 'normal']) geometry.setAttribute(name, base.getAttribute(name))
    geometry.instanceCount = 0
    const mesh = new Mesh(geometry, material)
    mesh.matrixAutoUpdate = mesh.frustumCulled = mesh.visible = false
    mesh.name = isRound ? '地标圆件' : '地标方件'
    return { geometry, mesh, own, room: 0, lists: [] as InstancedBufferAttribute[] }
  })
  const isNear = (b: Bunch, { x, y, z }: Point): boolean => Math.hypot(Math.max(b.west - x, x - b.east, 0), Math.max(b.low - y, y - b.high, 0), Math.max(b.north - z, z - b.south, 0)) < b.seenM
  const isSeen = (b: Bunch, planes: Sight['ample']): boolean => planes.every(([p, q, r, d]) => p * (p > 0 ? b.east : b.west) + q * (q > 0 ? b.high : b.low) + r * (r > 0 ? b.south : b.north) + d >= 0)

  return {
    meshes: bins.map(({ mesh }) => mesh),
    count: () => bins.reduce((sum, { geometry }) => sum + geometry.instanceCount, 0),
    update(eye, sight) {
      for (const bin of bins) {
        let isStale = false, total = 0
        for (const bunch of bin.own) {
          const isIn = isNear(bunch, eye) && (!sight || isSeen(bunch, sight.ample))
          if (isIn !== bunch.isHeld) { bunch.isHeld = isIn; isStale = true }
          if (isIn) total += bunch.data.length / FLOATS
        }
        bin.mesh.visible = total > 0
        if (!isStale) continue
        const { geometry } = bin
        if (total > bin.room) {
          bin.room = Math.ceil(total * 1.4) + 64
          geometry.dispose()
          bin.lists = ['at', 'way', 'size', 'dye'].map((name) => { const list = new InstancedBufferAttribute(new Float32Array(bin.room * 4), 4).setUsage(DynamicDrawUsage); geometry.setAttribute(name, list); return list })
        }
        let to = 0
        for (const { isHeld, data } of bin.own) if (isHeld) for (let from = 0; from < data.length; from += FLOATS, to++) bin.lists.forEach((list, k) => { for (let j = 0; j < 4; j++) list.array[to * 4 + j] = data[from + k * 4 + j] ?? 0 })
        for (const list of bin.lists) { list.clearUpdateRanges(); list.addUpdateRange(0, total * 4); list.needsUpdate = true }
        geometry.instanceCount = total
      }
    },
    dispose() { for (const { geometry } of bins) geometry.dispose(); box.dispose(); drum.dispose(); material.dispose() },
  }
}

/** 太阳把外框和顶上的外框连成一片影子：两圈点的凸包 */
export function shadowHull(ring: readonly Flat[], topM: number, sun: Point): Flat[] {
  const k = topM / sun.y, points = [...ring, ...ring.map(({ x, z }) => ({ x: x - sun.x * k, z: z - sun.z * k }))].sort((a, b) => a.x - b.x || a.z - b.z)
  const turn = (o: Flat, a: Flat, b: Flat) => (a.x - o.x) * (b.z - o.z) - (a.z - o.z) * (b.x - o.x)
  const half = (list: readonly Flat[]) => { const out: Flat[] = []; for (const p of list) { while (out.length > 1 && turn(out.at(-2) ?? p, out.at(-1) ?? p, p) <= 0) out.pop(); out.push(p) } return out.slice(0, -1) }
  return [...half(points), ...half([...points].reverse())]
}
