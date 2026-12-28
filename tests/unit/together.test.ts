import assert from 'node:assert/strict'
import { test } from 'node:test'
import { togetherIn } from '../../tools/together.ts'

// 构建时把本来就一起下载的小脚本合成一块：不该合的一个也不合，合出来的块不会互相引用。

const ROOTS = { home: '首页', ride: '全网', city: '城市', drive: '三站', workers: ['线程'] }
const LINKS: Record<string, string[]> = {
  首页: ['开始页', '只有首页要'], 开始页: ['文字'], 文字: [], 只有首页要: [],
  全网: ['文字', '计分', '仪表', '路上的事', '只有全网要', '城市', '树'], 计分: ['文字'], 仪表: ['文字'], 路上的事: ['计分', '资料'], 资料: [], 只有全网要: [],
  城市: ['线路'], 线路: ['文字'], 三站: ['仪表', '文字'], 手册: ['计分', '路上的事', '开始页', '线路'], 线程: ['树'], 树: [],
}
const graph = { to: new Map(Object.entries(LINKS)), later: new Set(['全网', '城市', '三站', '手册']), waits: new Set(['资料']) }

test('首页的合一块，进场的合一块，三站示范段也要的归操作界面那一块', () => {
  assert.deepEqual(Object.fromEntries(togetherIn(graph, ROOTS)), { 开始页: 'home', 文字: 'home', 计分: 'ride', 仪表: 'cab-common' })
})
test('不动的：入口、只有一处要的、搭城市和后台线程要的；一路引用下去要等资料的也不动，免得别处多读', () => {
  const own = togetherIn(graph, ROOTS)
  for (const id of ['首页', '全网', '只有首页要', '只有全网要', '城市', '线路', '树', '路上的事', '资料']) assert.equal(own.get(id), undefined, id)
})

test('搭城市的分成两块：分出去的那块不反过来引用剩下的，别处也要的、要等资料的不带', () => {
  const links: Record<string, string[]> = { ...LINKS, 城市: ['线路', '车外', '街道'], 车外: ['轨道', '树', '供电', '线路'], 轨道: ['颜色'], 供电: ['资料'], 颜色: [], 街道: ['颜色', '轨道'] }
  const own = togetherIn({ ...graph, to: new Map(Object.entries(links)) }, { ...ROOTS, outside: '车外' }), split = [...own].flatMap(([id, name]) => (name === 'exterior' ? [id] : []))
  assert.deepEqual(split.sort(), ['车外', '轨道', '颜色', '供电'].sort())
  for (const id of split) for (const next of links[id] ?? []) assert.ok(next !== '城市' && next !== '街道', `${id} → ${next}`)
})
