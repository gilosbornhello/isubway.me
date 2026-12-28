import type { BufferAttribute, Material, Mesh, Sphere } from 'three'
import type { Section } from './frame.ts'
import { createSurfaceMesh, type Pen } from './track-mesh.ts'

/** 跟着车往前挪的一块网格。备着两份顶点：一份画着，另一份分到几十帧里先填好，到了地方整份换上。显存还是一份 */
export interface RollingMesh {
  readonly mesh: Mesh
  /** 备用的那一份从头填起 */
  begin(): Pen
  /** 把填好的一份换上来。顶点相对 origin 存放；bounds 用来判断在不在画面里 */
  swap(origin: Section, bounds: Sphere): void
  /** 只换原点，画的还是这一份 */
  move(origin: Section, bounds: Sphere): void
  dispose(): void
}

export function createRollingMesh(capacity: number, material: Material): RollingMesh {
  const surface = createSurfaceMesh(capacity, material), { mesh } = surface, { geometry } = mesh, own = (name: string): BufferAttribute => geometry.getAttribute(name) as BufferAttribute // createSurfaceMesh 建的都是整块的
  const position = own('position'), looks = ['normal', 'uv', 'uv1', 'color', 'finish', 'chainM'].map(own)
  const sheet = () => ({ at: new Float64Array(capacity * 12), looks: looks.map(({ array }) => new Float32Array(array.length)), count: 0 })
  let front = sheet(), spare = sheet()
  mesh.visible = false
  const send = (buffer: BufferAttribute): void => {
    buffer.clearUpdateRanges()
    buffer.addUpdateRange(0, front.count * 4 * buffer.itemSize) // 没用到的后半截不必传
    buffer.needsUpdate = true
  }
  /** 先按双精度减掉原点再存，和直接画出来的一位不差 */
  function move(origin: Section, bounds: Sphere): void {
    const { array } = position, { at } = front
    for (let i = 0, n = front.count * 12; i < n; i += 3) {
      array[i] = (at[i] ?? 0) - origin.x
      array[i + 1] = (at[i + 1] ?? 0) - origin.y
      array[i + 2] = (at[i + 2] ?? 0) - origin.z
    }
    send(position)
    geometry.boundingSphere = bounds
  }
  return {
    mesh, move,
    begin() {
      const { at, looks: [normal, uv, uv1, color, quality, chainM] } = spare, own = spare
      own.count = 0
      if (!normal || !uv || !uv1 || !color || !quality || !chainM) throw new Error('顶点少了一样')
      return (a, b, c, d, { color: { r, g, b: blue }, roughness, metalness, glow }) => {
        if (own.count >= capacity) throw new RangeError(`四边形超过容量 ${capacity}`)
        let i = own.count++ * 4
        for (const { m = 0, at: [x, y, z], normal: [nx, ny, nz], uv: [u, v], light: [lightU, lightV] } of [a, b, c, d]) {
          const two = i * 2, three = i * 3
          chainM[i] = m
          at[three] = x; at[three + 1] = y; at[three + 2] = z
          normal[three] = nx; normal[three + 1] = ny; normal[three + 2] = nz
          uv[two] = u; uv[two + 1] = v
          uv1[two] = lightU; uv1[two + 1] = lightV
          color[three] = r; color[three + 1] = g; color[three + 2] = blue
          quality[three] = roughness; quality[three + 1] = metalness; quality[three + 2] = glow
          i++
        }
      }
    },
    swap(origin, bounds) {
      [front, spare] = [spare, front]
      looks.forEach((buffer, i) => { const next = front.looks[i]; if (next) buffer.array = next; send(buffer) })
      move(origin, bounds)
      geometry.setDrawRange(0, front.count * 6)
      mesh.visible = front.count > 0
    },
    dispose: () => surface.dispose(),
  }
}
