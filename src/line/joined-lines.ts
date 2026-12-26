// 有的线没有自己的车，全靠别的线贯通过来（北京的八通线、大兴线）。交路只归头一条线，按线找交路时要多看一步。
// 上海、深圳、广州每条线都有自己的交路，这里给的和直接按线号挑的一样。

interface Net<R> { readonly lines: readonly { readonly id: string; readonly routes: readonly string[] }[]; readonly routes: readonly R[] }
interface Own { readonly id: string; readonly line: string }

/** 开在这条线上的交路。自己没有的，给贯通过来的 */
export function routesFor<R extends Own>({ lines, routes }: Net<R>, line: string): R[] {
  const own = routes.filter((route) => route.line === line), through = lines.find(({ id }) => id === line)?.routes ?? []
  return own.length > 0 ? own : routes.filter(({ id }) => through.includes(id))
}
/** 这条交路算在哪几条线上：本线，和靠它贯通、自己没有车的线 */
export function linesFor({ lines, routes }: Net<Own>, { id, line }: Own): string[] {
  return [line, ...lines.filter((other) => other.id !== line && other.routes.includes(id) && !routes.some((route) => route.line === other.id)).map((other) => other.id)]
}
