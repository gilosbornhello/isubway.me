# 高架的柱子立在哪

© OpenStreetMap contributors，ODbL 1.0。由 `tools/bents.ts` 生成，街道、线网、桥的资料或规则改了就重跑它。

- **一排排的位置是推定**：每一排实际立在哪里没有逐排查。先照 `street-style.json` 里那种桥的排距排，再照下面的规则落脚。
- **不碍着什么**：车走的线两边各 1.3 m（公交车半宽）、停着的车、斑马线、路口中间、国铁股道中线两侧各 2.44 m，桥从另一条地铁上面过的，底下那条也照这么宽让（推定）。又大又斜的路口，离中心 9 m 以外、没有车经过的边角可以立；交通局的资料里，默特尔大道与百老汇路口的柱子就立在路口里。另外不骑在路缘上；大院、编组场和停车场里的小路没有画车流，实在没有别处才立。
- **压在街上面的，照那条街的真实做法**：车道线上，或者路缘里侧的人行道边上，左右各一根。没有列到的街照 1915 年设计论文按街宽推。论文写明：车行道 60 英尺的立在路里，左右相距 26 英尺；44 英尺及以下的立在路缘里侧 1 英尺 8 英寸。中间的宽度论文没写，按它要求的柱子离路缘至少 15 英尺推：26 加两个 15 是 56 英尺，17.1 米以上才立在路里。最长一跨论文只说路口常要 60 英尺以上、70 英尺以上梁高加到 78 英寸，没有给上限；按 78 英寸梁、跨高比 15 推成 29.7 米。
- **立不下怎么办**：整排顺着桥挪，最多挪半个排距；再不行换同一条街上的另一种站法；还不行找最近的空地；最后才省掉这一排。一串几排放在一起排，跨度尽量匀。最长一跨不过 29.7 m（推定）。轨道、桥面、车站都不动。

| | 车走的线 | 停着的车 | 斑马线 | 路口中间 | 国铁 | 底下的地铁 | 骑着路缘 | 小路 |
|---|---|---|---|---|---|---|---|---|
| 照排距硬排 | 3608 | 817 | 201 | 417 | 19 | 127 | 596 | 19 |
| 现在 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 11 |

共 8823 排：只横着挪 2771，顺着桥挪 3951，省掉 7；最长一跨 钢板梁 29.5 m、混凝土拱 39.8 m、桥头一小段，中间没有柱子 19.7 m、钢架包混凝土 27.6 m，最宽的横梁 32.0 m。

## 每条线

最长一跨是沿着画出来的桥面一步步量的，桁架的孔照公开资料、不算在里面。柱子由并排的几条线合用时，记在最近的那条线上。

| 线 | 几排 | 省掉 | 哪种桥 | 最长一跨 | 在哪 |
|---|---|---|---|---|---|
| 1 | 287 | 1 | 钢板梁 | 28.5 m | （-31, -12568） |
| 2 | 723 | 0 | 钢板梁 | 28.8 m | （866, -7324） |
| 3 | 249 | 0 | 钢板梁 | 27.9 m | （47, 9792） |
| 4 | 560 | 0 | 钢板梁 | 28.0 m | （902, -11294） |
| 5 | 376 | 1 | 桥头一小段，中间没有柱子 | 6.9 m | （7564, -15436） |
| 5 | 376 | 1 | 钢板梁 | 28.0 m | （2056, -8070） |
| 6 | 262 | 1 | 钢板梁 | 29.5 m | （4003, -8888） |
| 6x | 203 | 1 | 钢板梁 | 29.5 m | （3975, -8881） |
| 7 | 143 | 1 | 混凝土拱 | 39.8 m | （-542, 656） |
| 7 | 143 | 1 | 钢板梁 | 29.0 m | （2422, 349） |
| 7x | 504 | 2 | 混凝土拱 | 39.8 m | （-504, 670） |
| 7x | 504 | 2 | 钢板梁 | 28.5 m | （-1210, 455） |
| a | 156 | 0 | 钢板梁 | 29.4 m | （6649, 7666） |
| af | 621 | 0 | 桥头一小段，中间没有柱子 | 3.1 m | （10397, 17666） |
| af | 621 | 0 | 钢架包混凝土 | 27.6 m | （12444, 17403） |
| af | 621 | 0 | 钢板梁 | 28.1 m | （6682, 7684） |
| b | 431 | 0 | 桥头一小段，中间没有柱子 | 19.7 m | （-3356, 14493） |
| b | 431 | 0 | 钢板梁 | 25.0 m | （-5639, 5489） |
| c | 3 | 0 | 钢板梁 | 17.0 m | （1420, 7949） |
| d | 666 | 0 | 桥头一小段，中间没有柱子 | 14.5 m | （-5164, 18699） |
| d | 666 | 0 | 钢板梁 | 28.0 m | （-6905, 15630） |
| f | 508 | 0 | 钢架包混凝土 | 20.3 m | （-6224, 8650） |
| f | 508 | 0 | 钢板梁 | 28.8 m | （2394, 353） |
| fs | 32 | 0 | 钢板梁 | 22.6 m | （-3041, 7860） |
| fx | 162 | 0 | 钢架包混凝土 | 19.5 m | （-6230, 8626） |
| fx | 162 | 0 | 钢板梁 | 26.4 m | （-4834, 13259） |
| g | 26 | 0 | 桥头一小段，中间没有柱子 | 3.1 m | （-6420, 8496） |
| g | 26 | 0 | 钢架包混凝土 | 17.0 m | （-6362, 8545） |
| g | 26 | 0 | 钢板梁 | 25.2 m | （-6499, 8408） |
| h | 222 | 0 | 钢架包混凝土 | 27.0 m | （8675, 18143） |
| h | 222 | 0 | 钢板梁 | 23.1 m | （9327, 17374） |
| j | 624 | 0 | 钢板梁 | 28.9 m | （-1204, 5945） |
| l | 208 | 0 | 桥头一小段，中间没有柱子 | 8.0 m | （1751, 10136） |
| l | 208 | 0 | 钢板梁 | 22.3 m | （1815, 10467） |
| m | 367 | 0 | 桥头一小段，中间没有柱子 | 14.6 m | （2460, 4577） |
| m | 367 | 0 | 钢板梁 | 29.5 m | （304, 5659） |
| n | 289 | 0 | 钢板梁 | 23.0 m | （-709, -911） |
| q | 245 | 0 | 桥头一小段，中间没有柱子 | 11.5 m | （-3442, 13865） |
| q | 245 | 0 | 钢板梁 | 27.5 m | （-3092, 18596） |
| r | 9 | 0 | 钢板梁 | 21.3 m | （-1407, 77） |
| si | 524 | 0 | 桥头一小段，中间没有柱子 | 16.4 m | （-14771, 17803） |
| si | 524 | 0 | 钢板梁 | 23.1 m | （-20053, 22406） |
| w | 61 | 0 | 钢板梁 | 26.8 m | （-1588, 2） |
| z | 362 | 0 | 钢板梁 | 27.9 m | （7530, 5556） |

## 每条街

“车道线上”“路缘里侧”两栏是现在各有几根柱子；街宽是画面用的，不是实测。

| 线 | 街 | 街宽 | 该立在 | 等级 | 来源 | 怎么来的 | 几排 | 车道线上 | 路缘里侧 | 别处 |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Broadway | 12.9 m | 车道线上 | 推定 | 维基共享资源，各条高架线的桥下照片分类（Underside of the …），这里给的是 7 号线那一类 | 照片只看得出西 228 街一带：柱子两边都有车。别的路段照同一条线推 | 168 | 249 | 29 | 56 |
| 1 | 10th Avenue | 14.4 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 62 | 80 | 42 | 2 |
| 1 | Nagle Avenue | 19.0 m | 车道线上 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 22 | 32 | 12 | 0 |
| 1 | 没有名字的街 | 8.9 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 5 | 3 | 5 | 2 |
| 2 | White Plains Road | 18.3 m | 车道线上 | 公开 | 纽约市交通局 White Plains Road 拥堵走廊研究，2013 年 3 月，第 11 至 13 页 | 路缘之间 60 至 80 英尺，柱子离路缘约 15 英尺，顺着街约 50 英尺一根 | 399 | 731 | 55 | 12 |
| 2 | Westchester Avenue | 21.3 m | 车道线上 | 公开 | 纽约市规划局 Bronx 东西走廊研究 | 写明柱子立在车行道里，说的是 6 号线那一段；2、5 号线那一段照同一条街推 | 96 | 181 | 10 | 1 |
| 2 | Southern Boulevard | 21.3 m | 车道线上 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 52 | 100 | 4 | 0 |
| 2 | Boston Road | 18.3 m | 车道线上 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 41 | 42 | 30 | 10 |
| 2 | Birchall Avenue | 12.3 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 14 | 3 | 25 | 0 |
| 3 | Livonia Avenue | 10.3 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 186 | 42 | 324 | 6 |
| 3 | East 98th Street | 11.5 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 49 | 5 | 88 | 5 |
| 4 | Jerome Avenue | 21.3 m | 车道线上 | 公开 | 纽约市规划局 Cromwell-Jerome 交通研究，2016 年 | 街宽约 60 英尺，柱子把每个方向的两条车道隔开 | 413 | 760 | 59 | 7 |
| 4 | River Avenue | 12.9 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 95 | 21 | 148 | 21 |
| 5 | Southern Boulevard | 21.3 m | 车道线上 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 44 | 82 | 6 | 0 |
| 5 | Westchester Avenue | 21.3 m | 车道线上 | 公开 | 纽约市规划局 Bronx 东西走廊研究 | 写明柱子立在车行道里，说的是 6 号线那一段；2、5 号线那一段照同一条街推 | 33 | 57 | 5 | 4 |
| 5 | Boston Road | 17.0 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 22 | 20 | 20 | 4 |
| 5 | Wilson Avenue | 9.9 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 4 | 4 | 2 | 2 |
| 6 | Westchester Avenue | 18.3 m | 车道线上 | 公开 | 纽约市规划局 Bronx 东西走廊研究 | 写明柱子立在车行道里，说的是 6 号线那一段；2、5 号线那一段照同一条街推 | 227 | 396 | 50 | 3 |
| 6x | Westchester Avenue | 18.3 m | 车道线上 | 公开 | 纽约市规划局 Bronx 东西走廊研究 | 写明柱子立在车行道里，说的是 6 号线那一段；2、5 号线那一段照同一条街推 | 164 | 282 | 29 | 14 |
| 6x | Whitlock Avenue | 14.2 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 20 | 6 | 24 | 4 |
| 7 | Roosevelt Avenue | 12.3 m | 路缘里侧 | 推定 | 维基共享资源，各条高架线的桥下照片分类（Underside of the …），这里给的是 7 号线那一类 | 照片只看得出 80 街口和 Woodside 一带：柱子在人行道边上，停车在它里侧。别的路段照同一条线推 | 61 | 0 | 120 | 2 |
| 7 | Queens Boulevard | 19.9 m | 车道线上 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 22 | 41 | 1 | 0 |
| 7 | 23rd Street | 12.3 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 19 | 3 | 35 | 0 |
| 7 | Davis Street | 12.3 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 10 | 2 | 18 | 0 |
| 7 | Queensboro Plaza | 13.4 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 3 | 3 | 1 | 2 |
| 7x | Roosevelt Avenue | 12.3 m | 路缘里侧 | 推定 | 维基共享资源，各条高架线的桥下照片分类（Underside of the …），这里给的是 7 号线那一类 | 照片只看得出 80 街口和 Woodside 一带：柱子在人行道边上，停车在它里侧。别的路段照同一条线推 | 372 | 32 | 678 | 34 |
| 7x | 23rd Street | 12.3 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 24 | 0 | 46 | 2 |
| 7x | Queens Boulevard | 18.9 m | 车道线上 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 17 | 27 | 1 | 4 |
| 7x | 没有名字的街 | 8.9 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 10 | 6 | 3 | 11 |
| 7x | Queensboro Plaza | 15.4 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 9 | 6 | 11 | 1 |
| a | Liberty Avenue | 13.5 m | 路缘里侧 | 推定 | 维基共享资源，各条高架线的桥下照片分类（Underside of the …），这里给的是 7 号线那一类 | 照片只看得出 Rockaway Boulevard 一带。别的路段照同一条线推 | 140 | 7 | 263 | 10 |
| af | Rockaway Freeway | 8.7 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 228 | 307 | 46 | 103 |
| af | Liberty Avenue | 13.5 m | 路缘里侧 | 推定 | 维基共享资源，各条高架线的桥下照片分类（Underside of the …），这里给的是 7 号线那一类 | 照片只看得出 Rockaway Boulevard 一带。别的路段照同一条线推 | 61 | 8 | 110 | 4 |
| af | 99th Street | 8.2 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 6 | 4 | 4 | 4 |
| b | Manhattan Bridge | 12.2 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 48 | 41 | 31 | 24 |
| b | Brighton Beach Avenue | 10.4 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 22 | 0 | 36 | 8 |
| d | New Utrecht Avenue | 13.5 m | 路缘里侧 | 公开 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 图 95 的说明就是柱子在路缘 | 262 | 24 | 474 | 26 |
| d | 86th Street | 18.3 m | 路缘里侧 | 推定 | 维基共享资源，各条高架线的桥下照片分类（Underside of the …），这里给的是 7 号线那一类 | 照片只看得出 Bay Parkway 一带。别的路段照同一条线推 | 133 | 48 | 200 | 18 |
| d | Stillwell Avenue | 18.3 m | 车道线上 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 71 | 111 | 29 | 2 |
| d | Manhattan Bridge | 12.2 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 52 | 50 | 37 | 17 |
| d | 10th Avenue | 12.3 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 12 | 5 | 15 | 4 |
| f | McDonald Avenue | 18.3 m | 车道线上 | 推定 | 维基共享资源，各条高架线的桥下照片分类（Underside of the …），这里给的是 7 号线那一类 | 照片只看得出 Avenue I 一带：柱子在车行道里，停车在它外侧。别的路段照同一条线推 | 346 | 607 | 47 | 38 |
| f | Shell Road | 10.4 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 52 | 16 | 85 | 3 |
| f | West 6th Street | 10.9 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 25 | 4 | 43 | 3 |
| f | Northern Boulevard | 19.9 m | 车道线上 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 15 | 30 | 0 | 0 |
| f | 9th Street | 11.0 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 6 | 4 | 5 | 3 |
| fx | McDonald Avenue | 18.3 m | 车道线上 | 推定 | 维基共享资源，各条高架线的桥下照片分类（Underside of the …），这里给的是 7 号线那一类 | 照片只看得出 Avenue I 一带：柱子在车行道里，停车在它外侧。别的路段照同一条线推 | 37 | 46 | 11 | 17 |
| fx | West 6th Street | 10.9 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 19 | 4 | 31 | 3 |
| fx | Shell Road | 10.4 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 4 | 2 | 6 | 0 |
| fx | 9th Street | 11.0 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 3 | 3 | 1 | 2 |
| h | Rockaway Freeway | 8.7 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 117 | 116 | 50 | 68 |
| j | Jamaica Avenue | 13.8 m | 路缘里侧 | 推定 | 维基共享资源，各条高架线的桥下照片分类（Underside of the …），这里给的是 7 号线那一类 | 照片只看得出 Richmond Hill 一带。别的路段照同一条线推 | 215 | 14 | 399 | 17 |
| j | Broadway | 17.8 m | 路缘里侧 | 公开 | 纽约市交通局 Broadway（布鲁克林）拥堵走廊研究，2015 年 12 月，第 16 页 | 写明街宽 42 英尺，柱子在人行道边上，个别在车行道里 | 175 | 8 | 320 | 22 |
| j | Fulton Street | 10.3 m | 路缘里侧 | 推定 | 维基共享资源，各条高架线的桥下照片分类（Underside of the …），这里给的是 7 号线那一类 | 照片只看得出 Norwood Avenue 一带。别的路段照同一条线推 | 103 | 11 | 192 | 3 |
| j | Crescent Street | 9.8 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 33 | 5 | 58 | 3 |
| l | Van Sinderen Avenue | 5.0 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 5 | 4 | 1 | 5 |
| m | Myrtle Avenue | 10.3 m | 路缘里侧 | 推定 | 维基共享资源，各条高架线的桥下照片分类（Underside of the …），这里给的是 7 号线那一类 | 照片只看得出 Central Avenue 一带。别的路段照同一条线推 | 113 | 11 | 195 | 20 |
| m | Palmetto Street | 9.3 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 38 | 3 | 71 | 2 |
| m | Broadway | 15.3 m | 路缘里侧 | 公开 | 纽约市交通局 Broadway（布鲁克林）拥堵走廊研究，2015 年 12 月，第 16 页 | 写明街宽 42 英尺，柱子在人行道边上，个别在车行道里 | 11 | 0 | 22 | 0 |
| n | 31st Street | 17.0 m | 车道线上 | 公开 | 纽约市交通局 31 街改造说明，2026 年 4 月，第 7、9 页横断面 | 街宽 60 英尺，每边停车 13 英尺、柱子 3 英尺、行车 14 英尺；Ditmars 大道以北没有柱子 | 167 | 330 | 2 | 2 |
| n | Manhattan Bridge | 10.4 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 57 | 42 | 60 | 12 |
| n | 没有名字的街 | 12.2 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 14 | 13 | 10 | 5 |
| n | Northern Boulevard | 19.9 m | 车道线上 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 4 | 5 | 2 | 1 |
| q | Brighton Beach Avenue | 10.4 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 53 | 8 | 93 | 5 |
| q | Manhattan Bridge | 10.4 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 46 | 31 | 46 | 15 |
| q | West Brighton Avenue | 9.9 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 14 | 9 | 19 | 0 |
| r | Northern Boulevard | 21.3 m | 车道线上 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 7 | 11 | 3 | 0 |
| si | Amboy Road | 11.5 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 3 | 5 | 0 | 1 |
| w | 31st Street | 17.0 m | 车道线上 | 公开 | 纽约市交通局 31 街改造说明，2026 年 4 月，第 7、9 页横断面 | 街宽 60 英尺，每边停车 13 英尺、柱子 3 英尺、行车 14 英尺；Ditmars 大道以北没有柱子 | 45 | 90 | 0 | 0 |
| w | 没有名字的街 | 12.2 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 4 | 4 | 2 | 2 |
| z | Broadway | 17.8 m | 路缘里侧 | 公开 | 纽约市交通局 Broadway（布鲁克林）拥堵走廊研究，2015 年 12 月，第 16 页 | 写明街宽 42 英尺，柱子在人行道边上，个别在车行道里 | 189 | 11 | 345 | 22 |
| z | Jamaica Avenue | 13.8 m | 路缘里侧 | 推定 | 维基共享资源，各条高架线的桥下照片分类（Underside of the …），这里给的是 7 号线那一类 | 照片只看得出 Richmond Hill 一带。别的路段照同一条线推 | 74 | 12 | 124 | 12 |
| z | Fulton Street | 10.3 m | 路缘里侧 | 推定 | 维基共享资源，各条高架线的桥下照片分类（Underside of the …），这里给的是 7 号线那一类 | 照片只看得出 Norwood Avenue 一带。别的路段照同一条线推 | 54 | 10 | 94 | 4 |
| z | Crescent Street | 9.8 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 6 | 1 | 11 | 0 |
| z | Alabama Avenue | 9.9 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 3 | 1 | 2 | 3 |

`piers.json` 的格式见 `src/line/pier-plan.ts`：`far` 的键是第几排；`near` 只记写明的第几段拱空了第几排。
