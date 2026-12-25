"""由 OSM 折线生成 1 号线三站种子数据。只用标准库。运行：python3 -I reference/build_seed.py"""
import json, math, pathlib
ROOT = pathlib.Path(__file__).resolve().parent.parent
raw = json.loads((ROOT / "data/sources/osm-line1-northbound.json").read_text())
way = next(e for e in raw["elements"] if e["type"] == "way")
nodes = {e["id"]: e for e in raw["elements"] if e["type"] == "node"}
STOPS = [("xujiahui", "徐家汇", 3800386187, 10957), ("hengshan-road", "衡山路", 3800385628, 12430), ("changshu-road", "常熟路", 3800385611, 13586)]
O = (31.206437, 121.441963)  # 局部坐标原点取衡山路站
KX, KY = 111320 * math.cos(math.radians(O[0])), 110900.0
def xy(p): return ((p["lon"] - O[1]) * KX, (p["lat"] - O[0]) * KY)
P = [xy(p) for p in way["geometry"]]
S = [0.0]
for a, b in zip(P, P[1:]): S.append(S[-1] + math.dist(a, b))
def project(q):
    best = None
    for i, (a, b) in enumerate(zip(P, P[1:])):
        dx, dy = b[0] - a[0], b[1] - a[1]
        t = max(0, min(1, ((q[0]-a[0])*dx + (q[1]-a[1])*dy) / (dx*dx + dy*dy)))
        d = math.dist(q, (a[0] + t*dx, a[1] + t*dy))
        if best is None or d < best[0]: best = (d, S[i] + t*math.hypot(dx, dy))
    return best[1]
raw_s = [project(xy(nodes[n])) for _, _, n, _ in STOPS]
def chain(s):  # 分段缩放，让车站正好落在公开里程上
    i = 0 if s < raw_s[1] else 1
    k = (STOPS[i+1][3] - STOPS[i][3]) / (raw_s[i+1] - raw_s[i])
    return STOPS[i][3] + (s - raw_s[i]) * k
def circle(pts):  # Kasa 最小二乘圆拟合
    n = len(pts); mx = sum(p[0] for p in pts)/n; my = sum(p[1] for p in pts)/n
    u = [(p[0]-mx, p[1]-my) for p in pts]
    suu = sum(a*a for a, _ in u); svv = sum(b*b for _, b in u); suv = sum(a*b for a, b in u)
    p1 = sum(a**3 + a*b*b for a, b in u)/2; p2 = sum(b**3 + b*a*a for a, b in u)/2
    det = suu*svv - suv*suv; cx = (p1*svv - p2*suv)/det; cy = (p2*suu - p1*suv)/det
    r = math.sqrt(cx*cx + cy*cy + (suu+svv)/n)
    return r, max(abs(math.hypot(a-cx, b-cy) - r) for a, b in u)
def heading(i): return math.degrees(math.atan2(P[i+1][0]-P[i][0], P[i+1][1]-P[i][1]))
print("站间：OSM 与公开里程")
for i in range(2):
    o = raw_s[i+1]-raw_s[i]; c = STOPS[i+1][3]-STOPS[i][3]; print(f"  {STOPS[i][1]}-{STOPS[i+1][1]} OSM {o:.0f} m 公开 {c} m 差 {100*(o/c-1):+.2f}%")
idx = [i for i in range(len(P)) if raw_s[0]-260 <= S[i] <= raw_s[2]+260]; idx = [idx[0]-1] + idx + [idx[-1]+1]  # 两端各多留一点，供车尾和终点外延伸
curves = []
for name, lo, hi in (("C1", 4390, 4580), ("C2", 5860, 6140), ("C3", 6350, 6790)):
    ii = [i for i in range(len(P)) if lo <= S[i] <= hi]
    r, e = circle([P[i] for i in ii]); turn = (heading(ii[-1]) - heading(ii[0]-1) + 180) % 360 - 180
    curves.append(dict(id=name, fromM=round(chain(S[ii[0]])), toM=round(chain(S[ii[-1]])), radiusM=round(r), hand="right" if turn > 0 else "left", turnDeg=round(turn, 1), fitErrorM=round(e, 1)))
    print(" ", curves[-1], "3.91*sqrt(R) =", round(3.91*math.sqrt(r), 1), "km/h")
geom = [dict(m=round(chain(S[i]), 1), x=round(P[i][0], 2), y=round(P[i][1], 2)) for i in idx]
pts = {"origin": dict(lat=O[0], lon=O[1], note="x 向东，y 向北，单位米"), "attribution": raw["source"], "sourceUrl": raw["url"], "osmBase": raw["osm_base"], "polyline": geom, "curvesFitted": curves}
(ROOT / "data/lines/cn-shanghai-1/alignment.seed.json").write_text(json.dumps(pts, ensure_ascii=False, indent=1) + "\n")
