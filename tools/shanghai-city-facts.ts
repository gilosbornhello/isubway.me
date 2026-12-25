// 城市和沿线的人工登记：选哪些地标、为什么不用同名要素、哪些没有资料。
import type { Name } from '../src/line/schema.ts'
import type { Coverage, River } from '../src/line/shanghai-schema.ts'

/** 快照只有河道中线，没有河宽。这里只给一个能看出大小之别的整数，不代表任何断面 */
export const RIVER_WIDTHS: Record<River['id'], River['widthM']> = {
  huangpu: { value: 400, level: 'inferred', source: 'sh01-design', note: '快照只有中线；按市区段的大致印象取整，沿程宽窄不详' },
  'suzhou-creek': { value: 50, level: 'inferred', source: 'sh01-design', note: '快照只有中线；按市区段的大致印象取整，沿程宽窄不详' },
}
/** 有层数、没有高度的建筑，每层按 3.2 m 推定 */
export const STOREY_M = 3.2

interface LandmarkEntry { id: string; name: Name; kind: string; osm: string | null; note: string }
const place = (
  id: string, zh: string, en: string, kind: string, osm: string | null,
  note = '位置取外框或轮廓中心；外形没有资料，画出来的楼形都是推定',
): LandmarkEntry => ({ id, name: { zh, en }, kind, osm, note })

export const LANDMARKS: LandmarkEntry[] = [
  place('shanghai-tower', '上海中心大厦', 'Shanghai Tower', 'tower', 'way/165792123'),
  place('swfc', '上海环球金融中心', 'Shanghai World Financial Center', 'tower', 'way/10691100'),
  place('jin-mao', '金茂大厦', 'Jin Mao Tower', 'tower', 'way/376075961'),
  place('oriental-pearl', '东方明珠广播电视塔', 'Oriental Pearl Tower', 'tower', null, '快照里同名的只有公交站点和站区，没有塔本身。公交站离塔有距离，不能当塔位，需补一次查询'),
  place('xujiahui-cathedral', '徐家汇天主堂', 'St. Ignatius Cathedral', 'church', null, '快照的地标和沿线建筑里都没有这个名称，需补一次查询'),
  place('grand-gateway', '港汇恒隆广场', 'Grand Gateway', 'mall', 'way/497892281', '地标快照没有，取自沿线建筑“港汇恒隆广场2座”的外框中心，不是整组建筑的中心'),
  place('metro-city', '美罗城', 'Metro City', 'mall', 'way/225521733'),
  place('shanghai-stadium', '上海体育场', 'Shanghai Stadium', 'stadium', 'way/15783341'),
  place('shanghai-indoor-stadium', '上海体育馆', 'Shanghai Indoor Stadium', 'stadium', 'way/47229124'),
  place('jingan-temple', '静安寺', "Jing'an Temple", 'temple', 'way/13981430'),
  place('exhibition-center', '上海展览中心', 'Shanghai Exhibition Center', 'hall', 'relation/7469147'),
  place('symphony-hall', '上海交响乐团音乐厅', 'Shanghai Symphony Hall', 'theatre', 'way/430115768'),
  place('grand-theatre', '上海大剧院', 'Shanghai Grand Theatre', 'theatre', 'way/39763758'),
  place('shanghai-museum', '上海博物馆', 'Shanghai Museum', 'museum', 'way/161090899'),
  place('science-museum', '上海科技馆', 'Shanghai Science and Technology Museum', 'museum', 'way/43927496'),
  place('astronomy-museum', '上海天文馆', 'Shanghai Astronomy Museum', 'museum', 'way/979458385'),
  place('shanghai-centre', '上海商城', 'Shanghai Centre', 'mall', 'way/255637434'),
  place('railway-station', '上海站', 'Shanghai Railway Station', 'railway', 'way/30785567'),
  place('south-railway-station', '上海南站', 'Shanghai South Railway Station', 'railway', 'way/95115662'),
  place('hongqiao-railway-station', '上海虹桥站', 'Shanghai Hongqiao Railway Station', 'railway', 'way/70364443'),
  place('hongqiao-airport', '上海虹桥国际机场', 'Shanghai Hongqiao International Airport', 'airport', 'relation/21913346'),
  place('pudong-airport', '上海浦东国际机场', 'Shanghai Pudong International Airport', 'airport', 'relation/19842271'),
]

/** 名称相同但不采用的要素 */
export const LANDMARK_DUPLICATES: { osm: string; why: string }[] = [
  { osm: 'relation/5602067', why: '金茂大厦的三维建筑关系，中心与 way/376075961 相同，没有高度' },
  { osm: 'way/404687050', why: '音乐厅的场地轮廓，已取主楼' },
  { osm: 'way/430115769', why: '音乐厅的另一栋附楼，已取主楼' },
  { osm: 'way/438483942', why: '展览中心的场地轮廓，已取建筑' },
  { osm: 'way/610744664', why: '天文馆的场地轮廓，已取建筑' },
  { osm: 'way/756855241', why: '上海音乐学院的一处校区，是否主校区不明，不作地标' },
  { osm: 'relation/13058055', why: '名称为上海音乐学院，与另一处相距十余公里，用途不明，不采用' },
]

export const CITY_COVERAGE: Coverage[] = [
  { what: '黄浦江、苏州河（吴淞江）中线', status: 'complete', note: '各连成一条；河宽、岸线没有资料。黄浦江塘河、绿带河是别的小河，未收' },
  { what: '海岸线和江中岛屿', status: 'partial', note: '查询范围 30.80–31.59°N、121.10–121.97°E，碰到范围边界的整段保留，之外断开' },
  { what: '快速路', status: 'partial', note: '只有标为 motorway 的路，范围 31.10–31.37°N、121.30–121.72°E。内环、中环、南北和延安高架多标为 trunk，全市范围没有；沿线包里有三站附近的几段。匝道没有' },
  { what: '公园：徐家汇、人民、复兴、长风、中山、静安', status: 'complete', note: '轮廓完整' },
  { what: '公园：世纪公园、鲁迅公园', status: 'missing', note: '查询写了名称但没有返回结果，可能不是单一轮廓，需补一次查询' },
  { what: '地标：东方明珠、徐家汇天主堂', status: 'missing', note: '没有本体位置，见各自说明' },
  { what: '地标：上海图书馆、上海交通大学徐汇校区', status: 'missing', note: '图书馆只有同名地铁站；交大没有返回结果' },
  { what: '沿线以外的城市建筑', status: 'missing', note: '没有资料，城市远景只能示意，不能当真实楼群' },
]

export const CORRIDOR_COVERAGE: Coverage[] = [
  { what: '建筑外框', status: 'partial', note: '范围见 buildingBounds。只有外框，多数没有层数和高度' },
  { what: '道路', status: 'partial', note: '主干路、次干路、支路和高架；居住区内部道路没有查询。不含宽度，车道数只有部分路段有' },
  { what: '公园和水面', status: 'complete', note: '查询范围内的单一轮廓' },
]
