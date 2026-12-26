import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cityRow as row, testCityRows } from '../helpers/city-rows.ts'
import { readCity } from '../../tools/city-packs.ts'
import { buildCityNetwork, type CitySourceFile } from '../../tools/city-network.ts'

// 郑州全网。每条线一行，手抄一遍；公共的几样在 helpers/city-rows.ts，下面只写这座城特别的事。
/** 地图把两个方向画在同一条轨道上的线。地图补齐、或另有来源分得开两股道，才能放开 */
const ONE_TRACK = ['1', '2', '4', '5']
const { pack, network, city, files } = testCityRows('zhengzhou', { transfers: [50, 4], viewOnly: [...ONE_TRACK, 'ZX'], rows: [
  row('1', '河南工业大学', '河南大学新区', 30, '6B', 80, [0, 30, 0], 4, 1.2),
  row('2', '贾河', '南四环', 22, '6B', 80, [0, 22, 0], 2, 1.2),
  row('3', '省体育中心', '滨河新城南', 25, '6A', 80, [1, 24, 0], 2, 1.2),
  row('4', '老鸦陈', '郎庄', 27, '6B', 80, [0, 27, 0], 2, 1.2),
  row('5', '月季公园', '五一公园', 32, '6A', 80, [0, 32, 0], 2, 1.2),
  row('6', '清华附中', '贾峪', 28, '6A', 80, [0, 27, 1], 2, 1.2),
  row('7', '南岗刘', '东赵', 20, '6A', 100, [0, 20, 0], 2, 1.2),
  row('8', '鲁庙', '天健湖', 28, '6A', 100, [0, 27, 1], 2, 1.2),
  row('10', '郑州西站', '郑州火车站', 12, '6A', 100, [0, 12, 0], 2, 1.2),
  row('12', '龙子湖东', '梁湖', 11, '6B', 100, [0, 10, 1], 2, 1.2),
  row('14', '铁炉', '莲湖', 5, '6B', 100, [0, 5, 0], 2, 1.2),
  row('CJ', '港区会展', '南四环', 17, '6B', 80, [0, 17, 0], 2, 1.2),
  row('ZX', '长安路北', '许昌东站', 27, '4B', 120, [0, 27, 0], 2, 1.2),
] })

test('画在一条轨道上的线都标着，开门侧不拿这条线量', () => {
  assert.deepEqual(Object.keys(pack.lines).filter((id) => pack.lines[id]?.drawnAsOne), ONE_TRACK)
  const { lines } = files.doors as { lines: Record<string, { how?: string }[]> } // cityProblems 已核对
  for (const line of ONE_TRACK) assert.ok(lines[line]?.every(({ how }) => how !== 'map'), line)
})

test('5 号线内环、外环各走一圈，外环的轨道整圈倒过来，两条一样长', () => {
  const [inner, outer] = ['inner', 'outer'].map((loop) => network.routes.find((route) => route.line === '5' && route.loop === loop) ?? assert.fail(loop))
  const namesOf = (route: typeof inner) => route?.stops.map(({ station }) => city.nameOf(station))
  assert.deepEqual(namesOf(inner)?.slice(0, 3), ['月季公园', '沙口路', '海滩寺'])
  assert.deepEqual(namesOf(outer), namesOf(inner)?.reverse())
  assert.ok(Math.abs((inner?.lengthM ?? 0) - (outer?.lengthM ?? NaN)) < 1)
})

test('环线轨道整圈倒过来的登记：不登记、写错、用在本来就顺的那条上，都报错', () => {
  const source = readCity('zhengzhou', 'source/metro') as CitySourceFile, listed = pack.corrections ?? [], own = listed.find(({ tag }) => tag === 'ways:order') ?? assert.fail()
  const run = (...fixes: (typeof own)[]) => buildCityNetwork(source, { ...pack, corrections: [...listed.filter((item) => item !== own), ...fixes] })
  const other = network.routes.find((route) => route.line === '5' && route.loop === 'inner') ?? assert.fail()
  assert.throws(() => run(), /站序与里程不符/)
  assert.throws(() => run({ ...own, value: 'track' }), /只能写 reversed/)
  assert.throws(() => run(own, { ...own, element: `relation/${other.relation}` }), /本来就顺着站序，应删掉/)
})

test('郑许线长安路南照新郑机场的公开站距补上，标推定；翱翔路画偏了，没有挪，这条线先只能看', () => {
  for (const { id, stops } of network.routes.filter(({ line }) => line === 'ZX')) {
    const placed = stops.filter((stop) => stop.placed), nameOf = ({ station }: (typeof stops)[number]) => city.nameOf(station)
    assert.deepEqual(new Set(placed.map(nameOf)), new Set(['翱翔路', '长安路南']), id)
    const [added, airport, wrong] = ['长安路南', '新郑机场', '翱翔路'].map((name) => stops.find((stop) => nameOf(stop) === name) ?? assert.fail(name))
    assert.ok(Math.abs(Math.abs((added?.m ?? 0) - (airport?.m ?? NaN)) - 1723) < 5, id)
    assert.match(added?.placed?.note ?? '', /只从一头量公开站距落点/)
    assert.deepEqual([added?.placed?.unsettled, wrong?.placed?.unsettled], [undefined, true])
  }
})

test('没开的站不停；实际终点还没收的写明给玩家看', () => {
  const names = new Set(network.stations.map(({ name }) => name.zh))
  for (const name of ['须水', '黄河博览馆', '3号航站楼', '郑州航空港站', '后胡']) assert.ok(!names.has(name), name)
  assert.ok(pack.lines['CJ']?.missing?.some(({ say }) => say?.includes('实际已通到郑州航空港站')))
})
