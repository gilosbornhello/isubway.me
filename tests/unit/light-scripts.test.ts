import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { build, type Rolldown } from 'vite'
import { CITIES } from '../../src/line/cities.ts'
import { ridesForPage } from '../../vite.config.ts'

// 脚本里不带网页用不上的：短程表的依据、已经在清单里的预载单子、每座城各一份的小脚本。

type Row = Readonly<Record<string, unknown>>
const raw = JSON.parse(readFileSync(new URL('../../data/shanghai/metro-rides.json', import.meta.url), 'utf8')) as { readonly rides: readonly Row[]; readonly options: readonly Row[] }
const out = await build({ logLevel: 'silent', build: { write: false } }) as Rolldown.RolldownOutput
const scripts = out.output.flatMap((item) => (item.type === 'chunk' ? [item] : []))
const byName = new Map(scripts.map((own) => [own.fileName, own]))
const closure = (file: string, seen = new Set<string>()): Set<string> => { if (!seen.has(file)) { seen.add(file); byName.get(file)?.imports.forEach((next) => closure(next, seen)) } return seen }
const at = (path: string): Rolldown.OutputChunk => scripts.find((own) => own.facadeModuleId?.endsWith(path)) ?? assert.fail(path)

test('短程表只少了依据和来源，别的一项不差，次序也不变', () => {
  const page = ridesForPage(raw) as typeof raw
  for (const list of ['rides', 'options'] as const) {
    assert.ok(raw[list].length > 0)
    assert.deepEqual(page[list].map((own) => Object.entries(own)), raw[list].map((own) => Object.entries(own).filter(([key]) => !['source', 'basis'].includes(key))))
  }
  const said = raw.rides.flatMap(({ basis }) => (typeof basis === 'string' && basis.length >= 8 ? [basis] : []))
  assert.ok(said.length > 10)
  assert.deepEqual(said.filter((words) => scripts.some(({ code }) => code.includes(words))), [])
})

test('不列预载单子的几块，要用的脚本都在进场的清单里', () => {
  const html = out.output.find((item) => item.fileName === 'index.html'), page = html?.type === 'asset' ? String(html.source) : assert.fail('没有首页')
  const listed = (group: string): string[] => (new RegExp(`name="warm-${group}" content="([^"]*)"`).exec(page)?.[1] ?? '').split(' ').map((name) => name.slice(1))
  const entry = /<script type="module"[^>]* src="\/([^"]+)"/.exec(page)?.[1] ?? assert.fail('首页没有入口脚本'), home = closure(entry)
  for (const [group, paths] of [['metro', ['/src/app/metro.ts', '/src/app/city-load.ts']], ['drive', ['/src/app/drive.ts']]] as const) {
    const own = new Set([...listed(group), ...home])
    for (const path of paths) assert.deepEqual([...closure(at(path).fileName)].filter((file) => file !== at(path).fileName && !own.has(file)), [], path) // 自己那一块由 import 直接去要
  }
})

test('各城的网址表合成一份，每座城都打得开自己的那份', async () => {
  const doors = await import('../../src/line/city-tables.ts') as Readonly<Record<string, unknown>>
  assert.deepEqual(Object.keys(doors).sort(), CITIES.flatMap(({ id, open }) => (open ? [id] : [])).sort())
  const own = scripts.filter(({ code }) => /city\/tokyo\/manifest-/.test(code))
  assert.equal(own.length, 1)
  for (const { id, open } of CITIES) if (open) assert.match(own[0]?.code ?? '', new RegExp(`city/${id}/manifest-`))
})
