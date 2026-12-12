// 炼体宗 · 静态配置、规则元数据与纯函数换算（零数据库调用）
const crypto = require('crypto')
const { cnDate, DAY, HOUR } = require('./common')

const RULES_KEY = 'xiu_rules'
const SPONSOR_KEY = 'xiu_sponsor'
const DEFAULT_SPONSOR = {
  enabled: false,
  title: '宗门香火 · 随喜添油',
  desc: '炼体宗服务器与像素美术由馆内自费维护，全凭自愿随喜，不换取任何游戏属性或道具。',
  qrUrl: '',
  updatedAt: 0
}

function normalizeSponsor(raw) {
  const r = raw && typeof raw === 'object' ? raw : {}
  const qr = String(r.qrUrl || '').trim()
  const safeQr = (qr && (/^https?:\/\//.test(qr) || qr.startsWith('/uploads/') || qr.startsWith('/files/') || qr.startsWith('/xiu/'))) ? qr.slice(0, 500) : ''
  return {
    enabled: !!r.enabled,
    title: String(r.title || DEFAULT_SPONSOR.title).trim().slice(0, 24) || DEFAULT_SPONSOR.title,
    desc: String(r.desc || DEFAULT_SPONSOR.desc).trim().slice(0, 160) || DEFAULT_SPONSOR.desc,
    qrUrl: safeQr,
    updatedAt: Number(r.updatedAt) || 0
  }
}

const CACHE_MS = 5000
const ALL_SYNC_MS = 60e3        // 整店同步最短间隔（周榜 / 境界墙用）
const LEDGER_PAGE = 30

const REALMS = ['淬体', '练气', '筑基', '金丹', '元婴', '化神', '合体', '大乘', '飞升']
const LAYERS = ['初期', '中期', '后期']
const MAX_LEVEL = (REALMS.length - 1) * 3   // 飞升只有一层：level 24

// 每个来源在明细里显示的名字
const SOURCE_NAMES = {
  checkin: '打卡',
  coach: '师父确认',
  week3: '小周天',
  week5: '大周天',
  newbie: '新手礼',
  strength: '力量记录',
  body: '体测',
  activity: '运动记录',
  challenge: '完成挑战',
  competition: '参加竞赛',
  like_give: '给同门点赞',
  like_get: '打卡被点赞',
  idle: '洞府闭关',
  mijing_first: '秘境首通',
  pill: '服用凝元丹',
  enlighten: '顿悟机缘',
  side_quest: '支线终章',
  qiyu: '奇遇'
}

// 数值草案（2026-12 设定与数值草案「修为来源与换算」「境界划分」），全部可在管理页调整
const DEFAULT_RULES = {
  checkinImage: 100,     // 训练记录发图片：每天 1 次
  checkinVideo: 120,     // 训练记录发视频（≥ videoMinSec 秒）：与图片二选一取高
  videoMinSec: 3,
  albumPct: 50,          // 从相册选的图 / 视频按这个百分比计（现拍的、教练代发的全额）
  coachBonus: 50,        // 当天打卡由教练代发，或被教练点赞确认
  week3: 150,            // 小周天：一周打卡满 3 天
  week5: 100,            // 大周天：满 5 天再加
  newbie: 200,           // 第一次打卡
  strength: 50,          // 录入力量记录：每天 1 次
  body: 150,             // 录入体测：每 bodyGapDays 天 1 次
  bodyGapDays: 14,
  activity: 30,          // 有氧 / 步数等运动记录：每天 1 次
  challenge: 200,        // 完成一场会员挑战（已判定）
  competition: 200,      // 参加一场竞赛（有成绩）
  likeGive: 2,           // 给同门的打卡点赞：每个
  likeGiveCap: 20,       //   每天上限
  likeGet: 5,            // 自己的打卡被点赞：每个
  likeGetCap: 50,        //   每天上限
  // 洞府闭关（挂机）：离线慢慢涨，最多攒 idleCapHours 小时，上线点一下收取
  idleXpPerHour: 3,      // 每小时修为（每升一个大境界 +idleRealmBonus%）
  idleRealmBonus: 10,
  idleCapHours: 12,
  idleStonesPerHour: 2,  // 每小时灵石
  idleHerbHours: 4,      // 每闭关几小时得 1 株灵草
  tribRetryCheckin: 1,   // 渡劫失败后要再打卡一次才能重渡（1 是 / 0 否）
  mijingFree: 1,         // 秘境每天免费次数
  mijingPerCheckin: 1,   // 当天打过卡再加几次
  duelFree: 5,           // 斗法台每天免费次数
  duelPerCheckin: 1,     // 当天打过卡再加几次
  duelWin: 20,           // 挑战胜利灵石（越阶 ×2）
  duelDefend: 5,         // 分身守住一次给主人的灵石（每天最多 5 次）
  // 一次性与阶段修为收益（按面额直接入账，不受闭关心法与护山大阵倍率影响）
  mijingFirstXp: 120,    // 秘境每章首领首次击败直接加修为
  milestoneTrainDays: 7, // 主线里程碑：累计有效训练日满 N 天赠凝元丹 ×1
  pillXp: 100,           // 凝元丹单颗服用修为
  enlightenXp: 40,       // 训练日收取闭关触发顿悟机缘额外修为
  enlightenChance: 20,   // 顿悟机缘触发概率（%）
  enlightenPity: 5,      // 连续未触发保底次数（第 N 次必得）
  // 进入各大境界所需累计修为（淬体 … 飞升），每个境界内平均分成初 / 中 / 后三层
  thresholds: [0, 300, 3000, 10000, 20000, 40000, 70000, 110000, 160000]
}

// 管理页可调的数值项：[键, 名称, 最小, 最大]
const RULE_FIELDS = [
  ['checkinImage', '打卡：发图片', 0, 10000],
  ['checkinVideo', '打卡：发视频', 0, 10000],
  ['videoMinSec', '视频最短秒数', 0, 600],
  ['albumPct', '打卡：相册选的按 %', 0, 100],
  ['coachBonus', '师父确认加成', 0, 10000],
  ['week3', '小周天（满 3 天）', 0, 10000],
  ['week5', '大周天（满 5 天，再加）', 0, 10000],
  ['newbie', '新手礼（第一次打卡）', 0, 10000],
  ['strength', '力量记录（每天）', 0, 10000],
  ['body', '体测（每次）', 0, 10000],
  ['bodyGapDays', '体测计分间隔天数', 1, 365],
  ['activity', '运动记录（每天）', 0, 10000],
  ['challenge', '完成挑战（每场）', 0, 10000],
  ['competition', '参加竞赛（每场）', 0, 10000],
  ['likeGive', '给同门点赞（每个）', 0, 1000],
  ['likeGiveCap', '给同门点赞（每天上限）', 0, 10000],
  ['likeGet', '打卡被点赞（每个）', 0, 1000],
  ['likeGetCap', '打卡被点赞（每天上限）', 0, 10000],
  ['idleXpPerHour', '闭关：每小时修为', 0, 1000],
  ['idleRealmBonus', '闭关：每个大境界加成 %', 0, 100],
  ['idleCapHours', '闭关：最多攒几小时', 1, 72],
  ['idleStonesPerHour', '闭关：每小时灵石', 0, 1000],
  ['idleHerbHours', '闭关：每几小时 1 株灵草', 1, 72],
  ['tribRetryCheckin', '渡劫失败后需再打卡才能重渡（1 是 / 0 否）', 0, 1],
  ['mijingFree', '秘境：每天免费次数', 0, 20],
  ['mijingPerCheckin', '秘境：当天打过卡再加次数', 0, 20],
  ['duelFree', '斗法台：每天免费次数', 0, 50],
  ['duelPerCheckin', '斗法台：当天打过卡再加次数', 0, 20],
  ['duelWin', '斗法台：挑战胜利灵石', 0, 1000],
  ['duelDefend', '斗法台：分身守住给主人灵石', 0, 1000],
  ['mijingFirstXp', '首通：秘境每章首领首通修为', 0, 2000],
  ['milestoneTrainDays', '里程碑：累计有效训练日赠凝元丹', 1, 60],
  ['pillXp', '丹药：凝元丹单颗服用修为', 10, 2000],
  ['enlightenXp', '顿悟：训练日闭关顿悟额外修为', 0, 1000],
  ['enlightenChance', '顿悟：单次触发概率 %', 0, 100],
  ['enlightenPity', '顿悟：保底必出次数（第 N 次）', 1, 20]
]

// 秘境章节（第二步先做前两章）。怪物 / 首领的战斗行为在 arena.js（mode = 'mijing'）里
//   terrain：'' 无地形机制；'ice' 冰面打滑 + 寒气池（站久了冻住）
const MIJING = {
  1: {
    key: 'lingu', name: '后山灵谷', elem: '木', realm: 1, terrain: '',
    minions: ['fox', 'boar', 'lazy'], boss: 'zhuwang', bossName: '赤鬃猪王',
    hpMul: 1, dmgMul: 1,
    intro: ['师父：后山灵谷的灵兽，这几天全没了精神，趴在地上一动不动。', '师父：去看看。若是懒魔作祟——体修的拳头，专治犯懒。'],
    clear: ['赤鬃猪王轰然倒地，鬃毛里钻出一缕灰雾，飘向山外。', '懒魔不是天生的……是有人把它们放进了灵谷。']
  },
  2: {
    key: 'hantan', name: '寒潭水府', elem: '水', realm: 2, terrain: 'ice',
    minions: ['centipede', 'glutton', 'lazy'], boss: 'jiao', bossName: '玄冰蛟',
    hpMul: 1.25, dmgMul: 1.15,
    intro: ['师姐：宗门的灵果一夜之间被偷吃了大半，脚印一路通到后山寒潭。', '师姐：潭底结了冰，走路会打滑。别在寒气池里站太久，会被冻住。'],
    clear: ['玄冰蛟吐出一颗被啃了一半的灵果，潭水重新流动起来。', '馋鬼、懒魔……它们背后，似乎是同一个主人。']
  },
  3: {
    key: 'yanyu', name: '炎狱火山', elem: '火', realm: 3, terrain: 'lava',
    minions: ['firerat', 'glutton', 'lazy'], boss: 'chanwang', bossName: '赤焰蟾王',
    hpMul: 1.5, dmgMul: 1.3,
    intro: ['丹鼎阁药姑：丹鼎阁的丹炉，三天没生起火了。炎狱火山的火脉，被什么东西压住了。', '药姑：山腹里热得很，地上的裂缝随时会喷岩浆——看见冒红圈，赶紧挪开。'],
    clear: ['赤焰蟾王翻倒在岩浆边，肚皮底下压着一块刻满符文的石蒲团。它在这儿，一坐就是三百年。', '懒魔、馋鬼，都是从它身上的火毒里生出来的。可石蒲团上的符文，指向问天峰。', '有人在元婴天劫里，等你。']
  },
  4: {
    key: 'jinge', name: '金戈古战场', elem: '金', realm: 4, terrain: 'blade',
    minions: ['firerat', 'boar', 'lazy'], boss: 'zhanjiang', bossName: '战魂将军',
    hpMul: 1.8, dmgMul: 1.45,
    bgArt: '/xiu/mj/jinge_bg.png', bossArt: '/xiu/mj/zhanjiang.png',
    intro: ['万剑山长老：元婴既成，便有资格踏入上古金戈战场。', '长老：战场里残剑未歇，地上不时降下金戈剑雨——看见金色落点，即刻闪开！'],
    clear: ['战魂将军单膝跪地，甲胄化作漫天金砂消散。', '古战场深处露出一块无字道碑：凡元婴真君，皆可在此留下一门自创仙术，传于后世。']
  }
}

// 已实现的天劫：目标大境界 → 配置（其余境界照旧自动突破）
//   strikes 总落雷数（分 3 波），dmg 每道雷伤害占生命上限比例，fire 落雷留火圈，shrink 场地逐波收缩
const TRIBS = {
  2: { key: 'sanjiu', name: '三九小天劫', strikes: 27, dmg: 0.08, fire: false, shrink: false,
       boss: 'lanmo', bossName: '懒魔', bossElem: '木', bossHp: 90, bossDmg: 0.06, minions: [3, 4, 5],
       bossLine: '（打了个哈欠）练什么练，躺下多舒服……你越不动，我越有劲。' },
  3: { key: 'leihuo', name: '雷火劫', strikes: 27, dmg: 0.09, fire: true, shrink: true,
       boss: 'changgui', bossName: '馋鬼', bossElem: '水', bossHp: 105, bossDmg: 0.07, minions: [4, 5, 6],
       bossLine: '灵果都是我的！你也饿了吧？来一口嘛——' },
  4: { key: 'tianmo', name: '天魔劫', strikes: 30, dmg: 0.1, fire: true, shrink: true,
       boss: 'zuowang', bossName: '坐忘魔君', bossElem: '土', bossHp: 120, bossDmg: 0.08, minions: [5, 6, 7],
       bossLine: '坐下吧。懒一点、馋一点、再多坐一会儿……你们这些人，迟早都会坐回来的。' }
}

// ---------- 法术与五行 ----------
const ELEMS = ['金', '木', '水', '火', '土']
const BEATS = { 金: '木', 木: '土', 土: '水', 水: '火', 火: '金' }
const SPELLS = [
  { key: 'fireball', name: '火弹术', elem: '火', realm: 0, cd: 4, desc: '凝一团火弹直射（瞬放 30% 暴击），命中爆炸并溅射 50% 伤害；满级可蓄力至 3 秒，伤害最高 3 倍、暴击 90%' },
  { key: 'heal', name: '回春术', elem: '木', realm: 1, cd: 14, desc: '5 秒内回复 20% 最大生命，每升一级多 15%（满级 32%）；斗法中七折，受击会中止回复' },
  { key: 'ice', name: '玄冰锥', elem: '水', realm: 1, cd: 5, desc: '玄冰锥直射，命中减速 2.5 秒、30% 几率冻住；满级蓄力 2 秒必冻 3 秒，蓄力 3 秒命中绽放冰环' },
  { key: 'guard', name: '金刚护体', elem: '金', realm: 2, cd: 15, desc: '3 秒内受到的伤害减半，体修招牌' },
  { key: 'spike', name: '戊土锥', elem: '土', realm: 2, cd: 6, desc: '前方扇形冒出石锥，击退敌人' },
  { key: 'vine', name: '缚灵藤', elem: '木', realm: 2, cd: 9, desc: '灵藤缚住最近的敌人，定身 1.5 秒' },
  { key: 'palm', name: '掌心雷', elem: '木', realm: 3, cd: 8, desc: '身边炸开一道雷，眩晕 1 秒' },
  { key: 'shield', name: '玄水罩', elem: '水', realm: 3, cd: 16, desc: '玄水罩护身，吸收 25% 生命的伤害（6 秒）' },
  { key: 'sword', name: '御剑术', elem: '金', realm: 3, cd: 14, desc: '三柄飞剑环绕 8 秒，自动追击' },
  { key: 'zhenhuo', name: '三昧真火', elem: '火', realm: 4, cd: 12, desc: '在目标处燃起 5 秒三昧真火海，持续灼烧范围内全部敌人并引爆高伤' },
  { key: 'yishan', name: '移山术', elem: '土', realm: 4, cd: 14, desc: '唤来巨岳轰然砸落，大范围高额土系重击并眩晕敌人 1.8 秒' },
  { key: 'yinlei', name: '引雷诀', elem: '木', realm: 4, cd: 11, desc: '连引三道紫霄神雷劈向附近敌人，造成高额雷伤并麻痹减速' },
  { key: 'fatian', name: '法天象地', elem: '金', realm: 4, cd: 22, desc: '8 秒内法相显化：攻击 +35%、承伤 -30%，周身金光震慑敌群' }
]
const SPELL_BY_KEY = new Map(SPELLS.map(s => [s.key, s]))
const SPELL_MAX_LV = 5

// ---------- 流派 ----------
const SCHOOLS = {
  jian: { key: 'jian', name: '剑修', art: '《青莲剑歌》', where: '万剑山', role: '近身爆发',
    desc: '装备剑时，普攻每打中一下叠 1 层剑意（最多 5 层），连招断了清零。剑意满后「天剑坠」接普攻触发「剑分三光」，分出 3 柄飞剑回旋突刺。兵器升为本命剑，随境界温养提升暴击率。' },
  zhen: { key: 'zhen', name: '阵修', art: '《八门金锁阵图》', where: '藏经阁', role: '守擂、控场',
    desc: '战斗里多一个「布阵」键，在脚下落阵眼，持续整场（筑基 1 个、金丹 2 个、元婴 3 个）。阵内每秒回 1% 生命、敌人减速 30%；斗法守擂时分身自动布阵。洞府护山大阵让闭关产出更多。' },
  dan: { key: 'dan', name: '丹修', art: '《神农百草丹经》', where: '丹鼎阁', role: '续航、增幅、炼丹',
    desc: '战斗里多一个「丹」键（筑基 2 次、金丹 3 次、元婴 4 次），施展丹火回元或服用所炼战丹（回春丹 / 赤焰狂体丹 / 玄甲护心丹）。回春与丹药疗效随境界提升，更可开炉自炼战丹与每周 1 颗凝元丹。' },
  fu: { key: 'fu', name: '符修', art: '《太乙灵符真解》', where: '紫霄峰', role: '爆发、控场、减冷',
    desc: '战斗里多一个「符」键（筑基 3 张、金丹 4 张、元婴 5 张本命灵符），祭出天雷火符、金刚护身符或镇妖定身符；行囊备有手绘真符时整场增幅 35%。全法术冷却随境界缩减。' }
}
const DAN_RECIPES = [
  { key: 'huichun', name: '回春丹', kind: 'battle', herbs: 1, stones: 15, yield: 2,
    desc: '战斗「丹」键改为回春丹：瞬间回复大量气血并驱散减速与定身（带战丹进场整场增效 35%）。' },
  { key: 'kuangbao', name: '赤焰狂体丹', kind: 'battle', herbs: 1, stones: 20, yield: 2,
    desc: '战斗「丹」键改为狂体丹：10 秒内大幅提升攻击力并提高 15% 移速，适合爆发抢伤。' },
  { key: 'huxin', name: '玄甲护心丹', kind: 'battle', herbs: 1, stones: 20, yield: 2,
    desc: '战斗「丹」键改为护心丹：立即获得高额气血护盾并在 10 秒内减伤 30%，硬抗首领大招。' },
  { key: 'ningyuan', name: '凝元丹', kind: 'xp', herbs: 3, stones: 60, yield: 1, weeklyCap: 1,
    desc: '丹鼎阁秘方：消耗灵草与灵石炼成 1 颗凝元丹（每周限炼 1 颗），回洞府服用直接 +100 修为。' }
]
const FU_RECIPES = [
  { key: 'leihuo', name: '天雷火符', stones: 20, herbs: 0, yield: 3,
    desc: '战斗「符」键祭出天雷火符：锁定附近敌人轰落雷火，范围爆发并震退敌群。' },
  { key: 'jindun', name: '金刚护身符', stones: 20, herbs: 0, yield: 3,
    desc: '战斗「符」键祭出金刚护身符：瞬生金光护盾并短暂无敌 0.5 秒、解除减速与定身。' },
  { key: 'zhenyao', name: '镇妖定身符', stones: 15, herbs: 1, yield: 3,
    desc: '战斗「符」键祭出镇妖定身符：在目标处展开金色镇妖印，造成伤害并范围眩晕定身。' }
]
const SCHOOL_REALM = 2      // 筑基
const SCHOOL_JOIN = 100
const SCHOOL_SWITCH = 200
const BENMING_CRIT = 3      // 本命剑：剑修装备剑，筑基 +3% 暴击率，之后每个大境界再 +3%

function schoolOf(st, realm) {
  const k = st && st.school
  return realm >= SCHOOL_REALM && SCHOOLS[k] ? k : ''
}
function zhenMaxOf(realm) { return realm >= 4 ? 3 : (realm === 3 ? 2 : (realm === 2 ? 1 : 0)) }
function danMaxOf(realm)  { return realm >= 4 ? 4 : (realm === 3 ? 3 : (realm === 2 ? 2 : 0)) }
function fuMaxOf(realm)   { return realm >= 4 ? 5 : (realm === 3 ? 4 : (realm === 2 ? 3 : 0)) }
function danMasteryOf(realm, combat) {
  if (realm < SCHOOL_REALM) return 0
  const base = combat && combat.danMasteryPct !== undefined ? combat.danMasteryPct : 20
  return Math.round(base + (realm - SCHOOL_REALM) * 15)
}
function fuCdRedOf(realm, combat) {
  if (realm < SCHOOL_REALM) return 0
  const base = combat && combat.fuCdRedPct !== undefined ? combat.fuCdRedPct : 8
  return Math.min(35, Math.round(base + (realm - SCHOOL_REALM) * 4))
}
// 阵修洞府护山大阵：闭关产出 +10% / +20% / +30%（筑基 / 金丹 / 元婴及以上）+ 当日同门「替人布阵」互助加成
function idleBonusOf(st, realm) {
  let bonus = schoolOf(st, realm) === 'zhen' ? zhenMaxOf(realm) * 10 : 0
  const ab = st && st.aid_buff && typeof st.aid_buff === 'object' ? st.aid_buff : null
  if (ab && ab.date === cnDate(Date.now()) && Number(ab.idlePct) > 0) bonus += Number(ab.idlePct)
  return bonus
}

function slotsOf(realm) { return realm <= 0 ? 1 : Math.min(4, realm + 1) }
function upgradeCost(level) { return 30 * level }
function spellPower(level) { return 1 + 0.15 * (Math.max(1, level) - 1) }

function loadoutOf(st, realm) {
  const slots = slotsOf(realm)
  const saved = Array.isArray(st && st.loadout) ? st.loadout : []
  const ok = saved.filter(k => SPELL_BY_KEY.has(k) && SPELL_BY_KEY.get(k).realm <= realm)
  const uniq = Array.from(new Set(ok)).slice(0, slots)
  if (uniq.length || saved.length) return uniq
  return SPELLS.filter(s => s.realm <= realm).map(s => s.key).slice(0, slots)
}

// ---------- 法宝 ----------
const ITEM_SLOTS = [
  { id: 'head', name: '头冠', stat: 'cd', vals: [3, 5, 8, 11, 15], names: ['青布束发', '玄铁发冠', '紫金冠', '九霄冠', '太乙仙冠'] },
  { id: 'body', name: '法袍', stat: 'hp', vals: [4, 7, 11, 16, 22], names: ['粗布道袍', '云纹法袍', '玄蚕法衣', '星罗法袍', '天蚕仙衣'] },
  { id: 'arms', name: '护臂', stat: 'atk', vals: [4, 7, 11, 16, 22], names: ['牛皮护腕', '精铁护臂', '玄武臂甲', '蛟龙护臂', '麒麟臂铠'] },
  { id: 'waist', name: '腰坠', stat: 'elem', vals: [3, 5, 8, 12, 16], names: ['木牌腰坠', '青玉佩', '玲珑玉坠', '聚灵宝坠', '混元玉佩'] },
  { id: 'legs', name: '战靴', stat: 'spd', vals: [3, 5, 7, 10, 13], names: ['草履', '追风靴', '踏云靴', '流星战靴', '凌霄仙履'] },
  { id: 'weapon', name: '兵器', stat: 'crit', vals: [3, 5, 8, 11, 15], names: ['铁剑', '青锋剑', '青霜剑', '紫电剑', '太乙仙剑'] }
]
const SLOT_BY_ID = new Map(ITEM_SLOTS.map(s => [s.id, s]))
const QUALITY = ['凡品', '灵品', '玄品', '地品', '天品']
const QUALITY_COLOR = ['#B8C0CC', '#58C878', '#58A8F0', '#B078F0', '#F0B840']
const STAT_NAME = { atk: '攻击', hp: '生命', cd: '法术冷却', elem: '克制伤害', spd: '移速', crit: '暴击率' }
const SALVAGE = [5, 10, 20, 40, 80]
const BAG_CAP = 30

const WEAPON_KINDS = [
  { type: 'sword',  label: '剑',   names: ['铁剑', '青锋剑', '青霜剑', '紫电剑', '太乙仙剑'] },
  { type: 'blade',  label: '刀',   names: ['朴刀', '雁翎刀', '断水刀', '裂空刀', '轩辕宝刀'] },
  { type: 'staff',  label: '长棍', names: ['齐眉棍', '玄铁棍', '盘龙棍', '混元棍', '定海神棍'] },
  { type: 'fist_w', label: '拳套', names: ['缠布拳套', '精铁指虎', '虎贲拳套', '裂石臂拳', '混元金拳'] }
]
const WEAPON_BY_TYPE = new Map(WEAPON_KINDS.map(w => [w.type, w]))

const ART_VERSION = '5'
const AURA = ['', '#7fd8e6', '#f2c14e', '#ffb347', '#8fb8ff', '#ffd46b', '#b48cff', '#ffe08a', '#ffffff']
const FEMALE_ART = true

function statText(stats) {
  return Object.keys(stats || {}).filter(k => STAT_NAME[k] && stats[k]).map(k => STAT_NAME[k] + (k === 'cd' ? ' -' : ' +') + stats[k] + '%').join('，')
}

function rollItem(slotId, quality, rnd, forcedWtype) {
  const r = rnd || Math.random
  const S = SLOT_BY_ID.get(slotId) || ITEM_SLOTS[Math.floor(r() * ITEM_SLOTS.length)]
  const q = Math.max(0, Math.min(4, quality))
  const jitter = v => Math.max(1, Math.round(v * (0.9 + r() * 0.2)))
  const stats = { [S.stat]: jitter(S.vals[q]) }
  if (q >= 2) {
    const others = ITEM_SLOTS.filter(x => x.stat !== S.stat)
    const o = others[Math.floor(r() * others.length)]
    stats[o.stat] = Math.max(1, Math.round(jitter(o.vals[q]) / 2))
  }
  let name = S.names[q]
  if (S.id === 'weapon') {
    const wk = (forcedWtype && WEAPON_BY_TYPE.get(forcedWtype)) || WEAPON_KINDS[Math.floor(r() * WEAPON_KINDS.length)]
    stats.wtype = wk.type
    name = wk.names[q]
  }
  return { slot: S.id, quality: q, name, stats }
}

function rollQuality(chapter, stars, rnd) {
  const r = (rnd || Math.random)()
  const table = chapter >= 4 ? [5, 25, 38, 23, 9]
    : (chapter >= 3 ? [15, 38, 32, 12, 3] : (chapter >= 2 ? [30, 40, 23, 6, 1] : [50, 35, 13, 2, 0]))
  const shift = Math.max(0, (stars || 0) - 1) * 4
  const t = table.slice()
  t[0] = Math.max(0, t[0] - shift * 2)
  t[2] += shift
  t[3] += shift
  const sum = t.reduce((a, b) => a + b, 0)
  let acc = 0
  for (let i = 0; i < t.length; i++) { acc += t[i] / sum; if (r < acc) return i }
  return 0
}

function inferWeaponType(it) {
  if (!it || it.slot !== 'weapon') return ''
  const st = it.stats && it.stats.wtype
  if (st && WEAPON_BY_TYPE.has(st)) return st
  const nm = String(it.name || '')
  if (/拳|指虎/.test(nm)) return 'fist_w'
  if (/棍/.test(nm)) return 'staff'
  if (/刀/.test(nm)) return 'blade'
  return 'sword'
}

function itemView(it) {
  const S = SLOT_BY_ID.get(it.slot) || {}
  const wt = inferWeaponType(it)
  const wLabel = wt && WEAPON_BY_TYPE.has(wt) ? WEAPON_BY_TYPE.get(wt).label : ''
  const iconFile = it.slot === 'weapon' && wt && wt !== 'sword'
    ? ('weapon_' + wt + '_' + it.quality + '.png')
    : (it.slot + '_' + it.quality + '.png')
  return {
    id: it.id, slot: it.slot, slotName: wLabel ? ('兵器·' + wLabel) : (S.name || it.slot), quality: it.quality,
    qualityName: QUALITY[it.quality], color: QUALITY_COLOR[it.quality],
    name: it.name, stats: it.stats || {}, text: statText(it.stats), wtype: wt,
    equipped: !!it.equipped, salvage: SALVAGE[it.quality] || 5,
    icon: '/xiu/items/' + iconFile + '?v=' + ART_VERSION
  }
}

// ---------- 规则校验与描述 ----------
function validThresholds(t) {
  if (!t || t.length !== REALMS.length || t[0] !== 0) return false
  for (let i = 1; i < t.length; i++) {
    if (!Number.isFinite(t[i]) || t[i] - t[i - 1] < 3 || t[i] > 1e8) return false
  }
  return true
}

function normalizeRules(raw) {
  const r = raw && typeof raw === 'object' ? raw : {}
  const out = {}
  for (const [key, , min, max] of RULE_FIELDS) {
    const n = Number(r[key])
    out[key] = Number.isFinite(n) && n >= min && n <= max ? Math.round(n) : DEFAULT_RULES[key]
  }
  const t = Array.isArray(r.thresholds) ? r.thresholds.map(Number) : null
  out.thresholds = validThresholds(t) ? t.map(Math.round) : DEFAULT_RULES.thresholds.slice()
  out.updatedAt = Number(r.updatedAt) || 0
  return out
}

const RULE_GROUPS = [
  { name: '修为 · 训练打卡', hint: '带照片或视频的打卡每天取最好的一条；现拍全额、相册选的按比例；以前发过的图不计；周天按自然周统计',
    keys: ['checkinImage', 'checkinVideo', 'videoMinSec', 'albumPct', 'coachBonus', 'week3', 'week5', 'newbie'] },
  { name: '修为 · 训练与赛事', hint: '力量 / 运动记录每天算一次，体测按间隔天数算',
    keys: ['strength', 'body', 'bodyGapDays', 'activity', 'challenge', 'competition'] },
  { name: '修为 · 同门互动', hint: '点赞双方都有修为，各有每日上限',
    keys: ['likeGive', 'likeGiveCap', 'likeGet', 'likeGetCap'] },
  { name: '洞府闭关', hint: '离线挂机产出修为、灵石、灵草；不打卡也有，但有封顶小时数',
    keys: ['idleXpPerHour', 'idleRealmBonus', 'idleCapHours', 'idleStonesPerHour', 'idleHerbHours'] },
  { name: '渡劫', hint: '筑基（三九）、金丹（雷火）、元婴（天魔）三重天劫皆为战斗关；化神起自动突破',
    keys: ['tribRetryCheckin'] },
  { name: '秘境', hint: '每天的挑战次数；首通与星级奖励在章节配置里',
    keys: ['mijingFree', 'mijingPerCheckin'] },
  { name: '斗法台', hint: '异步挑战同门分身；胜利与守擂都给灵石',
    keys: ['duelFree', 'duelPerCheckin', 'duelWin', 'duelDefend'] },
  { name: '一次性与阶段修为收益', hint: '秘境首通、训练里程碑凝元丹与训练日闭关顿悟；均按面额直接入账，不受闭关心法和护山大阵倍率影响',
    keys: ['mijingFirstXp', 'milestoneTrainDays', 'pillXp', 'enlightenXp', 'enlightenChance', 'enlightenPity'] }
]

function rulesDescribe() {
  const fields = RULE_FIELDS.map(([key, name, min, max]) => ({ key, name, min, max, def: DEFAULT_RULES[key] }))
  const grouped = new Set(RULE_GROUPS.flatMap(g => g.keys))
  const groups = RULE_GROUPS.map(g => Object.assign({}, g))
  const rest = fields.filter(f => !grouped.has(f.key)).map(f => f.key)
  if (rest.length) groups.push({ name: '其他', hint: '', keys: rest })
  return {
    fields,
    groups,
    realms: REALMS,
    defaults: DEFAULT_RULES,
    catalog: {
      tribs: Object.keys(TRIBS).map(r => {
        const t = TRIBS[r]
        return { realm: REALMS[Number(r)], name: t.name, boss: t.bossName, elem: t.bossElem, strikes: t.strikes }
      }),
      spells: SPELLS.map(x => ({ name: x.name, elem: x.elem, realm: REALMS[x.realm], cd: x.cd, desc: x.desc })),
      spellRule: '法术槽：淬体 1、练气 2、筑基 3、金丹起 4；升级花费 30×当前等级 灵石，最高 ' + SPELL_MAX_LV + ' 级',
      mijing: Object.keys(MIJING).map(n => {
        const m = MIJING[n]
        return { chapter: Number(n), name: m.name, elem: m.elem, realm: REALMS[m.realm], boss: m.bossName, terrain: m.terrain === 'ice' ? '冰面' : (m.terrain === 'lava' ? '岩浆' : (m.terrain === 'blade' ? '古战剑意' : '')) }
      }),
      items: {
        slots: ITEM_SLOTS.map(x => ({ name: x.name, stat: STAT_NAME[x.stat], vals: x.vals })),
        quality: QUALITY,
        salvage: SALVAGE,
        bagCap: BAG_CAP
      }
    }
  }
}

// ---------- 境界换算与外观 ----------
function realmOf(total, thresholds) {
  const t = thresholds || DEFAULT_RULES.thresholds
  const xp = Math.max(0, Math.floor(Number(total) || 0))
  let realm = 0
  for (let i = t.length - 1; i >= 0; i--) {
    if (xp >= t[i]) { realm = i; break }
  }
  if (realm === t.length - 1) {
    return {
      total: xp, realm, layer: 0, level: MAX_LEVEL,
      name: REALMS[realm], fullName: REALMS[realm],
      nextName: '', nextAt: 0, need: 0, pct: 100, layerFrom: t[realm]
    }
  }
  const size = (t[realm + 1] - t[realm]) / 3
  const layer = Math.min(2, Math.floor((xp - t[realm]) / size))
  const from = Math.round(t[realm] + layer * size)
  const nextAt = layer < 2 ? Math.round(t[realm] + (layer + 1) * size) : t[realm + 1]
  const nextName = layer < 2 ? REALMS[realm] + LAYERS[layer + 1] : REALMS[realm + 1] + (realm + 1 === REALMS.length - 1 ? '' : LAYERS[0])
  return {
    total: xp,
    realm,
    layer,
    level: realm * 3 + layer,
    name: REALMS[realm],
    fullName: REALMS[realm] + LAYERS[layer],
    nextName,
    nextAt,
    need: nextAt - xp,
    pct: Math.max(0, Math.min(100, Math.floor((xp - from) * 100 / Math.max(1, nextAt - from)))),
    layerFrom: from,
    bigNext: layer === 2
  }
}

function effCap(cap) {
  if (cap === null || cap === undefined || cap < 0) return REALMS.length - 1
  let c = cap
  while (c < REALMS.length - 1 && !TRIBS[c + 1]) c++
  return c
}

function realmCapped(total, capRaw, thresholds) {
  const t = thresholds || DEFAULT_RULES.thresholds
  const r = realmOf(total, t)
  const cap = effCap(capRaw)
  if (r.realm <= cap) return Object.assign(r, { blocked: false, cap })
  const at = realmOf(t[cap + 1] - 1, t)
  return Object.assign(at, {
    total: r.total, blocked: true, cap,
    need: 0, pct: 100, overflow: r.total - t[cap + 1],
    nextName: REALMS[cap + 1] + LAYERS[0],
    trib: TRIBS[cap + 1] ? { tier: cap + 1, name: TRIBS[cap + 1].name } : null
  })
}

function xpProgressOf(beforeTotal, afterTotal, capRaw, thresholds, gained, reason) {
  const t = thresholds || DEFAULT_RULES.thresholds
  const snap = (xp) => {
    const r = realmCapped(xp, capRaw, t)
    const target = r.blocked
      ? (t[r.cap + 1] || r.total)
      : (r.realm + 1 < t.length ? t[r.realm + 1] : r.total)
    const pct = target > 0 ? Math.min(100, Math.round(r.total * 100 / target)) : 100
    return {
      total: r.total, target, pct, realm: r.realm, level: r.level,
      fullName: r.fullName, nextName: r.nextName || '', need: r.need || 0,
      blocked: !!r.blocked, tribName: r.trib ? r.trib.name : ''
    }
  }
  const before = snap(beforeTotal)
  const after = snap(afterTotal)
  const nextText = after.blocked
    ? '修为已圆满，可前往问天峰'
    : (after.need > 0 ? '距' + after.nextName + '还差 ' + after.need + ' 修为' : '已飞升，功德圆满')
  return {
    gained: Math.max(0, Math.round(Number(gained) || 0)),
    reason: String(reason || ''),
    before, after,
    breakthroughReady: after.blocked,
    justReady: !before.blocked && after.blocked,
    realmUp: after.level > before.level,
    nextText
  }
}

function levelName(level) {
  const lv = Math.max(0, Math.min(MAX_LEVEL, Number(level) || 0))
  const realm = Math.floor(lv / 3)
  if (realm === REALMS.length - 1) return REALMS[realm]
  return REALMS[realm] + LAYERS[lv % 3]
}

function lookOf(figure, stats, st) {
  return { body: figure === 'f' ? 'f' : 'm', outfit: (stats && stats.outfit) || 0, q: (stats && stats.outfitQ) || 0, hair: (st && st.hair) || '', weapon: (stats && stats.weapon) || null }
}

function figureOf(st, gender) {
  const f = st && st.figure
  if (f === 'f' || f === 'm') return f
  return gender === 'female' ? 'f' : 'm'
}

function artOf(realm, gender) {
  const dir = gender === 'female' && FEMALE_ART ? 'realms/f' : 'realms'
  return {
    portrait: '/xiu/' + dir + '/' + (realm + 1) + '.png?v=' + ART_VERSION,
    faxiang: realm >= 5 ? '/xiu/fx/faxiang.png?v=' + ART_VERSION : '',
    aura: AURA[realm] || '',
    bg: '/xiu/bg/dongfu.png?v=' + ART_VERSION
  }
}

// ---------- 日期与打卡计分 ----------
function mondayOf(dateStr) {
  const d = Date.parse(dateStr + 'T00:00:00Z')
  if (!Number.isFinite(d)) return dateStr
  const dow = (new Date(d).getUTCDay() + 6) % 7
  return new Date(d - dow * DAY).toISOString().slice(0, 10)
}

function addDays(dateStr, n) {
  return new Date(Date.parse(dateStr + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10)
}

function daysBetween(a, b) {
  return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / DAY)
}

const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''))

function checkinScore(media, rules, byCoach) {
  let best = { value: 0, video: false, album: false }
  for (const m of Array.isArray(media) ? media : []) {
    if (!m || !m.fileID || m.dup) continue
    const video = m.type === 'video' && (Number(m.duration) || 0) >= rules.videoMinSec
    const album = m.src === 'album' && !byCoach
    let value = video ? rules.checkinVideo : rules.checkinImage
    if (album) value = Math.round(value * rules.albumPct / 100)
    if (value > best.value) best = { value, video, album }
  }
  return best
}
function checkinValue(media, rules, byCoach) { return checkinScore(media, rules, byCoach).value }

function checkinNote(media, rules, byCoach) {
  const list = (Array.isArray(media) ? media : []).filter(m => m && m.fileID)
  if (!list.length) return ''
  if (list.every(m => m.dup)) return '这张图以前发过，这次不计打卡修为。现拍一张就能算。'
  const s = checkinScore(list, rules, byCoach)
  if (s.album && rules.albumPct < 100) {
    return '相册选的图打卡修为按 ' + rules.albumPct + '% 计。用「拍摄打卡」现拍可得全额。'
  }
  return ''
}

// ---------- 洞府闭关纯计算 ----------
const IDLE_METHODS = [
  { key: 'tuna', name: '吐纳诀', grade: '凡品', base: 5, cost: 0 },
  { key: 'ningxi', name: '凝息诀', grade: '玄品', base: 10, cost: 30 },
  { key: 'guiyuan', name: '归元经', grade: '地品', base: 15, cost: 90 },
  { key: 'taixu', name: '太虚心经', grade: '天品', base: 20, cost: 180 }
]

function methodPct(book, level) { return book.base + (level - 1) * 2.5 }

function idleAmounts(idleFrom, now, rules, saved, rates) {
  const end = Math.min(now, idleFrom + rules.idleCapHours * HOUR)
  const hours = idleFrom ? Math.max(0, end - Math.max(idleFrom, saved.at || 0)) / HOUR : 0
  return {
    xp: (saved.xp || 0) + hours * rates.xp,
    stones: (saved.stones || 0) + hours * rates.stones,
    herbs: (saved.herbs || 0) + hours * rates.herbs
  }
}

function idleRates(realm, rules, bonus, pct) {
  const ward = 1 + bonus / 100
  return {
    xp: rules.idleXpPerHour * (1 + rules.idleRealmBonus * realm / 100) * (1 + pct / 100) * ward,
    stones: rules.idleStonesPerHour * ward,
    herbs: ward / rules.idleHerbHours
  }
}

function activePct(st) {
  const book = IDLE_METHODS.find(b => b.key === st.idle_method)
  return book ? methodPct(book, st.idle_books[book.key]) : 0
}

function idleView(idleFrom, realm, rules, now, bonus = 0, st = {}) {
  const k = 1 + (Number(bonus) || 0) / 100
  const hours = idleFrom ? Math.max(0, Math.min(rules.idleCapHours, (now - idleFrom) / HOUR)) : 0
  const pct = activePct(st)
  const rates = idleRates(realm, rules, bonus, pct)
  const amounts = idleAmounts(idleFrom, now, rules, st.idle_saved || {}, rates)
  const books = IDLE_METHODS.map(book => {
    const level = (st.idle_books || {})[book.key] || 0
    const nextPct = methodPct(book, level ? Math.min(9, level + 1) : 1)
    const nextRate = idleRates(realm, rules, bonus, nextPct).xp
    return { ...book, level, active: book.key === st.idle_method, pct: methodPct(book, level || 1),
      upgradeCost: level * 2, nextRate: nextRate.toFixed(2),
      capExtra: ((nextRate - rates.xp) * rules.idleCapHours).toFixed(2) }
  })
  return {
    books, active: st.idle_method || '', base: rules.idleXpPerHour, rate: rates.xp.toFixed(2),
    realmFactor: 1 + rules.idleRealmBonus * realm / 100, methodFactor: 1 + pct / 100, wardFactor: k,
    hours: Math.floor(hours * 10) / 10,
    xp: Math.floor(amounts.xp),
    stones: Math.floor(amounts.stones),
    herbs: Math.floor(amounts.herbs),
    bonus: bonus || 0,
    full: hours >= rules.idleCapHours,
    cap: rules.idleCapHours,
    since: idleFrom,
    fullInMin: Math.max(0, Math.ceil((rules.idleCapHours - hours) * 60))
  }
}

// ---------- 体魄 / 地图 / 形象 / 秘境 / 斗法纯计算 ----------
const BODY_STD = {
  male: { smr: [34, 42], mr: [65, 77], bf: [15, 25] },
  female: { smr: [32, 40], mr: [62, 74], bf: [22, 32] }
}
const BODY_ATK_MAX = 15
const BODY_HP_MAX = 10
const GRADES = [
  { name: '下品', min: 0, pct: 0 }, { name: '中品', min: 60, pct: 3 },
  { name: '上品', min: 75, pct: 6 }, { name: '天品', min: 85, pct: 10 }
]

function bodyStatsOf(rec) {
  if (!rec) return { atkPct: 0, hpPct: 0, grade: 0, gradeName: GRADES[0].name, gradePct: 0, has: false }
  const num = v => (v === null || v === undefined || v === '' ? null : Number(v))
  const g = (rec.gender || rec.member_gender) === 'female' ? 'female' : 'male'
  const std = BODY_STD[g]
  const lin = (v, lo, hi) => Math.max(0, Math.min(1, (v - lo) / (hi - lo)))
  const w = num(rec.weight)
  const sm = num(rec.skeletal_muscle)
  const smr = w > 0 && sm > 0 ? Math.round(sm / w * 1000) / 10 : null
  const mr = num(rec.muscle_rate)
  const bf = num(rec.body_fat)
  let atkPct = 0
  if (smr !== null) atkPct = BODY_ATK_MAX * lin(smr, std.smr[0], std.smr[1])
  else if (mr) atkPct = BODY_ATK_MAX * lin(mr, std.mr[0], std.mr[1])
  const hpPct = bf ? BODY_HP_MAX * (1 - lin(bf, std.bf[0], std.bf[1])) : 0
  atkPct = Math.round(atkPct)
  const hp = Math.round(hpPct)
  const ds = num(rec.device_score)
  const score = ds > 0 ? ds : (atkPct + hp) / (BODY_ATK_MAX + BODY_HP_MAX) * 100
  let grade = 0
  GRADES.forEach((x, i) => { if (score >= x.min) grade = i })
  return {
    has: true, atkPct, hpPct: hp, grade, gradeName: GRADES[grade].name, gradePct: GRADES[grade].pct,
    byScore: ds > 0,
    raw: { id: rec.id, date: rec.date, gender: g, smr, muscleRate: mr, bodyFat: bf, deviceScore: ds > 0 ? ds : null }
  }
}

const MAP_REGIONS = [
  { key: 'shanmen', name: '炼体宗山门', dir: '中 · 土', realm: 0, kind: 'home', desc: '宗门所在。洞府、斗法台、藏经阁、告示栏都在山门里，回去走走。' },
  { key: 'wentian', name: '问天峰', dir: '山门主峰', realm: 0, kind: 'trib', desc: '峰顶天劫台。修为圆满、备好破境机缘，便来此渡劫。' },
  { key: 'lingu', name: '后山灵谷', dir: '东 · 木', realm: MIJING[1].realm, kind: 'mijing', chapter: 1, desc: '灵草遍地，木气最盛。秘境「后山灵谷」：赤鬃猪王。' },
  { key: 'beiming', name: '北冥寒潭', dir: '北 · 水', realm: MIJING[2].realm, kind: 'mijing', chapter: 2, desc: '潭底沉着北海龙宫的残殿。秘境「寒潭水府」：玄冰蛟。' },
  { key: 'wanjian', name: '万剑山', dir: '西 · 金', realm: 1, kind: 'school', school: 'jian', desc: '古剑插满山岩，剑修由此入门：筑基起可在剑阁修《青莲剑歌》。练力量的日子，这里多半会冒出奇遇。' },
  { key: 'luoxia', name: '落霞古道', dir: '西南', realm: 1, kind: 'soon', desc: '散修往来的古道，常有劫修拦路。跑步、骑车、走路的日子，这里多半会冒出奇遇。' },
  { key: 'zixiao', name: '紫霄峰', dir: '东北', realm: 2, kind: 'school', school: 'fu', desc: '云海之上的静修之地，符修由此入门：筑基起可在紫霄峰修《太乙灵符真解》。静修的日子，这里也会生出心魔奇遇。' },
  { key: 'fangshi', name: '青石坊市', dir: '南 · 山脚', realm: 1, kind: 'market', desc: '山脚下的热闹坊市。摆摊老者、药姑药铺、血煞暗市按你的善恶与声望论价，更可与同门互通有无、流派互助。' },
  { key: 'yanyu', name: '炎狱火山', dir: '南疆 · 火', realm: MIJING[3].realm, kind: 'mijing', chapter: 3, school: 'dan', desc: '岩浆在山腹里翻滚，丹鼎阁就在火山脚下（筑基起可拜入丹修）。秘境「炎狱火山」：赤焰蟾王。' },
  { key: 'jinge', name: '金戈古战场', dir: '西金 · 古墟', realm: MIJING[4].realm, kind: 'mijing', chapter: 4, desc: '万载古战墟，残剑插满黄沙。秘境「金戈古战场」：战魂将军（元婴起可入，剑意自天而落）。' },
  { key: 'xuesha', name: '血煞谷', dir: '西北', realm: 3, kind: 'soon', desc: '血煞魔门盘踞之地，恶名在外者的去处。金丹起可在此触发「血煞暗约」奇遇。' },
  { key: 'penglai', name: '蓬莱遗府', dir: '东南 · 海外', realm: 1, kind: 'legacy', desc: '海外仙山与宗门道统碑所在。元婴真君可自创仙术留道统，后世弟子可参悟前辈绝学、访贤问道。' }
]
const MAP_ART = {
  url: '/xiu/map/world.png', v: 1, w: 384, h: 680,
  spots: {
    xuesha: { x: 0, y: 0, w: 135, h: 185, lx: 64, ly: 92 },
    jinge: { x: 0, y: 186, w: 135, h: 108, lx: 66, ly: 226 },
    beiming: { x: 135, y: 0, w: 170, h: 112, lx: 222, ly: 52 },
    zixiao: { x: 300, y: 0, w: 84, h: 200, lx: 343, ly: 62 },
    wentian: { x: 150, y: 118, w: 140, h: 172, lx: 186, ly: 196 },
    shanmen: { x: 150, y: 296, w: 150, h: 200, lx: 225, ly: 462 },
    wanjian: { x: 0, y: 296, w: 122, h: 180, lx: 52, ly: 300 },
    lingu: { x: 300, y: 220, w: 84, h: 260, lx: 343, ly: 268 },
    luoxia: { x: 0, y: 478, w: 145, h: 180, lx: 64, ly: 586 },
    fangshi: { x: 150, y: 530, w: 140, h: 100, lx: 222, ly: 532 },
    penglai: { x: 290, y: 520, w: 94, h: 140, lx: 346, ly: 646 },
    yanyu: { x: 150, y: 632, w: 140, h: 48, lx: 222, ly: 648 }
  }
}

const HAIRS = [
  { key: 'topknot', name: '黑' }, { key: 'topknot_brown', name: '棕' },
  { key: 'topknot_silver', name: '银' }, { key: 'topknot_navy', name: '藏青' }
]
const LOOK_FREE = 3
const LOOK_COST = 50

function lookView(st, gender, combat) {
  const used = Number(st && st.look_changes) || 0
  const freeN = combat && combat.lookFree !== undefined ? combat.lookFree : LOOK_FREE
  const costN = combat && combat.lookCost !== undefined ? combat.lookCost : LOOK_COST
  return {
    figure: figureOf(st, gender),
    hair: (st && HAIRS.some(h => h.key === st.hair)) ? st.hair : 'topknot',
    freeLeft: Math.max(0, freeN - used),
    cost: used >= freeN ? costN : 0,
    nextCost: costN,
    hairs: HAIRS
  }
}

function starsOf(win, ms, hpPct) {
  if (!win) return 0
  return 1 + (hpPct >= 50 ? 1 : 0) + (ms > 0 && ms <= 180e3 ? 1 : 0)
}

function pidOf(openid) {
  return crypto.createHash('sha256').update('xiu-duel:' + openid).digest('hex').slice(0, 16)
}

function mainElem(spells) {
  const n = {}
  for (const s of spells) {
    const d = SPELL_BY_KEY.get(s.key || s)
    if (d && d.elem) n[d.elem] = (n[d.elem] || 0) + 1
  }
  let best = ''
  let bn = 0
  for (const s of spells) {
    const d = SPELL_BY_KEY.get(s.key || s)
    if (d && d.elem && n[d.elem] > bn) { bn = n[d.elem]; best = d.elem }
  }
  return best
}

function capAdvantage(a, b) {
  const pa = a.maxHp * a.atk
  const pb = b.maxHp * b.atk
  const cap = (x, ratio) => {
    const f = Math.sqrt(1.3 / ratio)
    x.maxHp = Math.round(x.maxHp * f)
    x.atk = Math.round(x.atk * f)
  }
  if (pa > pb * 1.3) cap(a, pa / pb)
  else if (pb > pa * 1.3) cap(b, pb / pa)
}

module.exports = {
  RULES_KEY, SPONSOR_KEY, DEFAULT_SPONSOR, normalizeSponsor,
  CACHE_MS, ALL_SYNC_MS, LEDGER_PAGE,
  REALMS, LAYERS, MAX_LEVEL, SOURCE_NAMES, DEFAULT_RULES, RULE_FIELDS, RULE_GROUPS,
  MIJING, TRIBS, ELEMS, BEATS, SPELLS, SPELL_BY_KEY, SPELL_MAX_LV,
  SCHOOLS, DAN_RECIPES, FU_RECIPES, SCHOOL_REALM, SCHOOL_JOIN, SCHOOL_SWITCH, BENMING_CRIT,
  schoolOf, zhenMaxOf, danMaxOf, fuMaxOf, danMasteryOf, fuCdRedOf, idleBonusOf,
  slotsOf, upgradeCost, spellPower, loadoutOf,
  ITEM_SLOTS, SLOT_BY_ID, QUALITY, QUALITY_COLOR, STAT_NAME, SALVAGE, BAG_CAP,
  WEAPON_KINDS, WEAPON_BY_TYPE, ART_VERSION, AURA, FEMALE_ART,
  statText, rollItem, rollQuality, inferWeaponType, itemView,
  validThresholds, normalizeRules, rulesDescribe,
  realmOf, effCap, realmCapped, xpProgressOf, levelName, lookOf, figureOf, artOf,
  mondayOf, addDays, daysBetween, isDate, checkinScore, checkinValue, checkinNote,
  IDLE_METHODS, methodPct, idleAmounts, idleRates, activePct, idleView,
  BODY_STD, BODY_ATK_MAX, BODY_HP_MAX, GRADES, bodyStatsOf,
  MAP_REGIONS, MAP_ART, HAIRS, LOOK_FREE, LOOK_COST, lookView,
  starsOf, pidOf, mainElem, capAdvantage
}
