import { Matrix4, SpotLight, Vector3, Vector4, type Object3D } from 'three'
import { overlap, ticks, without, type Range, type Section, type TrackFrame } from './frame.ts'

// 灯光，见 docs/02 第 11.3 节。几十盏灯不建真光源：灯位按线形算好放进一张表，着色器按里程取最近几盏。
// 隧道、钢轨、台面和玻璃用的是同一张表、同一段式子，所以灯扫过它们是同一个时刻。
// 每条着色器里的式子在这里都有一份同样的算式，测试拿两边对。

/** 见 docs/02 第 11.2 节 */
export const INNER_RADIUS_M = 2.75
/** 圆心在轨面以上的高度，推定，与灰盒相同 */
export const CENTRE_HEIGHT_M = 1.85
/** 灯距见 docs/02 第 11.2 节；角度从正上方算起，向左为负，与离墙的距离同为推定 */
const LAMP_ANGLE = -50 * Math.PI / 180
const LAMP_OFF_WALL_M = 0.16
export const LAMP = {
  everyM: 10, angle: LAMP_ANGLE,
  lateral: (INNER_RADIUS_M - LAMP_OFF_WALL_M) * Math.sin(LAMP_ANGLE),
  height: CENTRE_HEIGHT_M + (INNER_RADIUS_M - LAMP_OFF_WALL_M) * Math.cos(LAMP_ANGLE),
} as const
export const LAMP_HALF_LENGTH_M = 0.6

/** 表里放多少盏。可见 420 m 是 42 盏，两头各多几盏，分段边上的点也取得到 */
export const LAMP_SLOTS = 48
/** 镜头后面多留的灯：最近四盏里最远的一盏在 20 m 外 */
const LAMPS_BEHIND = 3

/** 四壁互相反射的底光，推定 */
export const BOUNCE = 0.0045
/** 到这里就算最亮：灯紧贴着的那块墙本来就会过曝 */
const PEAK = 0.16
/** 式子里的 1 换算成照度，推定，按观感取。数值接着 T09 的灯影图，换算法前后一样亮 */
const LAMP_GAIN = 5 / (PEAK + BOUNCE)
/** 区域光的亮度和站内的底光，推定 */
const AREA_GAIN = 9
const AREA_BOUNCE = 0.35
/** 站里的灯照进隧道，每走这么远剩 e 分之一 */
const MOUTH_FADE_M = 7
/** 两盏区域光各代替两条灯带，取它们的正中 */
export const AREA_LAMPS = { laterals: [-4.35, -8.45], heightM: 4.24 } as const

/** 减少闪烁打开时，起伏去掉这么多。留一点，看得出车在走 */
export const STEADY = 0.95

export type LampCount = 2 | 4
export interface LampUniforms {
  /** 灯的位置；w 是 1 亮、0 没有这盏 */
  readonly lampAt: { value: Vector4[] }
  /** 表里第一盏的里程 */
  readonly lampFromM: { value: number }
  readonly lampCount: { value: number }
  /** 0 照实，1 完全没有起伏 */
  readonly lampSteady: { value: number }
  /** 两盏区域光的中点；半长和方向共用 */
  readonly areaAt: { value: Vector3[] }
  readonly areaAxis: { value: Vector3 }
  readonly areaHalfM: { value: number }
  readonly areaTint: { value: Vector3 }
}

const smoothstep = (from: number, to: number, x: number): number => {
  const t = Math.max(0, Math.min(1, (x - from) / (to - from)))
  return t * t * (3 - 2 * t)
}

/** 有灯的里程。画灯体和算光都照它 */
export function lampMs(frame: Range, halls: readonly Range[]): number[] {
  return without(frame, halls).flatMap((part) => ticks(part, LAMP.everyM)).filter((m) => {
    const body = { fromM: m - LAMP_HALF_LENGTH_M, toM: m + LAMP_HALF_LENGTH_M }
    return body.fromM >= frame.fromM && body.toM <= frame.toM && !halls.some((hall) => overlap(body, hall))
  })
}

// ---- 同一套式子的算式版 ----

/** alongM 是灯比这一点靠前多少里程 */
export interface LampSample { readonly alongM: number; readonly at: Vector3 }

/** 灯换进换出时已经减到 0，所以不跳 */
const reachOf = (alongM: number, count: LampCount): number => 1 - (count === 4 ? smoothstep(10, 20, Math.abs(alongM)) : smoothstep(4, 10, Math.abs(alongM)))

/** 灯排成一条无限长的线、亮度抹匀时的照度。toLine 是从这一点垂直指向灯列 */
export function meanIrradiance(toLine: Vector3, normal: Vector3): number {
  const c = Math.max(1e-4, toLine.lengthSq() / 1.5), root = Math.sqrt(c + 1)
  // 把下面 lampIrradiance 里一盏灯的式子沿线积分，除以灯距
  return Math.max(0, toLine.dot(normal)) * (2 - c / root * Math.log((root + 1) / (root - 1))) / 1.5 / LAMP.everyM
}

/** 式子取自 docs/02 第 11.3 节。另加一项：灯罩挡住沿线方向的光，免得晃司机的眼，推定 */
export function lampIrradiance(lamps: readonly LampSample[], at: Vector3, normal: Vector3, { count, steady }: { readonly count: LampCount; readonly steady: number }): number {
  const nearest = [...lamps].sort((a, b) => Math.abs(a.alongM) - Math.abs(b.alongM)), [first] = nearest
  if (!first) return 0
  const sum = nearest.slice(0, count).reduce((total, lamp) => {
    const toLamp = lamp.at.clone().sub(at), squareM = toLamp.lengthSq()
    return total + Math.max(0, toLamp.dot(normal)) / Math.sqrt(squareM) / (squareM + 1.5) * Math.max(0, 1 - lamp.alongM * lamp.alongM / squareM) * reachOf(lamp.alongM, count)
  }, 0)
  if (steady === 0) return sum
  // 前后两盏按远近各算一份。洞口只有一边有灯，抹匀的光就在这一个灯距里减到 0
  const before = nearest.find(({ alongM }) => alongM <= 0 && alongM > -LAMP.everyM), after = nearest.find(({ alongM }) => alongM > 0 && alongM <= LAMP.everyM)
  const share = after ? 1 - after.alongM / LAMP.everyM : before ? -before.alongM / LAMP.everyM : 0
  const toLine = (before && after ? before.at.clone().lerp(after.at, share) : (before ?? after ?? first).at.clone()).sub(at)
  toLine.z = 0
  return sum * (1 - steady) + meanIrradiance(toLine, normal) * steady * ((before ? 1 - share : 0) + (after ? share : 0))
}

type AreaUniforms = Pick<LampUniforms, 'areaAt' | 'areaAxis' | 'areaHalfM'>
/** 两条有头有尾的灯带各照来多少。at 与灯位同一坐标 */
export function areaIrradiance({ areaAt, areaAxis, areaHalfM }: AreaUniforms, at: Vector3, normal: Vector3): number {
  const axis = areaAxis.value, half = areaHalfM.value
  let sum = 0, beyondM = 0
  for (const centre of areaAt.value) {
    const toCentre = centre.clone().sub(at), along = toCentre.dot(axis), across = toCentre.clone().addScaledVector(axis, -along), square = across.lengthSq() + 0.06
    const from = along - half, to = along + half, a = Math.hypot(from, Math.sqrt(square)), b = Math.hypot(to, Math.sqrt(square))
    sum += Math.max(0, across.dot(normal) / square * (to / b - from / a) + axis.dot(normal) * (1 / a - 1 / b))
    beyondM = Math.max(0, Math.abs(along) - half)
  }
  return AREA_GAIN * sum * Math.exp(-beyondM / MOUTH_FADE_M)
}

// ---- 着色器 ----

const glsl = (x: number): string => x.toFixed(6)

/**
 * 坐标都在镜头空间，调用处要有 viewMatrix。s 是这一点的里程减去 lampFromM。
 * lampRay 返回朝向和强度，lampRest 返回抹匀的那一份、底光和站内的光
 */
export const LAMP_GLSL = `
  uniform vec4 lampAt[${LAMP_SLOTS}];
  uniform int lampCount;
  uniform float lampSteady;
  uniform vec3 areaAt[2];
  uniform vec3 areaAxis;
  uniform float areaHalfM;
  uniform vec3 areaTint;
  const float LAMP_ORDER[4] = float[](0.0, 1.0, -1.0, 2.0);
  const vec3 LAMP_COLOR = vec3(1.0, 1.0, 0.9) * ${glsl(LAMP_GAIN)};
  const vec3 BOUNCE_COLOR = vec3(0.9, 0.96, 1.0) * ${glsl(BOUNCE * LAMP_GAIN)};

  vec4 lampOf(float index) {
    int i = int(index);
    return i < 0 || i >= ${LAMP_SLOTS} ? vec4(0.0) : lampAt[i];
  }
  vec4 lampRay(int k, float s, vec3 at) {
    float index = floor(s / ${glsl(LAMP.everyM)}) + LAMP_ORDER[k];
    vec4 lamp = lampOf(index);
    vec3 ray = (viewMatrix * vec4(lamp.xyz, 1.0)).xyz - at;
    float square = dot(ray, ray), along = index * ${glsl(LAMP.everyM)} - s;
    float reach = 1.0 - (lampCount > 2 ? smoothstep(10.0, 20.0, abs(along)) : smoothstep(4.0, 10.0, abs(along)));
    return vec4(ray / sqrt(square), lamp.w * reach * clamp(1.0 - along * along / square, 0.0, 1.0) / (square + 1.5));
  }
  float lampMean(float s, vec3 at, vec3 n) {
    float index = floor(s / ${glsl(LAMP.everyM)});
    vec4 lamp = mix(lampOf(index), lampOf(index + 1.0), fract(s / ${glsl(LAMP.everyM)}));
    vec3 toLine = (viewMatrix * vec4(lamp.xyz, 1.0)).xyz - at;
    float c = max(1e-4, dot(toLine, toLine) / 1.5), root = sqrt(c + 1.0);
    return lamp.w * max(0.0, dot(toLine, n)) * (2.0 - c / root * log((root + 1.0) / (root - 1.0))) / ${glsl(1.5 * LAMP.everyM)};
  }
  /** x 是两条灯带照来的，y 是这里算不算站内 */
  vec2 areaLight(vec3 at, vec3 n) {
    vec3 axis = mat3(viewMatrix) * areaAxis;
    float sum = 0.0, beyond = 0.0;
    for (int i = 0; i < 2; i++) {
      vec3 toCentre = (viewMatrix * vec4(areaAt[i], 1.0)).xyz - at;
      float along = dot(toCentre, axis);
      vec3 across = toCentre - axis * along;
      float square = dot(across, across) + 0.06, from = along - areaHalfM, to = along + areaHalfM;
      float a = sqrt(square + from * from), b = sqrt(square + to * to);
      sum += max(0.0, dot(across, n) / square * (to / b - from / a) + dot(axis, n) * (1.0 / a - 1.0 / b));
      beyond = max(0.0, abs(along) - areaHalfM);
    }
    float inside = exp(-beyond / ${glsl(MOUTH_FADE_M)});
    return vec2(${glsl(AREA_GAIN)} * sum * inside, inside);
  }
  vec3 areaBounce(float inside) { return mix(BOUNCE_COLOR, areaTint * ${glsl(AREA_BOUNCE)}, inside); }`

/** 接在 three 的 lights_fragment_begin 之后：每盏灯按标准材质的式子算漫反射和高光，湿处和轨面才有会走的亮点。lampS 由调用处给 */
export const LAMP_DIRECT_GLSL = `
  float lampFlux = 0.0;
  IncidentLight lampLight;
  lampLight.visible = true;
  for (int k = 0; k < 4; k++) {
    if (k >= lampCount) break;
    vec4 ray = lampRay(k, lampS, geometryPosition);
    if (ray.w <= 0.0) continue;
    lampFlux += max(0.0, dot(geometryNormal, ray.xyz)) * ray.w;
    lampLight.direction = ray.xyz;
    lampLight.color = LAMP_COLOR * ray.w * (1.0 - lampSteady);
    RE_Direct(lampLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
  }
  float lampEven = lampMean(lampS, geometryPosition, geometryNormal);
  vec2 areaLit = areaLight(geometryPosition, geometryNormal);
  irradiance += LAMP_COLOR * lampEven * lampSteady + areaTint * areaLit.x + areaBounce(areaLit.y);
  // 反射的环境是固定画的一张，按这里有多亮收放，暗处才不会凭空发亮
  float lampOpen = sqrt(clamp((mix(lampFlux, lampEven, lampSteady) + ${glsl(BOUNCE)}) / ${glsl(PEAK + BOUNCE)} + areaLit.x * 0.2, 0.0, 1.0));`
/** 近处几盏灯的高光已经实时算了，环境图里又画着同一排灯，那一份只留这么多，不然亮两遍 */
const MIRRORED_LAMPS = 0.45
/** 接在 lights_fragment_maps 之后 */
export const LAMP_INDIRECT_GLSL = `
  iblIrradiance *= lampOpen * ${glsl(MIRRORED_LAMPS)};
  radiance *= lampOpen * ${glsl(MIRRORED_LAMPS)};`

// ---- 每帧更新 ----

export interface LitHall extends Range { readonly tint: readonly [number, number, number] }
export interface LightField {
  readonly uniforms: LampUniforms
  /** 同一批灯，换到驾驶室坐标。里程从眼睛算起 */
  readonly cab: LampUniforms
  /** 车头里程、场景原点、镜头后面看得见多远 */
  update(frontM: number, origin: Pick<Section, 'x' | 'y' | 'z'>, behindM: number): void
  toCab(cabFromWorld: Matrix4, eyeM: number): void
  /** 画质档：每处算几盏 */
  setCount(count: LampCount): void
  setSteady(isSteady: boolean): void
}

/** 给了 shared，与坐标无关的几项就共用它的 */
export const createLampUniforms = (shared?: LampUniforms): LampUniforms => ({
  lampAt: { value: Array.from({ length: LAMP_SLOTS }, () => new Vector4()) }, lampFromM: { value: 0 },
  lampCount: shared?.lampCount ?? { value: 4 }, lampSteady: shared?.lampSteady ?? { value: 0 },
  areaAt: { value: AREA_LAMPS.laterals.map(() => new Vector3()) }, areaAxis: { value: new Vector3(0, 0, -1) },
  areaHalfM: shared?.areaHalfM ?? { value: 0 }, areaTint: shared?.areaTint ?? { value: new Vector3(1, 1, 1) },
})

/** 同一批灯换到驾驶室坐标，里程从眼睛算起。三站和全网共用 */
export function turnLamps(world: LampUniforms, cab: LampUniforms, cabFromWorld: Matrix4, eyeM: number): void {
  const at = new Vector3()
  for (const [i, lamp] of world.lampAt.value.entries()) {
    at.set(lamp.x, lamp.y, lamp.z).applyMatrix4(cabFromWorld)
    cab.lampAt.value[i]?.set(at.x, at.y, at.z, lamp.w)
  }
  for (const [i, centre] of world.areaAt.value.entries()) cab.areaAt.value[i]?.copy(centre).applyMatrix4(cabFromWorld)
  cab.areaAxis.value.copy(world.areaAxis.value).transformDirection(cabFromWorld)
  cab.lampFromM.value = world.lampFromM.value - eyeM
}

export function createLightField({ frame, halls }: { readonly frame: TrackFrame; readonly halls: readonly LitHall[] }): LightField {
  const uniforms = createLampUniforms(), cab = createLampUniforms(uniforms)
  const lit = new Set(lampMs(frame, halls))
  // 灯不会动，每盏只算一次断面
  const places = new Map<number, readonly [number, number, number]>()
  const placeOf = (m: number) => {
    const known = places.get(m) ?? frame.at(m).place(LAMP.lateral, LAMP.height)
    places.set(m, known)
    return known
  }
  const sites = halls.map(({ fromM, toM, tint }) => {
    const middle = frame.at((fromM + toM) / 2)
    return { fromM, toM, tint, heading: middle.heading, lamps: AREA_LAMPS.laterals.map((lateral) => middle.place(lateral, AREA_LAMPS.heightM)) }
  })
  const distanceTo = ({ fromM, toM }: Range, m: number) => Math.max(fromM - m, m - toM, 0)

  return {
    uniforms, cab,
    update(frontM, origin, behindM) {
      const firstM = (Math.floor((frontM - behindM) / LAMP.everyM) - LAMPS_BEHIND) * LAMP.everyM
      uniforms.lampFromM.value = firstM
      for (const [i, lamp] of uniforms.lampAt.value.entries()) {
        const m = firstM + i * LAMP.everyM, [x, y, z] = placeOf(m)
        lamp.set(x - origin.x, y - origin.y, z - origin.z, lit.has(m) ? 1 : 0)
      }
      const [first, ...rest] = sites
      if (!first) return
      // 两站相隔一公里多，换站时两边的光都早已减到 0
      const site = rest.reduce((best, next) => distanceTo(next, frontM) < distanceTo(best, frontM) ? next : best, first)
      for (const [i, at] of uniforms.areaAt.value.entries()) {
        const [x, y, z] = site.lamps[i] ?? [NaN, NaN, NaN]
        at.set(x - origin.x, y - origin.y, z - origin.z)
      }
      uniforms.areaAxis.value.set(Math.sin(site.heading), 0, -Math.cos(site.heading))
      uniforms.areaHalfM.value = (site.toM - site.fromM) / 2
      uniforms.areaTint.value.set(...site.tint)
    },
    toCab(cabFromWorld, eyeM) { turnLamps(uniforms, cab, cabFromWorld, eyeM) },
    setCount(count) { uniforms.lampCount.value = count },
    setSteady(isSteady) { uniforms.lampSteady.value = isSteady ? STEADY : 0 },
  }
}

// ---- 站台灯 ----

/** 高档才开的一盏投影灯，挂在停车点后面不远的吊顶上，左侧视角正好看得到。推定 */
const PLATFORM_LAMP = { behindStopM: 9, lateral: -4.6, heightM: 4.15, candela: 42, angleRad: 1.12, penumbra: 0.7, reachM: 14, mapPx: 1024 } as const

export interface PlatformLamp {
  readonly objects: readonly Object3D[]
  setOn(isOn: boolean): void
  /** isNear 为 false 时不重画影子 */
  place(frame: TrackFrame, stopM: number, origin: Section, isNear: boolean): void
  dispose(): void
}
export function createPlatformLamp(): PlatformLamp {
  const { candela, reachM, angleRad, penumbra, mapPx, behindStopM, lateral, heightM } = PLATFORM_LAMP, light = new SpotLight(0xfff8ee, candela, reachM, angleRad, penumbra, 2)
  light.name = 'platform-lamp'
  light.castShadow = true
  light.visible = false
  light.shadow.mapSize.set(mapPx, mapPx)
  light.shadow.camera.near = 0.3
  light.shadow.bias = -0.0006
  light.shadow.normalBias = 0.02
  return {
    objects: [light, light.target],
    setOn(isOn) {
      light.visible = isOn
      if (!isOn) light.shadow.dispose()
    },
    place(frame, stopM, origin, isNear) {
      const [x, y, z] = frame.at(stopM - behindStopM).place(lateral, heightM)
      light.position.set(x - origin.x, y - origin.y, z - origin.z)
      light.target.position.set(light.position.x, light.position.y - 1, light.position.z)
      light.shadow.autoUpdate = isNear
    },
    dispose: () => light.dispose(),
  }
}

// ---- 前照灯 ----

/** 一盏真实的聚光灯，不投影。装在车头下部正中，略往下照。亮度和角度为推定 */
const HEADLIGHT = { heightM: 1.05, aheadM: 0.3, aimM: 45, aimHeightM: 0.5, candela: 2000, angleRad: 0.13, penumbra: 0.85, reachM: 130 } as const

export interface Headlight { readonly objects: readonly Object3D[]; place(frame: TrackFrame, frontM: number, origin: Section): void }

export function createHeadlight(): Headlight {
  const { candela, reachM, angleRad, penumbra } = HEADLIGHT, light = new SpotLight(0xfff0d8, candela, reachM, angleRad, penumbra, 2)
  light.name = 'headlight'
  return {
    objects: [light, light.target],
    place(frame, frontM, origin) {
      const here = frame.at(frontM), [x, y, z] = here.placeOnTrack(0, HEADLIGHT.heightM), ahead = { x: Math.sin(here.heading), z: -Math.cos(here.heading) }, rise = Math.tan(here.slope)
      light.position.set(x - origin.x + ahead.x * HEADLIGHT.aheadM, y - origin.y, z - origin.z + ahead.z * HEADLIGHT.aheadM)
      // 灯固定在车上，照的是车头正对的方向，弯道里会照到外侧的墙
      light.target.position.set(light.position.x + ahead.x * HEADLIGHT.aimM, light.position.y + HEADLIGHT.aimHeightM - HEADLIGHT.heightM + rise * HEADLIGHT.aimM, light.position.z + ahead.z * HEADLIGHT.aimM)
    },
  }
}
