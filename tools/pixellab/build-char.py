#!/usr/bin/env python3
"""
炼体宗 · 纸娃娃角色素材打包：PixelLab 导出的逐帧 PNG → 序列帧大图 + meta.json（小程序 pages/trib/fighter.js 读）

用法：python build-char.py <源目录> <输出目录 public/xiu/char>

源目录结构（PixelLab 下载下来按这个摆）：
  bodies/<体型 m|f>/<衣着档 0|1|2>/rot/<方向>.png            —— 该套衣着的 8 方向站姿（只用 5 个方向）
  bodies/<体型>/<衣着档>/anim/<动作>/<方向>_<帧>.png          —— 动作帧（只要 5 个方向：南、东南、东、东北、北）
  hair/<发型 key>/<方向>.png                                  —— 发型图层（和光头底模的站姿对齐）
  hair/<发型 key>/base_<方向>.png                             —— 画这个发型时用的光头底模站姿（用来定锚点）
  hair/<发型 key>/body.txt                                    —— 这个发型属于哪个体型（m / f）
  recolor.json（可选）                                        —— 衣服按法宝品质换色，见下
  bodies/<体型>/<衣着档>/hand/<动作>.json（可选）              —— skel_char.py 估的右手腕 / 手肘，有了才画兵器
  weapons/<类型>/<品质>.png + <品质>.json（{"grip": [x, y]}）  —— 兵器图（水平、柄在左尖朝右）和手握的位置

衣服换色（和 pixelart_workbench 的 map_colors 同一个做法：只换衣服那一组颜色，逐色一一对应，明暗和描边不动）：
  recolor.json = {"m/0": {"match": {"hue": [205, 226], "sat": [0.09, 0.22], "light": [0.32, 0.68]},
                          "tints": {"1": {"hue": 140, "sat": 0.28}, ...}}}
  match 圈出衣服的色阶（HLS），tints 按品质给目标色相 / 饱和度；输出到 <体型>/<衣着档>q<品质>/，meta 里记在 outfits.<档>.tints。
  头发画在身上的体型（女修长发跟着动作飘，不能当头顶挂件贴）可以再加一组发色：
  "f/0": {"match": …, "tints": …, "hair": {"match": {…}, "tints": {"brown": {"hue": 25, "sat": 0.35}, …}}}
  输出 <体型>/<档>_<发色>/ 和 <体型>/<档>q<品质>_<发色>/（衣服和头发一起换），meta 记在 outfits.<档>.hairTints = [发色…]。

动作名用 fighter.js 里的：idle / run / jab / cross / upper / cast / hurt / die / breathe

发型怎么贴：底模是光头，每一帧在站姿头顶附近做模板匹配，找到头的位置（head），发型图按头顶锚点贴上去。
西南 / 西 / 西北不出图，播放时用东南 / 东 / 东北水平翻转。

meta.json：
{
  "v": 版本（图变了就 +1，小程序用它做缓存参数）,
  "bodies": { "m": { "cell": [w, h], "pivot": [脚底 x, y], "height": 身高像素,
                     "outfits": { "0": { "anims": { "idle": { "src": "m/0/idle.png", "n": 帧数, "hit": 打中那一帧（没有 -1）,
                                                          "head": [[[x, y] 每帧] 每个方向] } } } } } },
  "hair": { "topknot": { "src": "hair/topknot.png", "cell": [w, h], "anchor": [[x, y] 每个方向], "body": "m" } },
  "defaultHair": { "m": "topknot" }
}
"""
import json
import os
import sys

import colorsys
import math
import shutil

import numpy as np
from PIL import Image

DIRS = ['south', 'south-east', 'east', 'north-east', 'north']
ATTACKS = ('jab', 'cross', 'upper', 'cast', 'release', 'slash', 'stab', 'rising')
# 不出招时持剑的角度（度，屏幕坐标 y 向下，0 = 朝右）：剑尖朝上、略朝前，跑起来不会拖在地上
CARRY = {'south': -32, 'south-east': -38, 'east': -48, 'north-east': -58, 'north': -72}


def load(p):
    return np.asarray(Image.open(p).convert('RGBA')).astype(np.int16)


def recolor_table(colors, match, tint):
    """衣服色阶里的每个颜色 → 新颜色（保持明度，换色相、按比例换饱和度）"""
    out = {}
    for c in colors:
        h, l, s = colorsys.rgb_to_hls(c[0] / 255, c[1] / 255, c[2] / 255)
        hd = h * 360
        if match['hue'][0] <= hd <= match['hue'][1] and match['sat'][0] <= s <= match['sat'][1] and match['light'][0] <= l <= match['light'][1]:
            s2 = min(1, tint['sat'] * s / 0.14)
            # light 按比例提亮、lift 再整体加亮（深色头发换银发要用）
            r, g, b = colorsys.hls_to_rgb(tint['hue'] / 360, min(1, l * tint.get('light', 1) + tint.get('lift', 0)), s2)
            out[c] = (round(r * 255), round(g * 255), round(b * 255))
    return out


def apply_table(im, table):
    a = np.asarray(im.convert('RGBA')).copy()
    for src_c, dst_c in table.items():
        m = (a[:, :, 0] == src_c[0]) & (a[:, :, 1] == src_c[1]) & (a[:, :, 2] == src_c[2]) & (a[:, :, 3] > 0)
        a[m, 0], a[m, 1], a[m, 2] = dst_c
    return Image.fromarray(a)


def save_png(im, path):
    """像素图颜色少：转成 256 色调色板 PNG（体积约小一半以上）；颜色超过 256 时按八叉树量化"""
    im.quantize(colors=256, method=Image.Quantize.FASTOCTREE).save(path, optimize=True)


def top_anchor(a, rows=6):
    """站姿头顶锚点：最上面一行不透明像素的 y，和往下 rows 行的 x 平均"""
    ys = np.where(a[:, :, 3].max(axis=1) > 0)[0]
    if not len(ys):
        return None
    y0 = int(ys[0])
    xs = np.where(a[y0:y0 + rows, :, 3] > 0)[1]
    return (float(xs.mean()), y0)


def head_patch(rot, anc, w=11, h=14):
    """站姿里头部那一块（光头：从头顶往下 h 行，左右各 w 列）"""
    x0 = int(round(anc[0])) - w
    y0 = anc[1]
    patch = rot[y0:y0 + h, max(0, x0):x0 + 2 * w + 1]
    return patch, (max(0, x0), y0)


def match(frame, patch, origin, prev, wide):
    """在 frame 里找头：以 prev 偏移为中心搜索，返回最佳偏移 (dx, dy) 和差异分"""
    ph, pw = patch.shape[:2]
    mask = patch[:, :, 3] > 0
    if not mask.any():
        return prev, 1e9
    H, W = frame.shape[:2]
    best, bs = prev, 1e9
    r = 30 if wide else 14
    for dy in range(prev[1] - r, prev[1] + r + 1):
        y = origin[1] + dy
        if y < 0 or y + ph > H:
            continue
        for dx in range(prev[0] - r, prev[0] + r + 1):
            x = origin[0] + dx
            if x < 0 or x + pw > W:
                continue
            win = frame[y:y + ph, x:x + pw]
            wa = win[:, :, 3] > 0
            # 颜色差（只看头部像素）+ 透明度对不上的惩罚 + 离上一帧远一点的轻微惩罚
            diff = np.abs(win[:, :, :3] - patch[:, :, :3]).sum(axis=2)[mask].mean()
            miss = (wa != mask).mean() * 120
            dist = (abs(dx - prev[0]) + abs(dy - prev[1])) * 0.4
            sc = diff + miss + dist
            if sc < bs:
                bs, best = sc, (dx, dy)
    return best, bs


def reach_frame(frames):
    """出手最远的一帧：离身体中线最远的不透明像素"""
    best, bi = -1, -1
    for i, a in enumerate(frames):
        al = a[:, :, 3] > 0
        xs = np.where(al.any(axis=0))[0]
        if not len(xs):
            continue
        cx = a.shape[1] / 2
        d = max(abs(xs[0] - cx), abs(xs[-1] - cx))
        if d > best:
            best, bi = d, i
    return bi


HAIR_KEYS = ['topknot', 'topknot_brown', 'topknot_silver', 'topknot_navy']


def previews(out, meta):
    """形象定制页的小图：每个体型 × 发色一张（朝南待机第一帧，凡品法袍），preview/<体型>_<发型 key>.png"""
    res = {}
    os.makedirs(os.path.join(out, 'preview'), exist_ok=True)
    for body, B in meta['bodies'].items():
        cw, ch = B['cell']
        idle = B['outfits']['0']['anims']['idle']
        for hk in HAIR_KEYS:
            color = hk.split('_')[1] if '_' in hk else ''
            hair_tints = B['outfits']['0'].get('hairTints')
            if hair_tints is not None:
                # 头发画在身上：直接取换色版
                d = '0' + ('_' + color if color else '')
                if color and color not in hair_tints:
                    continue
                cell = Image.open(os.path.join(out, idle['src'].replace('/0/', '/' + d + '/'))).convert('RGBA').crop((0, 0, cw, ch))
            else:
                hm = meta['hair'].get(hk)
                if not hm or hm.get('body', 'm') != body:
                    continue
                cell = Image.open(os.path.join(out, idle['src'])).convert('RGBA').crop((0, 0, cw, ch))
                hw, hh = hm['cell']
                hair = Image.open(os.path.join(out, hm['src'])).convert('RGBA').crop((0, 0, hw, hh))
                hd, ha = idle['head'][0][0], hm['anchor'][0]
                big = Image.new('RGBA', (cw, ch), (0, 0, 0, 0))
                big.alpha_composite(cell)
                x, y = int(round(hd[0] - ha[0])), int(round(hd[1] - ha[1]))
                big.alpha_composite(hair.crop((max(0, -x), max(0, -y), hw, hh)), (max(0, x), max(0, y)))
                cell = big
            box = cell.getbbox()
            rel = 'preview/%s_%s.png' % (body, hk)
            cell.crop(box).save(os.path.join(out, rel), optimize=True)
            res['%s_%s' % (body, hk)] = rel
    return res


def main(src, out):
    meta_path = os.path.join(out, 'meta.json')
    try:
        old = json.load(open(meta_path, encoding='utf-8'))
    except (OSError, ValueError):
        old = {}
    meta = {'v': int(old.get('v', 0)) + 1, 'bodies': {}, 'hair': {}, 'defaultHair': {}}
    rc_path = os.path.join(src, 'recolor.json')
    recolor = json.load(open(rc_path, encoding='utf-8')) if os.path.exists(rc_path) else {}
    bdir = os.path.join(src, 'bodies')
    for body in sorted(os.listdir(bdir)):
        outfits = {}
        frames_all = {}   # (outfit, anim) -> [dir][frame] arrays
        rots = {}
        for of in sorted(os.listdir(os.path.join(bdir, body))):
            base = os.path.join(bdir, body, of)
            rots[of] = {d: load(os.path.join(base, 'rot', d + '.png')) for d in DIRS}
            for an in sorted(os.listdir(os.path.join(base, 'anim'))):
                ad = os.path.join(base, 'anim', an)
                per = []
                for d in DIRS:
                    fs = sorted([f for f in os.listdir(ad) if f.startswith(d + '_')], key=lambda f: int(f.rsplit('_', 1)[1].split('.')[0]))
                    per.append([load(os.path.join(ad, f)) for f in fs])
                n = min(len(p) for p in per)
                if n == 0:
                    print('skip (missing directions):', body, of, an)
                    continue
                frames_all[(of, an)] = [p[:n] for p in per]
        # 模板动作和站姿是 88px 画布，skeleton-v3 动作（施法、剑招、倒地、女修跑 / 直拳 / 上勾拳）是 128px 画布，
        # 人物都在画布正中。以前按左上角叠，128 那些动作整个人往右下偏 20px，一换动作人就「退一步」。
        # 统一补成最大画布、居中对齐；skel_char.py 的手腕坐标是按 88 缩放的，按原画布宽度换算后再加上补边
        side = max(max(a.shape[0], a.shape[1]) for per in frames_all.values() for p in per for a in p)
        side = max(side, max(max(a.shape[:2]) for r in rots.values() for a in r.values()))

        def center(a):
            h, w = a.shape[:2]
            if h == side and w == side:
                return a
            big = np.zeros((side, side, 4), dtype=a.dtype)
            oy, ox = (side - h) // 2, (side - w) // 2
            big[oy:oy + h, ox:ox + w] = a
            return big
        src_w = {k: per[0][0].shape[1] for k, per in frames_all.items()}
        for k, per in frames_all.items():
            frames_all[k] = [[center(a) for a in p] for p in per]
        for of in rots:
            rots[of] = {d: center(a) for d, a in rots[of].items()}
        # 所有动作、所有方向共用一个格子：取不透明区域的并集
        x0 = y0 = 10 ** 6
        x1 = y1 = -1
        for per in frames_all.values():
            for p in per:
                for a in p:
                    al = a[:, :, 3] > 0
                    ys = np.where(al.any(axis=1))[0]
                    xs = np.where(al.any(axis=0))[0]
                    if len(ys):
                        y0, y1 = min(y0, ys[0]), max(y1, ys[-1])
                        x0, x1 = min(x0, xs[0]), max(x1, xs[-1])
        x0, y0 = max(0, x0 - 1), max(0, y0 - 1)
        x1, y1 = x1 + 2, y1 + 2
        cw, ch = int(x1 - x0), int(y1 - y0)
        ref = rots[sorted(rots)[0]]['south']
        al = ref[:, :, 3] > 0
        feet = int(np.where(al.any(axis=1))[0][-1])
        head_top = int(np.where(al.any(axis=1))[0][0])
        pivot = [ref.shape[1] / 2 - x0, feet - y0 + 1]
        for (of, an), per in frames_all.items():
            n = len(per[0])
            sheet = Image.new('RGBA', (cw * n, ch * len(DIRS)), (0, 0, 0, 0))
            heads = []
            for r, d in enumerate(DIRS):
                rot = rots[of][d]
                anc = top_anchor(rot)
                patch, origin = head_patch(rot, anc)
                prev = (0, 0)
                row = []
                for i, a in enumerate(per[r]):
                    off, sc = match(a, patch, origin, prev, an in ('die', 'hurt', 'cast', 'upper'))
                    prev = off
                    row.append([round(anc[0] + off[0] - x0, 1), anc[1] + off[1] - y0])
                    sheet.alpha_composite(Image.fromarray(a[y0:y1, x0:x1].astype(np.uint8)), (i * cw, r * ch))
                heads.append(row)
            rel = os.path.join(body, of, an + '.png')
            os.makedirs(os.path.join(out, body, of), exist_ok=True)
            save_png(sheet, os.path.join(out, rel))
            rc = recolor.get(body + '/' + of)
            if rc:
                colors = set(map(tuple, np.asarray(sheet)[:, :, :3][np.asarray(sheet)[:, :, 3] > 0].tolist()))
                hr = rc.get('hair')
                for q, tint in [(None, None)] + list(rc['tints'].items()):
                    robe = recolor_table(colors, rc['match'], tint) if tint else {}
                    for hc, ht in [(None, None)] + (list(hr['tints'].items()) if hr else []):
                        if not tint and not ht:
                            continue
                        table = dict(robe)
                        if ht:
                            table.update(recolor_table(colors, hr['match'], ht))
                        d2 = os.path.join(out, body, of + ('q' + q if q else '') + ('_' + hc if hc else ''))
                        os.makedirs(d2, exist_ok=True)
                        save_png(apply_table(sheet, table), os.path.join(d2, an + '.png'))
            hit = reach_frame(per[2]) if an in ATTACKS else -1
            # 每帧脚下的位置（格子坐标）：影子跟着出招时的前冲 / 倒地走
            foot = []
            for r2 in range(len(DIRS)):
                row = []
                for a in per[r2]:
                    al = a[y0:y1, x0:x1, 3] > 0
                    ys = np.where(al.any(axis=1))[0]
                    if not len(ys):
                        row.append(None)
                        continue
                    bot = ys[-1]
                    band = al[max(0, bot - 5):bot + 1]
                    xs = np.where(band.any(axis=0))[0]
                    wide = al.any(axis=0)
                    wx = np.where(wide)[0]
                    row.append([round(float(xs.mean()), 1), int(bot) + 1, int(wx[-1] - wx[0] + 1)])
                foot.append(row)
            entry = {'src': rel.replace(os.sep, '/'), 'n': n, 'hit': hit, 'head': heads, 'feet': foot}
            # 兵器贴手：每帧 [腕 x, 腕 y（格子坐标）, 小臂方向（弧度）, 手在身前 1/0]
            hp = os.path.join(bdir, body, of, 'hand', an + '.json')
            if os.path.exists(hp):
                hj = json.load(open(hp))
                hs = src_w[(of, an)] / 88.0
                hp0 = (side - src_w[(of, an)]) // 2
                hj = {d: [[v[0] * hs + hp0, v[1] * hs + hp0, v[2] * hs + hp0, v[3] * hs + hp0, v[4]] if v else None for v in vs]
                      for d, vs in hj.items()}
                hand = []
                for d in DIRS:
                    vs = [(hj.get(d) or [])[i] if i < len(hj.get(d) or []) else None for i in range(n)]
                    angs = [math.atan2(v[1] - v[3], v[0] - v[2]) if v else None for v in vs]
                    ok = [a for a in angs if a is not None]
                    mean = math.atan2(sum(math.sin(a) for a in ok), sum(math.cos(a) for a in ok)) if ok else 0
                    row = []
                    for i, v in enumerate(vs):
                        if not v:
                            row.append(None)
                            continue
                        if an not in ATTACKS:
                            # 待机 / 跑 / 受击：剑尖朝上斜持（固定角度，不跟着有噪声的手肘晃）
                            a = math.radians(CARRY[d])
                        else:
                            # 出招：逐帧小臂方向，和前后帧做个平滑
                            nb = [(angs[j], w) for j, w in ((i - 1, 0.25), (i, 0.5), (i + 1, 0.25)) if 0 <= j < n and angs[j] is not None]
                            a = math.atan2(sum(math.sin(x) * w for x, w in nb), sum(math.cos(x) * w for x, w in nb))
                        row.append([round(v[0] - x0, 1), round(v[1] - y0, 1), round(a, 3), v[4]])
                    hand.append(row)
                entry['hand'] = hand
            outfits.setdefault(of, {'anims': {}})['anims'][an] = entry
            print(body, of, an, 'frames', n, 'hit', hit)
        for of in outfits:
            rc = recolor.get(body + '/' + of)
            if rc:
                outfits[of]['tints'] = {q: of + 'q' + q for q in rc['tints']}
                if rc.get('hair'):
                    outfits[of]['hairTints'] = sorted(rc['hair']['tints'])
        meta['bodies'][body] = {'cell': [cw, ch], 'pivot': pivot, 'height': feet - head_top, 'outfits': outfits}
    # 兵器图
    wdir = os.path.join(src, 'weapons')
    meta['weapons'] = {}
    for wt in sorted(os.listdir(wdir)) if os.path.isdir(wdir) else []:
        os.makedirs(os.path.join(out, 'weapon'), exist_ok=True)
        for f in sorted(os.listdir(os.path.join(wdir, wt))):
            if not f.endswith('.png'):
                continue
            q = f[:-4]
            im = Image.open(os.path.join(wdir, wt, f))
            g = json.load(open(os.path.join(wdir, wt, q + '.json')))
            dst = 'weapon/%s_%s.png' % (wt, q)
            shutil.copy(os.path.join(wdir, wt, f), os.path.join(out, dst))
            # scale：兵器画成角色像素的几倍（剑原图 42px，缩到约 85% 和身高 77px 的人更协调）
            meta['weapons'].setdefault(wt, {})[q] = {'src': dst, 'grip': g['grip'], 'w': im.width, 'h': im.height, 'scale': g.get('scale', 0.85)}
        print('weapon', wt, sorted(meta['weapons'][wt]))
    hdir = os.path.join(src, 'hair')
    for hk in sorted(os.listdir(hdir)) if os.path.isdir(hdir) else []:
        hd = os.path.join(hdir, hk)
        layers = [load(os.path.join(hd, d + '.png')) for d in DIRS]
        bases = [load(os.path.join(hd, 'base_' + d + '.png')) for d in DIRS]
        bx0 = by0 = 10 ** 6
        bx1 = by1 = -1
        for a in layers:
            al = a[:, :, 3] > 0
            ys = np.where(al.any(axis=1))[0]
            xs = np.where(al.any(axis=0))[0]
            by0, by1 = min(by0, ys[0]), max(by1, ys[-1])
            bx0, bx1 = min(bx0, xs[0]), max(bx1, xs[-1])
        hw, hh = int(bx1 - bx0 + 1), int(by1 - by0 + 1)
        sheet = Image.new('RGBA', (hw * len(DIRS), hh), (0, 0, 0, 0))
        anchors = []
        for i, (a, b) in enumerate(zip(layers, bases)):
            sheet.alpha_composite(Image.fromarray(a[by0:by1 + 1, bx0:bx1 + 1].astype(np.uint8)), (i * hw, 0))
            anc = top_anchor(b)
            anchors.append([round(anc[0] - bx0, 1), anc[1] - by0])
        os.makedirs(os.path.join(out, 'hair'), exist_ok=True)
        save_png(sheet, os.path.join(out, 'hair', hk + '.png'))
        bfile = os.path.join(hd, 'body.txt')
        hb = open(bfile).read().strip() if os.path.exists(bfile) else 'm'
        meta['hair'][hk] = {'src': 'hair/' + hk + '.png', 'cell': [hw, hh], 'anchor': anchors, 'body': hb}
        meta['defaultHair'].setdefault(hb, hk)
        print('hair', hk, hw, hh)
    meta['previews'] = previews(out, meta)
    txt = json.dumps(meta, ensure_ascii=False, separators=(',', ':'), default=lambda o: o.item())
    open(meta_path, 'w', encoding='utf-8').write(txt)
    print('meta v', meta['v'], os.path.getsize(meta_path), 'bytes')


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
