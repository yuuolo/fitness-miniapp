// 炼体者 · 战斗引擎（小程序版）
//
// 由 tools/build-engine-module.js 从 docs/rogue-game-m1.html 迁移而来。
// 业务逻辑与 H5 完全一致；差异只在宿主层（canvas 注入、无 DOM、无 WebAudio、触摸代替键盘）。
// **迁移之后以本文件为准**，不要再跑脚本覆盖。
//
// 调用：const engine = createEngine(host);  engine.start()
const SP = require('./sprites')
const { ell, poly, shadow, aura, crown, seeded, noiseDots, hero, fatBlob, slothWisp, cortisolBeast, plateauGolem, ailmentSprite, lactateSpider, glycationSlime, dehydraWraith, compensateScorpion, inflammationFlame, plateauVine, uricCrystal, lipidDrifter, foamCluster, kyphosisVulture, aptSerpent, fasciaWeb, insomniaBat, radicalSpark, appetiteWorm, anxietySwarm, burnoutColossus, metalGrad, metalDisc, weapon, miniFlame, vignette, scene, fxSlash, fxHit, fxBolt, fxRing, fxCrit, fxPoison, avatar, nameTag, clamp01 } = SP

module.exports = function createEngine (HOST) {
  if (!HOST || !HOST.canvas) throw new Error('createEngine 需要 HOST（含 canvas/ctx）')

'use strict'
/* ================= 基础 ================= */
const isLight = HOST.query.get('theme') === 'light'
const cv = HOST.canvas, ctx = HOST.ctx
const DPR = HOST.dpr
let W = 0, H = 0
function resize () { W = HOST.width; H = HOST.height; cv.width = W * DPR; cv.height = H * DPR; ctx.setTransform(DPR, 0, 0, DPR, 0, 0); if (typeof clampWorld === 'function') clampWorld() }
// 横竖屏切换 / 窗口变化：把实体钳回新视口范围（避免刷出屏外）
function clampWorld () {
  try {
    const cl = o => { o.x = Math.max(20, Math.min(W - 20, o.x)); o.y = Math.max(70, Math.min(H - 20, o.y)) }
    cl(P)
    for (const m of M) cl(m)
    for (const a of AL) cl(a)
    for (const d of DR) { d.x = Math.max(16, Math.min(W - 16, d.x)); d.y = Math.max(56, Math.min(H - 16, d.y)) }
    if (portal) { portal.x = Math.max(60, Math.min(W - 60, portal.x)); portal.y = Math.max(90, Math.min(H - 60, portal.y)) }
  } catch (e) { /* P 尚未初始化（首次 resize）时跳过 */ }
}
const rnd = Math.random, dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)

/* ================= 22 家族表 ================= */
// [名, 绘制函数, HP, ATK, 移速, r, 类, 特性]
const FAM = [
  ['脂肪团', fatBlob, 90, 8, 55, 26, '代谢', { split: 2 }],
  ['糖化黏体', glycationSlime, 100, 7, 45, 26, '代谢', {}],
  ['炎症火灵', inflammationFlame, 65, 12, 85, 22, '代谢', {}],
  ['尿酸结晶兽', uricCrystal, 110, 9, 40, 27, '代谢', { armor: 0.25 }],
  ['血脂浮游体', lipidDrifter, 70, 10, 70, 24, '代谢', {}],
  ['泡沫细胞团', foamCluster, 80, 8, 50, 25, '代谢', { split: 3 }],
  ['平台期石像', plateauGolem, 120, 6, 30, 30, '力学', { armor: 0.5 }],
  ['代偿蝎', compensateScorpion, 75, 11, 90, 24, '力学', { thorn: 0.4 }],
  ['瓶颈藤', plateauVine, 140, 5, 0, 28, '力学', { regen: 0.02, immobile: true }],
  ['圆肩鹰', kyphosisVulture, 70, 12, 100, 24, '力学', {}],
  ['骨盆前倾蛇', aptSerpent, 85, 10, 80, 24, '力学', {}],
  ['筋膜粘连网', fasciaWeb, 95, 7, 0, 28, '力学', { immobile: true }],
  ['惰性灵', slothWisp, 45, 12, 65, 22, '恢复', {}],
  ['乳酸蛛', lactateSpider, 55, 9, 95, 22, '恢复', {}],
  ['脱水幽灵', dehydraWraith, 50, 13, 75, 22, '恢复', { dodge: 0.3 }],
  ['失眠蝠', insomniaBat, 48, 12, 110, 21, '恢复', {}],
  ['自由基火花', radicalSpark, 40, 14, 80, 18, '恢复', { explode: 1.5 }],
  ['食欲蠕虫', appetiteWorm, 60, 9, 60, 22, '恢复', {}],
  ['皮质醇兽', cortisolBeast, 60, 10, 95, 24, '应激', { rage: 1 }],
  ['伤病妖', ailmentSprite, 40, 14, 55, 20, '应激', { ranged: true }],
  ['焦虑蜂群', anxietySwarm, 35, 8, 85, 20, '应激', { swarm: true }],
  ['倦怠巨像', burnoutColossus, 180, 9, 25, 32, '应激', {}]
]
const CAT_W = f => f <= 4 ? { 代谢: .5, 力学: .2, 恢复: .2, 应激: .1 }
  : f <= 9 ? { 代谢: .35, 力学: .3, 恢复: .2, 应激: .15 }
  : { 代谢: .25, 力学: .35, 恢复: .2, 应激: .2 }

/* ================= 词缀 / 增益 / 天赋 ================= */
const RAR = [['普通', '#B8C0CC', 0], ['精良', '#58C878', 1], ['稀有', '#58A8F0', 2], ['史诗', '#B078F0', 3], ['传说', '#F0B840', 4]]
const AFFIX = [
  ['攻击强化', 'atk%', 0.18, '攻击 +'], ['体魄强化', 'hp%', 0.20, '生命 +'], ['迅捷', 'aspd%', 0.10, '攻速 +'],
  ['轻步', 'spd%', 0.08, '移速 +'], ['神经反射', 'crit', 0.04, '暴击率 +'], ['弱点洞察', 'critd', 0.15, '暴伤 +'],
  ['嗜血', 'leech', 0.02, '击杀回复 +'], ['再生', 'regen', 0.008, '每秒回复 +'], ['硬化皮肤', 'dr', 0.04, '减伤 +'],
  ['长臂', 'range', 10, '攻击范围 +'], ['幸运', 'luck', 0.10, '掉落率 +'], ['结晶亲和', 'cry', 0.15, '结晶 +']
]
const ITEM_NAMES = ['束腰', '护腕', '腰带', '拳套', '护踝', '背心', '绑带', '护齿', '杠铃片', '握把', '头带', '护膝']
const UPGRADES = [
  { n: '力量刺激', d: '攻击 +15%', f: () => { P.atkMul *= 1.15 } },
  { n: '蛋白质补给', d: '最大生命 +20%，并回复等量', f: () => { P.maxHp *= 1.2; P.hp = Math.min(P.maxHp, P.hp + P.maxHp * 0.2) } },
  { n: '神经募集', d: '暴击率 +5%', f: () => { P.crit += 0.05 } },
  { n: '爆发节奏', d: '攻击速度 +12%', f: () => { P.atkSpd *= 0.88 } },
  { n: '脚步轻盈', d: '移速 +10%', f: () => { P.spd *= 1.1 } },
  { n: '嗜血本能', d: '击杀回复 2% 最大生命', f: () => { P.leech += 0.02 } },
  { n: '结晶亲和', d: '结晶获取 +20%', f: () => { P.cryMul += 0.2 } },
  { n: '再生体质', d: '每秒回复 1% 最大生命', f: () => { P.regen += 0.01 } },
  { n: '硬化皮肤', d: '受到伤害 -6%', f: () => { P.dr = Math.min(0.6, P.dr + 0.06) } },
  { n: '臂展强化', d: '攻击范围 +25', f: () => { P.range += 25 } }
]
const TALENTS = [
  { k: 'atk', n: '力量根基', d: '攻击 +2 / 级', base: 5 },
  { k: 'hp', n: '体格根基', d: '最大生命 +10 / 级', base: 5 },
  { k: 'crit', n: '神经反射', d: '暴击率 +1% / 级', base: 8 }
]

/* ================= 存档 ================= */
let SAVE = { bank: 0, tal: { atk: 0, hp: 0, crit: 0 } }
try { const s = HOST.storage.get('lianti_save'); if (s) SAVE = Object.assign(SAVE, JSON.parse(s)) } catch (e) {}
function persist () { try { HOST.storage.set('lianti_save', JSON.stringify(SAVE)) } catch (e) {} }

/* ================= 游戏状态 ================= */
let state = 'start' // start | play | choice | dead
let floor = 1, kills = 0, runGain = 0, runT0 = 0
let M = [], E = [], FX = [], FL = [], PT = [], portal = null, cleared = false
let shake = 0
const HEROES = [
  { tag: '标准 · 男', o: { fat: 0.4, muscle: 0.55, sex: 'm' }, w: 'dumbbell' },
  { tag: '壮硕 · 男', o: { fat: 0.45, muscle: 0.95, sex: 'm' }, w: 'kettlebell' },
  { tag: '标准 · 女', o: { fat: 0.35, muscle: 0.45, sex: 'f' }, w: 'band' },
  { tag: '圆润 · 女', o: { fat: 0.85, muscle: 0.3, sex: 'f' }, w: 'rope' }
]
let heroIdx = 0
/* ================= 十八般武器表 ================= */
// kind → {名, 兵器类别, 技能：原型/冷却/倍率/描述}；技能全部手动施放（J 键 / 屏上按钮）
const WEAPONS = {
  bro:        { n: '战绳刀',   cat: '刀', sk: { n: '绳浪斩',   type: 'arc',    cd: 5, mul: 2.4, d: '向前方扇形横斩' } },
  barbell:    { n: '杠铃重枪', cat: '枪', sk: { n: '穿云突刺', type: 'dash',   cd: 6, mul: 2.6, d: '向前冲刺，贯穿路径敌人' } },
  dumbbell:   { n: '哑铃长剑', cat: '剑', sk: { n: '剑气斩',   type: 'arc',    cd: 5, mul: 2.2, d: '向前方扇形挥斩' } },
  gun:        { n: '筋膜枪戟', cat: '戟', sk: { n: '震荡刺',   type: 'hook',   cd: 7, mul: 2.3, d: '勾拽最近敌人到面前重击' } },
  foam:       { n: '泡沫轴斧', cat: '斧', sk: { n: '劈山斧',   type: 'quake',  cd: 8, mul: 2.8, d: '砸地冲击，周身范围伤害' } },
  trx:        { n: 'TRX 悬钩', cat: '钩', sk: { n: '锁拽钩',   type: 'hook',   cd: 7, mul: 2.5, d: '勾拽最近敌人到面前重击' } },
  cable:      { n: '拉力器叉', cat: '叉', sk: { n: '三叉锁扣', type: 'bolt',   cd: 6, mul: 1.9, d: '向前方三束贯穿钢索' } },
  bar:        { n: '单杠长棍', cat: '棍', sk: { n: '横扫千军', type: 'whirl',  cd: 6, mul: 2.0, d: '周身 360° 旋棍横扫' } },
  smith:      { n: '史密斯槊', cat: '槊', sk: { n: '滑轨冲锋', type: 'dash',   cd: 6, mul: 2.8, d: '沿滑轨向前冲刺贯穿' } },
  slam:       { n: '实心球棒', cat: '棒', sk: { n: '实心球砸', type: 'quake',  cd: 8, mul: 3.0, d: '抡砸地面，周身范围伤害' } },
  rope:       { n: '跳绳鞭',   cat: '鞭', sk: { n: '回旋鞭扫', type: 'whirl',  cd: 7, mul: 1.8, d: '周身 360° 回旋鞭击' } },
  mace:       { n: '哑铃锏',   cat: '锏', sk: { n: '破甲锏',   type: 'arc',    cd: 5, mul: 2.0, d: '扇形挥锏，破甲直伤' } },
  kettlebell: { n: '壶铃战锤', cat: '锤', sk: { n: '撼地锤',   type: 'quake',  cd: 8, mul: 2.6, d: '抡锤砸地，周身范围伤害' } },
  gripper:    { n: '握力爪',   cat: '爪', sk: { n: '碎握爪',   type: 'hook',   cd: 6, mul: 2.2, d: '锁握最近敌人拽到面前' } },
  block:      { n: '瑜伽砖拐', cat: '拐', sk: { n: '双拐连击', type: 'bolt',   cd: 6, mul: 2.0, d: '前方三束短打连击' } },
  wheel:      { n: '健腹轮钺', cat: '钺', sk: { n: '轮转斩',   type: 'whirl',  cd: 7, mul: 2.2, d: '轮盘旋转周身切割' } },
  band:       { n: '弹力带弓', cat: '弓', sk: { n: '蓄力贯穿', type: 'beam',   cd: 7, mul: 3.0, d: '直线贯穿光束' } },
  shaker:     { n: '蛋白摇壶杖', cat: '杖', sk: { n: '蛋白溅射', type: 'splash', cd: 9, mul: 1.8, d: '泼洒蛋白液，范围腐蚀' } }
}
// 18 件 = 十八般武艺意象：刀枪剑戟斧钩叉棍槊棒鞭锏锤爪拐钺 + 弓杖（bosu 波速球镗为库内备件，未入表）

const P = {
  x: 0, y: 0, r: 15, hp: 100, maxHp: 100,
  atkMul: 1, atkSpd: 1, spd: 175, crit: 0.10, critD: 1.6,
  leech: 0, regen: 0, dr: 0, range: 115, luck: 0, cryMul: 1,
  atkT: 0, hurtT: 0, invT: 0, swingT: 0, eq: [],
  walkT: 0, moveAmp: 0, face: 1, dustT: 0,   // 行走步态：相位 / 步幅 / 朝向 / 扬尘计时
  weapon: 'dumbbell', skillCd: 0,           // 当前武器（掉落可换）与技能冷却
  wr: 0, wb: null,                          // 当前武器稀有度 / 属性加成（稀有度越高加成越多）
  bag: [],                                  // 行李包（上限 8：武器 + 装备，开包换装）
  // 成就【负重行者】：单局集齐 4 个大背包 → 隐藏天赋【乾坤袋】（achHp 为天赋生命倍率）
  bigCnt: 0, ach: false, achHp: 1,
  // 跳跃（距离 ← 身体数据）：空中相位 / 时长 / 位移速度 / 冷却
  air: 0, airDur: 0.45, jvx: 0, jvy: 0, jumpCd: 0,
  // 控制状态（首领魔法）：冻结 / 减速 / 中毒
  frz: 0, slowT: 0, poisT: 0, dieT: 0       // dieT = 倒下动作剩余时长
}
// 武器属性加成类型（十八般 × 词缀亲和）：稀有度越高倍率越大
const WBON = {
  dumbbell: 'atk%', bro: 'atk%', mace: 'atk%', wheel: 'atk%', smith: 'atk%', barbell: 'atk%',
  kettlebell: 'hp%', slam: 'hp%', foam: 'dr', bar: 'spd%', rope: 'aspd%', block: 'aspd%',
  band: 'crit', cable: 'crit', gun: 'range', trx: 'leech', gripper: 'range', shaker: 'regen'
}
function wbon (kind, rar) {   // 生成武器加成值（floor 越深基础越高，同 dropEquip 缩放）
  const k = WBON[kind] || 'atk%'
  const a = AFFIX.find(x => x[1] === k) || AFFIX[0]
  const pct = k.endsWith('%') || ['crit', 'leech', 'regen', 'dr', 'cry', 'luck'].includes(k)
  const scale = (1 + rar * 0.55) * (0.6 + floor * 0.035)
  const v = pct ? +(a[2] * scale).toFixed(3) : Math.round(a[2] * scale)
  return { k, v, txt: a[3] + (pct ? Math.round(v * 100) + '%' : v) }
}
let CORPSES = []                             // 怪物尸体（倒下动作：旋转+下沉+淡出）
// 跳跃距离 ← 身体数据：肌肉越足跳得越远，体脂越重跳得越近（将来接真实体测：muscle_rate/fat_rate 归一化即可）
function effBody () { return Object.assign({ fat: 0.4, muscle: 0.55, sex: 'm' }, HEROES[heroIdx].o, DT.view || {}, BODY) }
function pJumpDist () {
  if (Q.get('jump')) return Math.max(40, Math.min(320, +Q.get('jump')))   // ?jump= 调试覆盖
  const b = effBody()
  const d = 130 + (b.muscle - 0.35) * 180 - (b.fat - 0.35) * 110
  return Math.max(60, Math.min(260, Math.round(d)))
}
let DR = []   // 武器掉落实体
let PB = []   // 玩家/队友远程弹道（弓/叉/杖）
let HITSTOP = 0 // 命中顿帧计时（打击感）
const AL = [] // 队友（多人在线占位：本地模拟成员，验证名牌/头像渲染）
// 远程武器：自动攻击发射弹道（速度 + 弹体配色），其余近战即时结算
const RANGED = {
  band:   { spd: 560, len: 22, c: ['#F0D8A0', '#FFF2D0'] },   // 弓：蛋白注射箭
  cable:  { spd: 500, len: 16, c: ['#B8C0CC', '#E8EEF4'] },   // 叉：三股钢索镖
  shaker: { spd: 380, len: 14, c: ['#E8BE60', '#F8E0A0'] }    // 杖：蛋白液弹
}
// 真实数据链路的天赋乘区（DT 在下方调试参数区初始化；离线时全为中性值 1）
function baseAtk () { return (20 + SAVE.tal.atk * 2) * DT.atkMul }
function baseMaxHp () { return (140 + SAVE.tal.hp * 10) * DT.hpMul }
function pMaxHp () { const s = stat('hp%'); return baseMaxHp() * P.achHp * s.mult + s.flat }
function stat (k) { // 词缀累计（含当前武器加成）
  let flat = 0, mult = 1
  if (P.wb && P.wb.k === k) { if (k.endsWith('%')) mult += P.wb.v; else flat += P.wb.v }
  for (const it of P.eq) if (it.k === k) { if (k.endsWith('%')) mult += it.v; else flat += it.v }
  return { flat, mult }
}
function pAtk () {
  const s = stat('atk%')
  // 三系亲和（← 卧推/深蹲/硬拉 1RM）：武器技能原型归系，单系满亲和 +12% 伤害
  const aff = 1 + (DT.affinity[weaponSys(P.weapon)] || 0) * (DATA.affinityBonus || 0.12)
  return (baseAtk() * P.atkMul) * s.mult * aff + s.flat
}
function pCrit () { return P.crit + stat('crit').flat }
function pCritD () { return P.critD + stat('critd').flat }
function pSpd () { const s = stat('spd%'); return P.spd * s.mult + s.flat }
function pAtkCd () { const s = stat('aspd%'); return 0.42 / (P.atkSpd * s.mult + s.flat) }
function pRange () { return P.range + stat('range').flat }
function pLeech () { return P.leech + stat('leech').flat }
function pRegen () { return P.regen + stat('regen').flat + DT.regen }
function pDr () { return Math.min(0.7, P.dr + stat('dr').flat) }
function pLuck () { return P.luck + stat('luck').flat }
function pCry () { return P.cryMul + stat('cry').flat }

/* ================= HUD / 提示 ================= */
const $ = id => HOST.el(id)
function hud () {
  $('hFloor').textContent = floor; $('hKill').textContent = kills; $('hCry').textContent = Math.floor(runGain)
  $('hpBar').style.width = Math.max(0, P.hp / pMaxHp() * 100) + '%'
  $('hpTxt').textContent = Math.ceil(Math.max(0, P.hp)) + '/' + Math.round(pMaxHp())
  // 武器与技能按钮
  const wp = WEAPONS[P.weapon]
  $('hWeap').textContent = wp ? wp.n + '（' + wp.cat + '）' : '—'
  if (wp) $('skName').textContent = wp.sk.n
  const max = wp ? wp.sk.cd : 1
  $('skFill').style.height = P.skillCd > 0 ? Math.min(100, P.skillCd / max * 100) + '%' : '0%'
  const cdT = $('skCdTxt')
  if (P.skillCd > 0.05) { cdT.style.display = 'block'; cdT.textContent = Math.ceil(P.skillCd) } else cdT.style.display = 'none'
  $('btnSkill').classList.toggle('ready', P.skillCd <= 0)
  // 跳跃按钮（距离随身体数据显示：壮硕跳远/超重跳近）
  $('jpName').textContent = '跳跃 ' + pJumpDist()
  $('jpFill').style.height = P.jumpCd > 0 ? Math.min(100, P.jumpCd / 5 * 100) + '%' : '0%'
  const jc = $('jpCdTxt')
  if (P.jumpCd > 0.05) { jc.style.display = 'block'; jc.textContent = Math.ceil(P.jumpCd) } else jc.style.display = 'none'
  $('btnJump').classList.toggle('ready', P.jumpCd <= 0)
  $('bagCnt').textContent = P.bag.length
  $('bagMaxN').textContent = BAG_MAX
  if (BOT) {
    FR++
    $('dbg').style.display = 'block'
    $('dbg').textContent = 'DBG st=' + state + ' F=' + floor + ' M=' + M.length + ' frames=' + FR + ' t=' + ((Date.now() - runT0) / 1000).toFixed(1) + ' pace=' + PACE.join(';')
  }
  HOST.flush()   // 虚拟元素 → 页面 data（内部节流 ~11 次/秒）
}
// 提示条：H5 往 #toasts 塞 DOM，小程序改成数据数组 + rich-text 渲染
let TOAST_SEQ = 0
let TOASTS = []
function toast (html) {
  const item = { id: ++TOAST_SEQ, html }
  TOASTS.push(item)
  if (TOASTS.length > 5) TOASTS.shift()
  HOST.ui({ toasts: TOASTS.slice() })
  setTimeout(() => {
    TOASTS = TOASTS.filter(t => t.id !== item.id)
    HOST.ui({ toasts: TOASTS.slice() })
  }, 2400)
}
function floater (x, y, txt, color, size) { FL.push({ x, y, txt, c: color || '#fff', s: size || 14, t: 0 }) }

/* ================= 输入 ================= */
const keys = {}
/* ================= 调试参数 ================= */
const Q = HOST.query
const BOT = Q.get('bot') === '1'      // bot 自动战斗（手感/节奏仿真）
const SIM = Math.min(8, +(Q.get('speed') || 1)) // 每帧物理步数（时间加速）
const FLOORS = +(Q.get('floors') || 0) // bot 目标层数（到达即结束）
// 体态直改：?fat=0.42&muscle=0.55&sex=f —— 细微数值差直接在游戏内对比试玩
const BODY = {}
if (Q.get('fat') != null) BODY.fat = Math.max(0, Math.min(1, +Q.get('fat')))
if (Q.get('muscle') != null) BODY.muscle = Math.max(0, Math.min(1, +Q.get('muscle')))
if (Q.get('sex') === 'f' || Q.get('sex') === 'm') BODY.sex = Q.get('sex')
// 会员身份（多人在线预备）：?name=&seed= 注入昵称与头像种子；头像/名牌全程序化生成
let PNAME = Q.get('name') || '炼体者'
let PSEED = Q.get('seed') || 'm0001'

/* ================= M2 真实数据链路 ================= */
// 设计文档 §4.3：小程序签 game_token → H5 换 2h 会话 → 每层装载点拉快照（since 版本戳）
// 服务端是天赋唯一权威（lib/game.js talentOf）；本层只做渲染与套用，离线时全部中性值。
const DT = {
  atkMul: 1, hpMul: 1, regen: 0,          // 相对力量 / BMI / 体脂 三曲线折算的乘区
  affinity: { blade: 0, heavy: 0, burst: 0 }, // 三系亲和（硬拉/深蹲/卧推）
  startFloor: 1, view: null                // 起始层（段位）/ 体态（fat·muscle·sex）
}
const DATA = {
  mode: 'local',        // local（本地体态）| mock（调试数据）| real（小程序签票进入）
  api: Q.get('api') || '/api',
  session: '', version: 0, name: '', score: 0, lv: 0, title: '',
  boss: null, save: null, ready: false, affinityBonus: 0.12,
  leaders: [], selfId: '', worldK: 1,     // G9：排行榜 top3 → 幽灵会员怪 / 世界 Boss 缩放
  refreshing: false, saves: 0
}
// 武器技能原型 → 三系（斩击=硬拉链条 / 重击=深蹲下肢 / 爆发=卧推上肢）
function weaponSys (kind) {
  const t = WEAPONS[kind] && WEAPONS[kind].sk.type
  if (t === 'arc' || t === 'dash' || t === 'beam') return 'blade'
  if (t === 'quake' || t === 'whirl' || t === 'hook') return 'heavy'
  return 'burst'
}
async function apiPost (action, data) {
  const r = await HOST.request({ action, data: data || {} })
  // 双契约：H5 fetch 返回 Response（要 .json() 解包）；
  // 小程序 api.call 直接 resolve 业务数据（code!==0 已在内部 reject 成 Error）
  if (r && typeof r.json === 'function') {
    let j = null
    try { j = await r.json() } catch (e) { throw new Error('接口返回不是 JSON') }
    if (!j || j.code !== 0) throw new Error((j && j.msg) || ('接口失败 HTTP ' + r.status))
    return j.data
  }
  return r
}
function updateDataChip () {
  const el = $('hData'); if (!el) return
  const tag = DATA.mode === 'real' ? '真实' : DATA.mode === 'mock' ? '模拟' : '本地体态'
  // 小程序里 HUD 走 textContent（rich-text 交给页面），不再塞 <b>
  el.textContent = tag === '本地体态' ? tag : tag + ' · ' + (DATA.name || '会员') + ' ' + DATA.score + ' 分'
  const chip = $('chipData')
  if (chip) chip.title = '数据链路：' + tag +
    (DATA.mode === 'real' ? '（game_session 会话 · 每层自动重拉）' : DATA.mode === 'mock' ? '（?mock=1 调试数据）' : '（未接入真实身体数据）')
}
// 存档里的「可继续的局」（换层时写入；死亡后置空）
function runOfSave () {
  const d = DATA.save && DATA.save.data
  return d && d.run && Number(d.run.floor) > 0 ? d.run : null
}
function renderStartInfo () {
  const male = !DT.view || DT.view.sex !== 'f'
  $('mockTag').textContent = DT.view
    ? (male ? '男' : '女') + ' · 综合分 ' + (DATA.score || '—') + ' · ' + (DATA.title || '未定段')
    : '本地体态 · 未接入真实数据'
  $('mAtk').textContent = Math.round(baseAtk())
  $('mHp').textContent = Math.round(pMaxHp())
  $('mCrit').textContent = Math.round(P.crit * 100) + '%'
  $('mData').textContent = DATA.mode === 'real' ? ('真实数据 · ' + (DATA.name || '会员'))
    : DATA.mode === 'mock' ? '模拟数据（?mock=1）' : '本地体态（未接入）'
  $('mRank').textContent = DATA.lv ? ('LV' + DATA.lv + ' · 第 ' + DT.startFloor + ' 层起步') : '—'
  const best = DATA.save && DATA.save.data && DATA.save.data.bestFloor
  const run = runOfSave()
  $('mBest').textContent = best ? ('第 ' + best + ' 层' + (run ? ' · 有未完成进度' : '')) : '—'
  $('mWorld').textContent = '×' + DATA.worldK.toFixed(2) + (DATA.leaders.length ? ' · 幽灵会员 ' + DATA.leaders.length : '')
  $('btnStart').textContent = '进入第 ' + Math.max(1, DT.startFloor || 1) + ' 层'
  // G10：有未完成的局就亮出「继续」，从离开的那一层接着打（装备/背包/成就进度一并恢复）
  const rb = $('btnResume')
  if (rb) {
    if (run) {
      rb.style.display = 'block'
      rb.textContent = '继续上次：第 ' + run.floor + ' 层' + (run.kills ? ' · ' + run.kills + ' 杀' : '') + ' · ☁'
    } else rb.style.display = 'none'
  }
  updateDataChip()
  // 开始页（小程序用 wxml 渲染，这里把同一批文案推给页面）
  HOST.ui({
    start: {
      tag: $('mockTag').textContent,
      atk: $('mAtk').textContent,
      hp: $('mHp').textContent,
      crit: $('mCrit').textContent,
      data: $('mData').textContent,
      rank: $('mRank').textContent,
      best: $('mBest').textContent,
      world: $('mWorld').textContent,
      bank: SAVE.bank,
      startText: $('btnStart').textContent,
      hasResume: !!run,
      resumeText: run ? ('继续上次：第 ' + run.floor + ' 层' + (run.kills ? ' · ' + run.kills + ' 杀' : '') + ' · ☁') : ''
    }
  })
}
// 套用服务端快照；announce=true 时对综合分变化弹提示（进入新层的「天赋已更新」）
function applySnapshot (s, announce) {
  const prev = DATA.score
  DATA.version = s.version || DATA.version
  DATA.ready = s.ready !== false
  if (s.member) { DATA.name = s.member.name || DATA.name; PNAME = DATA.name || PNAME; PSEED = s.member.seed || PSEED; DATA.selfId = s.member.seed || DATA.selfId }
  if (s.score) { DATA.score = s.score.total; DATA.lv = s.score.lv; DATA.title = s.score.title }
  if (s.affinityBonus) DATA.affinityBonus = s.affinityBonus
  if (s.boss) DATA.boss = s.boss
  // G9：幽灵会员怪用榜单 top3（剔除自己）；世界 Boss 缩放 = 榜首分（榜单越卷，首领越厚）
  if (Array.isArray(s.leaders)) {
    DATA.leaders = s.leaders.filter(l => l && l.score > 0 && l.openid !== DATA.selfId).slice(0, 3)
    const top = DATA.leaders.length ? Math.max.apply(null, DATA.leaders.map(l => l.score)) : 0
    DATA.worldK = 1 + Math.min(0.5, top / 500)
  }
  if (s.save) DATA.save = s.save
  if (s.talent) {
    DT.atkMul = s.talent.atkMul; DT.hpMul = s.talent.hpMul; DT.regen = s.talent.regen
    DT.affinity = s.talent.affinity || DT.affinity
    DT.startFloor = s.talent.startFloor || 1
    if (s.view) DT.view = s.view
  }
  if (P && P.hp > 0) P.hp = Math.min(P.hp, pMaxHp())
  renderStartInfo()
  if (announce && prev && DATA.score !== prev) {
    toast('📡 天赋已更新：综合分 ' + prev + ' → <b>' + DATA.score + '</b> · 攻击 ×' + DT.atkMul.toFixed(2) + ' · 生命 ×' + DT.hpMul.toFixed(2))
    floater(P.x, P.y - 104, '▲ 真实身体数据已同步', '#9AD8F0', 13)
    SFX.upgrade()
  }
}
// 调试用模拟快照：折算公式与服务端 talentOf 完全同源（只把三曲线按比例还原）
function mockSnapshot (bonus) {
  const base = Math.max(0, Math.min(100, +(Q.get('score') || 82)))
  const score = Math.max(0, Math.min(100, base + (bonus || 0)))
  const str = score * 0.4, fat = score * 0.4, bmi = score * 0.2
  const r3 = v => Math.round(v * 1000) / 1000
  const lv = score >= 90 ? 10 : score >= 85 ? 9 : score >= 80 ? 8 : score >= 75 ? 7 : score >= 70 ? 6 : score >= 60 ? 5 : score >= 50 ? 4 : score >= 35 ? 3 : score >= 20 ? 2 : 1
  const titles = ['迷雾行者', '见习者', '锻炼者', '训练者', '强者', '精英', '大师', '宗师', '传奇', '满分试炼']
  return {
    changed: true, version: Date.now(),
    member: { name: Q.get('name') || '张伟', seed: Q.get('seed') || 'm0820' },
    ready: true,
    score: { total: score, lv, title: titles[lv - 1] },
    view: { fat: 0.3, muscle: Math.min(1, 0.35 + score / 160), sex: Q.get('sex') === 'f' ? 'f' : 'm' },
    talent: {
      atkMul: r3(1 + 0.30 * str / 40), hpMul: r3(1 + 0.25 * bmi / 20), regen: r3(0.008 * fat / 40),
      affinity: { blade: 0.86, heavy: 0.74, burst: 0.62 },
      startFloor: lv >= 8 ? 4 : lv >= 6 ? 3 : lv >= 4 ? 2 : 1
    },
    boss: { name: '李强', score: Math.min(100, 91 + Math.floor(score / 50)), openid: 'mock-boss' },
    leaders: [
      { name: '李强', score: Math.min(100, 91 + Math.floor(score / 50)), openid: 'mock-boss' },
      { name: '王芳', score: Math.min(99, score + 2), openid: 'mock-l2' },
      { name: '陈磊', score: Math.max(40, score - 6), openid: 'mock-l3' }
    ]
  }
}
let INITD = false
async function initData () {
  // 幂等守卫：start() 与模块底部各调一次（H5 遗留），只允许真正执行一次，
  // 避免双倍快照请求与重复 toast
  if (INITD) return
  INITD = true
  // 模拟模式：?mock=1&score=82 —— 演示完整「天赋来自身体数据」链路，无需后端
  if (Q.get('mock')) {
    DATA.mode = 'mock'
    applySnapshot(mockSnapshot(0))
    toast('📡 模拟数据链路就绪（综合分 ' + DATA.score + ' · ' + DATA.title + '）· 每 3 层自动 +1 分')
    return
  }
  const ticket = Q.get('t')
  if (!ticket) {
    // 原生页路径：小程序登录态直连（/api 每次调用都由 code 解出会员身份）。
    // gameSnapshot/gameSaveGet/gameSavePut 服务端只依赖 me，不需要票会话；
    // DATA.session 用占位值满足引擎内部守卫（refreshData/cloudSave），服务端不读它。
    try {
      const s = await apiPost('gameSnapshot', {})
      DATA.session = 'native-login'; DATA.mode = 'real'
      applySnapshot(s)
      if (!s.ready) toast('📡 还没有身体数据，天赋保持中性 · 建议先在小程序录入体测')
      else toast('📡 已接入真实身体数据 · ' + DATA.name + ' ' + DATA.score + ' 分 · ' + DATA.title)
      if (s.save && s.save.data && s.save.data.bestFloor > 0) toast('☁ 云端存档：最佳第 ' + s.save.data.bestFloor + ' 层')
      mergeCloudSave(s.save)
      if (runOfSave()) toast('☁ 上次没打完：第 ' + runOfSave().floor + ' 层可继续（装备与背包已在存档里）')
    } catch (e) {
      DATA.mode = 'local'
      console.warn('DATA-ERR|' + e.message)
      toast('📡 真实数据链路不可用，已使用本地体态：' + e.message)
    }
    renderStartInfo()
    return
  }
  try {
    const ex = await apiPost('gameSessionExchange', { token: ticket })
    DATA.session = ex.session; DATA.save = ex.save || null
    DATA.mode = 'real'
    // 票在地址栏里只活一次，换完立刻抹掉（避免分享/历史泄漏）
    try { history.replaceState(null, '', location.pathname + location.hash) } catch (e) {}
    const s = await apiPost('gameSnapshot', { session: DATA.session })
    applySnapshot(s)
    if (!s.ready) toast('📡 还没有身体数据，天赋保持中性 · 建议先在小程序录入体测')
    else toast('📡 已接入真实身体数据 · ' + DATA.name + ' ' + DATA.score + ' 分 · ' + DATA.title)
    if (ex.save && ex.save.data && ex.save.data.bestFloor > 0) toast('☁ 云端存档：最佳第 ' + ex.save.data.bestFloor + ' 层')
    mergeCloudSave(ex.save)            // 银行/天赋与云端取并（另一台设备练的进度不丢）
    if (runOfSave()) toast('☁ 上次没打完：第 ' + runOfSave().floor + ' 层可继续（装备与背包已在存档里）')
  } catch (e) {
    DATA.mode = 'local'
    console.warn('DATA-ERR|' + e.message)
    toast('📡 真实数据链路不可用，已使用本地体态：' + e.message)
    renderStartInfo()
  }
}
// 进入新层的装载点：真实模式带 since 拉增量（无变化 → changed:false 极省流量）
async function refreshData () {
  if (DATA.mode === 'local' || DATA.refreshing) return
  if (DATA.mode === 'mock') {          // 模拟实时制：每 3 层综合分 +1，演示「练完下一层就变强」
    if (floor % 3 === 0) applySnapshot(mockSnapshot(Math.floor(floor / 3)), true)
    return
  }
  DATA.refreshing = true
  try {
    const s = await apiPost('gameSnapshot', { session: DATA.session, since: DATA.version })
    if (s.changed) applySnapshot(s, true)
    else DATA.version = s.version || DATA.version
  } catch (e) {
    toast('📡 数据同步失败，沿用上一层天赋（' + e.message + '）')
  } finally { DATA.refreshing = false }
}
// 云端存档（乐观锁；冲突时以服务端为准，不覆盖别人/别设备的进度）
//   withRun=true ：局内进度（层数/装备/背包），每次换层自动写，用于「继续上次」
//   withRun=false：死亡结算，只留银行/天赋/最佳层数
function cloudSave (withRun) {
  if (DATA.mode !== 'real' || !DATA.session) return
  const prevBest = (DATA.save && DATA.save.data && DATA.save.data.bestFloor) || 0
  const payload = {
    v: 2,
    bestFloor: Math.max(prevBest, floor), lastFloor: floor, kills, at: Date.now(),
    bank: SAVE.bank, tal: SAVE.tal
  }
  if (withRun && state === 'play') {
    payload.run = {
      floor, kills, gain: Math.floor(runGain),
      weapon: P.weapon, wr: P.wr || 0,
      bagMax: BAG_MAX, bigCnt: P.bigCnt || 0, ach: !!P.ach,
      hpFrac: Math.max(0.15, Math.min(1, P.hp / pMaxHp())),
      // 只存渲染必需字段，控制体积（服务端上限 32KB）
      eq: P.eq.slice(0, 12).map(it => ({ name: it.name, c: it.c, k: it.k, v: it.v, txt: it.txt })),
      bag: P.bag.slice(0, 24).map(e => e.type === 'weapon'
        ? { type: 'weapon', kind: e.kind, rar: e.rar, bon: { k: e.bon.k, v: e.bon.v, txt: e.bon.txt } }
        : { type: 'gear', item: { name: e.item.name, c: e.item.c, k: e.item.k, v: e.item.v, txt: e.item.txt } })
    }
  } else {
    payload.run = null
  }
  apiPost('gameSavePut', { session: DATA.session, version: (DATA.save && DATA.save.version) || 0, save: payload })
    .then(r => {
      if (r.conflict) { DATA.save = r.save; toast('☁ 存档已在其他设备更新，本次不覆盖') }
      else { DATA.save = { data: payload, version: r.version }; DATA.saves++ }
    })
    .catch(() => { /* 断线容忍：本地已存档，下次进入再同步 */ })
}
// 云端存档并入本地：银行取大、天赋逐项取高（跨设备继续养成，不做回退）
function mergeCloudSave (save) {
  const d = save && save.data
  if (!d) return false
  let changed = false
  if (Number(d.bank) > SAVE.bank) { SAVE.bank = Number(d.bank); changed = true }
  if (d.tal && typeof d.tal === 'object') {
    Object.keys(SAVE.tal).forEach(k => {
      const v = Number(d.tal[k]) || 0
      if (v > SAVE.tal[k]) { SAVE.tal[k] = v; changed = true }
    })
  }
  if (changed) { persist(); renderStartInfo() }
  return changed
}

/* ================= 音效（WebAudio 程序化合成，零音频素材） ================= */
let AC = null
let MUTED = Q.get('mute') === '1'
function audio () { return null }
// 首次交互解锁（浏览器自动播放策略）
function tone (f0, f1, dur, type, vol) {
  const a = audio(); if (!a || MUTED) return
  const t0 = a.currentTime
  const o = a.createOscillator(), g = a.createGain()
  o.type = type || 'sine'
  o.frequency.setValueAtTime(Math.max(1, f0), t0)
  o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t0 + dur)
  g.gain.setValueAtTime(vol, t0)
  g.gain.exponentialRampToValueAtTime(0.001, t0 + dur)
  o.connect(g).connect(a.destination)
  o.start(t0); o.stop(t0 + dur + 0.02)
}
let NOISEBUF = null
function hiss (dur, vol, freq, q) {
  const a = audio(); if (!a || MUTED) return
  if (!NOISEBUF) {
    NOISEBUF = a.createBuffer(1, Math.floor(a.sampleRate * 0.5), a.sampleRate)
    const d = NOISEBUF.getChannelData(0)
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1
  }
  const t0 = a.currentTime
  const s = a.createBufferSource(); s.buffer = NOISEBUF
  const f = a.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q || 1
  const g = a.createGain()
  g.gain.setValueAtTime(vol, t0); g.gain.exponentialRampToValueAtTime(0.001, t0 + dur)
  s.connect(f); f.connect(g); g.connect(a.destination)
  s.start(t0); s.stop(t0 + dur + 0.02)
}
const SFX = {
  swing () { hiss(0.09, 0.10, 2600, 1.2) },                                   // 挥击破空
  hit (crit) { crit ? (tone(680, 160, 0.16, 'square', 0.12), hiss(0.10, 0.16, 1800, 0.8))
                    : (tone(300, 120, 0.09, 'triangle', 0.10), hiss(0.05, 0.09, 2400, 1.0)) },
  shoot () { hiss(0.08, 0.08, 3400, 2.0); tone(900, 500, 0.07, 'sine', 0.05) }, // 弹道出膛
  cast () { tone(220, 880, 0.22, 'sawtooth', 0.08); hiss(0.18, 0.09, 1400, 0.7) }, // 施法
  quake () { tone(120, 40, 0.30, 'sine', 0.22); hiss(0.25, 0.18, 300, 0.5) },   // 砸地重响
  pickup () { tone(660, 660, 0.07, 'sine', 0.08); setTimeout(() => tone(990, 990, 0.09, 'sine', 0.08), 70) },
  hurt () { tone(200, 70, 0.18, 'sawtooth', 0.12) },                            // 玩家受击
  upgrade () { [523, 659, 784].forEach((f, i) => setTimeout(() => tone(f, f, 0.12, 'triangle', 0.09), i * 80)) },
  boom () { tone(90, 30, 0.35, 'sine', 0.24); hiss(0.30, 0.20, 500, 0.4) },     // 自爆/死亡
  jump () { hiss(0.14, 0.09, 1900, 1.4); tone(260, 620, 0.16, 'sine', 0.06) },  // 起跳
  dash () { hiss(0.12, 0.11, 1500, 1.0); tone(480, 160, 0.10, 'sawtooth', 0.05) }, // 突进/冲刺
  chant () { tone(160, 90, 0.6, 'sawtooth', 0.07); hiss(0.5, 0.05, 700, 2.0) }, // 首领蓄力咏唱
  freeze () { tone(1900, 2600, 0.20, 'sine', 0.07); hiss(0.22, 0.08, 3800, 3.0) } // 冰冻碎裂
}

let joy = null // {ox,oy,dx,dy}
// 摇杆输入由页面 bindtouch* 调 onPointerDown/Move/Up 转发（见文件末尾导出）
function onPointerDown (x, y) {
  // 触摸即复活：用户能摸到屏幕 = 页面必然可见。若因 onShow 未触发（开发者工具焦点切换、
  // iOS 生命周期怪癖）导致 pause 后卡在 STOP=true，这里直接把帧链拉起来，杜绝无声冻结
  if (STOP && STARTED) {
    STOP = false
    last = Date.now()
    scheduleFrame()
  }
  joy = { ox: x, oy: y, dx: 0, dy: 0 }
}
function onPointerMove (x, y) { if (joy) { joy.dx = x - joy.ox; joy.dy = y - joy.oy } }
function onPointerUp () { joy = null }
function inputDir () {
  if (BOT) return botDir()
  let x = 0, y = 0
  if (keys['a'] || keys['arrowleft']) x -= 1
  if (keys['d'] || keys['arrowright']) x += 1
  if (keys['w'] || keys['arrowup']) y -= 1
  if (keys['s'] || keys['arrowdown']) y += 1
  if (joy) { const l = Math.hypot(joy.dx, joy.dy); if (l > 8) { x = joy.dx / l; y = joy.dy / l } }
  const l = Math.hypot(x, y); return l > 1 ? { x: x / l, y: y / l } : { x, y }
}
// bot：走向最近怪，进入攻击距离内绕圈拉扯（简单 kiting）
let botOrbit = 1
function botDir () {
  if (state !== 'play') return { x: 0, y: 0 }
  if (portal) { // 清层后走向传送门
    const d = dist(P, portal) || 1
    return { x: (portal.x - P.x) / d, y: (portal.y - P.y) / d }
  }
  let best = null, bd = 1e9
  for (const m of M) { const d = dist(m, P); if (d < bd) { bd = d; best = m } }
  if (!best) return { x: 0, y: 0 }
  const dx = (best.x - P.x) / bd, dy = (best.y - P.y) / bd
  const ring = pRange() * 0.65
  if (bd > ring + 14) return { x: dx, y: dy }
  if (bd < ring - 14) return { x: -dx, y: -dy }
  if (rnd() < 0.008) botOrbit = -botOrbit
  return { x: -dy * botOrbit, y: dx * botOrbit }
}
function paceLog (ev, extra) {
  if (!BOT) return
  const t = SIMT.toFixed(1)
  const hp = (Math.max(0, P.hp) / pMaxHp() * 100).toFixed(0)
  const line = ev + '@F' + floor + '/' + t + 's/hp' + hp + '%'
  console.log('[pace] ' + line + (extra ? ' ' + extra : ''))
  PACE.push(line)
}
let FR = 0
const PACE = []
let SIMT = 0 // bot 仿真时钟（秒）
let STOP = false // 同步仿真模式下停掉 rAF 渲染循环

/* ================= 生成 ================= */
function pickFamily () {
  const w = CAT_W(floor)
  const pool = FAM.filter(f => rnd() < w[f[6]] * 2.2)
  const arr = pool.length ? pool : FAM
  return arr[Math.floor(rnd() * arr.length)]
}
function spawnMonster (famIdx, x, y, opts) {
  const f = FAM[famIdx]; const o = opts || {}
  const scale = Math.pow(1.115, floor - 1), ascale = Math.pow(1.085, floor - 1)
  const hp = f[2] * scale * (o.hpMul || 1), atk = f[3] * ascale * (o.atkMul || 1)
  M.push({
    fam: famIdx, x, y, r: f[5] * (o.size || 1),
    hp, maxHp: hp, atk, spd: f[4] * (o.spdMul || 1),
    sp: f[7], boss: !!o.boss, mini: !!o.mini, gen: o.gen || 0,
    hitT: 0, atkT: rnd() * 0.6, shootT: 1 + rnd(), regenT: 0, thornT: 0, enraged: false, flash: 0, squash: 0,
    walkT: rnd() * Math.PI * 2, dustT: rnd() * 0.3,   // 行走摇摆相位 / 扬尘计时（随机初相避免整齐划一）
    // 怪物技能：低几率施放（加速/跳跃/突进，带 0.55s 施法前奏）；首领另计咏唱冷却
    skillT: 6 + rnd() * 8, cast: null, haste: 0,
    jt: 0, jx0: 0, jy0: 0, jx1: 0, jy1: 0, dashT: 0, dvx: 0, dvy: 0,
    castT: o.boss ? 5 + rnd() * 3 : 0
  })
}
function edgePos () {
  const m = 80, side = Math.floor(rnd() * 4)
  if (side === 0) return { x: m + rnd() * (W - 2 * m), y: m }
  if (side === 1) return { x: W - m, y: m + rnd() * (H - 2 * m) }
  if (side === 2) return { x: m + rnd() * (W - 2 * m), y: H - m }
  return { x: m, y: m + rnd() * (H - 2 * m) }
}
// G9 幽灵会员怪：榜单上的真人做成「缩小版镜像」精英——体型/血量随其综合分连续变化，
// 全员程序化绘制（hero 体态 + avatar 头像 + nameTag 名牌），不引入任何图片素材。
function spawnGhost (leader, x, y) {
  const sc = Math.max(0, Math.min(100, Number(leader.score) || 60))
  spawnMonster(Math.floor(rnd() * FAM.length), x, y, { hpMul: 1.5, atkMul: 0.8, size: 0.82 })
  const m = M[M.length - 1]
  m.ghost = true
  m.boss = false
  // 分越高：血量越厚、出手越重、肌肉越明显、体脂越低（和服务端 scoreBody 的语义一致）
  m.maxHp = m.hp = m.hp * (0.62 + sc / 130)
  m.atk *= 0.7 + sc / 220
  m.spd *= 0.92
  m.gfat = Math.max(0.12, Math.min(0.55, 0.66 - sc / 260))
  m.gmus = Math.max(0.22, Math.min(0.95, 0.28 + sc / 150))
  let h = 5381
  const sd = String(leader.openid || leader.name || 'ghost')
  for (let i = 0; i < sd.length; i++) h = ((h * 33) ^ sd.charCodeAt(i)) >>> 0
  m.gsex = h % 2 ? 'f' : 'm'
  m.mname = leader.name + ' · 幽灵'; m.mseed = sd; m.mscore = sc
  m.blinkT = 3 + rnd() * 2
}
function spawnWave () {
  cleared = false; portal = null
  const isBoss = floor % 5 === 0
  const ghosts = DATA.leaders || []
  if (isBoss) {
    const fi = Math.floor(rnd() * FAM.length)
    const p = edgePos()
    // 镜像 Boss（← leaderboard 实时第一名）：综合分越高血量越厚（+0~60%），名字实时带分数
    const bm = DATA.boss
    const hpBoost = (bm ? 1 + Math.min(0.6, Math.max(0, (bm.score - 60) / 250)) : 1) * DATA.worldK
    spawnMonster(fi, p.x, p.y, { boss: true, size: 1.5, hpMul: 3.5 * hpBoost, atkMul: 1.35 * DATA.worldK })
    if (bm) {
      const mb = M[M.length - 1]
      mb.mname = bm.name + ' 的镜像'; mb.mseed = bm.openid || bm.name; mb.mscore = bm.score
    }
    for (let i = 0; i < 3; i++) { const q = edgePos(); spawnMonster(Math.floor(rnd() * FAM.length), q.x, q.y, { hpMul: 0.6, size: 0.85 }) }
    // 世界 Boss 战：榜单 2、3 名化为「幽灵护法」随首领登场
    ghosts.slice(0, 2).forEach(g => { const q = edgePos(); spawnGhost(g, q.x, q.y) })
    toast('⚠ 首领出现：<b>' + FAM[fi][0] + ' · 首领</b>' + (bm ? ' · 镜像 <b>' + bm.name + '</b> ' + bm.score + ' 分（血量 ×' + hpBoost.toFixed(2) + '）' : '') +
      (ghosts.length ? ' · 世界强度 ×' + DATA.worldK.toFixed(2) : ''))
  } else {
    const n = Math.min(3 + Math.floor(floor * 0.8), 9)
    for (let i = 0; i < n; i++) { const p = edgePos(); spawnMonster(FAM.indexOf(pickFamily()), p.x, p.y, { hpMul: i < 2 && floor > 2 ? 1.3 : 1 }) }
    // 幽灵会员：每层 35% 概率来一位榜单对手（第 2 层起，给新手留缓冲）
    if (floor >= 2 && ghosts.length && (Q.get('ghost') || rnd() < 0.35)) {
      const g = ghosts[Math.floor(rnd() * ghosts.length)]
      const q = edgePos(); spawnGhost(g, q.x, q.y)
      toast('👻 幽灵会员来袭：<b style="color:#B078F0">' + g.name + '</b> ' + g.score + ' 分（击破额外结晶）')
    }
  }
}

/* ================= 战斗 ================= */
function hurtMonster (m, dmg, crit, src) {
  if (m.sp.dodge && rnd() < m.sp.dodge) { floater(m.x, m.y - m.r - 6, '闪避', '#9AD0F0', 12); return }
  const real = dmg * (1 - (m.sp.armor || 0))
  m.hp -= real; m.flash = 0.14
  // 打击感：击退（不可动怪除外）+ 受击挤压 + 顿帧（暴击更长）+ 暴击屏震
  if (src && !m.sp.immobile) {
    const d = Math.hypot(m.x - src.x, m.y - src.y) || 1
    const kb = crit ? 15 : 7
    m.x = Math.max(16, Math.min(W - 16, m.x + (m.x - src.x) / d * kb))
    m.y = Math.max(56, Math.min(H - 16, m.y + (m.y - src.y) / d * kb))
  }
  if (!m.sp.immobile) m.squash = 0.16
  HITSTOP = Math.min(0.09, HITSTOP + (crit ? 0.06 : 0.02))
  if (crit) { shake = Math.min(10, shake + 2) }
  SFX.hit(crit)
  FX.push({ kind: 'hit', x: m.x, y: m.y - m.r * 0.3, t: 0, life: 0.45, S: Math.max(26, m.r * 1.1) + (crit ? 10 : 0) })
  if (crit) FX.push({ kind: 'crit', x: m.x, y: m.y - m.r - 28, t: 0, life: 0.8, v: Math.round(real) })
  else floater(m.x + (rnd() - 0.5) * 14, m.y - m.r - 8, Math.round(real) + '', '#F0E8D8', 13)
  if (m.sp.thorn && m.thornT <= 0) { m.thornT = 0.6; hurtPlayer(m.atk * m.sp.thorn, '尾刺') }
  if (m.sp.rage && !m.enraged && m.hp < m.maxHp * 0.3) { m.enraged = true; m.atk *= 1.5; m.spd *= 1.3; floater(m.x, m.y - m.r - 14, '狂暴!', '#E05A4E', 15) }
  if (m.hp <= 0) killMonster(m)
}
function killMonster (m) {
  const i = M.indexOf(m); if (i < 0) return; M.splice(i, 1)
  // 倒下动作：尸体入列（旋转倾倒 0.45s + 下沉淡出 0.9s），非交互实体
  CORPSES.push({ fam: m.fam, x: m.x, y: m.y, r: m.r, t: 0, boss: m.boss, ghost: !!m.ghost, gfat: m.gfat, gmus: m.gmus, gsex: m.gsex, dir: m.x >= P.x ? 1 : -1 })
  if (CORPSES.length > 14) CORPSES.shift()
  kills++
  const g = Math.max(1, Math.round(1 * pCry())); runGain += g
  for (let k = 0; k < 7; k++) PT.push({ x: m.x, y: m.y, vx: (rnd() - 0.5) * 160, vy: (rnd() - 0.5) * 160, t: 0, life: 0.4 + rnd() * 0.3, r: 2 + rnd() * 2, c: '#C9A06A' })
  if (pLeech() > 0) P.hp = Math.min(pMaxHp(), P.hp + pMaxHp() * pLeech())
  if (m.boss) { runGain += 5 * pCry(); P.hp = Math.min(pMaxHp(), P.hp + pMaxHp() * 0.4); toast('◆ 首领击破！+' + Math.round(5 * pCry()) + ' 结晶 · 回复 40% 生命') }
  // 幽灵会员：额外结晶 + 必掉一件装备（打榜单对手有额外回报）
  if (m.ghost) {
    const bonus = Math.round(3 * pCry())
    runGain += bonus
    dropEquip(m.x, m.y)
    toast('👻 击破幽灵会员 <b style="color:#B078F0">' + (m.mname || '').replace(' · 幽灵', '') + '</b> · +' + bonus + ' 结晶 · 装备掉落')
    FX.push({ kind: 'ring', x: m.x, y: m.y, t: 0, life: 0.6, S: m.r * 3, c: '#B078F0' })
  }
  // 家族特性
  if (m.sp.split && m.gen === 0) {
    for (let k = 0; k < m.sp.split; k++) spawnMonster(m.fam, m.x + (rnd() - 0.5) * 40, m.y + (rnd() - 0.5) * 40, { mini: true, gen: 1, hpMul: 0.3, size: 0.6, atkMul: 0.7 })
  }
  if (m.sp.explode) {
    if (dist(m, P) < 130) hurtPlayer(m.atk * m.sp.explode, '自爆')
    FX.push({ kind: 'ring', x: m.x, y: m.y, t: 0, life: 0.5, S: 70 })
    SFX.boom()
  }
  if (m.sp.swarm && M.length < 18 && rnd() < 0.3) spawnMonster(m.fam, m.x + (rnd() - 0.5) * 30, m.y + (rnd() - 0.5) * 30, { mini: true, gen: 1, hpMul: 0.4, size: 0.6 })
  // 掉落
  if (!m.mini && rnd() < 0.10 + pLuck()) dropEquip(m.x, m.y)
  // 武器掉落：小怪 7% 概率，首领必掉（掉不同武器 → 拾取切换并获得专属技能）
  if (m.boss || (!m.mini && rnd() < 0.07 + pLuck() * 0.3)) dropWeapon(m.x, m.y)
  // 健身包（背包扩容道具）稀有度两档：健身包 +4（小怪 2.5%+幸运 / 首领 40%）、大背包 +8（小怪 0.8%+幸运 / 首领 15%）
  if (m.boss ? rnd() < 0.4 : (!m.mini && rnd() < 0.025 + pLuck() * 0.4)) DR.push({ bagexp: true, big: false, x: m.x + (rnd() - 0.5) * 30, y: m.y + (rnd() - 0.5) * 30, t: 0 })
  else if (m.boss ? rnd() < 0.15 : (!m.mini && rnd() < 0.008 + pLuck() * 0.15)) DR.push({ bagexp: true, big: true, x: m.x + (rnd() - 0.5) * 30, y: m.y + (rnd() - 0.5) * 30, t: 0 })
}
// 拾取健身包：行李包扩容（健身包 +4 / 大背包 +8，上限 24）；大背包计入成就【负重行者】（4 个触发隐藏天赋）
function pickBagExp (d) {
  DR.splice(DR.indexOf(d), 1)
  const old = BAG_MAX
  BAG_MAX = Math.min(24, BAG_MAX + (d.big ? 8 : 4))
  SFX.pickup()
  FX.push({ kind: 'ring', x: d.x, y: d.y, t: 0, life: 0.5, S: d.big ? 78 : 66, c: d.big ? '#B078F0' : '#F0B840' })
  let prog = ''
  if (d.big) {
    P.bigCnt++
    prog = ' · 成就进度 <b style="color:#B078F0">' + Math.min(4, P.bigCnt) + '/4</b>'
    if (!P.ach && P.bigCnt >= 4) unlockAch()
  }
  toast('🎒 拾取 <b style="color:' + (d.big ? '#B078F0' : '#F0B840') + '">' + (d.big ? '大背包' : '健身包') + '</b> · 行李包扩容 ' + old + ' → <b>' + BAG_MAX + '</b> 格' + (BAG_MAX >= 24 ? '（已达上限）' : '') + prog)
  FL.push({ x: P.x, y: P.y - 66, txt: '▲ 行李包扩容 +' + (BAG_MAX - old), c: d.big ? '#B078F0' : '#F0B840', s: 13, t: 0 })
}
// 成就【负重行者】：单局集齐 4 个大背包 → 隐藏天赋【乾坤袋】（负重训练反馈：全属性小幅提升 + 生命全满）
function unlockAch (silent) {
  P.ach = true
  P.atkMul *= 1.12; P.achHp = 1.12; P.atkSpd *= 0.90; P.crit += 0.03; P.luck += 0.10
  P.hp = pMaxHp()
  if (silent) return                     // 从存档恢复：只补状态，不重播特效与提示
  SFX.upgrade()
  FX.push({ kind: 'ring', x: P.x, y: P.y, t: 0, life: 0.8, S: 120, c: '#F0B840' })
  FX.push({ kind: 'ring', x: P.x, y: P.y, t: 0.1, life: 0.7, S: 90, c: '#B078F0' })
  shake = Math.min(10, shake + 4)
  toast('🏆 成就达成 <b style="color:#F0B840">负重行者</b>！隐藏天赋【乾坤袋】激活：攻击 +12% · 生命 +12% · 攻速 +10% · 暴击 +3% · 幸运 +10%（生命全满）')
  FL.push({ x: P.x, y: P.y - 84, txt: '🏆 隐藏天赋【乾坤袋】激活!', c: '#F0B840', s: 16, t: 0 })
  paceLog('ACH', 'bigbags=4')
}
function hurtPlayer (dmg, src) {
  if (state !== 'play' || P.invT > 0) return // 全局受击无敌：包围时伤害封顶
  P.invT = 0.5
  const real = dmg * (1 - pDr())
  P.hp -= real; P.hurtT = 0.25; shake = Math.min(10, shake + 3)
  floater(P.x, P.y - 40, '-' + Math.round(real), '#E05A4E', 14)
  SFX.hurt()
  if (P.hp <= 0) die()
}
// 词缀数值格式化 / 已穿同词缀最强值（含当前武器加成）——拾取对比提示用
function fmtV (k, v) {
  const a = AFFIX.find(x => x[1] === k) || AFFIX[0]
  const pct = k.endsWith('%') || ['crit', 'leech', 'regen', 'dr', 'cry', 'luck'].includes(k)
  return a[3] + (pct ? Math.round(v * 100) + '%' : v)
}
function bestEquipped (k) {
  let best = null
  if (P.wb && P.wb.k === k) best = P.wb
  for (const it of P.eq) if (it.k === k && (!best || it.v > best.v)) best = it
  return best
}
// ---- 部位战力评分：把 12 类词缀数值统一折算成「评分」（同层同稀有度下各词缀评分量级一致，同部位对比一目了然） ----
// 权重 = 满配基准值倒数 × 60 左右：普通件（floor1）约 10~25 分，深层传说件可上 60+；稀有度与层数天然放大评分
const SCORE_W = {
  'atk%': 150, 'hp%': 150,      // 输出/生存主词条，权重同级
  'aspd%': 260, 'spd%': 320,    // 频率类：攻速收益高于移速
  crit: 650, critd: 170,        // 暴击率/暴击伤害折算
  leech: 1300, regen: 3200,     // 续航类
  dr: 650,                      // 减伤（0.7 封顶，权重同暴击）
  range: 2.6,                   // 范围（整数值）
  luck: 260, cry: 170           // 收益类
}
function gearScore (k, v) { return Math.max(1, Math.round((v || 0) * (SCORE_W[k] || 150))) }
function itemScore (it) { return gearScore(it.k, it.v) }
function weaponScoreOf (bon, rar) { return bon ? gearScore(bon.k, bon.v) + [0, 6, 14, 24, 40][rar || 0] : 0 }  // 武器另加稀有度底分
function dropEquip (x, y) {
  const r = rnd(); let ri = 0; const th = [0.5, 0.8, 0.92, 0.98]
  while (ri < 4 && r > th[ri]) ri++
  const ai = Math.floor(rnd() * AFFIX.length)
  const a = AFFIX[ai], pct = a[1].endsWith('%') || ['crit', 'leech', 'regen', 'dr', 'cry', 'luck'].includes(a[1])
  const scale = (1 + ri * 0.5) * (0.6 + floor * 0.035)
  const v = pct ? +(a[2] * scale).toFixed(3) : Math.round(a[2] * scale)
  const item = { name: RAR[ri][0] + ' · ' + a[0] + ITEM_NAMES[ai], c: RAR[ri][1], k: a[1], v, txt: a[3] + (pct ? Math.round(v * 100) + '%' : v) }
  // 入行李包（背包满则分解）；点左下 🎒 开包穿戴
  if (P.bag.length < BAG_MAX) {
    P.bag.push({ type: 'gear', item }); SFX.pickup()
    // 装备对比浮字：与已穿同词缀最强值对比（↑更优 / ↓更弱 / 无同词缀已穿），带部位评分差
    const cur = bestEquipped(item.k)
    if (!cur) FL.push({ x: P.x, y: P.y - 76, txt: item.txt + ' 评分' + itemScore(item) + ' · 暂无同词缀已穿', c: '#B8C0CC', s: 11, t: 0 })
    else {
      const up = item.v > cur.v
      const ds = itemScore(item) - itemScore(cur)
      FL.push({ x: P.x, y: P.y - 76, txt: item.txt + ' 评分' + itemScore(item) + (up ? ' ↑' : ' ↓') + (ds > 0 ? '+' : '') + ds + '（已穿 ' + itemScore(cur) + '）', c: up ? '#58C878' : '#E07070', s: 11, t: 0 })
    }
    toast('拾取装备 <b style="color:' + item.c + '">' + item.name + '</b>（' + item.txt + '）· 入包')
  }
  else { const g = 2 + ri; runGain += g; toast('🎒 行李包已满，分解 <span style="color:' + item.c + '">' + item.name + '</span> → ◆' + g) }
  P.hp = Math.min(pMaxHp(), P.hp)
}

/* ================= 流程 ================= */
// resume：云端存档里的 run 对象（G10 局内进度恢复）——层数、装备、背包、成就进度都接着上次
function startRun (resume) {
  const R = resume && resume.floor ? resume : null
  // 起始层：?floor= 调试 > 局内恢复 > 段位起始层
  floor = Q.get('floor') ? +Q.get('floor') : (R ? R.floor : Math.max(1, DT.startFloor || 1))
  kills = R ? (R.kills || 0) : 0; runGain = R ? (R.gain || 0) : 0; runT0 = Date.now()
  P.eq = R && Array.isArray(R.eq) ? R.eq.slice(0, 12) : []
  BAG_MAX = R ? Math.max(8, Math.min(24, R.bagMax || 8)) : 8   // 行李包容量每局重置（恢复局沿用存档值）
  P.weapon = HEROES[heroIdx].w; P.skillCd = 0; P.wr = 0; P.wb = wbon(P.weapon, 0); P.bag = []
  P.bigCnt = 0; P.ach = false; P.achHp = 1   // 成就【负重行者】按局重置（恢复局下面按存档补回）
  if (R) {
    if (WEAPONS[R.weapon]) P.weapon = R.weapon
    P.wr = R.wr || 0; P.wb = wbon(P.weapon, P.wr)
    P.bag = Array.isArray(R.bag) ? R.bag.slice(0, 24) : []
    P.bigCnt = R.bigCnt || 0
  }
  DR = []; PB = []; HITSTOP = 0; AL.length = 0; spawnAllies()
  P.x = W / 2; P.y = H / 2
  P.atkMul = 1; P.atkSpd = 1; P.crit = 0.10 + SAVE.tal.crit * 0.01
  P.leech = 0; P.regen = 0; P.dr = 0; P.range = 115; P.luck = 0; P.cryMul = 1
  P.air = 0; P.jumpCd = 0; P.frz = 0; P.slowT = 0; P.poisT = 0; P.dieT = 0
  // 成就状态要在基础属性重置之后补回（unlockAch 是乘算，早调用会被覆盖）
  if (R && R.ach) unlockAch(true)
  P.hp = pMaxHp() * (R && R.hpFrac ? Math.max(0.15, Math.min(1, R.hpFrac)) : 1)
  M = []; E = []; FX = []; FL = []; PT = []; CORPSES = []
  if (R) renderBag()
  spawnWave()
  state = 'play'
  HOST.ui({ panel: '' })   // 关掉开始/结算弹窗
  if (R) toast('☁ 继续上次进度：第 ' + floor + ' 层 · 击杀 ' + kills + ' · 行李包 ' + P.bag.length + '/' + BAG_MAX)
  else toast('第 ' + floor + ' 层 · 击败所有怪物开启传送门')
}
function nextFloor () {
  floor++
  refreshData()                       // 装载点：重新拉身体数据（单层内不跳变）
  P.hp = Math.min(pMaxHp(), P.hp + pMaxHp() * 0.30)
  M = []; E = []; DR = []; CORPSES = []   // 换层：清掉落与尸体
  P.air = 0; P.frz = 0; P.slowT = 0; P.poisT = 0
  let gain = ''
  if (floor % 3 === 1 && floor > 1) gain = autoUpgrade()
  spawnWave()
  toast('第 ' + floor + ' 层' + (gain ? ' · 训练收获 <b>' + gain + '</b>' : ''))
  cloudSave(true)                     // 换层即存局内进度（G10：退出/断线后可继续）
}
// 每 3 层自动选择训练增益（原三选一改为自动）：缺血优先续航，否则优先输出；头顶提示
function autoUpgrade () {
  const low = P.hp / pMaxHp() < 0.6
  const want = low ? ['蛋白质补给', '再生体质', '嗜血本能'] : ['力量刺激', '爆发节奏', '神经募集']
  const pool = UPGRADES.slice(); const picks = []
  for (let i = 0; i < 3; i++) picks.push(pool.splice(Math.floor(rnd() * pool.length), 1)[0])
  const u = want.map(n => picks.find(x => x.n === n)).find(Boolean) || picks[0]
  u.f()
  FL.push({ x: P.x, y: P.y - 76, txt: '▲ 训练收获 · ' + u.n, c: '#E8B840', s: 15, t: 0 })
  FL.push({ x: P.x, y: P.y - 92, txt: u.d, c: '#C8CFD8', s: 11, t: 0 })
  SFX.upgrade()
  paceLog('upgrade', u.n)
  return u.n
}
function die () {
  if (state !== 'play') return
  state = 'dying'                       // 先播倒下动作（0.9s），再弹结算
  P.dieT = 0.9
  paceLog('DEATH', 'gain=' + Math.floor(runGain))
  SAVE.bank += Math.floor(runGain); if (!BOT) persist()
  cloudSave(false)                      // 死亡结算：写银行/天赋/最佳层，局内进度作废
  SFX.boom()
}
function finishDeath () {               // 倒下动作结束 → 结算面板
  state = 'dead'
  const s = Math.floor((Date.now() - runT0) / 1000)
  DEAD = {
    floor,
    kills,
    time: Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'),
    gain: Math.floor(runGain),
    bank: SAVE.bank,
    ach: P.ach ? '乾坤袋（负重行者 ✓）' : '未达成（大背包 ' + Math.min(4, P.bigCnt) + '/4）',
    data: DATA.mode === 'real' ? ('真实 · ' + DATA.name + ' ' + DATA.score + ' 分')
      : DATA.mode === 'mock' ? '模拟数据' : '本地体态'
  }
  renderTalent()
  HOST.ui({ panel: 'dead', dead: DEAD })
}
let DEAD = null
function talCost (t) { return Math.round(t.base * Math.pow(1.6, SAVE.tal[t.k])) }
// 天赋树 → 数据推送（原 renderTalent 往 #talList 塞 DOM 按钮）
function renderTalent () {
  HOST.ui({
    talents: TALENTS.map(t => {
      const cost = talCost(t)
      return { k: t.k, n: t.n, d: t.d, lv: SAVE.tal[t.k], cost, can: SAVE.bank >= cost }
    })
  })
}
// 页面点天赋按钮 → 这里扣费
function buyTalent (k) {
  const t = TALENTS.find(x => x.k === k)
  if (!t) return false
  const cost = talCost(t)
  if (SAVE.bank < cost) return false
  SAVE.bank -= cost
  SAVE.tal[k]++
  persist()
  renderTalent()
  if (DEAD) { DEAD = Object.assign({}, DEAD, { bank: SAVE.bank }); HOST.ui({ dead: DEAD }) }
  hud()
  return true
}

/* ================= 武器系统（掉宝 / 背包 / 技能 / 队友占位） ================= */
let BAG_MAX = 8   // 行李包容量：武器 + 装备混装（健身包扩容道具 +4，上限 20）
function dropWeapon (x, y, force) {
  const pool = Object.keys(WEAPONS).filter(k => k !== P.weapon)
  const kind = force || pool[Math.floor(rnd() * pool.length)]
  const r = rnd(); const rar = r < 0.55 ? 0 : r < 0.82 ? 1 : r < 0.95 ? 2 : 3
  DR.push({ x, y, kind, rar, t: 0, bon: wbon(kind, rar) })   // 稀有度决定属性加成强弱
}
function pickWeapon (d) {   // 拾取 → 行李包（游戏中开包换装）
  if (P.bag.length >= BAG_MAX) { toast('🎒 行李包已满（' + P.bag.length + '/' + BAG_MAX + '）· 开包换装后再拾取'); return }
  DR.splice(DR.indexOf(d), 1)
  SFX.pickup()
  P.bag.push({ type: 'weapon', kind: d.kind, rar: d.rar, bon: d.bon })
  const wp = WEAPONS[d.kind]
  // 武器对比浮字：与当前手持武器加成对比（同词缀比数值，异词缀并列展示），带武器评分
  const dsc = weaponScoreOf(d.bon, d.rar)
  if (P.wb && P.wb.k === d.bon.k) {
    const up = d.bon.v > P.wb.v
    FL.push({ x: P.x, y: P.y - 76, txt: wp.n + ' 评分' + dsc + ' ' + d.bon.txt + (up ? ' ↑ 优于手持' : ' ↓ 弱于手持') + ' ' + fmtV(P.wb.k, P.wb.v), c: up ? '#58C878' : '#E07070', s: 11, t: 0 })
  } else {
    FL.push({ x: P.x, y: P.y - 76, txt: wp.n + ' 评分' + dsc + ' ' + d.bon.txt + '（手持 ' + WEAPONS[P.weapon].n + ' ' + (P.wb ? P.wb.txt : '—') + '）', c: '#B8C0CC', s: 11, t: 0 })
  }
  toast('拾取 <b style="color:' + RAR[d.rar][1] + '">' + RAR[d.rar][0] + ' · ' + wp.n + '</b>（' + d.bon.txt + '）· 左下 🎒 开包换装')
  FX.push({ kind: 'ring', x: d.x, y: d.y, t: 0, life: 0.5, S: 60, c: RAR[d.rar][1] })
}
// 行李包 UI（打开时暂停战斗）：点按背包武器/装备即穿上，换下的回包
function openBag () {
  if (state !== 'play') return
  state = 'bag'
  renderBag()
  HOST.ui({ panel: 'bag' })
}
function closeBag () {
  if (state !== 'bag') return
  state = 'play'
  HOST.ui({ panel: '' })
}
function equipWeaponFromBag (bi) {
  const it = P.bag[bi]
  if (!it) return
  const old = { type: 'weapon', kind: P.weapon, rar: P.wr, bon: P.wb }
  P.weapon = it.kind; P.wr = it.rar; P.wb = it.bon; P.skillCd = 0
  P.bag[bi] = old
  SFX.pickup()
  toast('换装 <b style="color:' + RAR[it.rar][1] + '">' + RAR[it.rar][0] + ' · ' + WEAPONS[it.kind].n + '</b>（' + it.bon.txt + '）· 技能【' + WEAPONS[it.kind].sk.n + '】点技能键施放')
  renderBag()
}
function equipGearFromBag (bi) {
  const entry = P.bag[bi]
  if (!entry || !entry.item) return
  const item = entry.item
  // 传奇规则：同部位（同词缀）唯一——穿上必替换，旧件回包（包满则分解）；弱于已穿也允许换（给出提示）
  const cur = P.eq.find(x => x.k === item.k)      // 每部位至多一件
  if (cur) {
    P.bag.splice(bi, 1)
    P.eq.splice(P.eq.indexOf(cur), 1); P.eq.push(item)
    if (P.bag.length < BAG_MAX) P.bag.push({ type: 'gear', item: cur })
    else { runGain += 2; toast('旧装备无处可放，分解 → ◆2') }
    SFX.pickup()
    const up = item.v > cur.v
    toast((up ? '替换强化 <b style="color:' + item.c + '">' + item.name + '</b>（' + item.txt + ' · 评分 ' + itemScore(cur) + ' → <b>' + itemScore(item) + '</b>）'
      : '<b style="color:#E07070">弱于原件</b>，已换上 <b style="color:' + item.c + '">' + item.name + '</b>（' + item.txt + ' < ' + fmtV(cur.k, cur.v) + ' · 评分 ' + itemScore(cur) + ' → ' + itemScore(item) + '）'))
    P.hp = Math.min(pMaxHp(), P.hp)
    renderBag()
  } else if (P.eq.length < 6) {
    P.bag.splice(bi, 1); P.eq.push(item)
    SFX.pickup()
    toast('穿上 <b style="color:' + item.c + '">' + item.name + '</b>（' + item.txt + ' · 评分 ' + itemScore(item) + '）')
    P.hp = Math.min(pMaxHp(), P.hp)
    renderBag()
  } else toast('装备栏已满（6 件）· 收回一件空位后再穿')
}
// 人形穿装部位表：词缀 → 槽位标签（原位是绝对定位百分比，小程序版改为列表展示，顺序不变）
const DOLL_SLOTS = [
  { k: 'regen',  label: '头' },   // 护齿
  { k: 'luck',   label: '额' },   // 头带
  { k: 'critd',  label: '胸' },   // 背心
  { k: 'spd%',   label: '手' },   // 拳套
  { k: 'range',  label: '握' },   // 握把
  { k: 'hp%',    label: '腕' },   // 护腕
  { k: 'dr',     label: '片' },   // 杠铃片
  { k: 'aspd%',  label: '腰' },   // 腰带
  { k: 'atk%',   label: '腰' },   // 束腰
  { k: 'leech',  label: '腿' },   // 绑带
  { k: 'crit',   label: '踝' },   // 护踝
  { k: 'cry',    label: '膝' }    // 护膝
]
// 点已穿槽 → 收回背包（原来是 renderDoll 里 chip.onclick，小程序改由页面调）
function unequipSlot (k) {
  const it = P.eq.find(x => x.k === k)
  if (!it) return
  if (P.bag.length >= BAG_MAX) { toast('🎒 背包已满，无法收回'); return }
  P.eq.splice(P.eq.indexOf(it), 1)
  P.bag.push({ type: 'gear', item: it })
  P.hp = Math.min(pMaxHp(), P.hp)
  renderBag()
}
// 背包装备面板 → 数据推送（原 renderDoll + updateBagMeta + renderBag 合并）
function renderBag () {
  const wsc = weaponScoreOf(P.wb, P.wr)
  const eqSum = P.eq.reduce((a, it) => a + itemScore(it), 0)
  const slots = DOLL_SLOTS.map(s => {
    const it = P.eq.find(x => x.k === s.k)
    return it
      ? { k: s.k, label: s.label, filled: true, txt: it.txt, score: itemScore(it), color: it.c, name: it.name }
      : { k: s.k, label: s.label, filled: false, txt: '评分 —', score: 0, color: '', name: '' }
  })
  const items = P.bag.map((entry, bi) => {
    if (entry.type === 'weapon') {
      const wp = WEAPONS[entry.kind]
      const sc = weaponScoreOf(entry.bon, entry.rar)
      const cw = weaponScoreOf(P.wb, P.wr)
      const ds = sc - cw
      return {
        i: bi,
        type: 'weapon',
        color: RAR[entry.rar][1],
        name: RAR[entry.rar][0] + ' · ' + wp.n + '（' + wp.cat + '）',
        sub: '加成 ' + entry.bon.txt + ' · 技能【' + wp.sk.n + '】',
        score: sc,
        delta: (ds > 0 ? '+' : '') + ds,
        deltaColor: ds > 0 ? '#58C878' : ds < 0 ? '#E07070' : '#B8C0CC',
        deltaLabel: '手持 ' + cw
      }
    }
    const it = entry.item
    const sc = itemScore(it)
    const cur = P.eq.find(x => x.k === it.k)          // 同部位（同词缀）已穿件：评分差一目了然
    let delta = '', deltaColor = '#B8C0CC', deltaLabel = '该部位空缺，穿上即得分'
    if (cur) {
      const ds = sc - itemScore(cur)
      delta = (ds > 0 ? '+' : '') + ds
      deltaColor = ds > 0 ? '#58C878' : ds < 0 ? '#E07070' : '#B8C0CC'
      deltaLabel = '同部位 ' + itemScore(cur)
    }
    return {
      i: bi, type: 'gear', color: it.c, name: it.name, sub: it.txt,
      score: sc, delta, deltaColor, deltaLabel
    }
  })
  HOST.ui({
    panel: 'bag',
    bag: {
      count: P.bag.length,
      max: BAG_MAX,
      score: wsc + eqSum,
      wsc,
      eqSum,
      ach: !!P.ach,
      bigCnt: Math.min(4, P.bigCnt),
      weaponName: WEAPONS[P.weapon].n,
      weaponCat: WEAPONS[P.weapon].cat,
      weaponTxt: P.wb ? P.wb.txt : '',
      weaponScore: wsc,
      weaponSk: WEAPONS[P.weapon].sk.n,
      weaponColor: RAR[P.wr || 0][1],
      weaponRar: RAR[P.wr || 0][0],
      slots,
      items
    }
  })
}
function spawnAllies () {
  // 多人在线占位：两名模拟会员队友（头像/名牌程序化生成，真实成员同步在 M2 接入）
  const defs = [
    { name: '铁牛', seed: 'al1001', w: 'bro', o: { fat: 0.55, muscle: 0.82, sex: 'm' } },
    { name: '小潔', seed: 'al2002', w: 'band', o: { fat: 0.38, muscle: 0.52, sex: 'f' } }
  ]
  defs.forEach((d, i) => AL.push(Object.assign({
    x: W / 2 + (i ? 64 : -64), y: H / 2 + 46, atkT: 0,
    walkT: 0, moveAmp: 0, face: 1, dustT: 0, swingT: 0, dmg: 6
  }, d)))
}
// 跳跃技能：K / Shift / 屏上按钮；跳距 ← 身体数据（肌肉↑更远，体脂↑更近），空中免疫接触与弹道
function castJump () {
  if (state !== 'play' || P.jumpCd > 0 || P.air > 0 || P.frz > 0) return
  P.jumpCd = 5
  const d = pJumpDist(), dur = 0.42 + d / 900        // 距离越远滞空略长
  const dir = BOT ? botJumpDir() : inputDir()
  const l = Math.hypot(dir.x, dir.y) || 1
  P.air = dur; P.airDur = dur
  P.jvx = dir.x / l * d / dur; P.jvy = dir.y / l * d / dur
  if (l > 0.2 && Math.abs(dir.x) > 0.2) P.face = dir.x > 0 ? 1 : -1
  for (let k = 0; k < 6; k++) PT.push({ x: P.x + (rnd() - 0.5) * 16, y: P.y + 38, vx: (rnd() - 0.5) * 90, vy: -rnd() * 60, t: 0, life: 0.3 + rnd() * 0.2, r: 2.5 + rnd() * 2, c: '#A8A090' })
  SFX.jump()
}
// bot 跳跃方向：被包围时跳向怪最少方向脱困
function botJumpDir () {
  let bx = 0, by = 0
  for (const m of M) {
    const d = dist(m, P) || 1
    if (d < 130) { bx -= (m.x - P.x) / d; by -= (m.y - P.y) / d }
  }
  if (bx || by) { const l = Math.hypot(bx, by); return { x: bx / l, y: by / l } }
  return botDir()
}
// 技能施放（手动）：8 种原型映射 18 件武器；伤害 = pAtk × mul，可暴击
function castSkill () {
  if (state !== 'play' || P.skillCd > 0) return
  const wp = WEAPONS[P.weapon]; if (!wp) return
  P.skillCd = wp.sk.cd
  const mul = wp.sk.mul
  const hitOne = m => hurtMonster(m, pAtk() * mul * (wp.sk.type === 'arc' && P.weapon === 'mace' ? 1.2 : 1), rnd() < pCrit(), P)
  const aoe = (cx, cy, rad) => { for (const m of M.slice()) if (dist(m, { x: cx, y: cy }) < rad + m.r) hitOne(m) }
  const dir = P.face
  const S = wp.sk.type
  SFX.cast()
  if (S === 'arc') {              // 扇形横斩：前方 130° 半径 165
    for (const m of M.slice()) {
      const dx = m.x - P.x, dy = m.y - P.y
      if (dx * dir > 12 || Math.abs(dx) < 50) if (Math.hypot(dx, dy) < 165 + m.r) hitOne(m)
    }
    FX.push({ kind: 'slash', x: P.x + dir * 80, y: P.y, t: 0, life: 0.3, S: 60, dir })
  } else if (S === 'quake') {     // 砸地：周身 155 AOE + 屏震
    aoe(P.x, P.y, 155)
    FX.push({ kind: 'ring', x: P.x, y: P.y, t: 0, life: 0.55, S: 155, c: '#E2A13C' })
    FX.push({ kind: 'ring', x: P.x, y: P.y, t: 0.05, life: 0.5, S: 110, c: '#F0C878' })
    shake = Math.min(10, shake + 7)
    SFX.quake()
    HITSTOP = Math.min(0.12, HITSTOP + 0.07)
  } else if (S === 'dash') {      // 冲刺贯穿：路径矩形伤害
    const ox = P.x
    P.x = Math.max(24, Math.min(W - 24, P.x + dir * 185))
    for (const m of M.slice()) {
      if (Math.abs(m.y - P.y) < 46 && Math.min(ox, P.x) - m.r < m.x && m.x < Math.max(ox, P.x) + m.r) hitOne(m)
    }
    FX.push({ kind: 'slash', x: (ox + P.x) / 2, y: P.y, t: 0, life: 0.28, S: 52, dir })
    PT.push({ x: P.x, y: P.y + 30, vx: -dir * 60, vy: -20, t: 0, life: 0.3, r: 3, c: '#B8C0CC' })
  } else if (S === 'beam') {      // 贯穿光束：直线走廊
    const x2 = P.x + dir * 360
    for (const m of M.slice()) {
      if (Math.abs(m.y - P.y) < 30 && Math.min(P.x, x2) - m.r < m.x && m.x < Math.max(P.x, x2) + m.r) hitOne(m)
    }
    FX.push({ kind: 'beam', x: P.x, y: P.y - 26, x2, y2: P.y - 26, t: 0, life: 0.35, c: '#F0D8A0' })
  } else if (S === 'whirl') {     // 旋棍/回旋：周身 360° 半径 130
    aoe(P.x, P.y, 130)
    FX.push({ kind: 'whirl', x: P.x, y: P.y, t: 0, life: 0.45, S: 130 })
  } else if (S === 'splash') {    // 蛋白溅射：最近怪位置腐蚀 AOE
    let tgt = null, bd = 1e9
    for (const m of M) { const d = dist(m, P); if (d < bd) { bd = d; tgt = m } }
    const px = tgt ? tgt.x : P.x + dir * 90, py = tgt ? tgt.y : P.y
    aoe(px, py, 105)
    FX.push({ kind: 'poison', x: px, y: py, t: 0, life: 1.1, S: 80 })
    FX.push({ kind: 'ring', x: px, y: py, t: 0, life: 0.5, S: 100, c: '#8AC05A' })
  } else if (S === 'hook') {      // 勾拽：最近怪拉到面前重击
    let tgt = null, bd = 300
    for (const m of M) { const d = dist(m, P) - m.r; if (d < bd) { bd = d; tgt = m } }
    if (tgt) {
      tgt.x = P.x + dir * 46; tgt.y = P.y + (rnd() - 0.5) * 16
      hitOne(tgt)
      FX.push({ kind: 'beam', x: P.x, y: P.y - 22, x2: tgt.x, y2: tgt.y - 20, t: 0, life: 0.22, c: '#C8C0A8' })
      FX.push({ kind: 'hit', x: tgt.x, y: tgt.y - tgt.r * 0.3, t: 0, life: 0.5, S: 44 })
    } else { P.skillCd = 0.4 }    // 空放返还大部分冷却
  } else if (S === 'bolt') {      // 三束连击：三方向短走廊
    for (const a of [-0.38, 0, 0.38]) {
      const dx = Math.cos(a) * dir, dy = Math.sin(a), x2 = P.x + dx * 250, y2 = P.y - 24 + dy * 110
      for (const m of M.slice()) {
        if (Math.hypot(m.x - (P.x + dx * 125), m.y - 24 - (P.y + dy * 62)) < 135 + m.r) hitOne(m)
      }
      FX.push({ kind: 'beam', x: P.x, y: P.y - 24, x2, y2, t: 0, life: 0.25, c: '#D8C8F0' })
    }
  }
  P.swingT = 0.30
}

// 首领魔法五系：咏唱结束后结算（d = 施放时与玩家距离）
function bossCast (m, spell, d) {
  const RNG = 260
  if (spell === 'freeze') {          // 冻结：1.2s 锁走位（冰晶浮字 + 音效）
    if (d < RNG) {
      P.frz = 1.2
      floater(P.x, P.y - 46, '被冻结!', '#9AD8F0', 15)
      FX.push({ kind: 'ring', x: P.x, y: P.y, t: 0, life: 0.5, S: 44, c: '#9AD8F0' })
      SFX.freeze()
    }
  } else if (spell === 'slow') {     // 减速：移速减半 4s
    if (d < RNG + 40) {
      P.slowT = 4
      floater(P.x, P.y - 46, '被减速!', '#7FB0D0', 14)
      FX.push({ kind: 'ring', x: P.x, y: P.y, t: 0, life: 0.5, S: 40, c: '#7FB0D0' })
    }
  } else if (spell === 'poison') {   // 放毒：3s 持续掉血（绿色泡泡）
    if (d < RNG - 20) {
      P.poisT = 3
      floater(P.x, P.y - 46, '中毒!', '#8AC05A', 14)
      FX.push({ kind: 'poison', x: P.x, y: P.y + 10, t: 0, life: 1.0, S: 44 })
    }
  } else if (spell === 'empower') {  // 蓄暴：下次接触攻击必暴 ×2.5（自身泛红光）
    m.emp = 1
    FX.push({ kind: 'ring', x: m.x, y: m.y, t: 0, life: 0.55, S: m.r * 2.6, c: '#E05A4E' })
    floater(m.x, m.y - m.r - 26, '蓄暴!', '#E05A4E', 15)
  } else {                           // nova 新星：周身 200 半径群伤 + 屏震
    FX.push({ kind: 'ring', x: m.x, y: m.y, t: 0, life: 0.6, S: 200, c: '#C090E0' })
    FX.push({ kind: 'ring', x: m.x, y: m.y, t: 0.06, life: 0.5, S: 150, c: '#E0B0F0' })
    SFX.quake(); shake = Math.min(10, shake + 6)
    HITSTOP = Math.min(0.1, HITSTOP + 0.04)
    if (d < 200 + P.r) hurtPlayer(m.atk * 1.8, '新星')
  }
}

/* ================= 更新 ================= */
function update (dt) {
  if (state !== 'play') return
  SIMT += dt
  const t = Date.now() / 1000
  // 跳跃 / 控制状态计时
  P.jumpCd = Math.max(0, P.jumpCd - dt)
  P.frz = Math.max(0, P.frz - dt); P.slowT = Math.max(0, P.slowT - dt)
  if (P.poisT > 0) {
    P.poisT -= dt
    P.hp -= pMaxHp() * 0.014 * dt                    // 中毒：持续掉血
    if (rnd() < dt * 6) PT.push({ x: P.x + (rnd() - 0.5) * 22, y: P.y + (rnd() - 0.5) * 40, vx: 0, vy: -30, t: 0, life: 0.5, r: 3, c: '#8AC05A' })
    if (P.hp <= 0) die()
  }
  // 玩家移动（冻结时锁走位；空中沿跳跃轨迹位移，免疫接触/弹道）
  const dir = P.frz > 0 ? { x: 0, y: 0 } : inputDir()
  if (P.air > 0) {
    P.air -= dt
    P.x = Math.max(20, Math.min(W - 20, P.x + P.jvx * dt))
    P.y = Math.max(70, Math.min(H - 20, P.y + P.jvy * dt))
    if (P.air <= 0) for (let k = 0; k < 5; k++) PT.push({ x: P.x + (rnd() - 0.5) * 20, y: P.y + 38, vx: (rnd() - 0.5) * 70, vy: -rnd() * 40, t: 0, life: 0.28, r: 2.4, c: '#989080' })
  } else {
    const sm = P.slowT > 0 ? 0.5 : 1                  // 减速：移速减半
    P.x = Math.max(20, Math.min(W - 20, P.x + dir.x * pSpd() * sm * dt))
    P.y = Math.max(70, Math.min(H - 20, P.y + dir.y * pSpd() * sm * dt))
    // 行走步态：相位随移速推进，步幅平滑过渡；移动时脚下扬尘
    const moving = (dir.x !== 0 || dir.y !== 0) ? 1 : 0
    P.moveAmp += (moving - P.moveAmp) * Math.min(1, dt * 12)
    if (moving) {
      P.walkT = (P.walkT + dt * pSpd() / 70) % 1
      if (Math.abs(dir.x) > 0.2) P.face = dir.x > 0 ? 1 : -1
      P.dustT -= dt
      if (P.dustT <= 0) {
        P.dustT = 0.18
        PT.push({ x: P.x - dir.x * 8 + (rnd() - 0.5) * 8, y: P.y + 38, vx: (rnd() - 0.5) * 26 - dir.x * 12, vy: -10 - rnd() * 10, t: 0, life: 0.35 + rnd() * 0.2, r: 2.5 + rnd() * 2, c: '#9A9282' })
      }
    }
  }
  if (P.regen > 0) P.hp = Math.min(pMaxHp(), P.hp + pMaxHp() * P.regen * dt)
  // 自动攻击
  P.atkT -= dt
  P.invT = Math.max(0, P.invT - dt)
  P.hurtT = Math.max(0, P.hurtT - dt)
  P.swingT = Math.max(0, P.swingT - dt)
  if (P.atkT <= 0) {
    const RW = RANGED[P.weapon]
    let best = null, bd = pRange() + (RW ? 75 : 0)   // 远程武器攻击距离更远
    for (const m of M) { const d = dist(m, P) - m.r; if (d < bd) { bd = d; best = m } }
    if (best) {
      P.atkT = pAtkCd()
      P.swingT = 0.30                                  // 挥击动作相位窗口
      P.face = best.x >= P.x ? 1 : -1                  // 出手朝向目标
      const crit = rnd() < pCrit()
      if (RW) {
        // 远程武器：发射弹道，弹着点结算伤害
        const d = dist(best, P) || 1
        PB.push({
          x: P.x, y: P.y - 24,
          vx: (best.x - P.x) / d * RW.spd, vy: (best.y - 20 - (P.y - 24)) / d * RW.spd,
          dmg: pAtk() * (crit ? pCritD() : 1), crit, len: RW.len, c: RW.c, k: P.weapon, t: 0
        })
        SFX.shoot()
      } else {
        hurtMonster(best, pAtk() * (crit ? pCritD() : 1), crit, P)
        FX.push({ kind: 'slash', x: best.x, y: best.y, t: 0, life: 0.26, S: 30, dir: best.x >= P.x ? 1 : -1 })
        SFX.swing()
      }
    }
  }
  // 玩家/队友弹道：飞行、命中怪物结算（可暴击，弹着点触发打击感与音效）
  for (let i = PB.length - 1; i >= 0; i--) {
    const b = PB[i]; b.t += dt
    b.x += b.vx * dt; b.y += b.vy * dt
    if (b.t > 1.4 || b.x < 0 || b.x > W || b.y < 40 || b.y > H) { PB.splice(i, 1); continue }
    for (const m of M) {
      if (dist(b, m) < m.r + 8) {
        hurtMonster(m, b.dmg, b.crit, { x: b.x - b.vx * 0.02, y: b.y - b.vy * 0.02 })
        if (b.k === 'shaker') FX.push({ kind: 'poison', x: b.x, y: b.y, t: 0, life: 0.6, S: 24 })
        PB.splice(i, 1)
        break
      }
    }
  }
  // 武器技能（J 键 / 按钮，冷却内无效）与跳跃（K / Shift / 按钮）
  P.skillCd = Math.max(0, P.skillCd - dt)
  if (keys['j'] || keys['e'] || keys[' ']) castSkill()
  if (keys['k'] || keys['shift']) castJump()
  if (BOT) { // bot：≥3 只怪逼近时自动跳跃脱困
    let near = 0
    for (const m of M) if (dist(m, P) < 100) near++
    if (near >= 3 && P.jumpCd <= 0) castJump()
  }
  // 武器掉落：触碰拾取
  for (let i = DR.length - 1; i >= 0; i--) {
    const d = DR[i]; d.t += dt
    if (dist(d, P) < 26) d.bagexp ? pickBagExp(d) : pickWeapon(d)
  }
  // 队友（多人在线占位）：跟随玩家阵位，自动攻击近身怪
  for (let i = 0; i < AL.length; i++) {
    const a = AL[i]
    const tx = P.x + (i % 2 ? 66 : -66), ty = P.y + 44
    const dx = tx - a.x, dy = ty - a.y, dd = Math.hypot(dx, dy)
    if (dd > 14) {
      const sp = Math.min(165, dd * 3)
      a.x += dx / dd * sp * dt; a.y += dy / dd * sp * dt
      if (Math.abs(dx) > 4) a.face = dx > 0 ? 1 : -1
      a.walkT = (a.walkT + dt * sp / 70) % 1
      a.moveAmp += (1 - a.moveAmp) * Math.min(1, dt * 12)
      a.dustT -= dt
      if (a.dustT <= 0) { a.dustT = 0.24; PT.push({ x: a.x, y: a.y + 38, vx: (rnd() - 0.5) * 20, vy: -8, t: 0, life: 0.3, r: 2.2, c: '#8A8578' }) }
    } else a.moveAmp += (0 - a.moveAmp) * Math.min(1, dt * 12)
    a.atkT -= dt; a.swingT = Math.max(0, (a.swingT || 0) - dt)
    if (a.atkT <= 0) {
      let best = null, bd = 150
      for (const m of M) { const d = dist(m, a) - m.r; if (d < bd) { bd = d; best = m } }
      if (best) {
        a.atkT = 0.8; a.swingT = 0.30; a.face = best.x >= a.x ? 1 : -1
        const arw = RANGED[a.w]
        if (arw) {
          const d = dist(best, a) || 1
          PB.push({
            x: a.x, y: a.y - 22,
            vx: (best.x - a.x) / d * arw.spd, vy: (best.y - 20 - (a.y - 22)) / d * arw.spd,
            dmg: a.dmg, crit: false, len: arw.len, c: arw.c, k: a.w, t: 0
          })
        } else {
          hurtMonster(best, a.dmg, false, a)
        }
        FX.push({ kind: 'hit', x: best.x, y: best.y - best.r * 0.3, t: 0, life: 0.4, S: 20 })
      }
    }
  }
  // 怪物
  for (const m of M) {
    m.flash = Math.max(0, m.flash - dt)
    m.squash = Math.max(0, m.squash - dt)
    m.atkT -= dt; m.thornT -= dt
    m.haste = Math.max(0, m.haste - dt)
    if (m.sp.regen) { m.regenT += dt; if (m.regenT > 2) { m.regenT = 0; m.hp = Math.min(m.maxHp, m.hp + m.maxHp * m.sp.regen) } }
    const d = dist(m, P)
    // 怪物技能：可动小怪（非首领）低几率施放（加速/跳跃/突进），前奏 0.55s（黄圈+感叹号）
    if (!m.sp.immobile && !m.boss && !m.cast && m.jt <= 0 && m.dashT <= 0) {
      m.skillT -= dt
      if (m.skillT <= 0) {
        m.skillT = 7 + rnd() * 6
        if (rnd() < 0.5) {
          m.cast = { type: ['haste', 'jump', 'dash'][Math.floor(rnd() * 3)], t: 0.55 }
          floater(m.x, m.y - m.r - 16, '!', '#F0C040', 16)
          SFX.chant()
        }
      }
    }
    if (m.cast) {
      m.cast.t -= dt
      if (m.cast.t <= 0) {
        const ty = m.cast.type
        m.cast = null
        if (ty === 'haste') { m.haste = 3.0; FX.push({ kind: 'ring', x: m.x, y: m.y, t: 0, life: 0.4, S: m.r * 2.2, c: '#F0C040' }); floater(m.x, m.y - m.r - 14, '加速!', '#F0C040', 13) }
        else if (ty === 'jump') { // 扑跳：0.5s 弧线跃向玩家当前位置
          m.jt = 0.5; m.jx0 = m.x; m.jy0 = m.y; m.jx1 = P.x; m.jy1 = P.y
          SFX.jump()
        } else {                  // 突进：0.28s 高速冲向玩家
          const dd = dist(m, P) || 1
          m.dashT = 0.28; m.dvx = (P.x - m.x) / dd * m.spd * 4.2; m.dvy = (P.y - m.y) / dd * m.spd * 4.2
          SFX.dash()
        }
      }
    }
    // 幽灵会员：定时「消散→在玩家身侧重聚」，躲不掉也追不上，压迫感来自位置不可预测
    if (m.ghost) {
      m.blinkT -= dt
      if (m.blinkT <= 0 && d > 110) {
        m.blinkT = 4.2 + rnd() * 2.2
        FX.push({ kind: 'ring', x: m.x, y: m.y, t: 0, life: 0.4, S: m.r * 2.2, c: '#B078F0' })
        const a = rnd() * Math.PI * 2, rr = 120 + rnd() * 70
        m.x = Math.max(30, Math.min(W - 30, P.x + Math.cos(a) * rr))
        m.y = Math.max(70, Math.min(H - 30, P.y + Math.sin(a) * rr))
        FX.push({ kind: 'ring', x: m.x, y: m.y, t: 0, life: 0.4, S: m.r * 2.2, c: '#B078F0' })
        SFX.dash()
      }
    }
    // 位移：跳跃弧线 > 突进直线 > 常规追踪（加速时 1.8 倍速）
    if (m.jt > 0) {
      m.jt -= dt
      const p = Math.max(0, 1 - m.jt / 0.5)
      m.x = m.jx0 + (m.jx1 - m.jx0) * p
      m.y = m.jy0 + (m.jy1 - m.jy0) * p
      m.walkT += dt * 6
      if (m.jt <= 0) for (let k = 0; k < 4; k++) PT.push({ x: m.x + (rnd() - 0.5) * m.r, y: m.y + m.r * 0.9, vx: (rnd() - 0.5) * 80, vy: -rnd() * 50, t: 0, life: 0.3, r: 2.5, c: '#857E70' })
    } else if (m.dashT > 0) {
      m.dashT -= dt
      m.x = Math.max(16, Math.min(W - 16, m.x + m.dvx * dt))
      m.y = Math.max(56, Math.min(H - 16, m.y + m.dvy * dt))
      PT.push({ x: m.x, y: m.y + m.r * 0.8, vx: -m.dvx * 0.1, vy: -10, t: 0, life: 0.25, r: 2.5, c: '#B0A890' })
      m.walkT += dt * 8
    } else if (!m.sp.immobile && !m.cast && d > m.r + P.r - 4) {
      const es = m.spd * (m.haste > 0 ? 1.8 : 1)
      const vx = (P.x - m.x) / d * es * dt, vy = (P.y - m.y) / d * es * dt
      m.x += vx; m.y += vy
      // 行走摇摆：大体型/慢速怪摇摆更沉；移动时脚下扬尘
      m.walkT += dt * (1.2 + m.spd / 14)
      m.dustT -= dt
      if (m.dustT <= 0 && m.spd > 30) {
        m.dustT = 0.24
        PT.push({ x: m.x + (rnd() - 0.5) * m.r * 1.2, y: m.y + m.r * 0.9, vx: (rnd() - 0.5) * 22, vy: -8 - rnd() * 8, t: 0, life: 0.3 + rnd() * 0.2, r: 2 + rnd() * 1.8, c: '#857E70' })
      }
    }
    if (m.sp.ranged) {
      m.shootT -= dt
      if (m.shootT <= 0 && d < 420) { m.shootT = 2.2; const a = Math.atan2(P.y - m.y, P.x - m.x); E.push({ x: m.x, y: m.y, vx: Math.cos(a) * 230, vy: Math.sin(a) * 230, dmg: m.atk, t: 0 }) }
    }
    // 首领魔法：咏唱 0.8s（紫魔法阵）→ 五系法术（冻结/减速/放毒/蓄暴/新星群伤）
    if (m.boss) {
      if (!m.cast) {
        m.castT -= dt
        if (m.castT <= 0) {
          m.castT = 7 + rnd() * 4
          const spell = ['freeze', 'slow', 'poison', 'empower', 'nova'][Math.floor(rnd() * 5)]
          m.cast = { type: spell, t: 0.8, boss: true }
          floater(m.x, m.y - m.r - 30, '✦ 蓄力…', '#C090E0', 15)
          SFX.chant()
        }
      } else if (m.cast.boss) {
        m.cast.t -= dt
        if (m.cast.t <= 0) {
          const spell = m.cast.type; m.cast = null
          bossCast(m, spell, d)
        }
      }
    }
    // 接触伤害：玩家空中免疫；突进中 ×1.4；蓄暴后下次 ×2.5
    if (d < m.r + P.r + 2 && m.atkT <= 0 && P.air <= 0) {
      m.atkT = 1.2
      const em = m.dashT > 0 ? 1.4 : 1
      const crit = m.emp > 0
      if (crit) m.emp = 0
      hurtPlayer(m.atk * em * (crit ? 2.5 : 1), crit ? '暴击' : '接触')
    }
  }
  // 尸体倒下动作：旋转倾倒 + 下沉淡出（非交互）
  for (let i = CORPSES.length - 1; i >= 0; i--) { CORPSES[i].t += dt; if (CORPSES[i].t > 1.1) CORPSES.splice(i, 1) }
  // 怪物分离
  for (let i = 0; i < M.length; i++) for (let j = i + 1; j < M.length; j++) {
    const a = M[i], b = M[j], d = dist(a, b), min = a.r + b.r
    if (d > 0 && d < min) { const push = (min - d) / 2, ux = (a.x - b.x) / d, uy = (a.y - b.y) / d; a.x += ux * push; a.y += uy * push; b.x -= ux * push; b.y -= uy * push }
  }
  // 弹道
  for (let i = E.length - 1; i >= 0; i--) {
    const e = E[i]; e.x += e.vx * dt; e.y += e.vy * dt; e.t += dt
    if (e.t > 3 || e.x < 0 || e.x > W || e.y < 0 || e.y > H) { E.splice(i, 1); continue }
    if (P.air <= 0 && dist(e, P) < P.r + 6) { hurtPlayer(e.dmg, '毒弹'); FX.push({ kind: 'poison', x: e.x, y: e.y, t: 0, life: 0.9, S: 26 }); E.splice(i, 1) }
  }
  // 特效 / 漂字 / 粒子（特效各自带 life）
  for (let i = FX.length - 1; i >= 0; i--) { FX[i].t += dt; if (FX[i].t > (FX[i].life || 0.3)) FX.splice(i, 1) }
  for (let i = FL.length - 1; i >= 0; i--) { FL[i].t += dt; FL[i].y -= 26 * dt; if (FL[i].t > 0.9) FL.splice(i, 1) }
  for (let i = PT.length - 1; i >= 0; i--) { const p = PT[i]; p.t += dt; p.x += p.vx * dt; p.y += p.vy * dt; if (p.t > p.life) PT.splice(i, 1) }
  shake = Math.max(0, shake - dt * 22)
  // 过关判定
  if (!cleared && M.length === 0) {
    cleared = true
    runGain += floor
    toast('第 ' + floor + ' 层肃清 ◆+' + floor + ' · 传送门已开启')
    portal = { x: W / 2 + (rnd() - 0.5) * (W - 200), y: H / 2 + (rnd() - 0.5) * (H - 220) }
  }
  if (portal && dist(P, portal) < 34) { paceLog('clear', 'gain=' + Math.floor(runGain)); portal = null; nextFloor() }
  if (BOT && FLOORS && floor > FLOORS) { paceLog('GOAL-REACHED'); state = 'dead' }
}

/* ================= 渲染 ================= */
function render () {
  const t = Date.now() / 1000
  ctx.save()
  if (shake > 0) ctx.translate((rnd() - 0.5) * shake, (rnd() - 0.5) * shake)
  // 背景：层区场景（每层轮换四类主题，首领层 = 应激雷场）
  const SCENE_KINDS = ['stone', 'metabolic', 'recovery', 'stress']
  const sk = floor % 5 === 0 ? 'stress' : SCENE_KINDS[(floor - 1) % 4]
  scene(ctx, W, H, t, sk)
  if (isLight) { ctx.fillStyle = 'rgba(242,240,234,0.30)'; ctx.fillRect(0, 0, W, H) }
  ctx.fillStyle = isLight ? 'rgba(60,55,40,0.10)' : 'rgba(255,255,255,0.05)'
  ctx.font = '700 120px sans-serif'; ctx.textAlign = 'center'
  ctx.fillText(String(floor), W / 2, H / 2 + 40)

  // 传送门
  if (portal) {
    const pu = 1 + Math.sin(t * 5) * 0.08
    ctx.save(); ctx.translate(portal.x, portal.y)
    for (let i = 0; i < 2; i++) {
      ctx.beginPath(); ctx.arc(0, 0, (26 - i * 8) * pu, t * (i ? -2.4 : 2.4), t * (i ? -2.4 : 2.4) + Math.PI * 1.4)
      ctx.strokeStyle = i ? 'rgba(226,161,60,0.9)' : 'rgba(120,190,240,0.7)'; ctx.lineWidth = 3 - i; ctx.stroke()
    }
    ctx.restore()
    ctx.fillStyle = 'rgba(226,161,60,0.85)'; ctx.font = '12px sans-serif'
    ctx.fillText('下一层 ▼', portal.x, portal.y - 38)
  }
  // 粒子
  for (const p of PT) { ctx.globalAlpha = 1 - p.t / p.life; ctx.fillStyle = p.c; ctx.fillRect(p.x - p.r / 2, p.y - p.r / 2, p.r, p.r) }
  ctx.globalAlpha = 1
  // 实体（按 y 排序）；尸体垫底（倒下动作：0.45s 倾倒 90° + 下沉淡出）
  for (const c of CORPSES) {
    const p = Math.min(1, c.t / 0.45), fade = Math.max(0, 1 - Math.max(0, c.t - 0.45) / 0.65)
    ctx.save()
    ctx.translate(c.x, c.y + c.r * 1.05 + p * c.r * 0.35)
    ctx.rotate(c.dir * p * Math.PI / 2)                 // 朝击杀方向倾倒
    ctx.globalAlpha = fade * 0.9
    if (c.ghost) hero(ctx, 0, -c.r * 0.55, c.r * 2.9, 0, { fat: c.gfat || 0.3, muscle: c.gmus || 0.5, sex: c.gsex || 'm' })
    else FAM[c.fam][1](ctx, 0, -c.r * 1.05, c.r * 2.2, 0, {})
    ctx.restore()
    ctx.globalAlpha = 1
  }
  // 幽灵会员：英雄体态离屏渲染 → source-atop 整体染紫 → 半透明回贴（hero 内部会重置 globalAlpha，直接外层设透明度无效）
  // 小程序低版本基础库没有 createOffscreenCanvas 时 GHOST_CV 为 null，drawGhost 会退化成直接画人形
  const GHOST_HW = 150, GHOST_HH = 170
  const GHOST_CV = HOST.offscreen(GHOST_HW, GHOST_HH)
  const GHOST_CTX = GHOST_CV ? GHOST_CV.getContext('2d') : null
  function drawGhost (ctx, m, t) {
    const bob = Math.sin(t * 1.9 + m.walkT) * 3
    shadow(ctx, m.x, m.y + m.r * 0.95, m.r * 0.85, 0.10)
    const g = ctx.createRadialGradient(m.x, m.y, m.r * 0.3, m.x, m.y, m.r * 2.1)
    g.addColorStop(0, 'rgba(176,120,240,0.42)')
    g.addColorStop(1, 'rgba(176,120,240,0)')
    ctx.save(); ctx.globalAlpha = 0.55 + Math.sin(t * 3) * 0.12
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(m.x, m.y, m.r * 2.1, 0, 7); ctx.fill()
    ctx.restore()
    // 离屏画英雄 → 染成幽紫
    const GH = Math.max(64, m.r * 3.4)          // 幽灵按真人体格画（比碰撞半径大，人形观感）
    if (GHOST_CTX && GHOST_CV) {
      const c = GHOST_CTX
      c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, GHOST_HW, GHOST_HH)
      hero(c, GHOST_HW / 2, GHOST_HH / 2 - GH * 0.42, GH, t, {
        fat: m.gfat, muscle: m.gmus, sex: m.gsex,
        step: (m.walkT % (Math.PI * 2)) / (Math.PI * 2), moveAmp: 0.6, face: P.x >= m.x ? 1 : -1
      })
      c.globalCompositeOperation = 'source-atop'
      c.fillStyle = 'rgba(140,90,220,0.5)'
      c.fillRect(0, 0, GHOST_HW, GHOST_HH)
      c.globalCompositeOperation = 'source-over'
      ctx.save()
      ctx.globalAlpha = 0.68 + Math.sin(t * 2.4 + m.walkT) * 0.07
      ctx.drawImage(GHOST_CV, Math.round(m.x - GHOST_HW / 2), Math.round(m.y - GHOST_HH / 2 + bob))
      ctx.restore()
    } else {
      // 降级：没有离屏 canvas 就直画人形，用透明度表达"幽灵"
      ctx.save()
      ctx.globalAlpha = 0.6 + Math.sin(t * 2.4 + m.walkT) * 0.07
      hero(ctx, m.x, m.y + bob, GH, t, {
        fat: m.gfat, muscle: m.gmus, sex: m.gsex,
        step: (m.walkT % (Math.PI * 2)) / (Math.PI * 2), moveAmp: 0.6, face: P.x >= m.x ? 1 : -1
      })
      ctx.restore()
    }
    if (m.flash > 0) { ctx.globalAlpha = 0.35; ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(m.x, m.y, m.r, 0, 7); ctx.fill(); ctx.globalAlpha = 1 }
    nameTag(ctx, m.x, m.y - m.r * 1.95, 7.8, m.mname, { seed: m.mseed, tag: String(m.mscore) + ' 分', tagColor: '#B078F0' })
    const bw = m.r * 1.7, hpf = Math.max(0, m.hp / m.maxHp)
    if (hpf < 1) {
      ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.fillRect(m.x - bw / 2, m.y - m.r * 1.35, bw, 3.5)
      ctx.fillStyle = '#B078F0'; ctx.fillRect(m.x - bw / 2, m.y - m.r * 1.35, bw * hpf, 3.5)
    }
  }
  const ents = M.slice(); ents.sort((a, b) => a.y - b.y)
  for (const m of ents) {
    if (m.ghost) { drawGhost(ctx, m, t); continue }
    const f = FAM[m.fam]
    if (m.boss) aura(ctx, m.x, m.y + m.r * 0.9, m.r * 1.25, t)
    // 行走细节：以脚底为锚点——左右摇摆（waddle）+ 呼吸挤压 + 面向玩家翻转 + 受击挤压；跳跃时整体抬升
    const mv = !m.sp.immobile && m.spd > 5
    const wob = mv ? Math.sin(m.walkT) : 0
    const sq = (m.squash || 0) / 0.16          // 受击挤压 0→1 衰减
    const lift = m.jt > 0 ? Math.sin(Math.PI * (1 - m.jt / 0.5)) * m.r * 2.4 : 0
    shadow(ctx, m.x, m.y + m.r * 0.95, m.r * (1.05 - lift / (m.r * 8)), 0.22 - lift / (m.r * 30))
    ctx.save()
    ctx.translate(m.x, m.y + m.r * 1.05 - lift)
    ctx.rotate(wob * 0.06)
    ctx.scale((P.x >= m.x ? 1 : -1) * (1 - wob * 0.04) * (1 + sq * 0.10), (1 + wob * 0.045) * (1 - sq * 0.08))
    if (m.flash > 0) ctx.globalAlpha = 0.55 + Math.sin(t * 60) * 0.25
    f[1](ctx, 0, -m.r * 1.05, m.r * 2.2, t, m.enraged ? { rage: true } : {})
    ctx.restore()
    ctx.globalAlpha = 1
    // 施法前奏：小怪黄环脉冲，首领紫魔法阵（旋转双环 + 符文点）
    if (m.cast) {
      const cw = m.cast.t / (m.cast.boss ? 0.8 : 0.55)
      if (m.cast.boss) {
        const rr = m.r * 1.8
        ctx.save(); ctx.translate(m.x, m.y + m.r * 0.8)
        ctx.globalAlpha = 0.75; ctx.lineWidth = 2.5
        ctx.strokeStyle = '#C090E0'
        ctx.beginPath(); ctx.arc(0, 0, rr * (0.7 + cw * 0.3), t * 3, t * 3 + Math.PI * 1.7); ctx.stroke()
        ctx.strokeStyle = '#E0B0F0'
        ctx.beginPath(); ctx.arc(0, 0, rr * 0.62, -t * 4.4, -t * 4.4 + Math.PI * 1.3); ctx.stroke()
        ctx.fillStyle = '#E0C8F0'
        for (let k = 0; k < 6; k++) { const a = t * 2.2 + k * Math.PI / 3; ctx.fillRect(Math.cos(a) * rr * 0.85 - 1.5, Math.sin(a) * rr * 0.5 - 1.5, 3, 3) }
        ctx.restore(); ctx.globalAlpha = 1
      } else {
        ctx.globalAlpha = 0.6 + Math.sin(t * 18) * 0.25
        ctx.strokeStyle = '#F0C040'; ctx.lineWidth = 2
        ctx.beginPath(); ctx.arc(m.x, m.y + m.r * 0.8, m.r * 1.5, 0, 7); ctx.stroke()
        ctx.globalAlpha = 1
      }
    }
    // 蓄暴：自身红光环
    if (m.emp > 0) { ctx.globalAlpha = 0.4 + Math.sin(t * 10) * 0.2; ctx.strokeStyle = '#E05A4E'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(m.x, m.y, m.r * 1.3, 0, 7); ctx.stroke(); ctx.globalAlpha = 1 }
    if (m.flash > 0) { ctx.globalAlpha = 0.4; ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(m.x, m.y, m.r, 0, 7); ctx.fill(); ctx.globalAlpha = 1 }
    if (m.boss) crown(ctx, m.x, m.y - m.r * 1.45, m.r * 0.9, m.r * 0.4, '#E2BA5C')
    // 镜像 Boss 名牌：真实会员名 + 实时综合分（← leaderboard，可与小程序排行榜对上号）
    if (m.boss && m.mname) nameTag(ctx, m.x, m.y - m.r * 2.05, 8.5, m.mname, { seed: m.mseed, tag: String(m.mscore) + ' 分', tagColor: '#E2A13C' })
    // 血条
    const bw = m.r * 2, hpf = Math.max(0, m.hp / m.maxHp)
    if (hpf < 1) {
      ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.fillRect(m.x - bw / 2, m.y - m.r * 1.7, bw, 4)
      ctx.fillStyle = m.boss ? '#F0B840' : '#E05A4E'; ctx.fillRect(m.x - bw / 2, m.y - m.r * 1.7, bw * hpf, 4)
    }
  }
  // 弹道（毒弹：素材库蛋白弹道函数，绿色配毒液语义）
  for (const e of E) fxBolt(ctx, e.x, e.y, 18, t, { one: 0.16, col: ['rgba(138,192,90,', 'rgba(170,220,110,'] })
  // 我方远程弹道（弓箭/钢索镖/蛋白液弹：白热弹头 + 拖尾）
  for (const b of PB) {
    const a = Math.atan2(b.vy, b.vx)
    ctx.save(); ctx.translate(b.x, b.y); ctx.rotate(a)
    // 拖尾
    const tg = ctx.createLinearGradient(-b.len * 2.4, 0, 0, 0)
    tg.addColorStop(0, 'rgba(255,255,255,0)'); tg.addColorStop(1, b.c[0])
    ctx.fillStyle = tg
    ctx.fillRect(-b.len * 2.4, -2.5, b.len * 2.4, 5)
    // 弹头（沿弹道方向的小梭形）
    poly(ctx, [[b.len * 0.6, 0], [-b.len * 0.4, -3.4], [-b.len * 0.4, 3.4]], b.c[1], 'rgba(40,44,50,0.5)', 1)
    ctx.restore()
  }
  // 玩家（体态 + 持械 + 攻击挥动相位）；跳跃整体抬升（影子留地缩小），死亡倒下旋转
  const plift = P.air > 0 ? Math.sin(Math.PI * (1 - P.air / P.airDur)) * 54 : 0
  shadow(ctx, P.x, P.y + 40, 30 * (1 - plift / 110), 0.25 * (1 - plift / 140))
  ctx.save()
  ctx.translate(0, -plift)
  if (P.hurtT > 0) { ctx.globalAlpha = 0.5 + Math.sin(t * 50) * 0.3 }
  if (state === 'dying') {
    // 倒下动作：绕脚底旋转 90°（朝最后面向方向），尾段淡出
    const fp = 1 - P.dieT / 0.9
    ctx.translate(P.x, P.y + 40)
    ctx.rotate(P.face * Math.min(1, fp * 1.6) * Math.PI / 2)
    ctx.translate(-P.x, -P.y - 40)
    ctx.globalAlpha = fp < 0.7 ? 1 : Math.max(0.35, 1 - (fp - 0.7) / 0.3 * 0.6)
  }
  const ho = Object.assign({}, HEROES[heroIdx].o, BODY)
  ho.step = P.walkT; ho.moveAmp = P.moveAmp; ho.face = P.face
  if (P.weapon) { ho.weapon = P.weapon; ho.weaponLen = 0.55 }
  if (P.swingT > 0) ho.atk = 1 - P.swingT / 0.30
  hero(ctx, P.x, P.y, 78, t, ho)
  ctx.restore()
  ctx.globalAlpha = 1
  // 控制状态着色：冻结蓝 / 减速蓝滴 / 中毒绿雾
  if (P.frz > 0) { ctx.globalAlpha = 0.30; ell(ctx, P.x, P.y, 26, 34, '#9AD8F0'); ctx.globalAlpha = 1 }
  else if (P.slowT > 0) { ctx.globalAlpha = 0.18; ell(ctx, P.x, P.y, 24, 32, '#7FB0D0'); ctx.globalAlpha = 1 }
  else if (P.poisT > 0) { ctx.globalAlpha = 0.18; ell(ctx, P.x, P.y, 24, 32, '#8AC05A'); ctx.globalAlpha = 1 }
  // 队友（多人在线占位）：同款渲染 + 会员名牌
  for (const a of AL) {
    shadow(ctx, a.x, a.y + 40, 28, 0.22)
    const ao = Object.assign({ step: a.walkT, moveAmp: a.moveAmp, face: a.face, weapon: a.w, weaponLen: 0.55 }, a.o)
    if (a.swingT > 0) ao.atk = 1 - a.swingT / 0.30
    hero(ctx, a.x, a.y, 74, t, ao)
    nameTag(ctx, a.x, a.y - 62, 8.5, a.name, { seed: a.seed, tag: '队友', tagColor: '#7FC8F0' })
  }
  // 会员名牌（玩家）
  nameTag(ctx, P.x, P.y - 62, 9.5, PNAME, { seed: PSEED })
  // 武器掉落（稀有度光环 + 悬浮武器 + 名签）；健身包扩容道具（金色光柱 + 包体）
  for (const d of DR) {
    const bob = Math.sin(t * 3 + d.x * 0.1) * 4
    const yy = d.y + bob
    ctx.globalAlpha = 0.35 + Math.sin(t * 4) * 0.15
    const g = ctx.createRadialGradient(d.x, yy, 4, d.x, yy, 30)
    if (d.bagexp) {
      // 健身包/大背包：光柱 + 程序化包体（圆角包身 + 背带 + 提手 + 拉链）；大背包紫色、更大
      const bc = d.big ? '#B078F0' : '#F0B840'                 // 主题色（光柱/名签/描边）
      const bw = d.big ? 17 : 13, bh = d.big ? 26 : 20          // 包体宽高
      const bmx = d.big ? 9 : 7                                 // 提手半径
      g.addColorStop(0, d.big ? 'rgba(176,120,240,0.9)' : 'rgba(240,184,64,0.9)'); g.addColorStop(1, 'rgba(0,0,0,0)')
      ell(ctx, d.x, yy, 30, 30, g)
      ctx.globalAlpha = 1
      ctx.save(); ctx.globalAlpha = 0.5
      const lg = ctx.createLinearGradient(d.x, yy - 60, d.x, yy)
      lg.addColorStop(0, 'rgba(0,0,0,0)'); lg.addColorStop(1, d.big ? 'rgba(176,120,240,0.55)' : 'rgba(240,184,64,0.55)')
      ctx.fillStyle = lg; ctx.fillRect(d.x - bw * 0.7, yy - 60, bw * 1.4, 60)
      ctx.restore()
      shadow(ctx, d.x, d.y + 22, 14, 0.2)
      // 包体
      ctx.fillStyle = d.big ? '#8C5CB8' : '#C89A3C'; ctx.beginPath()
      ctx.roundRect ? ctx.roundRect(d.x - bw, yy - bh * 0.5, bw * 2, bh, 6) : ctx.rect(d.x - bw, yy - bh * 0.5, bw * 2, bh)
      ctx.fill()
      ctx.fillStyle = d.big ? '#74499C' : '#A87C28'; ctx.fillRect(d.x - bw, yy + bh * 0.1, bw * 2, 4)
      ctx.strokeStyle = d.big ? '#5C3A80' : '#8A6420'; ctx.lineWidth = 2
      ctx.beginPath(); ctx.arc(d.x, yy - bh * 0.5, bmx, Math.PI, 0); ctx.stroke()             // 提手
      ctx.beginPath(); ctx.moveTo(d.x - bw * 0.77, yy - bh * 0.4); ctx.quadraticCurveTo(d.x - bw * 1.25, yy + bh * 0.1, d.x - bw * 0.9, yy + bh * 0.5); ctx.stroke()  // 背带
      ctx.fillStyle = d.big ? '#E2CCF8' : '#F0D8A0'; ctx.fillRect(d.x - 2, yy - bh * 0.5 - 1, 4, 3)   // 拉链扣
      if (d.big) {  // 大背包高亮描边
        ctx.strokeStyle = '#B078F0'; ctx.lineWidth = 1.5
        ctx.beginPath()
        ctx.roundRect ? ctx.roundRect(d.x - bw, yy - bh * 0.5, bw * 2, bh, 6) : ctx.rect(d.x - bw, yy - bh * 0.5, bw * 2, bh)
        ctx.stroke()
      }
      ctx.font = '600 10px sans-serif'; ctx.textAlign = 'center'
      ctx.fillStyle = 'rgba(14,16,22,0.72)'
      ctx.fillRect(d.x - 33, yy - 40, 66, 15)
      ctx.fillStyle = bc
      ctx.fillText(d.big ? '大背包 +8' : '健身包 +4', d.x, yy - 29)
      continue
    }
    g.addColorStop(0, RAR[d.rar][1]); g.addColorStop(1, 'rgba(0,0,0,0)')
    ell(ctx, d.x, yy, 30, 30, g)
    ctx.globalAlpha = 1
    shadow(ctx, d.x, d.y + 22, 14, 0.2)
    weapon(ctx, d.x, yy - 8, 38, 0.5, d.kind, t, {})
    ctx.font = '600 10px sans-serif'
    ctx.fillStyle = 'rgba(14,16,22,0.72)'
    const nm = WEAPONS[d.kind].n
    ctx.fillRect(d.x - nm.length * 5.6 - 5, yy - 44, nm.length * 11.2 + 10, 15)
    ctx.fillStyle = RAR[d.rar][1]; ctx.textAlign = 'center'
    ctx.fillText(nm, d.x, yy - 33)
  }
  // 攻击特效（素材库 fx 函数，一次性相位 = f.t / f.life）
  for (const f of FX) {
    const pr = Math.min(1, f.t / (f.life || 0.3))
    if (f.kind === 'slash') fxSlash(ctx, f.x, f.y, f.S, t, { one: pr, dir: f.dir })
    else if (f.kind === 'hit') fxHit(ctx, f.x, f.y, f.S, t, { one: pr })
    else if (f.kind === 'ring') fxRing(ctx, f.x, f.y, f.S, t, { one: pr })
    else if (f.kind === 'poison') fxPoison(ctx, f.x, f.y, f.S, t, { one: pr })
    else if (f.kind === 'crit') fxCrit(ctx, f.x, f.y, 62, t, { one: pr, v: f.v, crit: true })
    else if (f.kind === 'beam') {
      // 贯穿光束（技能）：亮芯 + 外晕，随相位淡出收窄
      ctx.globalAlpha = 1 - pr
      ctx.lineCap = 'round'
      ctx.strokeStyle = f.c; ctx.lineWidth = 9 * (1 - pr) + 2
      ctx.beginPath(); ctx.moveTo(f.x, f.y); ctx.lineTo(f.x2, f.y2); ctx.stroke()
      ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 3 * (1 - pr)
      ctx.beginPath(); ctx.moveTo(f.x, f.y); ctx.lineTo(f.x2, f.y2); ctx.stroke()
      ctx.globalAlpha = 1
    } else if (f.kind === 'whirl') {
      // 旋击（技能）：两道旋转弧 + 外环
      ctx.globalAlpha = 1 - pr
      const rr = 30 + f.S * pr
      ctx.lineWidth = 5; ctx.strokeStyle = 'rgba(240,225,190,0.9)'
      ctx.beginPath(); ctx.arc(f.x, f.y, rr, t * 14, t * 14 + 2.0); ctx.stroke()
      ctx.beginPath(); ctx.arc(f.x, f.y, rr * 0.72, -t * 16, -t * 16 + 2.4); ctx.stroke()
      ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(226,161,60,0.7)'
      ctx.beginPath(); ctx.arc(f.x, f.y, f.S, 0, 7); ctx.stroke()
      ctx.globalAlpha = 1
    }
  }
  // 漂字
  ctx.textAlign = 'center'
  for (const l of FL) {
    ctx.globalAlpha = 1 - l.t / 0.9
    ctx.font = '700 ' + l.s + 'px sans-serif'
    ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillText(l.txt, l.x + 1, l.y + 1)
    ctx.fillStyle = l.c; ctx.fillText(l.txt, l.x, l.y)
  }
  ctx.globalAlpha = 1
  // 摇杆
  if (joy) {
    ctx.strokeStyle = 'rgba(255,255,255,0.25)'; ctx.lineWidth = 2
    ctx.beginPath(); ctx.arc(joy.ox, joy.oy, 36, 0, 7); ctx.stroke()
    const l = Math.hypot(joy.dx, joy.dy), cl = Math.min(l, 36)
    ctx.fillStyle = 'rgba(255,255,255,0.3)'
    ctx.beginPath(); ctx.arc(joy.ox + (l ? joy.dx / l * cl : 0), joy.oy + (l ? joy.dy / l * cl : 0), 14, 0, 7); ctx.fill()
  }
  // —— 真机诊断条：帧数持续增长=循环存活；冻结不动=调度链死亡（截图定位用） ——
  FRAMES++
  try {
    ctx.fillStyle = 'rgba(140,255,160,.7)'
    ctx.font = '10px sans-serif'
    ctx.fillText('F:' + FRAMES + ' st:' + state + ' P:' + Math.round(P.x) + ',' + Math.round(P.y) + ' E:' + FRAME_ERR, 8, 14)
  } catch (_) {}
  // 每 60 帧把帧数推到 WXML（setData 通道与 canvas 上屏无关）：
  // 若 WXML 数字在涨而 canvas 冻结 → JS 循环活着，是 canvas 呈现问题；若都不动 → 调度链死亡
  if (FRAMES % 60 === 1) { try { HOST.ui({ fcnt: FRAMES }) } catch (_) {} }
  hud()
}

/* ================= 主循环 ================= */
let last = Date.now()
let FRAME_ERR = 0
// —— 帧链调度守卫：无论调度源（canvas rAF / setTimeout）哪一环被系统吞掉，
//    下方 watchdog 都会在 ≤1.6s 内自动续链，杜绝「画面永久冻结」这类静默死亡 ——
let FRAMES = 0               // 已渲染帧数（画在画面上，真机冻结时可直接看出循环是否存活）
let SCHED_PENDING = false    // 已有一帧在排队（防止重复链导致双倍速度）
let SCHED_AT = 0             // 排队时刻（用于识别「回调被吞、pending 卡死」）
function scheduleFrame () {
  if (SCHED_PENDING || STOP || !STARTED) return
  SCHED_PENDING = true
  SCHED_AT = Date.now()
  HOST.raf(now => {
    SCHED_PENDING = false
    frame(now)
  })
}
let WATCHDOG = null
// 暂停提示：画一帧覆盖层，让「页面被 onHide 暂停」可见（而不是无声冻结）
function drawPaused () {
  try {
    ctx.save()
    ctx.fillStyle = 'rgba(8,10,13,.55)'
    ctx.fillRect(0, H / 2 - 34, W, 68)
    ctx.fillStyle = '#e8c060'
    ctx.font = '14px sans-serif'
    ctx.textAlign = 'center'
    ctx.fillText('⏸ 已暂停 · 点按屏幕继续', W / 2, H / 2 + 5)
    ctx.restore()
  } catch (_) {}
}
function startWatchdog () {
  if (WATCHDOG) return
  WATCHDOG = setInterval(() => {
    if (STOP) return
    const now = Date.now()
    if (SCHED_PENDING) {
      // 排队超过 1.5s 仍未执行：回调被系统吞了，放弃这次排队重新调度
      if (now - SCHED_AT > 1500) SCHED_PENDING = false
      else return
    }
    if (now - last > 1000) scheduleFrame()   // 帧链断了（last 长时间未刷新）→ 自动复活
  }, 600)
}
function frame (now) {
  if (STOP) return
  try {
    const dt = Math.min(0.033, (now - last) / 1000); last = now
    // 命中顿帧：短暂冻结物理（渲染继续），只影响实时模式，仿真不受影响
    if (HITSTOP > 0) { HITSTOP -= dt; render(); scheduleFrame(); return }
    for (let i = 0; i < SIM; i++) update(dt)
    if (state === 'dying') {        // 倒下动作计时，结束弹结算（特效/尸体继续衰减）
      P.dieT -= dt
      for (let i = FX.length - 1; i >= 0; i--) { FX[i].t += dt; if (FX[i].t > (FX[i].life || 0.3)) FX.splice(i, 1) }
      for (let i = FL.length - 1; i >= 0; i--) { FL[i].t += dt; FL[i].y -= 26 * dt; if (FL[i].t > 0.9) FL.splice(i, 1) }
      for (let i = PT.length - 1; i >= 0; i--) { const p = PT[i]; p.t += dt; p.x += p.vx * dt; p.y += p.vy * dt; if (p.t > p.life) PT.splice(i, 1) }
      for (let i = CORPSES.length - 1; i >= 0; i--) { CORPSES[i].t += dt; if (CORPSES[i].t > 1.1) CORPSES.splice(i, 1) }
      if (P.dieT <= 0) finishDeath()
    }
    render()
    scheduleFrame()
  } catch (e) {
    // 单帧异常不再断链：画在画面上（真机 vConsole 可能看不到），循环继续
    FRAME_ERR++
    console.error('frame error', e)
    try {
      ctx.setFontSize && ctx.setFontSize(12)
      ctx.fillStyle = '#ff8888'; ctx.fillText('⚠ ' + (e.message || e) + ' ×' + FRAME_ERR, 12, 24)
    } catch (_) {}
    last = now
    scheduleFrame()
  }
}

/* ================= 启动（页面 onReady 拿到 canvas 后调用一次） ================= */
let STARTED = false
function start () {
  if (STARTED) return
  STARTED = true
  resize()
  $('mBank').textContent = '◆ ' + SAVE.bank
  if (MUTED) $('btnMute').textContent = '🔇'
  renderStartInfo()
  initData()
  startWatchdog()     // 秒级自愈看门狗：任何原因导致的帧链断裂都会被自动续上
  scheduleFrame()
}

/* ================= 调试启动 ================= */
if (Q.get('floor')) floor = +Q.get('floor')
function autoStartDebug () {   // ?autostart=1：跳过开始页直接开局（截图/仿真验收用）
  if (Q.get('hp')) { SAVE.tal.hp = +Q.get('hp') }
  P.hp = pMaxHp(); P.x = W / 2; P.y = H / 2
  P.weapon = HEROES[heroIdx].w; P.skillCd = 0; P.wr = 0; P.wb = wbon(P.weapon, 0)
  DR = []; PB = []; HITSTOP = 0; AL.length = 0; spawnAllies()
  spawnWave(); state = 'play'; HOST.ui({ panel: '' })
  if (Q.get('drop')) Q.get('drop').split(',').forEach((k, i) => { if (WEAPONS[k]) P.bag.push({ type: 'weapon', kind: k, rar: Math.min(3, i % 4), bon: wbon(k, Math.min(3, i % 4)) }) })
  if (Q.get('gear')) Q.get('gear').split(',').forEach(gi => {   // ?gear=atk%,hp%,crit... 调试：直接穿装备（人形界面截图用）
    const a = AFFIX.find(x => x[1] === gi); if (!a) return
    const pct = a[1].endsWith('%') || ['crit', 'leech', 'regen', 'dr', 'cry', 'luck'].includes(a[1])
    const v = pct ? +(a[2] * 1.4).toFixed(3) : Math.round(a[2] * 1.4)
    P.eq.push({ name: '稀有 · ' + a[0] + ITEM_NAMES[AFFIX.indexOf(a)], c: RAR[2][1], k: a[1], v, txt: a[3] + (pct ? Math.round(v * 100) + '%' : v) })
  })
  if (Q.get('bagx')) { const bx = Q.get('bagx'); DR.push({ bagexp: true, big: bx === '8', x: P.x + 20, y: P.y, t: 0 }) }   // 调试：地上放健身包（?bagx=8 大背包；放在拾取半径内便于链路验证）
  if (Q.get('ach')) { P.bigCnt = Math.max(0, +Q.get('ach') || 0); if (P.bigCnt >= 4) unlockAch() }   // 调试：成就进度（?ach=4 直接触发隐藏天赋）
  if (Q.get('w')) P.weapon = WEAPONS[Q.get('w')] ? Q.get('w') : P.weapon
}
if (Q.get('world')) { DATA.worldK = Math.max(1, +Q.get('world') || 1); renderStartInfo() }   // 调试：强制世界强度
if (Q.get('resume')) {   // 调试：伪造一份「有未完成的局」的存档，验证 G10 继续入口
  const rf = Math.max(2, +Q.get('resume') || 2)
  DATA.save = {
    version: 1,
    data: {
      v: 2, bestFloor: rf, lastFloor: rf, at: Date.now(), bank: 30, tal: SAVE.tal,
      run: {
        floor: rf, kills: 12, gain: 24, weapon: P.weapon, wr: 1, bagMax: 12, bigCnt: 1, ach: false, hpFrac: 0.72,
        eq: [], bag: []
      }
    }
  }
  renderStartInfo()
}
if (Q.get('enterresume') && runOfSave()) startRun(runOfSave())   // 调试：直接点「继续上次」验收 G10 恢复链路
if (Q.get('autostart')) {
  // ?waitdata=1：等真实数据链路就绪再开局（否则快照回包晚于同步仿真，画面仍是本地体态）
  if (Q.get('waitdata')) dataReady.then(() => { autoStartDebug(); if (Q.get('simshow')) { const S = +Q.get('simshow'); for (let i = 0; i < S && state === 'play'; i++) update(0.033) } })
  else autoStartDebug()
}
if (Q.get('bag')) {
  const bs = +Q.get('bag') || 0                     // ?bag=步数：先快进让 bot 捡装备，再开包（截图验收用）
  for (let i = 0; i < bs && state === 'play'; i++) update(0.033)
  openBag()
}
// 同步仿真：?sim=N 直接跑 N 个物理步（dt=33ms），跳过渲染，用于手感/节奏验证
if (Q.get('simshow')) {
  // 快进 N 步后继续实时渲染（截图观察战斗中状态用）
  const STEPS = +Q.get('simshow')
  for (let i = 0; i < STEPS && state === 'play'; i++) update(0.033)
}
if (Q.get('sim')) {
  STOP = true
  const STEPS = +Q.get('sim')
  let lastClear = 0, done = 0
  for (let i = 0; i < STEPS; i++) {
    update(0.033); done = i + 1
    if (Math.floor(SIMT) > lastClear) { lastClear = Math.floor(SIMT); if (lastClear % 30 === 0) paceLog('tick', 'M=' + M.length) }
    if (state !== 'play') break
  }
  paceLog('SIM-END', 'steps=' + done)
  hud()
}

  // ---------- 对外接口（页面调这些） ----------
  return {
    start,
    resize,
    // 页面切后台/被盖住时暂停，回来再续（避免后台空转渲染）
    pause: () => {
      if (STOP) return
      STOP = true
      drawPaused()          // 画面上留可见提示；触摸屏幕（onPointerDown）会自动复活
    },
    resume: () => {
      if (!STOP) return
      STOP = false
      last = Date.now()
      scheduleFrame()
    },
    destroy: () => {           // 页面卸载：停看门狗 + 停帧链，页面可置空 engine 引用
      STOP = true
      if (WATCHDOG) { clearInterval(WATCHDOG); WATCHDOG = null }
    },
    // 输入
    onPointerDown,
    onPointerMove,
    onPointerUp,
    // 按钮
    castSkill,
    castJump,
    openBag,
    closeBag,
    startRun,
    resumeRun: () => { const r = runOfSave(); if (r) startRun(r) },
    toggleMute: () => { MUTED = !MUTED; $('btnMute').textContent = MUTED ? '🔇' : '🔊'; if (!MUTED) audio(); hud() },
    // 状态查询（页面渲染弹窗用）
    state: () => state,
    snapshot: () => ({
      state,
      floor,
      kills,
      runGain: Math.floor(runGain),
      bank: SAVE.bank,
      tal: SAVE.tal,
      bagCount: P.bag.length,
      eqCount: P.eq.length,
      weapon: P.weapon,
      ach: P.ach,
      bigCnt: P.bigCnt,
      hp: P.hp,
      maxHp: pMaxHp(),
      atk: Math.round(baseAtk()),
      crit: P.crit,
      dataMode: DATA.mode,
      dataName: DATA.name,
      dataScore: DATA.score,
      lv: DATA.lv,
      title: DATA.title,
      startFloor: DT.startFloor,
      best: DATA.save && DATA.save.data && DATA.save.data.bestFloor,
      hasRun: !!runOfSave(),
      runFloor: runOfSave() ? runOfSave().floor : 0,
      worldK: DATA.worldK,
      leaders: DATA.leaders.length
    }),
    // 面板交互
    toggleBag: () => { state === 'bag' ? closeBag() : openBag() },
    useBagItem: (i) => {
      const entry = P.bag[i]
      if (!entry) return
      if (entry.type === 'weapon') equipWeaponFromBag(i)
      else equipGearFromBag(i)
    },
    buyTalent,
    unequipSlot,
    // 调试/验收：当前状态摘要
    debugState: () => ({ state, floor, kills, monsters: M.length, hp: Math.round(P.hp) })
  }
}
