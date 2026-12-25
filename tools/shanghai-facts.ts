// 人工登记的事实、更正依据和待核项。每条都写明凭什么；没有依据的不放进来。
import type { Finding, ShanghaiNetwork } from '../src/line/shanghai-schema.ts'
import type { Sources } from '../src/line/schema.ts'

export const SOURCES: Sources = {
  'gov-line18-phase2': {
    title: '上海市人民政府：18 号线二期开通', url: 'https://www.shanghai.gov.cn/nw17239/20260112/8a7a57212c78409192cfb3ccefb8b9c7.html',
    caveat: '由任务书给出并核实：5 站，开通时不含江杨南路。实现者未联网复读', accessed: '2026-12-23',
  },
  'gov-line2-panxiang': {
    title: '上海市交通委员会：年度报告（2 号线蟠祥路·国家会计学院）', url: 'https://jtw.sh.gov.cn/xwfb2/20260313/ba36df53847348a593e9bf3293354ee8.html',
    caveat: '由任务书给出并核实。实现者未联网复读', accessed: '2026-12-23',
  },
  'sh01-design': { title: '本项目 SH01 推定与说明', url: 'data/shanghai/README.md', caveat: '理由见该文件', accessed: '2026-12-23' },
}

/** node 为 null 表示凡是这个写法都适用 */
export const CORRECTIONS: { node: number | null; raw: string; used: string; evidence: string }[] = [
  { node: 7116961652, raw: '东昌路', used: '浦东南路', evidence: '同一节点的 name:zh 为浦东南路、name:en 为 South Pudong Road，14 号线对向停靠点 7116961168 的 name 也是浦东南路，两点相距约 16 m' },
  { node: null, raw: '蟠祥路・国家会计学院', used: '蟠祥路·国家会计学院', evidence: '只统一间隔号写法，站名见 gov-line2-panxiang' },
]

/** 快照里没有英文名的站，按同类站名的格式推定；呼兰路取 1 号线同名站的写法 */
export const INFERRED_ENGLISH: Record<string, string> = { 通南路: 'Tongnan Road', 长江西路: 'West Changjiang Road', 爱辉路: 'Aihui Road', 呼兰路: 'Hulan Road' }

/** 英文名拼写错误；同名站的其他停靠点写的是右边这个 */
export const ENGLISH_TYPOS: Record<string, string> = { 'National Exhibiation and Convention Center': 'National Exhibition and Convention Center' }

/** 官方通告核过、快照里必须有的站 */
export const ANNOUNCED: { line: string; stations: string[] }[] = [
  { line: '18', stations: ['通南路', '长江西路', '爱辉路', '呼兰路', '康文路'] },
  { line: '2', stations: ['蟠祥路·国家会计学院'] },
]

/** resolvedBy 是 corrections.json 里的编号；套用了那条纠错，待核项就改记为已解决，不删掉 */
export const SUSPECTED: { finding: Finding; resolvedBy: string; resolution: string }[] = [
  {
    finding: { route: null, line: '9', kind: 'suspected-missing-station', note: '金桥与金海路之间，两个方向的关系都没有别的站，疑似缺金吉路' },
    resolvedBy: 'line9-jinji-road', resolution: '原图两个方向的关系在金桥与金海路之间都漏了金吉路；官方通告确认后已补入，停靠里程为推定',
  },
]

export const DRIVABLE: ShanghaiNetwork['drivable'] = [
  { route: '1-xinzhuang-to-fujin-road', line: '1', pack: 'cn-shanghai-1', fromStation: '1/xujiahui', toStation: '1/changshu-road' },
]
