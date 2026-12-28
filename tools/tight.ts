import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import type { Plugin, Rolldown } from 'vite'
import { createBook, learn, loosen, MARK, oddsAt, series, TIGHT, type Coder, type Tight, type Way } from '../src/line/tight.ts'

// 正式构建时把几份大资料重新编码，见 src/line/tight.ts。源文件不动；写完当场还原一遍，和原来差一个字就不让构建过。

/** 和 tight.ts 的读法一一对应 */
function createWriter(): Coder & { end(): Uint8Array } {
  const out: number[] = []
  let low = 0, range = 0xffffffff
  /** 低位相加会往前进位，前面已经写下的要跟着加 */
  const carry = (): void => { if (low <= 0xffffffff) return; low -= 0x100000000; let i = out.length - 1; while (out[i] === 255) out[i--] = 0; out[i] = (out[i] ?? 0) + 1 }
  const shift = (): void => { out.push(Math.floor(low / 0x1000000)); low = (low % 0x1000000) * 256 }
  return {
    bit(book, slot, bit) {
      const edge = (range >>> 12) * oddsAt(book, slot)
      if (bit) range = edge
      else { low += edge; range -= edge; carry() }
      while (range < 0x1000000) { range = (range << 8) >>> 0; shift() }
      learn(book, slot, bit)
      return bit
    },
    end() { for (let i = 0; i < 4; i++) shift(); while (out.at(-1) === 0) out.pop(); return Uint8Array.from(out) },
  }
}

interface Kind { readonly digits: number; readonly lists: (readonly number[])[] }
/** 小数点后几位就能一个不差地写成整数。写不成就是 undefined */
function digitsOf(list: readonly unknown[]): number | undefined {
  return [0, 1, 2, 3, 4, 5, 6].find((digits) => list.every((own) => typeof own === 'number' && !Object.is(own, -0) && Math.abs(own * 10 ** digits) < 2 ** 44 && Math.round(own * 10 ** digits) / 10 ** digits === own))
}
const LEAST = 4
const WAYS: readonly Way[] = [1, 2, 3, 4, 5].flatMap((stride): Way[] => [0, 1, 2].map((order) => ['plain', stride, order])).concat([['path', 2], ['path', 5], ['curve', 4]])
/** 每一类都试一遍，挑最小的 */
function bestWay(lists: Kind['lists']): Way {
  const sizeOf = (way: Way): number => { const writer = createWriter(), book = createBook(way); for (const list of lists) series(writer, book, way, list); return writer.end().length }
  return WAYS.filter(([, stride]) => lists.every((list) => list.length % stride === 0)).map((way) => ({ way, size: sizeOf(way) })).reduce((a, b) => (b.size < a.size ? b : a)).way
}

/** 整串都是字的数组里，哪些字不止出现一次。一串里大半都是这样的，剩下的也收进来，整串就能用数来指 */
function repeated(raw: unknown): string[] {
  const seen = new Map<string, number>(), lists: (readonly string[])[] = []
  const look = (value: unknown): void => {
    if (typeof value !== 'object' || value === null) return
    if (Array.isArray(value)) for (const column of columnsOf(value)) { if (isTexts(column)) { lists.push(column); for (const own of column) seen.set(own, (seen.get(own) ?? 0) + 1) } else column.forEach(look) }
    else Object.values(value).forEach(look)
  }
  look(raw)
  const isOften = (own: string): boolean => (seen.get(own) ?? 0) > 1, more = new Set(lists.filter((list) => list.filter(isOften).length > list.length / 2).flat())
  return [...seen.keys()].filter((own) => isOften(own) || more.has(own))
}
const isTexts = (list: readonly unknown[]): list is string[] => list.length >= LEAST && list.every((own) => typeof own === 'string')
const isList = (value: unknown): value is unknown[] => Array.isArray(value)
const isPlainObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !isList(value)
/** 很多个同样字段的对象 */
function keysOf(list: readonly unknown[]): string[] | null {
  const keys = isPlainObject(list[0]) ? Object.keys(list[0]) : []
  return list.length >= LEAST && keys.length > 0 && list.every((own) => isPlainObject(own) && isDeepStrictEqual(Object.keys(own), keys)) ? keys : null
}
/** 很多行一样长的数组；末尾少一个的也行，那就不能本来就有 null */
function widthOf(list: readonly unknown[]): { readonly width: number; readonly isEven: boolean } {
  const none = { width: 0, isEven: true }
  if (list.length < LEAST || !list.every((own): own is unknown[] => isList(own) && own.length > 1 && own.length < 10)) return none
  const longs = list.map((own) => own.length), width = Math.max(...longs), isEven = width === Math.min(...longs)
  return isEven || (width - Math.min(...longs) === 1 && !list.some((own) => own.includes(null))) ? { width, isEven } : none
}
/** 按列看 */
function columnsOf(list: readonly unknown[]): (readonly unknown[])[] {
  const keys = keysOf(list), width = keys ? 0 : widthOf(list).width
  return keys ? keys.map((key) => list.map((own) => (own as Record<string, unknown>)[key])) : width > 0 ? Array.from({ length: width }, (_, k) => list.map((own) => (own as unknown[])[k] ?? null)) : [list]
}

export function tighten(raw: unknown): string {
  const words = repeated(raw), indexOf = new Map(words.map((own, i) => [own, i]))
  const kinds = new Map<string, Kind>(), order: { readonly index: number; readonly list: readonly number[] }[] = []
  function pack(value: unknown, at: string): unknown {
    if (typeof value === 'string' && value.startsWith(MARK)) throw new Error(`资料里不能有 ${MARK} 开头的字：${value}`)
    if (Array.isArray(value)) {
      const digits = value.length >= LEAST ? digitsOf(value) : undefined
      if (digits !== undefined) {
        const name = `${at} ${digits}`, kind = kinds.get(name) ?? { digits, lists: [] }, list = value.map((own: number) => Math.round(own * 10 ** digits))
        kinds.set(name, kind); kind.lists.push(list); order.push({ index: [...kinds.keys()].indexOf(name), list })
        return `${MARK}${[...kinds.keys()].indexOf(name)}`
      }
      if (isTexts(value)) {
        const long = value[0]?.length ?? 0
        if (long >= 8 && value.length >= 100 && value.every((own) => own.length === long && /^[0-9a-f]+$/.test(own))) return { [MARK]: long, own: pack([...value.join('')].map((own) => Number.parseInt(own, 16)), `${at} x`) }
        if (value.every((own) => indexOf.has(own))) return { [MARK]: 'words', own: pack(value.map((own) => indexOf.get(own)), 'words') }
      }
      const keys = keysOf(value), columns = columnsOf(value)
      if (keys || columns.length > 1) return { [MARK]: keys ?? (widthOf(value).isEven ? 'rows' : 'ragged'), own: columns.map((own, k) => pack(own, `${at}.${keys?.[k] ?? k}`)) }
      return value.map((own) => pack(own, at))
    }
    if (typeof value !== 'object' || value === null) return value
    return Object.fromEntries(Object.entries(value).map(([key, own]) => [key, pack(own, `${at}.${key}`)]))
  }
  const rest = pack(raw, ''), ways = [...kinds.values()].map(({ digits, lists }) => [digits, bestWay(lists)] as const), books = ways.map(([, way]) => createBook(way)), writer = createWriter()
  for (const { index, list } of order) { const book = books[index], way = ways[index]?.[1]; if (book && way) series(writer, book, way, list) }
  const out: Tight = { schema: TIGHT, ways, words, bits: Buffer.from(writer.end()).toString('base64'), rest }, text = JSON.stringify(out)
  if (JSON.stringify(loosen(JSON.parse(text))) !== JSON.stringify(raw)) throw new Error('重新编码以后还原不回来')
  return text
}

/** 哪几份。别的城市的资料不动；小的、文字多的省不下几个字，也不动 */
const URLS = ['data/shanghai/network', 'data/shanghai/city', 'data/shanghai/corridor', 'data/shanghai/road-decks', 'data/shanghai/track-rise', 'data/shanghai/streets/index', 'data/lines/cn-shanghai-1/line'] as const
/** 当模块引用的那几份，由 vite.config.ts 的 jsonPacks 输出 */
export const TIGHT_PACKS: readonly string[] = ['track-round', 'city-sights']
const VIRTUAL = '\0tight:'

/** 只在正式构建时用：源码里写的还是原文件的地址，输出的是重新编码过的。文件名里的哈希照新内容算，编码改了名字就会变 */
export function tightData(root: string): Plugin {
  // 换出来的只有路径，不带域名，拿它再拼格子的地址会出错，所以照原来的写法补全
  const emit = (own: Rolldown.PluginContext, file: string): string => `new URL(import.meta.ROLLUP_FILE_URL_${own.emitFile({ type: 'asset', name: `${file.replace(/^.*\//, '')}.json`, originalFileName: `${file}.json`, source: tighten(JSON.parse(readFileSync(join(root, `${file}.json`), 'utf8'))) })}, import.meta.url).href`
  const fileOf = (text: string): string | undefined => URLS.find((file) => text.endsWith(`/${file}.json`))
  return {
    name: 'itrain-tight-data', apply: 'build', enforce: 'pre',
    resolveId(source) { const file = source.endsWith('?url') ? fileOf(source.slice(0, -4)) : undefined; return file === undefined ? null : `${VIRTUAL}${file}.js` },
    load(id) { return id.startsWith(VIRTUAL) ? `export default ${emit(this, id.slice(VIRTUAL.length, -3))}` : null },
    transform(code, id) {
      if (!/\/src\/[\w/-]+\.ts$/.test(id)) return null
      const out = code.replace(/new URL\('([^']+\.json)', import\.meta\.url\)\.href/g, (whole, path: string) => { const file = fileOf(path); return file === undefined ? whole : emit(this, file) })
      return out === code ? null : { code: out, map: null }
    },
  }
}
