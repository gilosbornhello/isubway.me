import type { Structure } from '../line/shanghai-schema.ts'

// 外城的轨面高：坡一律不超过 GRADE，站台放平；进洞的坡只留必要的一截在外面；底下有路的桥抬到够净高。
// 全是推定：资料只说地下、桥上还是都没写，没有逐处标高，地面当作平的。

/** 坡不超过这么陡，m/m。沿用原来那套画法的大约 3%，没有查到各线自己的上限 */
export const GRADE = 0.03
/** 上桥、下桥的引坡平时用这么陡，和国铁那一份（main-rail.ts）一样。离洞口太近才用到 GRADE */
const EASY = 0.02
/** 洞口处轨面在路面下多深。埋到 5 m 才画成洞，见 exterior-path.ts 的 TROUGH */
const PORTAL_M = -5.4
/** 长桥紧挨着隧道时，桥头离地这么高，坡铺在隧道那边 */
const BRIDGE_FOOT_M = 0.3
/** 桥头在地面段一侧填土最高这么高 */
const BANK_M = 3.4
/** 梁底比轨面低 2.1 m，路上净高：汽车 4.5 m，人和自行车 2.5 m；抹圆坡顶再低约 0.3 m */
export const OVER_M = { car: 6.9, walk: 4.9 } as const

export interface Node { readonly structures: readonly Structure[]; /** 底下的路要轨面多高。没有路是 -Infinity */ readonly overM: number; /** 在一座露天站的站台里 */ readonly isStop?: boolean }
/** longM 是这一小段里站台以外的长度，站台上不许有坡 */
export interface Link { readonly a: number; readonly b: number; readonly longM: number }

/** 每个点往两边按坡度降下去，取最高的一条 */
function spread(from: readonly number[], links: readonly Link[], costOf: (link: Link) => number): number[] {
  const out = [...from], costs = links.map(costOf)
  const pass = (i: number): boolean => {
    const link = links[i], cost = costs[i] ?? 0
    if (!link) return false
    const { a, b } = link, x = out[a] ?? 0, y = out[b] ?? 0
    if (y < x - cost - 1e-9) { out[b] = x - cost; return true }
    if (x < y - cost - 1e-9) { out[a] = y - cost; return true }
    return false
  }
  // 顺着扫一遍、倒着扫一遍，直到都不再抬高
  for (let isMoving = true; isMoving;) {
    isMoving = false
    for (let i = 0; i < links.length; i++) if (pass(i)) isMoving = true
    for (let i = links.length - 1; i >= 0; i--) if (pass(i)) isMoving = true
  }
  return out
}

export function settle(nodes: readonly Node[], links: readonly Link[], usual: Readonly<Record<Structure, number>>): number[] {
  const has = (kind: Structure) => nodes.map(({ structures }) => structures.includes(kind)), under = has('underground'), raised = has('elevated'), level = has('surface')
  const slope = ({ longM }: Link) => longM * GRADE, eased = (from: readonly number[]) => spread(from, links, ({ longM }) => longM * EASY), highest = (from: readonly number[]) => spread(from, links, slope), lowest = (from: readonly number[]) => highest(from.map((v) => -v)).map((v) => -v)
  // 夹在两条隧道当中、短得爬不上来的一截不勉强：真实是地形低下去，这里的地面是平的。里面有露天站的例外，站不进槽，坡挪到洞里那一头
  const free = lowest(under.map((is) => (is ? PORTAL_M : usual.elevated))), run = spread(free, links, ({ a, b }) => (under[a] && under[b] ? Infinity : 0))
  const over = eased(nodes.map(({ overM }) => overM)), bank = eased(raised.map((is) => (is ? BANK_M : -Infinity)))
  const byGround = lowest(level.map((is, i) => (is && !raised[i] ? Math.max(usual.surface, over[i] ?? 0, bank[i] ?? 0) : Infinity)))
  // 高架站尽量抬到底下过得了车，但两头的隧道不许因此露出地面，也不高过两边地面段许可的高
  const most = lowest(under.map((is) => (is ? BRIDGE_FOOT_M : Infinity)))
  const foot = highest(raised.map((is, i) => (is && nodes[i]?.isStop ? Math.max(BRIDGE_FOOT_M, Math.min(OVER_M.car, most[i] ?? 0, byGround[i] ?? 0)) : nodes[i]?.isStop || (is && (run[i] ?? 0) >= usual.surface) ? BRIDGE_FOOT_M : -Infinity)))
  const byTunnel = lowest(under.map((is, i) => (is ? Math.max(PORTAL_M, foot[i] ?? 0) : Infinity)))
  const wish = highest(nodes.map(({ structures }, i) => Math.max(over[i] ?? 0, ...structures.map((kind) => usual[kind]))))
  return wish.map((y, i) => Math.min(y, usual.elevated, byTunnel[i] ?? y, byGround[i] ?? y))
}
