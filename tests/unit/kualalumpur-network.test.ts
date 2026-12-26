import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { cityRow as row, testCityRows } from '../helpers/city-rows.ts'

// 吉隆坡。每条线一行；公共的几样在 helpers/city-rows.ts，下面只写这座城特别的事。
const { network, city, pack, carOf } = testCityRows('kualalumpur', { transfers: [22, 5], viewOnly: ['mrl'], rows: [
  row('kjl', "Gombak", "Putra Heights", 37, '4Innovia Metro 300', 80, [0, 35, 2], 2, 1.3, 1.0),
  row('spl', "Sentul Timur", "Putra Heights", 29, '6CSR Zhuzhou AMY', 60, [0, 27, 2], 2, 1.3, 1.0),
  row('agl', "Sentul Timur", "Ampang", 18, '6CSR Zhuzhou AMY', 60, [0, 16, 2], 4, 1.3, 1.0),
  row('kgl', "Kwasa Damansara", "Kajang", 29, '4Siemens Inspiro', 100, [0, 26, 3], 2, 1.3, 1.0),
  row('pyl', "Kwasa Damansara", "Putrajaya Sentral", 36, '4Hyundai Rotem 4-car', 90, [0, 34, 2], 2, 1.3, 1.0),
  row('sal', "Bandar Utama", "Johan Setia", 20, '3CRRC Zhuzhou LRV', 70, [0, 20, 0], 2, 1.3, 1.0),
  row('mrl', "KL Sentral", "Titiwangsa", 11, '4Scomi SUTRA', 60, [0, 11, 0], 2, 1.3, 1.1)
] })

test('直线电机只有格拉那再也线', () => {
  const linear = new Set(network.routes.filter(({ id }) => carOf(id).motor?.value === 'linear').map(({ line }) => line))
  assert.deepEqual([...linear], ['kjl'])
})

test('安邦线现在只在陈秀连和安邦之间开，写明了从哪天起', () => {
  const names = city.stopsOf('agl-chan-sow-lin-to-ampang').map(city.nameOf)
  assert.deepEqual([names[0], names.at(-1), names.length], ['陈秀连', '安邦', 8])
  assert.match(pack.lines['agl']?.services?.[0]?.note ?? '', /2026-06-03/)
})

test('没有开通的站都没有收', () => {
  const names = new Set(network.stations.map(({ name }) => name.en))
  for (const name of ['Tropicana', 'Temasya', 'Raja Muda', 'Bukit Raja Selatan', 'Bandar Botanik', 'Taman Tun Fuad', 'Bandar Malaysia North']) assert.ok(!names.has(name), name)
})

test('地图登记的更正不超过 6 处，和 docs/07 的表一样', () => {
  const doc = readFileSync(new URL('../../docs/07-城市包格式.md', import.meta.url), 'utf8'), { extract, corrections } = pack
  const kinks = new Set((extract.kinks ?? []).map(({ node }) => node)).size, orders = (corrections ?? []).filter(({ tag }) => tag === 'ways:order').length
  assert.deepEqual([extract.joins, extract.stops, extract.strays, extract.straights, extract.swaps].map((own) => own?.length ?? 0), [0, 0, 0, 0, 0])
  assert.deepEqual([kinks, orders], [0, 1])
  assert.ok(doc.includes(`| 吉隆坡 | 0 | 0 | 0 | 0 | 0 | ${kinks} | ${orders} |`))
})
