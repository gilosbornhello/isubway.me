import { LessDepth, Mesh, type BufferGeometry, type Object3D } from 'three'
import { areaGeometry, type Area, type Flat, type Point, type Rgb } from './city-geometry.ts'
import type { Pen } from './city-landmarks-pen.ts'
import { DARKEN, GROUND } from './city-ground.ts'
import { FLAT, make, type CityUniforms } from './city-material.ts'
import { cropped, type Sight } from './city-sight.ts'
import { SIGHT_DATA, radOf, sightPaving, sightShapes, spotOf } from './city-sights-data.ts'
import { harborParts } from './sight-harbor.ts'
import { airportParts, centralParts, hubAirParts, hubStationParts, indoorParts, southParts } from './sight-halls.ts'
import { bowlParts, eightyThousand, hongkou } from './sight-hongkou.ts'
import { cathedralParts, circusParts, exhibitionParts, gatewayParts, globeParts, longemontParts, pagodaParts, templeParts } from './sight-street.ts'
import type { LandmarkPlace } from './city-landmarks.ts'
import { spanParts } from './city-sights-bridges.ts'
import { plotOf, type Plot } from './city-sights.ts'
import { layItems } from './sight-kit.ts'
import { createPartField, Parts, shadowHull } from './sight-parts.ts'
import { COVERING } from './sight-skin.ts'

// 地标除了大形体以外的东西：地上的影子、四周的铺地、近处的构件。最多四次绘制，离得远一次也不画。

/** 矮于这么多的一笔不投影子；影子比这小的也不画 */
const CAST_M = 3, LEAST_M2 = 40
const PAVING: Rgb = [0.74, 0.72, 0.68]

/** 每一笔各投一片，叠在一起也不会更黑 */
export function shadowAreas({ position, strokes }: Pick<Pen, 'position' | 'strokes'>, fromStroke: number, sun: Point): Area[] {
  return strokes.slice(fromStroke).flatMap((from, i, own) => {
    if (from < 0) return []
    const next = own[i + 1] ?? position.length / 3, to = next < 0 ? -1 - next : next, spots: Flat[] = []
    let top = 0
    for (let v = from; v < to; v++) { const y = position[v * 3 + 1] ?? 0, k = y / sun.y; top = Math.max(top, y); spots.push({ x: Math.round((position[v * 3] ?? 0) - sun.x * k), z: Math.round((position[v * 3 + 2] ?? 0) - sun.z * k) }) }
    if (top < CAST_M || spots.length < 3) return []
    const hull = shadowHull(spots, 0, sun), area = hull.reduce((sum, p, k) => { const q = hull[(k + 1) % hull.length] ?? p; return sum + (p.x * q.z - q.x * p.z) / 2 }, 0)
    return Math.abs(area) < LEAST_M2 ? [] : [{ outer: hull, color: [1, 1, 1] as const }]
  })
}
const HALLS: Readonly<Record<string, (parts: Parts, topM: number) => void>> = { 'south-railway-station': southParts, 'railway-station': centralParts, 'shanghai-indoor-stadium': indoorParts, 'shanghai-stadium': (parts, topM) => { bowlParts(parts, eightyThousand(topM)) },
  'xujiahui-cathedral': cathedralParts, 'grand-gateway': gatewayParts, 'metro-city': globeParts, 'jingan-temple': templeParts, 'exhibition-center': exhibitionParts,
  'pudong-airport': airportParts, 'hongqiao-railway-station': hubStationParts, 'hongqiao-airport': hubAirParts }
/** 每块外框各画各的，index 是第几块 */
const SIGHTS: Readonly<Record<string, (parts: Parts, plot: Plot, index: number) => void>> = {
  'hongkou-stadium': (parts, plot) => { bowlParts(parts, hongkou(plot)) }, 'global-harbor': (parts, plot, index) => { if (index === 0) harborParts(parts, plot) },
  longemont: longemontParts, 'longhua-pagoda': pagodaParts, 'circus-world': circusParts,
}
export function sightParts(places: readonly LandmarkPlace[]): Parts {
  const parts = new Parts(), { colors, sights } = sightShapes()
  for (const { id, x, z, topM } of places) parts.within(x, z, 0, () => { HALLS[id]?.(parts, topM) })
  for (const { id, parts: list, baseRiseM = 0 } of SIGHT_DATA.sights) list.forEach((own, index) => {
    const { x, z } = spotOf(own.at)
    parts.baseM = baseRiseM
    parts.within(x, z, radOf(own.turnDeg), () => { SIGHTS[id]?.(parts, plotOf(own), index); layItems({ parts }, sights[id]?.parts[index] ?? [], colors, plotOf(own).outline) })
  })
  parts.baseM = 0
  spanParts(parts)
  return parts
}

export interface SightLayer {
  readonly objects: readonly Object3D[]
  /** distanceM 是镜头离目标多远 */
  update(eye: Point, distanceM: number, sight: Sight | null): void
  dispose(): void
}
/** 再远影子和铺地都化进底色里 */
const GONE_M = 4400, FADE_M = 3200
export function createSightLayer(uniforms: CityUniforms, places: readonly LandmarkPlace[], shadows: readonly Area[], orders: { readonly paving: number; readonly shadow: number }): SightLayer {
  const field = createPartField(uniforms, sightParts(places))
  const paving = make(uniforms, 'void main() { put(position); }', `
    ${GROUND} ${COVERING}
    void main() {
      openSlot();
      vec2 g = vAt.xz / 0.9, w = max(fwidth(g), vec2(1e-4)); vec2 broad = g / 6.0;
      vec3 c = mix(vec3(0.715, 0.7, 0.665), vec3(0.66, 0.64, 0.6), max(share(broad.x, 0.1, w.x / 6.0), share(broad.y, 0.1, w.y / 6.0)));
      c *= (1.0 - 0.13 * max(line(g.x, 0.02, w.x), line(g.y, 0.02, w.y))) * (0.96 + 0.08 * mix(hash(floor(g)), 0.5, smoothstep(0.3, 0.9, max(w.x, w.y))));
      gl_FragColor = vec4(haze(c), 1.0);
    }`, FLAT)
  // 草地比灰影子还暗，「取较暗的」在上面看不出来，所以按比例压暗。深度写死成一个数，叠着的几片每个像素只压一次，随后地面会把深度改回去
  const leftK = { value: 1 }
  const shade = make(uniforms, 'void main() { put(position); }', `
    uniform float leftK; ${GROUND}
    void main() {
      openSlot(); float foot = footM(), t = clamp((length(vSeen) - hazeM.x) / (hazeM.y - hazeM.x), 0.0, 1.0), rough = 0.1 * mix(0.0, noise(vAt.xz / 3.0) - 0.5, clear(3.0, foot)) + 0.07 * mix(0.0, noise(vAt.xz / 0.7) - 0.5, clear(0.7, foot));
      gl_FragColor = vec4(mix(vec3(1.0), vec3(0.66, 0.69, 0.72) + rough, shadeK * leftK * (1.0 - t)), 1.0); gl_FragDepth = 0.9999998;
    }`, { ...DARKEN, depthTest: true, depthWrite: true, depthFunc: LessDepth }, { leftK })
  const sheets = ([[areaGeometry(sightPaving(PAVING)), paving, orders.paving], [areaGeometry(shadows), shade, orders.shadow]] as const).map(([geometry, material, order]: readonly [BufferGeometry, typeof shade, number]) => {
    const mesh = new Mesh(geometry, material)
    mesh.renderOrder = order
    mesh.matrixAutoUpdate = false
    return cropped(mesh)
  })
  return {
    objects: [...sheets.map(({ mesh }) => mesh), ...field.meshes],
    update(eye, distanceM, sight) {
      field.update(eye, sight)
      leftK.value = 1 - Math.max(0, Math.min(1, (distanceM - FADE_M) / (GONE_M - FADE_M)))
      for (const sheet of sheets) { sheet.mesh.visible = distanceM < GONE_M; if (sheet.mesh.visible) sheet.crop(sight) }
    },
    dispose() { field.dispose(); paving.dispose(); shade.dispose(); for (const { mesh } of sheets) mesh.geometry.dispose() },
  }
}
