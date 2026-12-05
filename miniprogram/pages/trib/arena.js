// 炼体宗 · 渡劫擂台引擎（小程序 canvas 2d）
//
// 和秘境（pages/game/engine，多人合作的肉鸽引擎）分开：渡劫是单人、单场地、固定流程的战斗，
// 单独一个小引擎更好维护，以后的斗法台（打同门分身）也在这上面做。
//
// 流程：开场心魔台词 → 三波天雷（每波约 28 秒，落雷前 1 秒地面出现预警圈，伴随小心魔）→ 心魔首领战
//   三九小天劫：首领「懒魔」—— 你站着不动它就越来越强（懒惰层数，每层 +10% 伤害）
//   雷火劫：落雷留下火圈、场地逐波收缩；首领「馋鬼」—— 会去抢场上的回血灵果，吃到就回血
// 胜：打倒心魔；败：生命归零。数值全部来自服务端 xiuTribStart 下发的 params。
//
// mode = 'mijing'（秘境章节，数值来自 xiuMijingStart）：5 层 —— 1、2 普通战 → 3 奇遇三选一 → 4 精英 → 5 首领。
//   层与层之间「顿悟」三选一强化；奇遇：灵泉（回满）/ 古修遗府（宝箱）/ 心魔考验（20 秒清怪，成功奖励翻倍、失败气血减半）
//   精英词缀：狂暴 / 分裂 / 护盾 / 五行护体（非克制属性只吃一半伤害）
//   首领：血量 70%、35% 时护体，场上出现 3 个阵眼，全部击碎才能继续打；50% 以下狂躁
//   寒潭水府（terrain = 'ice'）：冰面打滑、寒气池里站久了会冻住
//
// mode = 'duel'（斗法台，数值来自 xiuDuelStart）：对手是同门的分身，由 AI 用对方携带的法术来打。
//   双方各有「本命五行」（携带法术里最多的那种），克制照常 +30% / -15%；限时 90 秒，到时比剩余生命百分比。
//
// 用法：const a = createArena({ canvas, ctx, dpr, width, height, params, images, onHud, onEnd })
//       a.start(); a.setMove(dx, dy); a.cast('dash'|'fireball'|'heal'|'guard'); a.destroy()

const ART_W = 288
const ART_H = 512
// 背景图里祭坛台面的位置（美术像素）
const ARENA = { cx: 144, cy: 256, rx: 112, ry: 76 }
const WAVE_SEC = 28
const BREAK_SEC = 2.6

// 法术（和服务端 lib/xiu.js 的 SPELLS 对应：key / cd 要一致）。等级每升 1 级效果 +15%
const SPELL_DEF = {
  dash: { name: '缩地成寸', elem: '', cd: 3 },
  fireball: { name: '火球术', elem: '火', cd: 4 },
  heal: { name: '回春术', elem: '木', cd: 14 },
  ice: { name: '寒冰箭', elem: '水', cd: 5 },
  guard: { name: '金刚护体', elem: '金', cd: 15 },
  spike: { name: '地刺', elem: '土', cd: 6 },
  vine: { name: '青藤缠绕', elem: '木', cd: 9 },
  palm: { name: '掌心雷', elem: '金', cd: 8 },
  shield: { name: '水幕天华', elem: '水', cd: 16 },
  sword: { name: '御剑术', elem: '金', cd: 14 }
}
// 五行相克：金克木、木克土、土克水、水克火、火克金
const BEATS = { 金: '木', 木: '土', 土: '水', 水: '火', 火: '金' }
const ELEM_COLOR = { 金: '#ffd66b', 木: '#8fd48a', 水: '#7ec8ff', 火: '#ff9a4d', 土: '#d9a86a' }
// 秘境「顿悟」强化（三选一，可叠加）
const UPGRADES = [
  { k: 'atk', n: '力破千钧', d: '攻击 +15%' },
  { k: 'hp', n: '铜皮铁骨', d: '生命上限 +20%，并回复 20%' },
  { k: 'spd', n: '身轻如燕', d: '移动速度 +12%' },
  { k: 'cd', n: '灵台清明', d: '法术冷却 -15%' },
  { k: 'leech', n: '吐纳归元', d: '造成伤害的 5% 转为生命' },
  { k: 'crit', n: '雷霆一击', d: '15% 几率暴击，伤害 ×1.8' },
  { k: 'elem', n: '五行通明', d: '克制伤害再 +15%' },
  { k: 'heal', n: '调息', d: '立即回复 35% 生命' }
]
const EVENTS = [
  { k: 'spring', n: '灵泉', d: '泉水清冽，生命回满' },
  { k: 'chest', n: '古修遗府', d: '前人留下的宝箱：灵石 +10，结算时必得一件法宝' },
  { k: 'trial', n: '心魔考验', d: '20 秒内清掉全部心魔，本次奖励翻倍；失败气血减半' }
]
function elemMul (atk, def) {
  if (!atk || !def) return 1
  if (BEATS[atk] === def) return 1.3
  if (BEATS[def] === atk) return 0.85
  return 1
}

function createArena (opt) {
  const cv = opt.canvas
  const ctx = opt.ctx
  const DPR = opt.dpr || 2
  const W = opt.width
  const H = opt.height
  const P0 = opt.params || {}
  const IMG = opt.images || {}
  const speedMul = opt.speedMul || 1
  const rnd = Math.random

  // 背景铺满（cover），祭坛台面换算到屏幕坐标
  const S = Math.max(W / ART_W, H / ART_H)
  const OX = (W - ART_W * S) / 2
  const OY = (H - ART_H * S) / 2
  const A = { cx: OX + ARENA.cx * S, cy: OY + ARENA.cy * S, rx: ARENA.rx * S, ry: ARENA.ry * S }
  let shrink = 1   // 雷火劫：场地逐波收缩

  const stats = P0.player || {}
  const red = Math.max(0, Math.min(60, Number(P0.reduction) || 0)) / 100
  const P = {
    x: A.cx, y: A.cy + A.ry * 0.45, r: 9 * S,
    hp: stats.maxHp || 300, maxHp: stats.maxHp || 300, atk: stats.atk || 20,
    spd: 78 * S * (stats.spdMul || 1), face: 1, vx: 0, vy: 0,
    atkCd: 0, invul: 0, guardT: 0, healT: 0, healPer: 0, dash: null, hurtFlash: 0,
    shield: 0, shieldT: 0, swordsT: 0, swordCd: 0, guardMul: 0.5,
    ivx: 0, ivy: 0, slowT: 0, frozenT: 0, chill: 0, rootT: 0, stunT: 0, elem: stats.elem || '',
    moved: 0, stillT: 0
  }
  // 携带的法术：服务端给 [{key, lv}]（老格式是纯 key 数组，按 1 级）
  const LV = { dash: 1 }
  const spells = ['dash']
  for (const it of stats.spells || ['fireball', 'heal']) {
    const k = typeof it === 'string' ? it : it && it.key
    if (!k || !SPELL_DEF[k] || spells.indexOf(k) >= 0) continue
    spells.push(k)
    LV[k] = Math.max(1, Math.min(5, Number(it && it.lv) || 1))
  }
  const pw = k => 1 + 0.15 * ((LV[k] || 1) - 1)
  const CD = {}
  spells.forEach(k => { CD[k] = 0 })
  const ENEMY_ELEM = P0.bossElem || ''
  let counterTipT = 0

  const E = []      // 敌人
  const B = []      // 弹道
  const STK = []    // 落雷（预警 → 劈下）
  const FIRE = []   // 火圈
  const FRUIT = []  // 灵果
  const FX = []     // 特效：bolt / ring / text / after
  const SCHED = []  // 本波落雷时间表

  let phase = 'intro'   // intro / wave / break / boss / win / lose
  let wave = 0
  let phaseT = 0
  let total = 0
  let flash = 0
  let shake = 0
  let boss = null
  let ended = false
  let running = false
  let raf = 0
  let lastTs = 0
  let hudT = 0
  let moveX = 0
  let moveY = 0
  let banner = { t1: P0.name || '天劫', t2: P0.taunt || '', life: 3.2 }
  let bot = false
  let stats2 = { hits: 0, strikesTaken: 0, by: {} }
  // ---- 秘境 ----
  const MJ = P0.mode === 'mijing'
  const ICE = MJ && P0.terrain === 'ice'
  const DMGK = (P0.dmgMul || 1)
  const BOSS_DMG = (P0.bossDmg || 0.05) * DMGK
  let floor = 0
  let floorType = ''
  let queue = []          // 本层还没出场的怪（每波数量）
  let loot = 0            // 场上捡到的灵石
  let doubled = false
  let chest = false       // 奇遇选了「古修遗府」（结算时送一件法宝）
  let choice = null       // { kind: 'up' | 'event', options }
  let trialT = 0
  const ORBS = []         // 掉在地上的灵石
  const FROST = []        // 寒气池
  // 法宝加成（服务端 fighterStats 给）：冷却、克制伤害作为基础值，秘境顿悟在这上面叠
  const MOD = { atk: 1, cd: stats.cdMul || 1, leech: 0, crit: 0, elem: stats.elemPlus || 0 }
  if (MJ) banner = { t1: P0.name || '秘境', t2: '第一层', life: 2.6 }
  // ---- 斗法 ----
  const DUEL = P0.mode === 'duel'
  const OPP = P0.opp || {}
  const DUEL_T = P0.timeLimit || 90
  let clone = null
  if (DUEL) banner = { t1: '斗法', t2: (stats.name || '你') + '  VS  ' + (OPP.name || '分身'), life: 2.6 }

  // ---------- 工具 ----------
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)
  function inArena (x, y, pad) {
    const rx = A.rx * shrink - (pad || 0)
    const ry = A.ry * shrink - (pad || 0) * (A.ry / A.rx)
    const dx = (x - A.cx) / rx
    const dy = (y - A.cy) / ry
    return dx * dx + dy * dy <= 1
  }
  function clampToArena (o, pad) {
    const rx = A.rx * shrink - (pad || 0)
    const ry = A.ry * shrink - (pad || 0) * (A.ry / A.rx)
    const dx = (o.x - A.cx) / rx
    const dy = (o.y - A.cy) / ry
    const d = Math.sqrt(dx * dx + dy * dy)
    if (d > 1) { o.x = A.cx + dx / d * rx; o.y = A.cy + dy / d * ry }
  }
  function randInArena (pad) {
    for (let i = 0; i < 30; i++) {
      const a = rnd() * Math.PI * 2
      const k = Math.sqrt(rnd())
      const x = A.cx + Math.cos(a) * A.rx * shrink * k
      const y = A.cy + Math.sin(a) * A.ry * shrink * k
      if (inArena(x, y, pad)) return { x, y }
    }
    return { x: A.cx, y: A.cy }
  }
  function edgePoint () {
    const a = rnd() * Math.PI * 2
    return { x: A.cx + Math.cos(a) * A.rx * shrink * 0.92, y: A.cy + Math.sin(a) * A.ry * shrink * 0.92 }
  }
  function text (x, y, s, color, size) { FX.push({ k: 'text', x, y, s, c: color, size: size || 13, t: 0, life: 0.9 }) }

  // ---------- 伤害 ----------
  function hurtPlayer (dmg, why, elem) {
    if (P.invul > 0 || ended) return
    let d = dmg * (DUEL && elem ? elemMul(elem, P.elem) : 1)
    if (P.guardT > 0) d *= P.guardMul
    // 水幕天华：护盾先吃伤害
    if (P.shield > 0) {
      const eat = Math.min(P.shield, d)
      P.shield -= eat
      d -= eat
      if (d <= 0.5) { text(P.x, P.y - 40 * S, '护盾', '#7ec8ff', 12); return }
    }
    d = Math.max(1, Math.round(d))
    stats2.by[why] = (stats2.by[why] || 0) + d
    P.hp -= d
    P.hurtFlash = 0.25
    // 受击后短暂无敌：避免一圈弹幕同时命中瞬间暴毙（火圈持续伤害不给无敌）
    if (why !== 'fire') P.invul = Math.max(P.invul, 0.4)
    stats2.hits++
    text(P.x, P.y - 40 * S, '-' + d, '#ff6b6b', 14)
    if (P.hp <= 0) {
      P.hp = 0
      finish(false)
    }
  }
  function hurtEnemy (e, dmg, color, elem) {
    if (e.hp <= 0) return
    // 斗法：分身和你一样，挨一下有 0.4 秒无敌（公平）
    if (e.kind === 'clone') { if (e.invul > 0) return; e.invul = 0.4 }
    if (e.shielded) { if (counterTipT <= 0) { counterTipT = 1.2; text(e.x, e.y - e.size * 0.9, '护体中！先打阵眼', '#9fd4ff', 13) } return }
    let m = elemMul(elem, e.elem)
    if (m > 1) m += MOD.elem
    if (m > 1 && counterTipT <= 0) { counterTipT = 2.5; text(e.x, e.y - e.size * 0.95, elem + '克' + e.elem + '！', ELEM_COLOR[elem] || '#fff', 14) }
    // 精英「五行护体」：不是克制属性只吃一半
    if (e.affix === 'elem' && !(m > 1)) m *= 0.5
    let raw = dmg * m * MOD.atk
    if (e.guardT > 0) raw *= 0.5
    if (MOD.crit && rnd() < MOD.crit) { raw *= 1.8; color = '#ff5a5a' }
    // 精英「护盾」：先打掉护盾
    if (e.eshield > 0) {
      const eat = Math.min(e.eshield, raw)
      e.eshield -= eat
      raw -= eat
      if (raw <= 0.5) { e.flash = 0.08; return }
    }
    if (MOD.leech) P.hp = Math.min(P.maxHp, P.hp + raw * MOD.leech)
    const d = Math.max(1, Math.round(raw))
    e.hp -= d
    e.flash = 0.12
    text(e.x, e.y - e.size * 0.6, String(d), color || '#ffe08a', e.boss ? 15 : 12)
    if (e.hp <= 0) {
      e.hp = 0
      e.dead = true
      FX.push({ k: 'ring', x: e.x, y: e.y, r: e.size * 0.6, c: 'rgba(180,160,255,', t: 0, life: 0.5 })
      if (MJ) mjOnKill(e)
      if (e.boss) finish(true)
    }
  }

  // ---------- 生成 ----------
  function spawnMinion () {
    const p = edgePoint()
    E.push({
      kind: 'minion', elem: ENEMY_ELEM, x: p.x, y: p.y, r: 9 * S, size: 30 * S, slowT: 0, rootT: 0, stunT: 0,
      hp: P0.minionHp || 60, maxHp: P0.minionHp || 60,
      spd: (30 + rnd() * 14) * S, hitCd: 0, flash: 0, bob: rnd() * 6
    })
  }
  function spawnBoss () {
    const hp = P0.bossHp || 2000
    boss = {
      kind: 'boss', boss: true, elem: ENEMY_ELEM, slowT: 0, rootT: 0, stunT: 0, x: A.cx, y: A.cy - A.ry * 0.55 * shrink, r: 22 * S, size: 78 * S,
      hp, maxHp: hp, spd: 26 * S, hitCd: 0, flash: 0, bob: 0,
      skillT: 4, slamT: 6, lungeT: 4, lunge: null, stacks: 0, stackT: 0, phase2: false, eat: 0
    }
    E.push(boss)
  }

  // 一波落雷时间表：9 道均匀撒在 2s ~ 25s；第三波成对落下
  function scheduleWave (w) {
    SCHED.length = 0
    const n = Math.max(1, Math.round((P0.strikes || 27) / 3))
    const t0 = 2
    const t1 = WAVE_SEC - 3
    for (let i = 0; i < n; i++) {
      const at = t0 + (t1 - t0) * (i + 0.5) / n + (rnd() - 0.5) * 1.2
      SCHED.push({ at, pair: w === 3 })
    }
    SCHED.sort((a, b) => a.at - b.at)
  }
  function addStrike (targetPlayer, warn) {
    let x, y
    if (targetPlayer) {
      // 预判：落在你前进方向上一点
      x = P.x + P.vx * 0.55 + (rnd() - 0.5) * 30 * S
      y = P.y + P.vy * 0.55 + (rnd() - 0.5) * 22 * S
      const o = { x, y }
      clampToArena(o, 6 * S)
      x = o.x; y = o.y
    } else {
      const p = randInArena(10 * S); x = p.x; y = p.y
    }
    STK.push({ x, y, r: 27 * S, warn: warn || 1.0, t: 0, hit: false })
  }
  function strikeLand (s) {
    s.hit = true
    shake = 0.25
    if (MJ && s.slam) {
      // 秘境首领的震地 / 重砸：冲击环，不是天雷
      FX.push({ k: 'ring', x: s.x, y: s.y, r: s.r * 1.1, c: 'rgba(255,170,120,', t: 0, life: 0.5 })
    } else {
      flash = 0.18
      FX.push({ k: 'bolt', x: s.x, y: s.y, t: 0, life: 0.32, seed: rnd() * 1000 })
    }
    FX.push({ k: 'ring', x: s.x, y: s.y, r: s.r, c: 'rgba(170,210,255,', t: 0, life: 0.45 })
    if (Math.hypot((P.x - s.x) / s.r, (P.y - s.y) / (s.r * 0.7)) < 1.05) {
      stats2.strikesTaken++
      // 心魔重砸按心魔伤害算（不吃天雷减伤）；天雷吃「近期坚持」减伤
      if (s.slam) hurtPlayer(P.maxHp * (MJ ? BOSS_DMG : (P0.bossDmg || 0.08)) * 1.5, 'slam')
      else hurtPlayer(P.maxHp * (P0.strikeDmg || 0.1) * (1 - red), 'strike')
    }
    // 天雷不长眼：小心魔也会被劈
    for (const e of E) {
      if (!e.boss && !e.dead && Math.hypot((e.x - s.x) / s.r, (e.y - s.y) / (s.r * 0.7)) < 1.1) hurtEnemy(e, e.maxHp * 0.6, '#aad2ff')
    }
    if (P0.fire && !s.slam) FIRE.push({ x: s.x, y: s.y, r: 20 * S, t: 0, life: 9 })
  }

  // ---------- 阶段 ----------
  function startWave (w) {
    wave = w
    phase = 'wave'
    phaseT = 0
    if (P0.shrink) shrink = [1, 0.88, 0.78][w - 1] || 0.78
    scheduleWave(w)
    const mins = (P0.minions || [3, 4, 5])[w - 1] || 3
    for (let i = 0; i < mins; i++) spawnMinion()
    banner = { t1: '第 ' + ['一', '二', '三'][w - 1] + ' 波天雷', t2: w === 3 ? '雷霆成双，留神！' : '看准地上的预警圈，及时闪开', life: 2.2 }
    clampToArena(P, P.r)
  }
  function startBoss () {
    phase = 'boss'
    phaseT = 0
    // 小心魔归位，心魔现身
    for (const e of E) if (!e.boss) { e.dead = true; FX.push({ k: 'ring', x: e.x, y: e.y, r: e.size * 0.5, c: 'rgba(160,140,220,', t: 0, life: 0.4 }) }
    STK.length = 0
    FIRE.length = 0
    spawnBoss()
    banner = { t1: '心魔 · ' + (P0.bossName || '心魔'), t2: P0.bossLine || '', life: 3.4 }
  }
  function finish (win) {
    if (ended) return
    ended = true
    phase = win ? 'win' : 'lose'
    phaseT = 0
    banner = win
      ? { t1: '渡劫成功', t2: '突破' + (P0.targetName || ''), life: 99 }
      : { t1: '渡劫失败', t2: '失败不掉修为，回去练一次再来', life: 99 }
    if (MJ) banner = win ? { t1: '秘境通关', t2: P0.name || '', life: 99 } : { t1: '力竭', t2: '止步第 ' + floor + ' 层', life: 99 }
    if (DUEL) banner = win ? { t1: '斗法胜', t2: '胜过 ' + (OPP.name || '分身'), life: 99 } : { t1: '斗法负', t2: '输了不掉任何东西，再练练', life: 99 }
    pushHud(true)
    setTimeout(() => {
      try {
        opt.onEnd && opt.onEnd({
          win, ms: Math.round(total * 1000 / speedMul), hits: stats2.hits, strikesTaken: stats2.strikesTaken,
          hpPct: Math.round(P.hp * 100 / P.maxHp), floor, loot, doubled,
          oppHpPct: clone ? Math.round(clone.hp * 100 / clone.maxHp) : 0,
          chest
        })
      } catch (e) {}
    }, 1400)
  }

  // ---------- 法术 ----------
  function aimAt (e) {
    if (!e) return { x: P.face, y: 0 }
    const l = dist(P, e) || 1
    return { x: (e.x - P.x) / l, y: (e.y - P.y) / l }
  }
  function nearestEnemy (range) {
    let best = null
    let bd = range || 1e9
    for (const e of E) {
      if (e.dead) continue
      const d = dist(P, e)
      if (d < bd) { bd = d; best = e }
    }
    return best
  }
  function cast (k) {
    if (ended || phase === 'intro' || !(k in CD) || CD[k] > 0) return false
    if (P.stunT > 0) return false
    if (k === 'dash') {
      let dx = moveX
      let dy = moveY
      if (Math.hypot(dx, dy) < 0.2) { dx = P.face; dy = 0 }
      const l = Math.hypot(dx, dy) || 1
      P.dash = { dx: dx / l, dy: dy / l, t: 0.18 }
      P.invul = Math.max(P.invul, 0.32)
      FX.push({ k: 'after', x: P.x, y: P.y, t: 0, life: 0.35 })
    } else if (k === 'fireball' || k === 'ice') {
      const e = nearestEnemy(420 * S)
      const a = aimAt(e)
      const ice = k === 'ice'
      B.push({
        x: P.x, y: P.y - 22 * S, vx: a.x * (ice ? 260 : 210) * S, vy: a.y * (ice ? 260 : 210) * S,
        r: (ice ? 6 : 8) * S, dmg: P.atk * (ice ? 2.2 : 3.2) * pw(k), mine: true,
        fire: !ice, ice, elem: SPELL_DEF[k].elem, life: 2.2
      })
    } else if (k === 'heal') {
      P.healT = 5
      P.healPer = P.maxHp * 0.30 * pw(k) * (DUEL ? 0.7 : 1) / 5
      FX.push({ k: 'ring', x: P.x, y: P.y, r: 30 * S, c: 'rgba(120,230,150,', t: 0, life: 0.6 })
    } else if (k === 'guard') {
      P.guardT = 3 * pw(k)
      FX.push({ k: 'ring', x: P.x, y: P.y, r: 26 * S, c: 'rgba(255,214,107,', t: 0, life: 0.6 })
    } else if (k === 'spike') {
      // 地刺：朝最近的敌人方向扇形突刺，击退
      const a = aimAt(nearestEnemy(260 * S))
      const ang = Math.atan2(a.y, a.x)
      FX.push({ k: 'spike', x: P.x, y: P.y, ang, t: 0, life: 0.45 })
      for (const e of E) {
        if (e.dead) continue
        const dx = e.x - P.x
        const dy = (e.y - P.y) / 0.85
        const d = Math.hypot(dx, dy)
        let da = Math.abs(Math.atan2(dy, dx) - ang)
        if (da > Math.PI) da = Math.PI * 2 - da
        if (d < 100 * S + e.r && da < 0.75) {
          hurtEnemy(e, P.atk * 2.6 * pw(k), ELEM_COLOR.土, '土')
          const kb = (e.boss ? 14 : 34) * S
          e.x += dx / (d || 1) * kb
          e.y += dy / (d || 1) * kb * 0.85
          clampToArena(e, e.r)
        }
      }
    } else if (k === 'vine') {
      const e = nearestEnemy(280 * S)
      if (!e) return false
      e.rootT = Math.max(e.rootT || 0, 1.5 * pw(k) * (e.boss ? 0.5 : 1))
      hurtEnemy(e, P.atk * 1.0 * pw(k), ELEM_COLOR.木, '木')
      FX.push({ k: 'vine', x: P.x, y: P.y - 20 * S, tx: e.x, ty: e.y - e.size * 0.3, t: 0, life: 0.5 })
    } else if (k === 'palm') {
      FX.push({ k: 'ring', x: P.x, y: P.y, r: 60 * S, c: 'rgba(255,230,120,', t: 0, life: 0.45 })
      FX.push({ k: 'bolt', x: P.x, y: P.y, t: 0, life: 0.25, seed: rnd() * 1000 })
      for (const e of E) {
        if (e.dead || Math.hypot(e.x - P.x, (e.y - P.y) / 0.85) > 62 * S + e.r) continue
        hurtEnemy(e, P.atk * 3.0 * pw(k), ELEM_COLOR.金, '金')
        e.stunT = Math.max(e.stunT || 0, e.boss ? 0.5 : 1)
      }
    } else if (k === 'shield') {
      P.shield = P.maxHp * 0.25 * pw(k)
      P.shieldT = 6
      FX.push({ k: 'ring', x: P.x, y: P.y, r: 30 * S, c: 'rgba(126,200,255,', t: 0, life: 0.6 })
    } else if (k === 'sword') {
      P.swordsT = 8
      P.swordCd = 0
    }
    CD[k] = SPELL_DEF[k].cd * (k === 'dash' ? 1 : MOD.cd)
    pushHud(true)
    return true
  }

  // ---------- 自动驾驶（自测 / 演示用：躲预警圈、绕着打、法术好了就放） ----------
  function botThink () {
    let dx = 0
    let dy = 0
    // 躲最近的预警圈 / 火圈
    let danger = null
    let dd = 1e9
    for (const s of STK) {
      if (s.hit) continue
      const d = Math.hypot((P.x - s.x) / s.r, (P.y - s.y) / (s.r * 0.7))
      if (d < 1.5 && d < dd) { dd = d; danger = s }
    }
    for (const f of FIRE.concat(FROST)) {
      const d = Math.hypot(P.x - f.x, P.y - f.y) / f.r
      if (d < 1.3 && d < dd) { dd = d; danger = { x: f.x, y: f.y, r: f.r, warn: 9, t: 0 } }
    }
    if (danger) {
      dx = P.x - danger.x; dy = P.y - danger.y
      if (Math.hypot(dx, dy) < 1) { dx = rnd() - 0.5; dy = rnd() - 0.5 }
      if (danger.warn - danger.t < 0.35 && dd < 1) cast('dash')
    } else {
      let e = boss && !boss.dead ? boss : nearestEnemy()
      // 首领护体：先去打阵眼
      if (boss && boss.shielded) {
        let bd = 1e9
        for (const o of E) if (o.kind === 'node' && !o.dead) { const d = dist(P, o); if (d < bd) { bd = d; e = o } }
      }
      // 馋鬼：抢灵果
      if (FRUIT.length) { const f = FRUIT[0]; dx = f.x - P.x; dy = f.y - P.y }
      else if (e) {
        const d = dist(P, e)
        const want = e.boss ? Math.min(110 * S, A.ry * shrink * 0.95) : 70 * S
        const tx = e.x - P.x
        const ty = e.y - P.y
        if (d > want * 1.2) { dx = tx; dy = ty } else if (d < want * 0.8) { dx = -tx; dy = -ty } else { dx = -ty; dy = tx }
      } else { dx = A.cx - P.x; dy = A.cy - P.y }
      // 懒魔：别站着
      if (Math.hypot(dx, dy) < 2) { dx = Math.cos(total); dy = Math.sin(total) }
      // 馋鬼扑咬蓄力中、瞄着自己：横向闪开
      const lunger = E.find(o => !o.dead && o.lunge && o.lunge.t > o.lunge.wind - 0.25 && o.lunge.t < o.lunge.wind && dist(P, o) < 160 * S)
      if (MJ && lunger && lunger !== boss && CD.dash <= 0) {
        moveX = -(lunger.y - P.y); moveY = lunger.x - P.x
        const l3 = Math.hypot(moveX, moveY) || 1
        moveX /= l3; moveY /= l3
        cast('dash')
        return
      }
      if (boss && boss.lunge && boss.lunge.t > boss.lunge.wind - 0.25 && boss.lunge.t < boss.lunge.wind && dist(P, boss) < 160 * S) {
        const lx = boss.x - P.x
        const ly = boss.y - P.y
        moveX = -ly; moveY = lx
        const l2 = Math.hypot(moveX, moveY) || 1
        moveX /= l2; moveY /= l2
        cast('dash')
        return
      }
    }
    const l = Math.hypot(dx, dy) || 1
    moveX = dx / l; moveY = dy / l
    if (P.hp < P.maxHp * 0.55) cast('heal')
    const near = nearestEnemy(400 * S)
    const nd = near ? dist(P, near) : 1e9
    if (boss && !boss.dead && dist(P, boss) < 100 * S) { cast('guard'); cast('shield') }
    if (P.hp < P.maxHp * 0.7) cast('shield')
    cast('fireball'); cast('ice')
    if (nd < 250 * S) { cast('vine'); cast('sword') }
    if (nd < 95 * S) cast('spike')
    if (nd < 58 * S) cast('palm')
  }

  // ---------- 更新 ----------
  function update (dt) {
    total += dt
    phaseT += dt
    if (banner && banner.life < 90) banner.life -= dt
    if (flash > 0) flash -= dt
    if (shake > 0) shake -= dt
    for (const k in CD) if (CD[k] > 0) CD[k] = Math.max(0, CD[k] - dt)

    if (phase === 'intro') { if (phaseT > (MJ || DUEL ? 2.4 : 3.2)) { if (MJ) startFloor(1); else if (DUEL) startDuel(); else startWave(1) } return }
    if (ended) { updateFx(dt); return }
    if (phase === 'choice') { if (bot && choice) botChoose(); updateFx(dt); return }
    if (bot) botThink()

    // 阶段推进
    if (MJ) mjTick(dt)
    else if (DUEL) {
      if (phase === 'duel' && phaseT >= DUEL_T && clone && !clone.dead) {
        // 时间到：比剩余生命百分比，平手算守方赢
        finish(P.hp / P.maxHp > clone.hp / clone.maxHp)
      }
    } else if (phase === 'wave') {
      while (SCHED.length && SCHED[0].at <= phaseT) {
        const s = SCHED.shift()
        const warn = wave === 3 ? 0.85 : 1.0
        addStrike(rnd() < 0.6, warn)
        if (s.pair) addStrike(false, warn)
      }
      if (phaseT >= WAVE_SEC) {
        if (wave < 3) {
          phase = 'break'; phaseT = 0
          // 调息：回 15% 生命
          const add = Math.round(P.maxHp * 0.15)
          P.hp = Math.min(P.maxHp, P.hp + add)
          text(P.x, P.y - 44 * S, '调息 +' + add, '#8fd48a', 13)
          banner = { t1: '天雷暂歇', t2: '调息片刻，回复生命', life: BREAK_SEC }
        } else startBoss()
      }
    } else if (phase === 'break') {
      if (phaseT >= BREAK_SEC) startWave(wave + 1)
    } else if (phase === 'boss') {
      // 心魔战里偶尔还有落雷
      if (Math.floor((phaseT - dt) / 5) !== Math.floor(phaseT / 5)) addStrike(true, 1.0)
    }

    // 玩家移动
    let mx = moveX
    let my = moveY
    const ml = Math.hypot(mx, my)
    if (ml > 1) { mx /= ml; my /= ml }
    const px0 = P.x
    const py0 = P.y
    if (P.dash) {
      const sp = 70 * S / 0.18
      P.x += P.dash.dx * sp * dt
      P.y += P.dash.dy * sp * dt
      P.dash.t -= dt
      if (P.dash.t <= 0) P.dash = null
    } else if (P.frozenT > 0 || P.rootT > 0 || P.stunT > 0) {
      if (P.frozenT > 0) P.frozenT -= dt
      if (P.rootT > 0) P.rootT -= dt
      if (P.stunT > 0) P.stunT -= dt
      P.ivx = 0; P.ivy = 0
    } else {
      const sp = P.spd * (P.slowT > 0 ? 0.6 : 1)
      if (ICE) {
        // 冰面：速度慢慢跟上摇杆，松手还会滑一段
        const k = Math.min(1, 3.4 * dt)
        P.ivx += (mx * sp - P.ivx) * k
        P.ivy += (my * sp * 0.85 - P.ivy) * k
        P.x += P.ivx * dt
        P.y += P.ivy * dt
      } else {
        P.x += mx * sp * dt
        P.y += my * sp * dt * 0.85
      }
    }
    if (P.slowT > 0) P.slowT -= dt
    clampToArena(P, P.r)
    P.vx = (P.x - px0) / Math.max(dt, 1e-3)
    P.vy = (P.y - py0) / Math.max(dt, 1e-3)
    if (Math.abs(mx) > 0.15) P.face = mx > 0 ? 1 : -1
    const step = Math.hypot(P.x - px0, P.y - py0)
    if (step < 6 * S * dt) P.stillT += dt; else P.stillT = 0
    if (P.invul > 0) P.invul -= dt
    if (P.guardT > 0) P.guardT -= dt
    if (counterTipT > 0) counterTipT -= dt
    if (P.shieldT > 0) { P.shieldT -= dt; if (P.shieldT <= 0) P.shield = 0 }
    // 御剑术：三柄飞剑，每 0.6 秒追击一次附近的敌人
    if (P.swordsT > 0) {
      P.swordsT -= dt
      P.swordCd -= dt
      if (P.swordCd <= 0) {
        const e = nearestEnemy(170 * S)
        if (e) {
          P.swordCd = 0.6
          hurtEnemy(e, P.atk * 0.8 * pw('sword'), ELEM_COLOR.金, '金')
          FX.push({ k: 'slash', x: e.x, y: e.y - e.size * 0.4, t: 0, life: 0.25 })
        } else P.swordCd = 0.15
      }
    }
    if (P.hurtFlash > 0) P.hurtFlash -= dt
    if (P.healT > 0) {
      P.healT -= dt
      P.hp = Math.min(P.maxHp, P.hp + P.healPer * dt)
    }

    // 普攻：自动打最近的敌人
    P.atkCd -= dt
    if (P.atkCd <= 0) {
      const e = nearestEnemy(170 * S)
      if (e) {
        const l = dist(P, e) || 1
        // 斗法里普攻也带本命五行（克制对每一下都生效）
        B.push({ x: P.x, y: P.y - 22 * S, vx: (e.x - P.x) / l * 280 * S, vy: (e.y - P.y + 10 * S) / l * 280 * S, r: 4 * S, dmg: P.atk, mine: true, life: 1, elem: DUEL ? P.elem : '' })
        P.atkCd = 0.55
      } else P.atkCd = 0.1
    }

    // 落雷
    for (let i = STK.length - 1; i >= 0; i--) {
      const s = STK[i]
      s.t += dt
      if (!s.hit && s.t >= s.warn) strikeLand(s)
      if (s.hit && s.t >= s.warn + 0.35) STK.splice(i, 1)
    }
    // 火圈
    for (let i = FIRE.length - 1; i >= 0; i--) {
      const f = FIRE[i]
      f.t += dt
      if (f.t >= f.life) { FIRE.splice(i, 1); continue }
      if (Math.hypot(P.x - f.x, (P.y - f.y) / 0.7) < f.r) {
        f.tick = (f.tick || 0) - dt
        if (f.tick <= 0) { f.tick = 0.5; hurtPlayer(P.maxHp * 0.02 * (1 - red), 'fire') }
      }
    }
    // 雷火劫：场地收缩时把人推回来
    if (P0.shrink) clampToArena(P, P.r)

    updateEnemies(dt)
    updateBullets(dt)
    updateFruit(dt)
    updateFx(dt)
    // 清掉死亡的敌人
    for (let i = E.length - 1; i >= 0; i--) if (E[i].dead && !E[i].boss) E.splice(i, 1)
  }

  function updateEnemies (dt) {
    for (const e of E) {
      if (e.dead) continue
      e.bob += dt
      if (e.flash > 0) e.flash -= dt
      if (e.hitCd > 0) e.hitCd -= dt
      if (e.slowT > 0) e.slowT -= dt
      if (e.rootT > 0) e.rootT -= dt
      if (e.stunT > 0) e.stunT -= dt
      let tx = P.x
      let ty = P.y
      let spd = e.spd * (e.slowT > 0 ? 0.6 : 1)
      const held = e.rootT > 0 || e.stunT > 0
      if (e.kind === 'clone') {
        const o = cloneAi(e, dt)
        if (o) { tx = o.x; ty = o.y; spd = e.spd * o.k * (e.slowT > 0 ? 0.6 : 1) }
      } else if (e.boss) {
        if (!e.phase2 && e.hp < e.maxHp * 0.5 && !e.shielded) {
          e.phase2 = true
          e.spd *= 1.35
          banner = { t1: (P0.bossName || '心魔') + '狂躁了', t2: '小心地上的红圈', life: 2 }
        }
        if (e.stunT <= 0) { if (MJ) mjBossAi(e, dt); else bossAi(e, dt) }
        if (e.lunge) { tx = e.lunge.x; ty = e.lunge.y; spd = e.spd * 4.2 }
        if (P0.boss === 'changgui' && FRUIT.length && !e.lunge) { tx = FRUIT[0].x; ty = FRUIT[0].y; spd = e.spd * 1.3 }
      }
      if (MJ && e.kind !== 'clone' && (!e.boss || (!e.shielded && e.stunT <= 0))) {
        const o = mjAim(e, dt)
        if (o) { tx = o.x; ty = o.y; spd = e.spd * o.k * (e.slowT > 0 ? 0.6 : 1) }
      }
      if (e.kind === 'node') continue
      // 秘境首领护体时站桩维持护体，不追人
      if (MJ && e.boss && e.shielded) { tx = e.x; ty = e.y }
      const d = Math.hypot(tx - e.x, ty - e.y)
      if (!held && d > e.r) { e.x += (tx - e.x) / d * spd * dt; e.y += (ty - e.y) / d * spd * dt * 0.85 }
      clampToArena(e, e.r)
      // 接触伤害（被眩晕时不出手）
      if (e.kind !== 'clone' && e.stunT <= 0 && dist(e, P) < e.r + P.r && e.hitCd <= 0) {
        if (e.kind === 'node') continue
        const mul = MJ ? (e.dmgK || 0.04 * DMGK) : (e.boss ? (P0.bossDmg || 0.08) * (1 + 0.1 * (e.stacks || 0)) : 0.04)
        hurtPlayer(P.maxHp * mul, e.boss ? 'boss' : (e.elite ? 'elite' : 'touch:' + e.kind))
        e.hitCd = e.boss ? 1.1 : (MJ ? 1.2 : 0.9)
        // 秘境：首领 / 精英撞到人会把人弹开，冲撞到此为止（不会贴着一直打）
        if (MJ && (e.boss || e.elite)) {
          const l = dist(P, e) || 1
          P.x += (P.x - e.x) / l * 34 * S
          P.y += (P.y - e.y) / l * 34 * S * 0.85
          clampToArena(P, P.r)
          // 冰面上的滑行速度也改成被弹开的方向，不会又滑回去
          P.ivx = (P.x - e.x) / l * P.spd * 0.6
          P.ivy = (P.y - e.y) / l * P.spd * 0.5
          e.lunge = null
        }
        if (e.kind === 'fox') e.retreat = 1.0
      }
    }
  }

  function bossAi (e, dt) {
    // 懒魔：你站着不动，它就攒「懒惰」层数（每层 +10% 伤害，最多 10 层）；你一动就散
    if (P0.boss === 'lanmo') {
      e.stackT += dt
      if (P.stillT > 0.8 && e.stackT > 0.8) { e.stacks = Math.min(10, e.stacks + 1); e.stackT = 0; text(e.x, e.y - e.size * 0.7, '懒惰 ×' + e.stacks, '#c9b8ff', 13) }
      if (P.stillT === 0 && e.stacks > 0 && e.stackT > 0.5) { e.stacks--; e.stackT = 0 }
      // 倦怠波：一圈慢弹
      e.skillT -= dt
      e.charge = e.skillT < 0.6
      if (e.skillT <= 0) {
        e.skillT = e.phase2 ? 3.4 : 5
        const n = e.phase2 ? 14 : 10
        for (let i = 0; i < n; i++) {
          const a = i / n * Math.PI * 2 + rnd() * 0.2
          // 从身体边缘发出，贴脸时也不会一圈全中
          B.push({ x: e.x + Math.cos(a) * (e.r + 6 * S), y: e.y - e.size * 0.3 + Math.sin(a) * (e.r + 6 * S) * 0.8, vx: Math.cos(a) * 85 * S, vy: Math.sin(a) * 85 * S * 0.8, r: 7 * S, dmg: P.maxHp * (P0.bossDmg || 0.08) * 0.8 * (1 + 0.1 * e.stacks), mine: false, life: 3.2, c: 'lazy' })
        }
      }
    }
    // 馋鬼：扑咬（先蓄力 0.6 秒）
    if (P0.boss === 'changgui') {
      e.lungeT -= dt
      if (!e.lunge && e.lungeT <= 0) { e.lunge = { x: P.x, y: P.y, wind: 0.6, t: 0 }; e.lungeT = e.phase2 ? 3 : 4.2 }
      if (e.lunge) {
        e.lunge.t += dt
        if (e.lunge.t < e.lunge.wind) { e.lunge.x = P.x; e.lunge.y = P.y } // 蓄力时一直瞄着你
        if (e.lunge.t > e.lunge.wind + 0.5) e.lunge = null
      }
    }
    // 二阶段：红色预警圈重砸
    if (e.phase2) {
      e.slamT -= dt
      if (e.slamT <= 0) {
        e.slamT = 4.5
        STK.push({ x: P.x, y: P.y, r: 34 * S, warn: 1.1, t: 0, hit: false, slam: true })
      }
    }
  }

  function updateBullets (dt) {
    for (let i = B.length - 1; i >= 0; i--) {
      const b = B[i]
      b.x += b.vx * dt
      b.y += b.vy * dt
      b.life -= dt
      let gone = b.life <= 0
      if (b.mine) {
        for (const e of E) {
          if (e.dead) continue
          if (Math.hypot(e.x - b.x, (e.y - e.size * 0.35) - b.y) < e.r + b.r + 6 * S) {
            hurtEnemy(e, b.dmg, b.fire ? '#ff9a4d' : (b.ice ? '#7ec8ff' : '#ffe08a'), b.elem)
            if (b.ice) e.slowT = Math.max(e.slowT || 0, 2.5)
            if (b.fire) {
              FX.push({ k: 'ring', x: b.x, y: b.y, r: 26 * S, c: 'rgba(255,150,70,', t: 0, life: 0.4 })
              for (const o of E) if (o !== e && !o.dead && dist(o, b) < 26 * S) hurtEnemy(o, b.dmg * 0.5, '#ff9a4d', b.elem)
            }
            gone = true
            break
          }
        }
      } else if (Math.hypot(P.x - b.x, (P.y - 18 * S) - b.y) < P.r + b.r + 4 * S) {
        hurtPlayer(b.dmg, b.spell ? 'spell' : 'bullet', b.elem)
        if (b.slow) P.slowT = Math.max(P.slowT, 2)
        gone = true
      }
      if (gone) B.splice(i, 1)
    }
  }

  // 馋鬼：场上隔一会儿长出一颗灵果，你拿到回血，它吃到也回血
  function updateFruit (dt) {
    if (P0.boss !== 'changgui' || phase !== 'boss' || !boss || boss.dead) return
    boss.eat -= dt
    if (boss.eat <= 0 && FRUIT.length < 2) {
      boss.eat = boss.phase2 ? 5 : 7
      const p = randInArena(20 * S)
      FRUIT.push({ x: p.x, y: p.y, t: 0 })
    }
    for (let i = FRUIT.length - 1; i >= 0; i--) {
      const f = FRUIT[i]
      f.t += dt
      if (Math.hypot(P.x - f.x, P.y - f.y) < P.r + 12 * S) {
        P.hp = Math.min(P.maxHp, P.hp + P.maxHp * 0.18)
        text(P.x, P.y - 44 * S, '灵果 +18%', '#8fd48a', 13)
        FRUIT.splice(i, 1)
      } else if (Math.hypot(boss.x - f.x, boss.y - f.y) < boss.r + 10 * S) {
        boss.hp = Math.min(boss.maxHp, boss.hp + boss.maxHp * 0.08)
        text(boss.x, boss.y - boss.size * 0.7, '馋鬼吃掉了灵果！', '#ff8a8a', 13)
        FRUIT.splice(i, 1)
      }
    }
  }

  function updateFx (dt) {
    for (let i = FX.length - 1; i >= 0; i--) {
      const f = FX[i]
      f.t += dt
      if (f.k === 'text') f.y -= 26 * S * dt
      if (f.t >= f.life) FX.splice(i, 1)
    }
  }

  // ---------- 秘境 ----------
  function spawnKind (kind, opt2) {
    const o = opt2 || {}
    const p = o.at || edgePoint()
    const base = P0.minionHp || 60
    const spec = {
      fox: { hp: 0.7, spd: 54, size: 30, dmg: 0.022 },
      boar: { hp: 1.3, spd: 32, size: 32, dmg: 0.03 },
      lazy: { hp: 1.0, spd: 28, size: 30, dmg: 0.025 },
      centipede: { hp: 1.0, spd: 34, size: 32, dmg: 0.022 },
      glutton: { hp: 1.1, spd: 40, size: 32, dmg: 0.022 }
    }[kind] || { hp: 1, spd: 32, size: 30, dmg: 0.025 }
    const e = {
      kind, elem: ENEMY_ELEM, x: p.x, y: p.y, r: 9 * S, size: spec.size * S * (o.elite ? 1.5 : 1),
      hp: base * spec.hp, maxHp: base * spec.hp, spd: (spec.spd + rnd() * 8) * S,
      hitCd: 0, flash: 0, bob: rnd() * 6, slowT: 0, rootT: 0, stunT: 0,
      dmgK: spec.dmg * DMGK, skT: 1 + rnd() * 2, lunge: null, retreat: 0
    }
    if (o.elite) {
      const hp = P0.eliteHp || base * 5
      e.elite = true
      e.hp = e.maxHp = hp
      e.r = 13 * S
      e.dmgK = spec.dmg * 1.6 * DMGK
      e.affix = o.affix
      e.affixName = { frenzy: '狂暴', split: '分裂', shield: '护盾', elem: '五行护体' }[o.affix] || '精英'
      if (o.affix === 'frenzy') { e.spd *= 1.5; e.dmgK *= 1.4 }
      if (o.affix === 'shield') e.eshield = hp * 0.5
    }
    E.push(e)
    return e
  }
  function kindsPick () {
    const ks = P0.minionKinds || ['lazy']
    return ks[Math.floor(rnd() * ks.length)]
  }
  function spawnBatch (n) { for (let i = 0; i < n; i++) spawnKind(kindsPick()) }

  function startFloor (n) {
    floor = n
    floorType = ['', 'fight', 'fight', 'event', 'elite', 'boss'][n]
    phaseT = 0
    // 地上剩的灵石自动收走；敌方弹道清空
    loot += ORBS.length
    ORBS.length = 0
    B.length = 0
    STK.length = 0
    if (ICE) {
      FROST.length = 0
      for (let i = 0; i < 3; i++) { const q = randInArena(30 * S); FROST.push({ x: q.x, y: q.y, r: 28 * S, t: 0, life: 9999 }) }
    }
    const extra = ICE ? 1 : 0
    if (floorType === 'fight') {
      phase = 'fight'
      queue = n === 1 ? [3 + extra, 3 + extra] : [4 + extra, 4 + extra]
      spawnBatch(queue.shift())
      banner = { t1: '第 ' + ['一', '二', '三', '四', '五'][n - 1] + ' 层', t2: '清掉所有心魔', life: 2 }
    } else if (floorType === 'event') {
      phase = 'choice'
      choice = { kind: 'event', title: '奇遇', options: EVENTS.map(x => ({ k: x.k, n: x.n, d: x.d })) }
      emitChoice()
    } else if (floorType === 'elite') {
      phase = 'fight'
      queue = []
      const affixes = ['frenzy', 'split', 'shield', 'elem'].sort(() => rnd() - 0.5)
      spawnKind(kindsPick(), { elite: true, affix: affixes[0] })
      spawnKind(kindsPick(), { elite: true, affix: affixes[1] })
      spawnBatch(2 + extra)
      banner = { t1: '第四层 · 精英', t2: '两只精英心魔：注意它们的词缀', life: 2.4 }
    } else {
      phase = 'boss'
      queue = []
      spawnMjBoss()
      banner = { t1: P0.bossName || '首领', t2: P0.name || '', life: 2.6 }
    }
  }
  function spawnMjBoss () {
    const hp = P0.bossHp || 2000
    boss = {
      kind: 'boss', boss: true, elem: ENEMY_ELEM, slowT: 0, rootT: 0, stunT: 0,
      x: A.cx, y: A.cy - A.ry * 0.5, r: 24 * S, size: 84 * S,
      hp, maxHp: hp, spd: 30 * S, hitCd: 0, flash: 0, bob: 0, dmgK: BOSS_DMG,
      skillT: 3, slamT: 6, lungeT: 3.5, lunge: null, phase2: false, shieldIdx: 0, addT: 10
    }
    E.push(boss)
  }
  function floorClear () {
    if (floor >= 5) return
    phase = 'choice'
    const pool = UPGRADES.slice().sort(() => rnd() - 0.5).slice(0, 3)
    choice = { kind: 'up', title: '顿悟 · 选一项', options: pool.map(x => ({ k: x.k, n: x.n, d: x.d })) }
    emitChoice()
  }
  function emitChoice () {
    pushHud(true)
    try { opt.onChoice && opt.onChoice(choice) } catch (e) {}
  }
  function mjChoose (i) {
    if (phase !== 'choice' || !choice) return false
    const o = choice.options[i]
    if (!o) return false
    const kind = choice.kind
    choice = null
    try { opt.onChoice && opt.onChoice(null) } catch (e) {}
    if (kind === 'up') {
      applyUp(o.k)
      text(P.x, P.y - 50 * S, o.n, '#ffd66b', 15)
      startFloor(floor + 1)
      return true
    }
    // 奇遇
    if (o.k === 'spring') {
      P.hp = P.maxHp
      text(P.x, P.y - 50 * S, '灵泉：生命回满', '#8fd48a', 15)
      floorClear()
    } else if (o.k === 'chest') {
      chest = true
      loot += 10
      text(P.x, P.y - 50 * S, '古修遗府：灵石 +10', '#9ff0ff', 15)
      floorClear()
    } else {
      phase = 'trial'
      trialT = 20
      queue = [4]
      spawnBatch(4)
      banner = { t1: '心魔考验', t2: '20 秒内清掉全部心魔', life: 2 }
    }
    return true
  }
  function applyUp (k) {
    if (k === 'atk') MOD.atk *= 1.15
    else if (k === 'hp') { P.maxHp = Math.round(P.maxHp * 1.2); P.hp = Math.min(P.maxHp, P.hp + P.maxHp * 0.2) }
    else if (k === 'spd') P.spd *= 1.12
    else if (k === 'cd') MOD.cd *= 0.85
    else if (k === 'leech') MOD.leech += 0.05
    else if (k === 'crit') MOD.crit += 0.15
    else if (k === 'elem') MOD.elem += 0.15
    else if (k === 'heal') P.hp = Math.min(P.maxHp, P.hp + P.maxHp * 0.35)
  }
  function botChoose () {
    if (!choice) return
    if (choice.kind === 'event') return mjChoose(P.hp < P.maxHp * 0.6 ? 0 : 2)
    const pref = ['hp', 'atk', 'heal', 'leech', 'cd', 'crit', 'elem', 'spd']
    let best = 0
    let bi = 99
    choice.options.forEach((o, i) => { const r = pref.indexOf(o.k); if (r < bi) { bi = r; best = i } })
    if (P.hp < P.maxHp * 0.4) { const h = choice.options.findIndex(o => o.k === 'heal'); if (h >= 0) best = h }
    mjChoose(best)
  }

  function mjTick (dt) {
    const alive = E.filter(e => !e.dead && !e.boss && e.kind !== 'node')
    if (phase === 'fight') {
      if (queue.length && alive.length <= 1) spawnBatch(queue.shift())
      else if (!queue.length && !alive.length) floorClear()
    } else if (phase === 'trial') {
      trialT -= dt
      if (queue.length && alive.length <= 1) spawnBatch(queue.shift())
      if (!queue.length && !alive.length) {
        doubled = true
        banner = { t1: '考验通过', t2: '本次秘境奖励翻倍', life: 2 }
        floorClear()
      } else if (trialT <= 0) {
        for (const e of alive) { e.dead = true; FX.push({ k: 'ring', x: e.x, y: e.y, r: e.size * 0.5, c: 'rgba(160,140,220,', t: 0, life: 0.4 }) }
        queue = []
        P.hp = Math.max(1, Math.round(P.hp * 0.5))
        banner = { t1: '考验失败', t2: '心魔反噬，气血减半', life: 2 }
        floorClear()
      }
    }
    // 灵石：自己捡；馋鬼会抢
    for (let i = ORBS.length - 1; i >= 0; i--) {
      const o = ORBS[i]
      o.t += dt
      if (Math.hypot(P.x - o.x, P.y - o.y) < P.r + 14 * S) { loot++; text(o.x, o.y - 14 * S, '灵石 +1', '#9ff0ff', 12); ORBS.splice(i, 1); continue }
      for (const e of E) {
        if (e.kind === 'glutton' && !e.dead && Math.hypot(e.x - o.x, e.y - o.y) < e.r + 10 * S) {
          e.hp = Math.min(e.maxHp, e.hp + e.maxHp * 0.25)
          text(e.x, e.y - e.size * 0.8, '馋鬼抢走了灵石！', '#ff8a8a', 12)
          ORBS.splice(i, 1)
          break
        }
      }
    }
    // 寒气池：站在里面 1.5 秒会被冻住 1 秒
    if (ICE) {
      let inPool = false
      for (let i = FROST.length - 1; i >= 0; i--) {
        const f = FROST[i]
        f.t += dt
        if (f.t >= f.life) { FROST.splice(i, 1); continue }
        if (Math.hypot(P.x - f.x, (P.y - f.y) / 0.7) < f.r) inPool = true
      }
      if (inPool && P.frozenT <= 0) {
        P.chill += dt
        if (P.chill >= 2) { P.chill = 0; P.frozenT = 1; text(P.x, P.y - 50 * S, '冻住了！', '#bfe8ff', 14) }
      } else P.chill = Math.max(0, P.chill - dt * 2)
    }
  }

  function mjOnKill (e) {
    if (e.kind === 'node') {
      if (boss && boss.shielded && !E.some(o => o.kind === 'node' && !o.dead)) {
        boss.shielded = false
        banner = { t1: '护体已破', t2: '趁现在！', life: 1.6 }
      }
      return
    }
    if (e.boss) return
    const n = e.elite ? 3 : (rnd() < 0.35 ? 1 : 0)
    for (let i = 0; i < n; i++) ORBS.push({ x: e.x + (rnd() - 0.5) * 24 * S, y: e.y + (rnd() - 0.5) * 16 * S, t: 0 })
    if (e.affix === 'split') {
      for (let i = 0; i < 2; i++) {
        const m = spawnKind(e.kind, { at: { x: e.x + (i ? 14 : -14) * S, y: e.y } })
        m.hp = m.maxHp = m.maxHp * 0.6
        m.size *= 0.8
      }
      text(e.x, e.y - e.size * 0.6, '分裂！', '#c9b8ff', 13)
    }
  }

  // 小怪行为：灵狐打了就跑；山猪妖蓄力冲撞；冰蚣吐冰（减速）；馋鬼去抢地上的灵石
  function mjAim (e, dt) {
    // 玄冰蛟：远程首领，保持距离吐冰
    if (e.boss && P0.boss === 'jiao') {
      const d = dist(e, P)
      if (d < 115 * S) return { x: e.x + (e.x - P.x), y: e.y + (e.y - P.y), k: 0.9 }
      if (d > 200 * S) return { x: P.x, y: P.y, k: 1 }
      return { x: e.x - (P.y - e.y) * 0.3, y: e.y + (P.x - e.x) * 0.3, k: 0.4 }
    }
    if (e.boss && P0.boss !== 'zhuwang') return null
    if (e.kind === 'fox' && e.retreat > 0) {
      e.retreat -= dt
      return { x: e.x + (e.x - P.x), y: e.y + (e.y - P.y), k: 1.1 }
    }
    if (e.kind === 'boar' || (e.boss && P0.boss === 'zhuwang')) {
      e.skT -= dt
      if (!e.lunge && e.skT <= 0 && dist(e, P) < 220 * S) { e.lunge = { x: P.x, y: P.y, wind: 0.55, t: 0 }; e.skT = 3.5 + rnd() }
      if (e.lunge) {
        e.lunge.t += dt
        if (e.lunge.t < e.lunge.wind) { e.lunge.x = P.x; e.lunge.y = P.y; return { x: e.x, y: e.y, k: 0 } }
        if (e.lunge.t > e.lunge.wind + 0.5) e.lunge = null
        else return { x: e.lunge.x, y: e.lunge.y, k: 3.6 }
      }
    }
    if (e.kind === 'centipede') {
      e.skT -= dt
      if (e.skT <= 0 && dist(e, P) < 240 * S) {
        e.skT = 3 + rnd()
        const l = dist(e, P) || 1
        B.push({ x: e.x, y: e.y - e.size * 0.3, vx: (P.x - e.x) / l * 120 * S, vy: (P.y - e.y) / l * 120 * S, r: 5 * S, dmg: P.maxHp * 0.03 * DMGK, mine: false, life: 3, slow: true })
      }
    }
    if (e.kind === 'glutton' && ORBS.length) {
      let best = ORBS[0]
      let bd = 1e9
      for (const o of ORBS) { const d = Math.hypot(o.x - e.x, o.y - e.y); if (d < bd) { bd = d; best = o } }
      return { x: best.x, y: best.y, k: 1.2 }
    }
    return null
  }

  // 首领：赤鬃猪王（冲撞 + 震地圈，狂躁后召山猪妖）；玄冰蛟（冰息扇形 + 寒气池，狂躁后更密）
  function mjBossAi (e, dt) {
    // 护体：70% / 35% 各一次，场上出现 3 个阵眼
    const marks = [0.7, 0.35]
    if (!e.shielded && e.shieldIdx < marks.length && e.hp <= e.maxHp * marks[e.shieldIdx]) {
      e.shieldIdx++
      e.shielded = true
      e.lunge = null
      for (let i = 0; i < 3; i++) {
        const q = randInArena(26 * S)
        E.push({ kind: 'node', x: q.x, y: q.y, r: 10 * S, size: 34 * S, hp: (P0.minionHp || 60) * 1.6, maxHp: (P0.minionHp || 60) * 1.6, spd: 0, hitCd: 9, flash: 0, bob: 0, slowT: 0, rootT: 0, stunT: 0, elem: '' })
      }
      banner = { t1: (P0.bossName || '首领') + '护体！', t2: '击碎场上三个阵眼', life: 2.2 }
    }
    if (!e.phase2 && e.hp < e.maxHp * 0.5) {
      e.phase2 = true
      e.spd *= 1.3
      banner = { t1: (P0.bossName || '首领') + '狂躁了', t2: '小心地上的红圈', life: 2 }
    }
    // 护体期间：出手变慢、不叫小弟，给玩家去打阵眼的空间
    if (e.shielded) dt *= 0.6
    // 定期叫小弟
    if (!e.shielded) e.addT -= dt
    if (e.addT <= 0) {
      e.addT = e.phase2 ? 9 : 12
      if (E.filter(o => !o.dead && !o.boss && o.kind !== 'node').length < 4) spawnBatch(2)
    }
    if (P0.boss === 'zhuwang') {
      // 冲撞在 mjAim 里（和山猪妖同一套），这里只管震地
      e.slamT -= dt
      if (e.slamT <= 0) {
        e.slamT = e.phase2 ? 4.5 : 6.5
        STK.push({ x: e.x, y: e.y, r: 70 * S, warn: 1.0, t: 0, hit: false, slam: true })
      }
    } else if (P0.boss === 'jiao') {
      e.skillT -= dt
      e.charge = e.skillT < 0.6
      if (e.skillT <= 0) {
        e.skillT = e.phase2 ? 3 : 4.2
        const n = e.phase2 ? 11 : 7
        const base = Math.atan2(P.y - e.y, P.x - e.x)
        for (let i = 0; i < n; i++) {
          const a = base + (i - (n - 1) / 2) * 0.16
          B.push({ x: e.x + Math.cos(a) * (e.r + 6 * S), y: e.y - e.size * 0.3, vx: Math.cos(a) * 110 * S, vy: Math.sin(a) * 110 * S * 0.85, r: 6 * S, dmg: P.maxHp * BOSS_DMG * 0.6, mine: false, life: 3, slow: true })
        }
      }
      e.slamT -= dt
      if (e.slamT <= 0) {
        e.slamT = e.phase2 ? 4 : 6
        FROST.push({ x: P.x, y: P.y, r: 30 * S, t: 0, life: 10 })
      }
    }
  }

  // ---------- 斗法：同门分身 ----------
  function startDuel () {
    phase = 'duel'
    phaseT = 0
    const sp = []
    for (const it of OPP.spells || []) {
      const k = typeof it === 'string' ? it : it && it.key
      if (k && SPELL_DEF[k]) sp.push({ key: k, lv: Math.max(1, Math.min(5, Number(it && it.lv) || 1)) })
    }
    clone = {
      kind: 'clone', boss: true, name: OPP.name || '分身', elem: OPP.elem || '',
      x: A.cx, y: A.cy - A.ry * 0.45, r: 10 * S, size: 54 * S,
      hp: OPP.maxHp || 300, maxHp: OPP.maxHp || 300, atk: OPP.atk || 20, spd: P.spd * 0.95,
      hitCd: 0, flash: 0, bob: 0, slowT: 0, rootT: 0, stunT: 0,
      spells: sp, cd: { dash: 1.5 }, atkCd: 1, healT: 0, healPer: 0, guardT: 0, eshield: 0, shieldT: 0,
      swordsT: 0, swordCd: 0, strafe: 1, strafeT: 2, face: -1, think: 0
    }
    sp.forEach(s2 => { clone.cd[s2.key] = 1 + rnd() * 2 })
    boss = clone
    E.push(clone)
    P.x = A.cx; P.y = A.cy + A.ry * 0.45
  }
  function cpw (e, k) { const s2 = e.spells.find(x => x.key === k); return 1 + 0.15 * (((s2 && s2.lv) || 1) - 1) }

  // 分身 AI：保持距离风筝、普攻、按情况放法术、看到你的法球飞来会闪
  function cloneAi (e, dt) {
    for (const k in e.cd) if (e.cd[k] > 0) e.cd[k] -= dt
    if (e.invul > 0) e.invul -= dt
    if (e.healT > 0) { e.healT -= dt; e.hp = Math.min(e.maxHp, e.hp + e.healPer * dt) }
    if (e.guardT > 0) e.guardT -= dt
    if (e.shieldT > 0) { e.shieldT -= dt; if (e.shieldT <= 0) e.eshield = 0 }
    const d = dist(e, P)
    e.face = P.x < e.x ? -1 : 1
    if (e.stunT > 0) return { x: e.x, y: e.y, k: 0 }
    // 闪避：你的法球朝它飞来
    if (e.cd.dash <= 0) {
      for (const b of B) {
        if (!b.mine || !(b.fire || b.ice)) continue
        const bd = Math.hypot(b.x - e.x, b.y - e.y)
        if (bd < 80 * S && (b.vx * (e.x - b.x) + b.vy * (e.y - b.y)) > 0) {
          const l = Math.hypot(b.vx, b.vy) || 1
          e.x += -b.vy / l * 60 * S * e.strafe
          e.y += b.vx / l * 60 * S * e.strafe * 0.85
          clampToArena(e, e.r)
          e.cd.dash = 3.5
          FX.push({ k: 'ring', x: e.x, y: e.y, r: 16 * S, c: 'rgba(95,211,192,', t: 0, life: 0.3 })
          break
        }
      }
    }
    // 普攻
    e.atkCd -= dt
    if (e.atkCd <= 0 && d < 170 * S) {
      B.push({ x: e.x, y: e.y - 22 * S, vx: (P.x - e.x) / d * 280 * S, vy: (P.y - e.y + 10 * S) / d * 280 * S, r: 4 * S, dmg: e.atk, mine: false, life: 1, elem: e.elem })
      e.atkCd = 0.55
    }
    // 法术（稍微慢半拍，给真人反应空间）
    e.think -= dt
    if (e.think <= 0) {
      e.think = 0.2
      for (const s2 of e.spells) {
        const k = s2.key
        if ((e.cd[k] || 0) > 0) continue
        const pwk = cpw(e, k)
        const elem = SPELL_DEF[k].elem
        let used = false
        if ((k === 'fireball' || k === 'ice') && d < 380 * S) {
          const ice = k === 'ice'
          B.push({ x: e.x, y: e.y - 22 * S, vx: (P.x - e.x) / d * (ice ? 240 : 200) * S, vy: (P.y - e.y) / d * (ice ? 240 : 200) * S, r: (ice ? 6 : 8) * S, dmg: e.atk * (ice ? 2.2 : 3.2) * pwk, mine: false, spell: true, elem, slow: ice, life: 2.4, c2: ice ? 'ice' : 'fire' })
          used = true
        } else if (k === 'heal' && e.hp < e.maxHp * 0.55) {
          e.healT = 5; e.healPer = e.maxHp * 0.30 * 0.7 * pwk / 5; used = true
          FX.push({ k: 'ring', x: e.x, y: e.y, r: 30 * S, c: 'rgba(120,230,150,', t: 0, life: 0.6 })
        } else if (k === 'guard' && d < 110 * S) {
          e.guardT = 3 * pwk; used = true
          FX.push({ k: 'ring', x: e.x, y: e.y, r: 26 * S, c: 'rgba(255,214,107,', t: 0, life: 0.6 })
        } else if (k === 'shield' && e.hp < e.maxHp * 0.75) {
          e.eshield = e.maxHp * 0.25 * pwk; e.shieldT = 6; used = true
        } else if (k === 'spike' && d < 100 * S) {
          FX.push({ k: 'spike', x: e.x, y: e.y, ang: Math.atan2(P.y - e.y, P.x - e.x), t: 0, life: 0.45 })
          hurtPlayer(e.atk * 2.6 * pwk, 'spell', '土')
          const l = d || 1
          P.x += (P.x - e.x) / l * 30 * S; P.y += (P.y - e.y) / l * 25 * S; clampToArena(P, P.r)
          used = true
        } else if (k === 'vine' && d < 280 * S) {
          P.rootT = Math.max(P.rootT, 1.0 * pwk)
          hurtPlayer(e.atk * 1.0 * pwk, 'spell', '木')
          FX.push({ k: 'vine', x: e.x, y: e.y - 20 * S, tx: P.x, ty: P.y - 20 * S, t: 0, life: 0.5 })
          used = true
        } else if (k === 'palm' && d < 62 * S) {
          FX.push({ k: 'ring', x: e.x, y: e.y, r: 60 * S, c: 'rgba(255,230,120,', t: 0, life: 0.45 })
          hurtPlayer(e.atk * 3.0 * pwk, 'spell', '金')
          P.stunT = Math.max(P.stunT, 0.6)
          used = true
        } else if (k === 'sword' && d < 250 * S) {
          e.swordsT = 8; e.swordCd = 0; used = true
        }
        if (used) { e.cd[k] = SPELL_DEF[k].cd * 1.05; break }
      }
    }
    if (e.swordsT > 0) {
      e.swordsT -= dt
      e.swordCd -= dt
      if (e.swordCd <= 0 && d < 170 * S) { e.swordCd = 0.6; hurtPlayer(e.atk * 0.8 * cpw(e, 'sword'), 'spell', '金'); FX.push({ k: 'slash', x: P.x, y: P.y - 30 * S, t: 0, life: 0.25 }) }
    }
    if (e.rootT > 0) return { x: e.x, y: e.y, k: 0 }
    // 走位：保持约 100 的距离，左右横移
    e.strafeT -= dt
    if (e.strafeT <= 0) { e.strafeT = 1.5 + rnd() * 1.5; e.strafe *= -1 }
    const want = Math.min(100 * S, A.ry * 0.9)
    if (d > want * 1.25) return { x: P.x, y: P.y, k: 1 }
    if (d < want * 0.75) return { x: e.x + (e.x - P.x), y: e.y + (e.y - P.y), k: 1 }
    return { x: e.x - (P.y - e.y) * e.strafe, y: e.y + (P.x - e.x) * e.strafe, k: 0.6 }
  }

  function drawClone (e) {
    const w = 36 * S
    const h = 54 * S
    const bob = Math.sin(total * 4 + 1) * 1.2 * S
    ellipse(e.x, e.y + 2 * S, 14 * S, 4.5 * S, 'rgba(0,0,0,0.35)')
    // 分身：外圈一层淡紫色灵光，和真人区分
    ellipse(e.x, e.y - h * 0.45, w * 0.8, h * 0.6, 'rgba(201,184,255,0.12)', 'rgba(201,184,255,0.5)', 1.2)
    if (e.guardT > 0) ellipse(e.x, e.y - h * 0.45, w * 0.85, h * 0.62, 'rgba(255,214,107,0.16)', 'rgba(255,214,107,0.85)', 2)
    if (e.eshield > 0) ellipse(e.x, e.y - h * 0.45, w * 0.95, h * 0.7, 'rgba(126,200,255,0.14)', 'rgba(126,200,255,0.8)', 1.5)
    if (e.healT > 0) ellipse(e.x, e.y - h * 0.45, w * 0.75, h * 0.55, 'rgba(120,230,150,0.12)')
    if (!drawImg(IMG.opp, e.x - w / 2, e.y - h + bob, w, h, e.face < 0, e.flash > 0 ? 0.55 : 0.95)) {
      ellipse(e.x, e.y - h * 0.5, w * 0.35, h * 0.45, '#b9a6e0', '#2a1c38', 2)
    }
    if (e.swordsT > 0) {
      for (let i = 0; i < 3; i++) {
        const a = total * 3 + i * Math.PI * 2 / 3
        ctx.save(); ctx.translate(e.x + Math.cos(a) * 30 * S, e.y - h * 0.5 + Math.sin(a) * 16 * S); ctx.rotate(a + Math.PI / 2)
        ctx.fillStyle = '#d9ccff'; ctx.fillRect(-1.5 * S, -9 * S, 3 * S, 14 * S); ctx.restore()
      }
    }
    if (e.slowT > 0) ellipse(e.x, e.y + 1 * S, 13 * S, 4 * S, null, 'rgba(126,200,255,0.8)', 1.5)
    if (e.rootT > 0) { ctx.save(); ctx.strokeStyle = '#6fcf6a'; ctx.lineWidth = 2.5 * S; ctx.beginPath(); ctx.ellipse(e.x, e.y - h * 0.1, w * 0.45, h * 0.06, 0, 0, Math.PI * 2); ctx.stroke(); ctx.restore() }
    if (e.stunT > 0) { ctx.save(); ctx.fillStyle = '#ffe08a'; ctx.font = 'bold ' + Math.round(12 * Math.min(1.3, S)) + 'px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('✦ ✦', e.x, e.y - h - 4 * S); ctx.restore() }
    ctx.save(); ctx.font = 'bold ' + Math.round(11 * Math.min(1.3, S)) + 'px sans-serif'; ctx.textAlign = 'center'
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,0.7)'; ctx.strokeText(e.name, e.x, e.y - h - 14 * S)
    ctx.fillStyle = '#d9ccff'; ctx.fillText(e.name, e.x, e.y - h - 14 * S); ctx.restore()
  }

  // ---------- 渲染 ----------
  function drawImg (img, x, y, w, h, flip, alpha) {
    if (!img) return false
    ctx.save()
    if (alpha !== undefined) ctx.globalAlpha = alpha
    if (flip) { ctx.translate(x + w / 2, 0); ctx.scale(-1, 1); ctx.translate(-(x + w / 2), 0) }
    try { ctx.drawImage(img, x, y, w, h) } catch (e) { ctx.restore(); return false }
    ctx.restore()
    return true
  }
  function ellipse (x, y, rx, ry, fill, stroke, lw) {
    ctx.beginPath()
    ctx.ellipse(x, y, Math.max(0.1, rx), Math.max(0.1, ry), 0, 0, Math.PI * 2)
    if (fill) { ctx.fillStyle = fill; ctx.fill() }
    if (stroke) { ctx.lineWidth = lw || 2; ctx.strokeStyle = stroke; ctx.stroke() }
  }
  function drawBolt (x, y, p, seed) {
    // 从天顶劈下的折线闪电
    let s = seed
    const r = () => { s = (s * 9301 + 49297) % 233280; return s / 233280 }
    const segs = 9
    const top = -10
    ctx.save()
    ctx.globalAlpha = Math.max(0, 1 - p)
    for (const [w, c] of [[9 * S, 'rgba(140,180,255,0.35)'], [3.2 * S, 'rgba(220,235,255,0.95)']]) {
      ctx.beginPath()
      ctx.moveTo(x + (r() - 0.5) * 40 * S, top)
      for (let i = 1; i <= segs; i++) {
        const k = i / segs
        ctx.lineTo(x + (r() - 0.5) * 34 * S * (1 - k), top + (y - top) * k)
      }
      ctx.lineWidth = w
      ctx.strokeStyle = c
      ctx.lineJoin = 'round'
      ctx.stroke()
    }
    ctx.restore()
  }

  function render () {
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0)
    ctx.imageSmoothingEnabled = false
    ctx.fillStyle = '#120e1c'
    ctx.fillRect(0, 0, W, H)
    ctx.save()
    if (shake > 0) ctx.translate((rnd() - 0.5) * 6 * S * shake * 4, (rnd() - 0.5) * 6 * S * shake * 4)
    if (!drawImg(IMG.bg, OX, OY, ART_W * S, ART_H * S)) {
      ellipse(A.cx, A.cy, A.rx, A.ry, '#2a3346', 'rgba(120,200,255,0.4)', 2)
    }
    // 场地收缩：外圈压暗（崩塌）
    if (shrink < 0.999) {
      ctx.save()
      ctx.beginPath()
      ctx.rect(0, 0, W, H)
      ctx.ellipse(A.cx, A.cy, A.rx * shrink, A.ry * shrink, 0, 0, Math.PI * 2)
      ctx.fillStyle = 'rgba(8,4,14,0.62)'
      ctx.fill('evenodd')
      ctx.restore()
      ellipse(A.cx, A.cy, A.rx * shrink, A.ry * shrink, null, 'rgba(255,120,80,0.55)', 2)
    }
    // 火圈
    for (const f of FIRE) {
      const a = Math.min(1, (f.life - f.t) / 1.5)
      ellipse(f.x, f.y, f.r, f.r * 0.7, 'rgba(255,110,40,' + (0.28 * a).toFixed(3) + ')', 'rgba(255,180,80,' + (0.7 * a).toFixed(3) + ')', 1.5)
      const fl = 0.6 + 0.4 * Math.sin(total * 12 + f.x)
      ellipse(f.x, f.y - 3 * S, f.r * 0.45 * fl, f.r * 0.3 * fl, 'rgba(255,200,90,' + (0.35 * a).toFixed(3) + ')')
    }
    // 预警圈
    for (const s of STK) {
      if (s.hit) continue
      const p = Math.min(1, s.t / s.warn)
      const col = s.slam ? '255,70,70' : '150,190,255'
      ellipse(s.x, s.y, s.r, s.r * 0.7, 'rgba(' + col + ',' + (0.10 + 0.22 * p).toFixed(3) + ')', 'rgba(' + col + ',0.85)', 1.6)
      ellipse(s.x, s.y, s.r * p, s.r * 0.7 * p, 'rgba(' + col + ',0.28)')
    }
    // 寒气池
    for (const f of FROST) {
      const a = Math.min(1, (f.life - f.t) / 1.5, f.t / 0.5)
      ellipse(f.x, f.y, f.r, f.r * 0.7, 'rgba(160,220,255,' + (0.22 * a).toFixed(3) + ')', 'rgba(200,240,255,' + (0.7 * a).toFixed(3) + ')', 1.5)
    }
    // 地上的灵石
    for (const o of ORBS) {
      const by = Math.sin(o.t * 4) * 1.5 * S
      ellipse(o.x, o.y + 4 * S, 5 * S, 1.8 * S, 'rgba(0,0,0,0.3)')
      ellipse(o.x, o.y - 3 * S + by, 6 * S, 6 * S, 'rgba(126,230,255,0.28)')
      ctx.save(); ctx.translate(o.x, o.y - 3 * S + by); ctx.rotate(Math.PI / 4)
      ctx.fillStyle = '#9ff0ff'; ctx.fillRect(-3 * S, -3 * S, 6 * S, 6 * S); ctx.restore()
    }
    // 灵果
    for (const f of FRUIT) {
      const by = Math.sin(f.t * 3) * 2 * S
      ellipse(f.x, f.y + 6 * S, 7 * S, 2.5 * S, 'rgba(0,0,0,0.3)')
      ellipse(f.x, f.y - 4 * S + by, 7 * S, 7 * S, '#ffb07a', '#7a3d1a', 1.5)
      ellipse(f.x + 2 * S, f.y - 12 * S + by, 3 * S, 1.6 * S, '#6fcf6a')
    }
    // 实体按 y 排序
    const list = E.filter(e => !e.dead || e.boss).concat([P]).sort((a, b) => a.y - b.y)
    for (const o of list) {
      if (o === P) drawPlayer()
      else if (!o.dead) drawEnemy(o)
    }
    // 弹道
    for (const b of B) {
      if (b.mine) {
        const c = b.fire ? '255,140,60' : (b.ice ? '126,200,255' : '255,230,150')
        ellipse(b.x, b.y, b.r * 1.8, b.r * 1.8, 'rgba(' + c + ',0.25)')
        ellipse(b.x, b.y, b.r, b.r, 'rgba(' + c + ',0.95)')
      } else {
        const c2 = b.c2 === 'fire' ? '255,140,60' : (b.slow ? '150,210,255' : '190,170,255')
        ellipse(b.x, b.y, b.r * 1.6, b.r * 1.6, 'rgba(' + c2 + ',0.25)')
        ellipse(b.x, b.y, b.r, b.r, 'rgba(' + c2 + ',0.9)')
      }
    }
    // 特效
    for (const f of FX) {
      const p = f.t / f.life
      if (f.k === 'bolt') drawBolt(f.x, f.y, p, f.seed)
      else if (f.k === 'ring') ellipse(f.x, f.y, f.r * (0.4 + p), f.r * 0.7 * (0.4 + p), null, f.c + (0.8 * (1 - p)).toFixed(3) + ')', 3 * (1 - p) + 0.5)
      else if (f.k === 'spike') {
        ctx.save()
        ctx.globalAlpha = Math.max(0, 1 - p)
        for (let i = -2; i <= 2; i++) {
          const a = f.ang + i * 0.28
          for (let j = 1; j <= 3; j++) {
            const r0 = (22 + j * 26) * S * Math.min(1, p * 3)
            const x = f.x + Math.cos(a) * r0
            const y = f.y + Math.sin(a) * r0 * 0.85
            ctx.beginPath()
            ctx.moveTo(x - 6 * S, y); ctx.lineTo(x, y - 18 * S); ctx.lineTo(x + 6 * S, y); ctx.closePath()
            ctx.fillStyle = '#d9a86a'; ctx.fill()
            ctx.lineWidth = 1.2; ctx.strokeStyle = '#5a3a1a'; ctx.stroke()
          }
        }
        ctx.restore()
      } else if (f.k === 'vine') {
        ctx.save(); ctx.globalAlpha = Math.max(0, 1 - p); ctx.strokeStyle = '#6fcf6a'; ctx.lineWidth = 3 * S
        ctx.beginPath(); ctx.moveTo(f.x, f.y)
        ctx.quadraticCurveTo((f.x + f.tx) / 2 + 20 * S, (f.y + f.ty) / 2 - 30 * S, f.tx, f.ty); ctx.stroke(); ctx.restore()
      } else if (f.k === 'slash') {
        ctx.save(); ctx.globalAlpha = Math.max(0, 1 - p); ctx.strokeStyle = '#ffe9a8'; ctx.lineWidth = 2.5 * S
        ctx.beginPath(); ctx.moveTo(f.x - 14 * S, f.y - 10 * S); ctx.lineTo(f.x + 14 * S, f.y + 10 * S); ctx.stroke(); ctx.restore()
      } else if (f.k === 'after') drawImg(IMG.player, f.x - 18 * S, f.y - 54 * S, 36 * S, 54 * S, P.face < 0, 0.35 * (1 - p))
      else if (f.k === 'text') {
        ctx.save()
        ctx.globalAlpha = Math.max(0, 1 - p)
        ctx.font = 'bold ' + Math.round(f.size * Math.min(1.3, S)) + 'px sans-serif'
        ctx.textAlign = 'center'
        ctx.lineWidth = 3
        ctx.strokeStyle = 'rgba(0,0,0,0.7)'
        ctx.strokeText(f.s, f.x, f.y)
        ctx.fillStyle = f.c
        ctx.fillText(f.s, f.x, f.y)
        ctx.restore()
      }
    }
    ctx.restore()
    // 雷闪全屏
    if (flash > 0) { ctx.fillStyle = 'rgba(210,225,255,' + (flash * 1.6).toFixed(3) + ')'; ctx.fillRect(0, 0, W, H) }
    if (P.hurtFlash > 0) { ctx.fillStyle = 'rgba(255,40,40,' + (P.hurtFlash * 0.5).toFixed(3) + ')'; ctx.fillRect(0, 0, W, H) }
  }

  function drawPlayer () {
    const w = 36 * S
    const h = 54 * S
    const bob = Math.sin(total * 4) * 1.2 * S
    ellipse(P.x, P.y + 2 * S, 14 * S, 4.5 * S, 'rgba(0,0,0,0.35)')
    // 法宝灵光：穿了玄品以上法宝，脚下一圈对应品质颜色的光
    if (stats.glow) { ctx.save(); ctx.globalAlpha = 0.45 + 0.25 * Math.sin(total * 3); ellipse(P.x, P.y + 1 * S, 18 * S, 6 * S, null, stats.glow, 2); ctx.restore() }
    if (P.guardT > 0) ellipse(P.x, P.y - h * 0.45, w * 0.85, h * 0.62, 'rgba(255,214,107,0.16)', 'rgba(255,214,107,0.85)', 2)
    if (P.healT > 0) ellipse(P.x, P.y - h * 0.45, w * 0.75, h * 0.55, 'rgba(120,230,150,0.12)')
    if (P.shield > 0) ellipse(P.x, P.y - h * 0.45, w * 0.95, h * 0.7, 'rgba(126,200,255,0.14)', 'rgba(126,200,255,0.8)', 1.5)
    if (P.swordsT > 0) {
      for (let i = 0; i < 3; i++) {
        const a = total * 3 + i * Math.PI * 2 / 3
        const sx = P.x + Math.cos(a) * 30 * S
        const sy = P.y - h * 0.5 + Math.sin(a) * 16 * S
        ctx.save(); ctx.translate(sx, sy); ctx.rotate(a + Math.PI / 2)
        ctx.fillStyle = '#e8eef8'; ctx.fillRect(-1.5 * S, -9 * S, 3 * S, 14 * S)
        ctx.fillStyle = '#ffd66b'; ctx.fillRect(-4 * S, 4 * S, 8 * S, 2 * S)
        ctx.restore()
      }
    }
    if (P.rootT > 0) { ctx.save(); ctx.strokeStyle = '#6fcf6a'; ctx.lineWidth = 2.5 * S; for (let i = 0; i < 3; i++) { ctx.beginPath(); ctx.ellipse(P.x, P.y - h * (0.08 + i * 0.12), w * 0.45, h * 0.06, 0, 0, Math.PI * 2); ctx.stroke() } ctx.restore() }
    if (P.stunT > 0) { ctx.save(); ctx.fillStyle = '#ffe08a'; ctx.font = 'bold ' + Math.round(12 * Math.min(1.3, S)) + 'px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('✦ ✦', P.x, P.y - h - 4 * S); ctx.restore() }
    if (P.frozenT > 0) ellipse(P.x, P.y - h * 0.45, w * 0.7, h * 0.55, 'rgba(170,230,255,0.45)', 'rgba(220,245,255,0.9)', 2)
    else if (P.slowT > 0) ellipse(P.x, P.y + 1 * S, 13 * S, 4 * S, null, 'rgba(126,200,255,0.8)', 1.5)
    const blink = P.invul > 0 && !P.dash && Math.floor(total * 20) % 2 === 0
    if (!blink && !drawImg(IMG.player, P.x - w / 2, P.y - h + bob, w, h, P.face < 0)) {
      ellipse(P.x, P.y - h * 0.5, w * 0.35, h * 0.45, '#d9c7a3', '#2a1c08', 2)
    }
  }
  function drawNode (e) {
    // 阵眼：发光的符文石柱
    const glow = 0.5 + 0.4 * Math.sin(total * 5 + e.x)
    ellipse(e.x, e.y + 2 * S, 12 * S, 4 * S, 'rgba(0,0,0,0.35)')
    ellipse(e.x, e.y - 18 * S, 16 * S, 22 * S, 'rgba(126,200,255,' + (0.18 * glow).toFixed(3) + ')')
    ctx.fillStyle = '#4a5a72'; ctx.fillRect(e.x - 7 * S, e.y - 34 * S, 14 * S, 34 * S)
    ctx.fillStyle = 'rgba(160,230,255,' + (0.6 + 0.4 * glow).toFixed(3) + ')'; ctx.fillRect(e.x - 2 * S, e.y - 30 * S, 4 * S, 24 * S)
    const w = 24 * S
    ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.fillRect(e.x - w / 2, e.y - 40 * S, w, 3 * S)
    ctx.fillStyle = '#9fd4ff'; ctx.fillRect(e.x - w / 2, e.y - 40 * S, w * e.hp / e.maxHp, 3 * S)
  }
  function drawEnemy (e) {
    const sz = e.size
    const bob = Math.sin(e.bob * 2.4) * 2 * S
    ellipse(e.x, e.y + 2 * S, sz * 0.32, sz * 0.1, 'rgba(0,0,0,0.35)')
    if (e.kind === 'node') { drawNode(e); return }
    if (e.kind === 'clone') { drawClone(e); return }
    const img = e.boss ? IMG.boss : (IMG['m_' + e.kind] || IMG.minion)
    const flip = P.x < e.x
    if (e.boss && e.lunge && e.lunge.t < e.lunge.wind) {
      // 扑咬蓄力：一条红线指向你
      ctx.save(); ctx.strokeStyle = 'rgba(255,80,80,0.7)'; ctx.lineWidth = 3; ctx.setLineDash([6, 5])
      ctx.beginPath(); ctx.moveTo(e.x, e.y); ctx.lineTo(e.lunge.x, e.lunge.y); ctx.stroke(); ctx.restore()
    }
    if (e.elite) ellipse(e.x, e.y - sz * 0.45, sz * 0.55, sz * 0.55, e.affix === 'frenzy' ? 'rgba(255,90,90,0.18)' : e.affix === 'elem' ? 'rgba(255,214,107,0.16)' : 'rgba(200,160,255,0.14)')
    if (e.eshield > 0) ellipse(e.x, e.y - sz * 0.45, sz * 0.5, sz * 0.55, null, 'rgba(126,200,255,0.85)', 2)
    if (e.shielded) ellipse(e.x, e.y - sz * 0.45, sz * 0.62, sz * 0.62, 'rgba(126,200,255,0.18)', 'rgba(170,220,255,' + (0.6 + 0.3 * Math.sin(total * 6)).toFixed(3) + ')', 3)
    if (e.boss && e.charge) ellipse(e.x, e.y - sz * 0.45, sz * 0.62, sz * 0.55, 'rgba(170,140,255,' + (0.25 + 0.2 * Math.sin(total * 30)).toFixed(3) + ')')
    if (!drawImg(img, e.x - sz / 2, e.y - sz + bob, sz, sz, flip, e.flash > 0 ? 0.55 : 1)) {
      ellipse(e.x, e.y - sz * 0.5, sz * 0.4, sz * 0.45, e.boss ? '#6b5a8a' : '#5a5070', '#1a1424', 2)
    }
    if (e.slowT > 0) ellipse(e.x, e.y - sz * 0.45, sz * 0.42, sz * 0.48, 'rgba(126,200,255,0.18)')
    if (e.rootT > 0) { ctx.save(); ctx.strokeStyle = '#6fcf6a'; ctx.lineWidth = 2.5 * S; for (let i = 0; i < 3; i++) { ctx.beginPath(); ctx.ellipse(e.x, e.y - sz * (0.1 + i * 0.12), sz * 0.3, sz * 0.08, 0, 0, Math.PI * 2); ctx.stroke() } ctx.restore() }
    if (e.stunT > 0) { ctx.save(); ctx.fillStyle = '#ffe08a'; ctx.font = 'bold ' + Math.round(12 * Math.min(1.3, S)) + 'px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('✦ ✦', e.x, e.y - sz - 2 * S); ctx.restore() }
    if (e.elite) { ctx.save(); ctx.font = 'bold ' + Math.round(11 * Math.min(1.3, S)) + 'px sans-serif'; ctx.textAlign = 'center'; ctx.fillStyle = '#ffd66b'; ctx.fillText(e.affixName || '精英', e.x, e.y - sz - 9 * S); ctx.restore() }
    if (!e.boss) {
      const w = 24 * S
      ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.fillRect(e.x - w / 2, e.y - sz - 4 * S, w, 3 * S)
      ctx.fillStyle = '#c9b8ff'; ctx.fillRect(e.x - w / 2, e.y - sz - 4 * S, w * e.hp / e.maxHp, 3 * S)
    }
    if (e.boss && e.stacks > 0) {
      ctx.save(); ctx.font = 'bold ' + Math.round(12 * Math.min(1.3, S)) + 'px sans-serif'; ctx.textAlign = 'center'
      ctx.fillStyle = '#c9b8ff'; ctx.fillText('懒惰 ×' + e.stacks, e.x, e.y - sz - 6 * S); ctx.restore()
    }
  }

  // ---------- HUD（推给页面 WXML） ----------
  function pushHud (force) {
    if (!opt.onHud) return
    const cds = {}
    for (const k of spells) cds[k] = Math.ceil(CD[k] * 10) / 10
    let waveText = ''
    if (phase === 'wave') waveText = '第 ' + wave + ' / 3 波 · ' + Math.max(0, Math.ceil(WAVE_SEC - phaseT)) + ' 秒'
    else if (phase === 'break') waveText = '天雷暂歇'
    else if (phase === 'boss') waveText = '心魔战'
    else if (phase === 'intro') waveText = '准备'
    if (DUEL) waveText = phase === 'duel' ? '斗法 · 剩 ' + Math.max(0, Math.ceil(DUEL_T - phaseT)) + ' 秒' : (phase === 'intro' ? '准备' : '')
    if (MJ) {
      const left = E.filter(e => !e.dead && !e.boss && e.kind !== 'node').length + queue.reduce((a, b) => a + b, 0)
      if (phase === 'fight') waveText = '第 ' + floor + ' / 5 层 · ' + (floorType === 'elite' ? '精英' : '剩 ' + left + ' 只')
      else if (phase === 'trial') waveText = '心魔考验 · ' + Math.max(0, Math.ceil(trialT)) + ' 秒 · 剩 ' + left + ' 只'
      else if (phase === 'boss') waveText = '第 5 / 5 层 · 首领' + (boss && boss.shielded ? ' · 护体中：击碎阵眼' : '')
      else if (phase === 'choice') waveText = '第 ' + floor + ' / 5 层'
    }
    try {
      opt.onHud({
        hp: Math.ceil(P.hp), maxHp: P.maxHp, hpPct: Math.round(P.hp * 100 / P.maxHp),
        phase, wave, waveText,
        boss: boss ? { name: P0.bossName, pct: Math.round(boss.hp * 100 / boss.maxHp), stacks: boss.stacks || 0 } : null,
        cds, spells,
        banner: banner && banner.life > 0 ? { t1: banner.t1, t2: banner.t2 } : null,
        guard: P.guardT > 0, heal: P.healT > 0, shield: P.shield > 0, swords: P.swordsT > 0,
        bossElem: ENEMY_ELEM,
        floor, loot, doubled, chest, shielded: !!(boss && boss.shielded),
        rooted: P.rootT > 0, stunned: P.stunT > 0, myElem: P.elem, oppElem: clone ? clone.elem : ''
      }, !!force)
    } catch (e) {}
  }

  // ---------- 主循环 ----------
  function frame (ts) {
    if (!running) return
    const dt0 = lastTs ? Math.min(0.05, (ts - lastTs) / 1000) : 0.016
    lastTs = ts
    const dt = dt0 * speedMul
    try {
      update(dt)
      render()
    } catch (e) {
      try { console.error('arena frame', e) } catch (_) {}
    }
    hudT -= dt0
    if (hudT <= 0) { hudT = 0.12; pushHud(false) }
    raf = cv.requestAnimationFrame(frame)
  }

  return {
    start () { running = true; lastTs = 0; raf = cv.requestAnimationFrame(frame) },
    pause () { running = false },
    resume () { if (!running && !ended) { running = true; lastTs = 0; raf = cv.requestAnimationFrame(frame) } },
    destroy () { running = false; try { cv.cancelAnimationFrame(raf) } catch (e) {} },
    setMove (dx, dy) { moveX = dx; moveY = dy },
    cast,
    setBot (on) { bot = !!on },
    // 秘境：顿悟 / 奇遇三选一
    choose (i) { return mjChoose(i) },
    // 自测用：同步推进 sec 秒游戏时间并画一帧（开发者工具窗口在后台时 rAF 会被节流）
    step (sec) {
      const n = Math.max(1, Math.round((sec || 0) * 60))
      for (let i = 0; i < n && !ended; i++) update(1 / 60)
      render()
      pushHud(true)
      return this.debug()
    },
    isEnded () { return ended },
    debug () { return { phase, wave, phaseT, total, hp: P.hp, maxHp: P.maxHp, boss: boss && { hp: boss.hp, maxHp: boss.maxHp, stacks: boss.stacks }, enemies: E.length, strikes: STK.length, fire: FIRE.length, stats: stats2 } }
  }
}

module.exports = { createArena, SPELL_DEF, UPGRADES }
