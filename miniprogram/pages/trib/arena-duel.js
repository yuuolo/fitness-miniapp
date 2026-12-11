// 炼体宗 · 斗法台同门分身 AI 与渲染
const { HITS, WEAPONS, SPELL_DEF, ELEM_COLOR, COMBO_WIN, COMBO_MAX } = require('./arena-defs')

const CLONE_DODGE = 0.4
const CLONE_WIND = { fireball: 0.45, ice: 0.4, vine: 0.6, sword: 0.4, heal: 0.5, guard: 0.2, shield: 0.3, spike: 0.45, palm: 0.5, zhenhuo: 0.55, yishan: 0.65, yinlei: 0.5, fatian: 0.35, custom: 0.55 }
const CLONE_VINE_R = 26

function createDuelEngine (env) {
  const {
    ctx, S, A, P, OPP, RIGS, IMG, E, B, FX, ZHENHUO_ZONES, rnd, C,
    createRig, rigK, addZhen, text, sfx, dist, hurtPlayer, knockPlayer, clampToArena,
    playFx, hasFx, drawFx, healMote, healGlow, ellipse, drawImg, drawIce, sqScale,
    getTotal, getStats2, setPhase, setPhaseT, setBoss, setClone, bumpShake
  } = env

  function startDuel () {
    setPhase('duel')
    setPhaseT(0)
    const sp = []
    for (const it of OPP.spells || []) {
      const k = typeof it === 'string' ? it : it && it.key
      if (k && SPELL_DEF[k]) sp.push({ key: k, lv: Math.max(1, Math.min(5, Number(it && it.lv) || 1)) })
    }
    const clone = {
      kind: 'clone', boss: true, name: OPP.name || '分身', elem: OPP.elem || '',
      x: A.cx, y: A.cy - A.ry * 0.45, r: 10 * S, size: 54 * S,
      hp: OPP.maxHp || 300, maxHp: OPP.maxHp || 300, atk: OPP.atk || 20, spd: P.spd * 0.95,
      hitCd: 0, flash: 0, bob: 0, slowT: 0, rootT: 0, stunT: 0,
      spells: sp, cd: { dash: 1.5 }, atkCd: 1, healT: 0, healPer: 0, guardT: 0, eshield: 0, shieldT: 0,
      swordsT: 0, swordCd: 0, strafe: 1, strafeT: 2, face: -1, think: 0
    }
    sp.forEach(s2 => { clone.cd[s2.key] = 1 + rnd() * 2 })
    if (RIGS.opp) { clone.rig = createRig(RIGS.opp); clone.dir = 0; clone.act = 0 }
    clone.jian = OPP.school === 'jian' && !!(OPP.weapon && OPP.weapon.type === 'sword')
    clone.jy = clone.jian && OPP.jianyi ? 1 : 0
    const zm = OPP.school === 'zhen' ? Math.max(0, Math.min(3, Math.floor(Number(OPP.zhenMax) || 0))) : 0
    const at = [[0, 0], [-72, 20], [72, 20]]
    for (let i = 0; i < zm; i++) addZhen('c', clone.x + at[i][0] * S, clone.y + (at[i][1] + 2) * S, clone.maxHp)
    if (zm) text(clone.x, clone.y - 70 * S, '守擂阵法', '#ff9ab0', 13)
    clone.danLeft = OPP.school === 'dan' ? Math.max(0, Math.min(5, Math.floor(Number(OPP.danMax) || 0))) : 0
    clone.danCd = 2
    clone.danEquip = OPP.danEquip || 'huichun'
    clone.danEnh = OPP.danEnhanced ? 1.25 : 1
    clone.danMastery = 1 + (Number(OPP.danMasteryPct) || 0) / 100
    clone.danAtkT = 0; clone.danDrT = 0; clone.danAtkMul = C.C_DAN_ATK_MUL; clone.fatianT = 0
    clone.fuLeft = OPP.school === 'fu' ? Math.max(0, Math.min(6, Math.floor(Number(OPP.fuMax) || 0))) : 0
    clone.fuCd = 2.5
    clone.fuEquip = OPP.fuEquip || 'leihuo'
    clone.fuEnh = OPP.fuEnhanced ? 1.25 : 1
    clone.gfDrMul = Math.max(0.45, 1 - ((OPP.gongfa && Number(OPP.gongfa.drPct)) || 0) / 100)
    clone.gfRegen = ((OPP.gongfa && Number(OPP.gongfa.regenPct)) || 0) / 100
    clone.gfSpellMul = 1 + ((OPP.gongfa && Number(OPP.gongfa.spellPct)) || 0) / 100
    clone.customArt = OPP.customArt || null
    clone.customCd = 4.5
    setClone(clone)
    setBoss(clone)
    E.push(clone)
    P.x = A.cx; P.y = A.cy + A.ry * 0.45
  }

  function cpw (e, k) {
    const s2 = e.spells.find(x => x.key === k)
    return (1 + C.C_SPELL_STEP * (((s2 && s2.lv) || 1) - 1)) * (e.gfSpellMul || 1) * (k === 'heal' ? (e.danMastery || 1) : 1)
  }

  function cloneAtk (e) {
    return e.atk * (e.fatianT > 0 ? C.C_FATIAN_ATK : 1) * (e.danAtkT > 0 ? (e.danAtkMul || C.C_DAN_ATK_MUL) : 1)
  }

  function setMode (e, m) {
    const ranged = e.spells.some(x => ['fireball', 'ice', 'vine', 'sword', 'zhenhuo', 'yishan', 'yinlei'].indexOf(x.key) >= 0)
    e.mode = m
    if (m === 'kite') e.modeT = ranged ? 3.2 + rnd() * 1.6 : 1.6 + rnd() * 0.8
    else if (m === 'press') { e.modeT = 1.6 + rnd() * 0.8; text(e.x, e.y - 62 * S, '!', '#ff8a6a', 18) }
    else e.modeT = 0.9 + rnd() * 0.3
  }

  function cloneBurst (e, n) {
    const big = n === 6
    const wt = (OPP.weapon && OPP.weapon.type) || 'fist'
    const rgb = wt === 'sword' ? '190,230,255' : (wt === 'blade' ? '255,170,95' : '255,214,120')
    FX.push({ k: 'ring', x: P.x, y: P.y, r: (big ? 56 : 40) * S, c: 'rgba(' + rgb + ',', t: 0, life: big ? 0.45 : 0.3 })
    hurtPlayer(cloneAtk(e) * (big ? C.C_BURST6 * 0.55 : C.C_BURST3 * 0.45), 'basic', e.elem)
    knockPlayer(e.x, e.y, big ? 60 : 36, big ? 0.16 : 0.1)
    if (big) {
      P.stunT = Math.max(P.stunT, 0.6)
      bumpShake(0.3)
      sfx('thump'); sfx('boom')
    }
    const label3 = wt === 'sword' ? '剑旋！' : (wt === 'blade' ? '断浪！' : (wt === 'staff' ? '横扫！' : '重拳！'))
    const label6 = wt === 'sword' ? '天剑坠！' : (wt === 'blade' ? '裂空斩！' : (wt === 'staff' ? '镇岳击！' : '崩山！'))
    e.shout = { s: big ? label6 : label3, t: 0, big, c: big ? '#ffb347' : '#ffe08a' }
  }

  function cloneRelease (e, c) {
    const k = c.k
    const atk = cloneAtk(e)
    const d = dist(e, P)
    if (k === 'custom' && e.customArt) {
      const ca = e.customArt
      const elem = ca.elem || '金'
      const col = ELEM_COLOR[elem] || '#ffd66b'
      const form = ca.form || 'slash'
      const bonus = ca.bonus || 'crit'
      const mustCrit = bonus === 'crit'
      const sm = e.gfSpellMul || 1
      e.shout = { s: (ca.name || '道统') + '！', t: 0, big: true, c: col }
      if (form === 'ward') {
        const sh = Math.round(e.maxHp * 0.24)
        e.eshield = Math.max(e.eshield || 0, sh); e.shieldT = Math.max(e.shieldT || 0, 7)
        const add = Math.round(e.maxHp * 0.14 * C.C_HEAL_DUEL)
        e.hp = Math.min(e.maxHp, e.hp + add)
        FX.push({ k: 'ring', x: e.x, y: e.y, r: 58 * S, c: 'rgba(255,214,107,', t: 0, life: 0.6 })
        sfx('shield')
      } else {
        const rad = (form === 'blast' ? 88 : (form === 'seal' ? 82 : 68)) * S
        if (form === 'blast') FX.push({ k: 'bolt', x: c.x, y: c.y, t: 0, life: 0.42, seed: (rnd() * 9999) | 0 })
        if (form === 'seal') FX.push({ k: 'sigil', x: c.x, y: c.y, c: col, t: 0, life: 0.6 })
        FX.push({ k: 'ring', x: c.x, y: c.y, r: rad, c: 'rgba(255,190,110,', t: 0, life: 0.6 })
        if (Math.hypot(P.x - c.x, (P.y - c.y) / 0.8) <= rad + P.r) {
          const mul = form === 'seal' ? 2.8 : (form === 'blast' ? 3.5 : 3.7)
          hurtPlayer(atk * mul * sm, 'spell', elem, mustCrit)
          if (form === 'seal' || bonus === 'stun') P.stunT = Math.max(P.stunT, form === 'seal' ? 1.0 : 0.8)
          if (form === 'seal') P.slowT = Math.max(P.slowT, 3.0)
        }
        sfx(form === 'seal' ? 'vine' : 'boom')
      }
      if (bonus === 'heal') e.hp = Math.min(e.maxHp, e.hp + Math.round(e.maxHp * 0.12 * C.C_HEAL_DUEL))
      else if (bonus === 'shield') { e.eshield = Math.max(e.eshield || 0, Math.round(e.maxHp * 0.16)); e.shieldT = Math.max(e.shieldT || 0, 6) }
      return
    }
    const pwk = cpw(e, k)
    const elem = (SPELL_DEF[k] && SPELL_DEF[k].elem) || '金'
    if (k === 'fireball' || k === 'ice') {
      const ice = k === 'ice'
      const l = d || 1
      B.push({ x: e.x, y: e.y - 22 * S, vx: (P.x - e.x) / l * (ice ? 240 : 200) * S, vy: (P.y - e.y) / l * (ice ? 240 : 200) * S, r: (ice ? 6 : 8) * S, dmg: atk * (ice ? C.C_ICE_DMG * 0.74 : C.C_FB_DMG * 0.74) * pwk, mine: false, spell: true, elem, slow: ice, life: 2.4, c2: ice ? 'ice' : 'fire', crit: !ice && rnd() < C.C_FB_CRIT1, freeze: ice })
    } else if (k === 'heal') {
      e.healT = C.C_HEAL_DUR; e.healPer = e.maxHp * C.C_HEAL_BASE * C.C_HEAL_DUEL * pwk / Math.max(1, C.C_HEAL_DUR)
      for (let i = 0; i < 10; i++) healMote(e.x, e.y, 54 * S)
    } else if (k === 'guard') {
      e.guardT = C.C_GUARD_DUR * pwk
      FX.push({ k: 'ring', x: e.x, y: e.y, r: 26 * S, c: 'rgba(255,214,107,', t: 0, life: 0.6 })
    } else if (k === 'shield') {
      e.eshield = e.maxHp * C.C_SHIELD_PCT * pwk; e.shieldT = C.C_SHIELD_DUR
    } else if (k === 'spike') {
      const sa = c.ang
      if (hasFx('spike')) for (let i = 1; i <= 3; i++) playFx('spike', e.x + Math.cos(sa) * 30 * i * S, e.y + Math.sin(sa) * 30 * i * S * 0.85 + 4 * S, { scale: 0.45 + 0.1 * i })
      else FX.push({ k: 'spike', x: e.x, y: e.y, ang: sa, t: 0, life: 0.45 })
      let da = Math.abs(Math.atan2(P.y - e.y, P.x - e.x) - sa)
      if (da > Math.PI) da = Math.PI * 2 - da
      if (d < 105 * S && da < 0.36) {
        hurtPlayer(atk * C.C_SPIKE_DMG * 0.74 * pwk, 'spell', '土')
        const l = d || 1
        P.x += (P.x - e.x) / l * 30 * S; P.y += (P.y - e.y) / l * 25 * S; clampToArena(P, P.r)
      }
    } else if (k === 'vine') {
      FX.push({ k: 'vine', x: e.x, y: e.y - 20 * S, tx: c.x, ty: c.y - 20 * S, t: 0, life: 0.5 })
      playFx('vine', c.x, c.y + 2 * S)
      if (Math.hypot(P.x - c.x, (P.y - c.y) / 0.7) < CLONE_VINE_R * S + P.r) {
        P.rootT = Math.max(P.rootT, C.C_VINE_ROOT * 0.7 * pwk)
        hurtPlayer(atk * C.C_VINE_DMG * 0.65 * pwk, 'spell', '木')
      }
    } else if (k === 'palm') {
      if (!playFx('zap', e.x, e.y - 20 * S, { scale: 1.1 })) FX.push({ k: 'ring', x: e.x, y: e.y, r: 60 * S, c: 'rgba(255,230,120,', t: 0, life: 0.45 })
      if (d < 64 * S) { hurtPlayer(atk * C.C_PALM_DMG * 0.73 * pwk, 'spell', '木'); P.stunT = Math.max(P.stunT, C.C_PALM_STUN * 0.6) }
    } else if (k === 'sword') {
      e.swordsT = C.C_SWORD_DUR; e.swordCd = 0
    } else if (k === 'zhenhuo') {
      const rad = 72 * S
      ZHENHUO_ZONES.push({ x: c.x, y: c.y, r: rad, t: C.C_ZHENHUO_DUR, tick: 0, dmg: atk * C.C_ZHENHUO_DMG * 0.55 * pwk, own: 'c' })
      FX.push({ k: 'ring', x: c.x, y: c.y, r: rad, c: 'rgba(255,70,120,', t: 0, life: 0.6 })
      e.shout = { s: '三昧真火！', t: 0, big: true, c: '#ff9a4d' }
      sfx('fire_cast')
    } else if (k === 'yishan') {
      const rad = 84 * S
      FX.push({ k: 'ring', x: c.x, y: c.y, r: rad, c: 'rgba(217,168,106,', t: 0, life: 0.65 })
      bumpShake(0.32)
      if (Math.hypot(P.x - c.x, (P.y - c.y) / 0.8) <= rad + P.r) {
        hurtPlayer(atk * C.C_YISHAN_DMG * 0.68 * pwk, 'spell', '土')
        P.stunT = Math.max(P.stunT, C.C_YISHAN_STUN * 0.5)
      }
      e.shout = { s: '移山印！', t: 0, big: true, c: '#d9a86a' }
      sfx('boom')
    } else if (k === 'yinlei') {
      for (let i = 0; i < 3; i++) {
        const tx = c.x + (i === 0 ? 0 : (rnd() - 0.5) * 90 * S)
        const ty = c.y + (i === 0 ? 0 : (rnd() - 0.5) * 70 * S)
        FX.push({ k: 'bolt', x: tx, y: ty, t: 0, life: 0.42, seed: (rnd() * 9999) | 0 })
        FX.push({ k: 'ring', x: tx, y: ty, r: 44 * S, c: 'rgba(175,140,255,', t: 0, life: 0.45 })
        if (Math.hypot(P.x - tx, (P.y - ty) / 0.8) <= 44 * S + P.r) {
          hurtPlayer(atk * C.C_YINLEI_DMG * 0.65 * pwk, 'spell', '木')
          P.slowT = Math.max(P.slowT, 2.0)
        }
      }
      e.shout = { s: '引雷诀！', t: 0, big: true, c: '#c9b8ff' }
      sfx('thunder')
    } else if (k === 'fatian') {
      e.fatianT = C.C_FATIAN_DUR
      FX.push({ k: 'ring', x: e.x, y: e.y, r: 66 * S, c: 'rgba(255,214,107,', t: 0, life: 0.7 })
      e.shout = { s: '法天象地！', t: 0, big: true, c: '#ffd66b' }
      sfx('levelup')
    }
  }

  function cloneAi (e, dt) {
    const total = getTotal()
    const stats2 = getStats2()
    for (const k in e.cd) if (e.cd[k] > 0) e.cd[k] -= dt
    if (e.invul > 0) e.invul -= dt
    if (e.fatianT > 0) e.fatianT -= dt
    if (e.danAtkT > 0) e.danAtkT -= dt
    if (e.danDrT > 0) e.danDrT -= dt
    if (e.customCd > 0) e.customCd -= dt
    if (e.healT > 0) {
      e.healT -= dt; e.hp = Math.min(e.maxHp, e.hp + e.healPer * dt)
      e.moteT = (e.moteT || 0) - dt
      if (e.moteT <= 0) { e.moteT = 0.06; healMote(e.x, e.y, 54 * S) }
    }
    if (e.guardT > 0) e.guardT -= dt
    if (e.shieldT > 0) { e.shieldT -= dt; if (e.shieldT <= 0) e.eshield = 0 }
    if (e.gfRegen > 0 && e.hp > 0 && e.hp < e.maxHp) e.hp = Math.min(e.maxHp, e.hp + e.maxHp * e.gfRegen * dt)
    if (e.danCd > 0) e.danCd -= dt
    if (e.fuCd > 0) e.fuCd -= dt
    const hpkNow = e.hp / e.maxHp
    if (e.danLeft > 0 && e.danCd <= 0 && !e.cast) {
      const wantDan = (e.danEquip === 'kuangti' && e.danAtkT <= 0 && dist(e, P) < 220 * S) ||
        (e.danEquip === 'huxin' && hpkNow < 0.72) ||
        (e.danEquip !== 'kuangti' && e.danEquip !== 'huxin' && hpkNow < 0.58)
      if (wantDan) {
        e.danLeft--
        e.danCd = C.spellCdOf('dan') * 1.1
        if (e.danEquip === 'kuangti') {
          e.danAtkT = C.C_DAN_DUR
          e.danAtkMul = 1 + (C.C_DAN_ATK_MUL - 1) * e.danEnh * e.danMastery
          FX.push({ k: 'ring', x: e.x, y: e.y, r: 46 * S, c: 'rgba(255,120,60,', t: 0, life: 0.55 })
          text(e.x, e.y - 68 * S, '赤焰狂体丹！', '#ff9a4d', 13)
          sfx('fire_cast')
        } else if (e.danEquip === 'huxin') {
          const sh = Math.round(e.maxHp * C.C_DAN_SHIELD * e.danEnh * e.danMastery)
          e.eshield = Math.max(e.eshield || 0, sh); e.shieldT = Math.max(e.shieldT || 0, C.C_DAN_DUR); e.danDrT = C.C_DAN_DUR
          FX.push({ k: 'ring', x: e.x, y: e.y, r: 46 * S, c: 'rgba(126,200,255,', t: 0, life: 0.55 })
          text(e.x, e.y - 68 * S, '玄甲护心丹 +' + sh, '#7ec8ff', 13)
          sfx('shield')
        } else {
          const add = Math.round(e.maxHp * C.C_DAN_HEAL * C.C_HEAL_DUEL * e.danEnh * e.danMastery)
          e.hp = Math.min(e.maxHp, e.hp + add)
          FX.push({ k: 'ring', x: e.x, y: e.y, r: 44 * S, c: 'rgba(143,212,138,', t: 0, life: 0.5 })
          text(e.x, e.y - 68 * S, '丹火回元 +' + add, '#8fd48a', 13)
          sfx('heal')
        }
      }
    }
    if (e.fuLeft > 0 && e.fuCd <= 0 && !e.cast) {
      const dFu = dist(e, P)
      const wantFu = (e.fuEquip === 'jindun' && hpkNow < 0.72) || (e.fuEquip !== 'jindun' && dFu < 280 * S)
      if (wantFu) {
        e.fuLeft--
        e.fuCd = C.spellCdOf('fu') * 1.2
        if (e.fuEquip === 'jindun') {
          const sh = Math.round(e.maxHp * C.C_FU_SHIELD * e.fuEnh)
          e.eshield = Math.max(e.eshield || 0, sh); e.shieldT = Math.max(e.shieldT || 0, 6)
          FX.push({ k: 'ring', x: e.x, y: e.y, r: 46 * S, c: 'rgba(255,214,107,', t: 0, life: 0.5 })
          text(e.x, e.y - 68 * S, '金刚护身符 +' + sh, '#ffe08a', 13)
          sfx('shield')
        } else if (e.fuEquip === 'zhenyao') {
          FX.push({ k: 'ring', x: P.x, y: P.y, r: 72 * S, c: 'rgba(245,200,91,', t: 0, life: 0.55 })
          FX.push({ k: 'sigil', x: P.x, y: P.y, c: '#f5c85b', t: 0, life: 0.55 })
          if (dFu < 180 * S) {
            hurtPlayer(cloneAtk(e) * C.C_FU_DMG * 0.55 * e.fuEnh, 'spell', '金')
            P.stunT = Math.max(P.stunT, C.C_FU_STUN * 0.55)
            P.slowT = Math.max(P.slowT, 3.0)
          }
          text(e.x, e.y - 68 * S, '镇妖定身符！', '#f5c85b', 13)
          sfx('vine')
        } else {
          const ang = Math.atan2((P.y - 18 * S) - (e.y - 24 * S), P.x - e.x)
          B.push({ x: e.x, y: e.y - 24 * S, vx: Math.cos(ang) * 260 * S, vy: Math.sin(ang) * 260 * S, r: 8 * S, dmg: cloneAtk(e) * C.C_FU_DMG * 0.72 * e.fuEnh, life: 1.6, fire: true, elem: '火' })
          FX.push({ k: 'sigil', x: e.x, y: e.y, c: '#ffd66b', t: 0, life: 0.45 })
          text(e.x, e.y - 68 * S, '天雷火符！', '#ffd66b', 13)
          sfx('zap')
        }
      }
    }
    const d = dist(e, P)
    e.face = P.x < e.x ? -1 : 1
    if (e.stunT > 0) { e.cast = null; return { x: e.x, y: e.y, k: 0 } }
    if (!e.mode) setMode(e, 'kite')
    e.modeT -= dt
    const st = e.st || (e.st = { kite: 0, press: 0, recover: 0, seen: 0, dodged: 0, casts: {}, swings: 0 })
    st[e.mode] += dt
    const chaining = e.pend || e.swingT > 0 || (e.combo > 0 && e.comboT > 0)
    if (e.modeT <= 0 && !chaining) setMode(e, e.mode === 'kite' ? 'press' : (e.mode === 'press' ? 'recover' : 'kite'))
    if (e.cd.dash <= 0 && !e.cast && !e.pend && e.mode !== 'recover' && !(e.dodgeIn > 0) && !(e.dodgeT > 0)) {
      for (const b of B) {
        if (!b.mine || !(b.fire || b.ice) || b.cloneSeen) continue
        const bd = Math.hypot(b.x - e.x, b.y - e.y)
        if (bd < 150 * S && (b.vx * (e.x - b.x) + b.vy * (e.y - b.y)) > 0) {
          b.cloneSeen = true
          st.seen++
          if (rnd() < CLONE_DODGE) {
            st.dodged++
            const l = Math.hypot(b.vx, b.vy) || 1
            e.dodgeV = { x: -b.vy / l * e.strafe, y: b.vx / l * e.strafe }
            e.dodgeIn = 0.3
          }
          break
        }
      }
    }
    if (e.mode === 'kite' && d < 60 * S && e.cd.dash <= 0 && !e.cast && !e.pend && !(e.dodgeIn > 0) && !(e.dodgeT > 0)) {
      e.backT = (e.backT || 0) - dt
      if (e.backT <= 0) {
        e.backT = 0.5
        if (rnd() < 0.5) {
          const l = d || 1
          e.dodgeV = { x: (e.x - P.x) / l, y: (e.y - P.y) / l }
          e.dodgeIn = 0.12
          st.back = (st.back || 0) + 1
        }
      }
    }
    if (e.dodgeIn > 0) {
      e.dodgeIn -= dt
      if (e.dodgeIn <= 0) {
        e.dodgeT = 0.17
        e.cd.dash = 5
        FX.push({ k: 'ring', x: e.x, y: e.y, r: 16 * S, c: 'rgba(95,211,192,', t: 0, life: 0.3 })
        if (e.rig) FX.push({ k: 'after', x: e.x, y: e.y, t: 0, life: 0.3, snap: Object.assign(e.rig.snap(), { dir: e.dir }), opp: true })
      }
    }
    if (e.dodgeT > 0) {
      e.dodgeT -= dt
      return { x: e.x + e.dodgeV.x * 300 * S, y: e.y + e.dodgeV.y * 300 * S, k: 4.2 }
    }
    if (e.pend) {
      e.pend.t -= dt
      if (e.pend.t <= 0) {
        const H1 = e.pend.H
        const CS = stats2.clone || (stats2.clone = { swings: 0, hits: 0, chain: 0, best: 0, n3: 0, n6: 0 })
        CS.swings++
        const n = e.pend.n
        if (dist(P, e) < H1.reach * S + P.r + 4 * S) {
          hurtPlayer(cloneAtk(e) * H1.dmg * (C.C_COMBO_BONUS[n] || 1), 'basic', e.elem)
          if (e.jian && e.jy < C.C_JIAN_MAX) e.jy++
          CS.hits++; CS.chain++; CS.best = Math.max(CS.best, CS.chain)
          e.shownN = n; e.shownT = 1.0; e.shownAt = total
          if (C.C_COMBO_BONUS[n]) { cloneBurst(e, n); if (n === 3) CS.n3++; else CS.n6++ }
        } else {
          if (e.jian) e.jy = 0
          CS.chain = 0
          e.combo = 0; e.comboT = 0; e.shownN = 0
          if (e.mode === 'press') setMode(e, 'recover')
        }
        e.pend = null
      }
    }
    e.atkCd -= dt
    if (e.comboT > 0) { e.comboT -= dt; if (e.comboT <= 0) { e.combo = 0; e.shownN = 0; if (e.jian) e.jy = 0 } }
    if (e.shownT > 0) e.shownT -= dt
    if (e.shout) { e.shout.t += dt; if (e.shout.t > 1.0) e.shout = null }
    const H0 = (OPP.weapon && WEAPONS[OPP.weapon.type] ? WEAPONS[OPP.weapon.type] : HITS)[(e.combo || 0) % 3]
    const reachNow = H0.reach * S + P.r + (e.mode === 'press' ? 14 * S : 0)
    if (e.atkCd <= 0 && !e.pend && !e.cast && e.mode !== 'recover' && d < reachNow) {
      const i = (e.combo || 0) % 3
      const H = (OPP.weapon && WEAPONS[OPP.weapon.type] ? WEAPONS[OPP.weapon.type] : HITS)[i]
      const ux = (P.x - e.x) / (d || 1)
      const uy = (P.y - e.y) / (d || 1)
      e.pend = { t: H.dur * 0.45, H, n: (e.combo || 0) + 1 }
      if (e.st) e.st.swings++
      const want2 = H.reach * S + P.r
      if (d > want2) {
        const step = Math.min(24 * S, d - want2 + 4 * S)
        e.x += ux * step; e.y += uy * step * 0.85
        clampToArena(e, e.r)
      }
      FX.push({ k: 'swoosh', x: e.x + ux * 16 * S, y: e.y - 24 * S + uy * 10 * S, ang: Math.atan2(uy, ux), big: i === 2, t: 0, life: 0.16 })
      if (i === 2 && e.jian && e.jy >= C.C_JIAN_MAX) {
        const a0 = Math.atan2((P.y - 18 * S) - (e.y - 24 * S), P.x - e.x)
        for (let k = -1; k <= 1; k++) {
          const a = a0 + k * 0.22
          B.push({ x: e.x, y: e.y - 24 * S, vx: Math.cos(a) * 360 * S, vy: Math.sin(a) * 360 * S, r: 7 * S, dmg: cloneAtk(e) * C.C_JIAN_SPLIT_DMG, life: 0.9, basic: true, flysword: true, wave: true, qi: true, big: true, ang: a, elem: e.elem })
        }
        e.jy = 0
        text(e.x, e.y - 70 * S, '剑分三光！', '#bfe8ff', 13)
        sfx('sword_fly')
      }
      e.combo = (e.combo || 0) + 1
      e.atkCd = H.dur
      if (e.combo >= COMBO_MAX) { e.combo = 0; e.comboT = 0; if (e.mode === 'press') setMode(e, 'recover') } else e.comboT = H.dur + COMBO_WIN
      if (e.rig) { e.act = H.dur; e.rig.play(H.anim, { dur: H.dur, restart: true }) }
      e.swingT = H.dur
    }
    if (e.swingT > 0) { e.swingT -= dt; return { x: e.x, y: e.y, k: 0 } }
    if (e.cast) {
      e.cast.t += dt
      if (e.cast.t >= e.cast.wind) { cloneRelease(e, e.cast); e.cast = null }
      else return { x: e.x, y: e.y, k: 0 }
    }
    e.think -= dt
    if (e.think <= 0 && !e.pend && !e.cast) {
      e.think = 0.25
      const hpk = e.hp / e.maxHp
      const pressed = (e.hitAt || []).filter(t => total - t < 1.2).length >= 2
      for (const s2 of e.spells) {
        const k = s2.key
        if ((e.cd[k] || 0) > 0) continue
        let ok = false
        if (k === 'fireball' || k === 'ice') ok = e.mode !== 'recover' && d < 360 * S
        else if (k === 'vine') ok = e.mode === 'kite' && d > 80 * S && d < 260 * S
        else if (k === 'sword') ok = e.mode === 'kite' && d < 240 * S
        else if (k === 'heal') ok = hpk < 0.45 && e.mode !== 'press'
        else if (k === 'guard') ok = pressed && d < 110 * S
        else if (k === 'shield') ok = hpk < 0.5
        else if (k === 'spike') ok = e.mode === 'press' && d < 95 * S
        else if (k === 'palm') ok = e.mode === 'press' && d < 60 * S
        else if (k === 'zhenhuo') ok = e.mode !== 'recover' && d < 280 * S
        else if (k === 'yishan') ok = e.mode !== 'recover' && d < 240 * S
        else if (k === 'yinlei') ok = e.mode !== 'recover' && d < 320 * S
        else if (k === 'fatian') ok = e.fatianT <= 0 && (hpk < 0.78 || e.mode === 'press')
        if (!ok) continue
        const wind = CLONE_WIND[k] || 0.4
        e.cast = { k, t: 0, wind, x: P.x, y: P.y, ang: Math.atan2(P.y - e.y, P.x - e.x) }
        st.casts[k] = (st.casts[k] || 0) + 1
        e.cd[k] = C.spellCdOf(k) * 1.15
        if (e.rig) { e.act = wind + 0.15; e.rig.play('cast', { dur: wind + 0.15, restart: true }) }
        return { x: e.x, y: e.y, k: 0 }
      }
      if (e.customArt && e.customCd <= 0) {
        const cf = e.customArt.form || 'slash'
        const okC = cf === 'ward' ? (hpk < 0.65) : (e.mode !== 'recover' && d < 240 * S)
        if (okC) {
          const wind = CLONE_WIND.custom || 0.55
          e.cast = { k: 'custom', t: 0, wind, x: P.x, y: P.y, ang: Math.atan2(P.y - e.y, P.x - e.x) }
          st.casts.custom = (st.casts.custom || 0) + 1
          e.customCd = C.C_CUSTOM_CD * 1.15
          if (e.rig) { e.act = wind + 0.15; e.rig.play('cast', { dur: wind + 0.15, restart: true }) }
          return { x: e.x, y: e.y, k: 0 }
        }
      }
    }
    if (e.swordsT > 0) {
      e.swordsT -= dt
      e.swordCd -= dt
      if (e.swordCd <= 0 && d < 170 * S) {
        e.swordCd = C.C_SWORD_TICK
        hurtPlayer(cloneAtk(e) * C.C_SWORD_DMG * 0.72 * cpw(e, 'sword'), 'spell', '金')
        if (!playFx('slash', P.x - 6 * S, P.y - 30 * S, { flip: rnd() < 0.5 })) FX.push({ k: 'slash', x: P.x, y: P.y - 30 * S, t: 0, life: 0.25 })
      }
    }
    if (e.rootT > 0) return { x: e.x, y: e.y, k: 0 }
    e.strafeT -= dt
    if (e.strafeT <= 0) { e.strafeT = 1.5 + rnd() * 1.5; e.strafe *= -1 }
    if (e.mode === 'press') return { x: P.x, y: P.y, k: d > 26 * S ? 1.08 : 0 }
    if (e.mode === 'recover') return { x: e.x + (e.x - P.x), y: e.y + (e.y - P.y), k: 0.45 }
    const want = Math.min(150 * S, A.ry * 1.1)
    if (d > want * 1.3) return { x: P.x, y: P.y, k: 0.85 }
    if (d < want * 0.7) return { x: e.x + (e.x - P.x), y: e.y + (e.y - P.y), k: 0.95 }
    return { x: e.x - (P.y - e.y) * e.strafe, y: e.y + (P.x - e.x) * e.strafe, k: 0.6 }
  }

  function drawCloneCast (e) {
    const c = e.cast
    if (!c) return
    const p = Math.min(1, c.t / c.wind)
    const elem = c.k === 'custom' ? (e.customArt && e.customArt.elem) : (SPELL_DEF[c.k] && SPELL_DEF[c.k].elem)
    const col = ELEM_COLOR[elem] || '#c9b8ff'
    const rgb = col.length === 7 ? [1, 3, 5].map(i => parseInt(col.slice(i, i + 2), 16)).join(',') : '201,184,255'
    if (c.k === 'vine') {
      const r = CLONE_VINE_R * S
      ellipse(c.x, c.y, r, r * 0.7, 'rgba(' + rgb + ',' + (0.12 + 0.2 * p).toFixed(3) + ')', 'rgba(' + rgb + ',0.9)', 1.6)
      ellipse(c.x, c.y, r * p, r * 0.7 * p, 'rgba(' + rgb + ',0.3)')
    } else if (c.k === 'zhenhuo' || c.k === 'yishan' || c.k === 'yinlei' || (c.k === 'custom' && (!e.customArt || e.customArt.form !== 'ward'))) {
      const r = (c.k === 'yishan' ? 84 : (c.k === 'zhenhuo' ? 72 : (c.k === 'yinlei' ? 50 : 76))) * S
      ellipse(c.x, c.y, r, r * 0.75, 'rgba(' + rgb + ',' + (0.10 + 0.22 * p).toFixed(3) + ')', 'rgba(' + rgb + ',0.9)', 1.6)
      ellipse(c.x, c.y, r * p, r * 0.75 * p, 'rgba(' + rgb + ',0.25)')
    } else if (c.k === 'palm') {
      ellipse(e.x, e.y, 64 * S, 64 * S * 0.7, 'rgba(' + rgb + ',' + (0.08 + 0.16 * p).toFixed(3) + ')', 'rgba(' + rgb + ',0.85)', 1.6)
    } else if (c.k === 'spike') {
      ctx.save()
      ctx.translate(e.x, e.y)
      ctx.scale(1, 0.85)
      ctx.rotate(c.ang)
      ctx.fillStyle = 'rgba(' + rgb + ',' + (0.12 + 0.22 * p).toFixed(3) + ')'
      ctx.strokeStyle = 'rgba(' + rgb + ',0.85)'
      ctx.lineWidth = 1.4
      ctx.fillRect(0, -14 * S, 105 * S, 28 * S)
      ctx.strokeRect(0, -14 * S, 105 * S, 28 * S)
      ctx.restore()
    }
    ellipse(e.x, e.y - 28 * S, (14 + 10 * p) * S, (18 + 12 * p) * S, 'rgba(' + rgb + ',' + (0.10 + 0.25 * p).toFixed(3) + ')', 'rgba(' + rgb + ',' + (0.5 + 0.4 * p).toFixed(3) + ')', 1.4)
  }

  function drawClone (e) {
    const total = getTotal()
    drawCloneCast(e)
    const w = 36 * S
    const h = 54 * S
    const bob = Math.sin(total * 4 + 1) * 1.2 * S
    if (e.rig) e.rig.drawShadow(ctx, e.x, e.y + 2 * S, rigK(RIGS.opp))
    else ellipse(e.x, e.y + 2 * S, 14 * S, 4.5 * S, 'rgba(0,0,0,0.35)')
    if (OPP.shadow) {
      const pulse = 0.5 + 0.5 * Math.sin(total * 3)
      ellipse(e.x, e.y - h * 0.45, w * (0.85 + 0.08 * pulse), h * (0.64 + 0.05 * pulse), 'rgba(40,12,60,' + (0.32 + 0.12 * pulse).toFixed(3) + ')', 'rgba(150,80,200,0.55)', 1.4)
    } else ellipse(e.x, e.y - h * 0.45, w * 0.8, h * 0.6, 'rgba(201,184,255,0.12)', 'rgba(201,184,255,0.5)', 1.2)
    if (e.eshield > 0 && !drawFx('shield', e.x, e.y + 2 * S, total, { alpha: 0.85 })) ellipse(e.x, e.y - h * 0.45, w * 0.95, h * 0.7, 'rgba(126,200,255,0.14)', 'rgba(126,200,255,0.8)', 1.5)
    if (e.guardT > 0 && !drawFx('guard', e.x, e.y + 2 * S, total, { scale: 0.85 })) ellipse(e.x, e.y - h * 0.45, w * 0.85, h * 0.62, 'rgba(255,214,107,0.16)', 'rgba(255,214,107,0.85)', 2)
    if (e.healT > 0) healGlow(e.x, e.y, h)
    const sqc = sqScale(e)
    if (sqc) { ctx.save(); ctx.translate(e.x, e.y); ctx.scale(sqc[0], sqc[1]); ctx.translate(-e.x, -e.y) }
    if (e.rig) e.rig.draw(ctx, e.x, e.y + 2 * S, rigK(RIGS.opp), { alpha: OPP.shadow ? 0.7 : 0.92, white: e.white > 0 ? 0.6 : (e.flash > 0 ? 0.3 : 0) })
    else if (!drawImg(IMG.opp, e.x - w / 2, e.y - h + bob, w, h, e.face < 0, e.flash > 0 ? 0.55 : 0.95)) {
      ellipse(e.x, e.y - h * 0.5, w * 0.35, h * 0.45, '#b9a6e0', '#2a1c38', 2)
    }
    if (sqc) ctx.restore()
    if (e.swordsT > 0) {
      for (let i = 0; i < 3; i++) {
        const a = total * 3 + i * Math.PI * 2 / 3
        ctx.save(); ctx.translate(e.x + Math.cos(a) * 30 * S, e.y - h * 0.5 + Math.sin(a) * 16 * S); ctx.rotate(a + Math.PI / 2)
        ctx.fillStyle = '#d9ccff'; ctx.fillRect(-1.5 * S, -9 * S, 3 * S, 14 * S); ctx.restore()
      }
    }
    if (e.slowT > 0) ellipse(e.x, e.y + 1 * S, 13 * S, 4 * S, null, 'rgba(126,200,255,0.8)', 1.5)
    if (e.rootT > 0) { ctx.save(); ctx.strokeStyle = '#6fcf6a'; ctx.lineWidth = 2.5 * S; ctx.beginPath(); ctx.ellipse(e.x, e.y - h * 0.1, w * 0.45, h * 0.06, 0, 0, Math.PI * 2); ctx.stroke(); ctx.restore() }
    if (e.frozenT > 0) drawIce(e, h)
    else if (e.stunT > 0) { ctx.save(); ctx.fillStyle = '#ffe08a'; ctx.font = 'bold ' + Math.round(12 * Math.min(1.3, S)) + 'px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('✦ ✦', e.x, e.y - h - 4 * S); ctx.restore() }
    ctx.save(); ctx.font = 'bold ' + Math.round(11 * Math.min(1.3, S)) + 'px sans-serif'; ctx.textAlign = 'center'
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,0.7)'; ctx.strokeText(e.name, e.x, e.y - h - 14 * S)
    ctx.fillStyle = '#d9ccff'; ctx.fillText(e.name, e.x, e.y - h - 14 * S); ctx.restore()
  }

  return {
    startDuel, cpw, cloneAtk, cloneAi, cloneBurst, setMode, cloneRelease, drawCloneCast, drawClone
  }
}

module.exports = { createDuelEngine }
