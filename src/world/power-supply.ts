import { powerOf, type PowerKind } from '../line/metro-power.ts'

// 画面上这条线用哪种供电。只查资料，不认线号；画法见 power-draw.ts 和 power-train.ts。

/** 几份资料对不上时照并列的第一条画，只是示意，不等于替资料下了结论。没有登记的线什么都不画 */
export function supplyOf(line: string): PowerKind | null {
  const fact = powerOf(line)
  return fact?.value ?? fact?.claims?.[0]?.value ?? null
}
