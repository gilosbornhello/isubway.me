import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mayWarm } from '../../src/app/warm.ts'
import { isOtherBuild } from '../../src/ui/update.ts'

test('省流量或 2g 时不提前下载；没有这项资料的浏览器照常', () => {
  assert.equal(mayWarm({}), true)
  assert.equal(mayWarm({ connection: { saveData: false, effectiveType: '4g' } }), true)
  assert.equal(mayWarm({ connection: { effectiveType: '3g' } }), true)
  assert.equal(mayWarm({ connection: { saveData: true, effectiveType: '4g' } }), false)
  for (const effectiveType of ['2g', 'slow-2g']) assert.equal(mayWarm({ connection: { effectiveType } }), false)
})

test('首页里的入口脚本换了名字，才算换了版本', () => {
  const html = '<script type="module" src="/assets/index-AAAAAAAA.js"></script>'
  assert.equal(isOtherBuild(html, '/assets/index-AAAAAAAA.js'), false)
  assert.equal(isOtherBuild(html, '/assets/index-BBBBBBBB.js'), true)
  assert.equal(isOtherBuild(html, null), false)
  assert.equal(isOtherBuild('请先登录这个无线网络', '/assets/index-AAAAAAAA.js'), false)
})
