// 把生成好的地标资料写成人看的说明，免得手抄的表和数据对不上。
import type { Fact, Facts, HillFoot, Near, Sights, Unknown } from './city-sights-schema.ts'

const cell = (text: string) => text.replaceAll('|', '／')
const table = (head: readonly string[], rows: readonly (readonly string[])[]): string => [head, head.map(() => '---'), ...rows].map((row) => `| ${row.map(cell).join(' | ')} |`).join('\n')
function say(fact: Fact | Unknown): string {
  if (fact.value === 'unknown') return `没查到：${fact.why}`
  const { value, level, source, why, other = [] } = fact
  return `${value}，${level === 'public' ? `公开（${source ?? ''}）` : `**推定**：${why ?? ''}`}${other.map((own) => `；另作 ${own.value}（${own.source}${own.note ? `，${own.note}` : ''}）`).join('')}`
}
const far = (m: number) => (m < 1000 ? `${m} m` : `${(m / 1000).toFixed(1)} km`)
const near = ({ line, distanceM, openLine, openDistanceM, station, stationM }: Near) => `${line} ${far(distanceM)}；露天段最近 ${openLine} ${far(openDistanceM)}；${station}站 ${far(stationM)}`

export function describe(facts: Facts, { sights, bridges, hills, lakes, sources, streetsVersion }: Sights, bytes: number, feet: readonly HillFoot[]): string {
  const nameOf = (id: string) => hills.find((own) => own.id === id)?.name ?? id
  const used = feet.filter(({ survey }) => survey).map(({ id }) => nameOf(id)), apart = [...new Map(feet.flatMap(({ id, apart: marks }) => marks.map((own) => [own.osm, { ...own, id }] as const)).reverse()).values()].reverse().map(({ id, osm, m, gridM }) => `${nameOf(id)}附近的 ${osm}：写 ${m} m，高程数据同一处 ${gridM} m`)
  const surveyed = `${used.length > 0 ? `用上测高点的：${used.join('、')}。` : '没有一座用上测高点。'}半山腰的步道标高不算山脚。${apart.length > 0 ? `\n\n测高点和高程数据差过 15 m 的：\n\n${apart.map((line) => `- ${line}`).join('\n')}` : '圈上的测高点和高程数据都没有差过 15 m。'}`
  return `# ${facts.name}的地标、水面和山

登记在 \`city-sights.json\`，压缩后 ${(bytes / 1000).toFixed(1)} KB。这份说明和它一起生成，要改就改 \`source/sights.json\`，再跑：

\`\`\`sh
OSM_CACHE=<提取包所在目录> DEM_CACHE=<高程所在目录> node --import tsx tools/city-sights-foot.ts ${facts.city}  # 改了山才要
OSM_CACHE=<提取包所在目录> node --import tsx tools/city-sights.ts ${facts.city}
\`\`\`

**位置和外框取自 OpenStreetMap，高度、层数和年份逐项标了公开或推定。外形只有文字描述，不是实测。** 没有下载照片、图纸和模型，没有写商标和招牌字。

## 数据和署名

- **© OpenStreetMap contributors**，按 [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) 使用；\`city-sights.json\` 是派生数据库，同样按 ODbL 1.0 提供。用的是 \`streets/\` 同一天的提取包 \`${facts.extract.split('/').at(-1) ?? ''}\`。
${facts.notices ? `- 山脚海拔由 Copernicus GLO-90 高程推出，按它的许可照原句署名，画出来时署名页也要有：
${facts.notices.map((line) => `  > ${line}`).join('\n  >\n')}
` : ''}- 字段同上海那份，多出来的见 \`tools/city-sights-schema.ts\`。
- “离线路”是外框到轨道中线的水平距离，线路按 OpenStreetMap 的线路关系认。
- “看得见”是算出来的，全部是**推定**：站在露天站台上（高架眼高 12 m，地面 3 m），这一处上面三分之一不被 \`streets/\` 里的楼和下表的山挡住，而且看上去不小于千分之十二。街道数据没覆盖的地方有没有楼不知道，当作没有，所以远处的站会偏多。
- “让开的楼”是 \`streets/\` ${streetsVersion} 版里和外框重叠四成以上的楼，写作 格子/编号。街道重新生成后编号会变，要重跑这一步，用例会拦。

## 地标

${table(['地标', '最高处，m', '地上层数', '建成', '离线路', '看得见的露天站'], sights.map(({ name, parts, baseM, baseRiseM, floors, built, near: own, seenFrom }) => [name, `${parts.map((part) => `${part.name ? `${part.name} ` : ''}${say(part.topM)}`).join('<br>')}${baseM ? `<br>塔脚海拔 ${say(baseM)}；画的时候离地 ${baseRiseM ?? 0} m` : ''}`, say(floors), say(built), near(own), seenFrom.count === 0 ? '没有' : `${seenFrom.stations.join('、')}${seenFrom.count > seenFrom.stations.length ? ` 等 ${seenFrom.count} 座` : ''}`]))}

### 外形

${sights.map(({ name, look, shape }) => `- **${name}**：${look}。平面：${shape.plan}。往上：${shape.taper}。顶部：${shape.crown}。${shape.level === 'public' ? `（公开：${shape.source ?? ''}）` : `（推定：${shape.why ?? ''}）`}`).join('\n')}

### 外框和让开的楼

${table(['地标', 'OSM 编号', '宽 × 深，m', '让开的楼', '露天轨道穿过'], sights.map(({ name, parts, streets, overOpenTrack }) => [name, parts.map(({ osm }) => osm).join('<br>'), parts.map(({ wideM, deepM }) => `${wideM} × ${deepM}`).join('<br>'), streets.length > 0 ? streets.map(({ tile, id }) => `${tile}/${id}`).join('、') : '没有重叠的', overOpenTrack ? '是' : '']))}

## 桥

${table(['桥', '样子', '主跨，m', '塔高，m', '建成', 'OSM 编号', '离线路'], bridges.map(({ name, look, mainSpanM, topM, built, osm, near: own, towersWhy }) => [name, `${look}${towersWhy ? `。塔的位置是**推定**：${towersWhy}` : ''}`, say(mainSpanM), say(topM), say(built), osm, near(own)]))}

## 山

高程是海拔，介绍文字用它。游戏里的地是平的，所以画的高度减掉了山脚海拔。山脚海拔和山脚的大小都是推定：高程数据量的是地表面，树和楼会抬高，取的是一圈里偏低的一成；圈上有测高点的以测高点为准。

${surveyed}

${table(['山', '海拔，m', '山脚海拔，m', '画的高度，m', '山脚半径，m', 'OSM 编号', '离线路'], hills.map(({ name, topM, footM, riseM, radiusM, osm, near: own }) => [name, say(topM), String(footM.value), String(riseM), String(radiusM.value), osm, near(own)]))}

## 水面

${table(['水面', '类别', '面积，km²', 'OSM 编号'], lakes.map(({ name, kind, areaKm2, osm }) => [name, { sea: '海', river: '河', reservoir: '水库', lake: '湖' }[kind], String(areaKm2), osm]))}

## 说明

${facts.remarks.map((line) => `- ${line}`).join('\n')}

## 来源

${table(['代号', '出处', '版本日期', '看的日子', '许可'], Object.entries(sources).map(([key, { publisher, title, url, date, checked, licence }]) => [key, `${publisher}，[${title}](${url})`, date, checked, licence]))}
`
}
