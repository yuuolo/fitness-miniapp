#!/usr/bin/env python3
"""
战斗场景分层（视差）素材生成：远景 / 中景 / 地面 / 近景。

用法：python gen_scene_layers.py <场景 key，如 lingu> <输出目录>
  地面层：原背景图 remove_background 抠出浮空场地（1 次）
  其余层：create_image_pro，原背景图当风格参考，288x512 竖图（每张 25 次）
生成后人工挑图，放进 deploy/server/public/xiu/mj/<key>_<层>.png，再在 lib/xiu.js 的章节 art.layers 里登记。
"""
import base64
import json
import os
import re
import sys
import time
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from pl import call  # noqa: E402

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')
SCENES = {
    'lingu': {
        'bg': 'deploy/server/public/xiu/mj/lingu_bg.png',
        'floor': 'the floating grassy stone arena platform island with its rocky cliff underside, stone pillars, wooden fence and small mossy shrine',
        # 横向宽幅远景（单独生成：python gen_scene_layers.py one lingu wide <文件>）
        'wide': ('Wide panoramic distant background for a parallax layer: a long range of layered blue-green xianxia mountain peaks '
                 'stretching across the whole width, misty valleys between them, a thin waterfall on one peak, a pagoda silhouette on a far ridge, '
                 'soft cream clouds drifting in a pale sky in the upper half, mist along the bottom edge, no trees in front, no platform, no characters, '
                 'calm and airy, detailed pixel art', 792, 336),
        'layers': {
            'far': ('Distant scenery only, for the farthest parallax layer of a vertical mobile game: a pale misty sky with soft clouds, '
                    'layered blue-green xianxia mountain peaks fading into mist, a faint waterfall far away, no trees in front, no platform, '
                    'no characters, calm and airy, detailed pixel art', False),
            'mid': ('Middle parallax layer of a vertical mobile game: tall ancient pine trees and mossy rocks crowding the LEFT and RIGHT edges, '
                    'branches reaching inward at the top, the whole middle of the image completely empty and transparent, '
                    'no ground in the middle, no characters, detailed pixel art', True),
            'near': ('Foreground parallax overlay of a vertical mobile game: dark close-up pine needles and leafy branches hanging down from the TOP edge, '
                     'and dark ferns and grass tips rising from the BOTTOM edge, a few drifting light motes, the whole center completely empty and transparent, '
                     'silhouetted and slightly darker than the scene, detailed pixel art', True),
        }
    },
    # 其余三个场景：远景（整张竖版，最慢）+ 中景（两侧景物，中间透明），地面层用原图抠
    'trib': {
        'bg': 'deploy/server/public/xiu/trib/bg.png',
        'floor': 'the round floating stone tribulation altar platform with its stone pillars, ropes, lanterns and rocky underside',
        'layers': {
            'low': ('Full background for the farthest parallax layer of a vertical mobile game: a dark purple thunderstorm sky with heavy rolling clouds '
                    'and jagged black mountain peaks in the upper part, branching lightning between the peaks, and a deep sea of purple storm clouds '
                    'filling the lower half, no platform, no buildings, no characters, ominous, detailed pixel art', False),
            'mid': ('Middle parallax layer of a vertical mobile game: heavy purple storm cloud banks and a few floating broken rock shards crowding '
                    'the LEFT and RIGHT edges and the bottom corners, the whole middle of the image completely empty and transparent, '
                    'no platform, no characters, detailed pixel art', True),
        }
    },
    'hantan': {
        'bg': 'deploy/server/public/xiu/mj/hantan_bg.png',
        'floor': 'the round frozen stone altar platform with its jade pillars, lanterns, icicles and icy rocky underside',
        'layers': {
            'low': ('Full background for the farthest parallax layer of a vertical mobile game: a vast underwater ice cavern seen from inside, '
                    'shafts of pale light falling from the frozen surface far above, distant blue ice walls and hanging icicles fading into deep water, '
                    'a dark abyss in the lower half with drifting bubbles, no platform, no characters, cold and quiet, detailed pixel art', False),
            'mid': ('Middle parallax layer of a vertical mobile game: frozen waterfalls, ice cliffs with icicles and tall ice crystal pillars crowding '
                    'the LEFT and RIGHT edges, a few drifting bubbles, the whole middle of the image completely empty and transparent, '
                    'no platform, no characters, detailed pixel art', True),
        }
    },
    # 秘境第三章「炎狱火山」：先用寒潭的整图当风格参考生成整张背景（one yanyu_base base <文件>），再按它切层
    'yanyu_base': {
        'bg': 'deploy/server/public/xiu/mj/hantan_bg.png',
        'base': ('Vertical mobile game battle background, same composition as the reference: a round floating dark basalt stone altar platform '
                 'in the lower middle, cracked with glowing orange lava veins, black obsidian pillars with hanging red lanterns and iron braziers '
                 'burning around its edge, a rocky underside dripping molten lava, floating above a sea of lava far below; in the upper part '
                 'an erupting volcano under a smoky red-orange sky with drifting embers and ash, no characters, detailed pixel art', 288, 512),
    },
    'yanyu': {
        'bg': 'deploy/server/public/xiu/mj/yanyu_bg.png',
        'floor': 'the round floating dark basalt altar platform with its lava cracks, obsidian pillars, lanterns, braziers and molten rocky underside',
        'layers': {
            'low': ('Full background for the farthest parallax layer of a vertical mobile game: a smoky red-orange volcanic sky with drifting embers, '
                    'an erupting volcano and jagged black peaks in the upper part, a glowing sea of lava and rising heat haze filling the lower half, '
                    'no platform, no characters, hot and ominous, detailed pixel art', False),
            'mid': ('Middle parallax layer of a vertical mobile game: black volcanic rock cliffs with glowing lava falls and drifting smoke crowding '
                    'the LEFT and RIGHT edges, a few floating embers, the whole middle of the image completely empty and transparent, '
                    'no platform, no characters, detailed pixel art', True),
        }
    },
    'jinge': {
        'bg': 'deploy/server/public/xiu/mj/jinge_bg.png',
        'floor': 'the round ancient stone battlefield arena platform with cracked flagstones, golden sword runes, broken stone pillars, rusted swords stuck around the edge, and rocky cliff underside',
        'layers': {
            'low': ('Full background for the farthest parallax layer of a vertical mobile game: a dramatic golden-amber dusk sky with swirling battle clouds and distant mountain ridges in the upper part, '
                    'an endless dusty desert canyon with faint silhouettes of ruined fortress walls and ancient war banners in the lower half, no platform, no characters, epic Chinese xianxia pixel art', False),
            'mid': ('Middle parallax layer of a vertical mobile game: jagged bronze-tinted cliffs, giant broken ancient swords, tattered golden war banners, and drifting dust crowding '
                    'the LEFT and RIGHT edges, the whole middle of the image completely empty and transparent, no platform, no characters, detailed pixel art', True),
        }
    },
    'duel': {
        'bg': 'deploy/server/public/xiu/duel/bg.png',
        'floor': 'the round stone dueling arena platform with its red railings, red pillars, flags, weapon racks, incense burners, lanterns and front stairs',
        'layers': {
            'low': ('Full background for the farthest parallax layer of a vertical mobile game: a warm golden sunset sky with soft orange clouds, '
                    'distant layered xianxia mountain peaks with tiny pagodas on the ridges in the upper part, a sea of glowing peach clouds '
                    'filling the lower half, no platform, no characters, detailed pixel art', False),
            'mid': ('Middle parallax layer of a vertical mobile game: red-roofed Chinese palace halls with curled eaves and twisted pine trees on cliffs '
                    'crowding the LEFT and RIGHT edges, the whole middle of the image completely empty and transparent, '
                    'no platform, no characters, detailed pixel art', True),
        }
    },
}


def b64(path):
    return 'data:image/png;base64,' + base64.b64encode(open(path, 'rb').read()).decode()


def job_of(r):
    m = re.search(r'job_id: ([0-9a-f-]{36})', r) or re.search(r'"job_id": "([0-9a-f-]{36})"', r) or re.search(r'^id: ([0-9a-f-]{36})', r, re.M)
    return m and m.group(1)


def submit(tool, args):
    for _ in range(60):
        r = call(tool, args)
        j = job_of(r)
        if j:
            return j, r
        if 'slot' in r or 'rate limit' in r:
            call('wait_for_jobs', {'timeout_seconds': 120, 'min_finished': 1})
            continue
        raise RuntimeError(r[:400])
    raise RuntimeError('submit timeout')


def fetch(job, dest):
    """等任务完成，用 get_image 给的签名链接下载（job 也可以是 gallery:<id>）"""
    r = ''
    for _ in range(120):
        r = call('get_image', {'job_id': job})
        if re.search(r'status: failed', r):
            print('FAILED', r[:300])
            return
        if re.search(r'status: completed', r):
            break
        time.sleep(10)
    url = re.search(r'download: (https://\S+)', r).group(1)
    for k in range(4):
        try:
            data = urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'curl/8.0'}), timeout=180).read()
            break
        except Exception as e:  # 网络偶尔断，重试
            print('retry', k, e)
            time.sleep(3)
    open(dest, 'wb').write(data)
    print('saved', dest, len(data))


def main(key, out):
    S = SCENES[key]
    os.makedirs(out, exist_ok=True)
    bg = os.path.join(ROOT, S['bg'])
    jobs = []
    j, r = submit('remove_background', {'image': b64(bg), 'background_removal_task': 'remove_complex_background', 'description': S['floor']})
    print('floor job', j)
    jobs.append((j, os.path.join(out, key + '_floor.png')))
    for name, (desc, transparent) in S['layers'].items():
        j, r = submit('create_image_pro', {'description': desc, 'width': 288, 'height': 512, 'no_background': transparent,
                                           'style_image_base64': base64.b64encode(open(bg, 'rb').read()).decode(),
                                           'style_copy': ['color_palette', 'outline', 'detail', 'shading']})
        cost = re.search(r'cost: ([^\n]*)', r)
        print(name, 'job', j, cost.group(1) if cost else '')
        jobs.append((j, os.path.join(out, key + '_' + name + '.png')))
    for j, dest in jobs:
        fetch(j, dest)


def one(key, name, dest):
    S = SCENES[key]
    desc, w, h = S[name]
    bg = os.path.join(ROOT, S['bg'])
    j, r = submit('create_image_pro', {'description': desc, 'width': w, 'height': h,
                                       'style_image_base64': base64.b64encode(open(bg, 'rb').read()).decode(),
                                       'style_copy': ['color_palette', 'outline', 'detail', 'shading']})
    cost = re.search(r'cost: (.*)', r)
    print(name, 'job', j, cost.group(1) if cost else '')
    fetch(j, dest)


if __name__ == '__main__':
    if sys.argv[1] == 'one':  # 单独生成一张：one <场景> <名> <文件>
        one(sys.argv[2], sys.argv[3], sys.argv[4])
    elif sys.argv[1] == 'fetch':  # 只下载：fetch <job 或 gallery:id> <文件>
        fetch(sys.argv[2], sys.argv[3])
    else:
        main(sys.argv[1], sys.argv[2])
