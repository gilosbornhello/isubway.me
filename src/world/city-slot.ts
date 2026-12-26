import { SLOT_POINTS, type CityUniforms } from './city-material.ts'

// 剖口由 31 段首尾相接的四边形围成。每个贴地的像素逐段去问太贵，这里先把段按纵向分到格子里，
// 像素算出自己在哪一格，只查那一两段。多算进来不要紧，不能漏。

/** 接头搭着 2 厘米，再加上着色器里的舍入 */
const SPARE_M = 0.5
export function sortSlot({ slot, slotLine, slotReach, slotSpan }: Pick<CityUniforms, 'slot' | 'slotLine' | 'slotReach' | 'slotSpan'>): void {
  const spots = slot.value, isOpen = (i: number): boolean => (spots[i - 1]?.z ?? 0) > 0 || (spots[i]?.z ?? 0) > 0
  const open = spots.map((_, i) => i).filter((i) => i > 0 && isOpen(i)), first = spots[(open[0] ?? 0) - 1], last = spots[open.at(-1) ?? -1]
  for (const span of slotSpan.value) span.set(1, 0)
  slotReach.value.set(1, -1, 0, 0)
  if (!first || !last) return
  const longM = Math.hypot(last.x - first.x, last.y - first.y), ux = longM > 0 ? (last.x - first.x) / longM : 1, uy = longM > 0 ? (last.y - first.y) / longM : 0
  slotLine.value.set(first.x, first.y, ux, uy)
  let left = Infinity, right = -Infinity, back = Infinity, front = -Infinity
  const ranges = open.map((i) => {
    let from = Infinity, to = -Infinity
    for (const spot of [spots[i - 1], spots[i]]) if (spot) for (const side of [-1, 1]) {
      const x = spot.x + Math.cos(spot.w) * spot.z * side - first.x, y = spot.y + Math.sin(spot.w) * spot.z * side - first.y, alongM = x * ux + y * uy, asideM = y * ux - x * uy
      from = Math.min(from, alongM - SPARE_M); to = Math.max(to, alongM + SPARE_M)
      left = Math.min(left, asideM - SPARE_M); right = Math.max(right, asideM + SPARE_M)
    }
    back = Math.min(back, from); front = Math.max(front, to)
    return { i, from, to }
  })
  const perM = SLOT_POINTS / (front - back), cellOf = (m: number) => Math.max(0, Math.min(SLOT_POINTS - 1, Math.floor((m - back) * perM)))
  slotReach.value.set(left, right, back, perM)
  for (const { i, from, to } of ranges) for (let cell = cellOf(from); cell <= cellOf(to); cell++) {
    const span = slotSpan.value[cell]
    if (span) span.set(span.x > span.y ? i : Math.min(span.x, i), span.x > span.y ? i : Math.max(span.y, i))
  }
}
