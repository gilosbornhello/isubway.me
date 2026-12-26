import { LAYS, PLACES } from './ground-style.ts'

// 检查 street-style.json 的 ground 一项。只在测试和工具里用，不进网页。等级和来源跟着整项写一份。

type Fields = Readonly<Record<string, unknown>>
const isRecord = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value)
const isWithin = (value: unknown, from: number, to: number): boolean => typeof value === 'number' && value >= from && value <= to
const isHex = (value: unknown): boolean => typeof value === 'string' && /^#[0-9a-f]{6}$/.test(value)
const isBand = (band: unknown): boolean => band === undefined || isRecord(band) && isHex(band.color) && isWithin(band.everyM, 1, 40)
const isTile = (tile: unknown): boolean => Array.isArray(tile) && tile.length === 2 && tile.every((v) => isWithin(v, 0.1, 12))

export function groundProblems(own: unknown, sources: Fields): string[] {
  if (!isRecord(own)) return ['ground 不是一项']
  const problems: string[] = []
  if ((own.level !== 'public' && own.level !== 'inferred') || !Object.hasOwn(sources, String(own.source)) || typeof own.note !== 'string') problems.push('ground 没写等级、来源或怎么来的')
  if (!isWithin(own.openPaved, 0, 1)) problems.push('ground 的 openPaved 不在 0 至 1')
  for (const key of Object.keys(own)) if (!['level', 'source', 'note', 'openPaved', ...PLACES].includes(key)) problems.push(`ground 里不认识 ${key}`)
  for (const place of PLACES) {
    const surface = own[place]
    if (surface !== undefined && !(isRecord(surface) && LAYS.some((lay) => lay === surface.lay) && isHex(surface.color) && isBand(surface.band) && (surface.lay === 'tar' || isTile(surface.tileM)))) problems.push(`ground 的 ${place} 不对`)
  }
  return problems
}
