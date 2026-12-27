// 开放一座城要的四份玩法资料：驾驶室和开法、首页短程、声音、车站造型。由城市资料和下面的选段推出来，每次重写都一样。
// 用法：node --import tsx tools/city-play.ts <城市>
// 上海的几份由人写，这里不碰。跑完接着跑 city-build.ts，清单里才有新的哈希。
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { CityFact, CityNetwork, CityPack, CitySource } from '../src/line/city-pack.ts'
import type { RideSight } from '../src/line/metro-rides.ts'
import { createShanghaiRoutes } from '../src/line/shanghai-route.ts'
import { LINE_COLOURS } from '../src/world/city-lines.ts'
import { cityUrl } from './city-network.ts'
import { readCity } from './city-packs.ts'

type Json = Readonly<Record<string, unknown>>
interface Pick { readonly route: string; /** 起讫写中文站名 */ readonly from: string; readonly to: string; readonly title: string; readonly sights: readonly RideSight[]; readonly basis: string }
interface PlayChoice { /** 每条线一趟，次序不用管 */ readonly rides: Readonly<Record<string, Pick>>; /** 练习用哪几条线 */ readonly drills: readonly string[]; /** 资料里写明、还没有做到的打算 */ readonly later?: Readonly<Record<string, Later>> }
interface Later { readonly value: string; readonly level: 'official' | 'secondary'; readonly sources: readonly string[]; readonly note: string }

const PLAY: Readonly<Record<string, PlayChoice>> = {
  shenzhen: {
    drills: ['1', '6', '11', '12', '3'],
    rides: {
      '1': { route: '1-luohu-to-airport-east', from: '固戍', to: '后瑞', title: '从地下开上高架', sights: ['climb'], basis: '固戍在地下，后瑞在高架，中间出洞' },
      '2': { route: '2-chiwan-to-xichong', from: '后海', to: '科苑', title: '从三线换乘的后海开出', sights: ['hub', 'underground'], basis: '后海能换 11、13 号线' },
      '8': { route: '8-shenwai-senior-campus-to-xichong', from: '深外高中', to: '盐田路', title: '从 8 号线头一站开出', sights: ['origin', 'underground'], basis: '这条交路从深外高中起' },
      '3': { route: '3-futian-bonded-area-to-pingdi-liulian', from: '水贝', to: '草埔', title: '钻出地面，开上高架', sights: ['climb'], basis: '水贝在地下，草埔在高架，中间出洞' },
      '4': { route: '4-futian-checkpoint-to-niuhu', from: '清湖北', to: '竹村', title: '从高架开进地下', sights: ['descend'], basis: '清湖北在高架，竹村在地下，中间下坡进洞' },
      '5': { route: '5-chiwan-to-grand-theater', from: '长岭陂', to: '深圳北站', title: '下高架，进深圳北站', sights: ['descend'], basis: '长岭陂在高架，5 号线的深圳北站在地下' },
      '6': { route: '6-science-museum-to-songgang', from: '光明大街', to: '科学公园', title: '在高架上连开两站', sights: ['elevated'], basis: '这一段轨道全是高架' },
      '6b': { route: '6b-guangmingcheng-to-suat', from: '碧眼', to: '光明', title: '从地下开上高架，到光明', sights: ['climb'], basis: '碧眼在地下，光明在高架' },
      '7': { route: '7-szu-lihu-campus-to-taian', from: '车公庙', to: '上沙', title: '从四线换乘的车公庙开出', sights: ['hub', 'underground'], basis: '车公庙能换 1、9、11 号线' },
      '9': { route: '9-qianwan-to-wenjin', from: '人民南', to: '文锦', title: '一路开到终点文锦', sights: ['terminus', 'underground'], basis: '文锦是这个方向的终点' },
      '10': { route: '10-shuangyong-street-to-futian-checkpoint', from: '福民', to: '福田口岸', title: '开到口岸边的终点', sights: ['terminus', 'underground'], basis: '福田口岸是这个方向的终点' },
      '11': { route: '11-hongling-south-to-bitou', from: '福永', to: '桥头', title: '出洞，开上高架', sights: ['climb'], basis: '福永在地下，桥头在高架，中间出洞' },
      '12': { route: '12-zuopaotai-east-to-songgang', from: '海上世界', to: '花果山', title: '平时没有司机，这趟你来开', sights: ['driverless', 'underground'], basis: '12 号线公开资料写全自动运行' },
      '13': { route: '13-shenzhen-bay-checkpoint-to-lisonglang', from: '深圳湾口岸', to: '人才公园', title: '从深圳湾口岸开出', sights: ['origin', 'driverless'], basis: '深圳湾口岸是起点；公开资料写全自动运行' },
      '14': { route: '14-gangxia-north-to-shatian', from: '岗厦北', to: '黄木岗', title: '从四线换乘的岗厦北开出', sights: ['hub', 'origin', 'driverless'], basis: '岗厦北能换 2、10、11 号线，也是 14 号线起点' },
      '16': { route: '16-yuanshan-xikeng-to-tianxin', from: '技术大学', to: '田心', title: '开到终点田心', sights: ['terminus', 'driverless'], basis: '田心是这个方向的终点；公开资料写全自动运行' },
      '20': { route: '20-convention-and-exhibition-city-to-airport-north', from: '会展城', to: '国展', title: '从会展城连开两站', sights: ['origin', 'driverless'], basis: '会展城是起点；公开资料写全自动运行' },
    },
  },
  guangzhou: {
    drills: ['1', '4', '6', '18', 'apm'],
    rides: {
      '1': { route: '1-xilang-to-guangzhou-east-railway-station', from: '体育中心', to: '广州东站', title: '一路开到终点广州东站', sights: ['terminus', 'underground'], basis: '广州东站是这个方向的终点' },
      '2': { route: '2-guangzhou-south-railway-station-to-jiahewanggang', from: '广州南站', to: '石壁', title: '从广州南站开出', sights: ['origin', 'hub', 'underground'], basis: '广州南站是起点，能换 7、22 号线和佛山 2 号线' },
      '3': { route: '3-haibang-to-airport-north', from: '体育西路', to: '林和西', title: '在体育西路分叉，往机场北', sights: ['branch', 'underground'], basis: '3 号线在体育西路分成两股，这一股往机场北' },
      '3b': { route: '3b-haibang-to-tianhe-coach-terminal', from: '体育西路', to: '石牌桥', title: '在体育西路分叉，往天河客运站', sights: ['branch', 'underground'], basis: '3 号线在体育西路分成两股，这一股往天河客运站' },
      '4': { route: '4-huangcun-to-nansha-passenger-port', from: '黄阁汽车城', to: '黄阁', title: '直线电机车，在高架上开一段', sights: ['elevated'], basis: '这一段全是高架；4 号线用直线电机车' },
      '5': { route: '5-jiaokou-to-huangpu-new-port', from: '坦尾', to: '中山八', title: '从高架开进地下', sights: ['descend'], basis: '5 号线的坦尾在高架，中山八在地下，中间下坡进洞' },
      '6': { route: '6-xunfenggang-to-xiangxue', from: '浔峰岗', to: '沙贝', title: '从起点在高架上连开两站', sights: ['origin', 'elevated'], basis: '浔峰岗是起点，这一段全是高架' },
      '7': { route: '7-meidi-dadao-to-yanshan', from: '美的大道', to: '北滘公园', title: '从佛山的头一站开出', sights: ['origin', 'underground'], basis: '美的大道是起点，在佛山顺德' },
      '8': { route: '8-jiaoxin-to-wanshengwei', from: '琶洲', to: '万胜围', title: '一路开到终点万胜围', sights: ['terminus', 'underground'], basis: '万胜围是这个方向的终点' },
      '9': { route: '9-feieling-to-gaozeng', from: '广州北站', to: '花城路', title: '从广州北站开出', sights: ['underground'], basis: '这一段全在地下' },
      '10': { route: '10-xilang-to-yangji-east', from: '五羊邨', to: '杨箕东', title: '平时没有司机，开到终点杨箕东', sights: ['driverless', 'terminus'], basis: '10 号线公开资料写全自动运行；杨箕东是这个方向的终点' },
      '11': { route: '11-outer', from: '广州东站', to: '沙河', title: '在环线上开一段', sights: ['driverless', 'hub'], basis: '11 号线是环线，公开资料写全自动运行；广州东站能换 1、3 号线' },
      '12w': { route: '12w-xunfenggang-to-guangzhou-gymnasium', from: '白云文化广场', to: '广州体育馆', title: '开到西段的终点', sights: ['driverless', 'terminus'], basis: '12 号线中间还没有通，西段到广州体育馆；公开资料写全自动运行' },
      '12e': { route: '12e-ersha-island-to-higher-education-mega-center-south', from: '二沙岛', to: '赤岗塔', title: '从东段的起点开出', sights: ['driverless', 'origin'], basis: '12 号线中间还没有通，东段从二沙岛起；公开资料写全自动运行' },
      '13': { route: '13-tianhe-park-to-xinsha', from: '天河公园', to: '棠下', title: '从天河公园开出，八节大车', sights: ['origin', 'hub', 'underground'], basis: '天河公园是现在的起点，能换 11、21 号线；代表列车 8 节' },
      '14': { route: '14-lejia-road-to-dongfeng', from: '马沥', to: '新和', title: '在郊外的高架上开', sights: ['elevated'], basis: '这一段全是高架' },
      '14b': { route: '14b-xinhe-to-zhenlong', from: '镇龙北', to: '镇龙', title: '开到支线的终点镇龙', sights: ['terminus', 'underground'], basis: '镇龙是这个方向的终点' },
      '18': { route: '18-wanqingsha-to-xiancun', from: '南村万博', to: '沙溪', title: '最快能到 160 的快线', sights: ['underground'], basis: '代表列车和线路的最高速度都是 160 km/h，这一段未必跑得到' },
      '21': { route: '21-tianhe-park-to-zengcheng-square', from: '凤岗', to: '朱村', title: '出洞，开上高架', sights: ['climb'], basis: '凤岗在地下，朱村在高架，中间出洞' },
      '22': { route: '22-panyu-square-to-fangcun', from: '西塱', to: '芳村', title: '开到终点芳村', sights: ['terminus', 'hub', 'underground'], basis: '芳村是现在的终点；西塱能换 1、10 号线和广佛线' },
      'apm': { route: 'apm-canton-tower-to-linhexi', from: '广州塔', to: '大剧院', title: '两节胶轮小车，平时没有司机', sights: ['origin', 'driverless', 'underground'], basis: '广州塔是起点；公开资料写无人驾驶' },
      'gf': { route: 'gf-xincheng-dong-to-lijiao', from: '金融高新区', to: '龙溪', title: '从佛山开进广州', sights: ['underground'], basis: '金融高新区在佛山，龙溪在广州' },
      'f2': { route: 'f2-nanzhuang-to-guangzhou-south-railway-station', from: '仙涌', to: '石洲', title: '在佛山的高架上开', sights: ['elevated'], basis: '这一段全是高架' },
      'f3': { route: 'f3-shunde-college-railway-station-to-foshan-university', from: '南海大学城', to: '佛山大学', title: '出洞，开到终点佛山大学', sights: ['climb', 'terminus'], basis: '南海大学城在地下，佛山大学在高架，也是这个方向的终点' },
    },
  },
  beijing: {
    drills: ['1', '6', '14', '17', 'fangshan'],
    rides: {
      '1': { route: '1-pingguoyuan-to-universal-resort', from: '天安门西', to: '天安门东', title: '从天安门西开到天安门东', sights: ['underground'], basis: '这一段全在地下' },
      'batong': { route: '1-pingguoyuan-to-universal-resort', from: '果园', to: '九棵树', title: '和 1 号线贯通，在高架上开一段', sights: ['elevated'], basis: '1 号线的车一直开到八通线；这一段全是高架' },
      '2': { route: '2-outer', from: '西直门', to: '车公庄', title: '在老环线上开一段', sights: ['hub', 'underground'], basis: '2 号线是环线，这是外环方向；西直门能换 4、13 号线' },
      '3': { route: '3-dongsi-shitiao-to-dongbabei', from: '东四十条', to: '工人体育场', title: '平时没有司机，从起点开出', sights: ['origin', 'driverless', 'underground'], basis: '东四十条是起点；公开资料写全自动运行' },
      '4': { route: '4-anheqiaobei-to-tiangongyuan', from: '圆明园', to: '北京大学东门', title: '从圆明园开到北京大学东门', sights: ['underground'], basis: '这一段全在地下' },
      'daxing': { route: '4-anheqiaobei-to-tiangongyuan', from: '西红门', to: '高米店北', title: '和 4 号线贯通，从高架开进地下', sights: ['descend'], basis: '4 号线的车一直开到大兴线；西红门在高架，高米店北在地下' },
      '5': { route: '5-tiantongyuan-north-to-songjiazhuang', from: '天通苑北', to: '天通苑', title: '从起点在高架上开出', sights: ['origin', 'elevated'], basis: '天通苑北是起点，这一段全是高架' },
      '6': { route: '6-jinanqiao-to-luyang', from: '北海北', to: '南锣鼓巷', title: '八节车，从北海开到南锣鼓巷', sights: ['underground'], basis: '代表列车 8 节；这一段全在地下' },
      '7': { route: '7-beijing-west-railway-station-to-universal-resort', from: '北京西站', to: '湾子', title: '从北京西站开出', sights: ['origin', 'underground'], basis: '北京西站是起点' },
      '8': { route: '8-zhuxinzhuang-to-yinghai', from: '德茂', to: '瀛海', title: '在高架上开到终点瀛海', sights: ['elevated', 'terminus'], basis: '瀛海是这个方向的终点，这一段全是高架' },
      '9': { route: '9-national-library-to-guogongzhuang', from: '丰台科技园', to: '郭公庄', title: '一路开到终点郭公庄', sights: ['terminus', 'underground'], basis: '郭公庄是这个方向的终点' },
      '10': { route: '10-inner', from: '金台夕照', to: '国贸', title: '在大环线上开到国贸', sights: ['underground'], basis: '10 号线是环线，这是内环方向' },
      '11': { route: '11-moshikou-to-shougang-park', from: '北辛安', to: '新首钢', title: '开到终点新首钢', sights: ['terminus', 'underground'], basis: '新首钢是这个方向的终点' },
      '12': { route: '12-sijiqing-qiao-to-dongbabei', from: '长春桥', to: '苏州桥', title: '平时没有司机，这趟你来开', sights: ['driverless', 'underground'], basis: '12 号线公开资料写全自动运行' },
      '13': { route: '13-xizhimen-to-dongzhimen', from: '柳芳', to: '东直门', title: '从地面钻进地下，到终点东直门', sights: ['terminus'], basis: '柳芳在地面，东直门在地下，也是这个方向的终点' },
      '14': { route: '14-zhangguozhuang-to-shangezhuang', from: '张郭庄', to: '园博园', title: '从起点在高架上开出', sights: ['origin', 'elevated'], basis: '张郭庄是起点，这一段全是高架' },
      '15': { route: '15-qinghua-donglu-xikou-to-fengbo', from: '国展', to: '花梨坎', title: '在郊外的高架上开', sights: ['elevated'], basis: '这一段全是高架' },
      '16': { route: '16-beianhe-to-wanpingcheng', from: '玉渊潭东门', to: '木樨地', title: '八节大车开一站', sights: ['underground'], basis: '代表列车 8 节 A 型车；这一段全在地下' },
      '17': { route: '17-future-science-city-north-to-jiahuihu', from: '太阳宫', to: '西坝河', title: '八节大车，平时没有司机', sights: ['driverless', 'underground'], basis: '代表列车 8 节 A 型车；公开资料写全自动运行' },
      '18': { route: '18-malianwa-to-tiantongyuandong', from: '太平庄', to: '天通苑东', title: '开到终点天通苑东', sights: ['terminus', 'underground'], basis: '天通苑东是这个方向的终点' },
      '19': { route: '19-mudanyuan-to-xingong', from: '牡丹园', to: '北太平庄', title: '从牡丹园开出，平时没有司机', sights: ['origin', 'driverless', 'underground'], basis: '牡丹园是起点；公开资料写全自动运行' },
      'fangshan': { route: 'fangshan-dongguantou-south-to-yancun-east', from: '良乡大学城北', to: '良乡大学城', title: '在良乡的高架上开', sights: ['elevated'], basis: '这一段全是高架' },
      'changping': { route: 'changping-changping-xishankou-to-jimenqiao', from: '沙河高教园', to: '沙河', title: '在昌平的高架上开', sights: ['elevated'], basis: '这一段全是高架' },
      'yizhuang': { route: 'yizhuang-songjiazhuang-to-yizhuang-railway-station', from: '荣京东街', to: '荣昌东街', title: '在亦庄的高架上开', sights: ['elevated'], basis: '这一段全是高架' },
      'yanfang': { route: 'yanfang-yancun-east-to-yanshan', from: '阎村东', to: '紫草坞', title: '四节小车，平时没有司机', sights: ['origin', 'elevated', 'driverless'], basis: '阎村东是起点；代表列车 4 节；公开资料写全自动运行' },
      'daxing-airport': { route: 'daxing-airport-caoqiao-to-daxing-airport', from: '草桥', to: '大兴新城', title: '最快能到 160，一站开 13 公里', sights: ['origin', 'driverless', 'underground'], basis: '草桥是起点；代表列车和线路的最高速度都是 160 km/h，中途没有别的站' },
      'xijiao': { route: 'xijiao-bagou-to-fragrant-hills', from: '国家植物园', to: '香山', title: '有轨电车，开到香山', sights: ['terminus'], basis: '香山是这个方向的终点；这条线用有轨电车' },
    },
  },
  tokyo: {
    drills: ['ginza', 'marunouchi', 'tozai', 'mita', 'oedo'],
    rides: {
      'ginza': { route: 'ginza-shibuya-to-asakusa', from: '涩谷', to: '表参道', title: '从高架上的起点开进地下', sights: ['origin', 'descend'], basis: '涩谷是起点，站在高架上；表参道在地下' },
      'marunouchi': { route: 'marunouchi-ogikubo-to-ikebukuro', from: '四谷三丁目', to: '四谷', title: '钻出地面，停在四谷', sights: ['climb'], basis: '四谷三丁目在地下，四谷的站台在地面以上' },
      'marunouchi-branch': { route: 'marunouchi-branch-honancho-to-nakano-sakaue', from: '中野新桥', to: '中野坂上', title: '在小支线上开到终点', sights: ['terminus', 'underground'], basis: '支线只有 4 站，中野坂上是这个方向的终点' },
      'hibiya': { route: 'hibiya-naka-meguro-to-kita-senju', from: '三之轮', to: '南千住', title: '从地下开上高架', sights: ['climb'], basis: '三之轮在地下，南千住在高架' },
      'tozai': { route: 'tozai-nakano-to-nishi-funabashi', from: '浦安', to: '南行德', title: '在高架上开，这一段最快到 100', sights: ['elevated'], basis: '这一段全是高架；条目写浦安到妙典之间最高 100 km/h' },
      'chiyoda': { route: 'chiyoda-yoyogi-uehara-to-kita-ayase', from: '绫濑', to: '北绫濑', title: '十节长车，高架上开到终点', sights: ['elevated', 'terminus'], basis: '代表列车 10 节；北绫濑是这个方向的终点，这一段全是高架' },
      'yurakucho': { route: 'yurakucho-wakoshi-to-shin-kiba', from: '辰巳', to: '新木场', title: '出洞，开到海边的终点新木场', sights: ['climb', 'terminus'], basis: '辰巳在地下，新木场在高架，也是这个方向的终点' },
      'hanzomon': { route: 'hanzomon-shibuya-to-oshiage', from: '锦糸町', to: '押上', title: '开到终点押上', sights: ['terminus', 'underground'], basis: '押上是这个方向的终点' },
      'namboku': { route: 'namboku-meguro-to-akabane-iwabuchi', from: '志茂', to: '赤羽岩渊', title: '一路向北，开到终点', sights: ['terminus', 'underground'], basis: '赤羽岩渊是这个方向的终点' },
      'fukutoshin': { route: 'fukutoshin-wakoshi-to-shibuya', from: '新宿三丁目', to: '北参道', title: '从新宿三丁目往涩谷开一站', sights: ['hub', 'underground'], basis: '新宿三丁目能换丸之内线和都营新宿线' },
      'asakusa': { route: 'asakusa-nishi-magome-to-oshiage', from: '本所吾妻桥', to: '押上', title: '过了隅田川，开到终点押上', sights: ['terminus', 'underground'], basis: '押上是这个方向的终点；浅草到本所吾妻桥之间过隅田川' },
      'mita': { route: 'mita-meguro-to-nishi-takashimadaira', from: '志村坂上', to: '志村三丁目', title: '从地下开上高架', sights: ['climb'], basis: '志村坂上在地下，志村三丁目在高架' },
      'shinjuku': { route: 'shinjuku-shinjuku-to-motoyawata', from: '船堀', to: '一之江', title: '下高架，钻进地下', sights: ['descend'], basis: '船堀在高架，一之江在地下' },
      'oedo': { route: 'oedo-tochomae-to-hikarigaoka', from: '青山一丁目', to: '国立竞技场', title: '直线电机小车，从三线换乘的站开出', sights: ['hub', 'underground'], basis: '代表列车用直线电机；青山一丁目能换银座线和半藏门线' },
    },
  },
  moscow: {
    drills: ['1', '4', '5', '12', 'mcc'],
    later: {
      '11': { value: '2026 年 1 月起试一列无人驾驶的车，不载客。打算 2027 年开始试着载客，2030 年全线改成无人驾驶。', level: 'secondary', sources: ['comnews-bkl', 'profile-bkl'], note: '驾驶室里现在有司机。平时载客的车照旧由司机开' },
    },
    rides: {
      '1': { route: '1-bulvar-rokossovskogo-to-potapovo', from: '运动', to: '麻雀山', title: '钻出地面，停在高架上的麻雀山', sights: ['climb'], basis: '运动在地下，麻雀山在高架，中间出洞' },
      '2': { route: '2-khovrino-to-alma-atinskaya', from: '剧院', to: '新库兹涅茨克', title: '从市中心往南开一站', sights: ['underground'], basis: '这一段全在地下' },
      '3': { route: '3-pyatnitskoye-shosse-to-shchyolkovskaya', from: '阿尔巴特', to: '革命广场', title: '五节铰接车，从阿尔巴特开出', sights: ['hub', 'underground'], basis: '代表列车 5 节，一节分两段；阿尔巴特能换好几条线' },
      '4': { route: '4-kuntsevskaya-to-aleksandrovsky-sad', from: '基辅', to: '斯摩棱斯克', title: '钻出来开一小段高架，再钻回地下', sights: ['hub'], basis: '两头在地下，中间一小段是高架；基辅能换好几条线' },
      '4a': { route: '4a-aleksandrovsky-sad-to-moskva-city', from: '商业中心', to: '莫斯科城', title: '开到支线的终点莫斯科城', sights: ['terminus', 'underground'], basis: '莫斯科城是这个方向的终点' },
      '5': { route: '5-outer', from: '文化公园', to: '十月', title: '在环线上开一站', sights: ['origin', 'underground'], basis: '这条交路从文化公园起，绕一圈' },
      '6': { route: '6-medvedkovo-to-novoyasenevskaya', from: '梅德韦德科沃', to: '巴布什金', title: '从北边的起点开出', sights: ['origin', 'underground'], basis: '梅德韦德科沃是起点' },
      '7': { route: '7-planernaya-to-kotelniki', from: '滑翔机', to: '斯霍德尼亚', title: '从起点滑翔机开出', sights: ['origin', 'underground'], basis: '滑翔机是起点' },
      '8': { route: '8-tretyakovskaya-to-novokosino', from: '特列季亚科夫', to: '马克思主义者', title: '从起点特列季亚科夫开出', sights: ['origin', 'underground'], basis: '特列季亚科夫是起点' },
      '8a': { route: '8a-delovoy-tsentr-to-aeroport-vnukovo', from: '佩赫季诺', to: '伏努科沃机场', title: '开到机场底下的终点', sights: ['terminus'], basis: '伏努科沃机场是这个方向的终点，站在地下，路上有一段高架' },
      '9': { route: '9-altufyevo-to-bulvar-dmitriya-donskogo', from: '安尼诺', to: '德米特里·顿斯科伊林荫路', title: '开到南边的终点', sights: ['terminus', 'underground'], basis: '德米特里·顿斯科伊林荫路是这个方向的终点' },
      '10': { route: '10-fiztekh-to-zyablikovo', from: '希皮洛夫', to: '贾布利科沃', title: '开到终点贾布利科沃', sights: ['terminus', 'underground'], basis: '贾布利科沃是这个方向的终点' },
      '11': { route: '11-outer', from: '萨维奥洛沃', to: '彼得罗夫斯基公园', title: '在大环线上开一站', sights: ['origin', 'underground'], basis: '这条交路从萨维奥洛沃起，绕一圈' },
      '12': { route: '12-bittsevsky-park-to-buninskaya-alleya', from: '旧卡恰洛沃街', to: '斯科别列夫街', title: '三节短车，从地下开上高架', sights: ['climb'], basis: '代表列车 3 节；旧卡恰洛沃街在地下，斯科别列夫街在高架，中间出洞' },
      '15': { route: '15-nizhegorodskaya-to-nekrasovka', from: '卢哈曼诺夫', to: '涅克拉索夫卡', title: '开到终点涅克拉索夫卡', sights: ['terminus', 'underground'], basis: '涅克拉索夫卡是这个方向的终点' },
      '16': { route: '16-zil-to-novomoskovskaya', from: '利哈乔夫工厂', to: '克里米亚', title: '从起点利哈乔夫工厂开出', sights: ['origin', 'underground'], basis: '利哈乔夫工厂是起点' },
      '17': { route: '17-delovoy-tsentr-to-bulvar-generala-karbysheva', from: '民兵', to: '卡尔贝舍夫将军林荫路', title: '五站的短线，开到终点', sights: ['terminus', 'underground'], basis: '这条线现在 5 座站；卡尔贝舍夫将军林荫路是这个方向的终点' },
      'mcc': { route: 'mcc-inner', from: '下诺夫哥罗德', to: '新霍赫罗夫卡', title: '地面上的环线铁路，头顶有接触网', sights: ['hub'], basis: '下诺夫哥罗德能换 11、15 号线；中央环线用接触网供电' },
    },
  },
  newyork: {
    drills: ['1', '7', 'a', 'l', 'q'],
    rides: {
      '1': { route: '1-van-cortlandt-park-242-st-to-south-ferry', from: '范科特兰公园-242 街', to: '238 街', title: '从起点在高架上开出', sights: ['origin', 'elevated'], basis: '范科特兰公园-242 街是起点，这一段全是高架' },
      '2': { route: '2-wakefield-241-st-to-flatbush-av-brooklyn-college', from: '华尔街（克拉克街）', to: '克拉克街', title: '从曼哈顿过东河，开到布鲁克林', sights: ['underground'], basis: '华尔街在曼哈顿，克拉克街在布鲁克林，这一段全在地下' },
      '3': { route: '3-harlem-148-st-to-new-lots-av-new-lots', from: '哈莱姆-148 街', to: '145 街（莱诺克斯大道）', title: '从哈莱姆的起点开出', sights: ['origin'], basis: '哈莱姆-148 街是起点' },
      '4': { route: '4-woodlawn-to-crown-hts-utica-av', from: '伍德罗恩', to: '莫肖卢公园道', title: '在布朗克斯的高架上开出', sights: ['origin', 'elevated'], basis: '伍德罗恩是起点，这一段全是高架' },
      '5': { route: '5-eastchester-dyre-av-to-flatbush-av-brooklyn-college', from: '伊斯彻斯特-代里大道', to: '贝彻斯特大道', title: '从起点在地面上开出', sights: ['origin'], basis: '伊斯彻斯特-代里大道是起点，这一段在地面' },
      '6': { route: '6-pelham-bay-park-to-brooklyn-bridge-city-hall', from: '佩勒姆湾公园', to: '布雷尔大道', title: '从高架上的起点开出', sights: ['origin', 'elevated'], basis: '佩勒姆湾公园是起点，这一段全是高架' },
      '6x': { route: '6x-pelham-bay-park-to-brooklyn-bridge-city-hall', from: '帕克彻斯特', to: '亨斯角大道', title: '快车，一口气越过四站，再钻进地下', sights: ['express'], basis: '慢车在这中间停圣罗伦斯大道、莫里森大道-桑恩德维尤、埃尔德大道、惠特洛克大道四站' },
      '7': { route: '7-flushing-main-st-to-34-st-hudson-yards', from: '皇后区广场', to: '法庭广场', title: '在皇后区的高架上开一站', sights: ['hub', 'elevated'], basis: '皇后区广场能换 N、W 线；这一段全是高架' },
      '7x': { route: '7x-flushing-main-st-to-34-st-hudson-yards', from: '交汇林荫路', to: '61 街-伍德赛德', title: '快车走中间那股道，越过四站', sights: ['express', 'elevated'], basis: '慢车在这中间停 90 街、82 街、74 街、69 街四站；这一段全是高架' },
      'a': { route: 'a-inwood-207-st-to-ozone-park-lefferts-blvd', from: '111 街（自由大道）', to: '臭氧公园-莱弗茨林荫路', title: '十节长车，开到高架上的终点', sights: ['elevated', 'terminus'], basis: '代表列车 10 节；臭氧公园-莱弗茨林荫路是这个方向的终点' },
      'af': { route: 'af-inwood-207-st-to-far-rockaway-mott-av', from: '海滩 25 街', to: '远洛克威-莫特大道', title: '开到洛克威的终点', sights: ['elevated', 'terminus'], basis: '远洛克威-莫特大道是这个方向的终点，这一段全是高架' },
      'b': { route: 'b-bedford-park-blvd-to-brighton-beach', from: '贝德福德公园林荫路', to: '王桥路（大广场）', title: '从布朗克斯的起点开出', sights: ['origin', 'underground'], basis: '贝德福德公园林荫路是起点' },
      'c': { route: 'c-168-st-to-euclid-av', from: '81 街-自然历史博物馆', to: '72 街（第八大道）', title: '沿着中央公园西边往南开', sights: ['underground'], basis: '两站都在中央公园西边的路底下，这一段全在地下' },
      'd': { route: 'd-norwood-205-st-to-coney-island-stillwell-av', from: '海湾 50 街', to: '康尼岛-斯提威尔大道', title: '开到海边的终点康尼岛', sights: ['terminus'], basis: '康尼岛-斯提威尔大道是这个方向的终点。这一段多半是高架，快到终点前有约 500 米在地面' },
      'e': { route: 'e-jamaica-center-york-college-to-world-trade-center', from: '坚尼街（第八大道）', to: '世界贸易中心', title: '开到终点世界贸易中心', sights: ['terminus', 'underground'], basis: '世界贸易中心是这个方向的终点' },
      'f': { route: 'f-jamaica-179-st-to-coney-island-stillwell-av', from: '史密斯-第九街', to: '第四大道-第九街', title: '在布鲁克林的高架上开一站', sights: ['elevated'], basis: '这一段全是高架' },
      'fx': { route: 'fx-jamaica-179-st-to-coney-island-stillwell-av', from: '牙买加-179 街', to: '169 街', title: '从皇后区的起点开出', sights: ['origin', 'underground'], basis: '牙买加-179 街是起点；快车在这一段也是每站都停' },
      'g': { route: 'g-court-sq-to-church-av-culver', from: '法庭广场', to: '21 街', title: '五节短车，从起点开出', sights: ['origin', 'underground'], basis: '代表列车 5 节；法庭广场是起点' },
      'j': { route: 'j-jamaica-center-york-college-to-broad-st', from: '昌西街', to: '哈尔西街（牙买加线）', title: '在布鲁克林的高架上开一站', sights: ['elevated'], basis: '这一段全是高架' },
      'z': { route: 'z-jamaica-center-york-college-to-broad-st', from: '昌西街', to: '盖兹大道', title: '高峰才有的跳站车，越过一站', sights: ['elevated', 'express'], basis: 'J 线在这中间停哈尔西街；Z 只在高峰开' },
      'l': { route: 'l-8-av-canarsie-to-canarsie-rockaway-pkwy', from: '第八大道（卡纳西线）', to: '第六大道', title: '平时系统自己开，司机看着', sights: ['origin', 'underground'], basis: '第八大道是起点；资料写这条线平时自动驾驶' },
      'm': { route: 'm-forest-hills-71-av-to-middle-village-metropolitan-av', from: '鲜潭路', to: '中村-大都会大道', title: '开到终点中村', sights: ['terminus'], basis: '中村-大都会大道是这个方向的终点' },
      'n': { route: 'n-astoria-ditmars-blvd-to-coney-island-stillwell-av', from: '阿斯托利亚-迪特马斯林荫路', to: '阿斯托利亚林荫路', title: '从阿斯托利亚的高架上开出', sights: ['origin', 'elevated'], basis: '阿斯托利亚-迪特马斯林荫路是起点，这一段全是高架' },
      'q': { route: 'q-96-st-second-av-to-coney-island-stillwell-av', from: '96 街（第二大道）', to: '86 街（第二大道）', title: '从第二大道底下的起点开出', sights: ['origin', 'underground'], basis: '96 街是起点，这一段全在地下' },
      'r': { route: 'r-forest-hills-71-av-to-bay-ridge-95-st', from: '86 街（第四大道）', to: '湾脊-95 街', title: '开到终点湾脊', sights: ['terminus', 'underground'], basis: '湾脊-95 街是这个方向的终点' },
      'w': { route: 'w-astoria-ditmars-blvd-to-whitehall-st-south-ferry', from: '30 大道', to: '百老汇（阿斯托利亚线）', title: '在皇后区的高架上开一站', sights: ['elevated'], basis: '这一段全是高架' },
      'gs': { route: 'gs-times-sq-42-st-to-grand-central-42-st', from: '时报广场-42 街', to: '大中央-42 街', title: '只有两站，从头开到尾', sights: ['origin', 'terminus', 'hub', 'underground'], basis: '这条线只有这两站；时报广场能换好几条线' },
      'fs': { route: 'fs-franklin-av-to-prospect-park', from: '植物园', to: '展望公园', title: '两节小车，开到终点展望公园', sights: ['terminus'], basis: '代表列车 2 节；展望公园是这个方向的终点' },
      'h': { route: 'h-broad-channel-to-rockaway-park-beach-116-st', from: '海滩 98 街', to: '海滩 105 街', title: '在洛克威的高架上开一站', sights: ['elevated'], basis: '这一段全是高架' },
      'si': { route: 'si-st-george-to-tottenville', from: '圣乔治', to: '汤普金斯威尔', title: '斯塔滕岛上的铁路，从起点开出', sights: ['origin'], basis: '圣乔治是起点，这一段在地面' },
    },
  },
}

const shanghai = (name: string): Json => JSON.parse(readFileSync(new URL(`../data/shanghai/${name}.json`, import.meta.url), 'utf8')) as Json
const text = (own: object): string => `${JSON.stringify(own, null, 1)}\n`
const DESIGN = { level: 'inferred', sources: ['design'] } as const

// ---- 驾驶室和开法 ----

/** 画面分哪几类沿用上海那套；各类在这座城长什么样都没有查到，所以一律写推定 */
const CAB_LOOKS = {
  dial: ['双针速度表', '一根针指车速，一根针指允许速度', '圆表盘，两根针'], screen: ['屏幕速度表', '屏幕上有车速、目标速度和到停车点的距离', '一块屏幕'],
  lid: ['盖板操作台', '操作台平时盖着，接手后才打开', '盖板收起操作台'], open: ['开放车头，盖板操作台', '车头和车厢连着，没有单独的司机室', '不隔出司机室，操作台盖着'], view: ['观景车头', '没有驾驶台，前面是一整块大窗', '大观景窗'],
} as const
const CAB_NOTE = '司机台是示意，不是这批车的样子。样子和按钮排法都没有查到'
const FRONT_NAMES = { upright: '直立平脸', slant: '上部后倾', blunt: '窄身平脸', glass: '大前窗', fast: '斜面快车脸', view: '整面观景窗' } as const
/** 平时司机自己开的线。游戏里也能请系统代开，要说明那不是平时的样子 */
const BY_HAND = {
  name: '司机自己开', short: '加速、刹车、开关门都由司机来',
  steps: { value: ['自己推手柄加速、刹车，停准以后开门', '上下客完关门，看清了再走', '请系统代开时，按提示开门、关门、确认、发车'], ...DESIGN, note: '按钮叫法和次序是游戏约定，没有查到各线的作业规程' },
  who: '这条线平时由司机自己开。系统代开是游戏设定，门和发车仍由你按。',
} as const
/** 没有查到等级的线。开法和有司机值守的一样，只是不说它是几级 */
const NOT_FOUND = '自动化等级没有查到，先按有司机开'
/** 备注开头写了是哪一年的资料。写哪年开始开的不算 */
const DATED = /^\d{4} 年(?: \d{1,2} 月)?(?:的资料|运营公告)/
/** 只为认得出快慢，不照任何真车 */
const frontOf = (topKmh: number): keyof typeof FRONT_NAMES => (topKmh >= 120 ? 'fast' : topKmh >= 100 ? 'slant' : 'upright')
/** 看过车型条目的照片、和按车速猜的不是一类的线。照片只看，没有入库，所以仍是推定 */
const FRONTS_SEEN: Readonly<Record<string, Readonly<Record<string, keyof typeof FRONT_NAMES>>>> = {
  shenzhen: { '12': 'slant' },
  guangzhou: { '10': 'slant', '11': 'slant', '12e': 'slant', '12w': 'slant', gf: 'slant' },
  tokyo: { hibiya: 'slant', chiyoda: 'slant', yurakucho: 'slant', fukutoshin: 'slant', hanzomon: 'slant', oedo: 'slant' },
  beijing: { xijiao: 'fast' },
}

/** 几份资料说的最高速度不同：代表列车已经定了照哪个说法开的照它，不然先照低的开。都写成推定 */
function topOf(line: string, own: CityFact<number>, trainKmh?: number): CityFact<number> {
  if (own.value !== null) return own
  const said = (own.claims ?? []).flatMap(({ value, source }) => (typeof value === 'number' ? [{ value, source }] : [])).sort((a, b) => a.value - b.value), [least] = said, driven = said.find(({ value }) => value === trainKmh)
  if (driven && driven !== least) return { value: driven.value, level: 'inferred', source: driven.source, claims: said, note: own.note ?? fail(`${line} 没有写为什么照 ${driven.value} 开`) }
  return least ? { value: least.value, level: 'inferred', source: least.source, note: `${own.note ?? '说法不同'}：${said.map(({ value }) => value).join(' 和 ')} km/h。先照低的开` } : fail(`${line} 没有最高速度`)
}

/** 小交路的一句说明：只收推定的，和写了出处年份的。取备注的第一句，来回两个方向都写 */
function routeNotes({ lines }: CityPack, network: CityNetwork): [string, CityFact<string>][] {
  const names = new Map(network.stations.map(({ id, name }) => [id, [name.zh, name.local]]))
  return Object.entries(lines).flatMap(([line, { services = [] }]) => services.filter(({ kind, level, note }) => kind === 'short' && (level === 'inferred' || DATED.test(note ?? ''))).flatMap(({ value, level, source, hand, note }) => {
    const ends = value ?? [], [said = ''] = (note ?? '').split('。'), isEnd = (stop: { readonly station: string } | undefined, name: string | undefined) => name !== undefined && stop !== undefined && (names.get(stop.station) ?? []).includes(name)
    const own = network.routes.filter(({ stops }) => [ends, [...ends].reverse()].some(([from, to]) => isEnd(stops[0], from) && isEnd(stops.at(-1), to)))
    if (own.length !== 2 || said === '') return fail(`${line} 的小交路 ${ends.join('—')} 没有说明，或在线网里找到 ${own.length} 条`)
    return own.map(({ id }): [string, CityFact<string>] => [id, { value: said, level, source, ...(hand && { hand }) }])
  }))
}

function cabsText(city: string, pack: CityPack, network: CityNetwork, later: Readonly<Record<string, Later>> = {}): string {
  const { id: cityId, version, sources, lines } = pack
  const base = shanghai('metro-cabs') as { readonly ways: Readonly<Record<string, Json>>; readonly play: Json; readonly levels: Json }, used = new Set(['design'])
  const cite = (id: string): string => { used.add(id); return id }
  /** 公开的分一手、二手；推定的都是本项目定的，另有依据也一起列出 */
  const factOf = <T>({ value, level, source, hand, note }: CityFact<T>, as: unknown = value) => ({
    value: as, level: level === 'public' ? (hand === 'first' ? 'official' : 'secondary') : level, sources: level === 'inferred' && source !== 'design' ? ['design', cite(source)] : [cite(source)], ...(note !== undefined && { note }),
  })
  const trains = Object.values((readCity(cityId, 'metro-fleets') as { readonly fleets: Readonly<Record<string, { readonly line?: string; readonly topKmh: { readonly value: number } }>> }).fleets)
  const own = Object.fromEntries(Object.entries(lines).map(([id, line]) => {
    const { automation, signalSystem, maxSpeedKmh, cabSignal } = line, topKmh = topOf(id, maxSpeedKmh, trains.find((own) => own.line === id)?.topKmh.value), top = topKmh.value ?? 0
    // 没有车内信号，系统不可能替司机开
    const way = automation.value === null && cabSignal.value === false
      ? { value: 'GoA1', level: 'inferred', sources: ['design', cite(automation.source)], note: `${automation.note ?? '没有查到按几级运行'}。按 GoA1 推` }
      : automation.value === null
      ? { value: 'unknown', level: 'unknown', sources: [cite(automation.source)], note: `${automation.note ?? '没有查到按几级运行'}。先按有司机开` }
      : factOf(automation, `GoA${automation.value}`)
    // 几份资料说法不同的，并列写出来，不替人选
    const signal = signalSystem.value === null
      ? { value: (signalSystem.claims ?? []).map(({ value }) => String(value)).join('，或 ') || '未知', level: signalSystem.claims?.length ? 'secondary' : 'unknown', sources: (signalSystem.claims ?? [signalSystem]).map(({ source }) => cite(source)), ...(signalSystem.note !== undefined && { note: signalSystem.note }) }
      : factOf(signalSystem)
    const cab = way.value === 'GoA4' ? 'lid' : 'screen'
    const plan = later[id]
    return [id, { way, ...(plan && { later: { ...plan, sources: plan.sources.map(cite) } }), signal, topKmh: { ...factOf(topKmh), ...(topKmh.claims && { claims: [...new Set(topKmh.claims.map(({ value }) => value))] }) }, cab: { value: cab, ...DESIGN, note: CAB_NOTE }, front: { value: FRONTS_SEEN[cityId]?.[id] ?? frontOf(top), ...DESIGN } }]
  }))
  const has = (id: string) => Object.values(own).some(({ way }) => way.value === id)
  const ways = { ...(has('GoA1') && { GoA1: BY_HAND }), ...base.ways, ...(has('unknown') && { unknown: { ...base.ways.GoA2, name: NOT_FOUND } }) }
  const routes = Object.fromEntries(routeNotes(pack, network).map(([id, fact]) => [id, factOf(fact)]))
  return text({
    schema: 'itrain.city-cabs/1', version, accessed: sources.design?.accessed ?? '',
    notes: [`${city} 各线的自动化等级、信号和最高速度取自 pack.json。`, '按钮叫法、操作次序、停站多久都是游戏约定，不是任何一条线的作业规程。', '司机台和车头都没有查到，一律是示意，不是这批车的样子；没有描照片，没有用运营方的标志和涂装。'],
    levels: base.levels, sources: Object.fromEntries([...used].sort((a, b) => Number(b === 'design') - Number(a === 'design')).map((id) => [id, sourceOf(sources, id)])), ways,
    cabs: Object.fromEntries(Object.entries(CAB_LOOKS).map(([id, [name, note, look]]) => [id, { name, note, look: { value: look, ...DESIGN, note: CAB_NOTE } }])),
    fronts: Object.fromEntries(Object.entries(FRONT_NAMES).map(([id, name]) => [id, { name, look: { value: name, ...DESIGN, note: '只分大类，方便认；没有描任何一种真车的照片' } }])),
    play: base.play, lines: own, trains: {}, ...(Object.keys(routes).length > 0 && { routes }),
  })
}

// ---- 首页短程 ----

function ridesText({ id, version, sources, lines, extract }: CityPack, network: CityNetwork, { rides, drills }: PlayChoice): string {
  const routes = createShanghaiRoutes(network), names = new Map(network.stations.map(({ id, name }) => [id, name.zh])), design = sourceOf(sources, 'design')
  const list = network.lines.filter(({ id }) => !lines[id]?.viewOnly).map(({ id, name }) => {
    const own = rides[id] ?? fail(`${id} 没有选段`), { stops } = routes.route(own.route).info, indexOf = (name: string) => stops.findIndex(({ station }) => names.get(station) === name), from = indexOf(own.from), to = indexOf(own.to)
    const part = stops.slice(from, to + 1), first = part[0], last = part.at(-1)
    if (from < 0 || !first || !last || part.length < 2) return fail(`${id} 的选段不在 ${own.route} 上`)
    const colour = LINE_COLOURS[id] ?? fail(`${id} 没有颜色`)
    return { id, name: name.zh, colour: `#${colour.toString(16).padStart(6, '0')}`, route: own.route, from: first.station, to: last.station, stations: part.map(({ station }) => names.get(station)), passes: [], km: Number(((last.m - first.m) / 1000).toFixed(1)), title: own.title, sights: own.sights, source: 'network', basis: own.basis }
  })
  return text({
    schema: 'itrain.city-rides/1', version, note: '首页上每条线一趟的示范短程，和练习用的几条线。选哪一段、标题怎么写是本项目定的，不是运营交路，也不是官方推荐。站名、方向、停站和里程取自 network.json，sights 由用例从资料核对。',
    sources: { network: { ...design, title: '本项目线网包：站序、方向、轨道、分层、换线点', url: `data/${id}/network.json`, scope: '由地图数据改编，见 network.json 的来源', licence: extract.credit ? `${extract.credit.license}，${extract.credit.attribution}` : 'ODbL 1.0，© OpenStreetMap contributors', level: 'public' } }, drills, rides: list,
  })
}

// ---- 声音和车站造型 ----

/** A 型车和胶轮小车同上海那套推定的数；别的没有资料，只为听得出不同。只写这座城用得到的 */
function soundText({ version, sources }: CityPack, used: ReadonlyMap<string, string>): string {
  const { classes } = shanghai('metro-sound') as { readonly classes: Readonly<Record<string, Readonly<Record<string, { readonly value: number }>>>> }
  const own = (values: Readonly<Record<string, number>>, note: string) => Object.fromEntries(Object.entries(values).map(([key, value]) => [key, { value, level: 'inferred', source: 'design', note }]))
  const valueOf = (type: string, key: string): number => classes[type]?.[key]?.value ?? fail(`上海的声音没有 ${type} ${key}`)
  const known = {
    A: own({ gearRatio: valueOf('A', 'gearRatio'), polePairs: valueOf('A', 'polePairs'), wheelM: valueOf('A', 'wheelM'), inverterHz: valueOf('A', 'inverterHz') }, '同上海的 A 型车，没有查到这批车的资料'),
    B: own({ gearRatio: 6.7, polePairs: 2, wheelM: 0.84, inverterHz: 760 }, '没有查到资料，取在 A 型车和 C 型车之间'),
    L: own({ gearRatio: 1, polePairs: 4, wheelM: 0.73, inverterHz: 620 }, '直线电机没有齿轮，电机声取得低；没有查到资料'),
    D: own({ gearRatio: 3.8, polePairs: 2, wheelM: 0.92, inverterHz: 580 }, '跑得快，齿轮比取得小；没有查到资料'),
    LRV: own({ gearRatio: 5.8, polePairs: 2, wheelM: 0.6, inverterHz: 880 }, '小车小轮子，声音取得高一点；没有查到资料'),
    APM: own({ gearRatio: valueOf('APM', 'gearRatio'), polePairs: valueOf('APM', 'polePairs'), wheelM: valueOf('APM', 'wheelM'), inverterHz: valueOf('APM', 'inverterHz') }, '同上海的胶轮小车，没有查到这批车的资料'),
  }
  // 不分大类、写型号的车：直线电机的取 L 那组，其余取 B 那组。磁浮先只能看，不出声音
  const plain = Object.fromEntries([...used].filter(([type]) => !(type in known) && type !== 'maglev').map(([type, motor]) => [type, motor === 'linear' ? own({ gearRatio: 1, polePairs: 4, wheelM: 0.73, inverterHz: 620 }, '直线电机没有齿轮，电机声取得低；没有查到资料') : own({ gearRatio: 6.7, polePairs: 2, wheelM: 0.84, inverterHz: 760 }, '没有查到这种车的资料，取中等大小的车那一组')]))
  return text({
    schema: 'itrain.city-sound/1', version, note: '每种车型合成声音用的数。全部推定，只为听得出不同，不是任何一列车的实测。', sources: { design: sourceOf(sources, 'design') },
    classes: Object.fromEntries(Object.entries({ ...known, ...plain }).filter(([type]) => used.has(type))),
  })
}

/** 这座城的代表列车有哪几种车型，各用哪种电机 */
const typesOf = (city: string): ReadonlyMap<string, string> => new Map(Object.values((readCity(city, 'metro-fleets') as { readonly fleets: Readonly<Record<string, { readonly type: { readonly value: string }; readonly motor?: { readonly value: string } }>> }).fleets).map(({ type, motor }) => [type.value, motor?.value ?? '']))

/** 只要普通样子。上海登记的那些站是照上海的站做的，不能搬来 */
function stationsText({ version, sources }: CityPack): string {
  const { plain } = shanghai('metro-stations'), design = sourceOf(sources, 'design')
  return text({
    schema: 'itrain.city-stations/1', version, note: '每座站的造型都是示意，按站名从 plain 里固定挑一种。各站真实的样子没有查。', accessed: design.accessed, sources: { design }, plain, stations: [],
  })
}

function sourceOf(sources: Readonly<Record<string, CitySource>>, id: string): CitySource { return sources[id] ?? fail(`没有来源 ${id}`) }
function fail(message: string): never { throw new Error(message) }

export type PlayFile = 'metro-cabs' | 'metro-rides' | 'metro-sound' | 'metro-stations'
export function playTexts(city: string): Record<PlayFile, string> {
  const pack = readCity(city, 'pack') as CityPack, choice = PLAY[city] ?? fail(`${city} 还没有选段`)
  return { 'metro-cabs': cabsText(pack.name.zh, pack, readCity(city, 'network') as CityNetwork, choice.later), 'metro-rides': ridesText(pack, readCity(city, 'network') as CityNetwork, choice), 'metro-sound': soundText(pack, typesOf(city)), 'metro-stations': stationsText(pack) }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) for (const city of process.argv.slice(2)) for (const [name, own] of Object.entries(playTexts(city))) {
  writeFileSync(cityUrl(city, `${name}.json`), own)
  console.log(`${city}/${name}.json ${Buffer.byteLength(own)} 字节`)
}
