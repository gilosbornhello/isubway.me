import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, posix, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { defineConfig, type IndexHtmlTransformContext, type Plugin } from 'vite'
import { openLine, type AddedLine } from './src/line/added-lines.ts'
import { createShanghaiRoutes } from './src/line/shanghai-route.ts'
import { slimMarks, type MarkPack } from './src/line/stop-marks.ts'
import type { ShanghaiNetwork } from './src/line/shanghai-schema.ts'
import { TILE_M, tileKey } from './src/line/street-tiles-codec.ts'
import { START_REACH_M, tileFile, type StreetIndex } from './src/line/street-tiles-load.ts'
import { slimPacks, slimShaders } from './tools/slim-packs.ts'
import { slimThreePlugin } from './tools/slim-three.ts'
import { shortNames } from './tools/short-names.ts'
import { TIGHT_PACKS, tightData, tighten } from './tools/tight.ts'
import { together } from './tools/together.ts'

type Bundle = NonNullable<IndexHtmlTransformContext['bundle']>

/** 只有全网驾驶和车外城市用的纯资料：开门侧、车辆、开法、声音、街景、大桥、供电、站台形式、天气、地标、停站、换乘、练习，和署名、版本、来源哈希的清单。连同出处有几万字，不该算在脚本里 */
const PACKS: Readonly<Record<string, string>> = { 'metro-doors': '开门资料', 'metro-gates': '站台门资料', 'gate-gaps': '先不画的站台门', 'metro-fleets': '车辆资料', 'metro-cabs': '驾驶方式资料', 'metro-drive': '开法资料', 'track-round': '弯道资料', 'metro-limits': '限速资料', 'metro-sound': '声音资料', 'metro-traffic': '行车间隔资料', 'street-scenes': '街景资料', 'stop-marks': '停车点资料', 'minpu-bridge': '大桥资料', 'metro-power': '供电资料', 'metro-forms': '站台形式资料', 'metro-weather': '天气资料', 'city-sights': '地标资料', 'sight-shapes': '地标外形资料', dwell: '停站资料', 'metro-transfers': '换乘资料', 'metro-practice': '练习资料', 'metro-legs': '练习路段资料', manifest: '数据清单' }
/** 其中各城自己都有一份的。开别的城时用那座城的，上海这几份就不下载 */
const BY_CITY: readonly string[] = ['stop-marks', 'track-round', 'metro-doors', 'metro-gates', 'gate-gaps', 'metro-fleets', 'metro-cabs', 'metro-limits', 'metro-sound', 'metro-traffic', 'street-scenes', 'metro-power', 'metro-forms', 'city-sights', 'sight-shapes', 'metro-transfers']
/** 各城共用、只写在上海那份里的几个数：自动驾驶的开法、示意的行车间隔、街道的尺寸。模块一载入就要用，所以开别的城时直接编进脚本，上海那份仍不下载 */
const SHARED: Readonly<Record<string, string>> = { 'metro-cabs': 'play', 'metro-traffic': 'usual', 'street-scenes': 'street' }
/** 输出时另起名的：city- 开头的留给线网那份 city.json */
const OUT_NAMES: Readonly<Record<string, string>> = { 'city-sights': 'sights' }
/** 依据和说明只在仓库里留着，网页只带用得到的 */
const SLIMMED: Readonly<Record<string, (raw: Record<string, unknown>) => unknown>> = { 'stop-marks': (raw) => slimMarks(raw as unknown as MarkPack) } // 格式由 data:check 核对
const CITY_FACTS = fileURLToPath(new URL('src/line/city-facts.ts', import.meta.url))
const AGAIN = fileURLToPath(new URL('src/line/again.ts', import.meta.url))
const PREFIX = '\0json-pack:'

/** 生产构建时把它们原样输出成 JSON 文件，脚本运行到那里再读，文件名带内容哈希。开发和本地测试仍直接引用 */
function jsonPacks(): Plugin {
  const files = new Map<string, string>()
  return {
    name: 'itrain-json-packs', apply: 'build', enforce: 'pre',
    async resolveId(source, importer) {
      const name = /\/data\/(?:shanghai|dwell)\/([\w-]+)\.json$/.exec(source)?.[1]
      if (name === undefined || !Object.hasOwn(PACKS, name)) return null
      const found = await this.resolve(source, importer, { skipSelf: true })
      if (!found) return null
      files.set(name, found.id)
      return `${PREFIX}${name}.js`
    },
    load(id) {
      const name = id.startsWith(PREFIX) ? id.slice(PREFIX.length, -3) : '', file = files.get(name)
      if (file === undefined) return null
      // 断一下网不至于开不了，多试一次；还不行就说清楚缺哪一份。读回来的不是这一份，也当场说，不拿来画
      const raw = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>, [kind, version] = String(raw.schema).split('/'), slim = SLIMMED[name]
      const ref = this.emitFile({ type: 'asset', name: `${OUT_NAMES[name] ?? name}.json`, source: slim ? JSON.stringify(slim(raw)) : TIGHT_PACKS.includes(name) ? tighten(raw) : readFileSync(file) })
      const key = SHARED[name], shared = key === undefined ? 'null' : JSON.stringify({ [key]: raw[key] })
      const isNeeded = BY_CITY.includes(name) ? `cityId() === 'shanghai'` : ''
      return `${isNeeded && `import { cityId } from ${JSON.stringify(CITY_FACTS)}\n`}import { takeData } from ${JSON.stringify(AGAIN)}
const pack = () => takeData(import.meta.ROLLUP_FILE_URL_${ref}, '${PACKS[name] ?? name}没有读到（${name}.json）', (schema) => { const [kind, version] = schema.split('/'); return kind === '${kind}' && version === '${version}' })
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

/** 首页的短程表要编进脚本，马上就画。选段的依据和来源只在仓库里核对时用，网页不读，不带 */
export const ridesForPage = ({ rides, options }: { readonly rides: readonly object[]; readonly options: readonly object[] }): object => {
  const kept = (list: readonly object[]): object[] => list.map((own) => Object.fromEntries(Object.entries(own).filter(([key]) => key !== 'source' && key !== 'basis')))
  return { rides: kept(rides), options: kept(options) }
}
function lightRides(): Plugin {
  return {
    name: 'itrain-light-rides', apply: 'build', enforce: 'pre',
    transform: (code, id) => (id.endsWith('/data/shanghai/metro-rides.json') ? { code: JSON.stringify(ridesForPage(JSON.parse(code))), map: null } : null),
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

const WORKER = /-worker\.ts$/
/**
 * 后台线程的入口当作主构建里的一块输出，和主脚本用同一份代码。
 * 照默认的办法，每个后台线程各打一个自带全部代码的包，同样的程序要下载两遍，还占脚本的预算。
 */
function sharedWorkers(): Plugin {
  return {
    name: 'itrain-shared-workers', apply: 'build', enforce: 'pre',
    async transform(code, id) {
      const source = /new URL\('(\.\/[\w-]+-worker\.ts)', import\.meta\.url\)/.exec(code)
      if (!source?.[1]) return null
      const found = await this.resolve(source[1], id) ?? fail(source[1])
      const ref = this.emitFile({ type: 'chunk', id: found.id, name: posix.basename(source[1], '.ts'), preserveSignature: false })
      return { code: code.replace(source[0], `import.meta.ROLLUP_FILE_URL_${ref}`), map: null }
    },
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
/** 每趟短程起点四周要哪几格街道，写成「目录 名字 名字…」。点了那条线就能马上去要，不必等目录和线网读完再算 */
function rideTiles(bundle: Bundle): { readonly name: string; readonly content: string }[] {
  const read = (name: string): unknown => JSON.parse(readFileSync(new URL(`data/shanghai/${name}.json`, import.meta.url), 'utf8'))
  const folder = Object.keys(bundle).find((file) => /\/city\/shanghai\/streets\/index-[^/]*\.json$/.test(file))?.replace(/[^/]*$/, 'tiles/') ?? fail('上海的街道目录')
  // 市域机场线的交路不在线网包里，短程也从它的站出发
  const routes = createShanghaiRoutes(openLine(read('network') as ShanghaiNetwork, read('airport') as AddedLine)), { tiles } = read('streets/index') as StreetIndex, { rides, options } = read('metro-rides') as Record<'rides' | 'options', readonly { readonly id: string; readonly route: string; readonly from: string }[]>
  return [...rides, ...options].map(({ id, route, from }) => {
    const own = routes.route(route), { x, z } = own.poseAt(own.stop(from).m)
    const awayM = (i: number, j: number) => Math.hypot(Math.max(i * TILE_M - x, 0, x - (i + 1) * TILE_M), Math.max(j * TILE_M - z, 0, z - (j + 1) * TILE_M))
    return { name: `ride-${id}`, content: [`/${folder}`, ...tiles.filter(([i, j]) => awayM(i, j) <= START_REACH_M).map(([i, j, , hash]) => tileFile(tileKey(i, j), hash).replace(/^tiles\/|\.bin$/g, ''))].join(' ') }
  })
}
const SUM_CHARS = 12, LATER = 'later'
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
      const dataIn = (files: Iterable<string>): string[] => Object.keys(bundle).filter((name) => name.endsWith('.json') && bundle[name]?.type === 'asset' && [...files].some((file) => { const own = bundle[file]; return own?.type === 'chunk' && own.code.includes(name.replace(/^.*\//, '')) }))
      const home = closureOf(bundle, entry.fileName), workers = Object.values(bundle).flatMap((own) => (own.type === 'chunk' && WORKER.test(own.facadeModuleId ?? '') ? [own.fileName] : []))
      // 后台线程的入口不在静态引用里，另外数上
      const metro = [...new Set([chunkAt('/src/app/metro.ts').fileName, ...workers].flatMap((file) => [...closureOf(bundle, file)]))].filter((file) => !home.has(file))
      const stylesOf = (files: readonly string[]): string[] => files.flatMap((file) => { const own = bundle[file]; return own?.type === 'chunk' ? [...own.viteMetadata?.importedCss ?? []] : [] }), styles = stylesOf(metro)
      const meta = (name: string, content: string) => ({ tag: 'meta', attrs: { name: `warm-${name}`, content }, injectTo: 'head' as const }), list = (name: string, files: readonly string[]) => meta(name, files.map((file) => `/${file}`).join(' '))
      const contentOf = (file: string): string | Uint8Array => { const own = bundle[file]; return own?.type === 'chunk' ? own.code : own?.source ?? '' }
      // 有几个脚本在这以后还会被改，大小和哈希等写到盘上再填
      const listed = (name: string, files: readonly string[]) => [list(name, files), meta(`${name}-bytes`, LATER), meta(`${name}-sums`, LATER)]
      const all = [...metro, ...styles, ...dataIn(metro)]
      const driving = [...closureOf(bundle, chunkAt('/src/app/drive.ts').fileName)].filter((file) => !home.has(file)), drive = [...new Set([...driving, ...stylesOf(driving)])]
      const zippedOf = (file: string): number => gzipSync(contentOf(file), { level: 9 }).length
      return [
        ...dataIn([entry.fileName]).map((file) => ({ tag: 'link', attrs: { rel: 'preload', as: 'fetch', crossorigin: true, href: `/${file}` }, injectTo: 'head' as const })),
        ...listed('metro', all), meta('metro-kb', String(Math.round(all.reduce((sum, file) => sum + zippedOf(file), 0) / 1024))),
        ...rideTiles(bundle).map(({ name, content }) => ({ tag: 'meta', attrs: { name: `warm-${name}`, content }, injectTo: 'head' as const })),
        ...listed('drive', drive),
        list('atlas', dataIn(closureOf(bundle, chunkAt('/src/app/city-load.ts').fileName))),
      ]
    } },
    writeBundle({ dir = '' }, bundle) {
      if (!bundle['index.html']) return
      const path = join(dir, 'index.html'), html = readFileSync(path, 'utf8')
      const filesOf = (group: string): string[] => new RegExp(`name="warm-${group}" content="([^"]*)"`).exec(html)?.[1]?.split(' ') ?? fail(`${group} 的清单`)
      /** 和文件名同一个次序：解开后多大，内容 SHA-256 的开头几位 */
      const filled = (group: string, kind: string): string => filesOf(group).map((file) => { const content = readFileSync(join(dir, file)); return kind === 'bytes' ? content.length : createHash('sha256').update(content).digest('hex').slice(0, SUM_CHARS) }).join(' ')
      writeFileSync(path, html.replace(new RegExp(`name="warm-(\\w+)-(bytes|sums)" content="${LATER}"`, 'g'), (_all, group: string, kind: string) => `name="warm-${group}-${kind}" content="${filled(group, kind)}"`))
    },
  }
}
/** 桥墩的安排照次序记。存的根数和页面上的线网对不上就不构建，免得墩子套错、立到轨道中间。约 1 秒 */
function pierCount(): Plugin {
  return { name: 'itrain-pier-count', apply: 'build', buildStart() { execFileSync(process.execPath, ['--import', 'tsx', fileURLToPath(new URL('tools/piers.ts', import.meta.url)), '--count'], { stdio: ['ignore', 'ignore', 'inherit'] }) } }
}
/** 守着首页载入的那一小段，见 src/app/boot.ts。不是模块，别的脚本没到它也照样跑 */
function bootWatch(): Plugin {
  let ref = ''
  return {
    name: 'itrain-boot-watch', apply: 'build',
    buildStart() { ref = this.emitFile({ type: 'chunk', id: fileURLToPath(new URL('src/app/boot.ts', import.meta.url)), name: 'boot', preserveSignature: false }) },
    generateBundle(_options, bundle) {
      const own = bundle[this.getFileName(ref)]
      if (own?.type !== 'chunk' || own.imports.length > 0 || own.exports.length > 0) this.error('boot.ts 不能带别的脚本')
    },
    transformIndexHtml: { order: 'post', handler(_html, { bundle }) {
      const file = Object.values(bundle ?? {}).find((own) => own.type === 'chunk' && own.facadeModuleId?.endsWith('/src/app/boot.ts'))?.fileName
      return file === undefined ? [] : [{ tag: 'script', attrs: { src: `/${file}`, async: true }, injectTo: 'head-prepend' }]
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
/** 首页、全网、后台线程都要的几小段，合成一个文件，首页不多下载一次 */
const BASE = /\/src\/line\/(?:schema|hash|city-facts|again|tight|former-rules|joined-lines|added-lines|opened-city|shanghai-schema)\.ts$|vite\/preload-helper/

const SRC = fileURLToPath(new URL('src', import.meta.url))
const joined = together({ home: fileURLToPath(new URL('index.html', import.meta.url)), ride: join(SRC, 'app/metro.ts'), city: join(SRC, 'app/city-load.ts'), outside: join(SRC, 'world/exterior.ts'), drive: join(SRC, 'app/drive.ts'), workers: ['city-far', 'green'].map((name) => join(SRC, `world/${name}-worker.ts`)) })

/** 点了线，warm.ts 等这几块和它们引用的都到齐才往下走。图鉴和三站示范段搭城市时不等，从那里去的照旧列 */
const WARMED = /\/(?:metro|drive|city-load)-[\w-]+\.js$/
export default defineConfig({
  // 名字带 slim 的三个只为省脚本，去掉也照样能构建，见各自文件开头
  plugins: [pierCount(), tightData(fileURLToPath(new URL('.', import.meta.url))), jsonPacks(), lightRides(), slimPacks(SRC), sharedWorkers(), streetTiles(), lightShaders(), slimShaders(), slimThreePlugin(SRC), warmList(), bootWatch(), homeScreen(), joined.plugin, shortNames(`${SRC}/`, fileURLToPath(new URL('data', import.meta.url)))],
  // 端口被占就报错，不悄悄换端口，免得测到别的服务
  server: { host: '127.0.0.1', port: 5183, strictPort: true },
  preview: { host: '127.0.0.1', port: 4183, strictPort: true },
  // 小文件默认会内联成 data: 地址，会被内容安全策略拦下
  // 构建清单写明哪些脚本点开才载入，tools/budget.ts 靠它分开计
  build: {
    assetsInlineLimit: 0, manifest: true,
    // 预先载入要用到 document，后台线程里没有。warm.ts 照清单先全部要来的几块，再列一遍只是白占脚本，样式仍要列：它靠这份单子挂上
    modulePreload: { resolveDependencies: (file, needed, { hostId }) => (/-worker-/.test(hostId) ? [] : WARMED.test(file) && !/\/(?:atlas|drive)-/.test(hostId) ? needed.filter((own) => own.endsWith('.css')) : needed) },
    // 三站、全网、漫游都要用的操作界面合成一块，不然会碎成好几个小文件，名字还像是全网的
    rolldownOptions: { output: { assetFileNames: ({ originalFileNames: [from = ''] }) => `assets/${cityFolder(from)}[name]-[hash][extname]`, codeSplitting: { includeDependenciesRecursively: false, groups: [{ name: 'cab-common', test: CAB_COMMON }, { name: 'schema', test: BASE }, { name: joined.groupOf }] } } },
  },
})
