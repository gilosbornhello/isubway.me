import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Tags } from '../../tools/street-pbf.ts'
import { publicNameOf } from '../../tools/street-names.ts'

test('车站、公园、学校、商场、博物馆、教堂、体育场写名字', () => {
  const open: Tags[] = [{ railway: 'station' }, { leisure: 'park' }, { amenity: 'school' }, { building: 'retail', shop: 'mall' }, { tourism: 'museum' }, { building: 'church' }, { leisure: 'stadium' }, { highway: 'bus_stop' }, { natural: 'water' }]
  for (const tags of open) assert.equal(publicNameOf({ ...tags, name: '甲' }), '甲', JSON.stringify(tags))
})

/** 学校、体育场、公交站 */
const mixed: readonly Tags[] = [{ amenity: 'college' }, { leisure: 'stadium' }, { highway: 'bus_stop' }]

test('其余单位不写名字，标着办公、工业、军用的也不写', () => {
  const inner: Tags[] = [{ building: 'yes' }, { building: 'office' }, { building: 'public' }, { amenity: 'hospital' }, { landuse: 'industrial' }, { landuse: 'commercial' }, { landuse: 'residential' }, { landuse: 'construction' }, { amenity: 'school', military: 'yes' }, { leisure: 'park', landuse: 'military' }, { tourism: 'museum', office: 'government' }]
  for (const tags of inner) assert.equal(publicNameOf({ ...tags, name: '甲' }), undefined, JSON.stringify(tags))
})

test('学校、体育场、公交站的名字带着单位性质的字，不写；博物馆和公园照写', () => {
  for (const name of ['某某警官学院', '某某研究所', '某某基地', 'НИИ', 'Военный институт', 'Академия', '某某党校', 'Police Academy']) for (const tags of mixed) assert.equal(publicNameOf({ ...tags, name }), undefined, name)
  assert.equal(publicNameOf({ tourism: 'museum', name: '军事博物馆' }), '军事博物馆')
  assert.equal(publicNameOf({ amenity: 'school', name: 'Школа синий кит' }), 'Школа синий кит', '名字里碰巧有这几个字母的不算')
})
