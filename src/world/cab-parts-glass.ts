import { BufferAttribute, BufferGeometry, Color, DataTexture, LinearFilter, LinearMipmapLinearFilter, Mesh, MeshBasicMaterial } from 'three'
import type { CabRoom } from './cab.ts'
import { scatter } from './materials.ts'

// 玻璃边上积的灰、流下来的水痕，和很淡的一点反光。三块窗一次画完。
// 正前方看信号、限速牌、停车标的那一片是干净的，一点都不加。雨刮和雨水归 weather-rain.ts。

const SIZE = { width: 512, height: 128 } as const
const smooth = (from: number, to: number, x: number): number => { const t = Math.max(0, Math.min(1, (x - from) / (to - from))); return t * t * (3 - 2 * t) }
/** 平滑的杂纹，0 至 1 */
function haze(x: number, y: number, seed: number): number {
  const ix = Math.floor(x), iy = Math.floor(y), a = smooth(0, 1, x - ix), b = smooth(0, 1, y - iy)
  const row = (at: number): number => scatter(ix, at, seed) * (1 - a) + scatter(ix + 1, at, seed) * a
  return row(iy) * (1 - b) + row(iy + 1) * b
}

/** 干净的一片：横竖都从中间算起，占一半宽、七成高 */
export const CLEAR = { u: 0.27, v: 0.36 } as const
/** 一点上有多脏，0 至 1。u、v 从左下角起；widthM、heightM 是玻璃的大小 */
export function grimeAt(u: number, v: number, widthM: number, heightM: number): number {
  const x = u * widthM, y = v * heightM, edgeM = Math.min(x, widthM - x, y, heightM - y), cornerM = Math.hypot(Math.min(x, widthM - x), Math.min(y, heightM - y))
  const away = Math.max(smooth(CLEAR.u, 0.46, Math.abs(u - 0.5)), smooth(CLEAR.v, 0.47, Math.abs(v - 0.5)))
  if (away === 0) return 0
  const soft = haze(x * 9, y * 9, 211) * 0.6 + haze(x * 31, y * 31, 223) * 0.4
  const rimmed = (1 - smooth(0.004, 0.055 + 0.05 * soft, edgeM)) * (0.5 + 0.5 * soft), corner = (1 - smooth(0.03, 0.24, cornerM)) * soft * 0.6
  // 水从上往下淌，干了留下细细一道，越往下越淡
  const lane = Math.floor(x / 0.034), runs = scatter(lane, 5, 227) > 0.62 ? 1 - smooth(0.002, 0.0065, Math.abs(x / 0.034 - lane - 0.2 - 0.6 * scatter(lane, 7, 229)) * 0.034) : 0
  const streak = runs * smooth(1 - 0.5 * scatter(lane, 9, 233), 1, v) * 0.34
  // 两道斜的反光，只落在两边
  const slant = (u - 0.5) * widthM + (v - 0.5) * heightM * 0.45, sheen = 0.16 * (smooth(0, 0.05, 0.1 - Math.abs(Math.abs(slant) - 0.44 * widthM)) + 0.6 * smooth(0, 0.02, 0.03 - Math.abs(Math.abs(slant) - 0.36 * widthM)))
  return Math.min(1, away * (rimmed + corner + streak + sheen))
}

/** 贴图左半张给前窗，右半张给侧窗 */
function bakeGrime(front: readonly [number, number], side: readonly [number, number]): DataTexture {
  const { width, height } = SIZE, half = width / 2, data = new Uint8Array(width * height * 4)
  for (let row = 0; row < height; row++) for (let column = 0; column < width; column++) {
    const [w, h] = column < half ? front : side
    data.fill(Math.round(255 * grimeAt((column % half + 0.5) / half, (row + 0.5) / height, w, h)), (row * width + column) * 4, (row * width + column) * 4 + 4)
  }
  const texture = new DataTexture(data, width, height)
  texture.magFilter = LinearFilter
  texture.minFilter = LinearMipmapLinearFilter
  texture.generateMipmaps = true
  texture.anisotropy = 4
  texture.needsUpdate = true
  return texture
}

export interface Grime { readonly mesh: Mesh<BufferGeometry>; /** 天有多亮，0 夜里或洞里，1 露天白天 */ light(sky: number): void; dispose(): void }
/** 夜里不能白蒙蒙一圈，灰只剩这么亮 */
const DARK = 0.16
const OPACITY = 0.42

export function createGrime({ leftM, rightM, frontM, windshield: f, sideWindow: s }: CabRoom): Grime {
  const texture = bakeGrime([f.right - f.left, f.top - f.bottom], [s.back - s.front, s.top - s.bottom]), base = new Color(0xb9b7a8)
  const material = new MeshBasicMaterial({ color: base, alphaMap: texture, transparent: true, opacity: OPACITY, depthWrite: false, toneMapped: false })
  const at: number[] = [], uv: number[] = [], index: number[] = [], inset = 0.5 / SIZE.width
  const pane = (corners: readonly (readonly [number, number, number])[], isFront: boolean): void => {
    const from = at.length / 3, [u0, u1] = isFront ? [inset, 0.5 - inset] : [0.5 + inset, 1 - inset]
    corners.forEach((corner) => at.push(...corner))
    uv.push(u0, 0, u1, 0, u1, 1, u0, 1)
    index.push(from, from + 1, from + 2, from, from + 2, from + 3)
  }
  const z = frontM - 0.018
  pane([[f.left, f.bottom, z], [f.right, f.bottom, z], [f.right, f.top, z], [f.left, f.top, z]], true)
  pane([[leftM - 0.02, s.bottom, s.back], [leftM - 0.02, s.bottom, s.front], [leftM - 0.02, s.top, s.front], [leftM - 0.02, s.top, s.back]], false)
  pane([[rightM + 0.02, s.bottom, s.front], [rightM + 0.02, s.bottom, s.back], [rightM + 0.02, s.top, s.back], [rightM + 0.02, s.top, s.front]], false)
  const geometry = new BufferGeometry().setAttribute('position', new BufferAttribute(new Float32Array(at), 3)).setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2)).setIndex(index)
  const mesh = new Mesh<BufferGeometry>(geometry, material)
  mesh.name = 'grime'
  mesh.renderOrder = -1
  return {
    mesh,
    light(sky) { material.color.copy(base).multiplyScalar(DARK + (1 - DARK) * sky) },
    dispose() { texture.dispose(); material.dispose() },
  }
}
