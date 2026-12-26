import type { SimOptions } from '../core/index.ts'

// 设置页、触屏和换键之后的中文。

/** 与 src/input 的动作表同名 */
export type KeyAction = 'traction' | 'brake' | 'neutral' | 'emergency' | 'openLeft' | 'openRight' | 'close' | 'creep' | 'horn' | 'requestOverride' | 'releaseEmergency' | 'view' | 'report' | 'pause'

const NAMES: Readonly<Record<KeyAction, string>> = {
  traction: '手柄向牵引', brake: '手柄向制动', neutral: '手柄回零', emergency: '紧急制动（按住）', openLeft: '开左门', openRight: '开右门', close: '关门',
  creep: '慢速前行', horn: '汽笛', view: '换视角', pause: '暂停', report: '挑错', requestOverride: '授权开门；全网是辅助进站', releaseEmergency: '缓解紧急；全网是暂停',
}

export const settingsText = {
  open: '设置', title: '设置', done: '完成',
  sections: { drive: '开车', picture: '画面', sound: '声音', keys: '键位', others: '触屏和手柄控制器', data: '本机数据' },
  difficulty: '难度',
  difficultyNote: '三档的车和信号完全一样，只有提示和评分不同。在开着的这一趟不变，从头再开时换上。全网驾驶不分难度。',
  difficulties: { easy: '体验', driver: '正式司机', rules: '规章' } satisfies Record<SimOptions['difficulty'], string>,
  showTopBar: '显示顶栏', showNextCode: '提示前方限速', nextCodeNote: '规章档一直不提示。全网关掉后，限速牌只写当前限速，该减速时仍会提醒。',
  maxTrips: '每次最多开几趟', unlimited: '不限', trips: (count: number) => `${count} 趟`,
  maxTripsNote: '给家长用。开到终点或中途失败算一趟，正在开的不会被打断。重新打开网页后重新数。',
  shake: '镜头晃动', recenter: '松手后镜头自动回正', largeText: '大字号',
  keysNote: '点一个键，再按新的键来换。按 Esc 不换。每个动作最多两个键。',
  names: NAMES, addKey: '加一个', waiting: '按新的键…',
  change: (action: string, key: string) => `${action}，现在是 ${key}，点了换键`, add: (action: string) => `给${action}加一个键`,
  taken: (key: string, action: string) => `${key} 已经用在「${action}」，换一个键。`,
  unusable: (key: string) => `${key} 留给浏览器和换焦点用，换一个键。`,
  tabTaken: 'Tab 已经用来看资料条和换焦点，换一个键。',
  changed: (action: string, key: string) => `${action}改成 ${key} 了。`,
  resetKeys: '恢复默认键位', keysReset: '键位恢复默认了。',
  padNote: '手柄控制器：右扳机牵引，左扳机制动，A 回零，两个肩键一起按是紧急制动；十字键左右开门、下关门；Y 慢速前行，X 授权开门或辅助进站，B 缓解紧急，规章档也用它确认门关好；左摇杆按下鸣笛，右摇杆按下换视角，Start 暂停；照平时的方式开时，A 是主按钮，Back 接手或交还；十字键上在驾驶室里看资料条，在车外开关地标名。首页、选线页、漫游页和暂停页里用十字键选、A 确定。断开时会自动暂停。',
  touchNote: '触屏：右边拉杆上推牵引、下拉制动，中间吸在零位，松手停在原位。一根手指转头，两根手指缩放，能从驾驶室拉到全城。画面右上的「资料」点一下打开，再点收起。',
  resetHints: '再看一遍开车提示', hintsReset: '下次开始驾驶时，会重新提示。',
  clear: '清除本机数据', clearNote: '成绩、手册、点亮的站和没开完的交路都会删掉。设置、最佳回放、速度曲线、挑错记录和提示记录也会删掉，找不回来。正在开的这一趟也会结束。', clearCities: '所有城市的记录都会删掉。',
  clearSure: '确定全部删掉', clearCancel: '不删', clearFailed: '没有删掉，浏览器不让本页动存储。',
  notSaved: '这次改动已经生效，但没有存下来，刷新后会变回去。',
  limit: { title: '说好的趟数开完了', body: (count: number) => `这次一共开了 ${count} 趟。休息一下，看看远处。`, note: '每次最多开几趟，可以在设置里改。', close: '知道了' },
}

export const touchText = {
  deck: '触屏按钮', lever: { up: '牵引', middle: '惰行', down: '制动' },
  buttons: { openLeft: '左门', openRight: '右门', close: '关门', creep: '慢速前行', horn: '汽笛', requestOverride: '授权开门', releaseEmergency: '缓解紧急', emergency: '紧急制动' },
  emergencyNote: '按住',
  padLost: '手柄控制器断开了，车已经停住。手柄已回零，接好以后再继续。',
  rotate: { title: '请横过来', body: '横着拿才放得下驾驶台和拉杆。车已经停下来等你。', choosing: '横着拿才放得下线路和车站。' },
}

/** 手柄控制器上的叫法，代替键名写进提示 */
export const PAD_NAMES: Readonly<Partial<Record<KeyAction, string>>> = {
  traction: '右扳机', brake: '左扳机', neutral: '手柄 A', emergency: '双肩键', openLeft: '十字键左', openRight: '十字键右', close: '十字键下',
  creep: '手柄 Y', horn: '左摇杆', requestOverride: '手柄 X', releaseEmergency: '手柄 B', view: '右摇杆', pause: '手柄 Start',
}
