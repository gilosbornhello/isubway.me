import {
  AdditiveBlending, BackSide, BoxGeometry, CanvasTexture, Color, CustomBlending, CylinderGeometry, Mesh, MeshBasicMaterial, MeshDepthMaterial, MeshStandardMaterial, OneMinusSrcAlphaFactor, PMREMGenerator, RepeatWrapping, Scene,
  SrcAlphaFactor, SRGBColorSpace, Vector2, Vector3, ZeroFactor, type Material, type Texture, type WebGLRenderer, type WebGLRenderTarget,
} from 'three'
import { BOUNCE, CENTRE_HEIGHT_M, createLampUniforms, INNER_RADIUS_M, LAMP, LAMP_DIRECT_GLSL, LAMP_GLSL, LAMP_INDIRECT_GLSL, type LampUniforms } from './lights.ts'

// 隧道材质，见 docs/02 第 11.2 节。贴图全部在载入时算出来画到画布上，灯光每帧按里程实时算，见 lights.ts。

export { CENTRE_HEIGHT_M, INNER_RADIUS_M, LAMP }
/** 一环分六块，每块占一张贴图。真实分块不等长，这里取等长，推定 */
export const BLOCKS_PER_RING = 6
const BLOCK_M = 2 * Math.PI * INNER_RADIUS_M / BLOCKS_PER_RING
/** 道床贴图的边长。宽度正好是道床板宽，长度里有 4 根轨枕 */
export const BED_TILE_M = 2.4
const SLEEPERS_PER_TILE = 4
export const SLEEPER_EVERY_M = BED_TILE_M / SLEEPERS_PER_TILE
/** 水渍图沿线多长重复一次，必须是灯距的整数倍 */
export const STAIN_EVERY_M = 40
/** 细颗粒贴图的边长 */
export const GRAIN_TILE_M = 0.5

// ---- 算像素：纯函数，不碰画布 ----

export interface Pixels { readonly width: number; readonly height: number; readonly data: Uint8ClampedArray<ArrayBuffer> }
/** surface 的 G 是粗糙度，B 是金属度，three 按这个次序读 */
export interface SurfacePixels { readonly color: Pixels; readonly normal: Pixels; readonly surface: Pixels }
interface Texel { readonly heightM: number; readonly tone: number; readonly roughness: number }

const clamp01 = (x: number) => Math.max(0, Math.min(1, x))
const smooth = (from: number, to: number, x: number) => {
  const t = clamp01((x - from) / (to - from))
  return t * t * (3 - 2 * t)
}

/** 整数格点上的固定随机数，0..1 */
export function scatter(ix: number, iy: number, seed: number): number {
  let h = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1274126177)
  h = Math.imul(h ^ (h >>> 13), 1103515245)
  return ((h ^ (h >>> 16)) >>> 0) / 2 ** 32
}

/** 首尾相接的分形噪声，0..1。cellsU、cellsV 是最粗一层的格数 */
function noise(u: number, v: number, cellsU: number, cellsV: number, seed: number, octaves: number): number {
  let sum = 0, weight = 0.5, total = 0
  for (let octave = 0; octave < octaves; octave++, cellsU *= 2, cellsV *= 2, weight /= 2) {
    const x = u * cellsU, y = v * cellsV, ix = Math.floor(x), iy = Math.floor(y)
    const fx = x - ix, fy = y - iy, sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy)
    const x0 = ix % cellsU, x1 = (ix + 1) % cellsU, y0 = iy % cellsV, y1 = (iy + 1) % cellsV
    const top = scatter(x0, y0, seed + octave) * (1 - sx) + scatter(x1, y0, seed + octave) * sx
    const bottom = scatter(x0, y1, seed + octave) * (1 - sx) + scatter(x1, y1, seed + octave) * sx
    sum += weight * (top * (1 - sy) + bottom * sy)
    total += weight
  }
  return sum / total
}

function paint(width: number, height: number, rgb: (u: number, v: number) => readonly [number, number, number]): Pixels {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = rgb((x + 0.5) / width, (y + 0.5) / height)
      data.set([r * 255, g * 255, b * 255, 255], (y * width + x) * 4)
    }
  }
  return { width, height, data }
}

/** 由高度算法线。texel 的 u、v 都是 0..1 */
function bakeSurface(size: number, widthM: number, lengthM: number, tint: readonly [number, number, number], texel: (u: number, v: number) => Texel): SurfacePixels {
  const heights = new Float32Array(size * size)
  const color = new Uint8ClampedArray(size * size * 4), normal = new Uint8ClampedArray(size * size * 4), surface = new Uint8ClampedArray(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x, { heightM, tone, roughness } = texel((x + 0.5) / size, (y + 0.5) / size)
      heights[i] = heightM
      color.set([tint[0] * tone * 255, tint[1] * tone * 255, tint[2] * tone * 255, 255], i * 4)
      surface.set([255, roughness * 255, 0, 255], i * 4)
    }
  }
  const at = (x: number, y: number) => heights[(y + size) % size * size + (x + size) % size] ?? 0
  const stepU = 2 * widthM / size, stepV = 2 * lengthM / size
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = (at(x - 1, y) - at(x + 1, y)) / stepU, ny = (at(x, y - 1) - at(x, y + 1)) / stepV
      const scale = 127.5 / Math.sqrt(nx * nx + ny * ny + 1)
      normal.set([nx * scale + 127.5, ny * scale + 127.5, scale + 127.5, 255], (y * size + x) * 4)
    }
  }
  const wrap = (data: Uint8ClampedArray<ArrayBuffer>): Pixels => ({ width: size, height: size, data })
  return { color: wrap(color), normal: wrap(normal), surface: wrap(surface) }
}

/** 离边多近算凹进去：inner 以内到底，outer 以外是平的 */
const groove = (distanceM: number, innerM: number, outerM: number) => 1 - smooth(innerM, outerM, distanceM)

/** 螺栓手孔的中心（块内弧长、沿线，单位 m），推定。环缝两侧各三个，纵缝两侧各两个 */
const POCKETS = [0.62, 1.44, 2.26].flatMap((along) => [[along, 0.15], [along, 0.85]])
  .concat([0.17, BLOCK_M - 0.17].flatMap((along) => [[along, 0.36], [along, 0.64]]))
const POCKET_HALF_M = [0.08, 0.055] as const

/** 一块管片。u 沿圆周，v 沿线路 */
export function bakeRing(): SurfacePixels {
  return bakeSurface(512, BLOCK_M, 1, [0.62, 0.635, 0.625], (u, v) => {
    const along = u * BLOCK_M
    const joint = Math.max(groove(Math.min(v, 1 - v), 0.005, 0.016), groove(Math.min(along, BLOCK_M - along), 0.007, 0.022))
    let pocket = 0
    for (const [a = 0, b = 0] of POCKETS) {
      const inside = Math.min(POCKET_HALF_M[0] - Math.abs(along - a), POCKET_HALF_M[1] - Math.abs(v - b))
      if (inside > 0) pocket = Math.max(pocket, smooth(0, 0.018, inside))
    }
    const plug = groove(Math.hypot(along - BLOCK_M / 2, v - 0.5), 0.03, 0.042)
    const grain = noise(u, v, 24, 8, 11, 4), cloud = noise(u, v, 3, 2, 23, 3)
    return {
      // 真实手孔更深；压浅是免得斜面在远处闪成一个个亮点
      heightM: -0.01 * joint - 0.014 * pocket - 0.006 * plug + 0.0016 * grain,
      tone: (0.78 + 0.22 * cloud + 0.14 * (grain - 0.5)) * (1 - 0.55 * joint) * (1 - 0.42 * pocket) * (1 - 0.25 * plug),
      roughness: 0.72 + 0.2 * grain - 0.12 * cloud,
    }
  })
}

/** 短轨枕中心和半宽、排水沟半宽，推定。轨枕中心在钢轨正下方 */
const SLEEPER_CENTRE_M = 0.7525
const SLEEPER_HALF_M = [0.26, 0.12] as const
export const DITCH_HALF_M = 0.2

/** 道床板。u 横过轨道，v 沿线路。中间一条是排水沟 */
export function bakeBed(): SurfacePixels {
  return bakeSurface(512, BED_TILE_M, BED_TILE_M, [0.6, 0.6, 0.575], (u, v) => {
    const lateral = (u - 0.5) * BED_TILE_M
    const along = (v * SLEEPERS_PER_TILE % 1 - 0.5) * SLEEPER_EVERY_M
    const inside = Math.min(SLEEPER_HALF_M[0] - Math.abs(Math.abs(lateral) - SLEEPER_CENTRE_M), SLEEPER_HALF_M[1] - Math.abs(along))
    const sleeper = smooth(0, 0.012, inside), seam = groove(Math.abs(inside), 0.003, 0.014)
    const grain = noise(u, v, 40, 40, 31, 4), cloud = noise(u, v, 5, 3, 47, 4)
    const water = 1 - smooth(DITCH_HALF_M - 0.05, DITCH_HALF_M, Math.abs(lateral))
    const damp = Math.max(water, smooth(0.52, 0.66, cloud) * (1 - sleeper) * 0.85)
    // 轨旁铁锈和油污
    const grime = 1 - 0.4 * groove(Math.abs(Math.abs(lateral) - SLEEPER_CENTRE_M), 0.05, 0.24)
    return {
      heightM: 0.006 * sleeper - 0.006 * seam + 0.003 * grain * (1 - water) * (1 - 0.6 * damp),
      tone: (0.62 + 0.3 * cloud + 0.2 * (grain - 0.5) + 0.22 * sleeper) * (1 - 0.5 * damp) * (1 - 0.45 * seam) * grime,
      roughness: (0.8 + 0.16 * grain) * (1 - damp) + 0.09 * damp,
    }
  })
}

/** 小构件表面的细颗粒，只用法线 */
export function bakeGrain(): Pixels {
  return bakeSurface(256, GRAIN_TILE_M, GRAIN_TILE_M, [1, 1, 1], (u, v) => ({ heightM: 0.0012 * noise(u, v, 16, 16, 71, 3), tone: 1, roughness: 1 })).normal
}

/** 渗水和积灰。u 沿线 40 m，v 绕圆周；水往下淌，所以纹路顺着圆周。R 是湿的程度，G 是大块深浅 */
export function bakeStain(): Pixels {
  return paint(512, 256, (u, v) => {
    const wet = smooth(0.47, 0.66, noise(u, v, 64, 5, 83, 4)) * smooth(0.4, 0.58, noise(u, v, 10, 4, 97, 2))
    return [wet, noise(u, v, 16, 6, 101, 4), 0]
  })
}

const HALL_ROW = 0.97
const HALL_FROM_ROW = 0.9
/** 一圈占这几行。两头多画一点再隔开，缩小后拱顶才不会混进站内的亮 */
const TUBE_ROWS = { from: 0.04, count: 0.78 } as const
/** 绕圆心转过几分之几圈，从正上方顺时针。首尾是同一个角度，但行号不同 */
export const tubeRow = (turn: number): number => TUBE_ROWS.from + turn * TUBE_ROWS.count
/** 在灯影图上取哪一行：看它在圆心的哪个方向。站内另有均匀的一行 */
export function lightRow(lateral: number, height: number, isHall = false): number {
  if (isHall) return HALL_ROW
  const turn = Math.atan2(lateral, height - CENTRE_HEIGHT_M) / (2 * Math.PI)
  return tubeRow(turn < 0 ? turn + 1 : turn)
}

/** T09 预先算好的灯影，画面已不用它，留作实时灯光的基准：照度开过方，u 是一个灯距，灯在 u = 0 */
export function bakeLight(): Pixels {
  const lit = (u: number, row: number): number => {
    const angle = (row - TUBE_ROWS.from) / TUBE_ROWS.count * 2 * Math.PI, normal = [-Math.sin(angle), -Math.cos(angle)] as const
    const x = INNER_RADIUS_M * Math.sin(angle), y = CENTRE_HEIGHT_M + INNER_RADIUS_M * Math.cos(angle)
    let sum = 0
    for (let k = -3; k <= 4; k++) {
      const toLamp = [LAMP.lateral - x, LAMP.height - y, (k - u) * LAMP.everyM] as const
      const acrossM2 = toLamp[0] * toLamp[0] + toLamp[1] * toLamp[1], squareM = acrossM2 + toLamp[2] * toLamp[2]
      // 式子取自 docs/02 第 11.3 节。另加一项：灯罩挡住沿线方向的光，免得晃司机的眼，推定。灯间因此更暗
      sum += Math.max(0, toLamp[0] * normal[0] + toLamp[1] * normal[1]) / Math.sqrt(squareM) / (squareM + 1.5) * (acrossM2 / squareM)
    }
    return sum
  }
  /** 超过它就算最亮：灯紧贴着的那块墙本来就会过曝 */
  const PEAK = 0.16
  return paint(128, 128, (u, row) => {
    if (row > HALL_FROM_ROW) return [0.8, 0.82, 0.84]
    const value = Math.sqrt(clamp01((lit(u, row) + BOUNCE) / (PEAK + BOUNCE)))
    // 亮处偏暖，暗处偏冷
    return [value * (0.9 + 0.1 * value), value * (0.96 + 0.04 * value), value * (1 - 0.1 * value)]
  })
}

// ---- 建材质：要有画布和渲染器 ----

/** 小构件不用贴图区分，每个面自带颜色、粗糙度、金属度和发光 */
export interface Finish { readonly color: Color; readonly roughness: number; readonly metalness: number; readonly glow: number }
export const finish = (hex: number, roughness: number, metalness = 0, glow = 0): Finish => ({ color: new Color(hex), roughness, metalness, glow })

export interface TunnelMaterials { readonly ring: Material; readonly bed: Material; readonly parts: Material }
export interface TunnelKit extends TunnelMaterials {
  /** 隧道自己的反射环境，朝北画的；用时按线路方向转 */
  readonly environment: Texture
  dispose(): void
}

const ANISOTROPY = 8

/** 随画质档变的几个数，各材质共用同一份 */
export interface GradeUniforms {
  /** 发光面要乘多少。色调映射会把亮处压低，灯体不补就发灰 */
  readonly glowGain: { value: number }
  /** 站灯颜色的乘方，1 是原色。着色器里不用，换站时算 */
  readonly tintPower: { value: number }
}
export const createGradeUniforms = (): GradeUniforms => ({ glowGain: { value: 1 }, tintPower: { value: 1 } })
/** 只补灯体本身。车厢里、楼梯口那些微微发亮的面照旧，不然会一起烧白 */
const GAINED_GLOW = 'max(vFinish.z, 0.0) * mix(1.0, glowGain, smoothstep(0.85, 1.0, vFinish.z))'
/** 细缝：不发光，发光那一格改存缝宽，记成负数。站里按它把远处的缝淡进板面 */
export const seam = (hex: number, roughness: number, widthM: number): Finish => finish(hex, roughness, 0, -widthM)
/** 墙板和吊顶板的平均颜色 */
const PANEL_COLOR = 0xb0b7b5
/** 缝不到一个像素宽时，画出来是断断续续的虚线，一动就闪。照它占几分之一个像素淡掉，和多重采样的结果一样，又不花钱 */
const FADE_SEAM = `
  vec2 seamPixelM = fwidth(vStationAt.yz);
  if (vFinish.z < 0.0) diffuseColor.rgb = mix(PANEL_TONE, diffuseColor.rgb, clamp(-vFinish.z / max(max(seamPixelM.x, seamPixelM.y), 0.0001), 0.0, 1.0));`

export function createTunnelMaterials(renderer: WebGLRenderer, lamps: LampUniforms = createLampUniforms(), grade: GradeUniforms = createGradeUniforms()): TunnelKit {
  const textures: Texture[] = []
  const upload = (pixels: Pixels, isColor = false): Texture => {
    const texture = new CanvasTexture(toCanvas(pixels))
    texture.flipY = false // 第 0 行就是 v = 0
    texture.wrapS = texture.wrapT = RepeatWrapping
    texture.anisotropy = ANISOTROPY
    if (isColor) texture.colorSpace = SRGBColorSpace
    textures.push(texture)
    return texture
  }

  const uniforms = { ...lamps, ...grade, stainMap: { value: upload(bakeStain()) } }
  const surfaced = ({ color, normal, surface }: SurfacePixels) =>
    new MeshStandardMaterial({ map: upload(color, true), normalMap: upload(normal), roughnessMap: upload(surface) })
  const ring = extend(surfaced(bakeRing()), uniforms, 'ring')
  const bed = extend(surfaced(bakeBed()), uniforms, 'bed')
  const parts = extend(new MeshStandardMaterial({ vertexColors: true, normalMap: upload(bakeGrain()), normalScale: new Vector2(0.5, 0.5) }), uniforms, 'parts')
  const environment = createEnvironment(renderer)

  return {
    ring, bed, parts, environment: environment.texture,
    dispose() {
      for (const item of [ring, bed, parts, environment, ...textures]) item.dispose()
    },
  }
}

function toCanvas({ width, height, data }: Pixels): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('浏览器不支持二维画布')
  context.putImageData(new ImageData(data, width, height), 0, 0)
  return canvas
}

/** 在标准材质上加四样：每一点的里程、按里程算的灯光、小构件每个面的质地、水渍 */
function extend(material: MeshStandardMaterial, uniforms: LampUniforms & GradeUniforms & { readonly stainMap: { value: Texture } }, kind: 'ring' | 'bed' | 'parts'): MeshStandardMaterial {
  const isRing = kind === 'ring', isParts = kind === 'parts', everyM = LAMP.everyM.toFixed(1)
  /** 水渍在各种表面上的轻重，推定 */
  const wetness = isParts ? '0.45' : isRing ? '0.95' : '0.7'
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec2 uv1; attribute float chainM; uniform float lampFromM; varying vec2 vStainAt; varying float vLampS;
        ${isRing ? 'attribute float ringM;' : ''}
        ${isParts ? 'attribute vec3 finish; varying vec3 vFinish;' : ''}`)
      .replace('#include <uv_vertex>', `#include <uv_vertex>
        // 先减掉表头的里程再插值，数值小，单精度够用
        vStainAt = uv1; vLampS = chainM - lampFromM;
        ${isRing ? `vStainAt.x += ringM / ${everyM}; vLampS += uv1.x * ${everyM};` : ''}
        ${isParts ? 'vFinish = finish;' : ''}`)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D stainMap; uniform float glowGain; varying vec2 vStainAt; varying float vLampS;
        ${LAMP_GLSL}
        ${isParts ? 'varying vec3 vFinish;' : ''}`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
        ${isParts ? `roughnessFactor = vFinish.x; metalnessFactor = vFinish.y; totalEmissiveRadiance += diffuseColor.rgb * ${GAINED_GLOW};` : ''}
        // 换回整圈的比例，拱顶首尾才接得上
        vec4 stained = texture2D(stainMap, vec2(vStainAt.x * ${(LAMP.everyM / STAIN_EVERY_M).toFixed(4)}, (vStainAt.y - ${TUBE_ROWS.from.toFixed(4)}) / ${TUBE_ROWS.count.toFixed(4)}));
        // 车轮天天碾过的轨面磨得光亮，留不住水渍和锈斑，也没有粗糙的颗粒
        float worn = ${isParts ? 'vFinish.y * (1.0 - smoothstep(0.34, 0.5, vFinish.x))' : '0.0'};
        float wet = stained.r * ${wetness} * (1.0 - worn);
        diffuseColor.rgb *= mix(0.72 + 0.56 * stained.g, 1.0, worn) * (1.0 - 0.55 * wet);
        roughnessFactor = mix(roughnessFactor, 0.2, wet);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        normal = normalize(mix(normal, nonPerturbedNormal, worn));`)
      .replace('#include <lights_fragment_begin>', `#include <lights_fragment_begin>
        float lampS = vLampS;
        ${LAMP_DIRECT_GLSL}`)
      .replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>
        ${LAMP_INDIRECT_GLSL}`)
  }
  // 三种改法不同，程序不能混用
  material.customProgramCacheKey = () => `tunnel-${kind}`
  return material
}

// ---- 车站 ----

/** 吊顶灯带：四条，沿线拉通。位置为推定，照度也按这四条算 */
export const STATION_LAMPS = { laterals: [-3.1, -5.6, -7.2, -9.7], heightM: 4.24, halfWidthM: 0.13 } as const
/** 地砖贴图的边长，两块砖 */
export const FLOOR_TILE_M = 1.6

/** 磨光地砖：灰底细点，缝略深。u 横过站台，v 沿线路 */
export function bakeFloor(): SurfacePixels {
  return bakeSurface(512, FLOOR_TILE_M, FLOOR_TILE_M, [0.6, 0.605, 0.59], (u, v) => {
    const edge = (x: number) => Math.min(x * 2 % 1, 1 - x * 2 % 1) * FLOOR_TILE_M / 2
    const joint = groove(Math.min(edge(u), edge(v)), 0.002, 0.006)
    const tile = scatter(Math.floor(u * 2), Math.floor(v * 2), 59)
    const speck = noise(u, v, 128, 128, 61, 2), cloud = noise(u, v, 4, 4, 67, 3)
    return {
      heightM: -0.0012 * joint,
      tone: (0.86 + 0.1 * tile + 0.24 * (speck - 0.5) + 0.12 * (cloud - 0.5)) * (1 - 0.45 * joint),
      roughness: 0.2 + 0.12 * cloud + 0.1 * tile + 0.45 * joint,
    }
  })
}

/** 车站里一处地方，用来算光：origin 是站中心的轨面，相对场景原点 */
export interface StationLight { readonly origin: Vector3; readonly heading: number; readonly halfLengthM: number; readonly tint: readonly [number, number, number] }
export interface StationMaterials {
  /** 结构、列车：每个面自带颜色和质地 */
  readonly parts: Material
  readonly floor: Material
  readonly signs: Material
  readonly people: Material
  /** 高档站台灯投影时，用它画人的深度 */
  readonly peopleDepth: Material
  /** 脚下和柱脚的影子 */
  readonly shadow: Material
  /** 每帧调用。同一时刻最多看得见一座站 */
  light(station: StationLight): void
  /** 仿真时刻。人的小动作跟着它，暂停就停 */
  setTime(timeS: number): void
  dispose(): void
}

/** 灯带照度换算成画面亮度，推定，按观感取 */
const STATION_INTENSITY = 1.5
const glslFloat = (x: number) => x.toFixed(4)

interface LitUniforms { readonly stationOrigin: { value: Vector3 }; readonly stationAxis: { value: Vector2 }; readonly stationTint: { value: Vector3 }; readonly stationHalfM: { value: number } }

/** 顶点着色器里换到站内坐标：横向、离轨面高、沿线离站中心。灯带沿线拉通，所以只看断面就能算照度 */
const LIT_VERTEX = `
  vec4 litAt = vec4(transformed, 1.0);
  vec3 litNormal = objectNormal;
  #ifdef USE_INSTANCING
    litAt = instanceMatrix * litAt;
    litNormal = mat3(instanceMatrix) * litNormal;
  #endif
  vec3 fromStation = (modelMatrix * litAt).xyz - stationOrigin;
  vec2 stationAhead = vec2(stationAxis.y, -stationAxis.x);
  vStationAt = vec3(dot(fromStation.xz, stationAxis), fromStation.y, dot(fromStation.xz, stationAhead));
  vStationNormal = vec3(dot(litNormal.xz, stationAxis), litNormal.y, dot(litNormal.xz, stationAhead));
  // 镜头离站口 5 m 起光晕渐显，60 m 外最强
  vStationHalo = 1.3 * smoothstep(5.0, 60.0, abs(dot(cameraPosition.xz - stationOrigin.xz, stationAhead)) - stationHalfM);`

/** 无限长灯带在单位长度上的照度，加一份四壁反射的底光；灯只朝下照 */
const LIT_FRAGMENT = `
  float stationOpen = 1.0;
  vec3 stationIrradiance() {
    vec3 n = normalize(vStationNormal);
    float beyond = max(0.0, abs(vStationAt.z) - stationHalfM);
    // 站外：灯照不进隧道深处，留一点底光
    float inside = exp(-beyond / 7.0);
    float sum = 0.0;
    for (int i = 0; i < ${STATION_LAMPS.laterals.length}; i++) {
      vec2 toLamp = vec2(STATION_LAMP[i], ${glslFloat(STATION_LAMPS.heightM)}) - vStationAt.xy;
      float r = sqrt(dot(toLamp, toLamp) + 0.06);
      vec2 l = toLamp / r;
      sum += (max(dot(n.xy, l), 0.0) * 2.0 + abs(n.z) * 0.8) * clamp(l.y * 1.15, 0.0, 1.0) / (r + 0.35);
    }
    // 站台边以外是低处的道床，越往下越暗；站台檐下更暗
    float isPit = smoothstep(${glslFloat(-1.62)}, ${glslFloat(-1.55)}, vStationAt.x) + 1.0 - smoothstep(-11.25, -11.18, vStationAt.x);
    float depth = smoothstep(-0.4, 1.6, vStationAt.y);
    float under = (1.0 - isPit) * (1.0 - smoothstep(0.86, 0.92, vStationAt.y));
    stationOpen = mix(1.0, 0.25 + 0.75 * depth, clamp(isPit, 0.0, 1.0)) * (1.0 - 0.88 * under) * (0.04 + 0.96 * inside);
    float bounce = 0.17 + 0.06 * n.y;
    return stationTint * (sum + bounce) * stationOpen * ${glslFloat(STATION_INTENSITY)} * 3.14159265;
  }`

/** 让标准材质按车站的灯带受光。finish 为 true 时，每个面另带粗糙度、金属度和发光 */
function litByStation(material: MeshStandardMaterial, uniforms: LitUniforms & GradeUniforms & { readonly peopleTime?: { value: number } }, kind: string, { hasFinish = false, vertexHead = '', beginVertex = '', beginNormal = '' } = {}): MeshStandardMaterial {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        uniform vec3 stationOrigin; uniform vec2 stationAxis; uniform float stationHalfM;
        varying vec3 vStationAt; varying vec3 vStationNormal; varying float vStationHalo;
        ${hasFinish ? 'attribute vec3 finish; varying vec3 vFinish;' : ''}
        ${vertexHead}`)
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>\n${beginNormal}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${beginVertex}`)
      .replace('#include <project_vertex>', `#include <project_vertex>\n${LIT_VERTEX}\n${hasFinish ? 'vFinish = finish;' : ''}`)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform vec3 stationTint; uniform float stationHalfM; uniform float glowGain;
        varying vec3 vStationAt; varying vec3 vStationNormal; varying float vStationHalo;
        ${hasFinish ? 'varying vec3 vFinish;' : ''}
        const float STATION_LAMP[${STATION_LAMPS.laterals.length}] = float[](${STATION_LAMPS.laterals.map(glslFloat).join(', ')});
        ${LIT_FRAGMENT}`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
        ${hasFinish ? `${FADE_SEAM.replace('PANEL_TONE', glslColor(PANEL_COLOR))} roughnessFactor = vFinish.x; metalnessFactor = vFinish.y; totalEmissiveRadiance += diffuseColor.rgb * stationTint * ${GAINED_GLOW};` : ''}`)
      .replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>
        irradiance += stationIrradiance();
        iblIrradiance *= stationOpen;
        radiance *= stationTint * stationOpen;`)
    // 从站外看，站里的雾被灯照亮，灯本身也穿得更远，所以隧道里先看到一团光；进了站就没有这层光晕。
    // 雾全满的地方仍然全遮住，分段换上来时不会闪
    shader.fragmentShader = shader.fragmentShader.replace('#include <fog_fragment>', `
        #ifdef USE_FOG
          float hazed = smoothstep(fogNear, fogFar, vFogDepth);
          float thin = ${hasFinish ? 'mix(hazed, hazed * hazed * hazed, max(vFinish.z, 0.0))' : 'hazed'};
          gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, thin) + stationTint * vStationHalo * hazed * (1.0 - hazed);
        #endif`)
  }
  material.customProgramCacheKey = () => `station-${kind}`
  return material
}

/** 四套中性配色，每套依次是肤、上衣、下装、鞋和头发、包 */
const PEOPLE_COLORS = [
  [0xb98d72, 0x4a5560, 0x2a2e34, 0x1b1a1a, 0x5b5148],
  [0xc79c80, 0x8b8577, 0x3b3f45, 0x2a211d, 0x39444a],
  [0xa87a5f, 0x59685f, 0x4a443d, 0x161616, 0x6b6257],
  [0xd0a78c, 0xa3a7a8, 0x30384a, 0x33271f, 0x4d4a55],
] as const
const PEOPLE_SLOTS = 5
const glslColor = (hex: number) => {
  const { r, g, b } = new Color(hex)
  return `vec3(${[r, g, b].map(glslFloat).join(', ')})`
}
/** stance 是步子的相位、步幅、每人不同的数和配色；limb 是摆动方向、关节高度和是不是头 */
const PEOPLE_VERTEX = {
  head: `
    attribute float slot; attribute vec3 limb; attribute vec4 stance;
    uniform float peopleTime;
    const vec3 PEOPLE_COLOR[${PEOPLE_COLORS.length * PEOPLE_SLOTS}] = vec3[](${PEOPLE_COLORS.flat().map(glslColor).join(', ')});
    mat2 peopleTurn(float angle) { float c = cos(angle), s = sin(angle); return mat2(c, s, -s, c); }`,
  pose: `
    float peopleSeed = stance.z * 6.2832;
    float peopleSwing = limb.x * (sin(stance.x) * stance.y * 0.38 + sin(peopleTime * 0.7 + peopleSeed) * 0.02);
    float peopleLook = limb.z * (1.0 - 0.7 * stance.y) * 0.45 * sin(peopleTime * 0.31 + peopleSeed) * sin(peopleTime * 0.17 + peopleSeed * 2.0);`,
  normal: `
    objectNormal.yz = peopleTurn(peopleSwing) * objectNormal.yz;
    objectNormal.xz = peopleTurn(peopleLook) * objectNormal.xz;`,
  position: `
    transformed.y -= limb.y;
    transformed.yz = peopleTurn(peopleSwing) * transformed.yz;
    transformed.y += limb.y;
    transformed.xz = peopleTurn(peopleLook) * transformed.xz;
    // 重心慢慢左右换，胸口随呼吸起伏，脚不动。迈开腿时身子跟着低下去，脚才踩得到地
    float peopleHeight = clamp(position.y / 1.7, 0.0, 1.0);
    transformed.x += (1.0 - stance.y) * 0.014 * peopleHeight * sin(peopleTime * 0.55 + peopleSeed);
    transformed.z -= (1.0 - stance.y) * 0.004 * peopleHeight * sin(peopleTime * 1.6 + peopleSeed);
    transformed.y -= 0.83 * (1.0 - cos(sin(stance.x) * stance.y * 0.38));`,
  color: `
    vColor.rgb = PEOPLE_COLOR[int(stance.w + 0.5) * ${PEOPLE_SLOTS} + int(slot + 0.5)];`,
} as const

/** 投影用的人：姿势和画出来的一样，只写深度 */
function createPeopleDepth(peopleTime: { value: number }): Material {
  const material = new MeshDepthMaterial()
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { peopleTime })
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${PEOPLE_VERTEX.head}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${PEOPLE_VERTEX.pose}${PEOPLE_VERTEX.position}`)
  }
  material.customProgramCacheKey = () => 'people-depth'
  return material
}

/** 站内材质。signs 是标牌底图，归这里释放 */
export function createStationMaterials(renderer: WebGLRenderer, signs: Texture, grade: GradeUniforms = createGradeUniforms()): StationMaterials {
  const textures: Texture[] = [signs]
  const upload = (pixels: Pixels, isColor = false): Texture => {
    const texture = new CanvasTexture(toCanvas(pixels))
    texture.flipY = false // 第 0 行就是 v = 0
    texture.wrapS = texture.wrapT = RepeatWrapping
    texture.anisotropy = ANISOTROPY
    if (isColor) texture.colorSpace = SRGBColorSpace
    textures.push(texture)
    return texture
  }
  const uniforms: LitUniforms & GradeUniforms = { ...grade, stationOrigin: { value: new Vector3() }, stationAxis: { value: new Vector2(1, 0) }, stationTint: { value: new Vector3(1, 1, 1) }, stationHalfM: { value: 93 } }
  const environment = createStationEnvironment(renderer)
  const common = { vertexColors: true, envMap: environment.texture }
  const { color, normal, surface } = bakeFloor()
  const floor = litByStation(new MeshStandardMaterial({ ...common, map: upload(color, true), normalMap: upload(normal), roughnessMap: upload(surface) }), uniforms, 'floor')
  const parts = litByStation(new MeshStandardMaterial({ ...common, envMapIntensity: 0.7 }), uniforms, 'parts', { hasFinish: true })
  // 牌子上的字照原色画，不经过色调映射，黑白反差才不变
  const signage = new MeshBasicMaterial({ map: signs, toneMapped: false }), peopleTime = { value: 0 }
  // 站牌的字和台面上的一样，合成时不抹
  signage.onBeforeCompile = (shader) => { shader.fragmentShader = shader.fragmentShader.replace('#include <dithering_fragment>', '#include <dithering_fragment>\ngl_FragColor.a = 0.0;') }
  signage.customProgramCacheKey = () => 'station-signs'
  const people = litByStation(new MeshStandardMaterial({ ...common, roughness: 0.8, envMapIntensity: 0.5 }), { ...uniforms, peopleTime }, 'people', {
    vertexHead: PEOPLE_VERTEX.head, beginNormal: PEOPLE_VERTEX.pose + PEOPLE_VERTEX.normal, beginVertex: PEOPLE_VERTEX.position + PEOPLE_VERTEX.color,
  })
  const shadow = new MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, toneMapped: false }), peopleDepth = createPeopleDepth(peopleTime)
  return {
    parts, floor, signs: signage, people, peopleDepth, shadow,
    setTime(timeS) { peopleTime.value = timeS },
    light({ origin, heading, halfLengthM, tint }) {
      uniforms.stationOrigin.value.copy(origin)
      uniforms.stationAxis.value.set(Math.cos(heading), Math.sin(heading))
      const [r, g, b] = tint, power = grade.tintPower.value
      uniforms.stationTint.value.set(r ** power, g ** power, b ** power)
      uniforms.stationHalfM.value = halfLengthM
      for (const material of [floor, parts, people]) material.envMapRotation.y = -heading
    },
    dispose() {
      for (const item of [floor, parts, people, peopleDepth, shadow, signage, environment, ...textures]) item.dispose()
    },
  }
}

/**
 * 画一张环境图。画具连同着色程序留到拆环境图时再放：刚编好的程序，浏览器过一会儿还要自己回头查一遍，
 * 当场删掉，它查不到就在控制台报一串错。留着还能给下一张环境图接着用，不必重编。占显存的草稿图当场还掉
 */
function bakeEnvironment(renderer: WebGLRenderer, tools: readonly { dispose(): void }[], draw: (generator: PMREMGenerator) => WebGLRenderTarget): { readonly texture: Texture; dispose(): void } {
  const generator = new PMREMGenerator(renderer), target = draw(generator)
  // 三方库没有单独还草稿图的办法，只能点名。换了版本找不到它，也只是晚一点还
  ;(generator as unknown as { readonly _sourceTarget?: WebGLRenderTarget | null })._sourceTarget?.dispose()
  return { texture: target.texture, dispose() { for (const item of [target, generator, ...tools]) item.dispose() } }
}

/** 站在站台上往四周看：灰的吊顶、墙和四条灯带，朝北画，用时按线路方向转 */
function createStationEnvironment(renderer: WebGLRenderer): { readonly texture: Texture; dispose(): void } {
  const LENGTH_M = 160, MIDDLE_M = -6.4
  const wall = new MeshBasicMaterial({ color: new Color(0.16, 0.165, 0.165), side: BackSide }), glow = new MeshBasicMaterial({ color: new Color(6, 6, 6) })
  const room = new BoxGeometry(18, 4.4, LENGTH_M), strip = new BoxGeometry(2 * STATION_LAMPS.halfWidthM, 0.05, LENGTH_M)
  const scene = new Scene(), shell = new Mesh(room, wall)
  shell.position.set(0, 2.1, 0)
  scene.add(shell)
  for (const lateral of STATION_LAMPS.laterals) {
    const lamp = new Mesh(strip, glow)
    lamp.position.set(lateral - MIDDLE_M, 4.2, 0)
    scene.add(lamp)
  }
  return bakeEnvironment(renderer, [wall, glow, room, strip], (generator) => generator.fromScene(scene, 0.02, 0.1, 200, { position: new Vector3(0, 1.1, 0) }))
}

/** 从道床往四周看到的隧道：暗的圆管加左上一排灯。只画一次，钢轨和水面靠它有高光 */
function createEnvironment(renderer: WebGLRenderer): { readonly texture: Texture; dispose(): void } {
  const HALF_LENGTH_M = 80
  const wall = new MeshBasicMaterial({ color: new Color(0.03, 0.034, 0.036), side: BackSide })
  /** 灯比照亮的墙亮几百倍，所以超过 1 */
  const glow = new MeshBasicMaterial({ color: new Color(28, 29, 26) })
  const tube = new CylinderGeometry(INNER_RADIUS_M, INNER_RADIUS_M, 2 * HALF_LENGTH_M, 24, 1, true)
  // 环境图不随车走，灯画长一些，轨面上才是连着的一道光；明暗起伏由灯影图给
  const box = new BoxGeometry(0.4, 0.2, 6)
  const scene = new Scene()
  const shell = new Mesh(tube, wall)
  shell.rotation.x = Math.PI / 2
  shell.position.y = CENTRE_HEIGHT_M
  scene.add(shell)
  for (let z = -HALF_LENGTH_M + LAMP.everyM / 2; z < HALF_LENGTH_M; z += LAMP.everyM) {
    const lamp = new Mesh(box, glow)
    lamp.position.set(LAMP.lateral, LAMP.height, z)
    scene.add(lamp)
  }
  return bakeEnvironment(renderer, [wall, glow, tube, box], (generator) => generator.fromScene(scene, 0.03, 0.1, 100, { position: new Vector3(0, 0.2, 0) }))
}

// ---- 驾驶台上的字 ----
// 全部的字画在一张图集里，三维面板上每块字取其中一格。排格子是纯计算，画字才要画布。

export const ATLAS_PX = 1024
/** 1 m 面板上多少像素：1080p、像素比 2 时仍不放大 */
const ATLAS_PX_PER_M = 2400
/** 格子之间留空，缩小后邻格才不会渗进来 */
const ATLAS_GAP_PX = 6

/** 一处标注：字和它在面板上占的大小 */
export interface Label { readonly id: string; readonly text: string; readonly widthM: number; readonly heightM: number }
/** 图集里的一格。v 从上往下 */
export interface Glyph { readonly u0: number; readonly v0: number; readonly u1: number; readonly v1: number; readonly widthM: number; readonly heightM: number }
export interface Glyphs {
  readonly labels: readonly Label[]
  readonly cells: ReadonlyMap<string, Glyph>
  /** 没有这个编号就报错。另有全空的 blank 和全满的 solid */
  of(id: string): Glyph
}
export const DIGIT_LABELS: readonly Label[] = [...'0123456789+−%'].map((text) => ({ id: `digit-${text}`, text, widthM: 0.017, heightM: 0.028 }))

/** 从左到右、从上到下排，高的先排。排不下就报错 */
export function layoutLabels(labels: readonly Label[]): Glyphs {
  const cells = new Map<string, Glyph>()
  let left = ATLAS_GAP_PX, top = ATLAS_GAP_PX, rowPx = 0
  const place = (id: string, widthPx: number, heightPx: number, widthM: number, heightM: number): void => {
    if (left + widthPx + ATLAS_GAP_PX > ATLAS_PX) {
      left = ATLAS_GAP_PX
      top += rowPx + ATLAS_GAP_PX
      rowPx = 0
    }
    if (left + widthPx + ATLAS_GAP_PX > ATLAS_PX || top + heightPx + ATLAS_GAP_PX > ATLAS_PX) throw new RangeError(`图集放不下 ${id}`)
    cells.set(id, { u0: left / ATLAS_PX, v0: top / ATLAS_PX, u1: (left + widthPx) / ATLAS_PX, v1: (top + heightPx) / ATLAS_PX, widthM, heightM })
    left += widthPx + ATLAS_GAP_PX
    rowPx = Math.max(rowPx, heightPx)
  }
  place('blank', 8, 8, 0.01, 0.01)
  place('solid', 8, 8, 0.01, 0.01)
  for (const { id, widthM, heightM } of [...labels].sort((a, b) => b.heightM - a.heightM)) {
    place(id, Math.ceil(widthM * ATLAS_PX_PER_M), Math.ceil(heightM * ATLAS_PX_PER_M), widthM, heightM)
  }
  return {
    labels, cells,
    of(id) {
      const cell = cells.get(id)
      if (!cell) throw new Error(`图集里没有 ${id}`)
      return cell
    },
  }
}

/** 白字黑底。字按格子大小缩放，不出格 */
function paintLabels({ labels, of }: Glyphs): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = ATLAS_PX
  const context = canvas.getContext('2d')
  if (!context) throw new Error('浏览器不支持二维画布')
  context.fillRect(0, 0, ATLAS_PX, ATLAS_PX)
  context.fillStyle = '#fff'
  context.textAlign = 'center'
  context.textBaseline = 'alphabetic'
  const solid = of('solid')
  context.fillRect(solid.u0 * ATLAS_PX - 2, solid.v0 * ATLAS_PX - 2, 12, 12) // 多涂一圈，缩小后边上也是满的
  for (const { id, text } of labels) {
    const { u0, v0, u1, v1 } = of(id), widthPx = (u1 - u0) * ATLAS_PX, heightPx = (v1 - v0) * ATLAS_PX
    const font = (px: number) => `600 ${px}px system-ui, "PingFang SC", "Microsoft YaHei", sans-serif`
    context.font = font(heightPx)
    const { width } = context.measureText(text), size = heightPx * Math.min(0.96, 0.98 * widthPx / width)
    context.font = font(size)
    // 中文和数字的可见高度都约为字号的 0.73 至 0.86，按量出来的上下沿居中
    const { actualBoundingBoxAscent: up, actualBoundingBoxDescent: down } = context.measureText(text)
    context.fillText(text, (u0 + u1) / 2 * ATLAS_PX, (v0 + v1) / 2 * ATLAS_PX + (up - down) / 2)
  }
  return canvas
}

// ---- 驾驶台 ----

/** 会亮的按钮或灯 */
export interface KeyMaterial {
  readonly material: Material
  /** 0 灭、1 全亮。litHex 是亮起来的颜色 */
  setGlow(glow: number, litHex?: number): void
  dispose(): void
}
export interface CabMaterials {
  /** 哑光塑料、喷漆或拉丝金属、橡胶、不反光的黑。每个面自带颜色 */
  readonly plastic: Material; readonly metal: Material; readonly rubber: Material; readonly dark: Material
  /** 面板上印的字，自带背光，灯灭了也读得出 */
  readonly text: Material
  readonly lens: Material; readonly limit: Material; readonly speed: Material
  /** 挡风玻璃上的灰尘和仪表倒影 */
  readonly dust: Material; readonly reflection: Material
  key(id: string, capHex: number, inkHex: number): KeyMaterial
  /** 玻璃上的灰尘有多亮，1 是平时 */
  lightDust(level: number): void
  /** 灯或读数变了才重画倒影 */
  paintReflection(marks: readonly GlowMark[]): void
  readonly environment: Texture
  dispose(): void
}

/** 贴图边长，单位 m */
const PLASTIC_TILE_M = 0.045
const BRUSHED_TILE_M = 0.09
const REFLECTION_PX = { width: 256, height: 56 } as const
/** 玻璃有厚度，倒影是虚的：边缘这么多像素里渐隐 */
const REFLECTION_SOFT_PX = 2.5
/** docs/02 第 11.4 节 */
export const REFLECTION_STRENGTH = 0.04

/** 磨砂塑料的细皮纹 */
export const bakePlastic = (): Pixels =>
  bakeSurface(256, PLASTIC_TILE_M, PLASTIC_TILE_M, [1, 1, 1], (u, v) => ({ heightM: 0.00016 * noise(u, v, 40, 40, 131, 3), tone: 1, roughness: 1 })).normal
/** 喷漆铝板：细小的横向纹路，加一点磨损 */
export function bakeBrushed(): SurfacePixels {
  return bakeSurface(256, BRUSHED_TILE_M, BRUSHED_TILE_M, [1, 1, 1], (u, v) => {
    const grain = noise(u, v, 4, 128, 151, 2), wear = noise(u, v, 5, 5, 163, 4)
    return { heightM: 0.00005 * grain, tone: 0.93 + 0.07 * wear, roughness: 0.34 + 0.16 * grain + 0.14 * wear }
  })
}
/** 玻璃上的微尘：零星小点，靠边略多，再加雨刮留下的淡弧。只有很低的不透明度 */
export function bakeDust(): Pixels {
  return paint(512, 256, (u, v) => {
    const edge = 1 - smooth(0, 0.16, Math.min(u, 1 - u, v, 1 - v)), haze = noise(u, v, 6, 4, 173, 3)
    const speck = scatter(Math.floor(u * 512), Math.floor(v * 256), 181) > 0.9945 ? 0.75 : 0
    const arc = groove(Math.abs(Math.hypot((u - 0.42) * 2, v - 1.25) - 1.08), 0.001, 0.007) * 0.16
    const value = clamp01(speck * (0.35 + 0.65 * haze) + 0.1 * edge * haze + 0.05 * haze + arc)
    return [value, value, value]
  })
}

/** 倒影里一块发光的长条。位置和大小都是 0..1，y 从台面下沿往上；turnRad 顺时针 */
export interface GlowMark { readonly x: number; readonly y: number; readonly width: number; readonly height: number; readonly turnRad: number; readonly hex: number; readonly strength: number }
/** 逐块叠加，边缘柔化。自己算像素，不用画布的模糊滤镜，同样的状态才逐像素相同 */
export function bakeGlow(marks: readonly GlowMark[], width: number, height: number): Pixels {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let i = 3; i < data.length; i += 4) data[i] = 255
  for (const { x, y, width: w, height: h, turnRad, hex, strength } of marks) {
    const centreX = x * width, centreY = (1 - y) * height, halfW = w * width / 2, halfH = h * height / 2, cos = Math.cos(turnRad), sin = Math.sin(turnRad)
    const reach = Math.hypot(halfW, halfH) + REFLECTION_SOFT_PX, rgb = [hex >> 16 & 255, hex >> 8 & 255, hex & 255]
    for (let row = Math.max(0, Math.floor(centreY - reach)); row < Math.min(height, centreY + reach); row++) {
      for (let column = Math.max(0, Math.floor(centreX - reach)); column < Math.min(width, centreX + reach); column++) {
        const dx = column + 0.5 - centreX, dy = row + 0.5 - centreY
        const outside = Math.max(Math.abs(dx * cos + dy * sin) - halfW, Math.abs(dy * cos - dx * sin) - halfH)
        const value = strength * (1 - smooth(-REFLECTION_SOFT_PX / 2, REFLECTION_SOFT_PX, outside)), at = (row * width + column) * 4
        for (const [k, channel] of rgb.entries()) data[at + k] = (data[at + k] ?? 0) + channel * value
      }
    }
  }
  return { width, height, data }
}

/** 窗洞在驾驶室坐标里的位置，单位 m。side 的 z 往后为正 */
export interface CabWindows {
  readonly front: { readonly z: number; readonly left: number; readonly right: number; readonly bottom: number; readonly top: number }
  readonly side: { readonly leftX: number; readonly rightX: number; readonly front: number; readonly back: number; readonly bottom: number; readonly top: number }
}
/** 隧道的灯照进驾驶室：坐标已换到驾驶室的灯表，和灯能进来的窗洞 */
export interface CabLight { readonly lamps: LampUniforms; readonly windows: CabWindows }

/** 玻璃透过来的一份，推定 */
const GLASS_PASSES = 0.85
/** 减闪时抹匀的那一份有多亮，按台面走完一个灯距的平均亮度对上；站内的光有多少落进驾驶室，推定，按观感取 */
const CAB_EVEN = 0.035
const CAB_STATION = { direct: 0.2, bounce: 0.5 } as const

/** 灯光只能从窗洞进来，所以台面上是会走的光斑。式子和灯表都与隧道相同，扫过的时刻也就相同 */
function litThroughWindows(material: MeshStandardMaterial, { lamps, windows: { front, side } }: CabLight, kind: string): void {
  const before = material.onBeforeCompile.bind(material), f = glslFloat
  material.onBeforeCompile = (shader, renderer) => {
    before(shader, renderer)
    Object.assign(shader.uniforms, lamps)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCabAt;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvCabAt = (modelMatrix * vec4(transformed, 1.0)).xyz;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vCabAt; uniform float lampFromM;
        ${LAMP_GLSL}
        // 灯有一米多长，窗洞的影子边是虚的
        float inHole(vec2 at, vec2 low, vec2 high) { vec2 a = smoothstep(low - 0.05, low + 0.05, at) * (1.0 - smoothstep(high - 0.05, high + 0.05, at)); return a.x * a.y; }
        float throughWindows(vec3 at, vec3 ray) {
          float open = 0.0;
          if (ray.z < -0.001) { vec3 p = at + ray * max(0.0, (${f(front.z)} - at.z) / ray.z); open = inHole(p.xy, vec2(${f(front.left)}, ${f(front.bottom)}), vec2(${f(front.right)}, ${f(front.top)})); }
          if (abs(ray.x) > 0.001) { vec3 p = at + ray * max(0.0, ((ray.x < 0.0 ? ${f(side.leftX)} : ${f(side.rightX)}) - at.x) / ray.x); open = max(open, inHole(p.zy, vec2(${f(side.front)}, ${f(side.bottom)}), vec2(${f(side.back)}, ${f(side.top)}))); }
          return open;
        }`)
      .replace('#include <lights_fragment_begin>', `#include <lights_fragment_begin>
        float lampS = -vCabAt.z - lampFromM;
        IncidentLight lampLight;
        lampLight.visible = true;
        for (int k = 0; k < 4; k++) {
          if (k >= lampCount) break;
          vec4 ray = lampRay(k, lampS, geometryPosition);
          if (ray.w <= 0.0) continue;
          float seen = throughWindows(vCabAt, (vec4(ray.xyz, 0.0) * viewMatrix).xyz);
          if (seen <= 0.0) continue;
          lampLight.direction = ray.xyz;
          lampLight.color = LAMP_COLOR * ray.w * seen * ${f(GLASS_PASSES)} * (1.0 - lampSteady);
          RE_Direct(lampLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
        }
        vec3 cabNormal = (vec4(geometryNormal, 0.0) * viewMatrix).xyz;
        float lampNear = mix(lampOf(floor(lampS / 10.0)).w, lampOf(floor(lampS / 10.0) + 1.0).w, fract(lampS / 10.0));
        // 灯在左前上方，抹匀以后大致从那边来
        irradiance += LAMP_COLOR * lampNear * lampSteady * ${f(CAB_EVEN)} * (0.25 + 0.75 * max(0.0, dot(cabNormal, vec3(-0.55, 0.62, -0.56))));
        vec2 areaLit = areaLight(geometryPosition, geometryNormal);
        irradiance += areaTint * (areaLit.x * ${f(CAB_STATION.direct)} + areaLit.y * ${f(CAB_STATION.bounce)} * (0.7 + 0.3 * cabNormal.y));`)
  }
  // 窗洞的位置写死在上面，换一间驾驶室就是另一份
  const holes = [front, side].flatMap((hole) => Object.values(hole)).join()
  material.customProgramCacheKey = () => `cab-lit-${kind}-${holes}`
}

/** 有字的地方 alpha 减到不满 1，合成时就不抹它，字才不会糊。画面最后总是不透明的，这个数只当记号 */
const CRISP = { blending: CustomBlending, blendSrc: SrcAlphaFactor, blendDst: OneMinusSrcAlphaFactor, blendSrcAlpha: ZeroFactor, blendDstAlpha: OneMinusSrcAlphaFactor } as const

/** 台面的几张图每次算出来都一样，换驾驶室时不再算 */
let bakedCab: { readonly dust: HTMLCanvasElement; readonly skin: HTMLCanvasElement; readonly color: HTMLCanvasElement; readonly surface: HTMLCanvasElement; readonly normal: HTMLCanvasElement } | null = null
function cabImages(): NonNullable<typeof bakedCab> {
  if (bakedCab) return bakedCab
  const { color, surface, normal } = bakeBrushed()
  return bakedCab = { dust: toCanvas(bakeDust()), skin: toCanvas(bakePlastic()), color: toCanvas(color), surface: toCanvas(surface), normal: toCanvas(normal) }
}
/** environment 由 createCabEnvironment 先画好，之后归这里释放 */
export function createCabMaterials(environment: ReturnType<typeof createCabEnvironment>, glyphs: Glyphs, light?: CabLight): CabMaterials {
  const owned: { dispose(): void }[] = []
  const own = <T extends { dispose(): void }>(item: T): T => {
    owned.push(item)
    return item
  }
  const upload = (image: HTMLCanvasElement, tileM?: number): CanvasTexture => {
    const texture = own(new CanvasTexture(image))
    texture.flipY = false // 第 0 行就是 v = 0
    texture.anisotropy = ANISOTROPY
    if (tileM) {
      texture.wrapS = texture.wrapT = RepeatWrapping
      texture.repeat.set(1 / tileM, 1 / tileM) // 零件的贴图坐标以 m 计
    }
    return texture
  }
  own(environment)
  const atlas = upload(paintLabels(glyphs)), images = cabImages()
  const lit = (material: MeshStandardMaterial, kind = 'solid'): MeshStandardMaterial => {
    if (light) litThroughWindows(material, light, kind)
    return material
  }
  const solid = (options: ConstructorParameters<typeof MeshStandardMaterial>[0]) => own(lit(new MeshStandardMaterial({ vertexColors: true, ...options })))
  const dustColor = new Color(0xa9b6ba)
  const dust = own(new MeshBasicMaterial({ color: dustColor, alphaMap: upload(images.dust), transparent: true, opacity: 0.1, depthWrite: false, toneMapped: false }))
  const skin = upload(images.skin, PLASTIC_TILE_M)
  const mirror = toCanvas(bakeGlow([], REFLECTION_PX.width, REFLECTION_PX.height)), mirrored = upload(mirror)
  mirrored.colorSpace = SRGBColorSpace

  return {
    plastic: solid({ roughness: 0.58, normalMap: skin, normalScale: new Vector2(0.55, 0.55) }),
    metal: solid({ metalness: 0.72, map: upload(images.color, BRUSHED_TILE_M), roughnessMap: upload(images.surface, BRUSHED_TILE_M), normalMap: upload(images.normal, BRUSHED_TILE_M), normalScale: new Vector2(0.35, 0.35) }),
    rubber: solid({ roughness: 0.88, normalMap: skin, normalScale: new Vector2(0.9, 0.9), envMapIntensity: 0.5 }),
    dark: solid({ vertexColors: false, color: 0x0b0e10, roughness: 0.93, envMapIntensity: 0.3 }),
    // 读数、指针和按钮照原色画，不经过色调映射：颜色有含义，反差也不能变
    text: own(new MeshBasicMaterial({ alphaMap: atlas, vertexColors: true, transparent: true, depthWrite: false, toneMapped: false, ...(light ? CRISP : {}) })),
    lens: own(lit(new MeshStandardMaterial({ color: 0xffffff, roughness: 0.08, transparent: true, opacity: 0.045, depthWrite: false, toneMapped: false }))),
    limit: own(new MeshStandardMaterial({ color: 0xff4a36, roughness: 0.5, emissive: 0xff3a26, emissiveIntensity: 0.75, toneMapped: false })),
    speed: own(new MeshStandardMaterial({ color: 0xffd43c, roughness: 0.5, emissive: 0xffc21c, emissiveIntensity: 0.65, toneMapped: false })),
    dust,
    reflection: own(new MeshBasicMaterial({ map: mirrored, blending: AdditiveBlending, transparent: true, opacity: REFLECTION_STRENGTH, depthWrite: false, toneMapped: false })),
    key: (_id, capHex, inkHex) => createKeyMaterial(atlas, capHex, inkHex, lit, light !== undefined),
    lightDust(level) { dust.color.copy(dustColor).multiplyScalar(level) },
    paintReflection(marks) {
      const { width, height, data } = bakeGlow(marks, REFLECTION_PX.width, REFLECTION_PX.height)
      mirror.getContext('2d')?.putImageData(new ImageData(data, width, height), 0, 0)
      mirrored.needsUpdate = true
    },
    environment: environment.texture,
    dispose() { for (const item of owned) item.dispose() },
  }
}

/** 背光按钮：灭时面暗、字微亮；亮时整面发光、字变深。字取自图集的红色通道 */
function createKeyMaterial(atlas: Texture, capHex: number, inkHex: number, lit: (material: MeshStandardMaterial, kind: string) => MeshStandardMaterial, isCrisp: boolean): KeyMaterial {
  const uniforms = { inkColor: { value: new Color(inkHex) }, litColor: { value: new Color() }, glow: { value: 0 } }
  const material = new MeshStandardMaterial({ color: capHex, roughness: 0.5, map: atlas, toneMapped: false })
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 inkColor; uniform vec3 litColor; uniform float glow;')
      .replace('#include <map_fragment>', `
        float inked = texture2D(map, vMapUv).r;
        diffuseColor.rgb = mix(mix(diffuseColor.rgb, inkColor, inked), mix(litColor * 0.35, vec3(0.01), inked), glow);`)
      .replace('#include <emissivemap_fragment>', `
        totalEmissiveRadiance += mix(inkColor * inked * 0.5, litColor * 0.8 * (1.0 - 0.97 * inked), glow);`)
    if (isCrisp) shader.fragmentShader = shader.fragmentShader.replace('#include <dithering_fragment>', '#include <dithering_fragment>\ngl_FragColor.a = 1.0 - inked;')
  }
  material.customProgramCacheKey = () => 'cab-key'
  lit(material, 'key')
  return {
    material,
    setGlow(glow, litHex) {
      uniforms.glow.value = glow
      if (litHex !== undefined) uniforms.litColor.value.setHex(litHex)
    },
    dispose: () => material.dispose(),
  }
}

/** 从司机的位置往四周看：车里暗，前面是隧道的微光，左上方扫过一条灯。只画一次 */
export function createCabEnvironment(renderer: WebGLRenderer): { readonly texture: Texture; dispose(): void } {
  const wall = new MeshBasicMaterial({ color: new Color(0.055, 0.062, 0.068), side: BackSide })
  const glow = new MeshBasicMaterial({ color: new Color(7, 7.2, 6.6) }), sky = new MeshBasicMaterial({ color: new Color(0.35, 0.4, 0.43) })
  const room = new BoxGeometry(3, 2.2, 3), strip = new BoxGeometry(0.22, 0.05, 1.5), window = new BoxGeometry(2.4, 0.9, 0.02)
  const scene = new Scene(), lamp = new Mesh(strip, glow), front = new Mesh(window, sky)
  lamp.position.set(-0.55, 0.95, 0.1)
  front.position.set(0, 0.35, -1.45)
  scene.add(new Mesh(room, wall), lamp, front)
  return bakeEnvironment(renderer, [wall, glow, sky, room, strip, window], (generator) => generator.fromScene(scene, 0.02, 0.05, 20))
}
