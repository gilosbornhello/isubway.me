import { writeFileSync } from 'node:fs'
import { driveTrip, toText, TRIP_NAMES, tripUrl, type Trip } from './trips.ts'

// 重新生成六份标准行程，并列出评分要用的原始数据。何时才能重新生成，见 README.md。

for (const name of TRIP_NAMES) {
  const trip = driveTrip(name)
  const text = toText(trip.replay)
  writeFileSync(tripUrl(name), text)
  console.log(`${name}：${trip.replay.finalHash} ${trip.events.at(-1)?.type} ${trip.replay.finalTick} 步，指令 ${trip.replay.commands.length} 条，文件 ${text.split('\n').length - 1} 行`)
  console.log(`  ${summary(trip)}`)
}

function summary({ events }: Trip): string {
  const counts = new Map<string, number>()
  let departedTick = 0
  const stops: string[] = []
  for (const event of events) {
    counts.set(event.type, (counts.get(event.type) ?? 0) + 1)
    if (event.type === 'departed') departedTick = event.tick
    if (event.type === 'arrived') stops.push(`第 ${event.station} 站 ${event.errorM.toFixed(3)} m、${((event.tick - departedTick) / 50).toFixed(2)} s、${event.decelAtStop.toFixed(3)} m/s²`)
  }
  return `${stops.join('；')}；${[...counts].map(([type, count]) => `${type}×${count}`).join(' ')}`
}
