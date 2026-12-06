#!/usr/bin/env python3
"""
炼体宗 · 特效打包：vfx_workbench 导出的特效（effect.png + effect.json）→ public/xiu/fx/<key>.png + fx.json

用法：python build-fx.py <源目录> <输出目录 deploy/server/public/xiu/fx>
源目录下每个特效一个子目录 <key>/，放 export 下载的 effect.png、effect.json，以及 info.json（{"name": 中文名, "loop": true/false}）。

fx.json：{"v": 版本, "fx": {key: {"src": "key.png", "w": 帧宽, "h": 帧高, "cols": 列数, "n": 帧数,
          "ms": 每帧毫秒, "ax": 锚点 x, "ay": 锚点 y, "loop": 是否循环, "name": 中文名}}}
锚点：飞行物是弹头（代码按飞行方向旋转），命中 / 爆炸是中心，光环 / 地面特效是脚底。
"""
import json
import os
import sys

from PIL import Image


def main(src, out):
    os.makedirs(out, exist_ok=True)
    meta_path = os.path.join(out, 'fx.json')
    try:
        old = json.load(open(meta_path, encoding='utf-8'))
    except (OSError, ValueError):
        old = {}
    meta = {'v': int(old.get('v', 0)) + 1, 'fx': {}}
    for key in sorted(os.listdir(src)):
        d = os.path.join(src, key)
        if not os.path.isfile(os.path.join(d, 'effect.json')):
            continue
        j = json.load(open(os.path.join(d, 'effect.json'), encoding='utf-8'))
        info = json.load(open(os.path.join(d, 'info.json'), encoding='utf-8')) if os.path.exists(os.path.join(d, 'info.json')) else {}
        frames = j['frames']
        f0 = frames[0]['frame']
        w, h = f0['w'], f0['h']
        sheet = Image.open(os.path.join(d, 'effect.png')).convert('RGBA')
        cols = sheet.width // w
        anc = j['meta'].get('anchor') or {'x': w // 2, 'y': h // 2}
        # 统一成 256 色调色板 PNG（体积小一半以上）
        sheet.quantize(colors=256, method=Image.Quantize.FASTOCTREE).save(os.path.join(out, key + '.png'), optimize=True)
        meta['fx'][key] = {
            'src': key + '.png', 'w': w, 'h': h, 'cols': cols, 'n': len(frames),
            'ms': frames[0].get('duration', 83), 'ax': anc['x'], 'ay': anc['y'],
            'loop': bool(info.get('loop')), 'name': info.get('name', key)
        }
        print(key, w, h, 'x', len(frames), 'loop' if info.get('loop') else 'once', os.path.getsize(os.path.join(out, key + '.png')), 'bytes')
    open(meta_path, 'w', encoding='utf-8').write(json.dumps(meta, ensure_ascii=False, separators=(',', ':')))
    print('fx.json v', meta['v'])


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
