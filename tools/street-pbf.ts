// 读 OpenStreetMap 的 PBF 提取包。只认本项目用得到的部分，不装依赖。文件是下载来的，长度和类型都先核对再用。
import { closeSync, openSync, readSync, fstatSync } from 'node:fs'
import { inflateSync } from 'node:zlib'

export type Tags = Readonly<Record<string, string>>
export interface OsmNode { readonly id: number; readonly lat: number; readonly lon: number; readonly tags: Tags }
export interface OsmWay { readonly id: number; readonly tags: Tags; readonly refs: readonly number[] }
export interface OsmMember { readonly type: 'node' | 'way' | 'relation'; readonly ref: number; readonly role: string }
export interface OsmRelation { readonly id: number; readonly tags: Tags; readonly members: readonly OsmMember[] }
export interface OsmPack {
  /** 带标签、被挑中的点 */
  readonly nodes: readonly OsmNode[]
  readonly ways: readonly OsmWay[]
  readonly relations: readonly OsmRelation[]
  /** 任何一个点的位置；包里没有就是 null */
  at(id: number): { readonly lat: number; readonly lon: number } | null
}
/** 挑哪些要素。没挑中的路只在被关系引用时另外要 */
export interface OsmPick { node(tags: Tags): boolean; way(tags: Tags): boolean; relation(tags: Tags): boolean }

/** 规范给的上限：头 64 KB，块 32 MB */
const MAX_HEADER_BYTES = 64 * 1024, MAX_BLOB_BYTES = 32 * 1024 * 1024
const KNOWN_FEATURES = new Set(['OsmSchema-V0.6', 'DenseNodes'])
const text = new TextDecoder()

class Reader {
  at = 0
  readonly bytes: Uint8Array
  constructor(bytes: Uint8Array) { this.bytes = bytes }
  get isDone(): boolean { return this.at >= this.bytes.length }
  byte(): number {
    const value = this.bytes[this.at++]
    if (value === undefined) throw new Error('提取包在半截断了')
    return value
  }
  /** 编号会超过 32 位，用乘法，不用移位 */
  varint(): number {
    let value = 0, scale = 1
    for (let i = 0; i < 10; i++) {
      const own = this.byte()
      value += (own & 127) * scale
      if (own < 128) return value
      scale *= 128
    }
    throw new Error('提取包里的整数太长')
  }
  zigzag(): number {
    const value = this.varint()
    return value % 2 === 0 ? value / 2 : -(value + 1) / 2
  }
  block(): Uint8Array {
    const length = this.varint(), from = this.at
    if (from + length > this.bytes.length) throw new Error('提取包里的长度越界')
    this.at = from + length
    return this.bytes.subarray(from, this.at)
  }
  skip(wire: number): void {
    if (wire === 0) this.varint()
    else if (wire === 1) this.at += 8
    else if (wire === 2) this.block()
    else if (wire === 5) this.at += 4
    else throw new Error(`提取包里有不认识的类型 ${wire}`)
  }
}
function eachField(bytes: Uint8Array, use: (field: number, reader: Reader) => boolean): void {
  const reader = new Reader(bytes)
  while (!reader.isDone) {
    const key = reader.varint()
    if (!use(Math.floor(key / 8), reader)) reader.skip(key % 8)
  }
}
const allOf = (bytes: Uint8Array, take: (reader: Reader) => number): number[] => {
  const reader = new Reader(bytes), out: number[] = []
  while (!reader.isDone) out.push(take(reader))
  return out
}
const plain = (reader: Reader) => reader.varint()
const deltas = (bytes: Uint8Array): number[] => { let last = 0; return allOf(bytes, (reader) => (last += reader.zigzag())) }

function* blobs(path: string): Generator<{ type: string; data: Uint8Array }> {
  const file = openSync(path, 'r')
  try {
    const { size } = fstatSync(file)
    const take = (from: number, length: number): Uint8Array => {
      const own = new Uint8Array(length)
      if (from + length > size || readSync(file, own, 0, length, from) !== length) throw new Error('提取包不完整')
      return own
    }
    for (let at = 0; at < size;) {
      const headBytes = new DataView(take(at, 4).buffer).getUint32(0)
      if (headBytes > MAX_HEADER_BYTES) throw new Error('提取包的块头太大')
      let type = '', length = 0
      eachField(take(at + 4, headBytes), (field, r) => {
        if (field === 1) type = text.decode(r.block())
        else if (field === 3) length = r.varint()
        else return false
        return true
      })
      if (length > MAX_BLOB_BYTES) throw new Error('提取包的块太大')
      let data: Uint8Array | null = null
      eachField(take(at + 4 + headBytes, length), (field, r) => {
        if (field === 1) data = r.block()
        else if (field === 3) data = inflateSync(r.block(), { maxOutputLength: MAX_BLOB_BYTES })
        else return false
        return true
      })
      if (!data) throw new Error('提取包用了不支持的压缩方式')
      yield { type, data }
      at += 4 + headBytes + length
    }
  } finally { closeSync(file) }
}

/** 点很多，编号和坐标放在定长数组里，按编号二分查 */
class NodeTable {
  private ids = new Float64Array(1 << 20)
  private places = new Int32Array(1 << 21)
  private count = 0
  private isSorted = true
  add(id: number, lat: number, lon: number): void {
    if (this.count === this.ids.length) {
      const ids = new Float64Array(this.count * 2), places = new Int32Array(this.count * 4)
      ids.set(this.ids); places.set(this.places)
      this.ids = ids; this.places = places
    }
    if (this.count > 0 && id <= (this.ids[this.count - 1] ?? 0)) this.isSorted = false
    this.ids[this.count] = id
    this.places[this.count * 2] = Math.round(lat * 1e7)
    this.places[this.count * 2 + 1] = Math.round(lon * 1e7)
    this.count++
  }
  at(id: number): { lat: number; lon: number } | null {
    if (!this.isSorted) throw new Error('提取包里的点没有按编号排好')
    let from = 0, to = this.count - 1
    while (from <= to) {
      const middle = (from + to) >> 1, own = this.ids[middle] ?? 0
      if (own === id) return { lat: (this.places[middle * 2] ?? 0) / 1e7, lon: (this.places[middle * 2 + 1] ?? 0) / 1e7 }
      if (own < id) from = middle + 1
      else to = middle - 1
    }
    return null
  }
}

export interface GeoBox { readonly south: number; readonly west: number; readonly north: number; readonly east: number }

/** box 外的点不留；头、中、尾三点都不在 box 里的路也不留。相邻省份的大包因此不会拖慢构建 */
export function readPbf(path: string, pick: OsmPick, box: GeoBox): OsmPack {
  const isIn = (lat: number, lon: number) => lat >= box.south && lat <= box.north && lon >= box.west && lon <= box.east
  const isFar = (refs: readonly number[]) => [refs[0], refs[refs.length >> 1], refs.at(-1)].every((id) => id === undefined || table.at(id) === null)
  const table = new NodeTable(), nodes: OsmNode[] = [], ways: OsmWay[] = [], relations: OsmRelation[] = [], spare = new Map<number, OsmWay>()
  for (const { type, data } of blobs(path)) {
    if (type === 'OSMHeader') eachField(data, (field, r) => {
      if (field !== 4) return false
      const need = text.decode(r.block())
      if (!KNOWN_FEATURES.has(need)) throw new Error(`提取包要求不支持的特性：${need}`)
      return true
    })
    else if (type === 'OSMData') readBlock(data)
  }
  // 多重轮廓的成员路自己常常没有标签，关系要用就补回来
  const kept = new Set(ways.map((way) => way.id))
  for (const { members } of relations) for (const { type, ref } of members) {
    const way = type === 'way' && !kept.has(ref) ? spare.get(ref) : undefined
    if (way) { ways.push(way); kept.add(ref) }
  }
  return { nodes, ways, relations, at: (id) => table.at(id) }

  function readBlock(data: Uint8Array): void {
    let strings: string[] = [], granularity = 100, latOffset = 0, lonOffset = 0
    const groups: Uint8Array[] = []
    eachField(data, (field, r) => {
      if (field === 1) eachField(r.block(), (own, s) => (own === 1 ? (strings.push(text.decode(s.block())), true) : false))
      else if (field === 2) groups.push(r.block())
      else if (field === 17) granularity = r.varint()
      else if (field === 19) latOffset = r.varint()
      else if (field === 20) lonOffset = r.varint()
      else return false
      return true
    })
    const word = (i: number | undefined): string => {
      const own = i === undefined ? undefined : strings[i]
      if (own === undefined) throw new Error('提取包里的文字编号越界')
      return own
    }
    const tagsOf = (keys: readonly number[], values: readonly number[]): Tags => Object.fromEntries(keys.map((key, i) => [word(key), word(values[i])]))
    const degrees = (value: number, offset: number) => (offset + granularity * value) / 1e9
    for (const group of groups) eachField(group, (field, r) => {
      if (field === 1) throw new Error('提取包里有不压缩的点，没有实现')
      if (field === 2) readDense(r.block())
      else if (field === 3) {
        let id = 0, keys: number[] = [], values: number[] = [], refs: number[] = []
        eachField(r.block(), (own, w) => {
          if (own === 1) id = w.varint()
          else if (own === 2) keys = allOf(w.block(), plain)
          else if (own === 3) values = allOf(w.block(), plain)
          else if (own === 8) refs = deltas(w.block())
          else return false
          return true
        })
        if (isFar(refs)) return true
        const way = { id, tags: tagsOf(keys, values), refs }
        if (pick.way(way.tags)) ways.push(way)
        else spare.set(id, way)
      } else if (field === 4) {
        let id = 0, keys: number[] = [], values: number[] = [], roles: number[] = [], refs: number[] = [], types: number[] = []
        eachField(r.block(), (own, w) => {
          if (own === 1) id = w.varint()
          else if (own === 2) keys = allOf(w.block(), plain)
          else if (own === 3) values = allOf(w.block(), plain)
          else if (own === 8) roles = allOf(w.block(), plain)
          else if (own === 9) refs = deltas(w.block())
          else if (own === 10) types = allOf(w.block(), plain)
          else return false
          return true
        })
        const tags = tagsOf(keys, values)
        if (pick.relation(tags)) relations.push({ id, tags, members: refs.map((ref, i) => ({ ref, role: word(roles[i]), type: types[i] === 0 ? 'node' : types[i] === 1 ? 'way' : 'relation' })) })
      } else return false
      return true
    })

    function readDense(bytes: Uint8Array): void {
      let ids: number[] = [], lats: number[] = [], lons: number[] = [], pairs: number[] = []
      eachField(bytes, (own, d) => {
        if (own === 1) ids = deltas(d.block())
        else if (own === 8) lats = deltas(d.block())
        else if (own === 9) lons = deltas(d.block())
        else if (own === 10) pairs = allOf(d.block(), plain)
        else return false
        return true
      })
      let at = 0
      ids.forEach((id, i) => {
        const lat = degrees(lats[i] ?? 0, latOffset), lon = degrees(lons[i] ?? 0, lonOffset), keys: number[] = [], values: number[] = []
        const isKept = isIn(lat, lon)
        if (isKept) table.add(id, lat, lon)
        while (at < pairs.length && pairs[at] !== 0) { keys.push(pairs[at] ?? 0); values.push(pairs[at + 1] ?? 0); at += 2 }
        at++
        if (keys.length === 0 || !isKept) return
        const tags = tagsOf(keys, values)
        if (pick.node(tags)) nodes.push({ id, lat, lon, tags })
      })
    }
  }
}
