import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { POWER_CONFIG, powerOf, powerProblems, powerSourceOf } from '../../src/line/metro-power.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'

const { lines } = JSON.parse(readFileSync(new URL('../../data/shanghai/network.json', import.meta.url), 'utf8')) as ShanghaiNetwork

test('19 条线都写了供电方式和来源：16、17 号线第三轨，浦江线导向梁供电轨，18 号线按二期建成后的报道写接触网', () => {
  assert.deepEqual(powerProblems(POWER_CONFIG, lines), [])
  const own = Object.fromEntries(lines.map(({ id }) => [id, powerOf(id)?.value]))
  assert.deepEqual([own['16'], own['17'], own.pujiang, own['18']], ['third-rail', 'third-rail', 'guide-rail', 'catenary'])
  assert.equal(Object.values(own).filter((value) => value === 'catenary').length, 16)
  assert.equal(powerSourceOf(powerOf('18')?.source ?? '').publisher, '人民日报')
  assert.match(powerOf('18')?.note ?? '', /二期环评.*接触轨.*不采用/)
  assert.match(powerSourceOf(powerOf('17')?.source ?? '').url, /^https:/)
  assert.equal(powerOf('19'), null)
})

test('坏资料早报：少一条线、来源不对、种类不认得、没有定论却只有一种说法', () => {
  type Raw = { lines: Record<string, { value: unknown; level: string; source: string; claims?: unknown[] }> }
  const spoil = (change: (raw: Raw) => void): string => { const raw = structuredClone(POWER_CONFIG) as Raw; change(raw); return powerProblems(raw, lines).join() }
  assert.match(spoil((raw) => { delete raw.lines['5'] }), /5 没有写/)
  assert.match(spoil((raw) => { const line = raw.lines['1']; if (line) line.source = 'x' }), /来源/)
  assert.match(spoil((raw) => { const line = raw.lines['1']; if (line) line.value = '电池' }), /供电方式/)
  // 资料里眼下没有未定的线，这里把 18 号线改成未定来试
  const doubt = (...claims: unknown[]) => spoil((raw) => { raw.lines['18'] = { value: null, level: 'unknown', source: 'eia-18-2', claims } })
  const wire = { value: 'catenary', source: 'eia-18-1' }, rail = { value: 'third-rail', source: 'eia-18-2' }
  assert.equal(doubt(wire, rail), '')
  assert.match(doubt(wire), /供电方式/)
})
