import { CROWNS, KIND_COUNT, LEAF_KINDS, MIXES } from './city-trees.ts'

// 检查 city-trees.json。只在测试和工具里用，不进网页。来源写没写全由 city-pack.ts 的 sourceGaps 查。

type Fields = Readonly<Record<string, unknown>>
const isRecord = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value)
const isWithin = (value: unknown, from: number, to: number): boolean => typeof value === 'number' && value >= from && value <= to
const isColor = (value: unknown): boolean => Array.isArray(value) && value.length === 3 && value.every((v) => isWithin(v, 0, 1))
const isTint = (value: unknown): boolean => Array.isArray(value) && value.length === 2 && value.every(isColor)
const listOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : [])
const sumsToOne = (rows: readonly unknown[], at: number): boolean => Math.abs(rows.reduce((sum: number, row) => sum + Number(listOf(row)[at]), 0) - 1) < 1e-6
const RANGES = { heightM: [3, 30], crownM: [2, 20], forkAt: [0.02, 0.9], trunkM: [0.1, 1.5], leafM: [0.5, 4] } as const

function isGrounded(row: Fields, sources: Fields): boolean {
  const used = row.source === undefined ? listOf(row.sources) : [row.source]
  return (row.level === 'public' || row.level === 'inferred') && used.length > 0 && used.every((id) => Object.hasOwn(sources, String(id)))
}

const isSown = ({ crops, turf }: Fields): boolean => { const rows = listOf(crops); return rows.length > 0 && sumsToOne(rows, 0) && rows.every((row) => isColor(listOf(row)[1])) && isTint(turf) }

export function treeProblems(data: unknown, city: string): string[] {
  if (!isRecord(data) || data.schema !== 'itrain.city-trees/1' || data.city !== city || data.season !== 'summer') return [`${city} 的树种资料头不对`]
  if (data.status === 'unknown') return Object.keys(data).some((key) => !['schema', 'city', 'status', 'season', 'note'].includes(key)) ? [`${city} 没查过，不能写树种`] : []
  const { kinds, mixes, ground, sources, winter } = data, problems: string[] = [], ids = new Set<string>()
  if (data.status !== 'ready' || !isRecord(mixes) || !isRecord(ground) || !isRecord(sources)) return [`${city} 的树种资料缺项`]
  if (listOf(kinds).length !== KIND_COUNT) problems.push(`${city} 要正好 ${KIND_COUNT} 种树`)
  for (const kind of listOf(kinds)) {
    if (!isRecord(kind) || typeof kind.id !== 'string' || ids.has(kind.id)) { problems.push(`${city} 有一种树不对，或者重了`); continue }
    ids.add(kind.id)
    if (!CROWNS.some((name) => name === kind.crown) || !LEAF_KINDS.some((name) => name === kind.leaf)) problems.push(`${kind.id} 的冠形或叶形不认识`)
    for (const [key, [from, to]] of Object.entries(RANGES)) if (!isWithin(kind[key], from, to)) problems.push(`${kind.id} 的 ${key} 不在 ${from} 至 ${to}`)
    if (!isTint(kind.tint) || !isColor(kind.bark)) problems.push(`${kind.id} 的颜色不对`)
    if (!isGrounded(kind, sources)) problems.push(`${kind.id} 没写等级或来源`)
    if ((winter !== undefined || kind.winter !== undefined) && !(isRecord(kind.winter) && isTint(kind.winter.tint) && isWithin(kind.winter.full, 0, 1))) problems.push(`${kind.id} 的冬天不全`)
  }
  for (const name of MIXES) {
    const mix = mixes[name], rows = isRecord(mix) ? listOf(mix.shares) : []
    if (!isRecord(mix) || !isGrounded(mix, sources) || typeof mix.note !== 'string') problems.push(`${name} 没写等级、来源或怎么来的`)
    if (rows.length === 0 || !sumsToOne(rows, 1) || !rows.every((row) => ids.has(String(listOf(row)[0])) && isWithin(listOf(row)[1], 0, 1))) problems.push(`${name} 的比例合起来不是一，或者用了没登记的树`)
  }
  if (winter !== undefined && !(isRecord(winter) && isSown(winter) && isWithin(winter.bare, 0, 1) && isGrounded(winter, sources))) problems.push(`${city} 冬天的地面不对`)
  if (!isSown(ground) || !isWithin(ground.wetShare, 0, 0.5) || !isGrounded(ground, sources)) problems.push(`${city} 的田地不对`)
  return problems
}
