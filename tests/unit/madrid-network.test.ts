import assert from 'node:assert/strict'
import { test } from 'node:test'
import { partialNoteOf, viewReasonsOf, type CityTrimChange } from '../../src/line/city-pack.ts'
import { cityRow as row, testCityRows } from '../helpers/city-rows.ts'

// 马德里。每条线一行；公共的几样在 helpers/city-rows.ts，下面只写这座城特别的事。
const { files, pack, network } = testCityRows('madrid', { transfers: [40, 0], rows: [
  row('l1', "Pinar de Chamartín", "Valdecarros", 33, '6Serie 2000A', 70, [32, 0, 1], 2, 1.3, 1.0),
  row('l2', "Cuatro Caminos", "Las Rosas", 20, '4Serie 3000', 70, [19, 0, 1], 2, 1.3, 1.0),
  row('l3', "Moncloa", "El Casar", 19, '6Serie 3000', 70, [19, 0, 0], 2, 1.3, 1.0),
  row('l4', "Pinar de Chamartín", "Argüelles", 23, '4Serie 3000', 70, [21, 0, 2], 2, 1.3, 1.0),
  row('l5', "Casa de Campo", "Alameda de Osuna", 32, '6Serie 2000B', 70, [31, 0, 1], 2, 1.3, 1.0),
  row('l6', "Laguna", "Lucero", 28, '6Serie 8400', 80, [27, 1, 0], 2, 1.3, 1.0),
  row('l7a', "Pitis", "Estadio Metropolitano", 24, '6Serie 9000', 80, [23, 0, 1], 2, 1.3, 1.0),
  row('l7b', "Estadio Metropolitano", "Hospital del Henares", 8, '3Serie 9700', 80, [7, 0, 1], 2, 1.3, 1.0),
  row('l8', "Nuevos Ministerios", "Aeropuerto T4", 8, '4Serie 8000', 105, [8, 0, 0], 2, 1.3, 1.0),
  row('l9a', "Paco de Lucía", "Puerta de Arganda", 24, '6Serie 5000', 70, [23, 1, 0], 2, 1.3, 1.0),
  row('l9b', "Puerta de Arganda", "Arganda del Rey", 6, '2Serie 6000', 80, [5, 1, 0], 2, 1.3, 1.0),
  row('l10a', "Puerta del Sur", "Tres Olivos", 21, '6Serie 7000', 80, [20, 0, 1], 2, 1.3, 1.0),
  row('l11', "Plaza Elíptica", "La Fortuna", 7, '3Serie 9000', 80, [7, 0, 0], 2, 1.3, 1.0),
  row('l12', "Puerta del Sur", "Parque Lisboa", 28, '3Serie 8000', 80, [28, 0, 0], 2, 1.3, 1.0),
  row('r', "Ópera", "Príncipe Pío", 2, '4Serie 3000', 70, [0, 1, 1], 2, 1.3, 1.0)
] })

test('全网靠左行车，轨距 1445 mm；老线和 9 号线 600 V，其余 1500 V', () => {
  const power = files.power as { lines: Record<string, { value: string; note?: string }> } // cityProblems 已核对
  for (const [id, line] of Object.entries(pack.lines)) {
    assert.deepEqual([line.runningSide.value, line.gaugeMm.value], ['left', 1445], id)
    assert.match(power.lines[id]?.note ?? '', ['l1', 'l4', 'l5', 'l9a', 'l9b'].includes(id) ? / 600 V/u : / 1500 V/u, id)
  }
})

test('7、9 号线在换车站截成两条，两头都停这一站，车不一样；里程接起来和公开的全长对得上', () => {
  const { fleets } = files.fleets as { fleets: Record<string, { line: string; cars: { value: number } }> } // cityProblems 已核对
  const carsOf = (id: string) => Object.values(fleets).find(({ line }) => line === id)?.cars.value
  for (const [west, east, at, cars] of [['l7a', 'l7b', 'Estadio Metropolitano', [6, 3]], ['l9a', 'l9b', 'Puerta de Arganda', [6, 2]]] as const) {
    assert.equal(pack.lines[west]?.stationOrder.value?.at(-1), at)
    assert.equal(pack.lines[east]?.stationOrder.value?.[0], at)
    assert.deepEqual([carsOf(west), carsOf(east)], cars)
    assert.deepEqual([west, east].map((id) => viewReasonsOf(pack, network, id).length), [0, 0], '都能开')
    for (const { relation, change, lines } of (pack.extract.trims ?? []).filter((own) => 'change' in own && own.change === at) as CityTrimChange[]) { // 上一句已筛过
      const [first, second] = lines.map((line) => network.routes.find((route) => route.relation === relation && route.line === line))
      assert.ok(first && second, change)
      assert.equal(first.stops.at(-1)?.node, second.stops[0]?.node, '截点是同一个停靠点')
    }
  }
  const spanM = (id: string) => { const route = network.routes.find(({ line }) => line === id) ?? assert.fail(id), first = route.stops[0] ?? assert.fail(id), last = route.stops.at(-1) ?? assert.fail(id); return last.m - first.m }
  // 截开以前量得 27526.75 和 39762.65 米
  assert.ok(Math.abs(spanM('l7a') + spanM('l7b') - 27526.75) < 0.05)
  assert.ok(Math.abs(spanM('l9a') + spanM('l9b') - 39762.65) < 0.05)
})

test('10 号线北段没收，玩家看得到开到哪站', () => {
  const said = (id: string) => { const line = pack.lines[id]; return line ? partialNoteOf(line) ?? '' : '' }
  assert.match(said('l10a'), /地图线形太粗还没收，这里先开到三橄榄树/u)
  assert.equal(pack.lines['l10a']?.stationOrder.value?.at(-1), 'Tres Olivos')
  assert.ok(!network.stations.some(({ name }) => name.local === 'La Moraleja'))
})

test('岛式站开右门，两侧加中央的站两侧都开，和多数站开左门不一样', () => {
  const { lines } = files.doors as { lines: Record<string, { side: string | null; level: string; stations: string[] }[]> } // cityProblems 已核对
  const at = (side: string) => Object.values(lines).flat().filter((rule) => rule.side === side && rule.level === 'public').flatMap(({ stations }) => stations)
  for (const id of ['l3/almendrales', 'l3/villaverde-alto', 'l5/aluche', 'l8/feria-de-madrid', 'l8/aeropuerto-t4', 'l9b/arganda-del-rey', 'l10a/joaquin-vilumbrales', 'l10a/casa-de-campo', 'l10a/principe-pio']) assert.ok(at('right').includes(id), id)
  for (const id of ['l1/miguel-hernandez', 'l5/campamento', 'l5/casa-de-campo', 'l6/laguna', 'l7a/pueblo-nuevo']) assert.ok(at('both').includes(id), id)
})
