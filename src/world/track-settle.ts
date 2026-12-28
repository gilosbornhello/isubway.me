import type { Structure } from '../line/shanghai-schema.ts'

// 外城的轨面高：坡一律不超过 GRADE，站台放平；进洞的坡只留必要的一截在外面；底下有路的桥抬到够净高。
// 全是推定：资料只说地下、桥上还是都没写，没有逐处标高，地面当作平的。

/** 没查到自己上限的线，坡不超过这么陡，m/m，推定。查到的写在 data/<城市>/source/supplements/track-grades.json */
export const GRADE = 0.03
/** 查到的再陡，画面也不超过这么陡 */
export const MOST_GRADE = 0.04
/** 路堑里轨面在路面下多深，推定：街面的桥要轨面低 4.6 m（列车高约 3.8 m，加桥面和空当），留 0.3 m 给坡顶抹圆；埋到 5 m 就画成洞了，所以不能再深 */
export const CUTTING_M = -4.9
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

/** 路堑在线网里记作地面，铺坡时单独算一样 */
export type Laid = Structure | 'cutting'
export interface Node { readonly structures: readonly Laid[]; /** 底下的路要轨面多高。没有路是 -Infinity */ readonly overM: number; /** 在一座露天站的站台里 */ readonly isStop?: boolean; /** 路堑上面有横路，坡要让到它外面 */ readonly isCrossed?: boolean; /** 在一座地下站的站台里 */ readonly isDeep?: boolean; /** 顶上有横路过，照洞里那么深，洞口外几十米也算 */ readonly isTopped?: boolean; /** 在一座过河的长桥上 */ readonly isRiver?: boolean; /** 过江大桥上，资料定好的轨面高 */ readonly fixedM?: number | undefined }
/** longM 是这一小段里站台以外的长度，站台上不许有坡 */
export interface Link { readonly a: number; readonly b: number; readonly longM: number; /** 这条线自己的坡度上限，m/m。不给是 GRADE */ readonly grade?: number }

/** 每一小段的两头，和每个点挨着哪几段：touching 里从 first[点] 到 first[点 + 1]。铺一次坡要在同一张网上扫十几遍，先排好 */
interface Ends { readonly links: readonly Link[]; readonly a: Int32Array; readonly b: Int32Array; readonly first: Int32Array; readonly touching: Int32Array }
function endsOf(links: readonly Link[], nodes: number): Ends {
  const a = Int32Array.from(links, (link) => link.a), b = Int32Array.from(links, (link) => link.b), first = new Int32Array(nodes + 1), touching = new Int32Array(links.length * 2)
  for (const own of [a, b]) for (const node of own) first[node + 1] = (first[node + 1] ?? 0) + 1
  for (let i = 1; i <= nodes; i++) first[i] = (first[i] ?? 0) + (first[i - 1] ?? 0)
  const next = first.slice()
  for (const own of [a, b]) own.forEach((node, i) => { const at = next[node] ?? 0; touching[at] = i; next[node] = at + 1 })
  return { links, a, b, first, touching }
}
/** 每个点往两边按坡度降下去，取最高的一条 */
function spread(from: readonly number[], { links, a, b, first, touching }: Ends, costOf: (link: Link) => number): number[] {
  const out = Float64Array.from(from), n = links.length, costs = new Float64Array(n), words = (n + 31) >> 5, due = new Int32Array(words).fill(-1)
  links.forEach((link, i) => { costs[i] = costOf(link) })
  let isMoving = true
  /** 抬高一个点，它挨着的几段都要再看 */
  const raise = (node: number, y: number): void => {
    out[node] = y
    isMoving = true
    for (let k = first[node] ?? 0, end = first[node + 1] ?? 0; k < end; k++) { const i = touching[k] ?? 0; due[i >> 5] = (due[i >> 5] ?? 0) | (1 << (i & 31)) }
  }
  const look = (i: number): void => {
    const p = a[i] ?? 0, q = b[i] ?? 0, x = out[p] ?? 0, y = out[q] ?? 0, cost = costs[i] ?? 0
    if (y < x - cost - 1e-9) raise(q, x - cost)
    else if (x < y - cost - 1e-9) raise(p, y - cost)
    // 看过就放下，等哪一头再变
    due[i >> 5] = (due[i >> 5] ?? 0) & ~(1 << (i & 31))
  }
  // 顺着扫一遍、倒着扫一遍，直到都不再抬高。次序和逐段全扫一样，只是两头都没变过的整批跳过，得数一位不差
  while (isMoving) {
    isMoving = false
    for (let w = 0; w < words; w++) for (let left = due[w] ?? 0; left !== 0;) {
      const bit = 31 - Math.clz32(left & -left), i = w * 32 + bit
      if (i >= n) break
      look(i)
      left = (due[w] ?? 0) & (bit === 31 ? 0 : -1 << (bit + 1))
    }
    for (let w = words - 1; w >= 0; w--) for (let left = w === words - 1 && n % 32 ? (due[w] ?? 0) & ((1 << n % 32) - 1) : due[w] ?? 0; left !== 0;) {
      const bit = 31 - Math.clz32(left)
      look(w * 32 + bit)
      left = (due[w] ?? 0) & ((1 << bit) - 1)
    }
  }
  return Array.from(out)
}

/** 一口气铺完 */
export function settle(...given: Parameters<typeof settleSteps>): number[] {
  const work = settleSteps(...given)
  for (;;) { const step = work.next(); if (step.done) return step.value }
}
/** 每铺两三次坡歇一下，进场时等待页才动得起来 */
export function* settleSteps(nodes: readonly Node[], links: readonly Link[], level: Readonly<Record<Structure, number>>): Generator<void, number[]> {
  const usual: Readonly<Record<Laid, number>> = { ...level, cutting: CUTTING_M }
  const has = (kind: Laid) => nodes.map(({ structures }) => structures.includes(kind)), under = has('underground'), raised = has('elevated'), ground = has('surface')
  const ends = endsOf(links, nodes.length)
  const slope = ({ longM, grade = GRADE }: Link) => longM * grade, eased = (from: readonly number[]) => spread(from, ends, ({ longM }) => longM * EASY), highest = (from: readonly number[]) => spread(from, ends, slope), lowest = (from: readonly number[]) => highest(from.map((v) => -v)).map((v) => -v)
  // 夹在两条隧道当中、短得爬不上来的一截不勉强：真实是地形低下去，这里的地面是平的。里面有露天站的例外，站不进槽，坡挪到洞里那一头
  const free = lowest(under.map((is) => (is ? PORTAL_M : usual.elevated))), run = spread(free, ends, ({ a, b }) => (under[a] && under[b] ? Infinity : 0))
  yield
  // 过河的长桥从两头洞口爬到最高处还够不到地面：真实是桥在河谷里、洞口在两岸高处，这里的地面是平的。坡也挪到洞里，不然轨道在水面以下
  const top = spread(free.map((y, i) => (nodes[i]?.isRiver ? y : -Infinity)), ends, ({ a, b }) => (nodes[a]?.isRiver && nodes[b]?.isRiver ? 0 : Infinity)), isLow = top.map((y, i) => raised[i] && nodes[i]?.isRiver && y < usual.surface)
  const over = eased(nodes.map(({ overM }) => overM)), bank = eased(raised.map((is) => (is ? BANK_M : -Infinity)))
  yield
  const byGround = lowest(ground.map((is, i) => (is && !raised[i] ? Math.max(usual.surface, over[i] ?? 0, bank[i] ?? 0) : Infinity)))
  // 地下站照洞里那么深，坡放在洞外。除非外面紧挨着就是一座露天站
  const deep = lowest(nodes.map(({ isDeep, isTopped }, i) => (isTopped || (isDeep && under[i]) ? PORTAL_M : Infinity)))
  yield
  // 只在路堑里的点。两头接着地面、高架的那一点跟着外面走
  const cut = nodes.map(({ structures }) => structures.length > 0 && structures.every((kind) => kind === 'cutting'))
  // 横路要路堑低下去，但不能把旁边没写路堑的露天站拖进槽里：坡从站台外面才开始
  const beside = highest(nodes.map(({ isStop }, i) => (isStop && !cut[i] ? BRIDGE_FOOT_M : -Infinity))), byRoad = lowest(nodes.map(({ isCrossed }, i) => (isCrossed && cut[i] ? Math.max(usual.cutting, beside[i] ?? -Infinity) : Infinity)))
  yield
  // 高架站尽量抬到底下过得了车，但两头的隧道不许因此露出地面，也不高过两边地面段许可的高
  const most = lowest(under.map((is) => (is ? BRIDGE_FOOT_M : Infinity)))
  const foot = highest(raised.map((is, i) => nodes[i]?.fixedM ?? (is && nodes[i]?.isStop ? Math.max(BRIDGE_FOOT_M, Math.min(OVER_M.car, most[i] ?? 0, byGround[i] ?? 0)) : isLow[i] ? Math.min(OVER_M.car, most[i] ?? 0, byGround[i] ?? 0, deep[i] ?? 0) : cut[i] ? (nodes[i]?.isStop ? usual.cutting : -Infinity) : nodes[i]?.isStop || (is && (run[i] ?? 0) >= usual.surface) ? Math.min(BRIDGE_FOOT_M, nodes[i]?.isStop ? Infinity : deep[i] ?? 0) : -Infinity)))
  yield
  const byTunnel = lowest(under.map((is, i) => (is || nodes[i]?.isTopped ? Math.max(PORTAL_M, foot[i] ?? 0) : Infinity)))
  // 大桥定好的高低不许被桥头外面几米没定的点抬上去，不然引桥比资料陡
  const beyond = lowest(nodes.map(({ fixedM }) => fixedM ?? Infinity))
  const wish = highest(nodes.map(({ structures, fixedM }, i) => fixedM ?? Math.min(beyond[i] ?? Infinity, Math.max(over[i] ?? 0, ...structures.map((kind) => usual[kind])))))
  return wish.map((y, i) => (nodes[i]?.fixedM !== undefined ? Math.min(y, byTunnel[i] ?? y) : Math.min(y, usual.elevated, byTunnel[i] ?? y, byGround[i] ?? y, byRoad[i] ?? y)))
}
