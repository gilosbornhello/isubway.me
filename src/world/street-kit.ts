import { AddEquation, CustomBlending, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, BufferAttribute, Mesh, OneFactor, OneMinusSrcAlphaFactor, ZeroFactor, type Material, type ShaderMaterial } from 'three'
import { FLAT, make, type CityUniforms } from './city-material.ts'
import { GROUND } from './city-ground.ts'
import { snowOn } from './snow.ts'
import { IS_LEFT } from './city-style.ts'

// 街上一切立着的东西都由两种零件拼成：可以收顶的方块和八棱的圆柱。几千个零件只画两次。
// 每个零件记着自己多远还看得清，远了自己慢慢收掉，所以走近时细节一样样长出来，不会整件跳变。

/** 每块面怎么画 */
export const FACE = { plain: 0, glass: 1, ribs: 2, rows: 3, film: 4, windows: 5, glow: 6, bars: 7, wheel: 8, stripes: 9, panel: 10, signal: 11, tail: 12, slats: 13 } as const
export type Face = (typeof FACE)[keyof typeof FACE]
/** 小于 8 的颜色是这一份东西自己的第几种颜色，其余是 0xrrggbb */
export type Ink = number
export interface Part {
  readonly isDrum: boolean
  /** 圆柱的轴朝哪：竖着，还是横着（朝左右） */
  readonly isUpright: boolean
  /** 中心 x、底 y、中心 z，三边大小 */
  readonly x: number; readonly y: number; readonly z: number
  readonly long: number; readonly high: number; readonly wide: number
  readonly front: number; readonly back: number; readonly side: number
  readonly ink: Ink
  readonly face: Face
  readonly seenM: number
}
export interface PartLook { readonly face?: Face; readonly front?: number; readonly back?: number; readonly side?: number; readonly seenM?: number }
const PER_M = 195, SEEN = { least: 34, most: 780 } as const
const seenOf = (a: number, b: number, c: number): number => { const [, middle = 0, big = 0] = [a, b, c].sort((p, q) => p - q); return Math.max(SEEN.least, Math.min(SEEN.most, Math.sqrt(middle * big) * PER_M)) }
/** 方块：x 前后、y 高低、z 左右各从多少到多少。front、back、side 是顶上收进多少 */
export const box = (x: readonly [number, number], y: readonly [number, number], z: readonly [number, number], ink: Ink, { face = FACE.plain, front = 0, back = 0, side = 0, seenM }: PartLook = {}): Part => {
  const long = x[1] - x[0], high = y[1] - y[0], wide = z[1] - z[0]
  return { isDrum: false, isUpright: true, x: (x[0] + x[1]) / 2, y: y[0], z: (z[0] + z[1]) / 2, long, high, wide, front, back, side, ink, face, seenM: seenM ?? seenOf(long, high, wide) }
}
/** 竖着的圆柱，side 是顶上收多少 */
export const post = (x: number, z: number, radiusM: number, y: readonly [number, number], ink: Ink, { face = FACE.plain, side = 0, seenM }: PartLook = {}): Part =>
  ({ isDrum: true, isUpright: true, x, y: y[0], z, long: radiusM * 2, high: y[1] - y[0], wide: radiusM * 2, front: 0, back: 0, side, ink, face, seenM: seenM ?? seenOf(radiusM * 2, y[1] - y[0], radiusM * 2) })
/** 横着的圆柱：轮子 */
export const wheel = (x: number, z: number, radiusM: number, wideM: number, ink: Ink, seenM?: number): Part =>
  ({ isDrum: true, isUpright: false, x, y: 0, z, long: radiusM * 2, high: radiusM * 2, wide: wideM, front: 0, back: 0, side: 0, ink, face: FACE.wheel, seenM: seenM ?? radiusM * 2 * PER_M })
export const half = (wideM: number) => [-wideM / 2, wideM / 2] as const

export interface Pose { readonly x: number; readonly y: number; readonly z: number; readonly turnRad: number; readonly scale?: number; /** 这一份的几种颜色 */ readonly dyes?: readonly number[]; /** 轮子转了多少 */ readonly spinRad?: number; /** 左右对调着摆，见 city-streets.ts 的 turned */ readonly isTurned?: boolean }

/** 一件东西连零件一共多高、前后左右各伸出多少 */
export const spanOf = (parts: readonly Part[]): readonly [highM: number, longM: number, wideM: number] => parts.reduce<readonly [number, number, number]>(([high, long, wide], p) => [Math.max(high, p.y + p.high), Math.max(long, Math.abs(p.x) + p.long / 2), Math.max(wide, Math.abs(p.z) + p.wide / 2)], [0, 0, 0])
/** 列车上方剖开的范围碰不碰得到这一件：高过剖切面，又有一角或腰上一点在里面。碰到的整件不画，不切成半件。范围和 city-material.ts 的 openCover 同一种算法 */
export function isCutThrough({ cover: { value: line }, coverM: { value: open } }: Pick<CityUniforms, 'cover' | 'coverM'>, { x, y, z, turnRad }: Pose, [highM, longM, wideM]: readonly [number, number, number], spareM = 0): boolean {
  if (open.y <= 0 || y + highM <= open.x) return false
  const c = Math.cos(turnRad), s = Math.sin(turnRad)
  return [longM, 0, -longM].some((a) => [wideM, -wideM].some((b) => line.some((q, i) => {
    const p = line[i - 1] ?? q, dx = q.x - p.x, dz = q.y - p.y, ax = x + a * c - b * s - p.x, az = z + a * s + b * c - p.y, t = Math.max(0, Math.min(1, (ax * dx + az * dz) / Math.max(1e-4, dx * dx + dz * dz)))
    return Math.hypot(ax - dx * t, az - dz * t) < open.y + spareM
  })))
}

/** 各零件的可见距离统一打的折，街道层的三角形超了就动它 */
const SPARE = 0.92
const STRIDE = 16
/** 圆的东西比这近才画成圆的 */
const ROUND_M = 42
/** 一种零件的一批，每份十六个数 */
class Bin {
  data = new Float32Array(STRIDE * 256)
  count = 0
  add(x: number, y: number, z: number, turnRad: number, long: number, high: number, wide: number, pitchRad: number, front: number, back: number, side: number, face: number, ink: number, seenM: number): void {
    if ((this.count + 1) * STRIDE > this.data.length) { const more = new Float32Array(this.data.length * 2); more.set(this.data); this.data = more }
    const { data } = this, at = this.count++ * STRIDE
    data[at] = x; data[at + 1] = y; data[at + 2] = z; data[at + 3] = turnRad; data[at + 4] = long; data[at + 5] = high; data[at + 6] = wide; data[at + 7] = pitchRad
    data[at + 8] = front; data[at + 9] = back; data[at + 10] = side; data[at + 11] = face; data[at + 12] = (ink >> 16 & 255) / 255; data[at + 13] = (ink >> 8 & 255) / 255; data[at + 14] = (ink & 255) / 255; data[at + 15] = seenM
  }
}
export class Kit {
  readonly boxes = new Bin()
  readonly drums = new Bin()
  clear(): void { this.boxes.count = this.drums.count = 0 }
  /** 摆一件东西。比 awayM 还近才看得清的零件不放 */
  place(parts: readonly Part[], { x, y, z, turnRad, scale = 1, dyes = [], spinRad = 0, isTurned = false }: Pose, awayM = 0): void {
    const c = Math.cos(turnRad), s = Math.sin(turnRad)
    for (const p of parts) {
      const seenM = p.seenM * SPARE
      if (seenM < awayM) continue
      const right = p.x * scale, down = p.z * (isTurned ? -scale : scale), ink = p.ink < 8 ? dyes[p.ink] ?? 0xffffff : p.ink
      if (p.isDrum && awayM > (p.isUpright ? ROUND_M : ROUND_M * 1.5)) {
        // 远了看不出圆，换成方块，省掉三分之二的三角形
        this.boxes.add(x + right * c - down * s, y + (p.y + p.high * (p.isUpright ? 0 : 0.06)) * scale, z + right * s + down * c, turnRad, p.long * 0.88 * scale, p.high * 0.94 * scale, p.wide * (p.isUpright ? 0.88 : 1) * scale, 0, p.side * scale, p.side * scale, p.side * scale, p.face === FACE.wheel ? FACE.plain : p.face, p.face === FACE.wheel ? 0x303335 : ink, seenM)
        continue
      }
      const bin = p.isDrum ? this.drums : this.boxes
      bin.add(x + right * c - down * s, y + p.y * scale, z + right * s + down * c, turnRad, p.long * scale, p.high * scale, p.wide * scale, p.face === FACE.wheel ? spinRad : 0, p.isDrum ? (p.isUpright ? 1 : 0) : p.front * scale, p.back * scale, p.side * scale, p.face, ink, seenM)
    }
  }
}

/** 单位方块没有底面；圆柱八棱，轴朝 z，着色器按需要立起来 */
function unit(isDrum: boolean): { readonly position: number[]; readonly normal: number[]; readonly index: number[] } {
  const position: number[] = [], normal: number[] = [], index: number[] = []
  const face = (n: readonly number[], corners: readonly (readonly number[])[]) => { const first = position.length / 3; for (const p of corners) { position.push(...p); normal.push(...n) } for (let i = 2; i < corners.length; i++) index.push(first, first + i - 1, first + i) }
  const h = 0.5
  if (!isDrum) {
    face([0, 0, 1], [[-h, 0, h], [h, 0, h], [h, 1, h], [-h, 1, h]]); face([1, 0, 0], [[h, 0, h], [h, 0, -h], [h, 1, -h], [h, 1, h]])
    face([0, 0, -1], [[h, 0, -h], [-h, 0, -h], [-h, 1, -h], [h, 1, -h]]); face([-1, 0, 0], [[-h, 0, -h], [-h, 0, h], [-h, 1, h], [-h, 1, -h]]); face([0, 1, 0], [[-h, 1, h], [h, 1, h], [h, 1, -h], [-h, 1, -h]])
    return { position, normal, index }
  }
  const ring = Array.from({ length: 8 }, (_, i) => [Math.cos(i * Math.PI / 4 + 0.39) / 2, Math.sin(i * Math.PI / 4 + 0.39) / 2] as const)
  ring.forEach(([ax, ay], i) => { const [bx, by] = ring[(i + 1) % 8] ?? [0, 0], n = [ax + bx, ay + by], long = Math.hypot(ax + bx, ay + by); face([(n[0] ?? 0) / long, (n[1] ?? 0) / long, 0], [[ax, ay, h], [ax, ay, -h], [bx, by, -h], [bx, by, h]]) })
  face([0, 0, 1], ring.map(([x, y]) => [x, y, h])); face([0, 0, -1], [...ring].reverse().map(([x, y]) => [x, y, -h]))
  return { position, normal, index }
}

export const kitMaterial = (uniforms: CityUniforms, isDrum: boolean): ShaderMaterial => make(uniforms, `
  attribute vec4 at; attribute vec4 size; attribute vec4 form; attribute vec4 dye;
  varying vec3 vNormal; varying vec3 vLocal; varying vec3 vSize; varying vec3 vDye; varying float vFace; varying float vSpin;
  void main() {
    float awayM = distance(eyeAt, at.xyz), grown = 1.0 - smoothstep(dye.w * 0.8, dye.w, awayM);
    // 剖口揭开时，压在上面的收起来
    if (at.y < 1.0) grown *= smoothstep(0.0, 3.0, slotGap(at.xz, 12.0) - 2.0);
    vec3 local, n = normal; vFace = form.w; vSpin = size.w;
    ${isDrum ? `
    if (form.x > 0.5) { // 竖着：轴从 z 转到 y
      float slim = 1.0 - (position.z + 0.5) * form.z / max(size.x * 0.5, 0.001);
      local = vec3(position.x * size.x * slim, (position.z + 0.5) * size.y, -position.y * size.z * slim); n = vec3(normal.x, normal.z, -normal.y);
    } else local = vec3(position.x * size.x, (position.y + 0.5) * size.y, position.z * size.z);
    vLocal = form.x > 0.5 ? local : vec3(position.xy * 2.0, position.z);` : `
    local = position * size.xyz;
    local.x -= position.y * (position.x > 0.0 ? form.x : -form.y); local.z -= position.y * sign(position.z) * form.z;
    n = normalize(abs(normal.x) > 0.5 ? vec3(normal.x * size.y, normal.x > 0.0 ? form.x : form.y, 0.0) : abs(normal.z) > 0.5 ? vec3(0.0, form.z, normal.z * size.y) : normal);
    vLocal = vec3(position.x * size.x, local.y, position.z * size.z);
    float pc = cos(size.w), ps = sin(size.w);
    local.xy = vec2(local.x * pc - local.y * ps, local.x * ps + local.y * pc); n.xy = vec2(n.x * pc - n.y * ps, n.x * ps + n.y * pc);`}
    local *= grown; vSize = size.xyz; vDye = dye.rgb;
    float c = cos(at.w), s = sin(at.w);
    vNormal = vec3(n.x * c - n.z * s, n.y, n.x * s + n.z * c);
    put(grown < 0.01 ? vec3(at.x, -9.0, at.z) : vec3(at.x + local.x * c - local.z * s, at.y + local.y, at.z + local.x * s + local.z * c));
  }`, `
  varying vec3 vNormal; varying vec3 vLocal; varying vec3 vSize; varying vec3 vDye; varying float vFace; varying float vSpin;
  ${GROUND}
  bool is(float kind) { return abs(vFace - kind) < 0.25; }
  void main() {
    vec3 n = normalize(vNormal), c = vDye, own = vec3(0.0); float foot = max(length(dFdx(vLocal)), length(dFdy(vLocal))), u = vSize.x > vSize.z ? vLocal.x : vLocal.z;
    bool isTop = n.y > 0.75;
    if (is(${FACE.glass}.0) || is(${FACE.windows}.0)) {
      // 玻璃映着天；里面看得见司机的轮廓
      vec3 ray = normalize(vAt - eyeAt), back = reflect(ray, n); float rim = pow(1.0 - max(dot(-ray, n), 0.0), 3.0);
      vec3 pane = mix(vec3(0.13, 0.17, 0.2), horizon * mix(0.55, 0.9, max(back.y, 0.0)), 0.18 + 0.5 * rim);
      if (is(${FACE.glass}.0)) {
        vec2 seat = vec2(vLocal.x - vSize.x * 0.12, vLocal.z ${IS_LEFT ? '-' : '+'} vSize.z * 0.24); float headM = vSize.y * 0.62;
        float man = smoothstep(0.03 + foot, 0.0, length(vec2(abs(vNormal.y) > 0.9 ? 9.0 : (vSize.x > 1.0 && abs(vLocal.z) > vSize.z * 0.36 ? seat.x : seat.y), vLocal.y - headM)) - 0.13);
        pane = mix(pane, vec3(0.07, 0.08, 0.09), man * 0.8 * clear(0.5, foot));
      } else {
        float post = abs(fract(u / 1.42) - 0.5), rail = step(vSize.y - 0.1, vLocal.y) + step(vLocal.y, 0.06);
        pane = mix(pane, vDye, max(smoothstep(0.445, 0.455, post), min(rail, 1.0)) * clear(0.5, foot));
        own += vec3(1.0, 0.94, 0.8) * 0.42 * night * step(post, 0.44);
      }
      c = isTop && is(${FACE.windows}.0) ? vDye : pane;
    }
    if (is(${FACE.ribs}.0)) c *= 1.0 - 0.16 * step(0.5, fract(u / 0.4)) * clear(0.4, foot);
    if (is(${FACE.rows}.0)) { float wave = 0.5 + 0.5 * sin(vLocal.z * 3.4 + noise(vAt.xz / 3.0) * 1.2); c = mix(vec3(0.56, 0.49, 0.38), c * (0.9 + 0.2 * noise(vAt.xz / 0.7) * clear(0.7, foot)), mix(0.8, smoothstep(0.12, 0.42, wave), clear(3.0, foot))); }
    if (is(${FACE.film}.0)) c *= mix(0.94, mix(0.84, 1.03, smoothstep(0.05, 0.1, abs(fract(vLocal.z / 1.2) - 0.5))), clear(1.2, foot));
    if (is(${FACE.bars}.0)) {
      // 栏杆：上下两道横杆，中间一根根竖的，空的地方看得穿
      float bar = abs(fract(u / 0.16) - 0.5) * 0.16, frame = min(min(vLocal.y - 0.1, vSize.y - vLocal.y), 0.06), post = 0.03 - abs(fract(u / 2.4) - 0.5) * 2.4;
      if (clear(0.16, foot) > 0.5 ? frame > 0.045 && bar > 0.016 && post < 0.0 : frame > 0.045 && fract(gl_FragCoord.x * 0.5 + gl_FragCoord.y * 0.25) > 0.42) discard;
      if (vLocal.y < 0.1 && post < 0.0) discard;
    }
    if (is(${FACE.wheel}.0)) {
      float r = length(vLocal.xy), a = atan(vLocal.y, vLocal.x) + vSpin; bool isDisc = abs(vLocal.z) > 0.49;
      float spoke = smoothstep(0.2, 0.32, abs(fract(a * 5.0 / 6.2832) - 0.5) * 2.0);
      c = isDisc && r < 0.68 ? mix(vDye * 0.35, vDye, max(spoke, step(r, 0.2)) * clear(0.6, foot) + 0.6 * (1.0 - clear(0.6, foot))) : vec3(0.115, 0.118, 0.122);
    }
    if (is(${FACE.stripes}.0)) c = mix(c, vec3(0.93, 0.92, 0.88), step(0.5, fract((u + vLocal.y) / 0.5)) * clear(0.5, foot) + 0.5 * (1.0 - clear(0.5, foot)));
    if (is(${FACE.panel}.0)) c *= 1.0 - 0.13 * max(step(0.97, fract(u / 1.1)), step(0.9, vLocal.y / vSize.y)) * clear(1.1, foot);
    if (is(${FACE.slats}.0)) { float slat = fract((isTop ? vLocal.z : vLocal.y) / 0.11); c *= 1.0 - 0.42 * smoothstep(0.78, 0.86, slat) * clear(0.11, foot); }
    ${snowOn('step(0.75, n.y) * step(1.2, vSize.x * vSize.z) * 0.85') /* 车顶、棚顶；人和小件不盖 */}
    vec3 shade = lit(c, n);
    if (is(${FACE.glow}.0)) { shade = mix(shade, vec3(1.0, 0.95, 0.82), 0.35); own += vDye * night * 1.1; }
    if (is(${FACE.tail}.0)) own += vDye * night * 0.5;
    if (is(${FACE.signal}.0)) { shade = vDye; own += vDye * 0.95 * night; }
    gl_FragColor = vec4(haze(shade) + own * (1.0 - smoothstep(hazeM.x, hazeM.y, length(vSeen))), 1.0);
  }`, { side: 2 })

/** 两张网格：方块和圆柱 */
export function createKitLayer(boxMaterial: Material, drumMaterial: Material) {
  const slots = [false, true].map((isDrum) => {
    const { position, normal, index } = unit(isDrum), geometry = new InstancedBufferGeometry(), mesh = new Mesh(geometry, isDrum ? drumMaterial : boxMaterial), names = ['at', 'size', 'form', 'dye'] as const
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(position), 3)).setAttribute('normal', new BufferAttribute(new Float32Array(normal), 3)).setIndex(index)
    geometry.instanceCount = 0
    mesh.frustumCulled = mesh.matrixAutoUpdate = false
    let room = 0, own: InstancedBufferAttribute[] = []
    return {
      mesh,
      fill({ data, count }: Bin): void {
        if (count > room) {
          room = Math.ceil(count * 1.4) + 32
          // 显卡里的缓冲不能变长，不够时换一份大的
          geometry.dispose()
          own = names.map((name) => { const a = new InstancedBufferAttribute(new Float32Array(room * 4), 4).setUsage(DynamicDrawUsage); geometry.setAttribute(name, a); return a })
        }
        own.forEach((attribute, k) => {
          const { array } = attribute
          for (let i = 0; i < count; i++) for (let j = 0; j < 4; j++) array[i * 4 + j] = data[i * STRIDE + k * 4 + j] ?? 0
          attribute.clearUpdateRanges()
          attribute.addUpdateRange(0, count * 4)
          attribute.needsUpdate = true
        })
        geometry.instanceCount = count
        mesh.visible = count > 0
      },
      dispose: () => { geometry.dispose() },
    }
  })
  return {
    meshes: slots.map(({ mesh }) => mesh),
    fill(kit: Kit): void { slots[0]?.fill(kit.boxes); slots[1]?.fill(kit.drums) },
    show(isShown: boolean): void { for (const { mesh } of slots) mesh.visible = isShown && (mesh.geometry as InstancedBufferGeometry).instanceCount > 0 },
    dispose(): void { for (const slot of slots) slot.dispose() },
  }
}

// ---- 贴地的影子和灯光 ----

/** 影子把地压暗，灯光把地照亮，一次画完：颜色先乘好，透明度只管压暗多少 */
const poolMaterial = (uniforms: CityUniforms): ShaderMaterial => make(uniforms, `
  attribute vec4 at; attribute vec4 size; varying vec2 vPlan; varying vec4 vTint;
  void main() { float c = cos(at.w), s = sin(at.w); vec2 p = position.xz * size.xy; vPlan = position.xz * 2.0; vTint = size; put(at.y < 1.0 && slotGap(at.xz, 12.0) < 3.5 ? vec3(at.x, -9.0, at.z) : vec3(at.x + p.x * c - p.y * s, at.y, at.z + p.x * s + p.y * c)); }`, `
  varying vec2 vPlan; varying vec4 vTint;
  void main() {
    openSlot();
    float t = 1.0 - smoothstep(hazeM.x, hazeM.y, length(vSeen)), edge = vTint.z > 0.5 ? smoothstep(1.0, 0.0, length(vPlan * vec2(1.0, 1.0)) ) : (1.0 - smoothstep(0.55, 1.0, abs(vPlan.x))) * (1.0 - smoothstep(0.4, 1.0, abs(vPlan.y)));
    if (vTint.z > 1.5) edge = smoothstep(-1.0, -0.8, vPlan.x) * pow(max(0.0, 0.5 - vPlan.x * 0.5), 1.4) * (1.0 - smoothstep(0.25 + 0.35 * (vPlan.x + 1.0) * 0.5, 0.6 + 0.4 * (vPlan.x + 1.0) * 0.5, abs(vPlan.y)));
    vec3 warm = vTint.z > 2.5 ? vec3(1.0, 0.16, 0.1) : vec3(1.0, 0.9, 0.7);
    gl_FragColor = vTint.z > 0.5 ? vec4(warm * edge * vTint.w * t, 0.0) : vec4(0.0, 0.0, 0.0, edge * vTint.w * t);
  }`, { ...FLAT, blending: CustomBlending, blendEquation: AddEquation, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor, blendSrcAlpha: ZeroFactor, blendDstAlpha: OneFactor })
export const POOL = { shade: 0, glow: 1, beam: 2, red: 3 } as const
export function createPools(uniforms: CityUniforms) {
  const MOST = 900, at = new InstancedBufferAttribute(new Float32Array(MOST * 4), 4).setUsage(DynamicDrawUsage), size = new InstancedBufferAttribute(new Float32Array(MOST * 4), 4).setUsage(DynamicDrawUsage), geometry = new InstancedBufferGeometry(), material = poolMaterial(uniforms), mesh = new Mesh(geometry, material)
  geometry.setAttribute('position', new BufferAttribute(new Float32Array([-0.5, 0, 0.5, 0.5, 0, 0.5, 0.5, 0, -0.5, -0.5, 0, -0.5]), 3)).setAttribute('at', at).setAttribute('size', size).setIndex([0, 1, 2, 0, 2, 3])
  mesh.frustumCulled = mesh.matrixAutoUpdate = false
  let count = 0
  return {
    mesh,
    clear(): void { count = 0 },
    add(x: number, y: number, z: number, turnRad: number, longM: number, wideM: number, kind: number, strength: number): void { if (count < MOST) { at.setXYZW(count, x, y, z, turnRad); size.setXYZW(count++, longM, wideM, kind, strength) } },
    done(): void { geometry.instanceCount = count; mesh.visible = count > 0; for (const a of [at, size]) { a.clearUpdateRanges(); a.addUpdateRange(0, count * 4); a.needsUpdate = true } },
    dispose(): void { geometry.dispose(); material.dispose() },
  }
}
