import { BufferAttribute, BufferGeometry, CanvasTexture, Mesh, MeshBasicMaterial, SRGBColorSpace } from 'three'
import { boardHeightOf, platformSides, type ExteriorPath } from './exterior-path.ts'
import { BOARD, boardMarksOf } from './exterior-way.ts'
import type { Section } from './frame.ts'

// 示意站台上的站牌：站名、开往哪里，并写明是示意。只给离列车最近的一站画，一张贴图、一次绘制。

export interface BoardText { readonly title: string; readonly toward: string; readonly note: string; /** 全网驾驶才有 */ readonly dress?: BoardDress }
/** 颜色都是画布的写法 */
export interface BoardDress {
  readonly colour: string
  /** 公布过站台号的站才有 */
  readonly platform: string | null
  readonly transferText: string
  readonly transfers: readonly { readonly label: string; readonly colour: string }[]
}
export interface StopBoards { readonly mesh: Mesh; update(frontM: number, origin: Section): void; dispose(): void }

const CANVAS = { width: 1300, height: 400 } as const
/** 比底板靠前一点，免得抢着显示 */
const PROUD_M = 0.03

/** texts 与 path.stopsM 一一对应 */
export function createStopBoards(path: ExteriorPath, texts: readonly BoardText[]): StopBoards {
  const { frame, stopsM, lapM } = path, marksM = boardMarksOf(path)
  const geometry = new BufferGeometry(), count = marksM.length * 2, position = new BufferAttribute(new Float32Array(count * 12), 3), uv = new Float32Array(count * 8), index: number[] = []
  for (let i = 0; i < count; i++) {
    uv.set([0, 0, 1, 0, 1, 1, 0, 1], i * 8)
    index.push(...[0, 1, 2, 0, 2, 3].map((corner) => i * 4 + corner))
  }
  geometry.setAttribute('position', position)
  geometry.setAttribute('uv', new BufferAttribute(uv, 2))
  geometry.setIndex(index)
  const canvas = document.createElement('canvas'), texture = new CanvasTexture(canvas), material = new MeshBasicMaterial({ map: texture })
  canvas.width = CANVAS.width
  canvas.height = CANVAS.height
  texture.colorSpace = SRGBColorSpace
  texture.anisotropy = 8 // 站牌多半是斜着看的
  const mesh = new Mesh(geometry, material)
  mesh.frustumCulled = false
  let shown = NaN, anchor: Section | null = null

  /** 环线上取离现在最近的那一圈 */
  const nearLap = (stopM: number, m: number) => (lapM ? stopM + Math.round((m - stopM) / lapM) * lapM : stopM)
  function show(i: number, stopM: number): void {
    const text = texts[i], base = frame.at(stopM)
    const context = text?.dress && canvas.getContext('2d')
    if (text?.dress && context) paintDressed(context, text, text.dress)
    else if (text) paint(canvas, text)
    texture.needsUpdate = true
    anchor = base
    let at = 0
    const sides = platformSides(path, i), { bottomM, topM } = boardHeightOf(path, i)
    for (const markM of marksM) for (const side of [-1, 1] as const) {
      if (!sides.includes(side)) { // 没有站台的一侧不挂牌子，缩成一点
        for (let k = 0; k < 4; k++) position.setXYZ(at++, 0, 0, 0)
        continue
      }
      const section = frame.at(stopM + markM - PROUD_M), left = side * BOARD.lateral - BOARD.halfM, right = left + BOARD.halfM * 2
      for (const [lateral, height] of [[left, bottomM], [right, bottomM], [right, topM], [left, topM]] as const) {
        const [x, y, z] = section.place(lateral, height)
        position.setXYZ(at++, x - base.x, y - base.y, z - base.z)
      }
    }
    position.needsUpdate = true
  }

  return {
    mesh,
    update(frontM, origin) {
      let nearest = 0, awayM = Infinity
      stopsM.forEach((own, i) => { const away = Math.abs(nearLap(own, frontM) - frontM); if (away < awayM) { awayM = away; nearest = i } })
      const stopM = nearLap(stopsM[nearest] ?? 0, frontM)
      if (stopM !== shown) {
        shown = stopM
        show(nearest, stopM)
      }
      if (anchor) mesh.position.set(anchor.x - origin.x, anchor.y - origin.y, anchor.z - origin.z)
      mesh.updateMatrixWorld()
    },
    dispose() {
      geometry.dispose()
      material.dispose()
      texture.dispose()
    },
  }
}

const PAD = 44, GAP = 28
interface Line { readonly x: number; readonly y: number; readonly px: number; readonly ink: string; readonly mostPx: number; readonly align?: CanvasTextAlign }
/** 放不下就把字号改小，不把字压扁：压扁的笔画远看糊成一团。返回占了多宽 */
function write(context: CanvasRenderingContext2D, text: string, { x, y, px, ink, mostPx, align = 'left' }: Line): number {
  const font = (size: number) => `600 ${size}px system-ui, sans-serif`
  context.fillStyle = ink
  context.textAlign = align
  context.textBaseline = 'middle'
  context.font = font(px)
  const wide = context.measureText(text).width, size = wide > mostPx ? Math.floor(px * mostPx / wide) : px
  context.font = font(size)
  context.fillText(text, x, y)
  return Math.min(wide, mostPx)
}
function clear(context: CanvasRenderingContext2D): void {
  context.fillStyle = '#20292c'
  context.fillRect(0, 0, CANVAS.width, CANVAS.height)
}

/** 换乘的格子从哪里起、各多宽，保证最后一格不出右边 */
export function chipsOf(count: number, fromPx: number, toPx: number): { readonly x: number; readonly width: number }[] {
  const stepPx = Math.min(122, (toPx - fromPx + 12) / Math.max(1, count))
  return Array.from({ length: count }, (_, i) => ({ x: fromPx + i * stepPx, width: stepPx - 12 }))
}
/** 三行：站名；开往哪里和站台号；可换的线和「示意」。前两行隔着四五十米也要读得出。最上面一条是本线的颜色 */
function paintDressed(context: CanvasRenderingContext2D, { title, toward, note }: BoardText, { colour, platform, transferText, transfers }: BoardDress): void {
  const { width } = CANVAS, right = width - PAD, white = '#f4f6f4', grey = '#c6d0d1'
  clear(context)
  context.fillStyle = colour
  context.fillRect(0, 0, width, 30)
  const noteWide = write(context, note, { x: right, y: 350, px: 60, ink: grey, mostPx: 260, align: 'right' })
  write(context, title, { x: PAD, y: 114, px: 158, ink: white, mostPx: right - PAD })
  const platformWide = platform ? write(context, platform, { x: right, y: 246, px: 112, ink: white, mostPx: 420, align: 'right' }) + GAP : 0
  write(context, toward, { x: PAD, y: 246, px: 118, ink: '#f2b04c', mostPx: right - PAD - platformWide })
  if (transfers.length === 0) return
  const from = PAD + write(context, transferText, { x: PAD, y: 350, px: 62, ink: grey, mostPx: 280 }) + GAP, chips = chipsOf(transfers.length, from, right - noteWide - GAP)
  transfers.forEach(({ label, colour: fill }, i) => {
    const chip = chips[i]
    if (!chip) return
    context.fillStyle = fill
    context.fillRect(chip.x, 314, chip.width, 72)
    write(context, label, { x: chip.x + chip.width / 2, y: 352, px: 60, ink: '#ffffff', mostPx: chip.width - 14, align: 'center' })
  })
}

function paint(canvas: HTMLCanvasElement, { title, toward, note }: BoardText): void {
  const context = canvas.getContext('2d'), right = CANVAS.width - PAD
  if (!context) throw new Error('浏览器不支持二维画布')
  clear(context)
  write(context, title, { x: PAD, y: 140, px: 176, ink: '#f4f6f4', mostPx: right - PAD })
  const noteWide = write(context, note, { x: right, y: 308, px: 84, ink: '#c6d0d1', mostPx: 620, align: 'right' })
  write(context, toward, { x: PAD, y: 308, px: 92, ink: '#f2b04c', mostPx: right - PAD - noteWide - GAP })
}
