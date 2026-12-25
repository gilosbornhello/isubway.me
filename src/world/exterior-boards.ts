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

const CANVAS = { width: 1040, height: 320 } as const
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
  texture.anisotropy = 4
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

/** 三行：站名；开往哪里和站台号；可换的线和「示意」。最上面一条是本线的颜色 */
function paintDressed(context: CanvasRenderingContext2D, { title, toward, note }: BoardText, { colour, platform, transferText, transfers }: BoardDress): void {
  const { width, height } = CANVAS
  context.fillStyle = '#20292c'
  context.fillRect(0, 0, width, height)
  context.fillStyle = colour
  context.fillRect(0, 0, width, 26)
  context.textBaseline = 'middle'
  const write = (text: string, x: number, y: number, px: number, ink: string, mostPx: number, align: CanvasTextAlign = 'left'): void => {
    context.fillStyle = ink
    context.textAlign = align
    context.font = `600 ${px}px system-ui, sans-serif`
    context.fillText(text, x, y, mostPx)
  }
  write(title, 40, 98, 116, '#f4f6f4', width - 80)
  write(toward, 40, 198, 64, '#f2b04c', platform ? width - 420 : width - 80)
  if (platform) write(platform, width - 40, 198, 64, '#f4f6f4', 330, 'right')
  if (transfers.length > 0) write(transferText, 40, 276, 46, '#c6d0d1', 200)
  transfers.forEach(({ label, colour: fill }, i) => {
    const x = 250 + i * 104
    context.fillStyle = fill
    context.fillRect(x, 246, 94, 58)
    write(label, x + 47, 276, 46, '#ffffff', 84, 'center')
  })
  write(note, width - 40, 276, 40, '#c6d0d1', 200, 'right')
}

function paint(canvas: HTMLCanvasElement, { title, toward, note }: BoardText): void {
  const context = canvas.getContext('2d'), { width, height } = canvas
  if (!context) throw new Error('浏览器不支持二维画布')
  context.fillStyle = '#20292c'
  context.fillRect(0, 0, width, height)
  context.textBaseline = 'middle'
  const write = (text: string, x: number, y: number, px: number, colour: string, mostPx: number, align: CanvasTextAlign = 'left'): void => {
    context.fillStyle = colour
    context.textAlign = align
    context.font = `600 ${px}px system-ui, sans-serif`
    context.fillText(text, x, y, mostPx)
  }
  write(title, 48, 112, 136, '#f4f6f4', width - 96)
  // 说明字多就多占一些地方，不缩小，远看才读得出
  const notePx = Math.max(290, note.length * 68)
  write(toward, 48, 246, 74, '#f2b04c', width - 110 - notePx)
  write(note, width - 40, 248, 68, '#c6d0d1', notePx, 'right')
}
