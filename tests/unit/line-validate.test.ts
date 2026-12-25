import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { contentHash } from '../../src/line/hash.ts'
import { loadLine, loadVehicle } from '../../src/line/load.ts'
import { RULES, validateLine, validateVehicle } from '../../src/line/validate.ts'

type Json = Record<string, unknown>
interface BadSample { rule: string; why: string; set?: Json; remove?: string[] }

const read = (path: string): Json => JSON.parse(readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8'))
const linePath = 'data/lines/cn-shanghai-1/line.json'
const vehiclePath = 'data/vehicles/sh-01a06.json'

/** 按「stations.0.stopM.value」找到上一级对象和末尾的键，找不到就失败，免得坏样例写错路径还能通过 */
function locate(root: Json, path: string): [parent: Json, key: string] {
  const keys = path.split('.')
  const key = keys.pop() ?? ''
  const parent = keys.reduce((node, name) => node[name] as Json, root)
  assert.ok(key in parent, `路径不存在：${path}`)
  return [parent, key]
}

function spoil(sample: BadSample): Json {
  const line = read(linePath)
  for (const [path, value] of Object.entries(sample.set ?? {})) Reflect.set(...locate(line, path), value)
  for (const path of sample.remove ?? []) Reflect.deleteProperty(...locate(line, path))
  return line
}

/** 每例只写与正式数据的差别，所以坏在哪里一眼能看出 */
const samples = read('tests/fixtures/bad-lines/cases.json') as unknown as BadSample[]

test('正式数据通过全部校验，含哈希', async () => {
  await loadLine(read(linePath))
  await loadVehicle(read(vehiclePath))
})

test('每条拒绝规则都有坏样例', () => {
  assert.deepEqual([...new Set(samples.map((sample) => sample.rule))].sort(), [...RULES].sort())
})

for (const sample of samples) {
  test(`拒绝 ${sample.rule}：${sample.why}`, async () => {
    const bad = spoil(sample)
    // 哈希此时也已失配；只报语义问题，证明先查语义
    if (sample.rule !== 'hash') {
      const rules = new Set(validateLine(bad).map((problem) => problem.rule))
      assert.deepEqual([...rules], [sample.rule])
      // 重算哈希也救不回来
      bad['hash'] = await contentHash(bad)
    }
    await assert.rejects(loadLine(bad), (error: Error) => error.message.includes(`[${sample.rule}]`))
  })
}

function pathsOf(node: unknown, key: string, prefix = ''): string[] {
  if (node === null || typeof node !== 'object') return []
  return Object.entries(node).flatMap(([name, child]) => {
    const path = prefix + name
    return name === key && typeof child === 'string' ? [path] : pathsOf(child, key, `${path}.`)
  })
}

for (const [label, path, validate] of [['线路', linePath, validateLine], ['车辆', vehiclePath, validateVehicle]] as const) {
  for (const key of ['level', 'source']) {
    test(`${label}包删掉任一 ${key} 都会失败`, () => {
      const data = read(path)
      const paths = pathsOf(data, key)
      assert.ok(paths.length >= 20, `只找到 ${paths.length} 处`)
      for (const place of paths) {
        const [parent, name] = locate(data, place)
        const kept = parent[name]
        delete parent[name]
        assert.ok(validate(data).some((problem) => problem.rule === 'provenance'), `删掉 ${place} 却没有报错`)
        parent[name] = kept
      }
      assert.deepEqual(validate(data), [])
    })
  }
}

test('车辆包的未知项也必须显式写 null', () => {
  const vehicle = read(vehiclePath)
  assert.equal(locate(vehicle, 'designMaxKmh.value')[0]['level'], 'unknown')
  Reflect.deleteProperty(...locate(vehicle, 'designMaxKmh.value'))
  assert.deepEqual(validateVehicle(vehicle).map(({ rule, path }) => [rule, path]), [['provenance', 'designMaxKmh']])
})

test('读入残缺或乱写的内容时给出问题，不抛内部错误', () => {
  for (const bad of [null, 3, 'x', [], {}, { sources: null }, { ...read(linePath), stations: [null] }, { ...read(linePath), samples: [[1]] }]) {
    assert.ok(validateLine(bad).length > 0)
  }
  assert.ok(validateVehicle(null).length > 0)
  assert.ok(validateVehicle({ ...read(vehiclePath), massAw0T: { value: -1, level: 'inferred', source: 'design' } }).length > 0)
})