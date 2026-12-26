// 从地图上量每座站开哪侧门时，哪些线算站台、哪一条站台边作数。

type Tags = Readonly<Record<string, string | undefined>>
/** 站台边在行车方向哪一侧、最近多少米；沿站台 13 个截面里碰到几次 */
export interface PlatformEdge { readonly id: string; readonly side: 'left' | 'right' | '跨轨'; readonly m: number; readonly n: number; readonly tags: Tags }

/** 只认标成站台的。线路关系会把轨道、道路也带出来：轨道离自己 0 米，左右不定；旁边那股道离三四米，看着很像站台边 */
export function isPlatform({ railway, public_transport: transport, highway }: Tags): boolean {
  if (railway === 'platform' || railway === 'platform_edge') return true
  return transport === 'platform' && highway === undefined // 有的站台面又标了 railway=subway，照样是站台；带 highway 的是公交站
}

/** 离得够近、碰到够多次的那条站台边；另一侧 6 米以内还有站台就不取。在建的站台不能当依据，但在另一侧时照样算有疑问 */
export function platformSide(edges: readonly PlatformEdge[]): PlatformEdge | null {
  const own = edges.filter(({ tags }) => isPlatform(tags)).sort((a, b) => a.m - b.m)
  const best = own.find(({ side, m, n, tags }) => tags.railway !== 'construction' && side !== '跨轨' && m >= 0.5 && m < 4 && n >= 8)
  return best && !own.some(({ side, m }) => side !== best.side && m < 6) ? best : null
}
