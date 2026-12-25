import type { CardFact } from '../line/station-facts.ts'
import type { StripReading } from '../line/station-facts-strip.ts'

// 车站卡、资料条和来源页上的字。

const LEVELS = { measured: '实测', public: '公开', inferred: '推定', unknown: '未知' } as const
const VALUES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  platformType: { island: '岛式', side: '侧式', mixed: '岛式和侧式都有', stacked: '上下叠层' },
  doorSide: { left: '左侧', right: '右侧', both: '两侧都开' },
  structure: { underground: '地下', elevated: '高架', surface: '地面' },
}
const metres = (m: number): string => `${m.toLocaleString('en-US', { maximumFractionDigits: 1 })} m`
const linesText = (lines: readonly string[]): string => lines.map((line) => (/^\d+$/.test(line) ? line : { pujiang: '浦江线' }[line] ?? line)).join('、').replace(/(\d)$/, '$1 号线')

export const stationText = {
  open: '车站介绍',
  openTitle: (station: string) => `${station}的介绍`,
  choose: '换一站看',
  close: '关闭',
  quick: { lines: '线路', opened: '启用' },
  year: (opened: string) => `${opened.slice(0, 4)} 年`,
  full: '全部资料',
  unknown: '未知',
  levels: LEVELS,
  /** 公开的再分一手、二手。没分过的，维基百科算二手 */
  level({ level, hand, source }: Pick<CardFact, 'level' | 'hand' | 'source'>): string {
    const own = hand ?? (source && /^https?:\/\/[\w.]*wikipedia\.org\//.test(source.url) ? 'second' : null)
    return level === 'public' && own ? `${LEVELS.public}${{ first: '一手', second: '二手' }[own]}` : LEVELS[level]
  },
  levelsNote: '「公开」指有公开页面这样写，不等于运营方确认，「二手」是百科、新闻这类转述；「推定」是按同类数据或算法得出；「未知」是还没查到。',
  fields: {
    nameEn: '英文名', lead: '特色', opened: '启用日期', lines: '线路', transfers: '可换乘', platformType: '站台形式', doorSide: '开门侧', centreM: '公开里程', structure: '地下或高架',
    floors: '站层', depthM: '深度', platformLengthM: '站台长度', platformDoors: '站台门', feature: '特色', trivia: '小知识',
  } satisfies Record<CardFact['field'], string>,
  value({ field, value }: Pick<CardFact, 'field' | 'value'>): string {
    if (value === null) return LEVELS.unknown
    if (typeof value === 'number') return metres(value)
    if (typeof value !== 'string') return value.length > 0 ? linesText(value) : '无'
    return VALUES[field]?.[value] ?? value
  },
  /** 没有写过一句话的站，用现成的两项拼 */
  plainLead: (structure: string | null, transfers: readonly string[]) => `${structure === null ? '' : VALUES.structure?.[structure] ?? ''}车站${transfers.length > 0 ? `，附近可换 ${linesText(transfers)}` : ''}。`,
  plainLeadNote: '由下面的资料拼成',
  cite: (number: number) => `来源 ${number}`,
  checked: (day: string) => `核对于 ${day}`,
  published: (day: string) => `资料日期 ${day}`,
  sources: '来源',
  loading: '正在读资料…', retry: '再读一次',
  failed: '资料没有读到。网络断开，或者文件没有下载完。不影响驾驶，连上以后再读一次。',

  strip: {
    label: '这里的资料', key: '资料', keyHint: '按住 Tab 看里程、限速、坡度和半径可不可靠',
    items: { mileage: '里程', limit: '限速', gradient: '坡度', bend: '半径' }, power: '供电',
    mileage: (from: StripReading['from'], m: number) => (from === 'line' ? `K${Math.floor(m / 1000)}+${String(Math.floor(m % 1000)).padStart(3, '0')}` : `离起点 ${(m / 1000).toFixed(2)} km`),
    limit: (kmh: number) => `${kmh} km/h`,
    gradient: (perMille: number) => (Math.abs(perMille) < 0.05 ? '平坡' : `${perMille > 0 ? '上坡' : '下坡'} ${Math.abs(perMille).toFixed(1)}‰`),
    straight: '直线',
    bend: (radiusM: number, hand: 'left' | 'right' | null, isEasing: boolean) => `${isEasing ? '进出弯，' : ''}${hand === 'left' ? '左弯' : '右弯'} ${Math.round(radiusM)} m`,
  },

  list: {
    title: '资料来源',
    train: '列车：参数参考 01A06 的 8 节 A 型车，制动参考同线车型。',
    offline: '全部来源随游戏一起下载，断网也能看。网址只列出文字，本页不会连到外部。',
    osm: '地图数据', osmNote: '线路走向、站位、道路、江河和建筑外框来自 OpenStreetMap，由本项目加工。',
    osmLicense: (license: string) => `许可：${license}`,
    outside: (count: number) => `公开来源（${count} 份）`, own: '本项目自己整理和推定的',
    used: (names: readonly string[]) => `用在：${names.join('、')}`,
    partial: '其余来源还没有下载到，下面先列出三站挑战的。连上网以后再打开一次。',
  },
} as const
