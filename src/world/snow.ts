import { HERE } from './green-species.ts'

// 冬天的雪。只有 plantCity 要了冬天、资料里也写了冬天的城才有，别的时候着色器一个字不变。

const WHITE = 'vec3(0.86, 0.885, 0.915)'
/** 斑斑驳驳地盖着：0 至 1 */
export const patchy = (at: string): string => `smoothstep(0.28, 0.6, noise(${at} / 4.3) * 0.7 + noise(${at} / 1.1) * 0.3)`
/** 着色器里盖雪的一句，much 是盖几成 */
export const snowOn = (much: string, c = 'c'): string => (HERE.snow === undefined ? '' : `${c} = mix(${c}, ${WHITE}, ${much});`)
/** 一个颜色变白 */
export const pale = (c: string, much = 0.9): string => (HERE.snow === undefined ? c : `mix(${c}, ${WHITE}, ${much.toFixed(2)})`)
