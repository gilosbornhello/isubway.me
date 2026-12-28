import { cityCount, cityLineWord, cityName, isShanghai, shortOf } from '../line/city-facts.ts'
import type { AdviceCode, Medal, ScoreItem, SimOptions } from '../core/index.ts'
import type { ReasonDetail } from '../core/score.ts'
import type { Structure } from '../line/shanghai-schema.ts'
import { lineCount, lineRides, rides } from '../line/metro-rides.ts'

// 界面上的全部中文。用普通短句，不夸大。

/** 界面上写的线路高低。mouth：资料写地下，画面里头上还敞着 */
export type ShownStructure = Structure | 'mouth' | 'exit' | 'cutting'
type Difficulty = SimOptions['difficulty']
/** 与本机存储报告的问题同形 */
export interface Problem { readonly area: 'settings' | 'runs' | 'best' | 'reports' | 'hints' | 'curves'; readonly reason: 'damaged' | 'full' | 'unavailable' }

const AREAS: Readonly<Record<Problem['area'], string>> = { settings: '设置', runs: '成绩', best: '最佳记录', reports: '挑错记录', hints: '提示记录', curves: '速度曲线' }

/** 停车误差，正为冲过。不到半厘米写 0.00，不带正负号 */
const signed = (m: number): string => {
  const size = Math.abs(m).toFixed(2)
  return Number(size) === 0 ? size : `${m < 0 ? '−' : '+'}${size}`
}

const minutes = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

const KEY_NAMES: Readonly<Record<string, string>> = { Space: '空格', Escape: 'Esc', Enter: '回车', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→' }

type GuideKey = 'traction' | 'neutral' | 'brake' | 'close' | 'creep' | 'emergency'

/** 驾驶中的提示。keyOf 给出现在绑的键名，没绑键时为 null，改说按钮名。hint 三句照 docs/01 第 6.3 节原文 */
function guideWith(keyOf: (action: GuideKey) => string | null) {
  /** 英文和符号两边空一格，中文键名不空 */
  const name = (action: GuideKey): string => {
    const key = keyOf(action)
    if (key === null) return `「${text.hud.keys[action]}」`
    return /^[一-龥]/.test(key) ? key : ` ${key} `
  }
  const press = (action: GuideKey): string => `${keyOf(action) === null ? '点' : '按'}${name(action)}`
  const hold = (action: GuideKey): string => `按住${name(action)}`
  const creeping = '慢速前行已接通，限速 20 km/h。'
  const taps = `按一两下${name('traction').trimEnd()}`
  return {
    hint: {
      closeDoors: `${press('close')}关门。`,
      start: `${hold('traction')}起动。红针是限速，黄针是你的速度。`,
      brake: `看到 350 米标，${hold('brake')}拉到约七成。`,
    },
    service: (isPushing: boolean) => `超速，正在自动制动。${isPushing ? `${press('neutral')}回零。` : ''}`,
    neutral: `车速已降下来。先${press('neutral')}回零，再${hold('traction')}牵引。`,
    emergencyMoving: '紧急制动，停稳前不能缓解。',
    emergencyPull: `紧急制动，已停稳。${hold('brake')}拉到全制动。`,
    emergencyRelease: `紧急制动，已停稳。松开${name('emergency')}，再点「缓解紧急」。`.replace(' ，', '，'),
    pushedOpen: `门没关好，车不会动。${press('close')}关门。`,
    pushedClosing: '门没关好，车不会动。等「门关好」灯亮。',
    confirm: '「门关好」灯亮了吗？看清楚后点「确认门关好」。',
    pushedUnconfirmed: '还没确认「门关好」，牵引不起作用。点「确认门关好」。',
    brakeNow: '现在拉到约七成。',
    doorsOpen: `门开着。${press('close')}关门。`,
    closing: '正在关门，等「门关好」灯亮。',
    closedEarly: '关门早了，会扣分。等「门关好」灯亮。',
    ready: `门关好了。${hold('traction')}起动。`,
    halted: `停在两站之间。${hold('traction')}继续开。`,
    shortPull: (m: number) => `停短 ${Math.abs(m).toFixed(2)} m，门打不开。${hold('brake')}拉到全制动，再${press('creep')}慢速前行。`,
    shortCreep: (m: number) => `停短 ${Math.abs(m).toFixed(2)} m。${press('creep')}慢速前行。`,
    creepNeutral: `${creeping}先${press('neutral')}回零，再${taps}。`,
    creepPush: `${creeping}${taps}，轻轻推动。`,
    creepMoving: `慢速前行，限速 20 km/h。快到停车线时${hold('brake')}停车。`,
    over: (m: number) => `停过 ${m.toFixed(2)} m。点「授权开门」，这站停准没有分。`,
    aligned: (m: number, isAutomatic: boolean) => `停准了，误差 ${signed(m)} m。${isAutomatic ? '正在开门。' : '可以开门。'}`,
    opening: '正在开门。',
    arrived: (station: string) => `${station}到了。`,
    dwell: (station: string, seconds: number) => `${station}到了。停站 ${seconds} 秒，「关门」亮了再${press('close')}。`.replace(' 。', '。'),
    canClose: `停站时间到了。${press('close')}关门。`,
    refused: {
      moving: '停稳后才能开门。',
      wrongSide: (side: 'left' | 'right') => `站台在${side === 'left' ? '左' : '右'}侧。`,
      short: '还没停准，门打不开。先慢速前行补一段。',
      over: '停过了，直接开不了门。点「授权开门」。',
      away: '这里没有站台，不能开门。',
      alreadyAligned: '已经停准，不用授权，直接开门。',
      closed: '门已关好，不能再开。',
    },
  }
}

const DESK_KEYS = ['traction', 'neutral', 'brake', 'openLeft', 'close', 'openRight', 'requestOverride', 'creep', 'releaseEmergency', 'emergency'] as const
type DeskKey = (typeof DESK_KEYS)[number]
function cabWith(keyOf: (action: DeskKey) => string | null) {
  const label = (action: DeskKey): string => [text.hud.keys[action], keyOf(action)].filter(Boolean).join(' ')
  const { lamps, detents } = text.hud
  return {
    keys: Object.fromEntries(DESK_KEYS.map((action) => [action, label(action)])) as Record<DeskKey, string>,
    lamps, detents, unit: 'km/h', limit: '限速', ahead: '前方', aheadLimit: 'm 限速', plate: '早期车载信号风格',
  }
}

/** 上海连磁浮和市域机场线一起数；别的城照自己的说法，北京连磁浮和有轨电车一起数 */
const linesOf = (): string => (isShanghai() ? lineCount() : cityCount(cityLineWord()))

export const text = {
  difficulty: {
    easy: { name: '体验', note: '停准后自动开门，结算给星' },
    driver: { name: '正式司机', note: '自己开门，按百分制结算' },
    rules: { name: '规章', note: '提示最少，只是游戏里更难的一档，不代表真实规章' },
  } satisfies Record<Difficulty, { name: string; note: string }>,
  medal: { gold: '金章', silver: '银章', bronze: '铜章' } satisfies Record<Medal, string>,
  noMedal: '未得奖章',
  points: (total: number) => `${total} 分`,
  stars: (medal: Medal | null) => {
    const count = medal === null ? 0 : { gold: 3, silver: 2, bronze: 1 }[medal]
    return '★'.repeat(count) + '☆'.repeat(3 - count)
  },
  starsLabel: (medal: Medal | null) => `${medal === null ? 0 : { gold: 3, silver: 2, bronze: 1 }[medal]} 颗星，共 3 颗`,

  start: {
    label: '开始页',
    route: (from: string, to: string) => `${from} → ${to}`,
    routeLabel: (stations: readonly string[], direction: string) => `线路图：${stations.join('、')}，${direction}`,
    distance: (m: number) => `${Math.round(m)} m`,
    north: '北',
    scale: (m: number) => `每格 ${m} m`,
    grade: { gold: '金线', silver: '银线', catalogue: '图鉴' },
    gradeNote: { gold: '坡度、限速、信号都有来源', silver: '走向和车站可靠，其余推定', catalogue: '只能看，不能开' },
    difficulty: '难度',
    last: '上次成绩',
    noLast: '还没有开过',
    begin: '开始驾驶',
    beginning: '正在进入…',
    data: '站序、里程、速度码档位来自公开资料。坡度、弯道半径、各段限速为推定。',
    distanceSource: (title: string) => `站距由公开里程相减，里程见「${title}」。`,
    map: (attribution: string) => `线形由地图数据拟合，© ${attribution}。`,
    /** 没有三站任务的城，页脚只说全网资料的底细 */
    cityData: (attribution: string) => `站序、里程和车辆来自公开资料，线路走向来自地图数据，${attribution}。限速按弯道半径推定，坡度没有查到，按平路开。`,
    safety: '这是游戏。现实中不要进入轨道和驾驶室。',
    sources: '资料来源',
  },
  /** 首页上全网的部分 */
  home: {
    get title() { return `${cityName()}轨道交通` },
    get lead() { return isShanghai() ? `${linesOf()}都能开，${lineRides().slice(rides().length).map(({ name }) => name).join('和')}也在内。` : `${linesOf()}，坐进驾驶室自己开。` },
    cities: { city: '城市 ', change: ' · 换城', label: (name: string) => `换城市，现在是${name}`, stamped: (count: number, of: number) => ` ${count}/${of}`, stampedLabel: (count: number, of: number) => `，${of} 条线盖了 ${count} 个章`, title: '选一座城', close: '关闭', rule: '城名后面的数，是开满了几条线：一条线从头到尾每一段都开过，就算一条，手册里盖一个章。分几次开也行。' }, cityMissing: '没有这座城市，先打开上海。',
    rides: '选一条线，马上发车',
    stamped: (count: number, of: number) => `右上角 ${count}/${of}：一条线每一段都开过才算一条，分几次开也行。`,
    hint: '每条线备了一小段，点一个就直接开。先指着看看从哪开到哪。',
    path: (stations: readonly string[]) => stations.join(' → '),
    km: (km: number) => `${km.toFixed(1)} km`,
    toward: (station: string, minutes: number | null = null) => `到${/^[\w]/.test(station) ? ' ' : ''}${station}${minutes === null ? '' : ` ${minutes} 分`}`,
    rideLabel: (name: string, stations: readonly string[], title: string) => `${name}，${stations.join('到')}，${title}`,
    /** 可选的一段，开得久 */
    option: (line: string) => `${line} 过江段`,
    minutes: (minutes: number) => `约 ${minutes} 分钟`,
    trial: '三站挑战 · 另有计分',
  },
  sources: {
    levels: '「公开」指有公开页面这样写，不等于运营方确认；「推定」是按同类数据或算法得出；「未知」就是还没查到。',
    train: '列车：参数参考 01A06 的 8 节 A 型车，制动参考同线车型。',
    offline: '网址只列出文字，本页不会连到外部。',
    caveat: (caveat: string, accessed: string) => `${caveat} · 核对于 ${accessed}`,
    close: '关闭',
  },

  hud: {
    label: '驾驶仪表',
    nextStation: '下一站',
    atStation: '停在',
    distance: '距离',
    error: '误差',
    clock: '时间',
    plan: '计划',
    none: '—',
    /** 50 米以内到分米，方便对停车点 */
    metres: (m: number) => `${Math.abs(m) < 50 ? m.toFixed(1).replace(/^-(?=0\.0$)/, '').replace('-', '−') : Math.round(m)} m`,
    errorM: (m: number) => `${signed(m)} m`,
    time: minutes,
    /** deltaS 为现在减计划，正为晚。到站后不再有「还有几秒」 */
    schedule: (clockS: number, deltaS: number, isRunning: boolean) => {
      if (isRunning && deltaS <= 0) return `${minutes(clockS - deltaS)} · 还有 ${Math.ceil(-deltaS)} 秒`
      const seconds = Math.round(Math.abs(deltaS))
      return seconds === 0 ? '正好' : `${deltaS > 0 ? '晚' : '早'} ${seconds} 秒`
    },
    lamps: { overspeed: '超速', aligned: '停准', locked: '门关好', braking: '制动' },
    gauge: '速度表：红针是限速，黄针是实际速度',
    code: (kmh: number) => `限速 ${kmh}`,
    next: (m: number, kmh: number) => `前方 ${Math.max(0, Math.round(m))} m 限速 ${kmh}`,
    handle: '手柄位置',
    detents: { traction: '全牵引', coast: '惰行', brake: '全制动' },
    percent: (percent: number) => {
      const whole = Math.round(percent)
      return `${whole > 0 ? '+' : whole < 0 ? '−' : ''}${Math.abs(whole)}%`
    },
    keys: {
      traction: '牵引', neutral: '回零', brake: '制动', openLeft: '左门', close: '关门', openRight: '右门',
      requestOverride: '授权开门', creep: '慢速前行', releaseEmergency: '缓解紧急', emergency: '紧急制动', pause: '暂停', view: '看左侧站台',
    },
    lookAhead: '看前方',
    leftRefused: { tooFast: '车速低于 5 km/h 才能看左侧站台。', noPlatform: '这里没有站台，进站停下后才能看左侧。', outside: '现在在车外看。先回驾驶室，再看左侧站台。' },
    stationNote: '车站装修是中性方案，不是实景。有没有站台门没有资料，这里不画。',
    confirm: '确认门关好',
    guide: guideWith,
    /** 由 KeyboardEvent.code 得出键帽上的字 */
    keyName: (code: string) => KEY_NAMES[code] ?? code.replace(/^(Key|Digit)/, ''),
    cab: {
      /** 印在三维台面上的字，形状与 src/world/cab.ts 的 CabWords 相同。keyOf 给键名，没绑键时为 null */
      words: cabWith,
      /** 读屏软件读的，画面上由表盘和指针表示 */
      speed: '实际速度',
      speedValue: (kmh: number) => `${kmh} km/h`,
      controls: '驾驶台按钮',
    },
  },

  zoom: {
    labels: { slider: '镜头远近', nearer: '拉近', farther: '拉远' },
    /** 滑杆停在哪里，给读屏软件 */
    place: (value: number) => (value < 0.03 ? '驾驶室' : value < 0.3 ? '列车' : value < 0.55 ? '街区' : value < 0.85 ? '市区' : `全${cityName()}`),
    get hint() { return `滚轮往后，看车外和${cityName()}` },
    get touchHint() { return `两指并拢，看车外和${cityName()}` },
    loading: (progress: number) => (progress > 0 ? `正在搭城市 ${Math.round(progress * 100)}%` : '正在读城市资料'),
    failed: '城市资料没有读到，再拉一次重试',
    home: '回驾驶室', whole: '看全城', flat: '等轴', reset: '复位角度',
    card: '行车读数',
    yourTrain: '你的列车',
    at: (station: string) => `停在 ${station}`,
    next: (station: string, distance: string) => `${station} ${distance}`,
    about: (m: number) => `约 ${m} m`,
    speed: (kmh: number) => `${kmh} km/h`,
    handle: (percent: string) => `手柄 ${percent}`,
    schematic: '沿途街景、埋深、桥墩、多数楼高和绿化为示意，地面是揭开给你看的。',
    get mouth() { return `顶上写“进洞口”“出洞口”的一截，资料写地下，画面里头上还敞着。洞口在哪里、有多深没有查到，是推定。${isShanghai() ? '写“路堑”的一截，资料写高架，画面里轨道在槽里，也是推定。' : ''}` },
    sources: '资料来源',
  },

  atlas: {
    pictureStuck: '画面没能恢复。请重新载入，再进来就好，这里没有要保存的东西。', reload: '重新载入',
    get title() { return `${cityName()}全网` },
    get entry() { return `${cityName()}全网` },
    get entryNote() { return `${linesOf()}，${isShanghai() ? '能看也能开' : '坐车看'}` },
    exit: '回开始页',
    choose: '选线和站',
    /** 小屏上收起来的两块 */
    openLines: '选线', openMore: '更多',
    get legend() { return isShanghai() ? `${linesOf()}都能漫游，也都能自己开。带黄点的另有三站挑战。` : `${cityCount()}都能漫游。` },
    /** 磁浮的画法选了才下载 */
    kitFailed: '磁浮线的画面没有读到，请再选一次。',
    /** 小方块上的字：几号线只写数字 */
    /** 有自己名字的支线只写支线名：14 号线知识城支线是“知识城支线” */
    short: (id: string, name: string) => shortOf(id) ?? (/^\d+$/.test(id) ? id : /^\d+ 号线(.{2,}支线)$/.exec(name)?.[1] ?? name.replace(/^市域/, '').replace('线', '')),
    drivableLine: (name: string) => `${name}，另有三站挑战`,
    /** 上海：一个键坐进首页那一格的同一趟车 */
    toCab: '进驾驶室开这条线', toCabLabel: (line: string) => `进驾驶室开这条线，${line}`,
    cabTrip: (from: string, to: string) => `从${from}开到${to}。`, canDrive: '下面是三站挑战，另有计分。',
    roamOnly: '这里只看不开。想自己开，到全网驾驶选这条线。',
    /** 直接到全网驾驶，选好正在看的这条交路 */
    toMetro: '开这条线', toMetroLabel: (line: string) => `开这条线，到全网驾驶开${line}`,
    drive: '去开徐家汇 → 常熟路',
    direction: '方向和分支',
    routeName: (loop: 'inner' | 'outer' | null, from: string, to: string) => (loop ? { inner: '内圈', outer: '外圈' }[loop] : `${from} → ${to}`),
    ride: '漫游',
    progress: '走了多少',
    play: '播放', pause: '暂停', previous: '上一站', following: '下一站',
    rate: (rate: number) => `${rate} 倍`,
    at: (station: string) => `停在 ${station}`,
    next: (station: string) => `下一站 ${station}`,
    then: (station: string, distance: string) => `下一站 ${station}，${distance}`,
    last: '终点，接着往回走',
    metres: (m: number) => `${m} m`,
    kilometres: (km: number) => `${km.toFixed(1)} km`,
    speed: (kmh: number) => `漫游车速 ${kmh} km/h`,
    structure: { underground: '地下', elevated: '高架', surface: '地面', unknown: '高低不明', mouth: '进洞口', exit: '出洞口', cutting: '路堑' } satisfies Record<ShownStructure, string>,
    transfer: '可换 ',
    transferTo: (name: string) => `换到${name}`,
    /** 站名不同的换乘，把那边叫什么、要不要出站说清楚 */
    transferVia: (name: string, station: string, isOutside: boolean) => `${name}（${isOutside ? '出站到' : ''}${station}）`,
    looks: { whole: '全网', area: '看街区', train: '回到车头', front: '车头前方' },
    alone: '只看这条线',
    train: '漫游列车',
    /** 三维画面里站台牌子上的字 */
    board: { toward: (station: string) => `往 ${station}`, loop: { inner: '内圈', outer: '外圈' }, last: '本方向终点', note: '示意站台', sideUnknown: '站台位置未知' },
    loading: (progress: number) => (progress > 0 ? `正在搭${cityName()} ${Math.round(progress * 100)}%` : '正在读全网资料'),
    fetching: (share: number) => (share >= 1 ? '下载好了，正在准备' : share > 0 ? `正在下载驾驶程序和城市资料 ${Math.floor(share * 100)}%` : '正在下载驾驶程序和城市资料'),
    /** 等得久了、停住了。total 是一共约多少 KB，不知道是 0 */
    slow: (share: number, total: number, isStuck: boolean) => `${isStuck ? '网络停住了，正在等它恢复' : '网络较慢，还在下载'} ${Math.floor(share * 100)}%${total > 0 ? `，约 ${Math.round(share * total)} / ${total} KB` : ''}`,
    broken: '全网资料没有读到。网络断了，正在自动再试，也可以现在就再读一次。',
    failed: '全网资料没有读到。试了几次都不行，请检查网络。下好的会留着，再读一次只补剩下的。',
    retry: '再读一次',
  },

  metro: {
    title: '全网驾驶',
    entry: '全网驾驶',
    entryNote: '任选线路、方向和起讫站',
    /** 上海以外的城，选线页上每条线都说 */
    cityBasis: '坡度没有查到，按平路开。限速按弯道半径推定。司机台是示意，不是这批车的样子。',
    viewOnly: (reason: string) => `先只能看：${reason}`,
    exit: '返回首页',
    /** 首页和链接指定的短程 */
    ride: {
      title: ({ name, stations }: { readonly name: string; readonly stations: readonly string[] }) => `${name} ${stations[0] ?? ''} → ${stations.at(-1) ?? ''}`,
      keysLabel: '先记住这几个键',
      keys: [['R', '关门'], ['W', '起步'], ['C', '看车外'], ['0', '回驾驶室'], ['G', '开关辅助进站'], ['Esc', '暂停']],
    },
    choose: '选线、方向和站',
    lines: '线路', direction: '方向和分支', stations: '车站',
    picking: { from: '点站名选起点', to: '点站名选终点' },
    from: '起点', to: '终点', fromTo: '起点和终点',
    summary: (stops: number, km: number) => `要停 ${stops} 站，${km.toFixed(1)} km`,
    lap: '绕一圈回来',
    assist: '辅助进站', assistNote: '快到站时帮你刹车。开着车也能按 G 开关',
    begin: '开这趟车',
    note: '每条线配一种代表列车，停准和开关门的规则各线相同。车速上限不是哪一段的限速；各线真实的限速、坡度和信号没有资料。',
    /** 磁浮：现在的最高速有公开资料 */
    glideNote: '按公开资料配一种代表列车，停准和开关门的规则和别的线相同。车的设计最高速不是限速；现在的最高速是公开的，弯道限速是推定，坡度和信号没有资料。',
    /** 市域机场线：限速大多有来源 */
    suburbanNote: '按公开资料配一种代表列车，停准和开关门的规则和别的线相同。最高速、站台区和侧线的限速有公开资料，弯道的是推定。坡度没有资料。',
    /** 供电方式几份资料对不上时，选线页和资料条都写这一句 */
    power: {
      doubt: ({ papers, areAssessments, drawn }: { readonly papers: number; readonly areAssessments: boolean; readonly drawn: 'catenary' | 'third-rail' | 'guide-rail' }) => `供电方式未知：${['零', '一', '两', '三', '四', '五'][papers] ?? papers}份${areAssessments ? '环评' : '资料'}说法不一，画面按${{ catenary: '架空接触网', 'third-rail': '接触轨', 'guide-rail': '导向梁供电轨' }[drawn]}示意`,
      /** 画法里没有逐处资料的部分。导向轨没有这样的话 */
      parts: { catenary: { name: '接触网', says: '支柱间距和悬挂都是示意' }, 'third-rail': { name: '第三轨', says: '在哪一侧、在哪里断开都是示意' } },
      /** 有供电轨，但不是走行轨旁边那一种 */
      undrawn: { name: '供电轨', says: '在这条线上还没有画' },
      /** 磁浮 */
      inBeam: '没有接触网，也没有第三轨：推着车走的线圈在导轨梁两边，由地面供电',
    },
    /** 站台门，选线页上的一句 */
    gates: {
      name: '站台门', counts: { high: (n: number) => `${n} 站是高的`, half: (n: number) => `${n} 站是半高的`, none: (n: number) => `${n} 站没有装`, unknown: (n: number) => `${n} 站没有查到` },
      basis: '公开，二手', firstBasis: '公开，一手', drawn: '样子是示意，车停得够准才会开；比列车长的一段是固定玻璃，推定', absent: '还没有登记资料，没有画',
      bare: '站台门：这一侧的门还没画', bareCount: (n: number) => `这一趟有 ${n} 站，这一侧的门还没画：站台在弯道上，照现在的样子摆会碰到车。这几站按没有站台门的规则开，哪几站见“开门依据”。`,
    },
    doors: {
      choose: '自己选开门侧', chooseNote: '左边按 Q，右边按 E。不选就一键开对',
      opens: { left: '开左门', right: '开右门', both: '两侧都开' }, key: { left: '按 Q', right: '按 E' }, eitherKey: '按 Q 或 E',
      marks: { left: '左门', right: '右门', both: '两侧', unknown: '未知' }, unknownShort: '开门侧未知',
      unknown: (why: string) => `开门侧未知（${why}）`, bothDrawn: '两边站台都是示意',
      doubts: { variable: '看停哪个站台', unstated: '站表没写', conflict: '几份资料对不上', absent: '没有登记' },
      nextStop: (side: string) => `下一站${side}`,
      tally: (left: number, right: number, both: number) => ([[left, '开左门'], [right, '开右门'], [both, '两侧都开']] as const).filter(([count]) => count > 0).map(([count, side]) => `${count} 站${side}`).join('，'),
      tallyUnknown: (count: number) => `${count} 站没有说清，两个键都能开`,
      cited: (publisher: string, isSecondHand: boolean) => `依据${/^\w/.test(publisher) ? ' ' : ''}${publisher}${isSecondHand ? '（二手）' : ''}`,
      single: '只有这一个来源', basis: '开门依据', basisTitle: (line: string) => `${line}：各站开门侧`,
      caveat: '左右按行车方向。左右来自维基百科的站表，不是运营方确认，遇到临时调整会不同。站台号和开哪侧门是两回事，除标推定的以外，不互相推。',
      levels: { public: '公开', inferred: '推定', unknown: '未知' },
      source: (numbers: string) => `来源 ${numbers}`, platform: (value: string, number: number) => `${value} 号站台，来源 ${number}`,
      sources: '来源', scope: (scope: string) => `适用范围：${scope}`,
    },
    styles: {
      open: '车站造型依据', title: (line: string) => `${line}：车站造型`,
      caveat: '站台、站厅、站棚和站楼都是示意，不是实测。照公开资料联想的只取大样子，尺寸、颜色和数量是推定；资料说的是站厅、出入口或站外的，不当作站台原貌，也没有照画原来的作品。',
      people: '站台上的人是虚构的，人数、站位和走法都是推定。他们只在画面里，不影响停站时间和成绩。',
      inferred: '推定', own: '自拟', cite: (limit: string, number: number) => `${limit}；来源 ${number}`,
      rest: (count: number) => (count > 0 ? `${count} 站没有找到造型资料，按站名固定挑一种普通样子，每次来都一样。` : '这一趟每座站都登记过。'),
      bothSides: (names: string, isIsland: boolean) => `${names}：开门侧未知，两边站台都是示意。${isIsland ? '资料写的是岛式，和画面对不上。' : ''}`,
      sources: '来源', scope: (scope: string) => `适用范围：${scope}`,
    },
    fleet: {
      size: ({ lengthM, widthM, doorsPerCar, topKmh }: { readonly lengthM: number; readonly widthM: number; readonly doorsPerCar: number; readonly topKmh: number }, nowKmh?: number) => `全长 ${lengthM} m，宽 ${widthM} m，每节每侧${Number.isInteger(doorsPerCar) ? '' : '平均'} ${doorsPerCar} 个门，${nowKmh ? `现在最高 ${nowKmh} km/h，车的设计最高 ${topKmh}` : `上限 ${topKmh} km/h`}`,
      driverless: '平时全自动运行，这里让你手动开',
      inferred: (names: string) => `推定：${names}`, allPublic: '这几项都有公开资料',
      basis: '车辆依据', basisTitle: (line: string, fleet: string) => `${line}：${fleet}`,
      caveat: '这是从某个工程或某批车里挑的一个代表，不表示这条线现在只有这种车。车速上限是车型或工程指标，不是哪一段的限速。',
      facts: { type: '车型', cars: '节数', lengthM: '全长', widthM: '车宽', doorsPerCar: '车门', topKmh: '车速上限', nowKmh: '现在最高', heightM: '车高', startAccelMs2: '起步加速', fullForceToKmh: '满力到', serviceBrakeMs2: '常用制动', emergencyBrakeMs2: '紧急制动', automation: '自动运行' },
      value: (name: string, value: string | number): string => {
        if (name === 'type') return ({ APM: '胶轮导向小车', L: '直线电机车', LRV: '有轨电车', maglev: '磁浮车', CCD: '市域 C 型' } as Readonly<Record<string, string>>)[value] ?? `${value} 型`
        if (name === 'automation') return `${value === 'GoA3' ? '全自动但有人值守' : '全自动'}（${value}），手动开是游戏设定`
        if (name === 'cars') return `${value} 节`
        if (name === 'doorsPerCar') return `每节每侧${Number.isInteger(value) ? '' : '平均'} ${value} 个`
        return `${value} ${name.endsWith('Kmh') ? 'km/h' : name.endsWith('Ms2') ? 'm/s²' : 'm'}`
      },
      levels: { public: '公开', inferred: '推定' },
      cite: (note: string, source: string) => `${note}${note && !/[。；]$/.test(note) ? '。' : ''}来源 ${source}`,
      stops: (count: number) => `停 ${count} 站`, service: '开法', sources: '来源', scope: (scope: string) => `适用范围：${scope}`,
      whole: '全程', run: ({ name, when }: { readonly name: string; readonly when: string }) => `${name}（${when}）`,
      runNote: ({ when, note }: { readonly when: string; readonly note: string }) => `小交路，平时${when}开，别的时候也能选。${note}`,
      pass: '通过', manual: '手动体验 · 虚拟驾驶台',
      passing: (station: string, distance: string, more: number) => `前方通过 ${station}（不停），还有 ${distance}${more > 0 ? `；之后还通过 ${more} 站` : ''}`,
      passedAll: '前面没有要通过的站了，下一站就停',
    },
    /** 三维站牌上多写的几样。换乘点只说附近，不说站内走得通 */
    board: { platform: (value: string) => `${value} 号站台`, nearby: '附近可换', sameLevel: '同层换乘' },
    toward: (station: string) => `往 ${station}`,
    loop: { inner: '内圈', outer: '外圈' },
    next: '下一站', at: '停在', previous: (station: string) => `上一站 ${station}`, then: (station: string) => `再下一站 ${station}`, last: '本趟终点',
    distance: (m: number) => (Math.abs(m) < 50 ? `${m < 0 ? '−' : ''}${Math.abs(m).toFixed(1)} m` : Math.abs(m) < 1000 ? `${m < 0 ? '−' : ''}${Math.round(Math.abs(m))} m` : `${(m / 1000).toFixed(2)} km`),
    count: (done: number, all: number) => `第 ${done} / ${all} 站`,
    progress: '这一趟走了多少',
    /** 看得见街的地方写明街是示意 */
    structure: { underground: '地下', elevated: '高架 · 沿途街景示意', surface: '地面 · 沿途街景示意', unknown: '高低不明', mouth: '进洞口', exit: '出洞口', cutting: '路堑' } satisfies Record<ShownStructure, string>,
    speed: (kmh: number) => `${kmh} km/h`,
    handle: (percent: string) => `手柄 ${percent}`,
    keys: { openLeft: '开门', openRight: '开门', close: '关门', requestOverride: '辅助进站', creep: '慢速对位', releaseEmergency: '暂停', traction: '牵引', neutral: '惰行', brake: '制动', emergency: '紧急制动' },
    /** 自己选开门侧时，两个开门键改写成这样 */
    sideKeys: { openLeft: '左门', openRight: '右门' },
    lamps: { overspeed: '该刹车', aligned: '停准', locked: '门关好', braking: '制动' },
    limit: '上限', ahead: '离站', aheadLimit: '最快', plate: '示意驾驶台', virtualPlate: '虚拟台 手动体验',
    lookOut: '看车外', lookIn: '回驾驶室', pause: '暂停',
    looks: { train: '跟车', area: '看街区', whole: '看全城' },
    train: '你的列车',
    say: {
      emergency: '紧急制动，等车停稳。',
      endBrake: '终点快冲过了，自动紧急制动。',
      neutral: '先按 X 回零，再按住 W 起动。',
      boarding: (station: string, seconds: number) => `${station}到了，乘客上下车，还要 ${seconds} 秒。`,
      close: '按 R 关门。',
      /** 按时刻表开，还没到点 */
      wait: (seconds: number) => `上下客好了。还有 ${seconds} 秒发车，到时会提示关门。`,
      early: (seconds: number) => `门关好了。还有 ${seconds} 秒发车，先等一等。`,
      enough: '够快了。按 X 收回牵引，滑过去正好准点。',
      slower: (kmh: number) => `早了一点。点几下 S，慢到 ${kmh} km/h 左右就准点。`,
      pace: (kmh: number) => `开到 ${kmh} km/h 左右就准点。`,
      pushedOpen: '门没关好，车不会动。先按 X 回零，再按 R 关门。',
      opening: '正在开门。', closing: '正在关门，等「门关好」灯亮。',
      open: '停准了。按 Q 开门。',
      openEasy: { left: '停准了，站台在左边。按 Q 开门。', right: '停准了，站台在右边。按 E 开门。', both: '停准了，两边都是站台。按 Q 开两侧的门。', unknown: '停准了。开门侧没有资料，按 Q 开门。' },
      openChosen: { left: '停准了，站台在左边。按 Q 开左门。', right: '停准了，站台在右边。按 E 开右门。', both: '停准了，两边都是站台。按 Q 或 E，两侧一起开。', unknown: '停准了。开门侧没有资料，按 Q 或 E 都行。' },
      /** 刚关好门、还没开走又按开门 */
      justClosed: '这一站的门已经关好，不能再开。',
      wrongSide: { left: '这边没有站台，门没开。站台在左边，按 Q 开左门。', right: '这边没有站台，门没开。站台在右边，按 E 开右门。', both: '两边都是站台，按 Q 或 E 都行。' },
      short: (m: number) => `离停车点还有 ${m.toFixed(1)} m。按住 F 慢速往前对位。`,
      over: (m: number) => `停过了 ${m.toFixed(1)} m。按住 F 慢慢退回来。`,
      /** 车门能开，站台门对不上。按住 F 慢慢挪；不挪也能开关车门接着走 */
      gateOff: (m: number) => `${m > 0 ? '离站台门还差' : '超过站台门'} ${Math.abs(m).toFixed(1)} m。按住 F 慢慢对准，再开门。`,
      gateShut: '站台门没对准，没有打开，乘客上不来。按 R 关门就能开走。',
      creepNeutral: '先按 X 回零，再按住 F 对位。',
      creeping: '正在对位，到了会自己停。松开 F 也会停。',
      ready: '门关好了。按住 W 起动。',
      halted: '停在两站之间。按住 W 接着开。',
      assisting: '辅助进站正在刹车。',
      brake: (percent: number) => `该刹车了。按住 S，拉到约 −${percent}%。`,
      /** 已经在刹，还差一点。不说“该刹车了”，那像是刹晚了 */
      more: (percent: number) => `再拉一点，拉到约 −${percent}%，停前再松。`,
      hold: '刹得正好，稳住。',
      ease: '刹得有点多。点几下 W 松一点。',
      soft: (percent: number) => `快停了。按住 W，松到约 −${percent}%。`,
      passed: '过了停车点。停下后按住 F 能退回来，也可以接着开下一站。',
      push: '按住 W 加速。',
      /** leftM 是还要走多远才到那里，跟着变，路上才看得出在往前 */
      plan: (m: number, leftM: number) => `照现在的车速，离站约 ${m} m 开始刹车${leftM >= 100 ? `，再走 ${leftM >= 1000 ? `${(Math.floor(leftM / 500) / 2).toFixed(1)} km` : `${Math.floor(leftM / 100) * 100} m`}` : ''}。`,
      /** 推着的时候车速一直在变，不说从哪里开始刹 */
      gaining: '正在加速。车速够了按 X 收回牵引，让车自己滑。',
      /** 磁浮松了手柄慢得快，离站还远要推着走。百分比照读数写，照做就行 */
      glide: {
        /** 练习「按时到站」，或照时刻表开：照现在这样会早到，说慢到多少，再说保持多少 */
        slower: (percent: number, kmh: number) => `会早到。按住 S，松到约 +${percent}%，慢到 ${kmh} 就准点。`,
        onTime: (kmh: number) => `推着保持 ${kmh}，正好准点。`,
        /** 练习「最省电」：先保持不快的车速，滑得到站了再松手 */
        saving: (kmh: number) => `推着保持 ${kmh}，省电又赶得上。`,
        coast: '滑得到站了。按 X 收回牵引，让车滑。',
        coasting: '让车滑，不用推。',
        /** 练习「最平稳」：推得轻，定住少动 */
        steady: (kmh: number) => `推着保持 ${kmh}，手柄少动。`,
        gentle: (percent: number) => `推得有点猛。按住 S，松到约 +${percent}%。`,
        push: (percent: number) => `按住 W，推到约 +${percent}%。`,
        enough: (percent: number, kmh: number) => `够快了。按住 S，松到约 +${percent}%，保持 ${kmh}。`,
        ease: (percent: number) => `刹得有点多。按住 W，松到约 −${percent}%。`,
        gaining: '正在加速，推着别松。',
        off: '快到站了。按 X 收回牵引。',
        keep: (kmh: number) => `推着保持 ${kmh}。`,
        soon: (m: number) => `准备刹车，再走 ${m} m。`,
      },
      passing: (station: string) => `前方${station}不停，直接开过去。`,
      noCall: (station: string) => `这趟车不停${station}，不能开门。`,
      skipped: (station: string) => `${station}没有停，接着开下一站。`,
      assist: (isOn: boolean) => (isOn ? '辅助进站开了。' : '辅助进站关了，自己刹车。'),
      refused: { moving: '车停稳后才能开门。', short: '还没到停车点，门打不开。', over: '停过了，门打不开。', away: '这里没有站台，不能开门。', boarding: '乘客还在上下车，等一下再关。', closed: '门已经关好了。' },
    },
    paused: {
      title: '已暂停', interrupted: '刚才离开了页面，车和手柄都停住了。手柄已回零。',
      resume: '继续', section: '从上一站重新发车', trip: '从头再开', choose: '选线', exit: '返回首页',
      where: (station: string, distance: string) => `下一站 ${station}，还有 ${distance}`, standing: (station: string) => `停在 ${station}`,
      get note() { return `轻松开不计成绩，开过哪里记在司机手册里。${isShanghai() ? '不动三站任务的记录。' : ''}` },
      picture: { title: '画面中断了', lost: '画面中断了，车已停住，正在恢复。', stuck: '画面没能恢复。请重新载入，这一趟要从头开。', back: '画面恢复了，车还在原来的地方。', reload: '重新载入' },
    },
    end: {
      title: (station: string) => `${station}到了`,
      lap: (station: string) => `绕完一圈，回到${station}`,
      done: (stops: number, km: number, time: string) => `停了 ${stops} 站，开了 ${km.toFixed(1)} km，用时 ${time}。`,
      skipped: (names: string) => `没有停的站：${names}。`,
      onward: '从这一站接着开', reverse: '反方向开', again: '这趟再开一次', choose: '回全网选线', back: '回练习和值守', transfer: '在这里换一条线：',
    },
    loading: (progress: number) => (progress > 0 ? `正在搭${cityName()} ${Math.round(progress * 100)}%` : '正在读全网资料'),
    fitting: '正在下载这条线的画面，好了就能选方向。',
  },

  /** 报站，字幕和合成语音同一句。自己写的说法，不照任何线路的广播词 */
  calls: {
    begin: (line: string, service: string | null, from: string, toward: string, last: string | null) => `${line}${service ?? ''}，从${from}${toward}。${last === null ? '' : `这一趟开到${last}。`}`,
    next: (station: string, side: 'left' | 'right' | 'both' | null, passes: readonly string[], transfers: readonly string[], isLast: boolean) => [
      `下一站${station}${side ? `，${{ left: '左侧', right: '右侧', both: '两侧' }[side]}开门` : ''}。`,
      passes.length ? `途中${passes.length > 3 ? `${passes[0]}等 ${passes.length} 站` : passes.join('、')}不停。` : '',
      transfers.length ? `附近可换${transfers.join('、')}。` : '', isLast ? '是这一趟的终点。' : '',
    ].join(''),
    arrived: (station: string, isLast: boolean, isLap: boolean) => `${station}到了。${isLast ? `${isLap ? '绕完一圈，' : ''}这是这一趟的终点。` : ''}`,
  },
  restart: {
    section: '重开这一区间',
    named: (from: string, to: string) => `重开 ${from} → ${to}`,
    trip: '从头再开',
    exit: '退出',
    unavailable: '还没发过车，不能重开区间。',
  },
  pause: {
    title: '已暂停',
    running: (station: string, m: number, kmh: number) => `下一站${station}，还有 ${Math.round(m)} m，车速 ${Math.round(kmh)} km/h`,
    standing: (station: string) => `停在${station}`,
    interrupted: '刚才离开了页面，已自动暂停。手柄已回零，继续后要重新推。',
    resume: '继续',
    note: '重开区间会回到上一次发车前。从头再开或退出，这一趟不计成绩。',
    quality: '画质',
    qualities: { auto: '自动', low: '低', medium: '中', high: '高' },
    reduceFlashing: '减少闪烁，也会关掉镜头晃动',
    /** 系统已经要求减少动态效果，这里不能再关 */
    reducedBySystem: '减少闪烁（跟随系统），也会关掉镜头晃动',
    pictureStuck: '画面没能恢复。请刷新页面，这一趟不计成绩。',
    pictureBack: '画面恢复了。手柄已回零，继续后要重新推。',
    reload: '刷新页面',
  },
  sound: {
    label: '声音',
    volumes: { master: '总音量', vehicle: '车辆', ambience: '环境', alerts: '提示' },
    mute: '静音',
    speech: '合成语音报站',
    speechNote: '字幕一直有。语音由这台电脑合成，不联网。',
    noVoice: '这台电脑没有装本机中文语音，报站只出字幕。',
    trouble: { blocked: '声音没有响起来，可能被浏览器或系统拦住了。', unavailable: '没有找到能用的声音设备。' },
    retry: '重新打开声音',
  },
  result: {
    title: (from: string, to: string) => `${from} → ${to}`,
    items: { stop: '停准', smooth: '平稳', speed: '守限速', schedule: '准点', doors: '车门' } satisfies Record<ScoreItem, string>,
    error: (m: number) => `${signed(m)} m`,
    aside: (note: string) => `（${note}）`,
    full: '没有扣分',
    compared: (delta: number) => (delta === 0 ? '和上次一样' : `比上次 ${delta < 0 ? '−' : '+'}${Math.abs(delta)}`),
    noPrevious: '还没有可比的上一趟',
    advice: (reason: string, tip: string) => `失分最多：${reason}。${tip}`,
    noAdvice: '这趟没有要特别改的地方。',
  },
  missed: {
    title: (station: string) => `越过了${station}`,
    over: (m: number, kmh: number) => `冲过停车点 ${m.toFixed(2)} 米，当时车速 ${Math.round(kmh)} km/h。`,
    brakedFrom: (m: number, kmh: number) => `最后一次制动从离停车点 ${Math.round(m)} 米开始，当时 ${Math.round(kmh)} km/h。`,
    noBraking: '进站时没有制动。',
    late: (m: number) => `按约七成制动估算，晚了约 ${Math.max(1, Math.round(m))} 米。下次过 350 米标就拉到约七成。`,
    weak: '开始得够早，但力度不够。下次拉到约七成，快停时再慢慢松。',
    unscored: '这一区间没有开完，不计成绩。',
  },
  emergency: {
    title: '本趟停止',
    why: (count: number) => `这一趟紧急制动 ${count} 次，到了上限。`,
    place: (from: string, to: string, m: number) => `${from} → ${to}，离${to} ${Math.round(m)} 米`,
    advice: '提前收回牵引，用常用制动控速，就用不到紧急制动。',
  },
  reason: (reason: ReasonDetail): string => {
    switch (reason.code) {
      case 'stoppedOver': case 'stoppedShort': return `停车误差 ${signed(reason.values.errorM)} m`
      case 'missed': return `冲过 ${reason.values.errorM.toFixed(2)} m`
      case 'overrideOpened': return `停过 ${reason.values.errorM.toFixed(2)} m，经授权开门`
      case 'realigned': return `先停在 ${signed(reason.values.firstErrorM)} m，再补到 ${signed(reason.values.errorM)} m`
      case 'notReached': return '没有开到'
      case 'harshStop': return `停下时有点冲（${reason.values.decelMs2.toFixed(2)} m/s²）`
      case 'rebraking': return `进站时重新加大制动 ${reason.values.count} 次`
      case 'noCoast': return `牵引后不到 1 秒就制动 ${reason.values.count} 次`
      case 'serviceBrake': return `超过 ${reason.values.codeKmh} km/h 被自动制动 ${reason.values.count} 次`
      case 'overspeedEmergency': return `超速引起紧急制动 ${reason.values.count} 次`
      case 'manualEmergency': return `按下紧急制动 ${reason.values.count} 次`
      case 'overspeedLamp': return `超速灯共亮 ${reason.values.seconds} 秒`
      case 'late': return `晚 ${Math.round(reason.values.deltaS)} 秒`
      case 'early': return `早 ${Math.round(-reason.values.deltaS)} 秒`
      case 'wrongSide': return `按错侧开门 ${reason.values.count} 次`
      case 'openedMoving': return `停稳前按开门 ${reason.values.count} 次`
      case 'closedEarly': return `提前关门 ${reason.values.count} 次`
    }
  },
  tips: {
    over: '下次过 350 米标就拉到约七成。',
    short: '速度低于 15 km/h 后，松到 −30% 左右。',
    harsh: '最后几米把手柄松到 −25% 左右。',
    rebraking: '先定在一个位置，再小幅修正。',
    overspeed: '前方限速要降时，提前收回牵引。',
    late: '站间还可以多牵引一会儿。',
    doors: '等「停准」绿灯亮了再按左门。',
  } satisfies Record<AdviceCode, string>,

  /** 结算和挑错的正文在 text.result.zh.ts，这几句在它载入之前就要用 */
  review: { report: '挑错', failed: '停站和曲线没有载入。请检查网络。', reports: (count: number) => `挑错记录 ${count} 条` },

  problem: ({ area, reason }: Problem): string => {
    if (reason === 'damaged') return `${AREAS[area]}里有读不出的内容，已跳过。`
    return `${AREAS[area]}没有保存：${reason === 'full' ? '本机存储已满' : '浏览器不让本页存数据'}。`
  },
  status: {
    loading: '正在读取线路资料…',
    slow: '正在读取线路资料…网络较慢，还在下载。',
    loadFailed: (file: string) => `没有读到 ${file}。`,
    retry: '重试',
    crashed: '出了点问题。',
    copyError: '复制错误信息',
    noPicture: '这个浏览器用不了 WebGL 2，画不出三维画面，所以现在开不了车，也看不了全网。',
    noPictureTry: '可以换新一点的浏览器，或者在浏览器设置里打开图形加速，再点「重试」。车站介绍不用三维画面，现在就能看。',
    contextLost: '画面中断了，正在恢复。10 秒后还没好，请刷新页面。',
  },
} as const
