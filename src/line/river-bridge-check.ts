// 闵浦二桥的登记核对，不进网页：公开的要有来源，推定的要写理由，跨度加得起来。

interface Entry { readonly value?: unknown; readonly level?: unknown; readonly source?: unknown; readonly why?: unknown }
interface Pack { readonly sources?: Readonly<Record<string, { readonly url?: unknown; readonly checked?: unknown }>>; readonly facts?: Readonly<Record<string, Entry>>; readonly drawn?: Readonly<Record<string, Entry>> }

export function bridgeProblems(data: unknown): string[] {
  const { sources = {}, facts = {}, drawn = {} } = data as Pack, out: string[] = [], numberOf = (name: string) => Number(facts[name]?.value)
  for (const [name, { url, checked }] of Object.entries(sources)) if (typeof url !== 'string' || !url.startsWith('https://') || typeof checked !== 'string') out.push(`来源 ${name} 缺网址或查阅日期`)
  for (const [name, { value, level, source }] of Object.entries(facts)) if (typeof value !== 'number' || level !== 'public' || typeof source !== 'string' || !sources[source]) out.push(`${name} 写成公开，却没有来源`)
  for (const [name, { value, level, why }] of Object.entries(drawn)) if (typeof value !== 'number' || level !== 'inferred' || typeof why !== 'string' || why === '') out.push(`${name} 没有资料，要写推定和理由`)
  if (Math.abs(numberOf('mainSpanM') + numberOf('anchorSpanM') + numberOf('endSpanM') - numberOf('lengthM')) > 0.01) out.push('三段跨度加起来不等于总长')
  return out
}
