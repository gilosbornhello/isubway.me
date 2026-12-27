// 全网高架路和匝道的桥面。平面、宽度、车道和谁在上面照资料，高度是推定，见 data/shanghai/road-decks.md。

/** 一幅单向桥面上的一点。y 是路面高 */
export interface RoadDeckPoint { readonly x: number; readonly y: number; readonly z: number; readonly halfM: number; readonly lanes: number }
export interface RoadDeckPack { readonly schema: string; /** 每五个数一点，都是和上一点的差：x、z、y、半宽（0.1 m）、车道数 */ readonly lines: readonly (readonly number[])[] }
const SCHEMA = 'itrain.road-decks/1'

export const unpackDecks = ({ lines }: Pick<RoadDeckPack, 'lines'>): RoadDeckPoint[][] => lines.map((row) => {
  const now = [0, 0, 0, 0, 0]
  return Array.from({ length: row.length / 5 }, (_, i) => { for (let k = 0; k < 5; k++) now[k] = (now[k] ?? 0) + (row[i * 5 + k] ?? 0); const [x = 0, z = 0, y = 0, half = 0, lanes = 1] = now; return { x: x / 10, y: y / 10, z: z / 10, halfM: half / 10, lanes } })
})
/** 独立的数据文件，进城市时才读，不塞进脚本 */
export async function loadRoadDecks(read: (url: string) => Promise<unknown> = async (url) => { const response = await fetch(url); if (!response.ok) throw new Error(`HTTP ${response.status}`); return response.json() }): Promise<RoadDeckPoint[][]> {
  const pack = await read(new URL('../../data/shanghai/road-decks.json', import.meta.url).href) as RoadDeckPack // 下一行核对
  if (pack.schema !== SCHEMA || !Array.isArray(pack.lines)) throw new Error('高架桥面数据不合格')
  return unpackDecks(pack)
}
