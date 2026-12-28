// 现在开的是哪座城。十份资料的模块各自默认带着上海的一份；开别的城时，由那座城的入口把它的文件交到这里。
// 一个页面只开一座城，换城要重新载入页面，所以不会有两座城的资料混在一起。

export type CityFile = 'metro-doors' | 'metro-fleets' | 'metro-limits' | 'metro-power' | 'metro-forms' | 'metro-gates' | 'gate-gaps' | 'metro-drive' | 'metro-rides' | 'metro-cabs' | 'metro-sound' | 'metro-stations' | 'metro-traffic' | 'metro-transfers' | 'stop-marks' | 'street-scenes' | 'city-trees' | 'city-sights' | 'sight-shapes' | 'street-style' | 'track-rise' | 'span-bridges'
/** 城市密度从这里往外降，x 东、z 南，m */
export interface CityCentre { readonly x: number; readonly z: number }
export interface CityData { readonly id: string; readonly name?: string; /** 地图的署名 */ readonly credit?: string; /** 能开、能看的线有几条 */ readonly lines?: number; /** 先只能看的线和原因 */ readonly viewOnly?: Readonly<Record<string, string>>; /** 只收了一段的线和说明 */ readonly partial?: Readonly<Record<string, string>>; /** 界面上说“几条”什么。不写是地铁 */ readonly lineWord?: string; /** 列的是车次、不是线的城，线路数后面写这个，如“个车次” */ readonly runWord?: string; /** 线名带括号别名、顶栏放不下的城 */ readonly cutsAlias?: true; /** 选线键上的短名，照线名截不好的才写 */ readonly shorts?: Readonly<Record<string, string>>; readonly centre?: CityCentre; readonly files: Readonly<Partial<Record<CityFile, unknown>>> }

let now: CityData | null = null
/** 已经有人问过现在是哪座城，或读过它的资料 */
let isSettled = false
/** 只能在读任何资料以前定一次。读过再换，画面里就会混进两座城的东西，所以当场报错 */
export function openCity(city: CityData): void {
  if (isSettled || now) throw new Error(`已经在开 ${now?.id ?? 'shanghai'}，要换成 ${city.id} 得重新载入页面`)
  now = city
}
/** 只给用例用：重新开始，像刚打开页面一样 */
export function resetCity(city: CityData | null = null): void { now = city; isSettled = false; added = packs = {} }
/** 同一种资料各城格式相同，只是格式名不同：上海写 itrain.shanghai-…，别的城写 itrain.city-… */
export const isFormat = (schema: unknown, kind: string): boolean => schema === `itrain.shanghai-${kind}/1` || schema === `itrain.city-${kind}/1`
/** 现在这座城的资料，原样交给后台线程用。上海是 null */
export function cityNow(): CityData | null { isSettled = true; return now }
export function cityId(): string { isSettled = true; return now?.id ?? 'shanghai' }
export const isShanghai = (): boolean => cityId() === 'shanghai'
/** 界面上写的城市名和线数 */
export const cityName = (): string => (isShanghai() ? '上海' : now?.name ?? cityId())
export const cityLines = (): number => (isShanghai() ? 19 : now?.lines ?? 0)
/** 几条“地铁”。有磁浮和有轨电车的城改个说法 */
export const cityLineWord = (): string => (isShanghai() ? '地铁' : now?.lineWord ?? '地铁')
/** “14 条线”“30 个车次”这样的一截 */
export const cityCount = (word = '线'): string => `${cityLines()} ${(isShanghai() ? null : now?.runWord) ?? `条${word}`}`
/** 选线键上写什么。没有另取短名的是 null */
export const shortOf = (line: string): string | null => (isShanghai() ? null : now?.shorts?.[line] ?? null)
/** 开车时顶栏和报站里的线名。别名写全了会把“开往哪里”挤掉 */
export const rideLineName = (name: string): string => (!isShanghai() && now?.cutsAlias ? name.replace(/（[^（）]*）$/, '') : name)
/** 首页要写的地图署名。首页还没有读线网，所以不从 city-network-load.ts 取。上海首页写自己的一句，这里是空的 */
export const cityCredit = (): string => now?.credit ?? ''
/** 这条线先只能看的原因。能开的是 null */
export const viewOnlyOf = (line: string): string | null => (isShanghai() ? null : now?.viewOnly?.[line] ?? null)
/** 这几条线里只收了一段的，要给玩家看的话。都全收了的是 null */
export const partialOf = (lines: readonly string[]): string | null => (isShanghai() ? null : lines.flatMap((line) => now?.partial?.[line] ?? []).join('。') || null)
/** 上海以外的城的一份原始资料；上海的由各模块自己读，这里是 undefined */
export const cityRaw = (file: CityFile): unknown => (isShanghai() ? undefined : now?.files[file])
/** 这座城有没有这份资料。没有的，用到它的入口就不放出来 */
export const cityHas = (file: CityFile): boolean => isShanghai() || now?.files[file] !== undefined

/** 上海是人民广场附近。别的城没写就是线网的原点 */
const SHANGHAI_CENTRE: CityCentre = { x: 2500, z: -2900 }
export const cityCentre = (): CityCentre => (cityId() === 'shanghai' ? SHANGHAI_CENTRE : now?.centre ?? { x: 0, z: 0 })

type Facts = Readonly<Record<string, unknown>>
/** 上海另外加开的线（磁浮、市域机场线）各份资料里自己的那几行。它们不在 19 条里，资料各自一份，读到了才并进来 */
export type AddedFacts = Readonly<Partial<Record<CityFile, Facts>>>
let added: AddedFacts = {}
let packs: Readonly<Record<string, AddedFacts>> = {}
export function addFacts(line: string, files: AddedFacts): void {
  packs = { ...packs, [line]: files }
  const out: Partial<Record<CityFile, Facts>> = {}
  for (const own of Object.values(packs)) for (const [name, facts] of Object.entries(own) as [CityFile, Facts][]) out[name] = out[name] ? joinFacts(out[name], facts) : facts // 键就是资料名
  added = out
}
/** 只并最外面一层的表和清单。同名的说明已经写过，照原来的；两边都有同一条线就是资料写重了 */
export function joinFacts(raw: unknown, more: Facts): Facts {
  const base = raw as Facts // 各份资料的最外层都是表，格式由各自的用例查
  return { ...base, ...Object.fromEntries(Object.entries(more).map(([key, own]) => {
    const old = base[key]
    if (old === undefined) return [key, own]
    if (Array.isArray(old) && Array.isArray(own)) return [key, [...old as unknown[], ...own as unknown[]]]
    if (typeof old !== 'object' || old === null || typeof own !== 'object' || own === null) throw new Error(`${key} 并不进去`)
    const twice = Object.keys(own).find((name) => Object.hasOwn(old, name))
    if (twice !== undefined) throw new Error(`${key} 里的 ${twice} 写重了`)
    return [key, { ...old, ...own }]
  })) }
}

/** 某份资料按现在的城市取。查询用的表只在换了资料以后重建一次 */
export function perCity<T>(file: CityFile, shanghai: unknown, create: (raw: unknown) => T): () => T {
  let made: { readonly raw: unknown; readonly more: unknown; readonly value: T } | null = null
  return () => {
    isSettled = true
    const raw = now === null ? shanghai : now.files[file], more = now === null ? added[file] : undefined
    if (raw === undefined) throw new Error(`${cityId()} 没有 ${file}`)
    made = made?.raw === raw && made.more === more ? made : { raw, more, value: create(more ? joinFacts(raw, more) : raw) }
    return made.value
  }
}
