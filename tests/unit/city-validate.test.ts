import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { MetroNetwork } from '../../src/line/shanghai-schema.ts'
import { validateNetwork, type NetworkWant } from '../../src/line/shanghai-validate.ts'

const read = (path: string): unknown => JSON.parse(readFileSync(new URL(`../../data/${path}`, import.meta.url), 'utf8'))
const shenzhen = () => read('shenzhen/network.json') as MetroNetwork, shanghai = () => read('shanghai/network.json') as MetroNetwork
const { counts } = read('shenzhen/manifest.json') as { counts: NonNullable<NetworkWant['counts']> }
const said = (network: unknown, want?: NetworkWant): string => validateNetwork(network, want).map(({ rule, path, message }) => `[${rule}] ${path}：${message}`).join('\n')

test('别的城市：条数照清单，没有三站对照表也行', () => {
  assert.equal(shenzhen().sampleLink, undefined)
  assert.equal(said(shenzhen(), { counts }), '')
  assert.match(said(shenzhen(), { counts: { ...counts, lines: 16 } }), /^\[count\] lines：应为 16 条线 48 条交路，得到 17、48$/)
  const fewer = shenzhen()
  fewer.lines.pop()
  assert.match(said(fewer, { counts }), /\[count\]/)
  // 写了就要写对
  assert.match(said({ ...shenzhen(), sampleLink: { route: '6' } }, { counts }), /\[shape\] sampleLink/)
})

test('上海还是 19 条线 44 条交路，对照表不能少，两边的格式名不能混用', () => {
  assert.equal(said(shanghai()), '')
  const { sampleLink: _link, ...bare } = shanghai()
  assert.match(said(bare), /\[shape\] sampleLink/)
  const fewer = shanghai()
  fewer.lines.pop()
  assert.match(said(fewer), /应为 19 条线 44 条交路/)
  assert.match(said(shenzhen()), /应为 itrain\.shanghai-network\/1/)
  assert.match(said(shanghai(), { counts }), /应为 itrain\.city-network\/1/)
})

test('轨道不是从 OpenStreetMap 来的，署名要和清单一字不差', () => {
  const other = { ...shenzhen(), attribution: '某市交通局' }
  assert.match(said(other, { counts }), /必须署名 OpenStreetMap contributors/)
  assert.equal(said(other, { counts, attribution: '某市交通局' }), '')
  assert.match(said(shenzhen(), { counts, attribution: '某市交通局' }), /必须署名 某市交通局/)
})
