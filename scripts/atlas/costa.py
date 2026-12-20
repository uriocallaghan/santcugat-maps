# python3 scripts/atlas/costa.py [dist] [src/costa.bin]   (numpy i opencv-python-headless)
# Costa de tot Catalunya en un sol vector. La terra és la unió de les 947 màscares publicades a 8 m; França i el País
# Valencià surten del relleu dels paquets de la frontera (cota > 0,5 m). El mar es dilata 24 m cap a terra: el terme obert
# conserva la seva vora exacta (mescla MAX a src/mar.js) i no queden escletxes negres entre la màscara i el vector.
# Escriu costa.bin i imprimeix l'origen (EAST, NORTH de src/costa.js) i els municipis que veuen mar (COASTAL de src/mar.js).
import glob, gzip, json, sys
import cv2, numpy as np
site = sys.argv[1] if len(sys.argv) > 1 else 'dist'; target = sys.argv[2] if len(sys.argv) > 2 else 'src/costa.bin'
S = 8; OX, OY = 3500, 5500                       # retall: només la meitat amb costa
fr = {}
for p in sorted(glob.glob(glob.escape(site) + '/atlas/*/current.json')):
    c = json.load(open(p)); m = c['meta']; a = m['atlas']
    fr[a['id']] = dict(dir=p[:-12] + c['version'] + '/', e=a['bbox']['minE'], n=a['bbox']['maxN'], size=m['size'], muni=m['muni'], grid=a.get('grid'))
E0 = min(f['e'] for f in fr.values()) - 16; N1 = max(f['n'] for f in fr.values()) + 16
W = int((max(f['e'] + f['size'] for f in fr.values()) + 16 - E0) / S) + 1 - OX
H = int((N1 - min(f['n'] - f['size'] for f in fr.values()) + 16) / S) + 1 - OY
def box(f): return round((f['e'] - E0) / S) - OX, round((N1 - f['n']) / S) - OY, round(f['size'] / S)
def put(dst, src, x, y):
    x0, y0 = max(0, x), max(0, y); s = dst[y0:y + src.shape[0], x0:x + src.shape[1]] if y + src.shape[0] > 0 and x + src.shape[1] > 0 else None
    if s is not None and s.size: np.maximum(s, src[y0 - y:y0 - y + s.shape[0], x0 - x:x0 - x + s.shape[1]], out=s)
L = np.zeros((H, W), np.uint8); el = np.full((H, W), -1, np.float32)
for f in fr.values():
    im = cv2.imread(f['dir'] + 'mask.webp')[:, :, 2]; k = f['size'] / im.shape[0] / S; n = round(f['size'] / S)
    x, y = (f['e'] - E0) / S, (N1 - f['n']) / S; x0, y0 = int(x), int(y)
    put(L, cv2.warpAffine(im, np.float32([[k, 0, x - x0 + k / 2 - .5], [0, k, y - y0 + k / 2 - .5]]), (n + 2, n + 2), flags=cv2.INTER_LINEAR), x0 - OX, y0 - OY)
    if f['grid'] and ((f['e'] + f['size'] > 505000 and f['n'] > 4688000) or (f['n'] - f['size'] < 4492000 and f['e'] + f['size'] > 278000)):
        g = np.cumsum(np.frombuffer(gzip.open(f['dir'] + 'grid.bin.gz').read(), '<i4')).reshape(f['grid'], -1).astype(np.float32) / 100
        x, y, n = box(f); put(el, cv2.resize(g, (n, n), interpolation=cv2.INTER_LINEAR), x, y)
cat = L >= 90
def parts(a, **k): n, lab, st, _ = cv2.connectedComponentsWithStats(a, **k); return n, lab, st
n, lab, st = parts(cv2.morphologyEx(((~cat) & (el > .5)).astype(np.uint8), cv2.MORPH_OPEN, np.ones((5, 5), np.uint8)))
raw = ((~cat) & ~np.isin(lab, [i for i in range(1, n) if st[i, 4] > 15000])).astype(np.uint8)
_, yP, _ = box(fr['171387']); xA, yA, kA = box(fr['430043'])      # Portbou i Alcanar: més enllà no hi ha cap marc
raw[:yP] = 0; raw[yA + kA:, :xA + 900] = 0; raw[(el < 0) & (np.arange(W)[None] < xA + 1)] = 0
n, lab, st = parts(cv2.morphologyEx(raw, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8)), connectivity=4)
main = lab[14500, 26500]; assert main and st[main, 4] > 1e8
sea = (lab == main).astype(np.uint8); near = cv2.dilate(sea, np.ones((121, 121), np.uint8))
for i in range(1, n):                            # dàrsenes tancades: més de 3 ha, a menys de 480 m del mar
    x, y, w, h, area = st[i]; s = np.s_[y:y + h, x:x + w]
    if i != main and area >= 470 and near[s][lab[s] == i].any(): sea[s][lab[s] == i] = 1
for _ in range(12): sea = cv2.dilate(sea, np.ones((3, 3), np.uint8)) & raw     # cales i canals estrets
cs, _ = cv2.findContours(cv2.dilate(sea, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7))), cv2.RETR_CCOMP, cv2.CHAIN_APPROX_NONE)
rings = [r for r in (cv2.approxPolyDP(c, 1.5, True)[:, 0] for c in cs if cv2.contourArea(c) > 60) if len(r) > 2]
out = bytearray()
def put_int(v):
    v = v * 2 if v >= 0 else -v * 2 - 1
    while v > 127: out.append(v & 127 | 128); v >>= 7
    out.append(v)
x = y = 0
for r in rings:
    put_int(len(r))
    for a, b in r.tolist(): put_int(a - x); put_int(b - y); x, y = a, b
check = np.zeros((H, W), np.uint8); cv2.fillPoly(check, rings, 1); assert not ((sea == 1) & (check == 0)).any()
open(target, 'wb').write(gzip.compress(bytes(out), 9, mtime=0))
ids = []
for i, f in fr.items():
    x, y, _ = box(f); a, b, c, d = (int(v / S) for v in f['muni'])
    if check[max(0, y + b):max(0, y + d), max(0, x + a):max(0, x + c)].sum() > 20: ids.append(i)
print(json.dumps(dict(EAST=E0 + OX * S, NORTH=N1 - OY * S, vertexs=sum(map(len, rings)), municipis=len(ids), ids=' '.join(ids))))
