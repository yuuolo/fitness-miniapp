#!/usr/bin/env python3
"""
炼体宗 · 怪物动作打包：fetch_obj.py 下载的帧 → public/xiu/mon/<key>.png + mon.json

用法：python build-mon.py <源目录> <输出目录 deploy/server/public/xiu/mon>
源目录：<key>/<动作>/<帧号>.png（动作 idle / attack / hurt，首领另有 walk / cast），每个怪物一张图：一行一个动作。

mon.json：{"v": 版本, "mon": {key: {"src": "key.png", "w": 帧宽, "h": 帧高,
           "anims": {动作: {"row": 行, "n": 帧数, "ms": 每帧毫秒, "loop": 是否循环}}}}}
"""
import json
import os
import sys

from PIL import Image

# 动作：名字、每帧毫秒、是否循环（walk / cast 只有首领有：走位和吟唱）
ANIMS = [('idle', 120, True), ('attack', 70, False), ('hurt', 60, False), ('walk', 100, True), ('cast', 90, True)]


def main(src, out):
    os.makedirs(out, exist_ok=True)
    meta_path = os.path.join(out, 'mon.json')
    try:
        old = json.load(open(meta_path, encoding='utf-8'))
    except (OSError, ValueError):
        old = {}
    meta = {'v': int(old.get('v', 0)) + 1, 'mon': {}}
    for key in sorted(os.listdir(src)):
        rows = []
        for an, ms, loop in ANIMS:
            d = os.path.join(src, key, an)
            if not os.path.isdir(d):
                continue
            fs = sorted(f for f in os.listdir(d) if f.endswith('.png'))
            rows.append((an, ms, loop, [Image.open(os.path.join(d, f)).convert('RGBA') for f in fs]))
        if not rows:
            continue
        w, h = rows[0][3][0].size
        cols = max(len(r[3]) for r in rows)
        sheet = Image.new('RGBA', (w * cols, h * len(rows)), (0, 0, 0, 0))
        anims = {}
        for ri, (an, ms, loop, ims) in enumerate(rows):
            for i, im in enumerate(ims):
                sheet.alpha_composite(im, (i * w, ri * h))
            anims[an] = {'row': ri, 'n': len(ims), 'ms': ms, 'loop': loop}
        sheet.quantize(colors=256, method=Image.Quantize.FASTOCTREE).save(os.path.join(out, key + '.png'), optimize=True)
        meta['mon'][key] = {'src': key + '.png', 'w': w, 'h': h, 'anims': anims}
        print(key, w, h, {a: v['n'] for a, v in anims.items()}, os.path.getsize(os.path.join(out, key + '.png')), 'bytes')
    open(meta_path, 'w', encoding='utf-8').write(json.dumps(meta, ensure_ascii=False, separators=(',', ':')))
    print('mon.json v', meta['v'])


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
