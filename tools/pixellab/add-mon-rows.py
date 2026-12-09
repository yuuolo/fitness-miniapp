#!/usr/bin/env python3
"""
给已经打包好的怪物图加动作 / 另起一张姿势图（不用重新下载原来的帧）。

用法：
  加行：python add-mon-rows.py <mon 目录> <key> <动作名> <帧目录> [每帧毫秒]
        帧目录里 0.png、1.png… 按序号排，尺寸要和这只怪原来的帧一样；加在图的最下面一行
  另起：python add-mon-rows.py <mon 目录> <key> --new <动作名=帧目录[@起-止]> ...
        比如赤鬃猪王四蹄着地的姿势比站姿宽（160×128），单独放 zhuwang_q.png：
        python add-mon-rows.py deploy/server/public/xiu/mon zhuwang_q --new stomp=src/zw/stomp@0-7 gallop=src/zw/gallop@1-8
mon.json 的 v 自动 +1（小程序据此换缓存）。

赤鬃猪王这几套的来历（PixelLab）：
  tusk（獠牙挑）：animate_object(v3) 在原物件上做，描述以 "tusk:" 开头，9 帧（0 站 → 5 压到最低 → 7 抬头 → 8 回站）
  zhuwang_q：edit_image_pro_flash 把待机首帧改画成侧面四蹄着地（远侧腿暗、近侧腿亮），左右各补 16px 透明成 160×128，
             再 animate_image_pixminimax（view=side, direction=east）各 8 帧：stomp 原地依次跺脚、gallop 四蹄狂奔
"""
import json
import os
import sys

from PIL import Image


def frames(d, rng=None):
    fs = sorted((f for f in os.listdir(d) if f.endswith('.png')), key=lambda f: int(os.path.splitext(f)[0]))
    if rng:
        a, b = rng
        fs = [f for f in fs if a <= int(os.path.splitext(f)[0]) <= b]
    return [Image.open(os.path.join(d, f)).convert('RGBA') for f in fs]


def save(out, key, sheet):
    sheet.quantize(colors=256, method=Image.Quantize.FASTOCTREE).save(os.path.join(out, key + '.png'), optimize=True)


def main():
    out, key = sys.argv[1], sys.argv[2]
    meta_path = os.path.join(out, 'mon.json')
    meta = json.load(open(meta_path, encoding='utf-8'))
    if sys.argv[3] == '--new':
        rows = []
        for spec in sys.argv[4:]:
            name, rest = spec.split('=', 1)
            d, rng = rest.split('@', 1) if '@' in rest else (rest, None)
            rows.append((name, frames(d, tuple(int(x) for x in rng.split('-')) if rng else None)))
        w, h = rows[0][1][0].size
        cols = max(len(r[1]) for r in rows)
        sheet = Image.new('RGBA', (w * cols, h * len(rows)), (0, 0, 0, 0))
        anims = {}
        for ri, (name, ims) in enumerate(rows):
            for i, im in enumerate(ims):
                sheet.alpha_composite(im, (i * w, ri * h))
            anims[name] = {'row': ri, 'n': len(ims), 'ms': 80, 'loop': True}
        save(out, key, sheet)
        meta['mon'][key] = {'src': key + '.png', 'w': w, 'h': h, 'anims': anims}
    else:
        name, d = sys.argv[3], sys.argv[4]
        ms = int(sys.argv[5]) if len(sys.argv) > 5 else 70
        M = meta['mon'][key]
        old = Image.open(os.path.join(out, M['src'])).convert('RGBA')
        ims = frames(d)
        assert ims[0].size == (M['w'], M['h']), 'frame size must match %dx%d' % (M['w'], M['h'])
        rows = old.size[1] // M['h']
        row = M['anims'][name]['row'] if name in M['anims'] else rows
        cols = max(old.size[0] // M['w'], len(ims))
        sheet = Image.new('RGBA', (cols * M['w'], max(rows, row + 1) * M['h']), (0, 0, 0, 0))
        sheet.alpha_composite(old, (0, 0))
        sheet.paste((0, 0, 0, 0), (0, row * M['h'], sheet.size[0], (row + 1) * M['h']))
        for i, im in enumerate(ims):
            sheet.alpha_composite(im, (i * M['w'], row * M['h']))
        save(out, key, sheet)
        M['anims'][name] = {'row': row, 'n': len(ims), 'ms': ms, 'loop': False}
    meta['v'] = int(meta.get('v', 0)) + 1
    open(meta_path, 'w', encoding='utf-8').write(json.dumps(meta, ensure_ascii=False, separators=(',', ':')))
    print(key, meta['mon'][key], 'v', meta['v'])


if __name__ == '__main__':
    main()
