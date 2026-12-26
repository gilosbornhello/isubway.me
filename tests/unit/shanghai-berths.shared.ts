// 换过股道的里程，照原图和新中线逐点对出来以后写死。区段以外的每一点都还要和原图一样。
export interface Swap { /** 原图里程。换到终点的写 Infinity：最后一点也不是原来那一点 */ readonly rawM: readonly [number, number]; /** 换过以后的里程 */ readonly m: readonly [number, number]; readonly station: string }
/** goneTracks 是整段不再走的原轨道：切开过的一段也算，剩下的部分另有编号 */
export interface Moved { readonly swaps: readonly Swap[]; readonly longerM: number; readonly goneTracks: readonly number[] }
export const MOVED: Readonly<Record<string, Moved>> = {
  '3-shanghai-south-railway-station-to-north-jiangyang-road': { longerM: 0.17, goneTracks: [139], swaps: [{ rawM: [40396.38, Infinity], m: [40396.38, Infinity], station: '3/north-jiangyang-road' }] },
  '7-huamu-road-to-meilan-lake': { longerM: -1.05, goneTracks: [189], swaps: [{ rawM: [43880.13, Infinity], m: [43880.13, Infinity], station: '7/meilan-lake' }] },
  '16-dishui-lake-to-longyang-road': {
    longerM: 2.75, goneTracks: [397, 400],
    swaps: [{ rawM: [20076, 20513.82], m: [20076, 20514.79], station: '16/east-huinan' }, { rawM: [31938.65, 32322.99], m: [31939.61, 32324.73], station: '16/wild-animal-park' }, { rawM: [40374.19, 40729.54], m: [40375.93, 40732.29], station: '16/east-hangtou' }],
  },
  '16-longyang-road-to-dishui-lake': {
    longerM: 2.59, goneTracks: [420, 423],
    swaps: [{ rawM: [18146.02, 18510.04], m: [18146.02, 18510.77], station: '16/east-hangtou' }, { rawM: [26600.93, 26952.98], m: [26601.66, 26954.68], station: '16/wild-animal-park' }, { rawM: [38355.44, 38793.67], m: [38357.14, 38796.26], station: '16/east-huinan' }],
  },
}
/** 换过以后的里程对应原图哪里；在换掉的那一段里是 null */
export function rawAt(id: string, m: number): number | null {
  let shiftM = 0
  for (const { rawM, m: own } of MOVED[id]?.swaps ?? []) {
    if (m <= own[0] + 0.02) break // 表里只写到厘米
    if (m < own[1] - 0.02) return null
    shiftM = own[1] - rawM[1]
  }
  return m - shiftM
}
/** 原图这一处换没换掉 */
export const isSwapped = (id: string, rawM: number): boolean => (MOVED[id]?.swaps ?? []).some(({ rawM: [from, to] }) => rawM > from + 0.02 && rawM < to - 0.02)
