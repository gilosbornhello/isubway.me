import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { packLine, unpackLine } from '../../src/line/shanghai-geo.ts'
import { buildNetwork, structureOf } from '../../tools/shanghai-network.ts'
import type { SourceElement, SourceFile } from '../../tools/shanghai-source.ts'

const read = (path: string) => readFileSync(new URL(`../../data/${path}`, import.meta.url), 'utf8')
const text = read('shanghai/source/metro.json')
const { origin } = JSON.parse(read('lines/cn-shanghai-1/alignment.seed.json'))
const HEAD = { version: 'test', attribution: 'x', license: 'x', licenseUrl: 'x', dataUrl: 'x' }
const LINE1_NORTH = 6800210, LINE1_SAMPLE_WAY = 376634452, LINE4_INNER = 196854

type Find = (type: SourceElement['type'], id: number) => SourceElement
function buildWith(damage: (find: Find) => void) {
  const source = JSON.parse(text) as SourceFile
  damage((type, id) => source.elements.find((e) => e.type === type && e.id === id) ?? assert.fail(`${type}/${id}`))
  return buildNetwork(source, origin, HEAD)
}
function reverseWay(way: SourceElement) {
  const points = unpackLine(way.line ?? [])
  way.line = packLine([...points].reverse())
  way.marks = (way.marks ?? []).map(([i, node]): [number, number] => [points.length - 1 - i, node]).reverse()
}

test('原样数据能通过，便于对照下面的坏样例', () => { assert.equal(buildWith(() => {}).routes.length, 46) })

const bad: [name: string, message: RegExp, damage: (find: Find) => void][] = [
  ['中间少一段轨道', /不连通/, (find) => { find('relation', LINE1_NORTH).ways?.splice(10, 1) }],
  ['两段次序颠倒', /不连通/, (find) => { find('relation', LINE1_NORTH).ways?.splice(17, 0, ...(find('relation', LINE1_NORTH).ways?.splice(18, 1) ?? [])) }],
  ['一段方向相反', /不连通或方向相反/, (find) => reverseWay(find('way', LINE1_SAMPLE_WAY))],
  ['同一段走两遍', /不连通/, (find) => { find('relation', LINE1_NORTH).ways?.splice(17, 0, LINE1_SAMPLE_WAY) }],
  ['相邻两站次序颠倒', /站序与里程不符/, (find) => { const stops = find('relation', LINE1_NORTH).stops ?? []; [stops[8], stops[9]] = [stops[9] ?? [0, ''], stops[8] ?? [0, '']] }],
  ['一个方向漏站', /没有站序相反的对向交路/, (find) => { find('relation', LINE1_NORTH).stops?.splice(8, 1) }],
  ['站点不在轨道上', /不在轨道上/, (find) => { find('relation', LINE1_NORTH).stops?.splice(8, 1, find('relation', LINE4_INNER).stops?.[3] ?? [0, '']) }],
  ['环线缺口', /没有闭合/, (find) => { find('relation', LINE4_INNER).ways?.pop() }],
  ['起讫标签与首末站不同', /起讫标签/, (find) => { find('relation', LINE1_NORTH).tags['to'] = '莘庄' }],
  ['name 与 name:zh 不同且没有登记', /需要登记依据/, (find) => { find('node', find('relation', LINE1_NORTH).stops?.[8]?.[0] ?? 0).tags['name:zh'] = '别的名字' }],
  ['一个点飞出去 2 km', /离群点/, (find) => {
    const way = find('way', LINE1_SAMPLE_WAY), points = unpackLine(way.line ?? [])
    const index = points.findIndex((_, i) => i > 3 && !way.marks?.some(([m]) => m === i))
    points[index] = [(points[index]?.[0] ?? 0) + 200000, points[index]?.[1] ?? 0]
    way.line = packLine(points)
  }],
  ['丢掉站间折点、直线跨 3 km 以上', /跨越/, (find) => {
    // 2 号线淞虹路至虹桥2号航站楼相距约 6 km，这一段只留两端
    for (const id of find('relation', 5611325).ways ?? []) {
      const way = find('way', id), points = unpackLine(way.line ?? []), marks = way.marks ?? []
      const wide = marks.findIndex(([m], i) => {
        const a = points[m], b = points[marks[i + 1]?.[0] ?? m]
        return a && b && Math.hypot(a[0] - b[0], a[1] - b[1]) > 400000 // 1e-7 度，约 4 km
      })
      if (wide < 0) continue
      const from = marks[wide]?.[0] ?? 0, to = marks[wide + 1]?.[0] ?? 0
      way.line = packLine(points.filter((_, i) => i <= from || i >= to))
      way.marks = marks.map(([m, node]) => [m >= to ? m - (to - from - 1) : m, node])
      return
    }
    assert.fail('没找到足够长的站间')
  }],
  ['两个方向都少了通告里的站', /缺官方通告里的 康文路/, (find) => {
    for (const id of [10095916, 10095917]) {
      const relation = find('relation', id)
      relation.stops = (relation.stops ?? []).filter(([node]) => find('node', node).tags['name'] !== '康文路')
      for (const key of ['from', 'to']) if (relation.tags[key] === '康文路') relation.tags[key] = '呼兰路'
    }
  }],
]
for (const [name, message, damage] of bad) test(`拦下：${name}`, () => assert.throws(() => buildWith(damage), message))

test('结构判断：layer 再低也不当作地下，穿过楼体算未知', () => {
  assert.equal(structureOf({ tunnel: 'yes', layer: '1' }).structure, 'underground')
  assert.equal(structureOf({ bridge: 'yes', layer: '-1' }).structure, 'elevated')
  assert.equal(structureOf({ bridge: 'yes', tunnel: 'building_passage' }).structure, 'elevated')
  assert.deepEqual([structureOf({ layer: '-3' }).structure, structureOf({ layer: '-3' }).level], ['unknown', 'unknown'])
  assert.equal(structureOf({ tunnel: 'building_passage' }).structure, 'unknown')
  assert.deepEqual([structureOf({}).structure, structureOf({}).level], ['surface', 'inferred'])
})
