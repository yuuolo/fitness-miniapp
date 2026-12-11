// 炼体宗 · 纸娃娃角色：8 方向逐帧动画 + 发型叠加（战斗页和洞府共用）
//
// 素材放服务器 /xiu/char/（meta.json 描述，图是拼好的序列帧大图）：
//   身体：每套「体型 × 衣着档次」一组动作，每个动作一张图 —— 行是 5 个方向（南、东南、东、东北、北），列是帧；
//         西南 / 西 / 西北用东南 / 东 / 东北水平翻转。
//   发型：每种发型一张图，5 格（同样 5 个方向），代码按每一帧的头顶锚点贴上去，换发型不用重画动作。
// meta.json 结构见 tools/pixellab/build-char.py 的说明。

// 方向编号：0 南（面朝镜头）、1 东南、2 东、3 东北、4 北、5 西北、6 西、7 西南
const DIR_ROW = [0, 1, 2, 3, 4, 3, 2, 1]
const DIR_FLIP = [false, false, false, false, false, true, true, true]
const DIR_VEC = [[0, 1], [0.707, 0.707], [1, 0], [0.707, -0.707], [0, -1], [-0.707, -0.707], [-1, 0], [-0.707, 0.707]]

// 屏幕向量（y 向下）→ 方向编号
function dirOf (dx, dy) {
  if (!dx && !dy) return 0
  const i = Math.round(Math.atan2(dx, dy) / (Math.PI / 4))
  return ((i % 8) + 8) % 8
}

// 出招动作：画兵器残影
const SWINGS = { slash: 1, stab: 1, rising: 1, jab: 1, cross: 1, upper: 1 }
// 影子：光从左上前方来，影子落在身后右上方 —— 剪影压扁 + 斜切（x 随高度右移）
const SHADOW = { squash: 0.32, skew: -0.55, alpha: 0.34 }

/** 一张图的纯黑剪影（离屏 canvas），做影子用；支持 scale（如 0.5 半分辨率省 75% 显存），不支持离屏时返回 null */
// color：剪影填什么色（默认黑，做影子；天剑坠的三色剑影用剑光色，保持 1:1 清晰度）
function silhouette (img, mk, color, scale) {
  if (!img || !mk) return null
  try {
    const k = scale || (color ? 1 : 0.5)
    const w = Math.max(1, Math.round(img.width * k))
    const h = Math.max(1, Math.round(img.height * k))
    const c = mk(w, h)
    if (!c) return null
    const g = c.getContext('2d')
    g.clearRect(0, 0, w, h)
    g.drawImage(img, 0, 0, w, h)
    g.globalCompositeOperation = 'source-in'
    g.fillStyle = color || '#000'
    g.fillRect(0, 0, w, h)
    c._silK = k
    return c
  } catch (e) {
    return null
  }
}

// 动作缺图时的替补（素材还没做齐时不至于不动）
const FALLBACK = { upper: 'cross', cross: 'jab', jab: 'idle', cast: 'jab', charge: 'breathe', release: 'cast', hurt: 'idle', die: 'hurt', run: 'idle', breathe: 'idle', slash: 'cross', stab: 'jab', rising: 'upper' }
// 默认播放速度（帧 / 秒）和是否循环
const ANIM = {
  idle: { fps: 8, loop: true },
  breathe: { fps: 6, loop: true },
  charge: { fps: 8, loop: true },
  release: { fps: 14 },
  run: { fps: 12, loop: true },
  jab: { fps: 14 },
  cross: { fps: 14 },
  upper: { fps: 12 },
  cast: { fps: 12 },
  slash: { fps: 14 },
  stab: { fps: 14 },
  rising: { fps: 12 },
  hurt: { fps: 14 },
  die: { fps: 9 }
}

/**
 * 一个角色的动画状态 + 绘制。
 * pack: loadPack 的结果 { body: {cell, pivot, height}, anims: {name: {img, n, hit, head}}, hair: {img, cell, anchor} | null }
 */
function createRig (pack) {
  const R = {
    dir: 0, name: '', t: 0, rate: 8, loop: true, done: false,
    // 实际播放的动作名（缺图时走替补）
    resolve (name) {
      let k = name
      for (let i = 0; i < 5 && k && !pack.anims[k]; i++) k = FALLBACK[k]
      return pack.anims[k] ? k : Object.keys(pack.anims)[0]
    },
    has (name) { return !!pack.anims[name] },
    /** 播放动作；dur：整段压缩 / 拉伸到这么多秒；restart：同一个动作也从头播 */
    play (name, o) {
      o = o || {}
      const k = R.resolve(name)
      if (!k) return
      if (k === R.name && !o.restart && !R.done) {
        if (o.rate) R.rate = o.rate
        return
      }
      const a = pack.anims[k]
      const def = ANIM[name] || ANIM[k] || { fps: 10 }
      R.name = k
      R.t = 0
      R.done = false
      R.loop = o.loop !== undefined ? o.loop : !!def.loop
      R.rate = o.dur ? a.n / o.dur : (o.rate || def.fps)
    },
    /** 该动作「打中」那一帧在整段里的位置（0~1）；没标就按 0.45 */
    hitFrac (name) {
      const a = pack.anims[R.resolve(name)]
      return a && a.hit >= 0 ? (a.hit + 0.5) / a.n : 0.45
    },
    update (dt) {
      const a = pack.anims[R.name]
      if (!a) return
      R.t += dt * R.rate
      if (R.t >= a.n) {
        if (R.loop) R.t %= a.n
        else { R.t = a.n - 0.001; R.done = true }
      }
    },
    frame () {
      const a = pack.anims[R.name]
      return a ? Math.min(a.n - 1, Math.floor(R.t)) : 0
    },
    // 残影用：记下这一刻的画面
    snap () { return { name: R.name, f: R.frame(), dir: R.dir } },
    /**
     * 以脚底 (x, y) 为基准画出来。k：每个素材像素画多大（屏幕像素）。
     * o: { alpha, white（受击闪白 0~1）, snap（画残影）}
     */
    draw (ctx, x, y, k, o) {
      o = o || {}
      const s = o.snap || { name: R.name, f: R.frame(), dir: R.dir }
      const a = pack.anims[s.name]
      if (!a || !a.img) return false
      const B = pack.body
      const cw = B.cell[0]
      const ch = B.cell[1]
      const row = DIR_ROW[s.dir]
      const f = Math.min(a.n - 1, s.f)
      ctx.save()
      ctx.translate(x, y)
      if (DIR_FLIP[s.dir]) ctx.scale(-1, 1)
      if (o.alpha !== undefined) ctx.globalAlpha = o.alpha
      const dx = -B.pivot[0] * k
      const dy = -B.pivot[1] * k
      // 兵器：按这一帧的手腕位置和小臂方向画在手上（north / 东北这类背对镜头的方向画在身后）
      // noWeapon：御剑时剑不在手上（战斗引擎自己画飞剑）
      const W = o.noWeapon ? null : pack.weapon
      const hd2 = W && W.img && a.hand && a.hand[row] && a.hand[row][f]
      const paintWeapon = (h, alpha) => {
        h = h || hd2
        ctx.save()
        // 残影：平时是加亮的剑；带剑光色（天剑坠）时是那个颜色的剑影
        const SH = alpha !== undefined && o.weaponShadow
        if (alpha !== undefined) { ctx.globalAlpha = SH ? Math.min(0.85, alpha * 3) : alpha; if (!SH) ctx.globalCompositeOperation = 'lighter' }
        ctx.translate(dx + h[0] * k, dy + h[1] * k)
        ctx.rotate(h[2])
        const wk = k * (W.scale || 1)
        if (o.weaponLight && alpha === undefined) { ctx.shadowColor = o.weaponLight; ctx.shadowBlur = 7 * k }
        ctx.drawImage(SH || W.img, -W.grip[0] * wk, -W.grip[1] * wk, W.w * wk, W.h * wk)
        ctx.restore()
      }
      // 剑的残影：出招时把前两帧之间的几个位置叠上去（越早越淡），挥剑就有一道弧光
      const ghosts = () => {
        if (!hd2 || o.snap || !SWINGS[s.name] || f < 1) return
        const lerp = (p, q, t) => {
          let da = q[2] - p[2]
          while (da > Math.PI) da -= Math.PI * 2
          while (da < -Math.PI) da += Math.PI * 2
          return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + da * t]
        }
        const cur = hd2
        const prev = a.hand[row][f - 1]
        const prev2 = f >= 2 ? a.hand[row][f - 2] : null
        const list = []
        if (prev) { list.push([lerp(prev, cur, 0.66), 0.32], [lerp(prev, cur, 0.33), 0.24], [prev, 0.17]) }
        if (prev && prev2) list.push([lerp(prev2, prev, 0.5), 0.1])
        for (let i = list.length - 1; i >= 0; i--) paintWeapon(list[i][0], list[i][1] * (o.alpha !== undefined ? o.alpha : 1))
      }
      const paint = () => {
        if (hd2 && !hd2[3]) { ghosts(); paintWeapon() }
        ctx.drawImage(a.img, f * cw, row * ch, cw, ch, dx, dy, cw * k, ch * k)
        if (hd2 && hd2[3]) { ghosts(); paintWeapon() }
        const H = pack.hair
        const hd = a.head && a.head[row] && a.head[row][f]
        if (H && H.img && hd) {
          const ha = H.anchor[row]
          ctx.drawImage(H.img, row * H.cell[0], 0, H.cell[0], H.cell[1],
            dx + (hd[0] - ha[0]) * k, dy + (hd[1] - ha[1]) * k, H.cell[0] * k, H.cell[1] * k)
        }
      }
      try {
        paint()
        // 受击闪白：同一帧再用「变亮」叠一遍
        if (o.white > 0) {
          ctx.globalCompositeOperation = 'lighter'
          ctx.globalAlpha = Math.min(1, o.white) * (o.alpha !== undefined ? o.alpha : 1)
          paint()
        }
      } catch (e) {
        ctx.restore()
        return false
      }
      ctx.restore()
      return true
    }
  }
  /**
   * 影子：本帧（含发型）的剪影压扁斜切铺在地上，跟着出招前冲、倒地走。
   * 不支持离屏 canvas 时退回一个跟着脚走的椭圆。
   */
  R.drawShadow = function (ctx, x, y, k, o) {
    o = o || {}
    const a = pack.anims[R.name]
    if (!a) return
    const B = pack.body
    const cw = B.cell[0]
    const ch = B.cell[1]
    const row = DIR_ROW[R.dir]
    const flip = DIR_FLIP[R.dir]
    const f = R.frame()
    const ft = a.feet && a.feet[row] && a.feet[row][f]
    ctx.save()
    ctx.translate(x, y)
    if (flip) ctx.scale(-1, 1)
    const alpha = (o.alpha !== undefined ? o.alpha : 1) * SHADOW.alpha
    if (a.sil) {
      // 以格子里的脚底线为轴：竖直方向压扁、往右上斜
      const footY = (ft ? ft[1] : B.pivot[1]) - B.pivot[1]
      ctx.globalAlpha = alpha
      ctx.translate(0, footY * k)
      ctx.transform(1, 0, SHADOW.skew * (flip ? -1 : 1), SHADOW.squash, 0, 0)
      ctx.translate(0, -footY * k)
      try {
        const sk = a.sil._silK || 1
        ctx.drawImage(a.sil, f * cw * sk, row * ch * sk, cw * sk, ch * sk, -B.pivot[0] * k, -B.pivot[1] * k, cw * k, ch * k)
        const H = pack.hair
        const hd = a.head && a.head[row] && a.head[row][f]
        if (H && H.sil && hd) {
          const hsk = H.sil._silK || 1
          const ha = H.anchor[row]
          ctx.drawImage(H.sil, row * H.cell[0] * hsk, 0, H.cell[0] * hsk, H.cell[1] * hsk,
            (-B.pivot[0] + hd[0] - ha[0]) * k, (-B.pivot[1] + hd[1] - ha[1]) * k, H.cell[0] * k, H.cell[1] * k)
        }
      } catch (e) {}
    } else {
      const fx = ft ? (ft[0] - B.pivot[0]) * k : 0
      const rw = ft ? Math.max(10, ft[2] * 0.5) * k : 14 * k
      ctx.globalAlpha = alpha * 1.1
      ctx.beginPath()
      ctx.ellipse(fx, 0, rw, rw * 0.3, 0, 0, Math.PI * 2)
      ctx.fillStyle = '#000'
      ctx.fill()
    }
    ctx.restore()
  }
  R.play('idle')
  return R
}

/**
 * 按外观加载一个角色要用的图（支持按需动作裁剪 + 核心动作先行开局 + 其余动作后台热挂载）。
 * look: { body: 'm' | 'f', outfit: 0 | 1 | 2, q: 法袍品质 0-4（换色）, hair: 发型 key, weapon: { type: 'sword', q } | null }
 * io: { image(url, opts) → Promise<img|null>, offscreen(w, h) → 离屏 canvas（做影子剪影，可省略） }；base：服务器地址
 * opts（可选）:
 *   - onlyAnims: 仅加载用得到的动作名数组（裁剪无关兵器动作）
 *   - coreAnims: 开局门禁必须先就绪的动作（如 ['idle', 'run']）；其余动作在返回 pack 后继续后台加载并热挂载进 pack.anims
 *   - priority: 核心图层优先级（默认 1），次要动作自动降一级
 *   - onStep: 每完成一张核心图回调一次（用于进度条）
 */
function loadPack (meta, look, base, io, opts) {
  look = look || {}
  opts = opts || {}
  const priCore = opts.priority || 1
  const priLazy = Math.min(3, priCore + 1)
  const step = () => { if (opts.onStep) { try { opts.onStep() } catch (e) {} } }

  const body = meta && meta.bodies && (meta.bodies[look.body] || null)
  if (!body) return Promise.resolve(null)
  const ofKey = body.outfits[String(look.outfit || 0)] ? String(look.outfit || 0) : '0'
  const outfit = body.outfits[ofKey]
  if (!outfit) return Promise.resolve(null)
  // 法袍品质换色：同一套动作的换色版（只是图不同，切法和头顶锚点一样）
  let tint = look.q && outfit.tints && outfit.tints[String(look.q)]
  // 头发画在身上的体型（女修）：发色是同一套图的换色版，目录 <档>[q<品质>]_<发色>；发型 key 的后缀就是发色（topknot_brown → brown）
  const hc = String(look.hair || '').split('_')[1] || ''
  if (outfit.hairTints && hc && outfit.hairTints.indexOf(hc) >= 0) tint = (tint || ofKey) + '_' + hc
  const v = '?v=' + (meta.v || 1)
  const anims = {}

  let allNames = Object.keys(outfit.anims)
  if (opts.onlyAnims && opts.onlyAnims.length) {
    const allow = { idle: 1 }
    opts.onlyAnims.forEach(n => { allow[n] = 1 })
    allNames = allNames.filter(n => !!allow[n])
  }

  let coreMap = null
  if (opts.coreAnims && opts.coreAnims.length) {
    coreMap = { idle: 1 }
    opts.coreAnims.forEach(n => { coreMap[n] = 1 })
  }

  const loadOneAnim = (name, pri, countStep) => {
    const a = outfit.anims[name]
    const src = tint ? a.src.replace('/' + ofKey + '/', '/' + tint + '/') : a.src
    return io.image(base + '/xiu/char/' + src + v, { priority: pri }).then(img => {
      if (img) anims[name] = { img, n: a.n, hit: a.hit, head: a.head, hand: a.hand, feet: a.feet, sil: silhouette(img, io.offscreen) }
      if (countStep) step()
    })
  }

  const coreJobs = []
  const lazyNames = []
  allNames.forEach(name => {
    if (!coreMap || coreMap[name]) coreJobs.push(loadOneAnim(name, priCore, true))
    else lazyNames.push(name)
  })

  const pack = { body: { cell: body.cell, pivot: body.pivot, height: body.height }, anims, hair: null, weapon: null }

  // 发型图层只贴给同一体型（男修的发髻不能贴到女修头上）；女修头发画在身上，没有默认发型图层
  const same = k => k && meta.hair && meta.hair[k] && (meta.hair[k].body || 'm') === look.body
  const hk = same(look.hair) ? look.hair : (meta.defaultHair && meta.defaultHair[look.body])
  const hm = same(hk) && meta.hair[hk]
  if (hm) {
    coreJobs.push(io.image(base + '/xiu/char/' + hm.src + v, { priority: priCore }).then(img => {
      if (img) pack.hair = { img, cell: hm.cell, anchor: hm.anchor, sil: silhouette(img, io.offscreen) }
      step()
    }))
  }
  // 兵器图：meta.weapons[type][品质]，握把位置 grip 是图里手握住的那一点
  const wl = look.weapon && meta.weapons && meta.weapons[look.weapon.type]
  const wm = wl && (wl[String(look.weapon.q || 0)] || wl['0'])
  if (wm) {
    coreJobs.push(io.image(base + '/xiu/char/' + wm.src + v, { priority: priCore }).then(img => {
      if (img) pack.weapon = { img, grip: wm.grip, w: wm.w, h: wm.h, scale: wm.scale || 1 }
      step()
    }))
  }

  return Promise.all(coreJobs).then(() => {
    if (!anims.idle) return null
    // 次要动作（招式 / 受击 / 倒地）在后台继续限并发下载，完成即热挂载进 pack.anims
    if (lazyNames.length) {
      lazyNames.forEach(name => { loadOneAnim(name, priLazy, false).catch(() => {}) })
    }
    return pack
  })
}

module.exports = { createRig, loadPack, dirOf, DIR_VEC, silhouette, SHADOW }
