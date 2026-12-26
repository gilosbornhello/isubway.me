// 不是普通两条钢轨的线路制式。资料写在 metro-power.json 那条线的 guideway 里，画面也从那里读；这里管核对，和画面现在画得出哪几种。

/** tyred-rail 是巴黎式胶轮：两条 1435 mm 钢轨外侧各一条走行道，再外面立着两条导向轨 */
export type GuidewayKind = 'tyred-rail'
/** 近景已经画得出的制式。走行道和导向轨画好以后才往里加，加了要重建城市包。没列在这里的线，工具自动标只能看 */
export const DRAWN_GUIDEWAYS: readonly GuidewayKind[] = []
/** 还画不出时给玩家看的原因 */
const UNDRAWN: Readonly<Record<GuidewayKind, string>> = { 'tyred-rail': '胶轮车的走行道和两侧导向轨还没有画' }

export interface GuidewayFact<T> { readonly value: T | null; readonly level: 'public' | 'inferred' | 'unknown'; readonly source: string; readonly note?: string }
/** 长度都是 m。横向从线路中线量，高度从钢轨顶面量 */
export interface Guideway {
  readonly kind: GuidewayKind
  readonly rollwayWidthM: GuidewayFact<number>; readonly rollwayCentreM: GuidewayFact<number>
  /** 走行道是什么做的，如工字钢、混凝土 */ readonly rollwayMaterial: GuidewayFact<string>
  /** 导向轨顶面多高 */ readonly guideTopM: GuidewayFact<number>; /** 导向轮贴着的那一面，立着多高 */ readonly guideDepthM: GuidewayFact<number>; /** 那一面离中线多远 */ readonly guideFaceM: GuidewayFact<number>
  /** 电从哪里来、往哪里回 */ readonly current: GuidewayFact<string>
  /** 露天和雨天加减速差多少，或有没有防滑的做法 */ readonly wet: GuidewayFact<string>
}

type Fields = Record<string, unknown>
const isRecord = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value)
const isText = (value: unknown): value is string => typeof value === 'string' && value !== ''
/** 离谱的多半是单位写错，如把毫米当米 */
const within = (from: number, to: number) => (value: unknown): boolean => typeof value === 'number' && value >= from && value <= to
const FACTS: Readonly<Record<Exclude<keyof Guideway, 'kind'>, (value: unknown) => boolean>> = {
  rollwayWidthM: within(0.1, 1), rollwayCentreM: within(0.7, 1.6), rollwayMaterial: isText, guideTopM: within(0.05, 1), guideDepthM: within(0.05, 0.5), guideFaceM: within(0.9, 2), current: isText, wet: isText,
}
const isKind = (value: unknown): value is GuidewayKind => typeof value === 'string' && Object.hasOwn(UNDRAWN, value)

/** 每一项都要写，查不到的写未知；推定和未知要写理由 */
export function guidewayProblems(id: string, raw: unknown, isKnown: (source: unknown) => boolean): string[] {
  if (raw === undefined) return []
  if (!isRecord(raw) || !isKind(raw.kind)) return [`${id} 的制式不认得`]
  return Object.entries(FACTS).flatMap(([key, isValue]) => {
    const fact = raw[key]
    if (!isRecord(fact)) return [`${id} 的制式没有写 ${key}`]
    const { value, level, source, note } = fact, isUnknown = level === 'unknown'
    if (!isKnown(source) || !(level === 'public' || level === 'inferred' || isUnknown)) return [`${id} 的制式，${key} 的等级或来源不对`]
    if (isUnknown ? value !== null : !isValue(value)) return [`${id} 的制式，${key} 的值不对`]
    return level !== 'public' && !isText(note) ? [`${id} 的制式，${key} 没有写理由`] : []
  })
}
/** 这种制式现在画不出，返回原因；画得出、或就是普通钢轨的，返回 null */
export const undrawnGuideway = (kind: GuidewayKind | undefined, drawn: readonly GuidewayKind[] = DRAWN_GUIDEWAYS): string | null => (kind === undefined || drawn.includes(kind) ? null : UNDRAWN[kind])
