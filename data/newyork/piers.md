# 高架的柱子立在哪

© OpenStreetMap contributors，ODbL 1.0。由 `tools/bents.ts` 生成，街道、线网、桥的资料或规则改了就重跑它。

- **一排排的位置是推定**：每一排实际立在哪里没有逐排查。先照 `street-style.json` 里那种桥的排距排，再照下面的规则落脚。
- **不碍着什么**：车走的线两边各 1.3 m（公交车半宽）、停着的车、斑马线、路口中间、国铁股道中线两侧各 2.44 m。又大又斜的路口，离中心 9 m 以外、没有车经过的边角可以立；交通局的资料里，默特尔大道与百老汇路口的柱子就立在路口里。另外不骑在路缘上；大院、编组场和停车场里的小路没有画车流，实在没有别处才立。
- **压在街上面的，照那条街的真实做法**：车道线上，或者路缘里侧的人行道边上，左右各一根。没有列到的街照 1915 年设计论文按街宽推。论文写明：车行道 60 英尺的立在路里，左右相距 26 英尺；44 英尺及以下的立在路缘里侧 1 英尺 8 英寸。中间的宽度论文没写，按它要求的柱子离路缘至少 15 英尺推：26 加两个 15 是 56 英尺，17.1 米以上才立在路里。最长一跨论文只说路口常要 60 英尺以上、70 英尺以上梁高加到 78 英寸，没有给上限；按 78 英寸梁、跨高比 15 推成 29.7 米。
- **立不下怎么办**：整排顺着桥挪，最多挪半个排距；再不行换同一条街上的另一种站法；还不行找最近的空地；最后才省掉这一排。一串几排放在一起排，跨度尽量匀。最长一跨不过 29.7 m（推定）。轨道、桥面、车站都不动。

| | 车走的线 | 停着的车 | 斑马线 | 路口中间 | 国铁 | 骑着路缘 | 小路 |
|---|---|---|---|---|---|---|---|
| 照排距硬排 | 3285 | 748 | 196 | 402 | 20 | 512 | 19 |
| 现在 | 0 | 0 | 0 | 0 | 0 | 0 | 11 |

共 6840 排：只横着挪 2459，顺着桥挪 3405，省掉 3；最长一跨 钢板梁 29.5 m、混凝土拱 39.8 m、桥头一小段，中间没有柱子 27.2 m、钢架包混凝土 27.6 m，最宽的横梁 30.4 m。

## 每条线

最长一跨是沿着画出来的桥面一步步量的，桁架的孔照公开资料、不算在里面。柱子由并排的几条线合用时，记在最近的那条线上。

| 线 | 几排 | 省掉 | 哪种桥 | 最长一跨 | 在哪 |
|---|---|---|---|---|---|
| 1 | 275 | 0 | 钢板梁 | 28.5 m | （-31, -12568） |
| 2 | 735 | 0 | 钢板梁 | 28.5 m | （5893, -17049） |
| 3 | 244 | 0 | 钢板梁 | 27.5 m | （34, 9766） |
| 4 | 555 | 0 | 钢板梁 | 28.0 m | （902, -11294） |
| 5 | 138 | 0 | 钢板梁 | 28.0 m | （2056, -8070） |
| 6 | 250 | 0 | 钢板梁 | 29.5 m | （4003, -8888） |
| 6x | 247 | 0 | 钢板梁 | 29.5 m | （3975, -8881） |
| 7 | 129 | 1 | 混凝土拱 | 39.8 m | （-542, 656） |
| 7 | 129 | 1 | 钢板梁 | 29.0 m | （2422, 349） |
| 7x | 474 | 2 | 混凝土拱 | 39.8 m | （-504, 670） |
| 7x | 474 | 2 | 钢板梁 | 28.5 m | （-1210, 455） |
| a | 157 | 0 | 钢板梁 | 29.4 m | （6649, 7666） |
| af | 347 | 0 | 桥头一小段，中间没有柱子 | 27.2 m | （13927, 16205） |
| af | 347 | 0 | 钢架包混凝土 | 27.6 m | （12444, 17403） |
| af | 347 | 0 | 钢板梁 | 27.0 m | （5619, 7801） |
| b | 25 | 0 | 钢板梁 | 23.5 m | （-3442, 19126） |
| c | 3 | 0 | 钢板梁 | 16.5 m | （1513, 7982） |
| d | 570 | 0 | 钢板梁 | 28.0 m | （-6905, 15630） |
| f | 523 | 0 | 桥头一小段，中间没有柱子 | 18.3 m | （-6422, 8467） |
| f | 523 | 0 | 钢架包混凝土 | 21.0 m | （-5873, 8875） |
| f | 523 | 0 | 钢板梁 | 28.8 m | （2394, 353） |
| fx | 95 | 0 | 桥头一小段，中间没有柱子 | 24.9 m | （-6422, 8494） |
| fx | 95 | 0 | 钢架包混凝土 | 17.4 m | （-6059, 8738） |
| fx | 95 | 0 | 钢板梁 | 26.4 m | （-4834, 13259） |
| g | 58 | 0 | 钢架包混凝土 | 18.2 m | （-6409, 8506） |
| g | 58 | 0 | 钢板梁 | 27.4 m | （-5799, 8922） |
| h | 110 | 0 | 桥头一小段，中间没有柱子 | 24.8 m | （9005, 17976） |
| h | 110 | 0 | 钢架包混凝土 | 27.0 m | （8675, 18143） |
| h | 110 | 0 | 钢板梁 | 23.8 m | （7784, 18529） |
| j | 556 | 0 | 钢板梁 | 29.4 m | （7886, 5464） |
| l | 187 | 0 | 钢板梁 | 20.3 m | （1488, 8768） |
| m | 329 | 0 | 钢板梁 | 29.5 m | （304, 5659） |
| n | 220 | 0 | 钢板梁 | 23.8 m | （-1429, 85） |
| q | 123 | 0 | 钢板梁 | 25.1 m | （-5184, 19063） |
| r | 10 | 0 | 钢板梁 | 23.9 m | （-1405, 81） |
| si | 82 | 0 | 钢板梁 | 19.9 m | （-13117, 13344） |
| w | 61 | 0 | 钢板梁 | 27.0 m | （-1609, -15） |
| z | 337 | 0 | 钢板梁 | 29.5 m | （7916, 5466） |

## 每条街

“车道线上”“路缘里侧”两栏是现在各有几根柱子；街宽是画面用的，不是实测。

| 线 | 街 | 街宽 | 该立在 | 等级 | 来源 | 怎么来的 | 几排 | 车道线上 | 路缘里侧 | 别处 |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Broadway | 12.9 m | 车道线上 | 推定 | 维基共享资源，各条高架线的桥下照片分类（Underside of the …），这里给的是 7 号线那一类 | 照片只看得出西 228 街一带：柱子两边都有车。别的路段照同一条线推 | 155 | 238 | 28 | 44 |
| 1 | 10th Avenue | 14.4 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 62 | 80 | 42 | 2 |
| 1 | Nagle Avenue | 19.0 m | 车道线上 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 30 | 38 | 20 | 2 |
| 2 | White Plains Road | 18.3 m | 车道线上 | 公开 | 纽约市交通局 White Plains Road 拥堵走廊研究，2013 年 3 月，第 11 至 13 页 | 路缘之间 60 至 80 英尺，柱子离路缘约 15 英尺，顺着街约 50 英尺一根 | 399 | 731 | 55 | 12 |
| 2 | Westchester Avenue | 21.3 m | 车道线上 | 公开 | 纽约市规划局 Bronx 东西走廊研究 | 写明柱子立在车行道里，说的是 6 号线那一段；2、5 号线那一段照同一条街推 | 94 | 180 | 8 | 0 |
| 2 | Southern Boulevard | 21.3 m | 车道线上 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 52 | 100 | 4 | 0 |
| 2 | Boston Road | 18.3 m | 车道线上 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 41 | 41 | 30 | 11 |
| 2 | Birchall Avenue | 12.3 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 14 | 3 | 25 | 0 |
| 3 | Livonia Avenue | 10.3 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 186 | 44 | 322 | 6 |
| 3 | East 98th Street | 11.5 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 47 | 4 | 86 | 4 |
| 4 | Jerome Avenue | 21.3 m | 车道线上 | 公开 | 纽约市规划局 Cromwell-Jerome 交通研究，2016 年 | 街宽约 60 英尺，柱子把每个方向的两条车道隔开 | 413 | 760 | 59 | 7 |
| 4 | River Avenue | 12.9 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 90 | 21 | 138 | 21 |
| 5 | Southern Boulevard | 21.3 m | 车道线上 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 44 | 82 | 6 | 0 |
| 5 | Boston Road | 17.0 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 20 | 17 | 20 | 3 |
| 5 | Westchester Avenue | 21.3 m | 车道线上 | 公开 | 纽约市规划局 Bronx 东西走廊研究 | 写明柱子立在车行道里，说的是 6 号线那一段；2、5 号线那一段照同一条街推 | 20 | 37 | 3 | 0 |
| 6 | Westchester Avenue | 18.3 m | 车道线上 | 公开 | 纽约市规划局 Bronx 东西走廊研究 | 写明柱子立在车行道里，说的是 6 号线那一段；2、5 号线那一段照同一条街推 | 226 | 397 | 50 | 5 |
| 6 | Whitlock Avenue | 14.2 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 3 | 1 | 5 | 0 |
| 6x | Westchester Avenue | 18.3 m | 车道线上 | 公开 | 纽约市规划局 Bronx 东西走廊研究 | 写明柱子立在车行道里，说的是 6 号线那一段；2、5 号线那一段照同一条街推 | 164 | 283 | 29 | 16 |
| 6x | Whitlock Avenue | 14.2 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 37 | 5 | 64 | 5 |
| 6x | Bruckner Boulevard | 8.2 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 10 | 14 | 6 | 0 |
| 7 | Roosevelt Avenue | 13.8 m | 路缘里侧 | 推定 | 维基共享资源，各条高架线的桥下照片分类（Underside of the …），这里给的是 7 号线那一类 | 照片只看得出 80 街口和 Woodside 一带：柱子在人行道边上，停车在它里侧。别的路段照同一条线推 | 57 | 0 | 112 | 2 |
| 7 | Queens Boulevard | 19.9 m | 车道线上 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 22 | 41 | 1 | 0 |
| 7 | 23rd Street | 12.3 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 18 | 3 | 33 | 0 |
| 7 | Queensboro Plaza | 13.4 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 3 | 3 | 1 | 2 |
| 7x | Roosevelt Avenue | 12.3 m | 路缘里侧 | 推定 | 维基共享资源，各条高架线的桥下照片分类（Underside of the …），这里给的是 7 号线那一类 | 照片只看得出 80 街口和 Woodside 一带：柱子在人行道边上，停车在它里侧。别的路段照同一条线推 | 346 | 23 | 634 | 35 |
| 7x | 23rd Street | 12.3 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 24 | 0 | 46 | 2 |
| 7x | Queens Boulevard | 18.9 m | 车道线上 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 17 | 27 | 1 | 4 |
| 7x | 没有名字的街 | 8.9 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 10 | 6 | 3 | 11 |
| 7x | Queensboro Plaza | 7.5 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 9 | 2 | 12 | 4 |
| a | Liberty Avenue | 13.5 m | 路缘里侧 | 推定 | 维基共享资源，各条高架线的桥下照片分类（Underside of the …），这里给的是 7 号线那一类 | 照片只看得出 Rockaway Boulevard 一带。别的路段照同一条线推 | 146 | 8 | 274 | 10 |
| af | Rockaway Freeway | 8.2 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 213 | 287 | 38 | 101 |
| af | Liberty Avenue | 13.5 m | 路缘里侧 | 推定 | 维基共享资源，各条高架线的桥下照片分类（Underside of the …），这里给的是 7 号线那一类 | 照片只看得出 Rockaway Boulevard 一带。别的路段照同一条线推 | 50 | 5 | 93 | 2 |
| af | 99th Street | 8.2 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 6 | 4 | 4 | 4 |
| b | Brighton Beach Avenue | 10.4 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 23 | 1 | 36 | 9 |
| d | New Utrecht Avenue | 13.5 m | 路缘里侧 | 公开 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 图 95 的说明就是柱子在路缘 | 258 | 22 | 468 | 26 |
| d | 86th Street | 18.3 m | 路缘里侧 | 推定 | 维基共享资源，各条高架线的桥下照片分类（Underside of the …），这里给的是 7 号线那一类 | 照片只看得出 Bay Parkway 一带。别的路段照同一条线推 | 133 | 48 | 200 | 18 |
| d | Stillwell Avenue | 18.3 m | 车道线上 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 70 | 111 | 27 | 2 |
| f | McDonald Avenue | 18.3 m | 车道线上 | 推定 | 维基共享资源，各条高架线的桥下照片分类（Underside of the …），这里给的是 7 号线那一类 | 照片只看得出 Avenue I 一带：柱子在车行道里，停车在它外侧。别的路段照同一条线推 | 344 | 607 | 46 | 35 |
| f | Shell Road | 10.4 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 52 | 16 | 85 | 3 |
| f | West 6th Street | 10.9 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 25 | 4 | 43 | 3 |
| f | Northern Boulevard | 19.9 m | 车道线上 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 15 | 30 | 0 | 0 |
| f | 9th Street | 11.0 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 4 | 2 | 4 | 2 |
| fx | McDonald Avenue | 18.3 m | 车道线上 | 推定 | 维基共享资源，各条高架线的桥下照片分类（Underside of the …），这里给的是 7 号线那一类 | 照片只看得出 Avenue I 一带：柱子在车行道里，停车在它外侧。别的路段照同一条线推 | 36 | 45 | 11 | 16 |
| fx | West 6th Street | 10.9 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 19 | 4 | 31 | 3 |
| fx | Shell Road | 10.4 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 4 | 2 | 6 | 0 |
| h | Rockaway Freeway | 7.5 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 105 | 103 | 37 | 70 |
| j | Jamaica Avenue | 13.8 m | 路缘里侧 | 推定 | 维基共享资源，各条高架线的桥下照片分类（Underside of the …），这里给的是 7 号线那一类 | 照片只看得出 Richmond Hill 一带。别的路段照同一条线推 | 204 | 13 | 379 | 16 |
| j | Broadway | 17.8 m | 路缘里侧 | 公开 | 纽约市交通局 Broadway（布鲁克林）拥堵走廊研究，2015 年 12 月，第 16 页 | 写明街宽 42 英尺，柱子在人行道边上，个别在车行道里 | 176 | 7 | 325 | 20 |
| j | Fulton Street | 10.3 m | 路缘里侧 | 推定 | 维基共享资源，各条高架线的桥下照片分类（Underside of the …），这里给的是 7 号线那一类 | 照片只看得出 Norwood Avenue 一带。别的路段照同一条线推 | 103 | 11 | 192 | 3 |
| j | Crescent Street | 9.8 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 33 | 5 | 58 | 3 |
| l | Van Sinderen Avenue | 5.0 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 5 | 4 | 1 | 5 |
| m | Myrtle Avenue | 10.3 m | 路缘里侧 | 推定 | 维基共享资源，各条高架线的桥下照片分类（Underside of the …），这里给的是 7 号线那一类 | 照片只看得出 Central Avenue 一带。别的路段照同一条线推 | 113 | 11 | 195 | 20 |
| m | Palmetto Street | 9.3 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 38 | 3 | 71 | 2 |
| m | Broadway | 16.4 m | 路缘里侧 | 公开 | 纽约市交通局 Broadway（布鲁克林）拥堵走廊研究，2015 年 12 月，第 16 页 | 写明街宽 42 英尺，柱子在人行道边上，个别在车行道里 | 14 | 1 | 26 | 1 |
| n | 31st Street | 17.0 m | 车道线上 | 公开 | 纽约市交通局 31 街改造说明，2026 年 4 月，第 7、9 页横断面 | 街宽 60 英尺，每边停车 13 英尺、柱子 3 英尺、行车 14 英尺；Ditmars 大道以北没有柱子 | 167 | 330 | 2 | 2 |
| n | 没有名字的街 | 12.2 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 14 | 13 | 10 | 5 |
| n | Northern Boulevard | 19.9 m | 车道线上 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 3 | 4 | 2 | 0 |
| q | Brighton Beach Avenue | 10.4 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 58 | 12 | 99 | 5 |
| q | West Brighton Avenue | 9.9 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 14 | 9 | 19 | 0 |
| r | Northern Boulevard | 21.3 m | 车道线上 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 7 | 11 | 3 | 0 |
| w | 31st Street | 17.0 m | 车道线上 | 公开 | 纽约市交通局 31 街改造说明，2026 年 4 月，第 7、9 页横断面 | 街宽 60 英尺，每边停车 13 英尺、柱子 3 英尺、行车 14 英尺；Ditmars 大道以北没有柱子 | 45 | 90 | 0 | 0 |
| w | 没有名字的街 | 12.2 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 4 | 4 | 2 | 2 |
| z | Broadway | 12.3 m | 路缘里侧 | 公开 | 纽约市交通局 Broadway（布鲁克林）拥堵走廊研究，2015 年 12 月，第 16 页 | 写明街宽 42 英尺，柱子在人行道边上，个别在车行道里 | 185 | 10 | 339 | 21 |
| z | Jamaica Avenue | 13.8 m | 路缘里侧 | 推定 | 维基共享资源，各条高架线的桥下照片分类（Underside of the …），这里给的是 7 号线那一类 | 照片只看得出 Richmond Hill 一带。别的路段照同一条线推 | 72 | 12 | 120 | 12 |
| z | Fulton Street | 10.3 m | 路缘里侧 | 推定 | 维基共享资源，各条高架线的桥下照片分类（Underside of the …），这里给的是 7 号线那一类 | 照片只看得出 Norwood Avenue 一带。别的路段照同一条线推 | 54 | 10 | 94 | 4 |
| z | Crescent Street | 9.8 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 6 | 1 | 11 | 0 |
| z | Alabama Avenue | 9.9 m | 路缘里侧 | 推定 | Griest，Design of Steel Elevated Railways（Engineering News 1915-05-20），nycsubway.org 转录 | 没有查到，照论文的规则按街宽推 | 3 | 1 | 2 | 3 |

`piers.json` 的格式见 `src/line/pier-plan.ts`：`far` 的键是第几排；`near` 只记写明的第几段拱空了第几排。
