import type { MetroNetwork } from '../line/shanghai-schema.ts'
import { openPart } from '../ui/part.ts'
import { stationCardPart } from './parts.ts'

// 打开车站卡的唯一入口。选线、暂停、终点和结算都用它；正文在另一个脚本里，用到才下载。

export interface CardChoices {
  /** 卡片里还能换着看哪些站，依次。不给就只看这一站 */
  readonly stations?: readonly string[]
  /** 全网 19 条线的站都能翻，不用给 stations */
  readonly isWhole?: boolean
  /** 已经读过线网的给进来，省得再读 */
  readonly network?: MetroNetwork
}

/** 三站挑战的编号里没有线路，补成全网的写法 */
const stationIdOf = (id: string): string => (id.includes('/') ? id : `1/${id}`)
let closeLast = (): void => undefined

/** station 用全网编号（1/xujiahui），三站挑战的短编号也认。同时只开一张。返回值随时可以叫，用来关掉。关掉后焦点回到原处 */
export function openStationCard(root: HTMLElement, station: string, { stations = [], isWhole = false, network }: CardChoices = {}): () => void {
  closeLast()
  const from = document.activeElement
  let isOpen = true
  function close(): void {
    if (!isOpen) return
    isOpen = false
    shut()
    if (from instanceof HTMLElement && from.isConnected) from.focus({ preventScroll: true })
  }
  const shut = openPart(root, stationCardPart, ({ openLoaded }) => openLoaded(root, { station: stationIdOf(station), stations: stations.map(stationIdOf), isWhole, ...(network && { network }), onClose: close }), { onBack: close })
  closeLast = close
  return close
}

/** 开车前先读好，路上断网也打得开 */
export function prepareStationCards(network?: MetroNetwork): void {
  stationCardPart.load().then(({ warm }) => warm(network)).catch(() => undefined)
}
