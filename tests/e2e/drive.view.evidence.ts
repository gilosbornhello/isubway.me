// 必须最先引用。drive.layout.ts 固定把截图写进 T08 的证据目录；衔接测试的图属于 T10，换到 T10 目录下，不碰旧证据。
// node --test 每个文件一个进程，不影响别的测试。

const root = process.env.OSSTACK_SCRATCH_ROOT
if (root && !root.includes('/evidence/T10')) process.env.OSSTACK_SCRATCH_ROOT = `${root}/itrain/evidence/T10/r1-steps`

export {}
