# 合成预览：按 fighter.js 的画法（发型按头顶锚点、兵器按手腕和小臂方向）把动作每帧拼成一张大图，人工检查位置
# 用法：python preview_char.py <输出目录 public/xiu/char> idle,jab,cross preview.png [兵器类型 品质，如 sword 4]
# 女修：环境变量 BODY=f（头发画在身上，没有发型图层）；TINT=0q3_silver 看换色版
import json
import math
import sys

from PIL import Image

out = sys.argv[1]
anims = sys.argv[2].split(',')
dest = sys.argv[3]
wtype = sys.argv[4] if len(sys.argv) > 4 else None
wq = sys.argv[5] if len(sys.argv) > 5 else '0'
M = json.load(open(out + '/meta.json', encoding='utf-8'))
import os
BODY = os.environ.get('BODY', 'm')
TINT = os.environ.get('TINT', '')
B = M['bodies'][BODY]
cw, ch = B['cell']
H = M['hair'][M['defaultHair'][BODY]] if BODY in M['defaultHair'] else None
hs = Image.open(out + '/' + H['src']).convert('RGBA') if H else None
hw, hh = H['cell'] if H else (0, 0)
W = None
if wtype:
    wm = M['weapons'][wtype][wq]
    _im = Image.open(out + '/' + wm['src']).convert('RGBA')
    _sc = wm.get('scale', 1)
    _im = _im.resize((max(1, round(_im.width * _sc)), max(1, round(_im.height * _sc))), Image.NEAREST)
    W = (_im, [round(wm['grip'][0] * _sc), round(wm['grip'][1] * _sc)])


def paste_weapon(cell, hand, pad):
    """兵器绕握把点旋转后贴到手腕上（和 canvas 的 translate + rotate 一样）"""
    img, grip = W
    big = Image.new('RGBA', (img.width * 3, img.height * 3 + 60), (0, 0, 0, 0))
    cx, cy = big.width // 2, big.height // 2
    big.alpha_composite(img, (cx - grip[0], cy - grip[1]))
    rot = big.rotate(-math.degrees(hand[2]), resample=Image.NEAREST, center=(cx, cy))
    cell.alpha_composite(rot, (int(round(hand[0] - cx)), pad + int(round(hand[1] - cy)))) if hand[0] - cx >= 0 and pad + hand[1] - cy >= 0 else \
        _paste_clip(cell, rot, int(round(hand[0] - cx)), pad + int(round(hand[1] - cy)))


def _paste_clip(dst, src, x, y):
    sx, sy = max(0, -x), max(0, -y)
    dst.alpha_composite(src.crop((sx, sy, src.width, src.height)), (max(0, x), max(0, y)))


rows = []
for an in anims:
    a = B['outfits']['0']['anims'][an]
    src = a['src'].replace('/0/', '/' + TINT + '/') if TINT else a['src']
    sh = Image.open(out + '/' + src).convert('RGBA')
    for r in range(5):
        row = Image.new('RGBA', (cw * a['n'], ch), (40, 44, 52, 255))
        for f in range(a['n']):
            PAD = 12
            cell = Image.new('RGBA', (cw, ch + PAD), (0, 0, 0, 0))
            hand = W and a.get('hand') and a['hand'][r][f]
            if hand and not hand[3]:
                paste_weapon(cell, hand, PAD)
            cell.alpha_composite(sh.crop((f * cw, r * ch, (f + 1) * cw, (r + 1) * ch)), (0, PAD))
            if H:
                hd = a['head'][r][f]
                ha = H['anchor'][r]
                hair = hs.crop((r * hw, 0, (r + 1) * hw, hh))
                _paste_clip(cell, hair, int(round(hd[0] - ha[0])), PAD + int(round(hd[1] - ha[1])))
            if hand and hand[3]:
                paste_weapon(cell, hand, PAD)
            row.alpha_composite(cell.crop((0, PAD - 8, cw, ch + PAD - 8)), (f * cw, 0))
            if f == a['hit']:
                for x in range(cw):
                    row.putpixel((f * cw + x, ch - 1), (255, 80, 80, 255))
        rows.append(row)
Wd = max(r.width for r in rows)
im = Image.new('RGBA', (Wd, ch * len(rows)), (20, 20, 24, 255))
for i, r in enumerate(rows):
    im.alpha_composite(r, (0, i * ch))
im.resize((im.width * 3, im.height * 3), Image.NEAREST).save(dest)
print(im.size)
