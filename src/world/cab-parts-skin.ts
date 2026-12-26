import { DataTexture, LinearFilter, LinearMipmapLinearFilter, MeshStandardMaterial, RepeatWrapping, type Material } from 'three'
import { scatter } from './materials.ts'

// 塑料面的细颗粒、深浅不匀和几道划痕。近看有，远了由多级贴图抹平，不会花。

const PX = 512, TILE_M = 0.42
const wrap = (n: number, size: number): number => ((n % size) + size) % size
/** 接得上边的平滑杂纹，0 至 1 */
function mottle(x: number, y: number, cells: number, seed: number): number {
  const u = x / PX * cells, v = y / PX * cells, i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, s = a * a * (3 - 2 * a), t = b * b * (3 - 2 * b)
  const at = (p: number, q: number): number => scatter(wrap(p, cells), wrap(q, cells), seed)
  return (at(i, j) * (1 - s) + at(i + 1, j) * s) * (1 - t) + (at(i, j + 1) * (1 - s) + at(i + 1, j + 1) * s) * t
}
/** 一张图两用：乘在颜色上，也乘在粗糙度上。暗一点的地方是手磨光的，所以又暗又亮滑 */
export function bakeSkin(): Uint8Array {
  const data = new Uint8Array(PX * PX * 4)
  for (let y = 0; y < PX; y++) for (let x = 0; x < PX; x++) {
    const grain = scatter(x >> 1, y >> 1, 307), broad = mottle(x, y, 7, 311) * 0.6 + mottle(x, y, 23, 313) * 0.4
    data.fill(Math.round(255 * (0.74 + 0.1 * grain + 0.13 * broad)), (y * PX + x) * 4, (y * PX + x) * 4 + 4)
  }
  // 划痕：短、浅，方向大致相同
  for (let k = 0; k < 26; k++) {
    const turn = 0.5 + (scatter(k, 1, 317) - 0.5) * 1.5, longPx = 14 + 60 * scatter(k, 2, 317) ** 2, x0 = scatter(k, 3, 317) * PX, y0 = scatter(k, 4, 317) * PX
    for (let i = 0; i < longPx; i++) {
      const at = (wrap(Math.floor(y0 + Math.sin(turn) * i), PX) * PX + wrap(Math.floor(x0 + Math.cos(turn) * i), PX)) * 4, add = 46 * Math.sin(i / longPx * Math.PI)
      for (let c = 0; c < 3; c++) data[at + c] = Math.min(255, (data[at + c] ?? 0) + add)
    }
  }
  return data
}

/** 给塑料面铺上。返回的要自己放掉 */
export function applySkin(plastic: Material): { dispose(): void } {
  const texture = new DataTexture(bakeSkin(), PX, PX)
  texture.wrapS = texture.wrapT = RepeatWrapping
  texture.repeat.set(1 / TILE_M, 1 / TILE_M) // 零件的贴图坐标以 m 计
  texture.magFilter = LinearFilter
  texture.minFilter = LinearMipmapLinearFilter
  texture.generateMipmaps = true
  texture.anisotropy = 8
  texture.needsUpdate = true
  if (plastic instanceof MeshStandardMaterial) {
    plastic.map = plastic.roughnessMap = texture
    plastic.color.setScalar(1.13) // 贴图的平均不到 1，补回来，整体深浅不变
    plastic.roughness = 0.62
  }
  return texture
}
