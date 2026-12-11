// 炼体宗 · 战斗引擎静态常量、招式表、场景灯光/镜头配置与数值读取
const ART_W = 288
const ART_H = 512
// 背景图里祭坛台面的位置（美术像素）
const ARENA = { cx: 144, cy: 256, rx: 112, ry: 76 }
const WAVE_SEC = 28

// 普攻三段：时长（秒）、伤害倍率、近身范围、击退、顿帧、扇形半角、动作
const HITS = [
  { dur: 0.30, dmg: 0.6, reach: 40, kb: 10, stop: 0.045, arc: 1.2, anim: 'jab' },
  { dur: 0.30, dmg: 0.7, reach: 40, kb: 12, stop: 0.05, arc: 1.2, anim: 'cross' },
  { dur: 0.46, dmg: 1.25, reach: 48, kb: 30, stop: 0.09, arc: 1.7, anim: 'upper' }
]
// 兵器（法宝第六件）决定普攻招式：空手是拳；剑 / 刀 / 长棍 / 拳套
const WEAPONS = {
  fist: HITS,
  sword: [
    { dur: 0.32, dmg: 0.62, reach: 52, kb: 12, stop: 0.05, arc: 1.4, anim: 'slash', splash: 22 },
    { dur: 0.30, dmg: 0.66, reach: 60, kb: 10, stop: 0.05, arc: 0.7, anim: 'stab', splash: 0 },
    { dur: 0.48, dmg: 1.0, reach: 54, kb: 22, stop: 0.08, arc: 1.7, anim: 'rising', qi: 0.6, splash: 34, flyDmg: 1.3 }
  ],
  blade: [
    { dur: 0.36, dmg: 0.78, reach: 58, kb: 18, stop: 0.06, arc: 1.8, anim: 'slash', splash: 26 },
    { dur: 0.34, dmg: 0.82, reach: 64, kb: 16, stop: 0.06, arc: 1.4, anim: 'cross', splash: 22 },
    { dur: 0.52, dmg: 1.28, reach: 62, kb: 30, stop: 0.09, arc: 2.1, anim: 'rising', qi: 0.75, splash: 40 }
  ],
  staff: [
    { dur: 0.34, dmg: 0.64, reach: 74, kb: 24, stop: 0.05, arc: 1.6, anim: 'slash', splash: 28 },
    { dur: 0.32, dmg: 0.68, reach: 80, kb: 22, stop: 0.05, arc: 1.1, anim: 'stab', splash: 18 },
    { dur: 0.46, dmg: 1.05, reach: 76, kb: 36, stop: 0.08, arc: 2.2, anim: 'upper', qi: 0.55, splash: 42 }
  ],
  fist_w: [
    { dur: 0.22, dmg: 0.56, reach: 42, kb: 10, stop: 0.03, arc: 1.1, anim: 'jab' },
    { dur: 0.22, dmg: 0.60, reach: 44, kb: 10, stop: 0.03, arc: 1.1, anim: 'cross' },
    { dur: 0.34, dmg: 0.95, reach: 46, kb: 22, stop: 0.06, arc: 1.4, anim: 'upper' }
  ]
}

// 场景灯光（背景美术像素坐标）：[x, y, 半径, 'r,g,b', 强度]
const SCENE_LIGHTS = {
  trib: [[39, 266, 54, '120,220,255', 0.22], [247, 177, 46, '120,220,255', 0.2], [150, 252, 86, '110,200,255', 0.1]],
  lingu: [[47, 276, 50, '170,255,220', 0.2], [241, 181, 44, '170,255,220', 0.18], [144, 30, 180, '255,245,210', 0.1]],
  hantan: [[40, 282, 52, '170,240,255', 0.22], [247, 189, 46, '170,240,255', 0.2], [144, 250, 84, '150,230,255', 0.12], [110, 10, 180, '200,240,255', 0.12]],
  duel: [[31, 278, 52, '255,200,130', 0.24], [242, 167, 46, '255,200,130', 0.22], [142, 247, 74, '255,170,80', 0.1]],
  yanyu: [[42, 274, 58, '255,110,45', 0.28], [246, 178, 52, '255,130,50', 0.25], [144, 248, 92, '255,90,30', 0.16]],
  jinge: [[42, 270, 56, '255,214,107', 0.24], [244, 178, 52, '255,190,90', 0.22], [144, 248, 86, '255,200,110', 0.12]]
}

// 秘境精英招式表
const ELITE_SK = [
  { key: 'rend', name: '裂爪', dmg: 0.06, near: true, range: 80, r: 44, color: '255,140,110' },
  { key: 'volley', name: '妖弹', dmg: 0.045, range: 220, color: '200,160,255' },
  { key: 'pounce', name: '猛扑', dmg: 0.11, range: 200, r: 34, color: '255,200,110' },
  { key: 'blast', name: '妖气爆', dmg: 0.16, near: true, range: 90, r: 64, color: '220,120,255' }
]

// 首领招式表
const BOSS_KIT = {
  lanmo: {
    range: [80, 140], walk: 0.9,
    basic: { name: '懒散一指', type: 'orb', wind: 0.75, cd: 1.8, dmg: 1.4 },
    skills: [
      { key: 'doze', name: '倦怠瘴', cd: 4.5, wind: 0.6 },
      { key: 'vinebind', name: '枯藤缚', cd: 7.5, wind: 0.8, big: true },
      { key: 'dream', name: '大梦千秋', cd: 11, wind: 1.1, big: true, p2: true }
    ]
  },
  changgui: {
    range: [20, 60], walk: 1.05,
    basic: { name: '抓挠', type: 'melee', wind: 0.55, cd: 1.3, dmg: 2.7, reach: 50, arc: 1.15 },
    skills: [
      { key: 'pounce', name: '饿鬼扑食', cd: 3.6, wind: 0.6 },
      { key: 'devour', name: '吞天口', cd: 9, wind: 0.4, big: true },
      { key: 'spit', name: '涎水弹', cd: 6, wind: 0.5, p2: true }
    ]
  },
  zhuwang: {
    range: [30, 90], walk: 1,
    basic: { name: '獠牙挑', type: 'melee', wind: 0.65, cd: 1.8, dmg: 1.05, reach: 54, arc: 1.0 },
    skills: [
      { key: 'charge', name: '蛮牛冲', cd: 4.8, wind: 0.6, big: true },
      { key: 'quake', name: '撼山跺', cd: 7, wind: 0.22, silent: true }
    ]
  },
  chanwang: {
    range: [40, 110], walk: 0.75,
    basic: { name: '长舌卷', type: 'melee', wind: 0.6, cd: 1.6, dmg: 1.5, reach: 72, arc: 0.6 },
    skills: [
      { key: 'quake', name: '蟾跃砸', cd: 6.5, wind: 0.22, silent: true },
      { key: 'firespit', name: '火涎弹', cd: 5, wind: 0.5 },
      { key: 'firerain', name: '火雨', cd: 10, wind: 1.0, big: true }
    ]
  },
  zhanjiang: {
    range: [35, 105], walk: 0.9,
    basic: { name: '金戈横扫', type: 'melee', wind: 0.55, cd: 1.5, dmg: 1.65, reach: 78, arc: 0.65 },
    skills: [
      { key: 'charge', name: '破阵枪冲', cd: 6.5, wind: 0.65, big: true },
      { key: 'quake', name: '战戟震地', cd: 7.5, wind: 0.35, silent: true },
      { key: 'firerain', name: '万剑归宗雨', cd: 10, wind: 0.95, big: true }
    ]
  },
  zuowang: {
    range: [90, 150], walk: 0.6,
    basic: { name: '倦意一点', type: 'orb', wind: 0.7, cd: 1.7, dmg: 1.4 },
    skills: [
      { key: 'seat', name: '坐忘蒲团', cd: 7, wind: 0.8, big: true },
      { key: 'doze', name: '倦怠瘴', cd: 5, wind: 0.6 },
      { key: 'devour', name: '吞天口', cd: 10, wind: 0.4, big: true, p2: true },
      { key: 'dream', name: '大梦千秋', cd: 12, wind: 1.1, big: true, p2: true }
    ]
  },
  jiao: {
    range: [130, 200], walk: 0.95,
    basic: { name: '霜息', type: 'frostSpray', wind: 0.5, cd: 3.6, dmg: 0.55 },
    skills: [
      { key: 'breath', name: '寒潮吐息', cd: 5, wind: 0.7 },
      { key: 'pool', name: '冰封领域', cd: 7, wind: 0.6 },
      { key: 'icerain', name: '冰锥雨', cd: 10, wind: 1.0, big: true }
    ]
  }
}

function THREE () {
  return [
    { key: 'L_low', f: 0.12, x: -16, y: -24, w: 320 },
    { key: 'L_mid', f: 0.5, x: -16, y: -24, w: 320 }
  ]
}
const SCENE_CAM = {
  lingu: {
    zoom: 1.25,
    lv: 3,
    top: 40,
    files: ['low', 'far', 'mid', 'floor', 'near'],
    floor: 'L_floor',
    layers: [
      { key: 'L_low', f: 0.1 },
      { key: 'L_far', f: 0.15, x: -82, y: -10, w: 452 },
      { key: 'L_mid', f: 0.5, x: -16, y: -24, w: 320 },
      { key: 'L_near', f: 1.35, x: -72, y: -128, w: 432, alpha: 0.92 }
    ]
  },
  trib: { zoom: 1.25, lv: 1, top: 40, files: ['low', 'mid', 'floor'], floor: 'L_floor', layers: THREE() },
  hantan: { zoom: 1.25, lv: 1, top: 40, files: ['low', 'mid', 'floor'], floor: 'L_floor', layers: THREE() },
  yanyu: { zoom: 1.25, lv: 1, top: 40, files: ['low', 'mid', 'floor'], floor: 'L_floor', layers: THREE() },
  jinge: { zoom: 1.25, lv: 2, top: 40, files: ['low', 'mid', 'floor'], floor: 'L_floor', layers: THREE() },
  duel: { zoom: 1.25, lv: 1, top: 40, files: ['low', 'mid', 'floor'], floor: 'L_floor', layers: THREE() }
}

function sceneOf (bg) {
  bg = String(bg || '')
  return /lingu/.test(bg) ? 'lingu' : (/hantan/.test(bg) ? 'hantan' : (/yanyu/.test(bg) ? 'yanyu' : (/jinge/.test(bg) ? 'jinge' : (/duel/.test(bg) ? 'duel' : 'trib'))))
}
function sceneImages (bg) {
  const C = SCENE_CAM[sceneOf(bg)]
  const out = {}
  if (!C || !C.files || !/bg\.png/.test(bg)) return out
  const lv = (/\?/.test(bg) ? '&' : '?') + 'lv=' + (C.lv || 1)
  C.files.forEach(n => { out['L_' + n] = String(bg).replace(/(_?)bg\.png/, '$1' + n + '.png') + lv })
  return out
}

const COMBO_WIN = 0.42
const COMBO_MAX = 6
const ICE_FREEZE = 0.3
const ATK_MOVE = 0.2
const HAND_NEAR = 40
const FROST_SWEEP_T = 1.8
const MIST_SPEED = 380
const MIST_DRAG = 1.1
const ICE_FREEZE_T = 3.5
const HEAL_BASE = 0.20
const COMBO_BONUS = { 3: 1.35, 6: 1.9 }
const RANGE = 170
const CH_H = 60
const BREAK_SEC = 2.6

const SPELL_DEF = {
  dash: { name: '缩地成寸', elem: '', cd: 4 },
  fireball: { name: '火弹术', elem: '火', cd: 4 },
  heal: { name: '回春术', elem: '木', cd: 14 },
  ice: { name: '玄冰锥', elem: '水', cd: 5 },
  guard: { name: '金刚护体', elem: '金', cd: 15 },
  spike: { name: '戊土锥', elem: '土', cd: 6 },
  vine: { name: '缚灵藤', elem: '木', cd: 9 },
  palm: { name: '掌心雷', elem: '木', cd: 8 },
  shield: { name: '玄水罩', elem: '水', cd: 16 },
  sword: { name: '御剑术', elem: '金', cd: 14 },
  zhenhuo: { name: '三昧真火', elem: '火', cd: 12 },
  yishan: { name: '移山术', elem: '土', cd: 14 },
  yinlei: { name: '引雷诀', elem: '木', cd: 11 },
  fatian: { name: '法天象地', elem: '金', cd: 22 },
  zhen: { name: '布阵', elem: '', cd: 1 },
  dan: { name: '丹火', elem: '木', cd: 12 },
  fu: { name: '灵符', elem: '金', cd: 5 },
  custom: { name: '道统仙术', elem: '金', cd: 16 }
}

const JIAN_MAX = 5
const JIAN_SPLIT_DMG = 1.3
const JIAN_SPLIT_WIN = 3.0
const DASH_MAX = 2
const ZHEN_R = 90
const ZHEN_CORE = 30
const ZHEN_REGEN = 0.01
const ZHEN_SLOW = 0.7
const ZHEN_HP = 0.2
const BEATS = { 金: '木', 木: '土', 土: '水', 水: '火', 火: '金' }
const ELEM_COLOR = { 金: '#ffd66b', 木: '#8fd48a', 水: '#7ec8ff', 火: '#ff9a4d', 土: '#d9a86a' }
const SPRAY_C = { 木: '120,220,110', 火: '255,130,70', 土: '210,170,100', 金: '255,225,140', 水: '120,190,255' }

function elemMul (atk, def) {
  if (!atk || !def) return 1
  if (BEATS[atk] === def) return 1.3
  if (BEATS[def] === atk) return 0.85
  return 1
}

function hexRgb (h) {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(h || ''))
  return m ? parseInt(m[1], 16) + ',' + parseInt(m[2], 16) + ',' + parseInt(m[3], 16) : '255,255,255'
}

function readCombatCfg (raw) {
  const CFG = raw || {}
  const cfgN = (k, d) => (CFG[k] !== undefined && Number.isFinite(Number(CFG[k]))) ? Number(CFG[k]) : d
  const C_ELEM_BEAT = 1 + cfgN('elemBeatPct', 30) / 100
  const C_ELEM_WEAK = Math.max(0.2, 1 - cfgN('elemWeakPct', 15) / 100)
  return {
    cfgN,
    C_SPELL_MAX_LV: Math.max(1, Math.round(cfgN('spellMaxLv', 5))),
    C_SPELL_STEP: cfgN('spellLevelStep', 15) / 100,
    C_DASH_MAX: Math.max(1, Math.round(cfgN('dashMax', DASH_MAX))),
    C_DASH_INVUL: cfgN('dashInvul', 0.34),
    C_DASH_GAP: cfgN('dashGap', 0.22),
    C_CHG_MAX: cfgN('chargeMaxSec', 3),
    C_CHG_T2: cfgN('chargeT2Sec', 2),
    C_CHG_T3: cfgN('chargeT3Sec', 3),
    C_CHG_INT: cfgN('chargeInterrupt', 1) !== 0,
    C_FB_DMG: cfgN('fireballDmg', 4.3),
    C_FB_SPLASH: cfgN('fireballSplashPct', 50) / 100,
    C_FB_CRIT1: cfgN('fireballCrit1', 30) / 100,
    C_FB_CRIT2: cfgN('fireballCrit2', 60) / 100,
    C_FB_CRIT3: cfgN('fireballCrit3', 90) / 100,
    C_FB_DMG2: cfgN('fireballDmg2', 2.0),
    C_FB_DMG3: cfgN('fireballDmg3', 3.0),
    C_FB_SC2: cfgN('fireballScale2', 1.25),
    C_FB_SC3: cfgN('fireballScale3', 1.5),
    C_ICE_DMG: cfgN('iceDmg', 3.0),
    C_ICE_FRZ: cfgN('iceFreezePct', ICE_FREEZE * 100) / 100,
    C_ICE_FRZ_T: cfgN('iceFreezeSec', ICE_FREEZE_T),
    C_ICE_SLOW_T: cfgN('iceSlowSec', 2.5),
    C_ICE_DMG2: cfgN('iceDmg2', 1.2),
    C_ICE_DMG3: cfgN('iceDmg3', 1.45),
    C_ICE_T2_FRZ: cfgN('iceT2FreezeSec', 3.0),
    C_ICE_RING_R: cfgN('iceRingR', 88),
    C_ICE_RING_FRZ: cfgN('iceRingFreezePct', 30) / 100,
    C_ICE_RING_FRZ_T: cfgN('iceRingFreezeSec', 2.0),
    C_ICE_RING_SLOW_MUL: Math.max(0.05, 1 - cfgN('iceRingSlowPct', 70) / 100),
    C_ICE_RING_SLOW_T: cfgN('iceRingSlowSec', 5.0),
    C_HEAL_BASE: cfgN('healBasePct', HEAL_BASE * 100) / 100,
    C_HEAL_DUR: cfgN('healDur', 5),
    C_HEAL_DUEL: cfgN('healDuelPct', 70) / 100,
    C_HEAL_INT: cfgN('healInterrupt', 1) !== 0,
    C_GUARD_DUR: cfgN('guardDur', 3.0),
    C_GUARD_MUL: cfgN('guardDmgPct', 50) / 100,
    C_SPIKE_DMG: cfgN('spikeDmg', 3.5),
    C_VINE_DMG: cfgN('vineDmg', 1.6),
    C_VINE_ROOT: cfgN('vineRootSec', 1.5),
    C_PALM_DMG: cfgN('palmDmg', 4.1),
    C_PALM_STUN: cfgN('palmStunSec', 1.0),
    C_SHIELD_PCT: cfgN('shieldPct', 25) / 100,
    C_SHIELD_DUR: cfgN('shieldDur', 6.0),
    C_SWORD_DMG: cfgN('swordDmg', 1.1),
    C_SWORD_DUR: cfgN('swordDur', 8.0),
    C_SWORD_TICK: cfgN('swordTickSec', 0.6),
    C_ZHENHUO_DMG: cfgN('zhenhuoDmg', 1.8),
    C_ZHENHUO_DUR: cfgN('zhenhuoDur', 5.0),
    C_YISHAN_DMG: cfgN('yishanDmg', 5.2),
    C_YISHAN_STUN: cfgN('yishanStunSec', 1.8),
    C_YINLEI_DMG: cfgN('yinleiDmg', 2.3),
    C_FATIAN_DUR: cfgN('fatianDur', 8.0),
    C_FATIAN_ATK: 1 + cfgN('fatianAtkPct', 35) / 100,
    C_FATIAN_DR: Math.max(0.3, 1 - cfgN('fatianDrPct', 30) / 100),
    C_CUSTOM_CD: cfgN('customCd', 16),
    C_COMBO_BONUS: { 3: cfgN('comboBonus3', COMBO_BONUS[3]), 6: cfgN('comboBonus6', COMBO_BONUS[6]) },
    C_BURST3: cfgN('burstMul3', 0.45),
    C_BURST6: cfgN('burstMul6', 0.95),
    C_CRIT_MUL: cfgN('critDmgMul', 1.8),
    C_JIAN_MAX: Math.max(1, Math.round(cfgN('jianMax', JIAN_MAX))),
    C_JIAN_SPLIT_DMG: cfgN('jianSplitDmg', JIAN_SPLIT_DMG),
    C_JIAN_SPLIT_WIN: cfgN('jianSplitWin', JIAN_SPLIT_WIN),
    C_ZHEN_R: cfgN('zhenR', ZHEN_R),
    C_ZHEN_REGEN: cfgN('zhenRegenPct', ZHEN_REGEN * 100) / 100,
    C_ZHEN_SLOW: Math.max(0.2, 1 - cfgN('zhenSlowPct', 30) / 100),
    C_ZHEN_HP: cfgN('zhenHpPct', ZHEN_HP * 100) / 100,
    C_DAN_HEAL: cfgN('danHealPct', 22) / 100,
    C_DAN_ATK_MUL: 1 + cfgN('danAtkBuffPct', 28) / 100,
    C_DAN_SHIELD: cfgN('danShieldPct', 30) / 100,
    C_DAN_DUR: cfgN('danBuffDur', 10),
    C_FU_DMG: cfgN('fuDmg', 3.8),
    C_FU_STUN: cfgN('fuStunSec', 1.4),
    C_FU_SHIELD: cfgN('fuShieldPct', 26) / 100,
    C_BOSS_SK_MUL: cfgN('bossSkillDmgMul', 1.0),
    C_ELEM_BEAT,
    C_ELEM_WEAK,
    spellCdOf: k => cfgN(k + 'Cd', (SPELL_DEF[k] && SPELL_DEF[k].cd) || 5),
    elemMulDyn: (atk, def) => {
      if (!atk || !def) return 1
      if (BEATS[atk] === def) return C_ELEM_BEAT
      if (BEATS[def] === atk) return C_ELEM_WEAK
      return 1
    }
  }
}

module.exports = {
  ART_W, ART_H, ARENA, WAVE_SEC, HITS, WEAPONS, SCENE_LIGHTS, ELITE_SK, BOSS_KIT,
  SCENE_CAM, THREE, sceneOf, sceneImages,
  COMBO_WIN, COMBO_MAX, ICE_FREEZE, ATK_MOVE, HAND_NEAR, FROST_SWEEP_T, MIST_SPEED, MIST_DRAG,
  ICE_FREEZE_T, HEAL_BASE, COMBO_BONUS, RANGE, CH_H, BREAK_SEC,
  SPELL_DEF, JIAN_MAX, JIAN_SPLIT_DMG, JIAN_SPLIT_WIN, DASH_MAX,
  ZHEN_R, ZHEN_CORE, ZHEN_REGEN, ZHEN_SLOW, ZHEN_HP,
  BEATS, ELEM_COLOR, SPRAY_C, elemMul, hexRgb, readCombatCfg
}
