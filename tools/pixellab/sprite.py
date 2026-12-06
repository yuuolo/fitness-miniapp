# 下载、锚点、拼图的小工具（fetch_char.py / build-char.py / preview_char.py 共用）
import urllib.request, os
from PIL import Image
DIRS8 = ['south','south-east','east','north-east','north','north-west','west','south-west']
def dl(url, path):
    req = urllib.request.Request(url, headers={'User-Agent':'curl/8.0'})
    os.makedirs(os.path.dirname(path) or '.', exist_ok=True)
    open(path,'wb').write(urllib.request.urlopen(req, timeout=120).read())
def anchor(im, rows=6):
    a = im.getchannel('A'); w, h = im.size; px = a.load()
    y0 = next((y for y in range(h) if any(px[x,y] > 0 for x in range(w))), None)
    if y0 is None: return None
    xs = [x for y in range(y0, min(h, y0+rows)) for x in range(w) if px[x,y] > 0]
    return (sum(xs)/len(xs), y0)
def bbox(im): return im.getchannel('A').getbbox()
def overlay(body, layer, body_anchor, layer_anchor):
    out = body.copy()
    dx = round(body_anchor[0]-layer_anchor[0]); dy = round(body_anchor[1]-layer_anchor[1])
    out.alpha_composite(layer, (max(0,dx), max(0,dy)), (max(0,-dx), max(0,-dy)))
    return out
def sheet(imgs, cols, scale=1, bg=(40,44,52,255)):
    w, h = imgs[0].size; rows = (len(imgs)+cols-1)//cols
    s = Image.new('RGBA', (w*cols, h*rows), bg)
    for i, im in enumerate(imgs): s.alpha_composite(im, ((i%cols)*w, (i//cols)*h))
    return s.resize((s.width*scale, s.height*scale), Image.NEAREST) if scale > 1 else s
