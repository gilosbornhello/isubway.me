// 有的线换过限速或信号。那以前录下的一趟，要照当时的规则重走才停在原处；开新的一趟总是照现在的。
// 一个页面同时只有一趟车，所以用一个开关：看旧录像之前打开，选车或离开时关上。

let isOn = false
export const useFormerRules = (on: boolean): void => { isOn = on }
export const isFormer = (): boolean => isOn
/** 暂时换成旧规则或新规则问一件事，问完还原 */
export function underRules<T>(on: boolean, ask: () => T): T {
  const before = isOn
  isOn = on
  try { return ask() } finally { isOn = before }
}
