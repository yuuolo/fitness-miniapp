#!/usr/bin/env python3
"""
把整张战斗背景抠成「地面层」：上方天空（洪水填充浅色像素，像素画的深色描边会挡住，树和石柱保留）
+ 浮岛下方按手画轮廓切掉，露出后面的远景 / 中景视差层。
用法：python tools/scene/cut_floor.py <场景 key>   （读 public/xiu/mj/<key>_bg.png，写 <key>_floor.png）
"""
import colorsys
import os
import sys
from collections import deque
from PIL import Image, ImageDraw

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')
CUTS = {
    # sky_max_y：天空洪水只填到这一行；island：浮岛下半部轮廓（美术像素，左到右），轮廓外面全切
    'lingu': {
        'sky_max_y': 140,
        # 围栏后面这一块：远山 / 雾也一起切掉（颜色放宽），露出远景层
        'mount_box': (78, 0, 214, 152),
        'island_from_y': 296,
        'island': [(0, 296), (6, 336), (24, 360), (36, 392), (52, 428), (80, 462), (124, 486), (168, 482), (200, 458),
                   (222, 424), (238, 392), (256, 368), (276, 346), (288, 326), (288, 296)],
    }
}


def skyish(p):
    r, g, b = [c / 255 for c in p[:3]]
    h, l, s = colorsys.rgb_to_hls(r, g, b)
    # 天空 / 云 / 远山：亮、或偏青灰低饱和
    return l > 0.62 or (l > 0.42 and s < 0.28 and b >= g * 0.92)


def mountish(p):
    r, g, b = [c / 255 for c in p[:3]]
    h, l, s = colorsys.rgb_to_hls(r, g, b)
    return l > 0.3 and s < 0.48


def main(key):
    C = CUTS[key]
    src = os.path.join(ROOT, 'deploy/server/public/xiu/mj/%s_bg.png' % key)
    im = Image.open(src).convert('RGBA')
    W, H = im.size
    px = im.load()
    cut = [[False] * W for _ in range(H)]
    q = deque((x, 0) for x in range(W) if skyish(px[x, 0]))
    for x, y in q:
        cut[y][x] = True
    while q:
        x, y = q.popleft()
        for nx, ny in ((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)):
            if not (0 <= nx < W and 0 <= ny < min(H, C['sky_max_y'])) or cut[ny][nx]:
                continue
            mb = C.get('mount_box')
            inbox = mb and mb[0] <= nx < mb[2] and mb[1] <= ny < mb[3]
            if skyish(px[nx, ny]) or (inbox and mountish(px[nx, ny])):
                cut[ny][nx] = True
                q.append((nx, ny))
    # 浮岛轮廓：多边形以内保留
    keep = Image.new('L', (W, H), 0)
    poly = C['island'] + [(W, C['island_from_y']), (W, 0), (0, 0)]
    ImageDraw.Draw(keep).polygon(poly, fill=255)
    kp = keep.load()
    n = 0
    for y in range(H):
        for x in range(W):
            if cut[y][x] or kp[x, y] == 0:
                px[x, y] = (0, 0, 0, 0)
                n += 1
    out = os.path.join(ROOT, 'deploy/server/public/xiu/mj/%s_floor.png' % key)
    im.save(out, optimize=True)
    print(out, 'cut %.0f%%' % (n * 100 / (W * H)))


if __name__ == '__main__':
    main(sys.argv[1])
