import { PAD_NAMES, type KeyAction } from './text.settings.zh.ts'
import { text } from './text.zh.ts'

// 提示里写的键跟着玩家走：改了键位写新的键，用触屏写按钮和拉杆，用手柄控制器写它的按钮。

export type InputSource = 'keys' | 'touch' | 'pad'
export type KeyTable = Readonly<Record<KeyAction, readonly string[]>>
export interface KeyWords {
  readonly source: InputSource
  /** 按钮上写的键名取第一个。触屏上都是空的 */
  readonly keys: KeyTable
  /** 改写一句提示。names 是现在按钮上的字 */
  say(words: string, names?: Readonly<Partial<Record<KeyAction, string>>>): string
}

/** 全网驾驶的提示里，键名是照默认键位写定的 */
const LETTERS: Readonly<Record<string, KeyAction>> = { W: 'traction', S: 'brake', X: 'neutral', Q: 'openLeft', E: 'openRight', R: 'close', F: 'creep', G: 'requestOverride' }
const ACTIONS = Object.keys(PAD_NAMES).concat('report') as KeyAction[] // 除了挑错，手柄上都有

/** 触屏上手柄是拉杆，不是按钮。先换整句，剩下的字母再换成按钮名 */
const LEVER_WORDS: readonly (readonly [RegExp, string])[] = [
  [/ · 按 Q 或 E/g, ''],
  [/点几下 W 松一点/g, '拉杆往上松一点'], [/按住 W ?|按住「(?:牵引|手柄向牵引)」/g, '上推拉杆'], [/按一两下「牵引」/g, '拉杆往上推一点'],
  [/按 X 收回牵引/g, '把拉杆放回中间'],
  [/按住「制动」拉到/g, '把拉杆拉到'], [/按住 S ?|按住「制动」/g, '下拉拉杆'], [/按 X 回零|点「回零」回零/g, '把拉杆放回中间'],
]

export function keyWords(source: InputSource, bindings: KeyTable): KeyWords {
  const keys = source === 'keys' ? bindings : Object.fromEntries(ACTIONS.map((action) => [action, source === 'pad' ? [PAD_NAMES[action] ?? []].flat() : []])) as unknown as KeyTable // 键就是全部动作
  const isDefault = source === 'keys' && Object.entries(LETTERS).every(([letter, action]) => action === 'requestOverride' || bindings[action][0] === `Key${letter}`) && bindings.requestOverride[0] === 'KeyG'
  return {
    source, keys,
    say(words, names = {}) {
      if (isDefault) return words
      const plain = source === 'touch' ? LEVER_WORDS.reduce((line, [from, to]) => line.replace(from, to), words) : words
      return plain.replace(/(按住|按|点几下|松开|或) ([WSXQERFG])(?![A-Za-z]) ?/g, (_, verb: string, letter: string) => {
        const action = LETTERS[letter] ?? 'neutral', code = keys[action][0]
        if (code === undefined) return `${verb === '按' ? '点' : verb}「${names[action] ?? text.metro.keys[action as keyof typeof text.metro.keys]}」`
        const name = text.hud.keyName(code)
        return /^[一-龥]/.test(name) ? `${verb}${name}` : `${verb} ${name} `
      }).replace(/ (?=[，。；])| $/g, '').replace(/(\S)· /g, '$1 · ')
    },
  }
}
