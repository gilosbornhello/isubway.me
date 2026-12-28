import { addedLine } from '../line/added-lines.ts'
import type { BeamSize } from '../world/rail-kit.ts'

// 磁浮的梁和车体在自己的脚本里，选了那条线才下载。别的线一个字节也不多读。
// 搭城市那一半只能动态取：这里直接引用它的模块，打包工具会把那一大块切碎。

let isFitted = false

const needsKit = (line: string): boolean => addedLine()?.line === line && !isFitted
const NAMES = ['topHalfM', 'flangeM', 'depthM', 'webHalfM', 'spanM', 'wrapM', 'clearM'] as const

async function loadKit(): Promise<void> {
  const [{ createMaglevKit }, { fitRailKit }] = await Promise.all([import('../world/maglev-kit.ts'), import('./city-load.ts')]), beam = addedLine()?.beam ?? {}
  const size = Object.fromEntries(NAMES.map((name) => {
    const own = beam[name]
    if (!own) throw new Error(`导轨梁没有 ${name}`)
    return [name, own.value]
  })) as Record<(typeof NAMES)[number], number> satisfies BeamSize // 键来自同一张表
  fitRailKit(createMaglevKit, size)
  isFitted = true
}

/** 一打开就要在这条线上（短程、接着开、回看、练习），搭场景以前先读好。名字是线号，或线号开头的交路号 */
export async function prepareKit(names: readonly (string | null | undefined)[]): Promise<void> {
  const line = addedLine()?.line
  if (line !== undefined && needsKit(line) && names.some((name) => name === line || name?.startsWith(`${line}-`))) await loadKit()
}

/**
 * 页面上改选线路时用。画法已经有了返回 true，照常往下走；没有就返回 false，读好了再叫 again。
 * 等的时候又选了别的，前一次就作废。
 */
export function createKitGate(onFail: () => void): { has(line: string, again: () => void): boolean; close(): void } {
  let asked = 0
  return {
    has(line, again) {
      const own = ++asked
      if (!needsKit(line)) return true
      loadKit().then(() => { if (own === asked) again() }, (error: unknown) => { console.error(error); if (own === asked) onFail() })
      return false
    },
    close() { asked++ },
  }
}
