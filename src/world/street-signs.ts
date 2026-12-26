import { BufferAttribute, CanvasTexture, DoubleSide, DynamicDrawUsage, LinearFilter, LinearMipmapLinearFilter, Mesh, BufferGeometry } from 'three'
import type { Flat } from './city-geometry.ts'
import { make, type CityUniforms } from './city-material.ts'
import type { Plate } from './street-furnish.ts'
import { HERE } from './city-style.ts'

// 路名牌：蓝底白字，路名来自资料，样子是通用的。所有牌子共用一张在浏览器里画的小图。

const WIDE = 1024, HIGH = 512, COLS = 8, ROWS = 16, CELL = [WIDE / COLS, HIGH / ROWS] as const, MOST = 420
const PLATE_M = { long: 1.5, high: 0.375 } as const
const FONT = '"PingFang SC","Microsoft YaHei","Noto Sans CJK SC",sans-serif'

export function createSigns(uniforms: CityUniforms) {
  const geometry = new BufferGeometry(), at = new BufferAttribute(new Float32Array(MOST * 12), 3).setUsage(DynamicDrawUsage), uv = new BufferAttribute(new Float32Array(MOST * 8), 2).setUsage(DynamicDrawUsage)
  geometry.setAttribute('position', at).setAttribute('spot', uv).setIndex(Array.from({ length: MOST }, (_, i) => [0, 1, 2, 0, 2, 3].map((k) => i * 4 + k)).flat())
  const picture = { value: null as CanvasTexture | null }
  const material = make(uniforms, 'attribute vec2 spot; varying vec2 vSpot; void main() { vSpot = spot; put(slotGap(position.xz, 12.0) < 2.0 ? vec3(position.x, -9.0, position.z) : position); }', `
    varying vec2 vSpot; uniform sampler2D picture;
    void main() { vec3 c = texture2D(picture, vSpot).rgb; gl_FragColor = vec4(haze(c * mix(1.0, 2.3, night)), 1.0); }`, { side: DoubleSide }, { picture })
  const mesh = new Mesh(geometry, material)
  mesh.frustumCulled = mesh.matrixAutoUpdate = mesh.visible = false
  let pen: CanvasRenderingContext2D | null = null
  /** 名字画在第几格 */
  let cells = new Map<string, number>(), count = 0
  function paint(names: readonly string[]): void {
    if (names.every((name) => cells.has(name))) return
    if (!pen) {
      const canvas = document.createElement('canvas')
      canvas.width = WIDE
      canvas.height = HIGH
      pen = canvas.getContext('2d')
      picture.value = new CanvasTexture(canvas)
      Object.assign(picture.value, { magFilter: LinearFilter, minFilter: LinearMipmapLinearFilter, anisotropy: 4 })
    }
    if (!pen || !picture.value) return
    const [w, h] = CELL, own = HERE?.plates
    cells = new Map(names.map((name, i) => [name, i]))
    pen.textAlign = 'center'
    pen.textBaseline = 'middle'
    for (const [name, i] of cells) {
      const x = i % COLS * w, y = Math.floor(i / COLS) * h
      pen.fillStyle = own?.ground ?? '#2f5f93'
      pen.fillRect(x, y, w, h)
      pen.strokeStyle = pen.fillStyle = own?.ink ?? '#f4f4f0'
      pen.lineWidth = 1.5
      pen.strokeRect(x + 3, y + 3, w - 6, h - 6)
      pen.font = own?.font ?? `600 20px ${FONT}`
      pen.fillText((own?.short ?? []).reduce((all, [from, to]) => all.replace(new RegExp(from), to), name), x + w / 2, y + h / 2 + 1, w - 14)
    }
    picture.value.needsUpdate = true
  }
  /** 换了一批还没挂的。路名看不见时（拉远了，或坐在地下的驾驶室里）不画，等看得见再画 */
  let waiting: { readonly plates: readonly Plate[]; readonly from: Flat } | null = null
  function hang({ plates, from }: NonNullable<typeof waiting>): void {
    count = 0
    if (typeof document !== 'undefined' && plates.length > 0) {
      const near = [...plates].sort((p, q) => Math.hypot(p.x - from.x, p.z - from.z) - Math.hypot(q.x - from.x, q.z - from.z)).slice(0, MOST), names = [...new Set(near.map(({ name }) => name))].slice(0, COLS * ROWS)
      paint(names)
      for (const { x, y, z, turnRad, name } of near) {
        const cell = cells.get(name)
        if (cell === undefined) continue
        // 牌子朝它指的那条路伸出去，两面各一张，字都是正的
        for (const side of [1, -1]) {
          if (count >= MOST) break
          const c = Math.cos(turnRad), s = Math.sin(turnRad), u = cell % COLS / COLS, v = 1 - Math.floor(cell / COLS) / ROWS, off = side * 0.02
          for (const [k, [along, up]] of ([[0, 0], [1, 0], [1, 1], [0, 1]] as const).entries()) {
            const m = 0.06 + along * PLATE_M.long, i = count * 4 + k
            at.setXYZ(i, x + c * m - s * off, y + up * PLATE_M.high, z + s * m + c * off)
            uv.setXY(i, u + (side === 1 ? along : 1 - along) / COLS, v - (1 - up) / ROWS)
          }
          count++
        }
      }
      at.needsUpdate = uv.needsUpdate = true
    }
    geometry.setDrawRange(0, count * 6)
  }
  return {
    mesh,
    /** 离 from 近的先挂，挂满为止 */
    fill(plates: readonly Plate[], from: Flat): void { waiting = { plates, from } },
    show(isShown: boolean): void {
      if (isShown && waiting) { hang(waiting); waiting = null }
      mesh.visible = isShown && count > 0
    },
    dispose(): void { geometry.dispose(); material.dispose(); picture.value?.dispose(); pen = null },
  }
}
