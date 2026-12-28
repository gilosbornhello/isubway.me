import { readFileSync } from 'node:fs'
import { openLine, type AddedLine } from '../../src/line/added-lines.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import { open as withMaglev } from './maglev.shared.ts'

// 真的机场线资料，照页面上的办法并在磁浮后面。
export const pack = JSON.parse(readFileSync(new URL('../../data/shanghai/airport.json', import.meta.url), 'utf8')) as AddedLine & { readonly own: NonNullable<AddedLine['own']>; readonly rise: NonNullable<AddedLine['rise']> }
export const EAST = 'airport-hongqiao-airport-terminal-2-to-pudong-airport-terminal-1-and-2', WEST = 'airport-pudong-airport-terminal-1-and-2-to-hongqiao-airport-terminal-2'
export const before = withMaglev, open = openLine(withMaglev, pack), routes = createShanghaiRoutes(open)
