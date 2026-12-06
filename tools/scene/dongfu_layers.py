#!/usr/bin/env python3
"""
洞府场景拆层：一张 288×512 的像素背景 → 动态洞府（pages/xiu 的 canvas）要用的几张图 + dongfu.json

用法：python dongfu_layers.py <背景图 public/xiu/bg/dongfu.png（864×1536 = 3 倍像素）> <输出目录 public/xiu/bg/dongfu>

页面从下往上叠：远景 → 雾带（横向慢慢飘）→ 松针（左右各一层，轻轻晃）→ 洞壁（洞口挖空，所以雾和松针只在洞口里看得见）
→ 水光帧动画 → 灯火闪烁 + 光晕 → 人物。白天 / 夜里各一套（夜里压暗偏蓝、灯火不变、洞外有月亮和星星）。

输出（都是 288×512 美术像素）：
  far_day/night.png      远景（松针位置用旁边的天和山补上）
  cave_day/night.png     洞壁和洞里的一切，洞口里的远景和松针挖空
  pine1/2_day/night.png  洞口左 / 右的松针
  stars1/2.png           夜空的星星（两层交替明暗）
  flame.png              提亮的灯火像素（闪烁时叠上去）
  mist.png               横向可平铺的雾带（576×72）
  water_pond/fall.png    水光帧图（横排 4 帧）
  dongfu.json            {v, w, h, lights:[{x,y,r,c}], herbs:[{x,y,r}], water:[{src,x,y,w,h,n}], cushion:[x,y], mist:[{y,h,dur,op,rev}]}

颜色划分靠调色板（这张图只有 47 种颜色）：远景那十来种颜色几乎只出现在洞口里。
"""
import json
import os
import sys
from collections import deque

import numpy as np
from PIL import Image, ImageDraw

# 洞口（美术像素坐标）：一个宽松的多边形，只用来限定「洞外」颜色的范围
ARCH = [(128, 156), (185, 156), (205, 166), (222, 190), (232, 230), (234, 300), (228, 330), (205, 345), (185, 372),
        (165, 386), (115, 386), (100, 370), (88, 330), (86, 260), (92, 205), (105, 178)]
FAR = {(225, 245, 219), (195, 225, 222), (126, 152, 153), (170, 212, 214), (155, 194, 207), (135, 173, 188), (180, 215, 230),
       (91, 120, 118), (116, 137, 128), (214, 237, 243), (71, 104, 103), (169, 163, 133), (247, 246, 207)}
SKY = {(225, 245, 219), (214, 237, 243), (195, 225, 222)}
GREEN = {(104, 126, 64), (144, 166, 79), (78, 95, 45), (57, 69, 39)}
TRUNK = {(40, 45, 43), (65, 64, 58), (97, 93, 80), (50, 70, 69)}
TEAL = {(92, 210, 199), (68, 176, 157), (56, 141, 126), (214, 237, 243), (180, 215, 230), (170, 212, 214)}
GLOW = {(92, 210, 199), (68, 176, 157), (214, 237, 243), (180, 215, 230)}   # 水池、冰晶花的青光
FLAME = {(247, 246, 207), (232, 218, 110), (232, 163, 63)}
FALLS = [(4, 330, 24, 400), (190, 224, 214, 266)]   # 两条瀑布的范围
POND = (0, 380, 100, 445)
CUSHION = (143, 456)
MOON = (196, 182)


def mask_of(a, colors):
    m = np.zeros(a.shape[:2], bool)
    for c in colors:
        m |= (a[:, :, 0] == c[0]) & (a[:, :, 1] == c[1]) & (a[:, :, 2] == c[2])
    return m


def dilate(m, r):
    out = m.copy()
    for _ in range(r):
        n = out.copy()
        n[1:] |= out[:-1]; n[:-1] |= out[1:]; n[:, 1:] |= out[:, :-1]; n[:, :-1] |= out[:, 1:]
        out = n
    return out


def rect(shape, box):
    m = np.zeros(shape, bool)
    x0, y0, x1, y1 = box
    m[y0:y1, x0:x1] = True
    return m


def save_mask(m, path):
    a = np.zeros(m.shape + (4,), np.uint8)
    a[m] = (255, 255, 255, 255)
    Image.fromarray(a).save(path, optimize=True)


def mist_strip(w=576, h=72, seed=7):
    """横向可平铺的雾带：几层正弦叠起来的团状浓度，按 4 级抖动成像素（和画面的像素风一致）"""
    rng = np.random.default_rng(seed)
    x = np.arange(w)[None, :]
    y = np.arange(h)[:, None]
    d = np.zeros((h, w))
    for k in range(6):
        f = (k + 1) * 2 * np.pi / w
        ph = rng.uniform(0, 2 * np.pi)
        cy = h * (0.35 + 0.3 * rng.random())
        amp = h * (0.12 + 0.1 * rng.random())
        top = cy + amp * np.sin(f * x + ph)
        thick = h * (0.18 + 0.1 * rng.random()) * (0.6 + 0.4 * np.sin(f * 2 * x + ph * 1.7))
        d += np.clip(1 - np.abs(y - top) / np.maximum(thick, 1), 0, 1) * (0.5 + 0.5 * rng.random())
    d = np.clip(d / d.max() * 1.3, 0, 1)
    bayer = np.array([[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]]) / 16
    th = np.tile(bayer, (h // 4 + 1, w // 4 + 1))[:h, :w]
    lv = np.floor(d * 4 + th) / 4
    a = np.zeros((h, w, 4), np.uint8)
    a[:, :, :3] = 255
    a[:, :, 3] = (np.clip(lv, 0, 1) * 200).astype(np.uint8)
    return Image.fromarray(a)


# 灯（美术像素坐标，人工标的）：x, y, 光晕半径, 颜色
LANTERNS = [(64, 122, 34, 'warm'), (102, 86, 26, 'teal'), (205, 82, 32, 'warm'), (234, 122, 26, 'teal'),
            (258, 184, 28, 'teal'), (41, 238, 32, 'warm'), (263, 416, 24, 'warm'), (75, 288, 12, 'warm')]
# 发光的灵草 / 水边的冰晶花：慢慢明暗
HERBS = [(263, 350, 16), (240, 300, 14), (10, 392, 14), (74, 424, 12), (24, 470, 16)]


def night_of(a, keep, far):
    """夜景：按亮度压暗、偏蓝；灯火像素不动；洞外的天空换成深蓝渐变"""
    rgb = a[:, :, :3].astype(float)
    lum = rgb @ np.array([0.3, 0.55, 0.15]) / 255
    out = np.empty_like(rgb)
    tint = np.array([0.62, 0.74, 1.18])
    out[:] = (lum[:, :, None] * 0.42 * tint + np.array([0.035, 0.04, 0.085])) * 255
    # 洞外远景：比洞里亮一点（月光），天空单独换色
    out[far] = (lum[far][:, None] * 0.55 * np.array([0.6, 0.75, 1.15]) + np.array([0.05, 0.07, 0.14])) * 255
    out[keep] = rgb[keep]
    # 灯和灵草周围的光：按距离把原色混回来（夜里灯下是亮的）
    H, W = lum.shape
    yy, xx = np.mgrid[0:H, 0:W]
    w = np.zeros((H, W))
    for x, y, r, c in LANTERNS:
        w = np.maximum(w, np.clip(1 - np.hypot(xx - x, yy - y) / (r * 1.1), 0, 1) ** 1.3 * 0.85)
    for x, y, r in HERBS:
        w = np.maximum(w, np.clip(1 - np.hypot(xx - x, yy - y) / (r * 1.4), 0, 1) * 0.75)
    glow = mask_of(a, GLOW) & ~far
    w[glow] = np.maximum(w[glow], 0.8)
    out = out * (1 - w[:, :, None]) + rgb * w[:, :, None]
    return np.clip(out, 0, 255)


def water_frames(a, water, n=4):
    """水光：瀑布是往下走的亮条，水池是斜着移动的波光；只画提亮的像素（白色半透明）"""
    H, W = water.shape
    ys, xs = np.where(water)
    frames = []
    rng = np.random.default_rng(3)
    jitter = rng.integers(0, 8, W)
    lum = a[:, :, :3].mean(axis=2)
    for k in range(n):
        f = np.zeros((H, W, 4), np.uint8)
        for y, x in zip(ys, xs):
            fall = any(b[0] <= x < b[2] and b[1] <= y < b[3] for b in FALLS)
            if fall:
                on = (y - 2 * k + jitter[x]) % 8 < 2
                al = 150
            else:
                on = np.sin(x * 0.9 + np.sin(y * 0.7) * 2.5 - k * np.pi / 2) > 0.93 and (x * 7 + y * 3) % 5 < 2
                al = 90
            if on:
                f[y, x] = (235, 255, 252, al)
        frames.append(f)
    return frames


def sheet_of(frames, box):
    x0, y0, x1, y1 = box
    w, h = x1 - x0, y1 - y0
    sh = Image.new('RGBA', (w * len(frames), h), (0, 0, 0, 0))
    for i, f in enumerate(frames):
        sh.alpha_composite(Image.fromarray(f[y0:y1, x0:x1]), (i * w, 0))
    return sh


def stars_of(sky, seed, n=26):
    rng = np.random.default_rng(seed)
    ys, xs = np.where(sky)
    a = np.zeros(sky.shape + (4,), np.uint8)
    for i in rng.choice(len(ys), n, replace=False):
        y, x = ys[i], xs[i]
        a[y, x] = (255, 250, 220, 255)
        if rng.random() < 0.25:   # 大一点的星：十字
            for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0)):
                if sky[y + dy, x + dx]:
                    a[y + dy, x + dx] = (200, 210, 255, 150)
    return Image.fromarray(a)


def main(src, out):
    os.makedirs(out, exist_ok=True)
    im = Image.open(src).convert('RGBA')
    if im.width != 288:
        im = im.resize((288, 512), Image.NEAREST)
    a = np.asarray(im).astype(int)
    H, W = a.shape[:2]
    pm = Image.new('L', (W, H), 0)
    ImageDraw.Draw(pm).polygon(ARCH, fill=1)
    P = np.asarray(pm).astype(bool)

    far = P & mask_of(a, FAR)
    sky = P & mask_of(a, SKY) & (np.arange(H)[:, None] < 300)
    pine = P & mask_of(a, GREEN)          # 只动松针，树干留在洞壁层
    hole = far | pine                       # 洞壁层上挖掉的部分：远景 + 松针
    falls = np.zeros((H, W), bool)
    for b in FALLS:
        falls |= rect((H, W), b)
    water = (mask_of(a, TEAL) & (rect((H, W), POND) | rect((H, W), FALLS[0]))) | (falls & far & (a.mean(axis=2) > 190))
    flame = mask_of(a, FLAME) & ~P

    # 远景底图：松针像素用同一行左右最近的远景颜色补（松针晃 1 像素时露出来的是天和山）
    base = a.copy()
    ys, xs = np.where(pine)
    for y, x in zip(ys, xs):
        for d in range(1, 40):
            hit = None
            for nx in (x - d, x + d):
                if 0 <= nx < W and far[y, nx]:
                    hit = a[y, nx]; break
            if hit is not None:
                base[y, x] = hit; break

    def save(arr, name):
        Image.fromarray(np.asarray(arr).astype(np.uint8)).save(os.path.join(out, name), optimize=True)

    def layer(src_arr, m):
        r = np.zeros((H, W, 4), np.uint8); r[m] = src_arr[m]; r[m, 3] = 255
        return r

    cave = a.copy(); cave[hole, 3] = 0
    pine_l = pine & (np.arange(W)[None, :] < 160)
    # 白天
    save(base, 'far_day.png')
    save(cave, 'cave_day.png')
    save(layer(a, pine_l), 'pine1_day.png')
    save(layer(a, pine & ~pine_l), 'pine2_day.png')
    # 夜里：灯火像素保持原色
    keep = flame | dilate(flame, 1) & (a[:, :, :3].mean(axis=2) > 150)
    nb = base.copy(); nb[:, :, :3] = night_of(base, np.zeros_like(keep), far | pine)
    # 月亮：洞口右上方
    mx, my = MOON
    yy, xx = np.mgrid[0:H, 0:W]
    dd = np.hypot(xx - mx, yy - my)
    halo = P & (dd < 13) & (dd >= 7)
    nb[halo, :3] = np.clip(nb[halo, :3] * 1.25 + 12, 0, 255)
    disc = P & (dd < 7)
    nb[disc, :3] = (238, 236, 206)
    nb[P & (dd < 7) & (np.hypot(xx - mx - 2, yy - my + 1) < 6), :3] = (250, 248, 225)
    nb[P & (np.hypot(xx - mx + 2, yy - my - 2) < 1.6), :3] = (214, 212, 182)
    save(nb, 'far_night.png')
    nc = a.copy().astype(float); nc[:, :, :3] = night_of(a, keep, np.zeros_like(keep)); nc[hole, 3] = 0
    save(nc, 'cave_night.png')
    pn = np.dstack([night_of(a, np.zeros_like(keep), far | pine), a[:, :, 3]])
    save(layer(pn, pine_l), 'pine1_night.png')
    save(layer(pn, pine & ~pine_l), 'pine2_night.png')
    stars_of(sky & ~(dd < 14), 1).save(os.path.join(out, 'stars1.png'), optimize=True)
    stars_of(sky & ~(dd < 14), 2).save(os.path.join(out, 'stars2.png'), optimize=True)
    # 灯火：提亮的一层，闪烁时叠上去
    fl = np.zeros((H, W, 4), np.uint8)
    fl[flame, :3] = np.clip(a[flame, :3] * 0.5 + 140, 0, 255); fl[flame, 3] = 255
    save(fl, 'flame.png')
    mist_strip().save(os.path.join(out, 'mist.png'), optimize=True)

    # 水光：两块区域各一张横排的帧图
    wf = water_frames(a, water)
    anims = []
    for name, box in (('water_pond', (0, 326, 100, 446)), ('water_fall', (186, 220, 218, 270))):
        sheet_of(wf, box).save(os.path.join(out, name + '.png'), optimize=True)
        anims.append({'src': name + '.png', 'x': box[0], 'y': box[1], 'w': box[2] - box[0], 'h': box[3] - box[1], 'n': len(wf)})

    old = {}
    jp = os.path.join(out, 'dongfu.json')
    if os.path.exists(jp):
        old = json.load(open(jp, encoding='utf-8'))
    meta = {'v': int(old.get('v', 0)) + 1, 'w': W, 'h': H,
            'lights': [{'x': x, 'y': y, 'r': r, 'c': c} for x, y, r, c in LANTERNS],
            'herbs': [{'x': x, 'y': y, 'r': r} for x, y, r in HERBS],
            'water': anims, 'cushion': list(CUSHION),
            'mist': [{'y': 248, 'h': 72, 'dur': 120, 'op': 0.55}, {'y': 196, 'h': 72, 'dur': 170, 'op': 0.35, 'rev': 1}]}
    open(jp, 'w', encoding='utf-8').write(json.dumps(meta, ensure_ascii=False))
    print('far', int(far.sum()), 'pine', int(pine.sum()), 'water', int(water.sum()), 'flame', int(flame.sum()))


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
