import { block, panel } from './exterior-train.ts'
import { ticks } from './frame.ts'
import type { createMaglevKit } from './maglev-kit.ts'
import { finish } from './materials.ts'
import { useRailKit, type BeamSize } from './rail-kit.ts'
import { banded, lay, railFinish } from './rail-view.ts'
import { doorOf, layoutTrain, TRAIN } from './station.ts'
import { drawCap } from './track-mesh.ts'

/** 把公共的画法递给刚下载的磁浮分包，装好就能画。为什么不让它自己引用，见 maglev-kit.ts */
export const fitRailKit = (create: typeof createMaglevKit, size: BeamSize): void =>
  useRailKit(create(size, { block, panel, ticks, finish, banded, lay, railFinish, doorOf, layoutTrain, TRAIN, drawCap }))
