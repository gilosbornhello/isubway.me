import { contentHash } from './hash.ts'
import type { Line, Provenance, Sourced, Vehicle } from './schema.ts'
import { validateLine, validateVehicle, type Problem } from './validate.ts'

/** 不通过就抛错，错误里列出每个问题。先查语义，再查哈希 */
export const loadLine = (raw: unknown): Promise<Line> => verify<Line>(raw, validateLine(raw))
export const loadVehicle = (raw: unknown): Promise<Vehicle> => verify<Vehicle>(raw, validateVehicle(raw))

async function verify<T extends Line | Vehicle>(raw: unknown, problems: Problem[]): Promise<T> {
  const fail = (list: Problem[]) => new Error(list.map((p) => `[${p.rule}] ${p.path}：${p.message}`).join('\n'))
  if (problems.length > 0) throw fail(problems)
  const data = raw as T // 没有问题就说明结构符合
  if (data.hash !== await contentHash(data)) throw fail([{ rule: 'hash', path: 'hash', message: '内容与哈希不符' }])
  return data
}

/** 去掉等级和来源后的纯数据。允许未知的项，类型里带 null */
export type Plain<T> = T extends Sourced<infer V> ? V : T extends Provenance ? Omit<T, keyof Provenance> : T extends object ? { [K in keyof T]: Plain<T[K]> } : T
/** 给内核用：只有数字、字符串和 null，没有采样和来源表 */
export type LineData = Plain<Omit<Line, 'samples' | 'alignment' | 'sources'>>
export type VehicleData = Plain<Omit<Vehicle, 'sources'>>

export function toLineData({ samples: _samples, alignment: _alignment, sources: _sources, ...line }: Line): LineData {
  return strip(line) as LineData // strip 与 Plain 逐条对应
}

export function toVehicleData({ sources: _sources, ...vehicle }: Vehicle): VehicleData {
  return strip(vehicle) as VehicleData // 同上
}

function strip(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(strip)
  if (node === null || typeof node !== 'object') return node
  if ('level' in node && 'value' in node) return node.value
  return Object.fromEntries(Object.entries(node).filter(([key]) => !['level', 'source', 'note'].includes(key)).map(([key, value]) => [key, strip(value)]))
}
