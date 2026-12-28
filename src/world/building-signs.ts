import { HERE } from './city-style.ts'
import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RedFormat } from 'three'

// 店招上的字：全是自拟的通用词，不是真实商号。用系统字体在浏览器里现写，存成一张单色的图。

const WORDS = ['面馆', '药房', '五金', '文具', '水果', '理发', '便利店', '早点', '茶叶', '鲜花', '书店', '粮油', '点心', '修鞋', '洗衣', '眼镜', '裁缝', '杂货', '小吃', '烟纸店', '生煎', '豆浆', '炒货', '灯具', '自行车', '宠物', '图文', '熟食', '馄饨', '家电', '钟表', '布店'] as const
const WIDE = 1024, HIGH = 512, COLS = 4, ROWS = 8

/** 没有画布的地方（单元测试）给一张空白的。写字要几十毫秒，先给空图，paint 时才写；写过的不再写 */
export function signTexture(): { readonly texture: DataTexture; paint(): void } {
  const cellW = WIDE / COLS, cellH = HIGH / ROWS, canvas = typeof document === 'undefined' ? null : document.createElement('canvas')
  const pen = canvas?.getContext('2d', { willReadFrequently: true }), data = new Uint8Array(pen ? WIDE * HIGH : 1)
  let isPainted = !pen
  const paint = (): void => {
    if (isPainted || !canvas || !pen) return
    isPainted = true
    canvas.width = WIDE
    canvas.height = HIGH
    pen.fillStyle = '#fff'
    pen.textAlign = 'center'
    pen.textBaseline = 'middle'
    ;(HERE?.shops.words ?? WORDS).forEach((word, i) => {
      pen.font = `${i % 3 === 0 ? 700 : 600} ${cellH * 0.8}px ${i % 4 === 1 ? 'serif' : 'sans-serif'}`
      // 方块字一个个排开；拼音文字整个词一起写，太长的压窄
      const gapPx = cellW * 0.84 / Math.max(3, word.length), letters = HERE ? [word] : [...word]
      letters.forEach((letter, k) => { pen.fillText(letter, (i % COLS + 0.5) * cellW + (k - (letters.length - 1) / 2) * gapPx, (Math.floor(i / COLS) + 0.54) * cellH, HERE ? cellW * 0.94 : undefined) })
    })
    const { data: own } = pen.getImageData(0, 0, WIDE, HIGH)
    // 贴图的第一行在最下面，每一格自己翻过来，格子的次序不变
    for (let y = 0; y < HIGH; y++) { const from = Math.floor(y / cellH) * cellH + (cellH - 1 - y % cellH); for (let x = 0; x < WIDE; x++) data[y * WIDE + x] = own[(from * WIDE + x) * 4 + 3] ?? 0 }
    texture.needsUpdate = true
  }
  const texture = pen ? new DataTexture(data, WIDE, HIGH, RedFormat) : new DataTexture(data, 1, 1, RedFormat)
  texture.magFilter = LinearFilter
  texture.minFilter = LinearMipmapLinearFilter
  texture.generateMipmaps = true
  texture.anisotropy = 4
  texture.needsUpdate = true
  return { texture, paint }
}
