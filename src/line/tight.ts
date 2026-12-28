// 大份资料里几十万个整数，正式构建时由 tools/tight.ts 重新编码，下载小三四成；这里照原样还原，一个数都不差。
// 做法：一位一位地猜下一个数有多大，猜得越准占得越少（自适应算术编码）。编码和还原走同一段程序，两边不会各算各的。
// 只用整数和加减乘除，不用 Math.cos 这类各家浏览器末位可能不同的函数：差一位，后面就全错。

export const TIGHT = 'itrain.tight/1'
/** 一列数怎么猜。plain：和上一行比大小；路：折线的一步步位移；弯：圆顺弯道的里程、位移、转角 */
export type Way = readonly ['plain', stride: number, order: number] | readonly ['path', stride: number] | readonly ['curve', stride: 4]
export interface Tight { readonly schema: typeof TIGHT; /** 每一类数：小数点后几位，怎么猜 */ readonly ways: readonly (readonly [digits: number, way: Way])[]; /** 出现不止一次的字，用第几个来指 */ readonly words: readonly string[]; readonly bits: string; readonly rest: unknown }

/** 一类数一本：每种场合见过多少次、猜中多少 */
export interface Book { readonly odds: Uint16Array; readonly seen: Uint8Array }
/** 编码时照 bit 写，还原时不看 bit，返回读到的。at 是哪一个场合，负数就是各一半 */
export interface Coder { bit(book: Book, at: number, bit: boolean): boolean }

const EVEN = 32768, SLOWEST = 32
/** 12 位的机会，留一点余地，永远不会说死 */
export const oddsAt = ({ odds }: Book, at: number): number => (at < 0 ? 2048 : Math.max(24, Math.min(4072, (odds[at] ?? EVEN) >> 4)))
/** 见得越多，改得越慢 */
export function learn({ odds, seen }: Book, at: number, bit: boolean): void {
  if (at < 0) return
  const old = odds[at] ?? EVEN, times = seen[at] ?? 0
  odds[at] = old + Math.trunc(((bit ? 65535 : 0) - old) / Math.min(times + 1.6, SLOWEST))
  if (times < SLOWEST) seen[at] = times + 1
}

function createReader(bytes: Uint8Array): Coder {
  let range = 0xffffffff, code = 0, at = 0
  const next = (): number => bytes[at++] ?? 0
  for (let i = 0; i < 4; i++) code = ((code << 8) | next()) >>> 0
  return {
    bit(book, slot) {
      const edge = (range >>> 12) * oddsAt(book, slot), bit = code < edge
      if (bit) range = edge
      else { code -= edge; range -= edge }
      while (range < 0x1000000) { range = (range << 8) >>> 0; code = ((code << 8) | next()) >>> 0 }
      learn(book, slot, bit)
      return bit
    },
  }
}

const lengthOf = (value: number): number => { let v = Math.abs(value), n = 0; for (; v >= 0x40000000; v = Math.floor(v / 2)) n++; return n + 32 - Math.clz32(v) }
/** 每个场合 64 格：前 48 格猜有几位，后面猜正负。尾数的前几位照第几列另放，在最前面 */
const PLACE = 64, SIGN = 48, TAIL = 10 * 512, TOP = 3
export function createBook([kind, stride]: Way): Book {
  const size = TAIL + PLACE * (kind === 'plain' ? 1 + stride * 512 : 800)
  return { odds: new Uint16Array(size).fill(EVEN), seen: new Uint8Array(size) }
}
/** 一个数的写法：先说有几位，再说正负，再说尾数 */
type Put = (column: number, place: number, sign: number, value: number) => number
const putter = (coder: Coder, book: Book): Put => (column, place, sign, value) => {
  const at = TAIL + place * PLACE, size = Math.abs(value), long = lengthOf(value)
  let n = 0
  while (coder.bit(book, at + n, n < long)) n++
  if (n === 0) return 0
  const isMinus = coder.bit(book, at + SIGN + sign, value < 0)
  let out = 1
  for (let i = n - 2; i >= 0; i--) out = out * 2 + (coder.bit(book, i >= n - 1 - TOP ? column * 512 + n * 8 + out : -1, Math.floor(size / 2 ** i) % 2 === 1) ? 1 : 0)
  return isMinus ? -out : out
}
const cap = (value: number, most: number): number => Math.min(most, lengthOf(value))
/** 0 是零，1 是正，2 是负 */
const signOf = (value: number): number => (value > 0 ? 1 : value < 0 ? 2 : 0)

/** 1/5000 弧度的余弦，只用加减乘除。先折到半圈以内，再展开成级数 */
function cosine(turn: number): number {
  const lap = 31415.926535897932, away = Math.abs(turn - Math.round(turn / lap) * lap) / 5000, x = away > 1.5707963267948966 ? 3.141592653589793 - away : away, q = x * x
  const own = 1 - q / 2 * (1 - q / 12 * (1 - q / 30 * (1 - q / 56 * (1 - q / 90 * (1 - q / 132 * (1 - q / 182))))))
  return own === 0 ? 0 : away > 1.5707963267948966 ? -own : own
}
const QUARTER = 7853.981633974483

/** 一行 stride 个数，每一列照自己上面那个猜。order 是 0 存原数，1 存差，2 存差的差。source 是要编码的数，还原时是空的 */
function plain(put: Put, stride: number, order: number, count: number, source: readonly number[]): number[] {
  const out: number[] = [], at = (i: number): number => (i < 0 ? 0 : out[i] ?? 0)
  for (let i = 0; i < count; i++) {
    const column = i % stride, isFirst = i < stride, last = at(i - stride), step = i < stride * 2 ? 0 : last - at(i - stride * 2), beside = column === 0 ? 0 : at(i - 1) - (order > 0 ? at(i - 1 - stride) : 0)
    const guess = order === 0 ? 0 : order === 1 ? last : last + step, hint = order === 0 ? last : step
    out.push(guess + put(column, 1 + ((column * 2 + (isFirst ? 1 : 0)) * 16 + cap(hint, 15)) * 16 + cap(beside, 15), signOf(hint) * 3 + signOf(beside), (source[i] ?? 0) - guess))
  }
  return out
}
/** 折线基本是顺着走的：先放走得多的那个方向，另一个照上一步的斜率猜，只存猜偏了多少。每行前两个数是位移，后面几个是零星的别的 */
function path(put: Put, stride: number, count: number, source: readonly number[]): number[] {
  const out: number[] = []
  let off = 0
  for (let i = 0; i < count; i += stride) {
    // 第一行是起点，不是位移
    const px = i > stride ? out[i - stride] ?? 0 : 0, py = i > stride ? out[i - stride + 1] ?? 0 : 0, isUp = Math.abs(py) > Math.abs(px), long = isUp ? py : px, short = isUp ? px : py, x = source[i] ?? 0, y = source[i + 1] ?? 0
    const u = put(0, 1 + (i === 0 ? 0 : i === stride ? 1 : 2 + cap(long, 20)), signOf(long), isUp ? y : x), guess = long === 0 ? 0 : Math.round(u * short / long)
    const more = put(1, 30 + cap(u, 20) * 12 + (i > stride ? 1 + cap(off, 10) : 0), signOf(off), (isUp ? x : y) - guess), v = guess + more
    if (i > stride) off = more
    out.push(isUp ? v : u, isUp ? u : v)
    for (let k = 2; k < stride; k++) { const old = i > 0 ? out[i - stride + k] ?? 0 : 0; out.push(put(k, 300 + ((k * 2 + (i > 0 ? 1 : 0)) * 6 + cap(old, 5)) * 5 + (k > 2 ? cap(out[i + k - 1] ?? 0, 4) : 0), signOf(old), source[i + k] ?? 0)) }
  }
  return out
}
/** 圆顺弯道，四个数一行：里程、x、z、转角，见 round-tracks.ts。里程是等分全长的整数份；位移照里程和平均方向猜，只差几厘米 */
function curve(put: Put, count: number, source: readonly number[]): number[] {
  const get = (i: number): number => source[i] ?? 0
  let all = -get(0)
  for (let i = 0; i < source.length; i += 4) all += get(i)
  const long = put(0, 0, 0, all), part = long / Math.max(1, Math.round(long / 50)), out = [0, 1, 2, 3].map((k) => put(1 + k, 1 + k, 0, get(k)))
  let way = out[3] ?? 0, run = 0, done = 0, step = 0, turn = 0, offU = 0, offV = 0
  for (let i = 4; i < count; i += 4) {
    const wanted = done + get(i)
    step = put(5, 8 + cap(step, 10) * 10 + cap(turn, 9), 0, Math.round(wanted / part) - run)
    run += step
    const even = Math.round(run * part), m = even + put(6, 120, 0, wanted - even) - done, bend = put(7, 130 + cap(turn, 15) * 11 + cap(step, 10), signOf(turn), get(i + 3))
    // 一段弧的弦比弧短这么多
    const mid = way + bend / 2, half = bend / 10000, chord = m * 10 * (1 - half * half / 6), cx = cosine(mid), cz = cosine(mid - QUARTER), gx = Math.round(chord * cx), gz = Math.round(chord * cz), isUp = Math.abs(cz) > Math.abs(cx), dx = get(i + 1) - gx, dz = get(i + 2) - gz
    const u = put(8, 400 + cap(offU, 8) * 11 + cap(step, 10), signOf(offU), isUp ? dz : dx), lean = Math.round(u * (isUp ? cx / cz : cz / cx))
    offV = put(9, 500 + cap(offV, 8) * 11 + cap(step, 10), signOf(offV) * 3 + signOf(bend), (isUp ? dx : dz) - lean)
    out.push(m, gx + (isUp ? lean + offV : u), gz + (isUp ? u : lean + offV), bend)
    offU = u; done += m; turn = bend; way += bend
  }
  return out
}
/** 一串数。编码时给 source，还原时给空的 */
export function series(coder: Coder, book: Book, way: Way, source: readonly number[]): number[] {
  const put = putter(coder, book), count = put(0, 0, 0, source.length)
  return way[0] === 'plain' ? plain(put, way[1], way[2], count, source) : way[0] === 'path' ? path(put, way[1], count, source) : curve(put, count, source)
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
/** 一串数写成 ~第几类。别的写成 { '~': 哪一种, own }：字段名的数组是很多个同样字段的对象，按列放；rows 是很多行同样长的数组，也按列放；ragged 也是，只是有几行末尾少一个，缺的写 null；words 是一串 words 里有的字；数字是一串这么长的十六进制 */
export const MARK = '~'
/** 不是这种写法的照原样交回：开发和单元测试读的就是原文件 */
export function loosen(raw: unknown): unknown {
  if (!isRecord(raw) || raw.schema !== TIGHT) return raw
  const { ways, words, bits, rest } = raw as unknown as Tight // 由 tools/tight.ts 写，构建时逐份还原核对过
  const books = ways.map(([, way]) => createBook(way)), reader = createReader(Uint8Array.from(atob(bits), (letter) => letter.charCodeAt(0)))
  const open = (value: unknown): unknown => {
    if (typeof value === 'string' && value.startsWith(MARK)) {
      const index = Number(value.slice(1)), [digits, way] = ways[index] ?? [], book = books[index]
      if (digits === undefined || !way || !book) throw new Error('资料的编码不对')
      return series(reader, book, way, []).map((own) => own / 10 ** digits)
    }
    if (Array.isArray(value)) return value.map(open)
    if (!isRecord(value)) return value
    const kind = value[MARK]
    if (kind === undefined) return Object.fromEntries(Object.entries(value).map(([key, own]) => [key, open(own)]))
    if (kind === 'words') return (open(value.own) as number[]).map((index) => words[index]) // 见上面 MARK 的写法，下面几处同
    if (typeof kind === 'number') { const digits = (open(value.own) as number[]).map((own) => own.toString(16)).join(''); return Array.from({ length: digits.length / kind }, (_, i) => digits.slice(i * kind, (i + 1) * kind)) }
    const columns = open(value.own) as readonly (readonly unknown[])[], across = (i: number): unknown[] => columns.map((column) => column[i])
    return (columns[0] ?? []).map((_, i) => (Array.isArray(kind) ? Object.fromEntries(across(i).map((own, k) => [kind[k], own])) : kind === 'rows' ? across(i) : across(i).filter((own) => own !== null)))
  }
  return open(rest)
}
