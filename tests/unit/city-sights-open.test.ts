import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { after, test } from 'node:test'
import { BEIJING } from '../../src/line/cities/beijing.ts'
import { MOSCOW } from '../../src/line/cities/moscow.ts'
import { NEWYORK } from '../../src/line/cities/newyork.ts'
import { TOKYO } from '../../src/line/cities/tokyo.ts'
import { GUANGZHOU } from '../../src/line/cities/guangzhou.ts'
import { SHENZHEN } from '../../src/line/cities/shenzhen.ts'
import { openEntry, type CityEntry } from '../../src/line/city-entry.ts'
import { resetCity } from '../../src/line/city-facts.ts'
import { loadNetwork } from '../../src/line/city-network-load.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import { HEIGHT_M } from '../../src/world/city-heights.ts'
import { Pen } from '../../src/world/city-landmarks-pen.ts'
import { drawBridges, drawCables } from '../../src/world/city-sights-bridges.ts'
import { SIGHT_DATA, sightShapes, type Fact } from '../../src/world/city-sights-data.ts'
import { drawSights } from '../../src/world/city-sights.ts'
import { sightParts } from '../../src/world/sight-layer.ts'

// 上海以外的城开起来以后，画出来的正好是登记过的那些地标，不压轨道和站台。

const read = async (url: string): Promise<unknown> => JSON.parse(await readFile(new URL(url), 'utf8'))
after(() => resetCity())

const CITIES: readonly { readonly entry: CityEntry; readonly names: readonly string[]; readonly most: number }[] = [
  { entry: SHENZHEN, most: 30_000, names: ['平安金融中心', '京基100', '信兴广场（地王大厦）', '赛格广场', '中国华润大厦', '深圳湾体育中心', '深业上城', '星河双子塔', '市民中心', '深圳北站', '大运中心', '宝安机场 T3 航站楼', '深圳国际会展中心', '梧桐山电视塔'] },
  { entry: GUANGZHOU, most: 30_000, names: ['广州塔', '广州周大福金融中心', '广州国际金融中心', '中信广场', '珠江城大厦', '广州大剧院', '中山纪念堂', '石室圣心大教堂', '琶洲塔', '广交会展馆', '广州南站', '广东奥林匹克体育场', '亚运城综合体育馆', '广州圆大厦'] },
  { entry: BEIJING, most: 30_000, names: ['中信大厦（中国尊）', '国贸三期', '中央广播电视总台光华路办公区', '国家体育场', '国家游泳中心', '国家大剧院', '中央广播电视塔', '北京奥林匹克塔', '北京南站', '天坛祈年殿', '望京SOHO', '首钢滑雪大跳台', '大兴机场航站楼', '首都机场 3 号航站楼', '天安门城楼', '正阳门和箭楼', '午门', '太和门', '故宫三大殿', '故宫后三宫', '毛主席纪念堂', '神武门', '人民英雄纪念碑', '人民大会堂', '中国国家博物馆'] },
  { entry: TOKYO, most: 30_000, names: ['东京晴空塔', '东京塔', '东京巨蛋', '两国国技馆', '东京都厅舍', 'NTT 都科摩代代木大厦', '蚕茧大楼', '涩谷 SCRAMBLE SQUARE', '国立代代木竞技场第一体育馆', '麻布台之丘森 JP 塔', '东京站丸之内站房', '浅草寺五重塔和本堂', '葛西临海公园摩天轮', '船堀塔楼', '东京国际展示场会议楼', '东京门大桥'] },
  { entry: NEWYORK, most: 30_000, names: ['世贸中心一号楼', '帝国大厦', '克莱斯勒大厦', '范德比尔特一号楼', '中央公园塔', '哈德逊城市广场 30 号', '列克星敦大道 601 号', '自由女神像', '法院广场一号', '布鲁克林塔', '威廉斯堡钟楼', '法拉盛棒球场', '布朗克斯棒球场', '大地球仪', '跳伞塔', '康尼岛木架过山车'] },
  { entry: MOSCOW, most: 30_000, names: ['奥斯坦金诺电视塔', '联邦大厦', '欧科双塔', '水星城大厦', '双都塔', '演化大厦', '莫斯科大学主楼', '乌克兰饭店', '卢日尼基体育场', '救世主大教堂', '瓦西里升天教堂', '舒霍夫塔', '莫斯科的太阳摩天轮', '基辅站', '如画大桥', '克里米亚桥'] },
]
/** 露天站台从轨道中线往外到这么远，站台面以上这么高，不许有东西 */
const PLATFORM_M = 5.6, HEADROOM_M = 4, HALF_TRAIN_M = 95

for (const { entry, names, most } of CITIES) test(`${entry.name}：地标的数量、名字、来源和位置`, async () => {
  resetCity(); await openEntry(entry, read)
  const pen = new Pen(), cables = new Pen(), places = drawSights(pen), bridges = drawBridges(pen), { sights, hills, lakes, sources } = SIGHT_DATA
  assert.deepEqual(sights.map(({ name }) => name).sort(), [...names].sort())
  assert.equal(Object.keys(sightShapes().sights).length, sights.length)
  assert.deepEqual(places.map(({ id }) => id), [...sights, ...hills, ...lakes].map(({ id }) => id))
  assert.equal(bridges.length, SIGHT_DATA.bridges.length)
  const isKnown = ({ level, source, why }: Fact, id: string) => { assert.ok(level === 'public' ? source !== undefined && sources[source] : why, `${id} 的高度没有来源也没有理由`) }
  for (const { id, parts } of sights) for (const { topM } of parts) isKnown(topM, id)
  drawCables(cables)
  for (const own of [pen, cables]) assert.ok(own.position.every(Number.isFinite))
  assert.ok((pen.index.length + cables.index.length) / 3 < most, `${(pen.index.length + cables.index.length) / 3} 个三角形`)

  // 站台：每个露天停靠点前后半列车
  const network = await loadNetwork(read), routes = createShanghaiRoutes(network), cells = new Map<string, { x: number; z: number; topM: number }[]>(), keyOf = (x: number, z: number) => `${Math.floor(x / 20)},${Math.floor(z / 20)}`
  for (const { id, stops } of network.routes) { const route = routes.route(id); for (const { m } of stops) for (let d = -HALF_TRAIN_M; d <= HALF_TRAIN_M; d += 2) {
    const at = Math.max(0, Math.min(route.lengthM, m + d)), { x, z, structure } = route.poseAt(at)
    if (structure === 'underground') continue
    const topM = (structure === 'elevated' ? HEIGHT_M.elevated : HEIGHT_M.surface) + HEADROOM_M, key = keyOf(x, z)
    cells.set(key, [...(cells.get(key) ?? []), { x, z, topM }])
  } }
  assert.ok(cells.size > 0)
  // 离站台远的面不用细查
  const wide = new Set([...cells.values()].flat().map(({ x, z }) => `${Math.floor(x / 100)},${Math.floor(z / 100)}`)), isNear = (west: number, east: number, north: number, south: number) => { for (let i = Math.floor((west - 9) / 100); i <= Math.floor((east + 9) / 100); i++) for (let j = Math.floor((north - 9) / 100); j <= Math.floor((south + 9) / 100); j++) if (wide.has(`${i},${j}`)) return true; return false }
  const check = (x: number, y: number, z: number) => { for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const p of cells.get(keyOf(x + i * 20, z + j * 20)) ?? []) assert.ok(y > p.topM || Math.hypot(p.x - x, p.z - z) > PLATFORM_M, `站台上有东西：${[x, y, z].map(Math.round).join()}`) }
  const { position: p, index } = pen
  for (let i = 0; i < index.length; i += 3) {
    const [a = [0, 0, 0], b = a, c = a] = [0, 1, 2].map((k) => { const v = (index[i + k] ?? 0) * 3; return [p[v] ?? 0, p[v + 1] ?? 0, p[v + 2] ?? 0] as const })
    if (Math.min(a[1], b[1], c[1]) > HEIGHT_M.elevated + HEADROOM_M) continue
    if (!isNear(Math.min(a[0], b[0], c[0]), Math.max(a[0], b[0], c[0]), Math.min(a[2], b[2], c[2]), Math.max(a[2], b[2], c[2]))) continue
    const n = Math.max(1, Math.ceil(Math.max(Math.hypot(b[0] - a[0], b[2] - a[2]), Math.hypot(c[0] - a[0], c[2] - a[2])) / 4))
    for (let u = 0; u <= n; u++) for (let v = 0; v <= n - u; v++) { const at = (k: 0 | 1 | 2) => a[k] + (b[k] - a[k]) * u / n + (c[k] - a[k]) * v / n; check(at(0), at(1), at(2)) }
  }
  for (const { list } of sightParts([]).all()) for (let i = 0; i < list.length; i += 16) { const [x = 0, y = 0, z = 0, , dx = 0, dy = 0, dz = 0] = list.slice(i, i + 16); for (let k = 0; k <= 10; k++) check(x + dx * k / 10, y + dy * k / 10, z + dz * k / 10) }
})

for (const { entry: { id, name } } of CITIES) test(`${name}：来源页带着高程资料要求的两句原文，画了的地标出处都列得出`, async () => {
  const saved = await readFile(new URL(`../../data/${id}/sources.json`, import.meta.url), 'utf8'), facts = JSON.parse(await readFile(new URL(`../../data/${id}/city-sights.json`, import.meta.url), 'utf8')) as { notices?: string[]; hills: unknown[]; sources: Record<string, { url: string }> }
  const notices = facts.notices ?? []
  assert.equal(notices.length, facts.hills.length > 0 ? 2 : 0, '画了山才用高程资料')
  for (const text of [...notices, ...Object.values(facts.sources).map(({ url }) => url)]) assert.ok(saved.includes(text), text)
})
