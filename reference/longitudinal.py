"""独立参考算例。TypeScript 内核不得调用或照抄本文件，只比对输出。
只用标准库。运行：python3 -I reference/longitudinal.py  →  写 reference/expected.json"""
import json, math, pathlib
ROOT = pathlib.Path(__file__).resolve().parent.parent
G = 9.81
# 参数含义与来源等级见 docs/03-资料与证据.md
T = dict(massAw0T=290.0, passengerAw2=2480, passengerKg=60.0, rotary=0.08, lengthM=188.42, axles=32, cars=8, frontAreaM2=11.4,
         startAccelMs2=0.92, powerKW=4560.0, efficiency=0.95, fullServiceMs2=1.0, emergencyMs2=1.3, jerkMs3=0.75, tunnelDragFactor=2.0)
HALF = 94.21  # 公开里程按站中心处理，车头停车点 = 站中心 + 半列车长
STATIONS = [("徐家汇", 10957.0+HALF), ("衡山路", 12430.0+HALF), ("常熟路", 13586.0+HALF)]
CODES = [(10700.0, 80), (12800.0, 65), (13900.0, 65)]          # 起点里程、速度码；推定
CURVES = [(c["fromM"], c["toM"], c["radiusM"]) for c in json.loads((ROOT/"data/lines/cn-shanghai-1/alignment.seed.json").read_text())["curvesFitted"]]
PROFILE = [(10700.0, 0.0), (11057.0, 0.0), (11693.5, -1.9095), (12330.0, 0.0), (12530.0, 0.0), (13008.0, -1.434), (13486.0, 0.0), (13900.0, 0.0)]  # 里程、相对高程；3‰ 推定
def mass(load): return T["massAw0T"] + (T["passengerAw2"]*T["passengerKg"]/1000 if load == "AW2" else 0)
def z(x):
    for (a, za), (b, zb) in zip(PROFILE, PROFILE[1:]):
        if a <= x <= b: return za + (zb-za)*(x-a)/(b-a)
    return PROFILE[0][1] if x < PROFILE[0][0] else PROFILE[-1][1]
def davis_kn(m, kmh):
    return (6.4*m + 130*T["axles"] + 0.14*m*kmh + T["tunnelDragFactor"]*(0.046+0.0065*(T["cars"]-1))*T["frontAreaM2"]*kmh**2)/1000
def line_kn(m, front):
    tail = front - T["lengthM"]
    grade = m*G*(z(front)-z(tail))/T["lengthM"]
    curve = sum(max(0, min(front, b)-max(tail, a))/T["lengthM"]*m*G*0.6/r for a, b, r in CURVES)
    return grade, curve
def traction_kn(me, v):  # 起动段按载重补偿，之后恒功率
    f0 = me*T["startAccelMs2"]
    return f0 if v <= 0 else min(f0, T["powerKW"]*T["efficiency"]/v)
def code(x): return [c for a, c in CODES if a <= x][-1]
class Train:
    """h ∈ [-1,1]：正为牵引比例，负为常用制动比例。施力按冲击率限制，位置用梯形积分。"""
    def __init__(s, load="AW2", x=0.0, v=0.0, line=False, resist=True, dt=0.02, jerk=True):
        s.m, s.x, s.v, s.line, s.resist, s.dt, s.jerk = mass(load), x, v, line, resist, dt, jerk
        s.me = s.m*(1+T["rotary"]); s.f = 0.0; s.t = 0.0; s.a = 0.0
    def step(s, h, eb=False):
        want = -s.me*T["emergencyMs2"] if eb else (h*traction_kn(s.me, s.v) if h >= 0 else h*s.me*T["fullServiceMs2"])
        d = s.me*T["jerkMs3"]*s.dt
        s.f = want if (eb or not s.jerk) else s.f + max(-d, min(d, want-s.f))
        if s.f > 0: s.f = min(s.f, traction_kn(s.me, s.v))
        r = davis_kn(s.m, s.v*3.6) if s.resist else 0.0
        g, c = line_kn(s.m, s.x) if s.line else (0.0, 0.0)
        s.a = (s.f - r - c - g)/s.me
        v1 = s.v + s.a*s.dt
        if v1 <= 0 and s.a < 0:
            s.x += s.v*s.v/(-2*s.a); s.t += s.v/(-s.a); s.v = 0.0; return
        s.x += (s.v+v1)/2*s.dt; s.v = v1; s.t += s.dt
def stop(kmh, h=-1.0, eb=False, **k):
    q = Train(v=kmh/3.6, **k)
    while q.v > 0: q.step(h, eb)
    return round(q.x, 3), round(q.t, 3)
def accelerate(kmh, load, dt=0.02):
    q = Train(load, dt=dt)
    while q.v*3.6 < kmh: q.step(1.0)
    return round(q.t, 2), round(q.x, 2)
def run(i, load="AW2", dt=0.02, brake=0.8):
    """理想驾驶：满牵引到限速下 2 km/h，巡航，按 brake 减速度抛物线进站。"""
    a, b = STATIONS[i][1], STATIONS[i+1][1]; half = 0.0
    q = Train(load, x=a, line=True, dt=dt); top = 0.0
    while q.x < b - 0.001 and q.t < 400:
        left = b - q.x
        vb = math.sqrt(2*brake*left)
        ahead = min([math.sqrt((c/3.6-2/3.6)**2 + 2*brake*max(0, s-q.x-5)) for s, c in CODES if s > q.x] + [99])
        cap = min(code(q.x)/3.6 - 2/3.6, ahead)
        tgt = min(cap, vb)
        want = 1.5*(tgt-q.v) + (-brake if vb < cap and q.v > vb-0.6 else 0)
        g, c = line_kn(q.m, q.x); need = q.me*want + davis_kn(q.m, q.v*3.6) + g + c
        h = max(-1, min(1, need/traction_kn(q.me, q.v) if need > 0 else need/(q.me*T["fullServiceMs2"])))
        q.step(h); top = max(top, q.v*3.6)
        if q.v <= 0.02 and left < 2: break
        if q.v == 0 and q.t > 5: break
    return dict(section=STATIONS[i][0]+"→"+STATIONS[i+1][0], load=load, runS=round(q.t, 1), topKmh=round(top, 1), endErrorM=round(q.x-b, 2))
def main():
    out = dict(note="由 reference/longitudinal.py 生成；参数含推定值，只用于核对实现，不代表真实列车", params=T, massT={k: mass(k) for k in ("AW0", "AW2")}, dtS=0.02)
    out["analyticStop"] = [dict(fromKmh=v, decel=a, distanceM=round((v/3.6)**2/2/a, 3), timeS=round(v/3.6/a, 3)) for v, a in ((80, 1.0), (65, 1.0), (45, 1.0), (80, 0.97), (80, 1.3))]
    out["stopNoResistanceNoJerk"] = [dict(fromKmh=v, distanceM=stop(v, resist=False, jerk=False)[0]) for v in (80, 65, 45)]
    out["fullServiceStop"] = [dict(fromKmh=v, load=l, distanceM=stop(v, load=l)[0], timeS=stop(v, load=l)[1]) for v in (80, 65, 45, 20) for l in ("AW0", "AW2")]
    out["emergencyStop"] = [dict(fromKmh=80, load=l, distanceM=stop(80, eb=True, load=l)[0], timeS=stop(80, eb=True, load=l)[1]) for l in ("AW0", "AW2")]
    out["accelerate"] = [dict(toKmh=v, load=l, timeS=accelerate(v, l)[0], distanceM=accelerate(v, l)[1]) for v in (40, 60, 80) for l in ("AW0", "AW2")]
    out["resistanceKN"] = [dict(kmh=v, load="AW2", kN=round(davis_kn(mass("AW2"), v), 3)) for v in (0, 20, 45, 65, 80)]
    out["lineForcesKN"] = [dict(frontM=x, load="AW2", gradeKN=round(line_kn(mass("AW2"), x)[0], 3), curveKN=round(line_kn(mass("AW2"), x)[1], 3)) for x in (11000, 11400, 12200, 12800, 13300, 13680)]
    out["idealRun"] = [run(i, l) for i in (0, 1) for l in ("AW0", "AW2")]
    out["stepConvergence"] = dict(stop80_dt20ms=stop(80)[0], stop80_dt1ms=stop(80, dt=0.001)[0], run0_dt20ms=run(0)["runS"], run0_dt5ms=run(0, dt=0.005)["runS"])
    steps = [80, 65, 45, 20, 0]; safety = []
    for hi, lo in zip(steps, steps[1:]):  # 每降一级：4 s 无动作 + 0.715 m/s² 保证制动
        safety.append(dict(fromKmh=hi, toKmh=lo, worstCaseM=round(hi/3.6*4 + ((hi/3.6)**2-(lo/3.6)**2)/2/0.715, 1)))
    out["codeStepDistance"] = safety
    (ROOT/"reference/expected.json").write_text(json.dumps(out, ensure_ascii=False, indent=1)+"\n")
    for k, v in out.items():
        if k not in ("params", "note"): print(k, json.dumps(v, ensure_ascii=False))
if __name__ == "__main__": main()
