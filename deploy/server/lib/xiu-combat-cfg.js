// 炼体宗 · 技能与战斗参数配置（存 config 表 key = 'xiu_combat'，管理页可动态调整，下一场战斗即生效）
const { query } = require('./db')
const { fail, configGet } = require('./common')

const COMBAT_KEY = 'xiu_combat'
const CACHE_MS = 5000

const DEFAULT_COMBAT = {
  // 法术成长与通用
  spellMaxLv: 5,
  spellLevelStep: 15,      // 每升一级增幅（%）
  spellCostBase: 30,       // 升级灵石系数（30 × 当前等级）
  // 身法 · 缩地成寸
  dashCd: 4,
  dashMax: 2,
  dashInvul: 0.34,
  dashGap: 0.22,
  // 蓄力通用（满级火弹术 / 玄冰锥）
  chargeMaxSec: 3,
  chargeT2Sec: 2,
  chargeT3Sec: 3,
  chargeInterrupt: 1,      // 1 = 受击打断蓄力，0 = 不打断
  // 火弹术
  fireballCd: 4,
  fireballDmg: 4.3,
  fireballSplashPct: 50,
  fireballCrit1: 30,       // 瞬放暴击率 %
  fireballCrit2: 60,       // 2秒蓄力暴击率 %
  fireballCrit3: 90,       // 3秒蓄力暴击率 %
  fireballDmg2: 2.0,       // 2秒蓄力伤害倍率
  fireballDmg3: 3.0,       // 3秒蓄力伤害倍率
  fireballScale2: 1.25,    // 2秒蓄力体积倍率
  fireballScale3: 1.5,     // 3秒蓄力体积倍率
  // 玄冰锥
  iceCd: 5,
  iceDmg: 3.0,
  iceFreezePct: 30,        // 瞬放冻住几率 %
  iceFreezeSec: 3.5,       // 瞬放小怪冻住秒数
  iceSlowSec: 2.5,         // 命中减速持续秒数
  iceDmg2: 1.2,            // 2秒蓄力伤害倍率
  iceDmg3: 1.45,           // 3秒蓄力伤害倍率
  iceT2FreezeSec: 3.0,     // 2秒蓄力100%冻住秒数
  iceRingR: 88,            // 3秒冰环半径
  iceRingFreezePct: 30,    // 3秒冰环冻住几率 %
  iceRingFreezeSec: 2.0,   // 3秒冰环冻住秒数
  iceRingSlowPct: 70,      // 3秒冰环减速比例 %
  iceRingSlowSec: 5.0,     // 3秒冰环减速秒数
  // 回春术
  healCd: 14,
  healBasePct: 20,         // 1级回复最大生命 %
  healDur: 5,              // 回复持续秒数
  healDuelPct: 70,         // 斗法模式回复比例 %
  healInterrupt: 1,        // 1 = 受击中止回复，0 = 不中止
  // 其它主动法术
  guardCd: 15,
  guardDur: 3.0,
  guardDmgPct: 50,         // 金刚护体期间承伤比例 %（50 = 减伤一半）
  spikeCd: 6,
  spikeDmg: 3.5,
  vineCd: 9,
  vineDmg: 1.6,
  vineRootSec: 1.5,
  palmCd: 8,
  palmDmg: 4.1,
  palmStunSec: 1.0,
  shieldCd: 16,
  shieldPct: 25,           // 玄水罩护盾占最大生命 %
  shieldDur: 6.0,
  swordCd: 14,
  swordDmg: 1.1,
  swordDur: 8.0,
  swordTickSec: 0.6,
  // 元婴期四门主动仙术
  zhenhuoCd: 12,
  zhenhuoDmg: 1.8,         // 三昧真火每跳伤害倍率（持续 5 秒约 10 跳）
  zhenhuoDur: 5.0,
  yishanCd: 14,
  yishanDmg: 5.2,          // 移山术巨岩砸落倍率
  yishanStunSec: 1.8,
  yinleiCd: 11,
  yinleiDmg: 2.3,          // 引雷诀单道雷倍率（共 3 道）
  fatianCd: 22,
  fatianDur: 8.0,
  fatianAtkPct: 35,        // 法天象地攻击增幅 %
  fatianDrPct: 30,         // 法天象地减伤 %
  customCd: 16,            // 自创道统仙术冷却(秒)
  // 普攻、连招与暴击
  comboBonus3: 1.35,
  comboBonus6: 1.9,
  burstMul3: 0.45,
  burstMul6: 0.95,
  critDmgMul: 1.8,
  flyDmgK: 0.72,
  // 剑修 / 阵修流派
  jianMax: 5,
  jianSplitDmg: 1.3,
  jianSplitWin: 3.0,
  benmingCrit: 3,          // 本命剑每大境界暴击率加成 %
  zhenCd: 1,
  zhenR: 90,
  zhenRegenPct: 1.0,       // 阵内每秒回复生命 %
  zhenSlowPct: 30,         // 阵内敌方减速 %
  zhenHpPct: 20,           // 阵眼耐久占最大生命 %
  schoolJoin: 100,         // 流派入门灵石
  schoolSwitch: 200,       // 流派转修灵石
  // 三期流派：丹修 / 符修与战斗功法
  danCd: 12,               // 丹修·丹火/战丹冷却(秒)
  danHealPct: 22,          // 丹修·回春丹瞬间回血(%)
  danAtkBuffPct: 28,       // 丹修·赤焰狂体丹攻击增幅(%)
  danShieldPct: 30,        // 丹修·玄甲护心丹护盾生命(%)
  danBuffDur: 10,          // 丹修·增益持续时间(秒)
  danMasteryPct: 20,       // 丹修·筑基起回春与丹效增幅基数(%)
  fuCd: 5,                 // 符修·本命灵符冷却(秒)
  fuDmg: 3.8,              // 符修·天雷火符伤害倍率
  fuStunSec: 1.4,          // 符修·镇妖定身符眩晕时长(秒)
  fuShieldPct: 26,         // 符修·金刚护身符护盾生命(%)
  fuCdRedPct: 8,           // 符修·筑基起法术冷却缩减基数(%)
  gongfaMul: 1.0,          // 战斗功法属性全局倍率
  // 首领、五行与基础属性
  bossSkillDmgMul: 1.0,    // 首领技能伤害全局倍率
  elemBeatPct: 30,         // 五行克制增伤 %
  elemWeakPct: 15,         // 五行被克减伤 %
  baseHp: 300,
  hpPerRealm: 60,
  baseAtk: 20,
  atkPerRealm: 5,
  lookFree: 3,             // 免费改形象次数
  lookCost: 50,            // 超过免费次数改形象花费灵石
  resultDelaySec: 1.0      // 打斗结束后延迟多少秒弹出结算界面
}

// [key, name, min, max, step]
const COMBAT_FIELDS = [
  // 法术成长
  ['spellMaxLv', '法术最高等级', 1, 10, 1],
  ['spellLevelStep', '每升1级威力增幅(%)', 0, 100, 1],
  ['spellCostBase', '升级灵石基数(×等级)', 0, 500, 1],
  // 缩地成寸
  ['dashCd', '单层冷却(秒)', 0.5, 30, 0.1],
  ['dashMax', '最大充能层数', 1, 5, 1],
  ['dashInvul', '闪避无敌时长(秒)', 0.05, 2, 0.01],
  ['dashGap', '连用最短间隔(秒)', 0.05, 2, 0.01],
  // 蓄力通用
  ['chargeMaxSec', '最大蓄力时长(秒)', 1, 10, 0.1],
  ['chargeT2Sec', '二档蓄力阈值(秒)', 0.5, 8, 0.1],
  ['chargeT3Sec', '三档蓄力阈值(秒)', 1, 10, 0.1],
  ['chargeInterrupt', '受击打断蓄力(1是/0否)', 0, 1, 1],
  // 火弹术
  ['fireballCd', '冷却(秒)', 0.5, 60, 0.1],
  ['fireballDmg', '基础伤害倍率', 0.1, 30, 0.1],
  ['fireballSplashPct', '爆炸溅射伤害(%)', 0, 200, 1],
  ['fireballCrit1', '瞬放暴击率(%)', 0, 100, 1],
  ['fireballCrit2', '2秒蓄力暴击率(%)', 0, 100, 1],
  ['fireballCrit3', '3秒蓄力暴击率(%)', 0, 100, 1],
  ['fireballDmg2', '2秒蓄力伤害倍率', 1, 10, 0.05],
  ['fireballDmg3', '3秒蓄力伤害倍率', 1, 15, 0.05],
  ['fireballScale2', '2秒蓄力体积倍率', 1, 4, 0.05],
  ['fireballScale3', '3秒蓄力体积倍率', 1, 4, 0.05],
  // 玄冰锥
  ['iceCd', '冷却(秒)', 0.5, 60, 0.1],
  ['iceDmg', '基础伤害倍率', 0.1, 30, 0.1],
  ['iceFreezePct', '瞬放冻住几率(%)', 0, 100, 1],
  ['iceFreezeSec', '瞬放小怪冻住(秒)', 0.2, 15, 0.1],
  ['iceSlowSec', '命中减速时长(秒)', 0.2, 15, 0.1],
  ['iceDmg2', '2秒蓄力伤害倍率', 1, 10, 0.05],
  ['iceDmg3', '3秒蓄力伤害倍率', 1, 10, 0.05],
  ['iceT2FreezeSec', '2秒必冻时长(秒)', 0.5, 15, 0.1],
  ['iceRingR', '3秒冰环半径(像素)', 20, 240, 1],
  ['iceRingFreezePct', '3秒冰环冻住几率(%)', 0, 100, 1],
  ['iceRingFreezeSec', '3秒冰环冻住时长(秒)', 0.2, 15, 0.1],
  ['iceRingSlowPct', '3秒冰环减速比例(%)', 0, 95, 1],
  ['iceRingSlowSec', '3秒冰环减速时长(秒)', 0.5, 20, 0.1],
  // 回春术
  ['healCd', '冷却(秒)', 1, 60, 0.1],
  ['healBasePct', '1级总回复生命(%)', 1, 100, 1],
  ['healDur', '持续时间(秒)', 1, 20, 0.1],
  ['healDuelPct', '斗法回复比例(%)', 10, 100, 1],
  ['healInterrupt', '受击中止回春(1是/0否)', 0, 1, 1],
  // 金刚护体 / 戊土锥 / 缚灵藤 / 掌心雷 / 玄水罩 / 御剑术
  ['guardCd', '金刚护体·冷却(秒)', 1, 60, 0.1],
  ['guardDur', '金刚护体·基础时长(秒)', 0.5, 15, 0.1],
  ['guardDmgPct', '金刚护体·承伤比例(%)', 10, 100, 1],
  ['spikeCd', '戊土锥·冷却(秒)', 0.5, 60, 0.1],
  ['spikeDmg', '戊土锥·伤害倍率', 0.1, 30, 0.1],
  ['vineCd', '缚灵藤·冷却(秒)', 0.5, 60, 0.1],
  ['vineDmg', '缚灵藤·伤害倍率', 0.1, 30, 0.1],
  ['vineRootSec', '缚灵藤·定身时长(秒)', 0.2, 10, 0.1],
  ['palmCd', '掌心雷·冷却(秒)', 0.5, 60, 0.1],
  ['palmDmg', '掌心雷·伤害倍率', 0.1, 30, 0.1],
  ['palmStunSec', '掌心雷·眩晕时长(秒)', 0.2, 10, 0.1],
  ['shieldCd', '玄水罩·冷却(秒)', 1, 60, 0.1],
  ['shieldPct', '玄水罩·护盾生命(%)', 5, 100, 1],
  ['shieldDur', '玄水罩·持续时间(秒)', 1, 20, 0.1],
  ['swordCd', '御剑术·冷却(秒)', 1, 60, 0.1],
  ['swordDmg', '御剑术·单次伤害倍率', 0.1, 20, 0.1],
  ['swordDur', '御剑术·持续时间(秒)', 1, 30, 0.1],
  ['swordTickSec', '御剑术·追击间隔(秒)', 0.1, 5, 0.05],
  // 元婴期仙术
  ['zhenhuoCd', '三昧真火·冷却(秒)', 2, 60, 0.5],
  ['zhenhuoDmg', '三昧真火·单跳倍率', 0.2, 15, 0.1],
  ['zhenhuoDur', '三昧真火·持续(秒)', 1, 15, 0.5],
  ['yishanCd', '移山术·冷却(秒)', 2, 60, 0.5],
  ['yishanDmg', '移山术·砸落倍率', 0.5, 25, 0.1],
  ['yishanStunSec', '移山术·眩晕时长(秒)', 0.3, 6, 0.1],
  ['yinleiCd', '引雷诀·冷却(秒)', 2, 60, 0.5],
  ['yinleiDmg', '引雷诀·单雷倍率', 0.3, 15, 0.1],
  ['fatianCd', '法天象地·冷却(秒)', 5, 90, 0.5],
  ['fatianDur', '法天象地·持续(秒)', 2, 20, 0.5],
  ['fatianAtkPct', '法天象地·增攻(%)', 5, 100, 1],
  ['fatianDrPct', '法天象地·减伤(%)', 5, 70, 1],
  // 普攻与连招
  ['comboBonus3', '3连重击伤害倍率', 1, 5, 0.05],
  ['comboBonus6', '6连终结伤害倍率', 1, 6, 0.05],
  ['burstMul3', '3连冲击波倍率', 0, 5, 0.05],
  ['burstMul6', '6连天剑坠/崩山倍率', 0, 5, 0.05],
  ['critDmgMul', '暴击伤害倍率', 1, 5, 0.05],
  ['flyDmgK', '御剑飞砍伤害系数', 0.1, 3, 0.02],
  // 剑修与阵修
  ['jianMax', '剑修·最大剑意层数', 1, 10, 1],
  ['jianSplitDmg', '剑分三光·单剑倍率', 0.1, 10, 0.05],
  ['jianSplitWin', '天剑坠派生窗口(秒)', 0.5, 10, 0.1],
  ['benmingCrit', '本命剑每境暴击(%)', 0, 20, 0.5],
  ['zhenCd', '阵修·布阵冷却(秒)', 0.2, 30, 0.1],
  ['zhenR', '阵眼作用半径(像素)', 30, 220, 1],
  ['zhenRegenPct', '阵内每秒回血(%)', 0, 10, 0.1],
  ['zhenSlowPct', '阵内敌减速(%)', 0, 80, 1],
  ['zhenHpPct', '阵眼耐久生命(%)', 5, 100, 1],
  ['schoolJoin', '流派入门灵石', 0, 5000, 1],
  ['schoolSwitch', '流派转修灵石', 0, 5000, 1],
  // 三期流派：丹修 / 符修与功法
  ['danCd', '丹修·战丹冷却(秒)', 1, 60, 0.5],
  ['danHealPct', '丹修·回春丹回血(%)', 5, 80, 1],
  ['danAtkBuffPct', '丹修·狂体丹增攻(%)', 5, 100, 1],
  ['danShieldPct', '丹修·护心丹护盾(%)', 5, 100, 1],
  ['danBuffDur', '丹修·增益时长(秒)', 2, 30, 0.5],
  ['danMasteryPct', '丹修·基础丹效增幅(%)', 0, 100, 1],
  ['fuCd', '符修·灵符冷却(秒)', 1, 60, 0.5],
  ['fuDmg', '符修·天雷火符倍率', 0.5, 20, 0.1],
  ['fuStunSec', '符修·镇妖符定身(秒)', 0.2, 6, 0.1],
  ['fuShieldPct', '符修·金刚符护盾(%)', 5, 100, 1],
  ['fuCdRedPct', '符修·基础减冷却(%)', 0, 40, 1],
  ['gongfaMul', '战斗功法全局倍率', 0.2, 3, 0.05],
  ['customCd', '自创道统仙术冷却(秒)', 4, 60, 0.5],
  // 首领、五行与人物基础
  ['bossSkillDmgMul', '首领技能全局伤害倍率', 0.2, 5, 0.05],
  ['elemBeatPct', '五行克制增伤(%)', 0, 100, 1],
  ['elemWeakPct', '五行被克减伤(%)', 0, 80, 1],
  ['baseHp', '淬体基础生命', 50, 5000, 10],
  ['hpPerRealm', '每大境界新增生命', 10, 2000, 5],
  ['baseAtk', '淬体基础攻击', 5, 500, 1],
  ['atkPerRealm', '每大境界新增攻击', 1, 200, 1],
  ['lookFree', '免费改形象次数', 0, 50, 1],
  ['lookCost', '改形象花费灵石', 0, 1000, 1],
  ['resultDelaySec', '打斗后延迟出结算(秒)', 0, 5, 0.1]
]

const COMBAT_GROUPS = [
  { name: '法术成长与身法「缩地成寸」', hint: '法术等级成长规则与 2 层充能身法',
    keys: ['spellMaxLv', 'spellLevelStep', 'spellCostBase', 'dashCd', 'dashMax', 'dashInvul', 'dashGap'] },
  { name: '满级蓄力通用', hint: '火弹术 / 玄冰锥满级长按蓄力参数',
    keys: ['chargeMaxSec', 'chargeT2Sec', 'chargeT3Sec', 'chargeInterrupt'] },
  { name: '火弹术', hint: '基础倍率、爆炸溅射与三档蓄力暴击/伤害/体积',
    keys: ['fireballCd', 'fireballDmg', 'fireballSplashPct', 'fireballCrit1', 'fireballCrit2', 'fireballCrit3', 'fireballDmg2', 'fireballDmg3', 'fireballScale2', 'fireballScale3'] },
  { name: '玄冰锥', hint: '基础冰冻与满级 2 秒必冻 / 3 秒范围冰环',
    keys: ['iceCd', 'iceDmg', 'iceFreezePct', 'iceFreezeSec', 'iceSlowSec', 'iceDmg2', 'iceDmg3', 'iceT2FreezeSec', 'iceRingR', 'iceRingFreezePct', 'iceRingFreezeSec', 'iceRingSlowPct', 'iceRingSlowSec'] },
  { name: '回春术', hint: '持续回复与受击中止控制',
    keys: ['healCd', 'healBasePct', 'healDur', 'healDuelPct', 'healInterrupt'] },
  { name: '其余主动法术', hint: '金刚护体 / 戊土锥 / 缚灵藤 / 掌心雷 / 玄水罩 / 御剑术',
    keys: ['guardCd', 'guardDur', 'guardDmgPct', 'spikeCd', 'spikeDmg', 'vineCd', 'vineDmg', 'vineRootSec', 'palmCd', 'palmDmg', 'palmStunSec', 'shieldCd', 'shieldPct', 'shieldDur', 'swordCd', 'swordDmg', 'swordDur', 'swordTickSec'] },
  { name: '元婴上乘仙术与自创道统', hint: '三昧真火 / 移山术 / 引雷诀 / 法天象地 / 自创道统',
    keys: ['zhenhuoCd', 'zhenhuoDmg', 'zhenhuoDur', 'yishanCd', 'yishanDmg', 'yishanStunSec', 'yinleiCd', 'yinleiDmg', 'fatianCd', 'fatianDur', 'fatianAtkPct', 'fatianDrPct', 'customCd'] },
  { name: '普攻、连招与流派（剑修 / 阵修）', hint: '三连 / 六连倍率、剑意与剑分三光、阵眼参数、流派入门与转修费用',
    keys: ['comboBonus3', 'comboBonus6', 'burstMul3', 'burstMul6', 'critDmgMul', 'flyDmgK', 'jianMax', 'jianSplitDmg', 'jianSplitWin', 'benmingCrit', 'zhenCd', 'zhenR', 'zhenRegenPct', 'zhenSlowPct', 'zhenHpPct', 'schoolJoin', 'schoolSwitch'] },
  { name: '三期流派（丹修 / 符修）与功法', hint: '丹修战丹疗效/冷却/增幅、符修本命灵符威力/控制/减CD、战斗功法全局倍率',
    keys: ['danCd', 'danHealPct', 'danAtkBuffPct', 'danShieldPct', 'danBuffDur', 'danMasteryPct', 'fuCd', 'fuDmg', 'fuStunSec', 'fuShieldPct', 'fuCdRedPct', 'gongfaMul'] },
  { name: '首领、五行与基础属性', hint: '首领全局技能伤害系数、五行克制、各境界基础血攻与改形象费用',
    keys: ['bossSkillDmgMul', 'elemBeatPct', 'elemWeakPct', 'baseHp', 'hpPerRealm', 'baseAtk', 'atkPerRealm', 'lookFree', 'lookCost', 'resultDelaySec'] }
]

let combatCache = { at: 0, value: null }

function roundStep(val, step) {
  if (!step || step >= 1) return Math.round(val)
  const dec = Math.max(0, (String(step).split('.')[1] || '').length)
  const f = Math.pow(10, dec)
  return Math.round(val * f) / f
}

function normalizeCombat(raw) {
  const r = raw && typeof raw === 'object' ? raw : {}
  const out = {}
  for (const [key, , min, max, step] of COMBAT_FIELDS) {
    const n = Number(r[key])
    out[key] = Number.isFinite(n) && n >= min && n <= max ? roundStep(n, step) : DEFAULT_COMBAT[key]
  }
  if (out.chargeT2Sec > out.chargeMaxSec) out.chargeT2Sec = out.chargeMaxSec
  if (out.chargeT3Sec > out.chargeMaxSec) out.chargeT3Sec = out.chargeMaxSec
  if (out.chargeT3Sec < out.chargeT2Sec) out.chargeT3Sec = out.chargeT2Sec
  out.updatedAt = Number(r.updatedAt) || 0
  return out
}

async function combatGet() {
  if (combatCache.value && Date.now() - combatCache.at < CACHE_MS) return combatCache.value
  const value = normalizeCombat(await configGet(COMBAT_KEY))
  combatCache = { at: Date.now(), value }
  return value
}

async function combatSet(input) {
  const src = input && typeof input === 'object' ? input : {}
  const next = {}
  for (const [key, name, min, max, step] of COMBAT_FIELDS) {
    const n = Number(src[key])
    if (!Number.isFinite(n) || n < min || n > max) fail(name + ' 须在 ' + min + '~' + max + ' 之间')
    next[key] = roundStep(n, step)
  }
  if (next.chargeT2Sec > next.chargeMaxSec) fail('二档蓄力阈值不能大于最大蓄力时长')
  if (next.chargeT3Sec > next.chargeMaxSec) fail('三档蓄力阈值不能大于最大蓄力时长')
  if (next.chargeT3Sec < next.chargeT2Sec) fail('三档蓄力阈值不能小于二档蓄力阈值')
  next.updatedAt = Date.now()
  await query(
    'insert into config (key, value) values ($1, $2) on conflict (key) do update set value = excluded.value',
    [COMBAT_KEY, JSON.stringify(next)]
  )
  combatCache = { at: 0, value: null }
  return normalizeCombat(next)
}

function combatDescribe() {
  const fields = COMBAT_FIELDS.map(([key, name, min, max, step]) => ({
    key, name, min, max, step, def: DEFAULT_COMBAT[key]
  }))
  return {
    fields,
    groups: COMBAT_GROUPS.map(g => Object.assign({}, g)),
    defaults: DEFAULT_COMBAT
  }
}

module.exports = {
  COMBAT_KEY,
  DEFAULT_COMBAT,
  COMBAT_FIELDS,
  COMBAT_GROUPS,
  normalizeCombat,
  combatGet,
  combatSet,
  combatDescribe
}
