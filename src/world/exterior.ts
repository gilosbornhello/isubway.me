import { DoubleSide, Group, ShaderMaterial, type Mesh } from 'three'
import type { DoorSide } from '../line/metro-doors.ts'
import type { CityUniforms } from './city-material.ts'
import { createStopBoards, type BoardText } from './exterior-boards.ts'
import { createExteriorCrowd } from './exterior-crowd.ts'
import { createExteriorHalls } from './exterior-halls.ts'
import { createLampHalos } from './exterior-halos.ts'
import { createOtherTrains, OTHER_FRAGMENT, OTHER_VERTEX, type OtherTrain, type Passing } from './exterior-others.ts'
import type { ExteriorPath } from './exterior-path.ts'
import { createExteriorTrain, type ExteriorShape, type PlacedCar } from './exterior-train.ts'
import { createExteriorWay, WAY_KIND } from './exterior-way.ts'
import type { Range, Section } from './frame.ts'
import { LAMP } from './materials.ts'
import { createGates } from './station-gates.ts'
import { layoutTrain } from './station.ts'
import type { MetroVisit } from './metro-crowd.ts'
import { railGlsl } from './rail-shade.ts'
import { createRideLight, RIDE_GLSL, type RideLight } from './ride-light.ts'
import { smooth } from './zoom.ts'

// 车外近景的总装：整列车加它周围的线路。坐标相对 origin，与驾驶画面相同。

export { WAY_KIND, WAY_QUADS } from './exterior-way.ts'
export type { BoardText } from './exterior-boards.ts'
export type { ExteriorShape } from './exterior-train.ts'
export type { OtherTrain, Passing } from './exterior-others.ts'
export { berthOf, createDrivePath, createRoutePath, isTrough, slotAlong, slotOf, type ExteriorPath, type SlotSpot, type StopLook } from './exterior-path.ts'

export interface ExteriorMoment {
  readonly frontM: number
  readonly doorProgress: number
  /** 正在动的是哪一侧，null 是不分侧、两边一起。只有给了 path.looks 的列车右侧才会动，path.isShut 的不会 */
  readonly doorSide?: DoorSide | null
  readonly origin: Section
  /** 0 至 1，整列车从下往上画出多少 */
  readonly grown: number
  /** 隧道从轨面以上多高切开 */
  readonly lidM: number
  /** 驾驶画面没在画隧道，这里自己补上 */
  readonly isAlone?: boolean
  /** 坐在驾驶室里往前看：身后不画，前面画远 */
  readonly isCab?: boolean
  /** 游戏时刻和停站记录，站台上的人照它走动。不给就只是等着 */
  readonly timeS?: number
  readonly visits?: readonly MetroVisit[]
  /** 镜头离车多远，远了不画人 */
  readonly awayM?: number
  /** 开得快时，隧道灯的起伏收小 */
  readonly speedMs?: number
  /** 路上别的车。不给就只有自己 */
  readonly others?: readonly OtherTrain[]
}
export interface Exterior {
  readonly group: Group
  readonly way: Mesh
  /** 有造型的车站，最近的两座。没有造型时是空的 */
  readonly halls: readonly Mesh[]
  update(moment: ExteriorMoment): void
  /** 与 update 做的一样，一样一停：头一回要铺轨道、摆车站，合在一步里等待页会停住 */
  prepare(moment: ExteriorMoment): Generator<void>
  /** 剖口从哪里到哪里 */
  rangeOf(frontM: number, isCab?: boolean): Range
  cars(): PlacedCar[]
  /** 正在和谁错车。照最近一次 update */
  passing(): Passing | null
  dispose(): void
}

/** 车头前后画多长。后面要盖住整列车 */
const WINDOW = { behindM: 225, aheadM: 165 } as const
const CAB_WINDOW = { behindM: 45, aheadM: 450 } as const
/** 窗口按这么长一格挪动，不必每帧重填 */
const SHIFT_M = 30
/** 顶还盖着就按地下的灯光画，揭开后换成天光 */
const INSIDE_LID = { fromM: 2.5, toM: 5.5 } as const
/** 列车最高处，含车顶设备 */
const TRAIN_TOP_M = 3.9

/** 对着自己来的灯，正对着看时圆斑再放大几倍。减少闪烁时几乎不放大 */
const GLARE = { usual: 2.2, steady: 0.4 } as const
/** 整列车画出这么多以后才有受电弓 */
const PANTOGRAPH_FROM = 0.95

/** 环境光、斜阳、朝天一面的增减。车是深灰漆，露天的天光从四面照到车身，比贴着地的线路亮一档；车顶略压暗，免得和浅色桥面连成一片。漆色本身不变 */
const ON_WAY = '0.64 + 0.3 * sunlight * max(dot(n, sun), 0.0) + 0.1 * n.y'
const OPEN_AIR = '1.12 + 0.62 * sunlight * max(dot(n, sun), 0.0) - 0.04 * n.y'
/** 顶揭开以后，洞里仍比地面暗这么多，看得出是地下，车灯也显得出来。驾驶画面自己画隧道时不压 */
const OPENED_DIM = 0.42
/** 车灯在日光下只看得出一点，在洞里才是主要的光。夜里光束正中比四周亮得多，看得出照到哪里为止 */
const HEAD_BY_DAY = 0.16, HEAD_BY_NIGHT = 0.8, HEAD_CORE = 1.3
/** 夜里几样灯叠在一起时往下收：暗处照旧，亮处最多到这么亮。浅色地砖和白墙才不会糊成一片白，砖缝看得见 */
const NIGHT_MOST = 0.86
/**
 * 夜里和雨后。天光、阳光由 green-daylight.ts 算好，这里只乘；night、wet 都是 0 时每一项正好不起作用。
 * platformLit 是露天站台的灯照到的一段，照着站台、轨道和停着的车，两头慢慢暗下去；soak 是朝天的面打湿：颜色变深，斜着看映出天边。
 */
const OUTDOORS = `
      uniform vec4 roofs[4]; uniform vec2 berths[2]; uniform float night; uniform float wet; uniform vec3 daylight; uniform float sunlight;
      float platformLit(float s) {
        float lit = 0.0;
        for (int i = 0; i < 2; i++) lit = max(lit, exp(-max(max(berths[i].x - s, s - berths[i].y), 0.0) / 7.0));
        return lit;
      }
      vec3 eased(vec3 light) { return mix(light, ${NIGHT_MOST.toFixed(2)} * (1.0 - exp(-light / ${NIGHT_MOST.toFixed(2)})), night); }
      vec3 soak(vec3 c, vec3 n, vec3 toEye, float open) {
        float up = wet * open * smoothstep(0.55, 0.95, n.y), slant = 1.0 - max(dot(n, toEye), 0.0);
        return mix(c, c * 0.7 + horizon * (0.06 + 0.5 * slant * slant * slant), up);
      }`
/**
 * 镜头在地下时的画法，只用算式，不加贴图和灯。
 * seams 是管片环缝、块缝和墙板缝，远处密得分不清时淡掉；lampLit 是灯下亮、灯间暗、车灯照着前方，站厅里整片亮，站口往外漏一截。
 */
const RING_M = 1.2, PANEL_M = 2.4
const UNDERGROUND = `
      float lineAt(float at, float everyM, float halfM) {
        float soft = max(fwidth(at), 1e-4), awayM = (0.5 - abs(fract(at / everyM) - 0.5)) * everyM;
        return (1.0 - smoothstep(halfM, halfM + soft + 0.015, awayM)) * clamp(1.4 - soft * 3.0 / everyM, 0.0, 1.0);
      }
      float seams() {
        float kind = vFinish.y;
        if (vFinish.z > 0.5) return 1.0;
        if (abs(kind - ${WAY_KIND.lining.toFixed(1)}) < 0.1) {
          float ring = floor(vAcross.y / ${RING_M.toFixed(1)}), across = vAcross.x + mod(ring, 2.0) * 1.44, tone = fract(sin(ring * 12.99 + floor(across / 2.88) * 78.2) * 43758.5);
          return (0.92 + 0.1 * tone) * (1.0 - 0.5 * max(lineAt(vAcross.y, ${RING_M.toFixed(1)}, 0.018), lineAt(across, 2.88, 0.014))) * (1.0 - 0.55 * pockets(vAcross.y, across));
        }
        if (abs(kind - ${WAY_KIND.wall.toFixed(1)}) < 0.1) return 1.0 - 0.28 * lineAt(vAcross.y, ${PANEL_M.toFixed(1)}, 0.012);
        return railDetail();
      }
      vec3 lampLit(vec3 own, vec3 n, float gloss, float awayM, float head) {
        float isRoom = step(${(WAY_KIND.room - 0.5).toFixed(1)}, vFinish.y), isLining = 1.0 - step(0.1, abs(vFinish.y - ${WAY_KIND.lining.toFixed(1)}));
        float wash = lampWash(isLining, n.y, toLampM(vS)), shine = gloss * gloss;
        vec3 near = roomAt(vS), warm = vec3(1.0, 0.96, 0.87), beam = vec3(1.0, 0.95, 0.84);
        vec3 tunnel = own * (vec3(0.04, 0.047, 0.056) + warm * 0.52 * wash + beam * 0.62 * head + near * (0.3 + 0.12 * n.y)) + shine * (warm * 0.34 * wash + beam * 0.42 * head + near * 0.1);
        vec3 room = near * (own * (0.8 + 0.26 * max(n.y, 0.0)) + 0.12 * shine) + own * 0.1 * head;
        vec3 lit = mix(mix(vec3(0.03, 0.036, 0.042), tunnel, exp(-awayM / 95.0)), mix(vec3(0.05), room, exp(-awayM / 260.0)), isRoom);
        return mix(lit, vColor, vFinish.z);
      }`
/** 站棚底下比太阳里暗，灯带一格一格地亮着。车站的网格记着横向和高度，线路的没有 */
const CANOPY = `
      uniform float frontM;
      float canopyAt() {
        float under = 0.0;
        for (int i = 0; i < 4; i++) under = max(under, smoothstep(roofs[i].x - 0.5, roofs[i].x + 0.5, vS) * (1.0 - smoothstep(roofs[i].y - 0.5, roofs[i].y + 0.5, vS)) * smoothstep(roofs[i].z - 0.4, roofs[i].z + 0.2, vAcross.x) * (1.0 - smoothstep(roofs[i].w - 0.2, roofs[i].w + 0.4, vAcross.x)));
        return under * (1.0 - smoothstep(4.7, 5.0, vAcross.y));
      }`
/** 整列车：洞里靠隧道灯和站灯，车窗、车厢里的灯显得更亮。车厢里的地板、座椅、立杆只受车厢灯照，太阳晒不到。白天玻璃是深色的，只透出一点灯光，进洞才亮。车窗是漆面里最光的那一种，前后挡风玻璃不算 */
const TRAIN_LIT = `
      float s = distance(vWorld.xz, frontAt.xz) * (dot(vWorld.xz - frontAt.xz, headTo.xz) < 0.0 ? -1.0 : 1.0), dark = dim * (1.0 - skyAt(s)), dusk = max(dark, night * 0.92), berth = night * platformLit(s) * (1.0 - dark);
      c = soak(c, n, toEye, 1.0 - dark) * daylight + own * vec3(0.62, 0.59, 0.5) * berth;
      vec3 near = min(roomAt(s), vec3(1.1));
      c = mix(c * trussAt(s), own * (vec3(0.17, 0.18, 0.2) + vec3(0.42, 0.4, 0.36) * lampWash(1.0, -0.2, toLampM(s)) + near * (0.62 + 0.2 * n.y)) + horizon * gloss * gloss * 0.1, dark);
      c = mix(c, own * vec3(1.0, 0.96, 0.86) * 0.95, step(0.05, vFinish.z));
      float isPane = step(vFinish.x, 0.09) * step(vFinish.z, 0.01);
      c = mix(c, vec3(1.0, 0.94, 0.8) * (0.72 + 0.26 * smoothstep(1.75, 2.8, vRiseM)), isPane * mix(0.1, 0.86, dusk));
      glow = min(1.0, glow * (1.0 + 1.5 * dusk));`
/** 车站的网格自己不随剖面重画，揭开顶时在这里裁：墙切在剖面上，柱子、长椅多留一截，坑沿以外的都压在土底下 */
const HALL_CUT = `if (vFinish.y > ${(WAY_KIND.room - 0.5).toFixed(1)} && lidM < 6.0 && vAcross.y > lidM + (abs(vAcross.x) > 5.72 ? -0.03 : vFinish.y > ${(WAY_KIND.wall - 0.5).toFixed(1)} ? 0.0 : 1.05)) discard;`
/** 车和线路共用一种材质：漫射光加斜阳，玻璃映一点天光。颜色按显示器的数值换算 */
function createMaterial(uniforms: CityUniforms, light: RideLight, isTrain: boolean, isHall = false, isOther = false): ShaderMaterial {
  return new ShaderMaterial({
    side: DoubleSide,
    uniforms: { ...uniforms, ...light.uniforms, topM: { value: TRAIN_TOP_M }, inside: { value: 0 }, dim: { value: 0 }, roadM: { value: 0 }, lidM: { value: 6.2 } },
    vertexShader: `
      attribute vec3 color; attribute vec3 finish; uniform float frontM;${isTrain || isHall ? '' : ' attribute float chainM;'}${isOther ? OTHER_VERTEX.head : ''}
      varying vec3 vColor; varying vec3 vNormal; varying vec3 vSeen; varying vec3 vWorld; varying float vRiseM; varying vec3 vFinish; varying vec2 vAcross; varying float vS;${isHall ? ' varying float vAlong;' : ''}
      #ifndef USE_UV1
        attribute vec2 uv1;
      #endif
      void main() {
        vAcross = vec2(uv.x, uv1.x * ${LAMP.everyM.toFixed(1)});
        vColor = pow(color, vec3(1.0 / 2.2)); vFinish = finish; vRiseM = position.y;
        vec4 at = vec4(position, 1.0); vec3 n = normal; ${isOther ? OTHER_VERTEX.body : ''}
        #ifdef USE_INSTANCING
          at = instanceMatrix * at; n = mat3(instanceMatrix) * n;
        #endif
        vNormal = n; vWorld = (modelMatrix * at).xyz;
        // 车站的里程每 1200 m 从头数，换成离车头多远时取近的一边
        ${isHall ? `vAcross = uv; vAlong = uv1.x * ${LAMP.everyM.toFixed(1)}; vRiseM = vWorld.y; vS = vAlong - mod(frontM, 1200.0); vS -= 1200.0 * floor(vS / 1200.0 + 0.5);` : isTrain ? 'vS = 0.0;' : 'vS = chainM - frontM;'}
        vec4 seen = modelViewMatrix * at; vSeen = seen.xyz; gl_Position = projectionMatrix * seen;
      }`,
    fragmentShader: `
      uniform vec3 sun; uniform vec3 horizon; uniform vec2 hazeM; uniform float topM; uniform float inside; uniform float dim; uniform float roadM; uniform float lidM; uniform vec3 frontAt;
      varying vec3 vColor; varying vec3 vNormal; varying vec3 vSeen; varying vec3 vWorld; varying float vRiseM; varying vec3 vFinish; varying vec2 vAcross; varying float vS;${isHall ? ' varying float vAlong;' : ''}${isOther ? OTHER_FRAGMENT.head : ''}
      ${RIDE_GLSL}${OUTDOORS}
      ${isTrain ? '' : isHall ? railGlsl('vAcross.x', 'vAlong') + UNDERGROUND.replaceAll('vAcross.y', 'vAlong') + CANOPY : railGlsl('vAcross.x', 'vAcross.y') + UNDERGROUND}
      void main() {
        ${isOther ? OTHER_FRAGMENT.body : ''}
        ${isTrain ? 'if (vRiseM > topM) discard;' : isHall ? HALL_CUT : ''}
        vec3 n = normalize(vNormal), toEye = normalize(cameraPosition - vWorld);
        if (dot(n, toEye) < 0.0) n = -n;
        ${isTrain ? 'vec3 own = vColor;' : 'vec3 own = vColor * seams();'}
        vec3 c = own * (${isTrain ? OPEN_AIR : ON_WAY});
        float gloss = 1.0 - vFinish.x, skyward = clamp(reflect(-toEye, n).y, 0.0, 1.0), glow = vFinish.z;
        c += horizon * gloss * gloss * 0.42 * smoothstep(0.0, 0.7, skyward);
        ${isTrain ? TRAIN_LIT : `float head = headLit(vWorld, n);
        ${isHall ? 'float canopy = canopyAt(); c = c * (1.0 - 0.26 * canopy) + own * vec3(0.1, 0.09, 0.06) * canopy * smoothstep(1.6, 0.4, abs(fract(vS / 4.8 + frontM / 4.8) - 0.5) * 4.8); c = soak(c, n, toEye, 1.0 - 0.9 * canopy) * daylight; vec3 lamps = vec3(0.7, 0.665, 0.57) * night * max(canopy, 0.5 * platformLit(vS));' : 'c *= trussAt(vS); c = soak(c, n, toEye, 1.0) * daylight; vec3 lamps = vec3(0.56, 0.53, 0.455) * night * platformLit(vS);'}
        c += own * eased(lamps + vec3(1.0, 0.95, 0.84) * head * (mix(${HEAD_BY_DAY.toFixed(2)}, ${HEAD_BY_NIGHT.toFixed(2)} + ${HEAD_CORE.toFixed(2)} * head, night) + 0.6 * dim * (1.0 - inside) * (1.0 - skyAt(vS))));`}
        c = mix(c, vColor, glow);
        float t = clamp((length(vSeen) - hazeM.x) / (hazeM.y - hazeM.x), 0.0, 1.0);
        c = mix(c, horizon, t * t * (3.0 - 2.0 * t));
        ${isTrain ? '' : `// 管片和站厅只在洞里才有；日光从洞口照进来，越往里越弱。从车外看时，离镜头远不等于看不清
        float under = max(inside, dim) * (1.0 - skyAt(vS)) * max(step(0.5, vFinish.y), 1.0 - smoothstep(-7.0, -3.0, vRiseM - roadM));
        if (under > 0.0) c = mix(c, lampLit(own, n, gloss, mix(min(length(vSeen), 30.0), length(vSeen), inside), head), under);`}
        gl_FragColor = vec4(c, 1.0);
      }`,
  })
}

export interface ExteriorOptions {
  readonly path: ExteriorPath
  readonly vehicle: ExteriorShape
  readonly uniforms: CityUniforms
  /** 各站站牌上写什么，与 path.stopsM 一一对应。不给就只有空牌子 */
  readonly boards?: readonly BoardText[]
  /** 驾驶台也要用同一份灯时由外面给 */
  readonly light?: RideLight
}
export function createExterior({ path, vehicle, uniforms, boards: texts, light = createRideLight() }: ExteriorOptions): Exterior {
  const group = new Group(), paint = createMaterial(uniforms, light, true), ground = createMaterial(uniforms, light, false), hallPaint = createMaterial(uniforms, light, false, true), halos = createLampHalos(uniforms, vehicle)
  const otherPaint = createMaterial(uniforms, light, true, false, true), others = createOtherTrains(path, otherPaint, uniforms)
  const train = createExteriorTrain(path.frame, vehicle, paint, path.looks !== undefined && !path.isShut, path), way = createExteriorWay(path, ground), halls = createExteriorHalls(path, hallPaint, layoutTrain(vehicle).doors, WAY_KIND, vehicle.doorWidthM), boards = texts && path.stopsM.length > 0 ? createStopBoards(path, texts) : null
  const crowd = halls.meshes.length > 0 ? createExteriorCrowd(path, vehicle, uniforms) : null
  const gates = path.looks?.some(({ gate }) => gate) ? createGates(path, vehicle, paint) : null
  group.add(...train.objects, way.mesh, ...halls.meshes, ...halls.gateMeshes, ...(gates?.objects ?? []), halos.mesh, others.group, ...(crowd?.objects ?? []), ...(boards ? [boards.mesh] : []))
  const cellAt = (frontM: number): number => Math.round(frontM / SHIFT_M) * SHIFT_M
  const rangeOf = (frontM: number, isCab = false): Range => {
    const at = cellAt(frontM), { behindM, aheadM } = isCab ? CAB_WINDOW : WINDOW
    return { fromM: Math.max(path.frame.fromM, at - behindM), toM: Math.min(path.frame.toM, at + aheadM) }
  }
  /** 往哪头开，下一格就先填哪头 */
  let lastM = -Infinity, heading: -1 | 1 = 1
  function* parts({ frontM, doorProgress, doorSide = null, origin, grown, lidM, isAlone = false, isCab = false, timeS = 0, visits = [], awayM = 0, speedMs = 0, others: trains = [] }: ExteriorMoment): Generator<void> {
    const range = rangeOf(frontM, isCab), lit = smooth(INSIDE_LID.fromM, INSIDE_LID.toM, lidM), dimmed = isAlone ? Math.max(OPENED_DIM, lit) : lit
    light.update({ path, frontM, origin, isCab, speedMs })
    if (frontM !== lastM) heading = frontM < lastM ? -1 : 1
    lastM = frontM
    const nextM = cellAt(frontM) + heading * SHIFT_M
    way.update(range, origin, lidM, isAlone, { atM: cellAt(frontM), isCab }, { range: rangeOf(nextM, isCab), view: { atM: nextM, isCab } })
    yield
    halls.update(frontM, range, origin)
    yield
    boards?.update(frontM, origin)
    for (const { uniforms: { inside, dim, roadM, lidM: cut } } of [ground, hallPaint, paint, otherPaint]) {
      if (inside) inside.value = lit
      if (dim) dim.value = dimmed
      if (roadM) roadM.value = path.groundY - origin.y
      if (cut) cut.value = lidM
    }
    for (const object of train.objects) object.visible = grown > 0
    if (train.pantographs) train.pantographs.visible = grown > PANTOGRAPH_FROM
    const { topM } = paint.uniforms
    if (topM) topM.value = TRAIN_TOP_M * grown + 0.001
    if (grown > 0) train.place(frontM, doorSide === 'right' ? 0 : doorProgress, origin, doorSide === 'left' ? 0 : doorProgress)
    const isDark = uniforms.night.value > 0.5 || light.eyeSky < 0.6 || path.groundY - path.frame.at(frontM).y > 5
    others.update({ trains, frontM, origin, toM: range.toM, glare: light.isSteady ? GLARE.steady : GLARE.usual, isDark })
    halos.place(grown > 0.5 && !isCab ? train.cars() : [])
    gates?.update({ halls: halls.shown(), frontM, doorProgress, doorSide, origin, lidM, others: others.shown().map(({ train }) => train) })
    crowd?.place({ halls: halls.shown(), visits, timeS, origin, lidM, inside: lit, awayM, cars: grown > 0 ? train.cars() : [] })
  }
  return {
    group, way: way.mesh, halls: halls.meshes, rangeOf, cars: train.cars, passing: others.passing,
    update(moment) { for (const _ of parts(moment)); },
    prepare: parts,
    dispose() {
      group.removeFromParent()
      train.dispose()
      way.dispose()
      crowd?.dispose()
      gates?.dispose()
      boards?.dispose()
      halos.dispose()
      others.dispose()
      otherPaint.dispose()
      paint.dispose()
      ground.dispose()
      halls.dispose()
      hallPaint.dispose()
    },
  }
}
