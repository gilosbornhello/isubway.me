import '../styles/metro-events.css'
import '../styles/practice.css'
import type { DrillId } from '../core/metro-drill.ts'
import { drillLeg, drillRides, dutyLines } from '../line/metro-practice.ts'
import { FAIR, type Weather } from '../line/metro-weather.ts'
import { openPractice, type PracticeChoice } from '../ui/practice.ts'
import { createDrillStore } from './drill-store.ts'
import { bestName, type MetroTask } from './metro-task.ts'

// 首页点进来的「练习和值守」。选好一样，交给全网驾驶那一页去开；开完回到这里，选过的还在。

const FIRST: PracticeChoice = { ...FAIR, busy: 'some', line: '1' }
let last = FIRST

export function openPracticePage(root: HTMLElement, { onTask, onShift, onExit }: { readonly onTask: (task: MetroTask) => void; readonly onShift: () => void; readonly onExit: () => void }): () => void {
  const store = createDrillStore(), rides = drillRides(), keep = (choice: PracticeChoice): void => { last = choice }
  const best = (id: DrillId, line: string, weather: Weather): number | null => store.best(bestName(id, line, weather))
  // 上海从 1 号线起；别的城没有 1 号线的练习时，从它自己的头一条起
  if (!rides.some(({ line }) => line === last.line)) last = { ...last, line: rides[0]?.line ?? last.line }
  return openPractice(root, {
    choice: last, lines: rides.map((ride) => ({ line: ride.line, name: ride.name, leg: drillLeg(ride) })), duty: dutyLines(),
    bestDrill: (id, { line, weather }) => best(id, line, weather), bestDuty: (line, { weather }) => store.best(bestName('duty', line, weather)),
  }, {
    onDrill(id, choice) { keep(choice); onTask({ kind: 'drill', id, line: choice.line, sky: { weather: choice.weather, hour: choice.hour } }) },
    onDuty(line, choice) { keep(choice); onTask({ kind: 'duty', line, busy: choice.busy, sky: { weather: choice.weather, hour: choice.hour } }) },
    onShift,
    onExit(choice) { keep(choice); onExit() },
  })
}
