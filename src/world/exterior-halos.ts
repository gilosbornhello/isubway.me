import { BufferAttribute, BufferGeometry, Mesh, ShaderMaterial, Vector3 } from 'three'
import type { CityUniforms } from './city-material.ts'
import { lampSpotOf, type ExteriorShape, type PlacedCar } from './exterior-train.ts'

// 车头两盏白灯、车尾两盏红灯的光晕：四块始终朝着镜头的软边圆斑，拉远了也认得出车往哪边开。不照亮别的东西。

/** 圆斑多大；再远也不小于几个像素；画的时候朝镜头挪近多少，圆斑才不会切进斜着的车头里。推定。灯在哪里问 exterior-train.ts */
const HALO = { radiusM: 0.62, leastPx: 8, nearerM: 0.5 } as const
const WHITE = [1, 0.97, 0.86] as const, RED = [0.95, 0.13, 0.08] as const

/** 一列车的头尾两节和它的灯在哪里 */
export interface HaloTrain { readonly front: PlacedCar; readonly rear: PlacedCar; readonly vehicle: Pick<ExteriorShape, 'front' | 'widthM'> }
export interface LampHalos {
  readonly mesh: Mesh
  /** 空的就是不画 */
  place(cars: readonly PlacedCar[]): void
  /** 几列车一起画，超过 most 的不要。glare 是正对着看时圆斑再放大几倍，leastPx 是再远也不小于几个像素 */
  placeAll(trains: readonly HaloTrain[], glare?: number, leastPx?: number): void
  dispose(): void
}

export function createLampHalos(uniforms: CityUniforms, vehicle: Pick<ExteriorShape, 'front' | 'widthM'>, most = 1): LampHalos {
  const count = most * 4, geometry = new BufferGeometry(), at = new BufferAttribute(new Float32Array(count * 4 * 3), 3), facing = new BufferAttribute(new Float32Array(count * 4 * 3), 3), corner = new Float32Array(count * 4 * 2), tint = new Float32Array(count * 4 * 3)
  for (let i = 0; i < count; i++) for (let k = 0; k < 4; k++) {
    corner.set([k === 1 || k === 2 ? 1 : -1, k > 1 ? 1 : -1], (i * 4 + k) * 2)
    tint.set(i % 4 < 2 ? WHITE : RED, (i * 4 + k) * 3)
  }
  for (const [name, buffer] of [['position', at], ['facing', facing], ['corner', new BufferAttribute(corner, 2)], ['tint', new BufferAttribute(tint, 3)]] as const) geometry.setAttribute(name, buffer)
  geometry.setIndex(Array.from({ length: count }, (_, i) => i).flatMap((i) => [0, 1, 2, 0, 2, 3].map((k) => i * 4 + k)))
  const material = new ShaderMaterial({
    uniforms: { ...uniforms, glare: { value: 0 }, leastPx: { value: HALO.leastPx } }, transparent: true, depthWrite: false,
    vertexShader: `
      attribute vec3 facing; attribute vec2 corner; attribute vec3 tint; uniform float pxPerRad; uniform float glare; uniform float leastPx;
      varying vec2 vCorner; varying vec3 vTint; varying float vShown;
      void main() {
        vec4 seen = modelViewMatrix * vec4(position, 1.0);
        float awayM = length(seen.xyz);
        // 正对着最亮，从侧面后面看不见
        float toward = dot(normalize(cameraPosition - (modelMatrix * vec4(position, 1.0)).xyz), facing);
        vShown = smoothstep(-0.05, 0.45, toward);
        vCorner = corner; vTint = tint;
        seen.xy += corner * max(${HALO.radiusM.toFixed(2)}, leastPx * awayM / pxPerRad) * (1.0 + glare * smoothstep(0.9, 1.0, toward) * step(0.9, tint.y));
        // 顺着视线挪，屏幕上的位置不变
        seen.xyz *= 1.0 - min(${HALO.nearerM.toFixed(2)} / awayM, 0.5);
        gl_Position = projectionMatrix * seen;
      }`,
    fragmentShader: `
      varying vec2 vCorner; varying vec3 vTint; varying float vShown;
      void main() {
        // 内芯要够大：六十米外从剖口上面看下去，单靠两盏灯自己也认得出，不借路上白车的光
        float r = length(vCorner), core = 1.0 - smoothstep(0.24, 0.46, r), rim = pow(max(0.0, 1.0 - r), 2.0);
        gl_FragColor = vec4(vTint, vShown * max(core, 0.62 * rim));
      }`,
  })
  const mesh = new Mesh(geometry, material), spot = new Vector3(), way = new Vector3()
  mesh.name = 'lamp-halos'
  mesh.frustumCulled = false
  mesh.visible = false
  mesh.renderOrder = 60 // 在不透明的和站台影子之后
  function placeAll(trains: readonly HaloTrain[], glare = 0, leastPx: number = HALO.leastPx): void {
    mesh.visible = trains.length > 0
    if (!mesh.visible) return
    material.uniforms.glare = { value: glare }
    material.uniforms.leastPx = { value: leastPx }
    geometry.setDrawRange(0, Math.min(most, trains.length) * 4 * 6)
    trains.slice(0, most).forEach(({ front, rear, vehicle: own }, n) => {
      const lamp = lampSpotOf(own)
      for (let i = 0; i < 4; i++) {
        const car = i < 2 ? front : rear, end = i < 2 ? -1 : 1
        spot.set(i % 2 ? lamp.lateralM : -lamp.lateralM, lamp.heightM, end * (car.lengthM / 2 + lamp.outM)).applyMatrix4(car.matrix)
        way.set(0, 0, end).transformDirection(car.matrix)
        for (let k = 0; k < 4; k++) { const to = (n * 4 + i) * 4 + k; at.setXYZ(to, spot.x, spot.y, spot.z); facing.setXYZ(to, way.x, way.y, way.z) }
      }
    })
    at.needsUpdate = facing.needsUpdate = true
  }
  return {
    mesh, placeAll,
    place(cars) {
      const front = cars[0], rear = cars.at(-1)
      placeAll(front && rear ? [{ front, rear, vehicle }] : [])
    },
    dispose() {
      geometry.dispose()
      material.dispose()
    },
  }
}
