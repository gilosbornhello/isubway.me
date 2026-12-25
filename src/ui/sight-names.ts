import { button } from './start.ts'
import { sightText } from './text.sights.zh.ts'

// 标不标地标名。驾驶、全网漫游和各线试开共用一个开关，只记到关掉页面。

let isHidden = false
export const areSightsNamed = (): boolean => !isHidden

/** 拉远以后那一排按钮里的一个：按下去不标地标名，站名照样标 */
export function sightNamesButton(): HTMLElement {
  const node = button(sightText.hide, 'zoom-tool sight-names', () => {
    isHidden = !isHidden
    node.setAttribute('aria-pressed', String(isHidden))
  })
  node.setAttribute('aria-pressed', String(isHidden))
  return node
}
