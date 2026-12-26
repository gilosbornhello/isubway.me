import { isFormat } from './city-facts.ts'
// 核对 metro-sound.json。只给测试用，不进正式脚本。

const NUMBERS = ['gearRatio', 'polePairs', 'wheelM', 'inverterHz'] as const, CLASSES = ['A', 'C', 'APM'] as const
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** used 是这座城开着的车型。返回问题，没有问题是空表 */
export function soundProblems(data: unknown, used: readonly string[] = CLASSES): string[] {
  if (!isRecord(data) || !isFormat(data.schema, 'sound')) return ['格式不对']
  const { sources, classes } = data, problems: string[] = []
  if (!isRecord(sources) || !isRecord(classes)) return ['缺少 sources 或 classes']
  if (Object.keys(classes).sort().join() !== [...used].sort().join()) problems.push('车型不全')
  for (const [name, item] of Object.entries(classes)) for (const key of NUMBERS) {
    const fact = isRecord(item) ? item[key] : null
    if (!isRecord(fact) || typeof fact.value !== 'number' || !(fact.value > 0)) problems.push(`${name} 的 ${key} 值不对`)
    // 没有任何实测或公开的声音资料，只能写推定
    else if (fact.level !== 'inferred' || typeof fact.source !== 'string' || !Object.hasOwn(sources, fact.source)) problems.push(`${name} 的 ${key} 没有等级或来源`)
  }
  return problems
}
