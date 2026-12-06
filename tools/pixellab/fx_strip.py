# 从光环特效每帧里抠掉导出时带进去的定尺寸角色（像素完全一致的才抠，特效盖在人身上的部分保留）
import json, sys
import numpy as np
from PIL import Image
fxdir, spr_path = sys.argv[1], sys.argv[2]
STRICT = {'guard'}
meta = json.load(open(fxdir + '/fx.json', encoding='utf-8'))
spr = np.asarray(Image.open(spr_path).convert('RGBA')).astype(int)
ys, xs = np.where(spr[:, :, 3] > 0)
spr = spr[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
sm = spr[:, :, 3] > 0
sh, sw = sm.shape
for key in sys.argv[3:]:
    e = meta['fx'][key] if 'fx' in meta else meta[key]
    im = np.asarray(Image.open(fxdir + '/' + e['src']).convert('RGBA')).astype(int).copy()
    fw, fh = e['w'], e['h']
    for i in range(e['n']):
        x0, y0 = (i % e['cols']) * fw, (i // e['cols']) * fh
        fr = im[y0:y0 + fh, x0:x0 + fw]
        best = (0, 0, 0)
        for oy in range(0, fh - sh + 1):
            for ox in range(0, fw - sw + 1):
                win = fr[oy:oy + sh, ox:ox + sw]
                eq = (np.abs(win[:, :, :3] - spr[:, :, :3]).sum(axis=2) <= 30) & (win[:, :, 3] > 200) & sm
                c = int(eq.sum())
                if c > best[0]:
                    best = (c, ox, oy)
        c, ox, oy = best
        win = fr[oy:oy + sh, ox:ox + sw]
        # 人形轮廓内：颜色和人物本身接近的都抠掉（调色板量化会让颜色偏一点），差得多的是盖在人身上的特效，保留
        eq = (np.abs(win[:, :, :3] - spr[:, :, :3]).sum(axis=2) <= 90) & sm
        if key in STRICT:
            # 人和金光混在一起的：轮廓（外扩 1 像素）内只留明显的金色光
            big = sm.copy()
            for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                big |= np.roll(sm, (dy, dx), axis=(0, 1))
            r, g, b = win[:, :, 0], win[:, :, 1], win[:, :, 2]
            gold = (r > 170) & (g > 0.72 * r) & (b < 0.45 * r)
            eq = big & ~gold
        win[eq, 3] = 0
        if i == 0:
            print(key, 'match', c, '/', int(sm.sum()), 'at', ox, oy)
    im[im[:, :, 3] == 0] = 0
    Image.fromarray(im.astype(np.uint8)).save(fxdir + '/' + e['src'], optimize=True)
