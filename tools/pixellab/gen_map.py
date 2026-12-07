#!/usr/bin/env python3
"""
世界地图素材生成（文字修仙扩展第一期）。

用法：
  python gen_map.py draft <输出目录> [张数]     create_image_pixen 草稿（每张 1 次），384x680 竖图，整张地图
  python gen_map.py pro <输出目录> <风格参考图>  create_image_pro_from_style 正式版（按回执计费）
生成后人工挑图，放进 deploy/server/public/xiu/map/。区域布局见设定草案「世界地图方案」：
上北下南，五行方位——中土山门、东木灵谷、西金万剑山、北水北冥寒潭、南火炎狱火山。
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from gen_scene_layers import submit, fetch  # noqa: E402

LAYOUT = (
    'An illustrated top-down xianxia fantasy world map for a vertical mobile game, seen from high above like a hand-painted map, '
    'pixel art, natural colours, eleven clearly separated regions laid out in a 3 by 4 grid. '
    'TOP-LEFT corner: a gloomy red-black canyon with jagged rocks and a faint red glow. '
    'TOP-CENTER: a dark blue frozen lake with ice floes and a sunken palace ruin in it. '
    'TOP-RIGHT corner: one tall peak rising above a sea of white clouds with a small pavilion on its summit. '
    'MIDDLE-LEFT: a cluster of sharp grey stone peaks with many giant swords stuck into the rock. '
    'EXACT CENTER: a large green mountain with a martial sect compound, tiered temple halls with grey tiled roofs, a long stone stair, '
    'and behind it a thin tall peak topped by a small round stone altar. '
    'MIDDLE-RIGHT: a lush green valley with dense trees and terraced herb fields. '
    'LOWER-LEFT: a long winding dirt road through low hills with a small roadside waystation. '
    'LOWER-CENTER: a small market town of tiled roofs and red lanterns at the foot of the central mountain. '
    'LOWER-RIGHT: the blue sea with one small misty island. '
    'BOTTOM-CENTER at the bottom edge: a smoking red volcano. '
    'dirt roads connect the regions to the central mountain, no text, no labels, no characters'
)


def main():
    mode, out = sys.argv[1], sys.argv[2]
    os.makedirs(out, exist_ok=True)
    if mode == 'draft':
        n = int(sys.argv[3]) if len(sys.argv) > 3 else 2
        jobs = []
        for i in range(n):
            job, r = submit('create_image_pixen', {'description': LAYOUT, 'width': 384, 'height': 680,
                                                   'view': 'high top-down', 'detail': 'highly detailed', 'seed': int(os.environ.get('SEED0', 1000)) + i})
            print('submitted', job)
            jobs.append(job)
        for i, job in enumerate(jobs):
            fetch(job, os.path.join(out, 'draft_%d.png' % i))
            print('saved draft_%d.png' % i)
    else:
        raise SystemExit('unknown mode')


if __name__ == '__main__':
    main()
