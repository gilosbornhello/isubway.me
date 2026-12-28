import { readFileSync } from 'node:fs'
import { openLine, type AddedLine } from '../../src/line/added-lines.ts'
import { network } from './metro-limits.shared.ts'

// 真的磁浮资料，照页面上的办法并进来。
export const pack = JSON.parse(readFileSync(new URL('../../data/shanghai/maglev.json', import.meta.url), 'utf8')) as AddedLine
export const EAST = 'maglev-longyang-road-to-pudong-airport-terminal-1-and-2', WEST = 'maglev-pudong-airport-terminal-1-and-2-to-longyang-road'
export const open = openLine(network, pack)
