// 单位约定见 docs/02 第 2 节：m、m/s、t、kN，所以 kN ÷ t = m/s²。

export const STEP_S = 0.02
export const GRAVITY_MS2 = 9.81

export const kmhToMs = (kmh: number): number => kmh / 3.6
export const msToKmh = (ms: number): number => ms * 3.6
