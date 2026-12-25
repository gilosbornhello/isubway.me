import assert from 'node:assert/strict'
import { existsSync, mkdirSync } from 'node:fs'
import type { Page } from 'playwright'

// 菜单类页面共用的排版检查和截图

export const DESKTOP = { width: 1440, height: 900 }
const SMALL = { width: 1024, height: 640 }
const EVIDENCE = process.env.OSSTACK_SCRATCH_ROOT ? `${process.env.OSSTACK_SCRATCH_ROOT}/itrain/evidence/T08` : null
/** 正在做的这一步。更早各步的截图是已交出的证据，有了就不再改写 */
const CURRENT_STEP = 'step4'

/** 截图该写到哪里；不必写时为 null */
export function shotPath(step: string, name: string): string | null {
  if (!EVIDENCE) return null
  const path = `${EVIDENCE}/${step}-shots/${name}.png`
  if (step !== CURRENT_STEP && existsSync(path)) return null
  mkdirSync(`${EVIDENCE}/${step}-shots`, { recursive: true })
  return path
}

export async function shoot(page: Page, name: string, step = 'step2'): Promise<void> {
  const path = shotPath(step, name)
  if (path) await page.screenshot({ path })
}

/** 两种尺寸下：不出滚动条，文字和按钮都在画面里，按钮没被盖住，图上的字不相叠、不压线 */
export async function checkLayout(page: Page, name: string, selector: string, step = 'step2'): Promise<void> {
  for (const size of [DESKTOP, SMALL]) {
    await page.setViewportSize(size)
    const found = await page.locator(selector).evaluate((root) => {
      const faults: string[] = []
      if (root.scrollHeight > root.clientHeight + 1 || root.scrollWidth > root.clientWidth + 1) faults.push(`出滚动条 ${root.scrollWidth}×${root.scrollHeight}`)
      const seen = [...root.querySelectorAll('button, input, label, p, h1, h2, dt, dd, li, text')].filter((node) => node.getClientRects().length > 0)
      for (const node of seen) {
        const { left, top, right, bottom } = node.getBoundingClientRect()
        if (left < 0 || top < 0 || right > innerWidth + 0.5 || bottom > innerHeight + 0.5) faults.push(`出画面：${node.textContent}`)
        if (node.tagName !== 'BUTTON') continue
        const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2)
        if (!hit || !node.contains(hit)) faults.push(`被盖住：${node.textContent}`)
        if (bottom - top < 44) faults.push(`按钮太矮：${node.textContent}`)
      }
      const words = [...root.querySelectorAll('text')].map((node) => ({ node, box: node.getBoundingClientRect() }))
      words.forEach(({ node, box }, i) => words.slice(i + 1).forEach((other) => {
        if (box.left < other.box.right && other.box.left < box.right && box.top < other.box.bottom && other.box.top < box.bottom) faults.push(`相叠：${node.textContent} / ${other.node.textContent}`)
      }))
      for (const path of root.querySelectorAll<SVGPathElement>('.route-track, .route-ticks')) {
        const matrix = path.getScreenCTM()
        for (let at = 0; matrix && at <= path.getTotalLength(); at += 2) {
          const { x, y } = path.getPointAtLength(at).matrixTransform(matrix)
          const hit = words.find(({ box }) => x > box.left - 3 && x < box.right + 3 && y > box.top && y < box.bottom)
          if (hit) { faults.push(`压线：${hit.node.textContent}`); break }
        }
      }
      return faults
    })
    await shoot(page, `${name}-${size.width}x${size.height}`, step)
    assert.deepEqual(found, [], `${name} ${size.width}×${size.height}`)
  }
  await page.setViewportSize(DESKTOP)
}
