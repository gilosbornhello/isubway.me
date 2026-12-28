import ts from 'typescript'

// 着色器是写在脚本里的一大段文字，压缩工具不敢动。这里替它压：去掉空白和注释，去掉永远不会打开的开关里那些行。

/** 值是 true、false，或者化简以后剩下的条件 */
type Known = boolean | string
const TOKEN = /defined\s*\(\s*\w+\s*\)|defined\s+\w+|\|\||&&|!(?!=)|\(|\)|\w[^()&|!]*(?:!=[^()&|!]+)?/g

/** 开关和计数永远是 0 的那几个 */
export interface Off { readonly defines: ReadonlySet<string>; readonly counts: ReadonlySet<string> }

/** #if 后面的条件，把已经知道的代进去。看不懂就抛错，不猜 */
export function simplify(source: string, { defines, counts }: Off): Known {
  const tokens = (source.match(TOKEN) ?? []).map((token) => token.trim()).filter(Boolean)
  let i = 0
  const wrap = (known: string, isNeeded: boolean) => (isNeeded ? `( ${known} )` : known)
  const either = (): Known => {
    let left = both()
    while (tokens[i] === '||') { i++; const right = both(); left = left === true || right === true ? true : left === false ? right : right === false ? left : `${left} || ${right}` }
    return left
  }
  const both = (): Known => {
    let left = one()
    while (tokens[i] === '&&') {
      i++
      const right = one()
      left = left === false || right === false ? false : left === true ? right : right === true ? left : `${wrap(left, left.includes('||'))} && ${wrap(right, right.includes('||'))}`
    }
    return left
  }
  const one = (): Known => {
    const token = tokens[i++]
    if (token === '!') { const known = one(); return typeof known === 'boolean' ? !known : `! ${wrap(known, /[|&]/.test(known))}` }
    if (token === '(') {
      const known = either()
      if (tokens[i++] !== ')') throw new Error(`着色器的条件看不懂：${source}`)
      return typeof known === 'boolean' ? known : wrap(known, true)
    }
    if (token === undefined || token === ')' || token === '&&' || token === '||') throw new Error(`着色器的条件看不懂：${source}`)
    const define = /^defined\s*\(?\s*(\w+)/.exec(token)?.[1], count = /^(\w+)\s*>\s*0$/.exec(token)?.[1]
    return (define !== undefined && defines.has(define)) || (count !== undefined && counts.has(count)) ? false : token
  }
  const known = either()
  if (i !== tokens.length) throw new Error(`着色器的条件看不懂：${source}`)
  return known
}

interface Level { /** 外面几层都要的 */ readonly isKept: boolean; isLive: boolean; /** 前面已经有一支一定成立 */ isDone: boolean; /** 写出过 #if */ isOpen: boolean }

/** 去掉永远走不到的分支。#define 一类别的指令不动 */
export function prune(glsl: string, off: Off): string {
  const out: string[] = [], levels: Level[] = []
  for (const raw of glsl.split('\n')) {
    const line = raw.trim(), start = /^#(ifdef|ifndef|if)\b\s*(.*)$/.exec(line), other = /^#(elif|else)\b\s*(.*)$/.exec(line), top = levels.at(-1), isOn = !top || (top.isKept && top.isLive)
    if (start) {
      const [, kind, rest = ''] = start, known = simplify(kind === 'if' ? rest : `${kind === 'ifndef' ? '! ' : ''}defined( ${rest} )`, off), isOpen = isOn && typeof known === 'string'
      if (isOpen) out.push(kind === 'if' ? `#if ${known}` : line)
      levels.push({ isKept: isOn, isLive: known !== false, isDone: known === true, isOpen })
    } else if (other) {
      if (!top) throw new Error(`着色器里多出来一个 ${line}`)
      const known = other[1] === 'else' ? true : simplify(other[2] ?? '', off)
      top.isLive = !top.isDone && known !== false
      if (!top.isLive) continue
      if (known === true) top.isDone = true
      if (!top.isKept || (known === true && !top.isOpen)) continue
      out.push(known === true ? '#else' : top.isOpen ? `#elif ${known}` : `#if ${known}`)
      top.isOpen = true
    } else if (/^#endif\b/.test(line)) {
      if (!top) throw new Error('着色器里多出来一个 #endif')
      levels.pop()
      if (top.isKept && top.isOpen) out.push('#endif')
    } else if (isOn) out.push(raw)
  }
  if (levels.length > 0) throw new Error('着色器里少了 #endif')
  return out.join('\n')
}

/** 两个加号、减号中间的空格不能去，会变成自增、自减 */
const KEPT_SPACE = '\u0001'
const lineOf = (raw: string): string => {
  const line = raw.trim()
  // 引入别的段的一行，写法一个字不能变：three 照原样找
  if (line.startsWith('#include')) return line
  if (line.startsWith('#')) return line.replace(/\s*(\|\||&&)\s*/g, '$1').replace(/\( /g, '(').replace(/ \)/g, ')')
  return line.replace(/\/\/.*$/, '').replace(/([+\-])\s+(?=[+\-])/g, `$1${KEPT_SPACE}`).replace(/[ \t]+/g, ' ').replace(/ ?([=+\-*/<>(){}[\],;:?&|!]) ?/g, '$1').replaceAll(KEPT_SPACE, ' ').trim()
}
/** 去掉注释和用不着的空白。# 开头的行各占一行 */
export function tighten(glsl: string): string {
  let out = ''
  for (const line of glsl.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').map(lineOf).filter(Boolean)) {
    const isOwnLine = line.startsWith('#')
    if (out !== '' && !out.endsWith('\n') && (isOwnLine || !/[;{},]$/.test(out))) out += '\n'
    out += isOwnLine ? `${line}\n` : line
  }
  return glsl.endsWith('\n') || !out.endsWith('\n') ? out : out.slice(0, -1)
}

const IS_GLSL = /\b(?:void main|vec[234]|uniform|varying|float \w+ ?[=(;,)]|gl_\w+)\b/
/** 模板里夹在两个 ${} 中间的一截。拼起来以后两头挨着什么不知道，原来有空白就留一个 */
function tightenPiece(piece: string): string {
  const own = tighten(piece.trim())
  if (own === '') return piece.includes('\n') ? '\n' : piece === '' ? '' : ' '
  const before = /^\s*/.exec(piece)?.[0] ?? '', after = /\s*$/.exec(piece)?.[0] ?? ''
  const head = before === '' ? '' : before.includes('\n') || own.startsWith('#') ? '\n' : ' ', tail = after === '' ? '' : after.includes('\n') || /(?:^|\n)#[^\n]*$/.test(own) ? '\n' : ' '
  return head + own + tail
}
/** 0.5 写成 .5，2.0 写成 2.，是同一个数。前后得看得见是什么字符才动：模板拼接的地方挨着什么不知道 */
export const shortenNumbers = (glsl: string): string => glsl.replace(/(?<=[^\w.]\d*)(\d)\.0+(?=[^\w.])/g, '$1.').replace(/(?<=[^\w.])0\.(?=\d)/g, '.')
/** 源码里的着色器模板：只动模板里的文字，${} 里的程序不动。带反斜线的照原样，免得把转义弄坏；注释里夹着 ${} 的也照原样。压完的每一截再交给 finish */
export function tightenTemplates(code: string, finish: (piece: string) => string = (piece) => piece): string {
  const source = ts.createSourceFile('shader.ts', code, ts.ScriptTarget.Latest, true), cuts: { readonly from: number; readonly to: number; readonly text: string }[] = []
  const walk = (node: ts.Node): void => {
    if (ts.isTemplateExpression(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      const pieces = (ts.isTemplateExpression(node) ? [node.head, ...node.templateSpans.map(({ literal }) => literal)] : [node]).map((piece) => { const text = piece.getText(source), from = piece.getStart(source) + 1; return { from, text: text.slice(1, text.endsWith('${') ? -2 : -1) } })
      if (IS_GLSL.test(pieces.map(({ text }) => text).join(' ')) && !pieces.some(({ text }, i) => text.includes('\\') || (i + 1 < pieces.length && /\/\/[^\n]*$|\/\*(?![\s\S]*\*\/)/.test(text)))) for (const { from, text } of pieces) cuts.push({ from, to: from + text.length, text: finish(tightenPiece(text)) })
    }
    ts.forEachChild(node, walk)
  }
  walk(source)
  return cuts.sort((a, b) => b.from - a.from).reduce((out, { from, to, text }) => out.slice(0, from) + text + out.slice(to), code)
}
