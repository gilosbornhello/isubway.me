import type { Page } from 'playwright'

// 手机横屏的一页，量这几样：按钮不小于 44、滚得到、点得到、互相不压、字放得下、主按钮不滚就在屏幕里、焦点看得见。

/** 本来就让位、用省略号收住的：顶栏的次要一行和第几站 */
const SPARE = '.metro-after, .metro-count'

const AUDIT = `((main, spare) => {
  const root = [...document.querySelectorAll('dialog[open]')].at(-1) ?? document.body, faults = [], say = (kind, node, more = '') => faults.push(kind + ' ' + nameOf(node) + (more && ' ' + more))
  const nameOf = (node) => ((node.getAttribute('aria-label') || node.textContent || '').trim().slice(0, 24) || node.tagName) + ' .' + String(node.className).split(' ').join('.')
  const isShown = (node) => node.getClientRects().length > 0 && getComputedStyle(node).visibility === 'visible' && !node.closest('.zoom-labels, .zoom-label, svg')
  const up = (node) => { const all = []; for (let own = node.parentElement; own; own = own.parentElement) all.push(own); return all }
  const clips = (node) => { let isFixed = getComputedStyle(node).position === 'fixed'; return up(node).filter((own) => { if (isFixed) return false; const style = getComputedStyle(own); if (style.position === 'fixed') isFixed = true; return own !== document.body && own !== document.documentElement && (style.overflowX !== 'visible' || style.overflowY !== 'visible') }) }
  const screen = { left: 0, top: 0, right: innerWidth, bottom: innerHeight }
  const cut = (box, by) => ({ left: Math.max(box.left, by.left), top: Math.max(box.top, by.top), right: Math.min(box.right, by.right), bottom: Math.min(box.bottom, by.bottom) })
  const seenBox = (node, box) => clips(node).reduce((own, clip) => cut(own, clip.getBoundingClientRect()), cut(box, screen))
  const isWhole = (node) => { const box = node.getBoundingClientRect(), own = seenBox(node, box); return own.left <= box.left + 1 && own.top <= box.top + 1 && own.right >= box.right - 1 && own.bottom >= box.bottom - 1 }
  const presses = [...root.querySelectorAll('button, select, input, label, a[href], summary, [role=slider]')].filter((node) => isShown(node) && !node.closest('.zoom-credit') && !(node.matches('input') && node.closest('label')) && !(node.matches('label') && !node.querySelector('input, select')))
  const scrollers = [...root.querySelectorAll('*'), document.scrollingElement, root].filter((node) => { const style = getComputedStyle(node); return node.getClientRects().length > 0 && (node === document.scrollingElement || /auto|scroll/.test(style.overflowY)) && node.scrollHeight > node.clientHeight + 1 })
  const kept = [...root.querySelectorAll('*'), document.scrollingElement].filter((node) => node.scrollTop || node.scrollLeft).map((node) => [node, node.scrollTop, node.scrollLeft]), before = document.activeElement

  if (document.documentElement.scrollWidth > innerWidth + 1 && getComputedStyle(document.documentElement).overflowX !== 'hidden') faults.push('整页横着跑出去 ' + document.documentElement.scrollWidth)
  if (root !== document.body && root.scrollWidth > root.clientWidth + 1) faults.push('对话框横着跑出去')
  for (const selector of main) {
    const node = [...document.querySelectorAll(selector)].find(isShown)
    if (!node) faults.push('没有主按钮 ' + selector)
    else if (!isWhole(node)) say('主按钮不在屏幕里', node)
  }

  // 相叠：按钮和按钮、字和字、字和不含它的按钮。先看没滚时
  const texts = [...root.querySelectorAll('*')].filter((node) => isShown(node) && !node.closest('select, .zoom-credit') && [...node.childNodes].some((own) => own.nodeType === 3 && own.textContent.trim() !== ''))
  const textBox = (node) => { const range = document.createRange(); range.selectNodeContents(node); return range.getBoundingClientRect() }
  const units = [...presses.map((node) => [node, node.getBoundingClientRect()]), ...texts.filter((node) => !presses.includes(node)).map((node) => [node, textBox(node)])].map(([node, box]) => [node, seenBox(node, getComputedStyle(node).overflowX === 'visible' ? box : cut(box, node.getBoundingClientRect()))]).filter(([, box]) => box.right - box.left > 1 && box.bottom - box.top > 3)
  units.forEach(([a, whole], i) => units.slice(i + 1).forEach(([b, y]) => {
    let x = whole
    if (a.contains(b) || b.contains(a)) return
    // 盖在按钮空处、不接手指的小标记（右门一类）：只要不压按钮里的字
    if (a.matches('button') && getComputedStyle(b).pointerEvents === 'none') x = textBox(a)
    if (Math.min(x.right, y.right) - Math.max(x.left, y.left) > 1 && Math.min(x.bottom, y.bottom) - Math.max(x.top, y.top) > 3) say('相叠', a, '/ ' + nameOf(b))
  }))
  for (const node of new Set([...texts, ...presses])) {
    const style = getComputedStyle(node)
    if (node.matches(spare)) continue
    if (node.clientWidth > 0 && node.scrollWidth > node.clientWidth + 1 && style.overflowX !== 'visible' && !/auto|scroll/.test(style.overflowX)) say('字放不下', node, node.scrollWidth + '/' + node.clientWidth)
    else if (node.matches('button') && (node.scrollWidth > node.clientWidth + 1 || node.scrollHeight > node.clientHeight + 2)) say('字出了按钮', node)
  }

  for (const node of presses) {
    const size = node.getBoundingClientRect()
    if (size.height < 43.5 || size.width < 43.5) say('太小', node, Math.round(size.width) + '×' + Math.round(size.height))
    node.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    for (const own of up(node)) if (getComputedStyle(own).overflowY === 'hidden' && own.scrollTop > 0) { say('被切掉，滚不到', node, '在 ' + own.className); own.scrollTop = 0 }
    if (!isWhole(node)) { say('滚不到', node); continue }
    const box = node.getBoundingClientRect(), top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
    if (getComputedStyle(node).pointerEvents !== 'none' && !(top && (node.contains(top) || top.contains(node) && top.closest('label') === node))) say('点不到', node, '盖着 ' + (top && nameOf(top)))
    if (node.disabled || node.matches('label')) continue
    node.focus()
    if (document.activeElement !== node) { if (node.tabIndex >= 0) say('没有焦点', node); continue }
    const style = getComputedStyle(node), wide = parseFloat(style.outlineWidth), out = wide + parseFloat(style.outlineOffset), hasRing = style.outlineStyle !== 'none' && wide >= 2
    if (!hasRing && style.boxShadow === 'none') { say('焦点看不见', node); continue }
    if (!hasRing) continue
    const at = node.getBoundingClientRect(), ring = { left: at.left - out, top: at.top - out, right: at.right + out, bottom: at.bottom + out }, own = seenBox(node, ring)
    const lost = ['left', 'top'].filter((side) => own[side] - ring[side] >= wide).length + ['right', 'bottom'].filter((side) => ring[side] - own[side] >= wide).length
    if (lost >= 2) say('焦点框被切', node, lost + ' 边')
  }
  for (const node of scrollers) {
    node.scrollTop = 1e6
    const box = node === document.scrollingElement ? screen : node.getBoundingClientRect(), own = node === document.scrollingElement ? screen : seenBox(node, box)
    if (node.scrollTop < node.scrollHeight - node.clientHeight - 1) say('滚不到底', node)
    if (own.bottom - own.top < 80) say('能滚的一块太矮', node, String(Math.round(own.bottom - own.top)))
    if (own.bottom < box.bottom - 1) say('底被切掉', node)
  }
  for (const node of [...root.querySelectorAll('*'), document.scrollingElement]) if (node.scrollTop || node.scrollLeft) { node.scrollTop = 0; node.scrollLeft = 0 }
  for (const [node, top, left] of kept) { node.scrollTop = top; node.scrollLeft = left }
  if (before && before.focus) before.focus({ preventScroll: true })
  return [...new Set(faults)]
})`

/** 列出这一页的毛病，空的就是没有。main 里的按钮不滚动就要整颗看得见 */
export async function auditPhone(page: Page, main: readonly string[]): Promise<string[]> {
  await page.keyboard.press('Shift') // 让浏览器知道在用键盘，焦点框才会画
  return page.evaluate(`${AUDIT}(${JSON.stringify(main)}, ${JSON.stringify(SPARE)})`)
}
