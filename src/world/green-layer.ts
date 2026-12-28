import { hillAt } from '../line/span-bridges.ts'
import { DataTexture, DataUtils, DynamicDrawUsage, HalfFloatType, InstancedBufferAttribute, InstancedBufferGeometry, BufferAttribute, LinearFilter, LinearMipmapLinearFilter, Mesh, NearestFilter, RepeatWrapping, RGBAFormat, RGFormat, UnsignedByteType, type BufferGeometry, type Material, type PixelFormat, type Texture } from 'three'
import type { Block } from './city-blocks.ts'
import { chance } from './city-districts.ts'
import type { Flat, Point } from './city-geometry.ts'
import type { CityUniforms } from './city-material.ts'
import { createHerd, type Lot, type Shrunk, type Sight } from './city-sight.ts'
import { startGreenBake, type Pause } from './green-bake.ts'
import { SHEET } from './green-impostor.ts'
import { ATLAS_PX, GRAIN_PX } from './green-leaves.ts'
import { boxCode, cardGreen, createGreenUniforms, LOD, SHADE_M, SPARE_M, SPARE_TURN, shadeGreen, solidGreen, type GreenUniforms } from './green-material.ts'
import { MID_PIECES, NEAR_PIECES, PIECE_QUADS, PIECE_VERTICES, TABLE_WIDTH, THINGS, type Pieces, type ThingKind } from './green-shapes.ts'
import { formOf, kindOf, SEASON, SHAPES, speciesAt, tintsOf } from './green-species.ts'
import { cityRaw } from '../line/city-facts.ts'
import type { CityTrees } from '../line/city-trees.ts'

// 树、灌木和小件的绘制：近处的一次画完，远处的小图一次，地上的影子一次。

/** 知道是什么树就写上，不写按位置挑 */
export interface Tree extends Block { readonly species?: string }
/** 一样小件。scale 是三边放大几倍，不给就是原样 */
export interface Placement extends Flat { readonly kind: ThingKind; readonly turnRad: number; readonly tone: number; readonly baseM?: number; readonly scale?: readonly [number, number, number]; readonly dye?: number }
export interface GreenView { readonly timeS: number; readonly sight: Sight | null; readonly shrunk: Shrunk }
export interface Green {
  readonly meshes: readonly Mesh[]
  /** 地面也用它的细纹理 */
  readonly uniforms: GreenUniforms
  /** 画贴图、排数表，一步一步来 */
  build(): Generator<Pause | void>
  /** isReal 是按真实地块种的，不必再让。isSpare 是密林里多出来的，只画到两百多米 */
  plant(trees: readonly Tree[], isReal?: boolean, isSpare?: boolean): Lot
  /** 从此示意的树让开 isTaken 的地方；中心附近已经种下的也收掉 */
  thin(isTaken: (x: number, z: number) => boolean, around: Flat, reachM: number): void
  drop(lot: Lot): void
  /** 换一批小件 */
  furnish(things: readonly Placement[]): void
  update(view: GreenView): void
  /** 这里离最近的树干多远以内有没有树 */
  hasTree(x: number, z: number, reachM: number): boolean
  count(): { readonly trees: number; readonly things: number; readonly pieces: number }
  dispose(): void
}

const FLOATS = { at: 4, size: 4, look: 4, bulk: 2 } as const
/** 近处最多这么多份，每份 48 个三角形 */
export const MOST_PIECES = 420
/** 不按视野挑、四周全画时放得下这么多。只有核对裁剪对不对时用 */
const ALL_AROUND = 3000
/** 收掉的树：大小全是零，着色器和近处的挑选都跳过 */
const NONE = [0, 0, 0, 0] as const
const CLOSE_MOVE_M = 18, CELL_M = 24
/** 树再大也不超过建模时的一成多 */
const SCALE = { least: 0.42, most: 1.16, wider: 1.1 } as const

interface Stand { readonly lot: Lot; readonly shade: Lot; readonly isReal: boolean; readonly at: Float32Array; readonly size: Float32Array }
interface Close { readonly lot: Lot; readonly x: number; readonly z: number; readonly turnRad: number; readonly highM: number; readonly radiusM: number; readonly form: number; readonly tone: number; readonly scale: number }

const texture = (data: Uint8Array<ArrayBuffer> | Uint16Array<ArrayBuffer>, width: number, height: number, format: PixelFormat, type: typeof UnsignedByteType | typeof HalfFloatType): DataTexture => new DataTexture(data, width, height, format, type)
function smooth(own: DataTexture): DataTexture {
  own.magFilter = LinearFilter
  own.minFilter = LinearMipmapLinearFilter
  own.generateMipmaps = own.needsUpdate = true
  return own
}

/** 一棵树种下去的体形和大小 */
export function crownOf({ x, z, eastWestM, species = speciesAt(x, z) }: Tree): { readonly pick: number; readonly form: number; readonly scale: number; readonly crownM: number } {
  const pick = chance(Math.floor(x * 8), Math.floor(z * 8), 74), form = formOf(species, pick), { crownM } = kindOf(form), scale = Math.max(SCALE.least, Math.min(SCALE.most, eastWestM * SCALE.wider / crownM))
  return { pick, form, scale, crownM: crownM * scale }
}
export function createGreen(uniforms: CityUniforms, sun: Point, quad: BufferGeometry): Green {
  const own = createGreenUniforms(tintsOf(SEASON)), textures: Texture[] = [], stands: Stand[] = []
  const oven = startGreenBake({ sunRad: Math.asin(sun.y), trees: cityRaw('city-trees') as CityTrees | undefined ?? null, season: SEASON }) // 格式由 city-trees.test.ts 查
  const materials = { card: cardGreen(uniforms, own), shade: shadeGreen(uniforms, own), solid: solidGreen(uniforms, own) }
  const cards = createHerd([{ base: quad, material: materials.card, order: 0 }], sun), shades = createHerd([{ base: quad, material: materials.shade, order: SHADE_ORDER }], sun), solid = createSolid(materials.solid)
  let taken: (x: number, z: number) => boolean = () => false, pieces: Pieces | null = null, things: readonly Placement[] = [], thingLot: Lot | null = null, close: Close[] = [], cells: Map<string, Flat[]> | null = null, closeAt: Flat | null = null, isStale = true, pieceCount = 0

  function gatherClose(eye: Flat): void {
    if (!isStale && closeAt && Math.hypot(eye.x - closeAt.x, eye.z - closeAt.z) < CLOSE_MOVE_M) return
    closeAt = { x: eye.x, z: eye.z }
    isStale = false
    close = []
    const reachM = LOD.midM + CLOSE_MOVE_M
    for (const { lot, at, size } of stands) for (let i = 0; i < at.length; i += 4) {
      const x = at[i] ?? 0, z = at[i + 1] ?? 0
      if (size[i + 1] === 0 || Math.abs(x - eye.x) > reachM || Math.abs(z - eye.z) > reachM) continue
      const code = size[i + 3] ?? 0, form = Math.floor(code), highM = size[i + 1] ?? 1
      close.push({ lot, x, z, turnRad: at[i + 3] ?? 0, highM, radiusM: (size[i] ?? 1) * 0.64, form, tone: code - form, scale: highM / kindOf(form).heightM })
    }
  }
  const awayM = (eye: Point, x: number, y: number, z: number) => Math.hypot(eye.x - x, eye.y - y, eye.z - z)
  const isSeen = (sight: Sight | null, x: number, y: number, z: number, r: number) => !sight || sight.exact.every(([a, b, c, d]) => a * x + b * y + c * z + d > -r)

  return {
    meshes: [...cards.meshes, ...shades.meshes, solid.mesh], uniforms: own,
    *build() {
      const { pieces: made, leaves, sheet, grain } = yield* oven.take()
      const half = new Uint16Array(made.data.length)
      for (let i = 0; i < half.length; i++) half[i] = DataUtils.toHalfFloat(made.data[i] ?? 0)
      const forms = texture(half, TABLE_WIDTH, made.rows, RGBAFormat, HalfFloatType), stones = smooth(texture(grain, GRAIN_PX, GRAIN_PX, RGBAFormat, UnsignedByteType))
      forms.minFilter = forms.magFilter = NearestFilter
      forms.needsUpdate = true
      stones.wrapS = stones.wrapT = RepeatWrapping
      stones.anisotropy = 4
      own.leaves.value = smooth(texture(leaves, ATLAS_PX, ATLAS_PX, RGFormat, UnsignedByteType))
      own.sheet.value = smooth(texture(sheet, SHEET.width, SHEET.height, RGBAFormat, UnsignedByteType))
      own.forms.value = forms
      own.grain.value = stones
      textures.push(forms, stones, own.leaves.value, own.sheet.value)
      pieces = made
      yield
    },
    plant(trees, isReal = false, isSpare = false) {
      const at = new Float32Array(trees.length * 4), size = new Float32Array(trees.length * 4)
      trees.forEach((tree, i) => {
        const { x, z, baseM, tone } = tree, { pick, form, scale, crownM } = crownOf(tree)
        at.set([x, z, baseM + hillAt({ x, z }), pick * 40 + (isSpare ? SPARE_TURN : 0)], i * 4)
        size.set(!isReal && taken(x, z) ? NONE : [crownM, kindOf(form).heightM * scale, crownM, form + Math.min(0.97, tone * 0.97)], i * 4)
      })
      const beyondM = isSpare ? SPARE_M : undefined, lot = cards.add(at, size, beyondM)
      stands.push({ lot, shade: shades.add(at, size, beyondM), at, size, isReal })
      isStale = true
      cells = null
      return lot
    },
    thin(isTaken, around, reachM) {
      taken = isTaken
      for (const { at, size, isReal } of stands) if (!isReal) for (let i = 0; i < at.length; i += 4) {
        const x = at[i] ?? 0, z = at[i + 1] ?? 0
        if (size[i + 1] !== 0 && Math.abs(x - around.x) < reachM && Math.abs(z - around.z) < reachM && isTaken(x, z)) size.set(NONE, i)
      }
      // 数组是各层直接引用的，说一声要重抄
      cards.drop(cards.add(new Float32Array(0), new Float32Array(0)))
      shades.drop(shades.add(new Float32Array(0), new Float32Array(0)))
      isStale = true
      cells = null
    },
    drop(lot) {
      const index = stands.findIndex((stand) => stand.lot === lot)
      const [own2] = index >= 0 ? stands.splice(index, 1) : []
      if (own2) shades.drop(own2.shade)
      cards.drop(lot)
      isStale = true
      cells = null
    },
    furnish(list) {
      if (thingLot) shades.drop(thingLot)
      things = list
      const shaded = list.filter(({ kind, baseM = 0 }) => THINGS[kind].shadow > 0 && baseM < 0.5)
      thingLot = shaded.length === 0 ? null : shades.add(new Float32Array(shaded.flatMap(({ x, z, turnRad }) => [x, z, 0, turnRad])), new Float32Array(shaded.flatMap(({ kind, scale: [sx, sy, sz] = [1, 1, 1] }) => { const { size: [w, h, d], shadow, seenM } = THINGS[kind]; return [w * sx, h * sy, d * sz, boxCode(seenM, shadow)] })))
    },
    update({ timeS, sight, shrunk }) {
      own.greenS.value = timeS % 3600
      const eye = uniforms.eyeAt.value, isNear = uniforms.reachM.value > 1 && eye.y < 260
      cards.crop(sight, shrunk)
      for (const { lot, shade } of stands) shade.isShown = lot.isShown
      shades.crop(sight, { ...shrunk, beyondM: Math.min(shrunk.beyondM ?? Infinity, SHADE_M) })
      solid.start(sight === null)
      if (pieces && isNear) {
        gatherClose(eye)
        const { near, mid, things: rows } = pieces, inner = LOD.nearM * (1 - LOD.band)
        const wood = close.filter(({ lot }) => lot.isShown).map((tree) => ({ tree, away: awayM(eye, tree.x, 0, tree.z) })).filter(({ tree, away }) => away < LOD.midM && isSeen(sight, tree.x, tree.highM / 2, tree.z, tree.highM * 0.75))
        // 先近后远：份数用完时，少的是远处的
        for (const { tree, away } of wood) if (away < LOD.nearM) solid.put(near[tree.form] ?? 0, NEAR_PIECES, tree, [tree.scale, tree.scale, tree.scale], Math.floor(tree.form / SHAPES), 0, LOD.nearM)
        for (const thing of things) {
          const { kind, x, z, scale: [sx, sy, sz] = [1, 1, 1], dye = 8, baseM = 0 } = thing, { size: [w, h, d], seenM } = THINGS[kind], radiusM = Math.hypot(w * sx, d * sz) / 2
          if (awayM(eye, x, baseM, z) > seenM || !isSeen(sight, x, baseM + h * sy / 2, z, radiusM + h * sy / 2)) continue
          solid.put(rows[kind].row, rows[kind].count, { ...thing, highM: h * sy, radiusM }, [sx, sy, sz], dye, 0, seenM)
        }
        for (const { tree, away } of wood) if (away > inner) solid.put(mid[tree.form] ?? 0, MID_PIECES, tree, [tree.scale, tree.scale, tree.scale], Math.floor(tree.form / SHAPES), LOD.nearM, LOD.midM)
      }
      pieceCount = solid.finish()
    },
    hasTree(x, z, reachM) {
      if (!cells) {
        cells = new Map()
        for (const { at, size } of stands) for (let i = 0; i < at.length; i += 4) if (size[i + 1] !== 0) { const p = { x: at[i] ?? 0, z: at[i + 1] ?? 0 }, key = `${Math.floor(p.x / CELL_M)},${Math.floor(p.z / CELL_M)}`, list = cells.get(key); if (list) list.push(p); else cells.set(key, [p]) }
      }
      for (let i = Math.floor((x - reachM) / CELL_M); i <= Math.floor((x + reachM) / CELL_M); i++) for (let j = Math.floor((z - reachM) / CELL_M); j <= Math.floor((z + reachM) / CELL_M); j++) if ((cells.get(`${i},${j}`) ?? []).some((p) => Math.hypot(p.x - x, p.z - z) < reachM)) return true
      return false
    },
    count: () => ({ trees: stands.reduce((sum, { at }) => sum + at.length / 4, 0), things: things.length, pieces: pieceCount }),
    dispose() {
      oven.stop()
      for (const mesh of [...cards.meshes, ...shades.meshes, solid.mesh]) mesh.geometry.dispose()
      for (const material of Object.values(materials)) material.dispose()
      for (const own2 of textures) own2.dispose()
      stands.length = close.length = 0
      things = []
    },
  }
}
/** 楼影之后、桥影之前 */
const SHADE_ORDER = -69.5

interface Spot { readonly x: number; readonly z: number; readonly turnRad: number; readonly baseM?: number; readonly highM: number; readonly radiusM: number; readonly tone: number }
/** 近处的一次绘制。每帧把看得见的重抄一遍，几百份而已 */
function createSolid(material: Material) {
  const geometry = new InstancedBufferGeometry(), index = new Uint16Array(PIECE_QUADS * 6)
  for (let q = 0; q < PIECE_QUADS; q++) index.set([0, 1, 2, 0, 2, 3].map((k) => q * 4 + k), q * 6)
  // 真正的位置从数表里取，这里只占位
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(PIECE_VERTICES * 3), 3)).setIndex(new BufferAttribute(index, 1))
  const lists = Object.fromEntries(Object.entries(FLOATS).map(([name, floats]) => { const list = new InstancedBufferAttribute(new Float32Array(ALL_AROUND * floats), floats).setUsage(DynamicDrawUsage); geometry.setAttribute(name, list); return [name, list] })) as Record<keyof typeof FLOATS, InstancedBufferAttribute> // 键就是 FLOATS 的键
  const mesh = new Mesh(geometry, material)
  mesh.frustumCulled = mesh.matrixAutoUpdate = mesh.visible = false
  geometry.instanceCount = 0
  let count = 0, most = MOST_PIECES
  return {
    mesh,
    start(isAll: boolean): void { count = 0; most = isAll ? ALL_AROUND : MOST_PIECES },
    put(row: number, pieces: number, { x, z, turnRad, baseM = 0, highM, radiusM, tone }: Spot, [sx, sy, sz]: readonly [number, number, number], dye: number, fromM: number, toM: number): void {
      if (count + pieces > most) return
      for (let p = 0; p < pieces; p++, count++) {
        lists.at.setXYZW(count, x, z, baseM, turnRad)
        lists.size.setXYZW(count, sx, sy, sz, tone)
        lists.look.setXYZW(count, row + p, dye, fromM, toM)
        lists.bulk.setXY(count, highM, radiusM)
      }
    },
    finish(): number {
      geometry.instanceCount = count
      mesh.visible = count > 0
      if (count > 0) for (const list of Object.values(lists)) { list.clearUpdateRanges(); list.addUpdateRange(0, count * list.itemSize); list.needsUpdate = true }
      return count
    },
  }
}
