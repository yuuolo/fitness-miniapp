#!/usr/bin/env python3
"""
洞府打坐小人：和战斗里同一个纸娃娃（同一套法袍换色、同一套发色），坐在蒲团上慢慢呼吸。

用法：python build-seat.py <源目录 src> <输出目录 public/xiu/char>（先跑 build-char.py，要用它的 meta.json 和发型图）
源：src/seat/<体型>/south_<i>.png（PixelLab skeleton-v3 打坐动作，朝南 4 帧；男修 meditate2、女修 meditate）
输出：char/seat/<体型>_<法袍品质>_<发型 key>.png（横排 4 帧，用第 1、2、3、2 帧循环；第二行是同样的帧睁着眼），meta.json 的 seat（另存一份 seat/seat.json）：
  { "<体型>": { "cell": [w, h], "n": 4, "base": [x, y]（坐的位置：格子里最下面一行的中点） } }
"""
import importlib.util
import json
import os
import sys

import numpy as np
from PIL import Image

_spec = importlib.util.spec_from_file_location('bc', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'build-char.py'))
bc = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(bc)

HAIR_KEYS = bc.HAIR_KEYS
ORDER = [1, 2, 3, 2]
# 睁眼：从站姿（睁着眼）里取眼睛和眉毛那一块，按每帧找到的头的位置贴到打坐帧上。
# 相对站姿头顶锚点的方框 (x0, y0, x1, y1)
EYES = {'m': (-7, 10, 8, 16), 'f': (-6, 20, 8, 27)}


def main(src, out):
    meta_path = os.path.join(out, 'meta.json')
    meta = json.load(open(meta_path, encoding='utf-8'))
    recolor = json.load(open(os.path.join(src, 'recolor.json'), encoding='utf-8'))
    os.makedirs(os.path.join(out, 'seat'), exist_ok=True)
    seat = {}
    for body in sorted(os.listdir(os.path.join(src, 'seat'))):
        sd = os.path.join(src, 'seat', body)
        raw = [bc.load(os.path.join(sd, 'south_%d.png' % i)) for i in ORDER]
        rot = bc.load(os.path.join(src, 'bodies', body, '0', 'rot', 'south.png'))
        # 男修是光头底模：每帧找头，发型按头顶锚点贴上去
        anc = bc.top_anchor(rot)
        patch, origin = bc.head_patch(rot, anc, h=14 if body == 'm' else 24)
        heads, offs = [], []
        for a in raw:
            # 坐下后头低了很多：从这一帧的头顶开始找
            t = bc.top_anchor(a)
            guess = (int(round(t[0] - anc[0])), int(t[1] - anc[1]))
            off, _ = bc.match(a, patch, origin, guess, False)
            offs.append(off)
            heads.append((anc[0] + off[0], anc[1] + off[1]))
        # 睁眼版：每帧贴上站姿的眼睛
        ex0, ey0, ex1, ey1 = EYES[body]
        ax, ay = int(round(anc[0])), anc[1]
        eye = rot[ay + ey0:ay + ey1, ax + ex0:ax + ex1]
        opened = []
        for a, off in zip(raw, offs):
            b = a.copy()
            y, x = ay + ey0 + off[1], ax + ex0 + off[0]
            b[y:y + eye.shape[0], x:x + eye.shape[1]] = eye
            opened.append(b)
        rc = recolor.get(body + '/0')
        hr = rc.get('hair') if rc else None
        variants = []
        for hk in HAIR_KEYS:
            color = hk.split('_')[1] if '_' in hk else ''
            if body == 'm':
                hm = meta['hair'].get(hk)
                if not hm or hm.get('body', 'm') != 'm':
                    continue
                variants.append((hk, hm, None))
            else:
                if color and not (hr and color in hr['tints']):
                    continue
                variants.append((hk, None, hr['tints'][color] if color else None))
        frames = {}
        for hk, hm, htint in variants:
            fr = []
            for i, a in enumerate(raw + opened):
                i = i % len(raw)
                im = Image.fromarray(a.astype(np.uint8))
                if body == 'm':
                    hw, hh = hm['cell']
                    hair = Image.open(os.path.join(out, hm['src'])).convert('RGBA').crop((0, 0, hw, hh))
                    ha = hm['anchor'][0]
                    x, y = int(round(heads[i][0] - ha[0])), int(round(heads[i][1] - ha[1]))
                    im.alpha_composite(hair.crop((max(0, -x), max(0, -y), hw, hh)), (max(0, x), max(0, y)))
                fr.append(im)
            frames[hk] = (fr, htint)
        # 所有帧共用的格子
        boxes = [f.getbbox() for fr, _ in frames.values() for f in fr]
        x0 = max(0, min(b[0] for b in boxes) - 1)
        y0 = max(0, min(b[1] for b in boxes) - 1)
        x1 = max(b[2] for b in boxes) + 1
        y1 = max(b[3] for b in boxes)
        cw, ch = x1 - x0, y1 - y0
        for hk, (fr, htint) in frames.items():
            # 两行：上面闭眼呼吸，下面同样的帧睁着眼
            n = len(raw)
            sheet = Image.new('RGBA', (cw * n, ch * 2), (0, 0, 0, 0))
            for i, f in enumerate(fr):
                sheet.alpha_composite(f.crop((x0, y0, x1, y1)), ((i % n) * cw, (i // n) * ch))
            colors = set(map(tuple, np.asarray(sheet)[:, :, :3][np.asarray(sheet)[:, :, 3] > 0].tolist()))
            hair_tab = bc.recolor_table(colors, hr['match'], htint) if htint else {}
            for q in ['0'] + (sorted(rc['tints']) if rc else []):
                table = bc.recolor_table(colors, rc['match'], rc['tints'][q]) if q != '0' else {}
                table.update(hair_tab)
                bc.save_png(bc.apply_table(sheet, table) if table else sheet, os.path.join(out, 'seat', '%s_%s_%s.png' % (body, q, hk)))
        bot = np.asarray(frames[next(iter(frames))][0][0].crop((x0, y0, x1, y1)))[:, :, 3] > 0
        ys = np.where(bot.any(axis=1))[0]
        xs = np.where(bot[ys[-1] - 6:ys[-1] + 1].any(axis=0))[0]
        seat[body] = {'cell': [cw, ch], 'n': len(ORDER), 'base': [round(float(xs.mean()), 1), int(ys[-1]) + 1], 'hairs': list(frames)}
        print(body, 'cell', cw, ch, 'variants', len(frames))
    meta['seat'] = seat
    # 洞府页只要这一小段，单独存一份（不用下整个 meta.json）
    open(os.path.join(out, 'seat', 'seat.json'), 'w', encoding='utf-8').write(json.dumps({'v': int(meta.get('v', 0)) + 1, 'seat': seat}, separators=(',', ':')))
    meta['v'] = int(meta.get('v', 0)) + 1
    open(meta_path, 'w', encoding='utf-8').write(json.dumps(meta, ensure_ascii=False, separators=(',', ':'), default=lambda o: o.item()))


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
