import { InstancedBufferAttribute, InstancedMesh, Matrix4, MeshBasicMaterial, ShaderMaterial, type Object3D } from 'three'
import type { CityUniforms } from './city-material.ts'
import { buildFigure, buildShadow, FIGURES, STRIDE_M } from './crowd.ts'
import type { ExteriorPath } from './exterior-path.ts'
import type { ExteriorShape, PlacedCar } from './exterior-train.ts'
import type { Section } from './frame.ts'
import { metroPeopleAt, planMetroCrowd, visitAt, type MetroCrowd, type MetroPerson, type MetroVisit } from './metro-crowd.ts'
import { roomLevel } from './ride-light.ts'
import type { Hall } from './station-hall.ts'
import { layoutTrain } from './station.ts'

// 把站台上的人画出来：三种身形各一批实例，加一批脚下的影子。人在哪由 metro-crowd.ts 算，这里只摆。
// 身形沿用三站任务的，边数减少；走路、呼吸、转头在着色器里做，时刻停了就都停住。

/** 每种身形最多画几个，两座站一起算 */
export const PEOPLE_MOST = 120
const SIDES = 6
const PALETTES = 8
/** 镜头离车这么远，人只剩一两个像素 */
const SEEN_M = 420
/** 地下揭开顶以后，剖口以外的收起来；楼梯上露出剖面的也收起来 */
const CUT = { lidM: 6, lateral: 5.6, riseM: 0.9 } as const

/** 右侧车体是整面的，门洞只是车皮上的一块亮面，人走不进去。亮面在车皮外 0.024 m，门扇在 0.045 m */
const PANEL_M = 0.027, PRESSED_M = 0.014
/** 不用贴的人，面放到很远 */
const NO_WALL = [0, 0, -1e6] as const

/** 八套平常颜色，每套依次是肤、上衣、下装、鞋和头发、包。不是制服，也不对应任何人 */
const COLOURS = [
  [0xb98d72, 0x56626e, 0x32373e, 0x1f1d1d, 0x6b5f52], [0xc79c80, 0xa39a86, 0x474c54, 0x2a211d, 0x46525a], [0xa87a5f, 0x66786b, 0x574f46, 0x1a1a1a, 0x7a6f61], [0xd0a78c, 0xb9bdbe, 0x3a4459, 0x33271f, 0x5a5662],
  [0xc39a7e, 0x8a5a4c, 0x3c3a40, 0x211c1a, 0x4b5a4f], [0xb48a70, 0x4d6480, 0x8c8474, 0x1d1b1c, 0x3d3a3a], [0xcfa88d, 0xc4a86a, 0x4a5160, 0x3a2c22, 0x6a4f45], [0xad8167, 0x7c7390, 0x2e3238, 0x191818, 0x8a8272],
] as const
const glsl = (hex: number) => `vec3(${[hex >> 16, (hex >> 8) & 255, hex & 255].map((c) => (c / 255).toFixed(4)).join()})`

/** stance 是步子的相位、步幅、每人不同的数和配色，配色加 PALETTES 就是在地下站厅里；limb 是摆动方向、关节高度和是不是头 */
function createPaint(uniforms: CityUniforms): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { ...uniforms, timeS: { value: 0 }, inside: { value: 0 } },
    vertexShader: `
      attribute float slot; attribute vec3 limb; attribute vec4 stance; attribute vec3 wall; attribute vec3 shine;
      uniform float timeS;
      varying vec3 vColor; varying vec3 vNormal; varying float vAwayM; varying float vUnder; varying vec3 vShine;
      const vec3 COLOUR[${COLOURS.length * 5}] = vec3[](${COLOURS.flat().map(glsl).join()});
      mat2 turn(float angle) { float c = cos(angle), s = sin(angle); return mat2(c, s, -s, c); }
      void main() {
        float seed = stance.z * 6.2832, still = 1.0 - stance.y, high = clamp(position.y / 1.7, 0.0, 1.0);
        float swing = limb.x * (sin(stance.x) * stance.y * 0.38 + sin(timeS * 0.7 + seed) * 0.02);
        float look = limb.z * (1.0 - 0.7 * stance.y) * 0.45 * sin(timeS * 0.31 + seed) * sin(timeS * 0.17 + seed * 2.0);
        vec3 p = position, n = normal;
        n.yz = turn(swing) * n.yz; n.xz = turn(look) * n.xz;
        p.y -= limb.y; p.yz = turn(swing) * p.yz; p.y += limb.y; p.xz = turn(look) * p.xz;
        p.x += still * 0.014 * high * sin(timeS * 0.55 + seed);
        p.y -= 0.83 * (1.0 - cos(sin(stance.x) * stance.y * 0.38));
        vUnder = step(${(PALETTES - 0.5).toFixed(1)}, stance.w);
        vColor = COLOUR[int(stance.w - vUnder * ${PALETTES.toFixed(1)} + 0.5) * 5 + int(slot + 0.5)];
        vShine = shine; vNormal = mat3(modelMatrix) * mat3(instanceMatrix) * n;
        vec4 at = instanceMatrix * vec4(p, 1.0);
        // 过了右侧车皮的部分压成薄薄一层，留在亮面和门扇之间，前后次序不变
        float outM = dot(at.xz, wall.xy) - wall.z;
        if (outM < 0.0) at.xz += wall.xy * (${PRESSED_M.toFixed(3)} * exp(outM * 4.0) - outM);
        vec4 seen = modelViewMatrix * at; vAwayM = length(seen.xyz); gl_Position = projectionMatrix * seen;
      }`,
    // 露天按斜阳，站厅里按整片的灯，和旁边的站台一样
    fragmentShader: `
      uniform vec3 sun; uniform vec3 horizon; uniform vec2 hazeM; uniform float inside; uniform float night; uniform vec3 daylight; uniform float sunlight;
      varying vec3 vColor; varying vec3 vNormal; varying float vAwayM; varying float vUnder; varying vec3 vShine;
      void main() {
        vec3 n = normalize(vNormal);
        float t = clamp((vAwayM - hazeM.x) / (hazeM.y - hazeM.x), 0.0, 1.0);
        // 夜里站棚下的人靠站台灯照着，棚外的只沾一点
        vec3 lamps = vec3(0.92, 0.87, 0.74) * night * (vShine.r < 0.9 ? 1.0 : 0.4);
        vec3 open = mix(vColor * vShine * ((0.74 + 0.34 * sunlight * max(dot(n, sun), 0.0) + 0.1 * n.y) * daylight + lamps), horizon, t * t * (3.0 - 2.0 * t));
        vec3 room = mix(vec3(0.05), vColor * vShine * (0.78 + 0.26 * n.y + 0.1 / (1.0 + vAwayM * vAwayM / 420.0)), exp(-vAwayM / 260.0));
        gl_FragColor = vec4(mix(open, room, vUnder * inside), 1.0);
      }`,
  })
}

/** 站棚底下的人比太阳里暗，暗得和站台一样多，脸和衣服仍分得清 */
const CANOPY_SHADE = [0.8, 0.79, 0.77] as const
/** 人受的光和脚下的站台一致：站厅里照这座站的亮度和冷暖，露天看头顶有没有站棚 */
export function shineOn({ isUnder, design, sides }: Pick<Hall, 'isUnder' | 'design' | 'sides'>, { m, lateral }: Pick<MetroPerson, 'm' | 'lateral'>): readonly [number, number, number] {
  if (!isUnder) return sides.some(({ side, roof }) => Math.sign(lateral) === side && m > roof.fromM && m < roof.toM) ? CANOPY_SHADE : [1, 1, 1]
  const { level, tint: [r, g, b] } = roomLevel(design.style)
  return [r * level, g * level, b * level]
}

export interface PeopleMoment {
  readonly halls: readonly Hall[]
  readonly visits: readonly MetroVisit[]
  readonly timeS: number
  readonly origin: Section
  readonly lidM: number
  readonly inside: number
  /** 镜头离车多远 */
  readonly awayM: number
  /** 画出来的每节车，坐标相对 origin。没画车就是空的 */
  readonly cars: readonly PlacedCar[]
}
export interface ExteriorCrowd { readonly objects: readonly Object3D[]; place(moment: PeopleMoment): void; dispose(): void }

export function createExteriorCrowd(path: ExteriorPath, vehicle: ExteriorShape, uniforms: CityUniforms): ExteriorCrowd {
  const paint = createPaint(uniforms), dark = new MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false }), { doors } = layoutTrain(vehicle), crowds = new WeakMap<Hall, MetroCrowd>()
  const bodies = FIGURES.map((figure, i) => {
    const geometry = buildFigure(figure, SIDES), stance = new InstancedBufferAttribute(new Float32Array(PEOPLE_MOST * 4), 4), wall = new InstancedBufferAttribute(new Float32Array(PEOPLE_MOST * 3), 3), shine = new InstancedBufferAttribute(new Float32Array(PEOPLE_MOST * 3), 3), mesh = new InstancedMesh(geometry, paint, PEOPLE_MOST)
    geometry.setAttribute('stance', stance)
    geometry.setAttribute('shine', shine)
    geometry.setAttribute('wall', wall)
    mesh.name = `people-${i}`
    return { mesh, stance, wall, shine }
  }), shadows = new InstancedMesh(buildShadow(), dark, PEOPLE_MOST * bodies.length), meshes = [...bodies.map(({ mesh }) => mesh), shadows], matrix = new Matrix4()
  for (const mesh of meshes) mesh.frustumCulled = false // 人散在整座站里，整体的包围球没有用
  const crowdOf = (hall: Hall): MetroCrowd => {
    const isTerminus = !path.lapM && hall.stopM === path.stopsM.at(-1), own = crowds.get(hall) ?? planMetroCrowd({ hall, doors, halfM: vehicle.widthM / 2, isTerminus })
    crowds.set(hall, own)
    return own
  }
  function set(mesh: InstancedMesh, { m, lateral, turn, size }: MetroPerson, height: number, origin: Section): void {
    const section = path.frame.at(m), [x, y, z] = section.place(lateral, height), by = mesh === shadows ? 0.34 : size
    matrix.makeRotationY(-section.heading - turn)
    for (let i = 0; i < 11; i++) matrix.elements[i] = (matrix.elements[i] ?? 0) * by
    mesh.setMatrixAt(mesh.count++, matrix.setPosition(x - origin.x, y - origin.y, z - origin.z))
  }
  /** 右侧门口和门里的人贴着哪个竖面：法向的 x、z，离原点多远。弯道上每节车各有各的面 */
  function wallOf({ m, lateral }: MetroPerson, cars: readonly PlacedCar[], origin: Section): readonly [number, number, number] {
    const halfM = vehicle.widthM / 2
    if (lateral < 0 || lateral > halfM + 0.4) return NO_WALL
    const [x, , z] = path.frame.at(m).place(lateral, 0)
    for (const { matrix: { elements: e }, lengthM } of cars) {
      const [rx = 0, , rz = 0] = e, [ox = 0, , oz = 0] = e.slice(12), alongM = (x - origin.x - ox) * -rz + (z - origin.z - oz) * rx
      if (Math.abs(alongM) <= lengthM / 2 + 0.5) return [rx, rz, ox * rx + oz * rz + halfM + PANEL_M]
    }
    return NO_WALL
  }
  return {
    objects: meshes,
    place({ halls, visits, timeS, origin, lidM, inside, awayM, cars }) {
      const isSeen = awayM < SEEN_M && halls.length > 0
      for (const mesh of meshes) { mesh.visible = isSeen; mesh.count = 0 }
      if (!isSeen) return
      const { timeS: clock, inside: lit } = paint.uniforms
      if (clock) clock.value = timeS % 3600 // 太大的数在着色器里不够精细
      if (lit) lit.value = inside
      for (const hall of halls) for (const person of metroPeopleAt(crowdOf(hall), visitAt(visits, hall), timeS)) {
        const { body, lateral, height, walkedM, stride, seed, palette } = person, own = bodies[body]
        if (!own || own.mesh.count >= PEOPLE_MOST || (hall.isUnder && lidM < CUT.lidM && (Math.abs(lateral) > CUT.lateral || height > hall.topM + CUT.riseM))) continue
        own.stance.setXYZW(own.mesh.count, walkedM / STRIDE_M * 2 * Math.PI, stride, seed, palette + (hall.isUnder ? PALETTES : 0))
        own.shine.setXYZ(own.mesh.count, ...shineOn(hall, person))
        own.wall.setXYZ(own.mesh.count, ...wallOf(person, cars, origin))
        set(own.mesh, person, height, origin)
        // 影子浮起一点，不和地面抢。楼梯上没有平地，不画
        if (height === hall.topM) set(shadows, person, height + 0.03, origin)
      }
      for (const { stance, wall, shine } of bodies) stance.needsUpdate = wall.needsUpdate = shine.needsUpdate = true
      for (const mesh of meshes) mesh.instanceMatrix.needsUpdate = true
    },
    dispose() {
      for (const mesh of meshes) { mesh.geometry.dispose(); mesh.dispose() }
      paint.dispose()
      dark.dispose()
    },
  }
}
