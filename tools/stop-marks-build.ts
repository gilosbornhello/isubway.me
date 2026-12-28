// 用法：node --import tsx tools/stop-marks-build.ts [--check | --table]
// 重建 data/shanghai/stop-marks.json；--check 只与仓库文件逐字节比对；--table 另外逐处打印。
import { readFileSync, writeFileSync } from 'node:fs'
import { buildMarks, MARKS_URL, marksText } from './stop-marks.ts'

const { pack, rows } = buildMarks(), text = marksText(pack)
if (process.argv.includes('--table')) for (const { key, station, m, seen: { gapM, lengthM }, mark } of rows) console.log([key, station, m, mark.aheadM, mark.level, mark.source, mark.way ?? '', mark.platformM?.join('~') ?? '', gapM?.toFixed(0) ?? '', lengthM, mark.note ?? ''].join('\t'))
else if (process.argv.includes('--check')) {
  if (readFileSync(MARKS_URL, 'utf8') !== text) throw new Error('stop-marks.json 与重建结果不同，请运行 stop-marks-build.ts')
  console.log('停车点资料重建逐字节一致')
} else {
  writeFileSync(MARKS_URL, text)
  console.log(`stop-marks.json ${Buffer.byteLength(text)} 字节，${rows.length} 处，挪了 ${rows.filter(({ mark }) => mark.aheadM > 0).length} 处`)
}
