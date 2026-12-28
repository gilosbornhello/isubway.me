import { mainGaugeOf, powerOf, railOf, type ContactSide, type PowerKind } from '../line/metro-power.ts'
import { cityHas } from '../line/city-facts.ts'
import type { ExteriorPath } from './exterior-path.ts'

// 画面上这条线用哪种供电。只查资料，不认线号；画法见 power-draw.ts 和 power-train.ts。

/** 几份资料对不上时照并列的第一条画，只是示意，不等于替资料下了结论。没有登记的线什么都不画；供电轨不在走行轨旁边的（走导向梁的小车）还画不了，也不画；磁浮没有供电轨 */
export function supplyOf(line: string): PowerKind | null {
  const fact = powerOf(line)
  return railOf(line)?.isUndrawn ? null : fact?.value ?? fact?.claims?.[0]?.value ?? null
}
/** 集电靴压在第三轨顶上还是贴着底面。说法相反的照并列的第一条画；没有查到的照下面取电画，只是示意 */
export const contactOf = (line: string): ContactSide => { const own = railOf(line)?.contact; return own?.value ?? own?.claims?.[0]?.value ?? 'bottom' }
/** 供电、轨距一起交给近景。普通的 1435 mm 不写 */
export function trackLooksOf(line: string): Pick<ExteriorPath, 'supply' | 'isTopContact' | 'gaugeM'> {
  const supply = supplyOf(line), gaugeMm = railOf(line)?.gaugeMm
  return { ...(supply && { supply }), ...(supply === 'third-rail' && contactOf(line) === 'top' && { isTopContact: true }), ...(gaugeMm !== undefined && { gaugeM: gaugeMm / 1000 }) }
}
/** 沿途国铁、私铁的轨距。没有供电文件的城照 1435 mm */
export const mainRailGauge = (name: string | undefined): number | null => (cityHas('metro-power') ? mainGaugeOf(name) : null)
