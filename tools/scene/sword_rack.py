#!/usr/bin/env python3
"""
洞府剑架：装备了兵器，洞府里的剑架上就摆着那一把（没装就空着）。

用法：python sword_rack.py <剑架原图 tools/scene/rack.png> <纸娃娃目录 public/xiu/char> <洞府目录 public/xiu/bg/dongfu>
剑架是 PixelLab 生成的 64px 物件（3/4 视角，左托架低、右托架高），按背景的像素比例 1 倍摆；
剑用战斗里同一张兵器图，按人物的比例放大 2 倍，斜着搁在两个托架上。
输出：rack_none.png、rack_<品质 0~4>.png、rack_<…>_night.png（夜里压暗的版本），
并把摆放写进 dongfu.json 的 rack：{x, y（左上角，美术像素）, w, h, glow: [x, y]（剑身中点，画品质光晕用）}
"""
import json
import math
import os
import sys

import numpy as np
from PIL import Image

# 托架凹口（剑架裁掉空白后的坐标）
CRADLES = [(14.5, 13.0), (48.5, 6.0)]
SWORD_SCALE = 2
# 放在洞府地面上：剑架底边中点（美术像素）
AT = (232, 404)


def night(im):
    a = np.asarray(im).astype(float)
    a[:, :, :3] = a[:, :, :3] * np.array([0.5, 0.55, 0.75]) + np.array([6, 8, 20])
    return Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))


def main(rack_src, char_dir, out):
    rack = Image.open(rack_src).convert('RGBA')
    rack = rack.crop(rack.getbbox())
    meta = json.load(open(os.path.join(char_dir, 'meta.json'), encoding='utf-8'))
    (lx, ly), (rx, ry) = CRADLES
    ang = math.degrees(math.atan2(ry - ly, rx - lx))
    swords = {q: Image.open(os.path.join(char_dir, w['src'])).convert('RGBA') for q, w in meta['weapons']['sword'].items()}
    longest = max(s.width for s in swords.values()) * SWORD_SCALE
    W = max(rack.width, longest) + 8
    H = rack.height + 34
    ox, oy = (W - rack.width) // 2, H - rack.height
    mx, my = (lx + rx) / 2 + ox, (ly + ry) / 2 + oy
    outs = {'none': None}
    outs.update(swords)
    for q, sw in outs.items():
        c = Image.new('RGBA', (W, H), (0, 0, 0, 0))
        c.alpha_composite(rack, (ox, oy))
        if sw is not None:
            sw = sw.resize((sw.width * SWORD_SCALE, sw.height * SWORD_SCALE), Image.NEAREST)
            big = Image.new('RGBA', (sw.width * 2, sw.width * 2), (0, 0, 0, 0))
            cx = cy = sw.width
            big.alpha_composite(sw, (cx - sw.width // 2, cy - sw.height // 2))
            rot = big.rotate(-ang, resample=Image.NEAREST, center=(cx, cy))
            # 剑身压在托架凹口上：中心比凹口连线高四分之一个剑宽
            c.alpha_composite(rot, (int(round(mx - cx)), int(round(my - cy - sw.height * 0.25))))
        c.save(os.path.join(out, 'rack_%s.png' % q), optimize=True)
        night(c).save(os.path.join(out, 'rack_%s_night.png' % q), optimize=True)
    jp = os.path.join(out, 'dongfu.json')
    m = json.load(open(jp, encoding='utf-8'))
    m['rack'] = {'x': AT[0] - W // 2, 'y': AT[1] - H, 'w': W, 'h': H, 'glow': [round(AT[0] - W // 2 + mx, 1), round(AT[1] - H + my - 4, 1)]}
    m['v'] = int(m.get('v', 0)) + 1
    open(jp, 'w', encoding='utf-8').write(json.dumps(m, ensure_ascii=False))
    print('rack', m['rack'], 'angle', round(ang, 1))


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2], sys.argv[3])
