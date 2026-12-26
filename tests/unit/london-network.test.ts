import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { cityRow as row, testCityRows } from '../helpers/city-rows.ts'

// 伦敦。同一条线的几种走法各一行；公共的几样在 helpers/city-rows.ts，下面只写这座城特别的事。
const { network, city, pack, carOf } = testCityRows('london', { transfers: [201, 45], viewOnly: [], rows: [
  row('bak', "Harrow & Wealdstone", "Elephant & Castle", 25, '7TS1972', 70, [24, 0, 1], 6, 1.4, 1.14),
  row('cen', "West Ruislip", "Epping", 37, '8TS1992', 100, [30, 5, 2], 4, 1.4, 1.14),
  row('ceh', "Ealing Broadway", "Hainault", 31, '8TS1992', 100, [25, 4, 2], 4, 1.4, 1.14),
  row('cew', "Hainault", "Woodford", 5, '8TS1992', 100, [3, 0, 2], 2, 1.4, 1.14),
  row('cir', "Hammersmith (H&C and Circle lines)", "Edgware Road", 37, '7S7', 100, [33, 1, 2], 2, 1.4, 1.15),
  row('hac', "Hammersmith (H&C and Circle lines)", "Barking", 29, '7S7', 100, [27, 0, 2], 4, 1.4, 1.15),
  row('die', "Ealing Broadway", "Upminster", 43, '7S7', 100, [37, 3, 3], 2, 1.4, 1.15),
  row('dir', "Richmond", "Upminster", 42, '7S7', 100, [36, 3, 3], 2, 1.4, 1.15),
  row('diw', "Wimbledon", "Barking", 33, '7S7', 100, [28, 2, 3], 4, 1.4, 1.15),
  row('dix', "Wimbledon", "Edgware Road", 14, '7S7', 100, [12, 1, 1], 2, 1.4, 1.15),
  row('dio', "Kensington (Olympia)", "High Street Kensington", 3, '7S7', 100, [0, 3, 0], 2, 1.4, 1.15),
  row('jub', "Stanmore", "Stratford", 27, '7TS1996', 100, [21, 4, 2], 6, 1.4, 1.14),
  row('mea', "Amersham", "Aldgate", 23, '8S8', 100, [19, 2, 2], 2, 1.4, 1.15),
  row('mec', "Chesham", "Aldgate", 23, '8S8', 100, [19, 2, 2], 2, 1.4, 1.15),
  row('meu', "Uxbridge", "Aldgate", 22, '8S8', 100, [18, 3, 1], 2, 1.4, 1.15),
  row('mew', "Watford", "Baker Street", 13, '8S8', 100, [10, 3, 0], 2, 1.4, 1.15),
  row('nob', "Edgware", "Morden", 31, '6TS1995', 70, [28, 1, 2], 2, 1.4, 1.14),
  row('nhb', "High Barnet", "Morden", 32, '6TS1995', 70, [30, 1, 1], 2, 1.4, 1.14),
  row('noc', "Edgware", "Battersea Power Station", 22, '6TS1995', 70, [20, 0, 2], 2, 1.4, 1.14),
  row('nhc', "High Barnet", "Battersea Power Station", 23, '6TS1995', 70, [22, 0, 1], 2, 1.4, 1.14),
  row('nom', "Mill Hill East", "Finchley Central", 2, '6TS1995', 70, [1, 1, 0], 2, 1.4, 1.14),
  row('piu', "Uxbridge", "Cockfosters", 42, '6TS1973', 70, [38, 1, 3], 2, 1.4, 1.14),
  row('pih', "Heathrow Terminal 5", "Cockfosters", 38, '6TS1973', 70, [32, 2, 4], 2, 1.4, 1.14),
  row('vic', "Walthamstow Central", "Brixton", 16, '8TS2009', 80, [15, 0, 1], 2, 1.4, 1.14),
  row('wac', "Waterloo", "Bank", 2, '4TS1992', 65, [1, 1, 0], 2, 1.4, 1.14),
  row('dlb', "Bank", "Lewisham", 15, '3B07', 80, [0, 13, 2], 2, 1.3, 1),
  row('dlw', "Bank", "Woolwich Arsenal", 13, '3B07', 80, [0, 12, 1], 2, 1.3, 1),
  row('dlt', "Tower Gateway", "Beckton", 16, '3B07', 80, [0, 14, 2], 2, 1.3, 1),
  row('dls', "Stratford", "Lewisham", 19, '3B07', 80, [0, 17, 2], 4, 1.3, 1),
  row('dli', "Stratford International", "Woolwich Arsenal", 12, '3B07', 80, [0, 12, 0], 2, 1.3, 1)
] })

test('环线不是闭合的圈：艾奇韦尔路停两次，第二次是终点', () => {
  const [route] = network.routes.filter(({ line }) => line === 'cir'), names = city.stopsOf(route?.id ?? '').map(city.nameOf), at = names.flatMap((name, index) => name === '艾奇韦尔路' ? [index] : [])
  assert.equal(at.length, 2)
  assert.ok(at.includes(0) || at.includes(names.length - 1))
})

test('深管车和大断面车分得开：大断面车宽过 2.9 米', () => {
  const wide = new Set(network.routes.filter(({ id }) => Number(carOf(id).widthM?.value) > 2.9).map(({ line }) => line))
  assert.deepEqual([...wide].sort(), ['cir', 'die', 'dio', 'dir', 'diw', 'dix', 'hac', 'mea', 'mec', 'meu', 'mew'])
})

test('不归这份资料的线没有混进来', () => {
  const names = new Set(Object.values(pack.lines).map(({ name }) => name.en))
  for (const word of ['Elizabeth', 'Overground', 'Lioness', 'Windrush', 'Tramlink']) assert.ok(![...names].some((name) => name.includes(word)), word)
})

test('只有一个方向停的西印度码头：银行到路易斯罕两个方向都先不停，写在没收里；斯特拉特福那条照停', () => {
  const callsAt = (line: string) => network.routes.filter((route) => route.line === line).map(({ id }) => city.stopsOf(id).map(city.nameOf).includes('西印度码头'))
  assert.deepEqual([new Set(callsAt('dlb')), callsAt('dls').includes(true)], [new Set([false]), true])
  const note = pack.lines.dlb?.missing?.find(({ what }) => what.includes('西印度码头'))?.note ?? ''
  assert.ok(note.includes('是我们的简化，不是实际'))
})

test('地图登记的更正不超过 6 处，和 docs/07 的表一样', () => {
  const doc = readFileSync(new URL('../../docs/07-城市包格式.md', import.meta.url), 'utf8'), stops = new Set((pack.extract.stops ?? []).map(({ kind, name }) => `${kind} ${name}`))
  assert.ok(doc.includes(`| 伦敦 | 0 | ${stops.size} | 0 | 0 | 0 | 0 | 0 |`))
})
