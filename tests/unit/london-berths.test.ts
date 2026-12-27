import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CityNetwork, CityPack } from '../../src/line/city-pack.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import { berthDoorProblems, readCityBerths, type CityBerthRecord, type CityBerths } from '../../tools/city-berths.ts'
import { buildCityNetwork, type CitySourceFile } from '../../tools/city-network.ts'
import { readCity, readFiles } from '../../tools/city-packs.ts'

// 伦敦：大都会线站站停的车在温布利公园和山上哈罗之间走中间两股慢线；艾奇韦尔路区域线用 2 号站台，环线终到用 3 号。
const files = readFiles('london'), network = files.network as CityNetwork, routes = createShanghaiRoutes(network)
const source = readCity('london', 'source/metro') as CitySourceFile, berths = readCityBerths('london') ?? assert.fail('没有换股道登记')
const waysOf = (id: string) => (network.routes.find((own) => own.id === id) ?? assert.fail(id)).tracks.map((index) => (network.tracks[index] ?? assert.fail()).way)
const lineRoutes = (line: string) => network.routes.filter((own) => own.line === line).map(({ id }) => id)
/** 慢线上中间两站和温布利公园的几段，阿克斯桥交路的关系本来就走这几段 */
const SLOW = { out: [287131752, 286465190, 157741169], back: [23032635, 9227257, 286465201] }, FAST = { out: [287131754, 286465189, 157741180], back: [286438735, 157741163, 286465202] }

test('大都会线四种走法，中间两站都在慢线上，快线那几段一段不走', () => {
  for (const line of ['mea', 'mec', 'mew', 'meu']) {
    const all = lineRoutes(line).map((id) => new Set(waysOf(id)))
    assert.equal(all.length, 2)
    assert.ok(all.some((own) => SLOW.out.every((way) => own.has(way))) && all.some((own) => SLOW.back.every((way) => own.has(way))), line)
    for (const way of [...FAST.out, ...FAST.back]) assert.ok(all.every((own) => !own.has(way)), `${line} ${way}`)
  }
})

test('一条登记管的几站都换到新股道上，和阿克斯桥交路停在同一股', () => {
  const twin = (toward: string) => routes.route(lineRoutes('meu').find((id) => id.startsWith(toward)) ?? assert.fail())
  for (const [line, end] of [['mea', 'amersham'], ['mec', 'chesham'], ['mew', 'watford']] as const) for (const id of lineRoutes(line)) {
    const own = routes.route(id), isIn = id.startsWith(`${line}-${end}`), other = twin(isIn ? 'meu-uxbridge' : 'meu-aldgate')
    for (const name of ['wembley-park', 'preston-road', 'northwick-park', ...(isIn ? ['harrow-on-the-hill'] : [])]) {
      const at = own.poseAt(own.stop(`${line}/${name}`).m)
      assert.ok(other.project(at.x, at.z).offsetM < 0.05, `${id} ${name}`)
    }
  }
})

test('艾奇韦尔路：区域线和环线终到各在一股，环线中途那次还停往东的正线', () => {
  for (const id of lineRoutes('dix')) assert.ok(waysOf(id).includes(160464424) && !waysOf(id).includes(160464426), id)
  const whole = network.routes.filter(({ line }) => line === 'cir')
  for (const own of whole) assert.ok(waysOf(own.id).includes(160464426) && !waysOf(own.id).includes(160464424), own.id)
  const [there] = whole.filter(({ id }) => id.startsWith('cir-hammersmith')), calls = there?.stops.filter(({ station }) => station === 'cir/edgware-road') ?? assert.fail()
  assert.equal(calls.length, 2)
  assert.equal(calls[0]?.placed, undefined)
  assert.ok((calls[1]?.placed?.offsetM ?? 0) > 2 && (calls[1]?.placed?.offsetM ?? 99) < 12)
})

test('登记的开门侧和车门资料一样；连着的几站里哪一站写错都报出来', () => {
  assert.deepEqual(berthDoorProblems('london', files.doors, network), [])
  const spoil = (change: (own: { -readonly [key in keyof CityBerthRecord]: CityBerthRecord[key] }) => void) => () => { const own = structuredClone(berths) as unknown as { file: { records: CityBerthRecord[] } }; change(own.file.records.find(({ also }) => also) ?? assert.fail()); return buildCityNetwork(source, files.pack as CityPack, own as unknown as CityBerths) }
  assert.doesNotThrow(spoil(() => {}))
  assert.throws(spoil((own) => { own.also = [...own.also ?? [], { station: '没有这一站', side: 'right' }] }), /不停没有这一站/)
  assert.throws(spoil((own) => { own.also = (own.also ?? []).slice(1) }), /不在换过的中线上/)
})
