import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, posix, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, type IndexHtmlTransformContext, type Plugin } from 'vite'
import { tileKey } from './src/line/street-tiles-codec.ts'
import { tileFile, type StreetIndex } from './src/line/street-tiles-load.ts'

type Bundle = NonNullable<IndexHtmlTransformContext['bundle']>

/** 只有全网驾驶和车外城市用的纯资料：开门侧、车辆、开法、声音、街景、大桥、供电、站台形式、天气、地标，和署名、版本、来源哈希的清单。连同出处有几万字，不该算在脚本里 */
const PACKS: Readonly<Record<string, string>> = { 'metro-doors': '开门资料', 'metro-fleets': '车辆资料', 'metro-cabs': '驾驶方式资料', 'metro-drive': '开法资料', 'metro-limits': '限速资料', 'metro-sound': '声音资料', 'metro-traffic': '行车间隔资料', 'street-scenes': '街景资料', 'minpu-bridge': '大桥资料', 'metro-power': '供电资料', 'metro-forms': '站台形式资料', 'metro-weather': '天气资料', 'city-sights': '地标资料', 'sight-shapes': '地标外形资料', manifest: '数据清单' }
/** 其中各城自己都有一份的。开别的城时用那座城的，上海这几份就不下载 */
const BY_CITY: readonly string[] = ['metro-doors', 'metro-fleets', 'metro-cabs', 'metro-limits', 'metro-sound', 'metro-traffic', 'street-scenes', 'metro-power', 'metro-forms', 'city-sights', 'sight-shapes']
/** 各城共用、只写在上海那份里的几个数：自动驾驶的开法、示意的行车间隔、街道的尺寸。模块一载入就要用，所以开别的城时直接编进脚本，上海那份仍不下载 */
const SHARED: Readonly<Record<string, string>> = { 'metro-cabs': 'play', 'metro-traffic': 'usual', 'street-scenes': 'street' }
/** 输出时另起名的：city- 开头的留给线网那份 city.json */
const OUT_NAMES: Readonly<Record<string, string>> = { 'city-sights': 'sights' }
const CITY_FACTS = fileURLToPath(new URL('src/line/city-facts.ts', import.meta.url))
const PREFIX = '\0json-pack:'

/** 生产构建时把它们原样输出成 JSON 文件，脚本运行到那里再读，文件名带内容哈希。开发和本地测试仍直接引用 */
function jsonPacks(): Plugin {
  const files = new Map<string, string>()
  return {
    name: 'itrain-json-packs', apply: 'build', enforce: 'pre',
    async resolveId(source, importer) {
      const name = /\/data\/shanghai\/([\w-]+)\.json$/.exec(source)?.[1]
      if (name === undefined || !Object.hasOwn(PACKS, name)) return null
      const found = await this.resolve(source, importer, { skipSelf: true })
      if (!found) return null
      files.set(name, found.id)
      return `${PREFIX}${name}.js`
    },
    load(id) {
      const name = id.startsWith(PREFIX) ? id.slice(PREFIX.length, -3) : '', file = files.get(name)
      if (file === undefined) return null
      const ref = this.emitFile({ type: 'asset', name: `${OUT_NAMES[name] ?? name}.json`, source: readFileSync(file) })
      // 断一下网不至于开不了，多试一次；还不行就说清楚缺哪一份。读回来的不是这一份，也当场说，不拿来画
      const raw = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>, [kind, version] = String(raw.schema).split('/')
      const key = SHARED[name], shared = key === undefined ? 'null' : JSON.stringify({ [key]: raw[key] })
      const isNeeded = BY_CITY.includes(name) ? `cityId() === 'shanghai'` : ''
      return `${isNeeded && `import { cityId } from ${JSON.stringify(CITY_FACTS)}\n`}const read = () => fetch(import.meta.ROLLUP_FILE_URL_${ref}).catch(() => null)
async function pack() {
  let answer = await read()
  if (!answer?.ok) answer = await read()
  if (!answer?.ok) throw new Error('${PACKS[name] ?? name}没有读到（${name}.json）')
  const data = await answer.json().catch(() => null), [kind, version] = String(data?.schema).split('/')
  if (kind !== '${kind}' || version !== '${version}') throw new Error('${PACKS[name] ?? name}内容不对（${name}.json）')
  return data
}
export default ${isNeeded && `!(${isNeeded}) ? ${shared} : `}await pack()`
    },
  }
}

/**
 * 一座城的数据输出到 assets/city/<城市>/，tools/budget.ts 照这个路径分城算体积。
 * 上海的街道以外几份资料早就放在 assets/ 下，不搬，体积算在公共部分，只会算严。
 */
const cityFolder = (from: string): string => {
  const [, city, rest] = /(?:^|\/)data\/([\w-]+)\/(.+)$/.exec(from) ?? []
  if (city === undefined || rest === undefined) return ''
  if (rest.startsWith('streets/')) return `city/${city}/streets/`
  return city !== 'shanghai' && ['pack.json', 'streets/index.json'].some((name) => existsSync(new URL(`data/${city}/${name}`, import.meta.url))) ? `city/${city}/` : ''
}

/** 用到哪座城的街道目录，就把它的格子一起输出到目录旁边的 tiles/，文件名带内容哈希。网址由程序照目录算，不编进脚本 */
export function streetTiles(): Plugin {
  return {
    name: 'itrain-street-tiles', apply: 'build',
    generateBundle(_options, bundle) {
      for (const own of Object.values(bundle)) {
        const from = own.type === 'asset' ? own.originalFileNames.find((name) => name.endsWith('/streets/index.json')) : undefined
        if (from === undefined) continue
        const index = resolve(this.environment.config.root, from), { tiles } = JSON.parse(readFileSync(index, 'utf8')) as StreetIndex
        for (const [i, j, , hash] of tiles) this.emitFile({ type: 'asset', fileName: posix.join(posix.dirname(own.fileName), tileFile(tileKey(i, j), hash)), source: readFileSync(join(dirname(index), 'tiles', `${tileKey(i, j)}.bin`)) })
      }
    },
  }
}

/** 着色器写在模板字符串里，压缩工具不敢动。整行的注释、分号后的注释和行首空白去掉，对脚本和着色器都没有影响。注释后面还有引号的不碰，可能是字符串的结尾 */
export const squeezeShaders = (code: string): string =>
  code.replace(/^[ \t]*(?:\/\/[^\n]*|\/\*\*[^\n]*\*\/[ \t]*)\n/gm, '').replace(/;[ \t]+\/\/[^\n`'"]*$/gm, ';').replace(/^[ \t]+/gm, '')
function lightShaders(): Plugin {
  return {
    name: 'itrain-light-shaders', apply: 'build', enforce: 'pre',
    transform: (code, id) => (/\/src\/world\/[\w-]+\.ts$/.test(id) ? { code: squeezeShaders(code), map: null } : null),
  }
}

/** 一个脚本和它静态引用的全部脚本 */
function closureOf(bundle: Bundle, file: string, found = new Set<string>()): Set<string> {
  const chunk = bundle[file]
  if (found.has(file) || chunk?.type !== 'chunk') return found
  found.add(file)
  for (const next of chunk.imports) closureOf(bundle, next, found)
  return found
}
/**
 * 开全网要的文件名写进 index.html，src/app/warm.ts 照着提前下载，不用一层等一层。
 * 首页自己要的两份资料直接写成 preload，和脚本同时下载。
 */
function warmList(): Plugin {
  return {
    name: 'itrain-warm-list', apply: 'build',
    transformIndexHtml: { order: 'post', handler(_html, { bundle, chunk: entry }) {
      if (!bundle || !entry) return
      const chunkAt = (path: string) => Object.values(bundle).find((own) => own.type === 'chunk' && own.facadeModuleId?.endsWith(path)) ?? fail(path)
      const dataIn = (files: Iterable<string>): string[] => Object.keys(bundle).filter((name) => name.endsWith('.json') && [...files].some((file) => { const own = bundle[file]; return own?.type === 'chunk' && own.code.includes(name.replace(/^.*\//, '')) }))
      const home = closureOf(bundle, entry.fileName), metro = [...closureOf(bundle, chunkAt('/src/app/metro.ts').fileName)].filter((file) => !home.has(file))
      const styles = metro.flatMap((file) => { const own = bundle[file]; return own?.type === 'chunk' ? [...own.viteMetadata?.importedCss ?? []] : [] })
      const list = (name: string, files: readonly string[]) => ({ tag: 'meta', attrs: { name: `warm-${name}`, content: files.map((file) => `/${file}`).join(' ') }, injectTo: 'head' as const })
      return [
        ...dataIn([entry.fileName]).map((file) => ({ tag: 'link', attrs: { rel: 'preload', as: 'fetch', crossorigin: true, href: `/${file}` }, injectTo: 'head' as const })),
        list('metro', [...metro, ...styles, ...dataIn(metro)]),
        list('atlas', dataIn(closureOf(bundle, chunkAt('/src/app/city-load.ts').fileName))),
      ]
    } },
  }
}
/** 加到主屏幕用的清单和图标。文件名要带内容哈希，发布时才能长期缓存，所以不放 public */
function homeScreen(): Plugin {
  const nameOf = (stem: string, ending: string, source: string | Buffer): string => `assets/${stem}-${createHash('sha256').update(source).digest('hex').slice(0, 8)}.${ending}`
  const icons = [{ size: 180, purpose: null }, { size: 192, purpose: 'any' }, { size: 512, purpose: 'any' }, { size: 512, purpose: 'maskable' }].map(({ size, purpose }) => {
    const stem = `icon-${purpose === 'maskable' ? 'mask-' : ''}${size}`, source = readFileSync(new URL(`src/styles/${stem}.png`, import.meta.url))
    return { size, purpose, source, fileName: nameOf(stem, 'png', source) }
  })
  const source = JSON.stringify({
    name: 'isubway.me', short_name: 'isubway.me', lang: 'zh-CN', start_url: '/', scope: '/', display: 'fullscreen', orientation: 'landscape', background_color: '#12191b', theme_color: '#12191b',
    icons: icons.filter(({ purpose }) => purpose !== null).map(({ size, purpose, fileName }) => ({ src: `/${fileName}`, sizes: `${size}x${size}`, type: 'image/png', purpose })),
  })
  const manifest = nameOf('app', 'webmanifest', source)
  return {
    name: 'itrain-home-screen', apply: 'build',
    generateBundle() {
      for (const icon of icons) this.emitFile({ type: 'asset', fileName: icon.fileName, source: icon.source })
      this.emitFile({ type: 'asset', fileName: manifest, source })
    },
    transformIndexHtml: () => [
      { tag: 'link', attrs: { rel: 'manifest', href: `/${manifest}` }, injectTo: 'head' },
      { tag: 'link', attrs: { rel: 'apple-touch-icon', href: `/${icons[0]?.fileName ?? ''}` }, injectTo: 'head' },
    ],
  }
}
const fail = (path: string): never => { throw new Error(`构建结果里没有 ${path}`) }

const CAB_COMMON = /\/src\/(?:app\/(?:metro-calls|city-input|city-guard)|ui\/(?:hud|pause|zoom)|world\/(?:zoom|city-frame))\.ts$/
/** 首页和全网都要的几小段，合成一个文件，首页不多下载一次 */
const BASE = /\/src\/line\/(?:schema|hash|city-facts)\.ts$/

export default defineConfig({
  plugins: [jsonPacks(), streetTiles(), lightShaders(), warmList(), homeScreen()],
  // 端口被占就报错，不悄悄换端口，免得测到别的服务
  server: { host: '127.0.0.1', port: 5183, strictPort: true },
  preview: { host: '127.0.0.1', port: 4183, strictPort: true },
  // 小文件默认会内联成 data: 地址，会被内容安全策略拦下
  // 构建清单写明哪些脚本点开才载入，tools/budget.ts 靠它分开计
  build: {
    assetsInlineLimit: 0, manifest: true,
    // 三站、全网、漫游都要用的操作界面合成一块，不然会碎成好几个小文件，名字还像是全网的
    rolldownOptions: { output: { assetFileNames: ({ originalFileNames: [from = ''] }) => `assets/${cityFolder(from)}[name]-[hash][extname]`, codeSplitting: { includeDependenciesRecursively: false, groups: [{ name: 'cab-common', test: CAB_COMMON }, { name: 'schema', test: BASE }] } } },
  },
})
