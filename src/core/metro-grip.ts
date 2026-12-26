// 轮轨黏着：露天的雨天，钢轨湿了，能用上的牵引和制动有个上限，超过就打滑，防滑装置自动松一点。
// 只有整列车压在湿轨上的那一部分受影响，洞里的照旧。系数和出处在 data/shanghai/metro-weather.json。

const GRAVITY_MS2 = 9.81

export interface Grip {
  /** 露天淋雨的里程，由近到远，互不重叠 */
  readonly wet: readonly { readonly fromM: number; readonly toM: number }[]
  readonly lengthM: number
  readonly wetMu: number
  /** 压在动轴、制动轴上的重量占全车几成 */
  readonly driveShare: number
  readonly brakeShare: number
  /** 打滑后防滑装置能留住几成黏着 */
  readonly keep: number
}
/** spin 是牵引时空转，slide 是制动时滑行 */
export type Slip = 'spin' | 'slide'

/** 整列车有几成压在湿轨上，0..1 */
export function wetShare({ wet, lengthM }: Pick<Grip, 'wet' | 'lengthM'>, x: number): number {
  const sum = wet.reduce((all, { fromM, toM }) => all + Math.max(0, Math.min(toM, x) - Math.max(fromM, x - lengthM)), 0)
  return Math.min(1, sum / lengthM)
}
/** 湿轨上最多能用多大的加速度或减速度，还不打滑 */
export const wetLimitMs2 = ({ wetMu, driveShare, brakeShare }: Pick<Grip, 'wetMu' | 'driveShare' | 'brakeShare'>, isBraking: boolean): number => wetMu * GRAVITY_MS2 * (isBraking ? brakeShare : driveShare)

/** 想要的力换成轮轨真给得出的。没超过上限、或者全在干轨上，就原样给。只压着一部分湿轨时，只有那一部分少给 */
export function gripped(grip: Grip, x: number, driveMs2: number): { readonly driveMs2: number; readonly slip: Slip | null } {
  const isBraking = driveMs2 < 0, limit = wetLimitMs2(grip, isBraking), wanted = Math.abs(driveMs2)
  if (wanted <= limit) return { driveMs2, slip: null }
  const share = wetShare(grip, x)
  if (share === 0) return { driveMs2, slip: null }
  const given = wanted * (1 - share) + limit * grip.keep * share
  return { driveMs2: isBraking ? -given : given, slip: isBraking ? 'slide' : 'spin' }
}
