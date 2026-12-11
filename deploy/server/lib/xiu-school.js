// 炼体宗 · 流派系统（剑修 / 阵修 / 丹修 / 符修）
//
// 规则：
//   筑基起自选主修一门，同时只修一门。入门各 SCHOOL_JOIN 灵石；转修 SCHOOL_SWITCH 灵石，修过的流派记在 xiu_state.schools（进度保留）。
//   奇遇旧缘免入门费：
//     - 残剑客拜师（沈青崖 master 标记）→ 剑修免费入门；坟前静坐（jianyi）→ 开局 1 层剑意
//     - 假丹案学炼丹（药姑 student 标记）→ 丹修免费入门；药姑相助/学徒（yaoguGrace）→ 开局 +1 丹火充能
//     - 云海心魔拜师（玄微 disciple 标记）→ 符修免费入门；斩/和解心魔（xuanweiCalm）→ 开局 +1 本命灵符
//   丹修可在丹鼎炉炼制战丹（回春丹 / 赤焰狂体丹 / 玄甲护心丹）及每周 1 颗凝元丹。
//   符修可在画符台画制真符（天雷火符 / 金刚护身符 / 镇妖定身符）。
const { query, tx } = require('./db')
const { need, fail, newId } = require('./common')
const xiu = require('./xiu')
const X = xiu.internal

const NAMES = { jian: '剑修', zhen: '阵修', dan: '丹修', fu: '符修' }

function isFreeFirstJoin(target, marks) {
  if (!marks) return false
  if (target === 'jian' && marks.master) return true
  if (target === 'dan' && marks.yaoguStudent) return true
  if (target === 'fu' && marks.xuanweiDisciple) return true
  return false
}

// 入门 / 转修要多少灵石：已经在修 → null；有对应奇遇师缘且第一次修该门 → 0
function costOf(cur, learned, target, marksOrMaster, cfg) {
  if (cur === target) return null
  const marks = typeof marksOrMaster === 'object' && marksOrMaster !== null
    ? marksOrMaster
    : { master: !!marksOrMaster }
  if (isFreeFirstJoin(target, marks) && learned.indexOf(target) < 0) return 0
  const joinCost = cfg && cfg.schoolJoin !== undefined ? cfg.schoolJoin : X.SCHOOL_JOIN
  const switchCost = cfg && cfg.schoolSwitch !== undefined ? cfg.schoolSwitch : X.SCHOOL_SWITCH
  return cur || learned.indexOf(target) >= 0 ? switchCost : joinCost
}

function pouchOf(raw) {
  const out = {}
  if (!raw || typeof raw !== 'object') return out
  for (const k of Object.keys(raw)) {
    const n = Math.floor(Number(raw[k]) || 0)
    if (n > 0) out[k] = n
  }
  return out
}

async function viewOf(me) {
  const now = Date.now()
  await X.syncMembers([me._id], now)
  const [rules, combat] = await Promise.all([X.rulesGet(), X.combatGet()])
  const st = await X.stateOf(me._id)
  const status = X.realmCapped(st.total, st.realm_cap, rules.thresholds)
  const realm = status.realm
  const [marks, wallet, gear] = await Promise.all([X.schoolMarks(me._id), X.walletOf(me._id), X.gearTotals(me._id)])
  const cur = X.schoolOf(st, realm)
  const learned = Array.isArray(st.schools) ? st.schools.filter(k => X.SCHOOLS[k]) : []
  const open = realm >= X.SCHOOL_REALM
  const thisWeek = X.mondayOf(X.cnDate(now))
  const danPouch = pouchOf(st.dan_pouch)
  const fuPouch = pouchOf(st.fu_pouch)
  const danEquip = X.DAN_RECIPES.some(r => r.kind === 'battle' && r.key === st.dan_equip) ? st.dan_equip : 'huichun'
  const fuEquip = X.FU_RECIPES.some(r => r.key === st.fu_equip) ? st.fu_equip : 'leihuo'
  const nyCraftedThisWeek = (st.dan_ny_week || '') === thisWeek

  return {
    realm, realmName: status.fullName, open, needName: X.REALMS[X.SCHOOL_REALM],
    current: cur, learned,
    stones: wallet.stones, herbs: wallet.herbs, pills: wallet.pills,
    master: marks.master, jianyi: marks.jianyi,
    yaoguStudent: marks.yaoguStudent, yaoguGrace: marks.yaoguGrace,
    xuanweiDisciple: marks.xuanweiDisciple, xuanweiCalm: marks.xuanweiCalm,
    dan: {
      equipped: danEquip,
      pouch: danPouch,
      nyCraftedThisWeek,
      recipes: X.DAN_RECIPES.map(r => ({
        key: r.key, name: r.name, kind: r.kind, herbs: r.herbs, stones: r.stones, yield: r.yield,
        desc: r.desc, count: r.kind === 'xp' ? wallet.pills : (danPouch[r.key] || 0),
        equipped: r.kind === 'battle' && danEquip === r.key,
        weeklyLimitReached: r.key === 'ningyuan' && nyCraftedThisWeek
      }))
    },
    fu: {
      equipped: fuEquip,
      pouch: fuPouch,
      recipes: X.FU_RECIPES.map(r => ({
        key: r.key, name: r.name, stones: r.stones, herbs: r.herbs, yield: r.yield,
        desc: r.desc, count: fuPouch[r.key] || 0,
        equipped: fuEquip === r.key
      }))
    },
    schools: Object.keys(X.SCHOOLS).map(k => {
      const S = X.SCHOOLS[k]
      const out = {
        key: k, name: S.name, art: S.art, where: S.where, role: S.role, desc: S.desc,
        mine: cur === k, learned: learned.indexOf(k) >= 0,
        cost: costOf(cur, learned, k, marks, combat),
        switching: !!cur && cur !== k
      }
      if (k === 'jian') {
        out.benming = open ? (combat.benmingCrit !== undefined ? combat.benmingCrit : X.BENMING_CRIT) * (realm - X.SCHOOL_REALM + 1) : 0
        out.hasSword = gear.weaponQ >= 0 && gear.weaponType === 'sword'
        out.note = marks.master ? '你拜过沈青崖为师，他传的《青莲剑歌》不收灵石。' : ''
        if (marks.jianyi) out.note += '你在北山坟前悟过一缕剑意：每场开局自带 1 层剑意。'
      } else if (k === 'zhen') {
        out.zhenMax = open ? X.zhenMaxOf(realm) : 0
        out.idleBonus = open ? X.zhenMaxOf(realm) * 10 : 0
      } else if (k === 'dan') {
        out.danMax = open ? (X.danMaxOf(realm) + (marks.yaoguGrace ? 1 : 0)) : 0
        out.danMastery = open ? X.danMasteryOf(realm, combat) : 0
        out.note = marks.yaoguStudent ? '你在假丹案中向药姑学过辨药炼丹，丹鼎阁免收入门灵石。' : ''
        if (marks.yaoguGrace) out.note += '药姑赠你一缕丹道灵韵：每场开局丹火充能 +1。'
      } else if (k === 'fu') {
        out.fuMax = open ? (X.fuMaxOf(realm) + (marks.xuanweiCalm ? 1 : 0)) : 0
        out.fuCdRed = open ? X.fuCdRedOf(realm, combat) : 0
        out.note = marks.xuanweiDisciple ? '你曾在紫霄峰拜玄微道人为师，免收入门灵石。' : ''
        if (marks.xuanweiCalm) out.note += '你曾破除紫霄心魔，心静符明：每场开局本命灵符 +1 张。'
      }
      return out
    })
  }
}

async function xiuSchool({ me }) {
  need(me, 'member')
  await X.needBody(me)
  return viewOf(me)
}

async function xiuSchoolJoin({ me, data }) {
  need(me, 'member')
  await X.needBody(me)
  const target = String((data && data.school) || '')
  if (!X.SCHOOLS[target]) fail('没有这个流派')
  const now = Date.now()
  await X.syncMembers([me._id], now)
  const [rules, combat] = await Promise.all([X.rulesGet(), X.combatGet()])
  const marks = await X.schoolMarks(me._id)
  await query('insert into xiu_state (openid) values ($1) on conflict (openid) do nothing', [me._id])
  const res = await tx(async c => {
    // 锁住修炼状态行：入门 / 转修和扣灵石串行
    const st = (await c.query('select * from xiu_state where openid = $1 for update', [me._id])).rows[0]
    const realm = X.realmCapped(st.total, st.realm_cap, rules.thresholds).realm
    if (realm < X.SCHOOL_REALM) fail('到' + X.REALMS[X.SCHOOL_REALM] + '才能修' + NAMES[target])
    const cur = X.schoolOf(st, realm)
    const learned = Array.isArray(st.schools) ? st.schools.filter(k => X.SCHOOLS[k]) : []
    const cost = costOf(cur, learned, target, marks, combat)
    if (cost === null) fail('你已经在修' + NAMES[target] + '了')
    if (cost > 0) {
      const bal = (await c.query('select coalesce(sum(stones), 0)::int as stones from xiu_claims where openid = $1', [me._id])).rows[0]
      if (bal.stones < cost) fail('灵石不够：' + (cur ? '转修' : '入门') + '要 ' + cost + ' 灵石，还差 ' + (cost - bal.stones))
      await c.query(
        `insert into xiu_claims (id, openid, kind, xp, stones, herbs, scrolls, note, ref, created_at)
         values ($1, $2, 'school', 0, $3, 0, 0, $4, '', $5)`,
        [newId(), me._id, -cost, (cur ? '转修' : '入门') + NAMES[target], now])
    }
    await X.saveIdleSegment(c, st, rules)
    if (learned.indexOf(target) < 0) learned.push(target)
    await c.query('update xiu_state set school = $2, schools = $3 where openid = $1', [me._id, target, JSON.stringify(learned)])
    return { charged: cost, from: cur }
  })
  return Object.assign(await viewOf(me), res)
}

// 丹修 · 丹鼎炉炼丹（战丹进入 dan_pouch；凝元丹入账 xiu_claims.pills 且每周限炼 1 颗）
async function xiuDanCraft({ me, data }) {
  need(me, 'member')
  await X.needBody(me)
  const key = String((data && data.key) || '')
  const recipe = X.DAN_RECIPES.find(r => r.key === key)
  if (!recipe) fail('没有这张丹方')
  const now = Date.now()
  await X.syncMembers([me._id], now)
  const rules = await X.rulesGet()
  const thisWeek = X.mondayOf(X.cnDate(now))
  const res = await tx(async c => {
    const st = (await c.query('select * from xiu_state where openid = $1 for update', [me._id])).rows[0]
    if (!st) fail('尚未入宗')
    const realm = X.realmCapped(st.total, st.realm_cap, rules.thresholds).realm
    if (X.schoolOf(st, realm) !== 'dan') fail('需主修丹修才能开炉炼丹')
    if (recipe.key === 'ningyuan') {
      if (me.isTest) fail('测试账号不可炼制加修为的凝元丹（可正常炼制战丹测试战斗）')
      if ((st.dan_ny_week || '') === thisWeek) fail('本周已炼过 1 颗凝元丹，下周一再开炉')
    }
    const bal = (await c.query('select coalesce(sum(stones), 0)::int as stones, coalesce(sum(herbs), 0)::int as herbs from xiu_claims where openid = $1', [me._id])).rows[0]
    if (bal.stones < recipe.stones) fail('灵石不够：炼制' + recipe.name + '需要 ' + recipe.stones + ' 灵石（当前 ' + bal.stones + '）')
    if (bal.herbs < recipe.herbs) fail('灵草不够：炼制' + recipe.name + '需要 ' + recipe.herbs + ' 株灵草（当前 ' + bal.herbs + '）')

    if (recipe.kind === 'xp') {
      await c.query(
        `insert into xiu_claims (id, openid, kind, xp, stones, herbs, scrolls, pills, note, ref, created_at)
         values ($1, $2, 'alchemy', 0, $3, $4, 0, $5, $6, $7, $8)`,
        [newId(), me._id, -recipe.stones, -recipe.herbs, recipe.yield, '丹鼎炉炼成' + recipe.name, 'alchemy:ny:' + me._id + ':' + thisWeek, now]
      )
      await c.query('update xiu_state set dan_ny_week = $2 where openid = $1', [me._id, thisWeek])
      return { crafted: recipe.name, yield: recipe.yield, kind: 'xp' }
    }

    await c.query(
      `insert into xiu_claims (id, openid, kind, xp, stones, herbs, scrolls, note, ref, created_at)
       values ($1, $2, 'alchemy', 0, $3, $4, 0, $5, '', $6)`,
      [newId(), me._id, -recipe.stones, -recipe.herbs, '丹鼎炉炼制' + recipe.name + ' ×' + recipe.yield, now]
    )
    const pouch = pouchOf(st.dan_pouch)
    pouch[recipe.key] = (pouch[recipe.key] || 0) + recipe.yield
    await c.query('update xiu_state set dan_pouch = $2::jsonb where openid = $1', [me._id, JSON.stringify(pouch)])
    return { crafted: recipe.name, yield: recipe.yield, kind: 'battle' }
  })
  return Object.assign(await viewOf(me), res)
}

// 丹修 · 装配战斗「丹」键所用的战丹
async function xiuDanEquip({ me, data }) {
  need(me, 'member')
  await X.needBody(me)
  const key = String((data && data.key) || '')
  const recipe = X.DAN_RECIPES.find(r => r.kind === 'battle' && r.key === key)
  if (!recipe) fail('没有这种战丹')
  await query('update xiu_state set dan_equip = $2 where openid = $1', [me._id, key])
  return Object.assign(await viewOf(me), { equipped: key })
}

// 符修 · 画符台制符
async function xiuFuCraft({ me, data }) {
  need(me, 'member')
  await X.needBody(me)
  const key = String((data && data.key) || '')
  const recipe = X.FU_RECIPES.find(r => r.key === key)
  if (!recipe) fail('没有这张符箓图样')
  const now = Date.now()
  await X.syncMembers([me._id], now)
  const rules = await X.rulesGet()
  const res = await tx(async c => {
    const st = (await c.query('select * from xiu_state where openid = $1 for update', [me._id])).rows[0]
    if (!st) fail('尚未入宗')
    const realm = X.realmCapped(st.total, st.realm_cap, rules.thresholds).realm
    if (X.schoolOf(st, realm) !== 'fu') fail('需主修符修才能画制灵符')
    const bal = (await c.query('select coalesce(sum(stones), 0)::int as stones, coalesce(sum(herbs), 0)::int as herbs from xiu_claims where openid = $1', [me._id])).rows[0]
    if (bal.stones < recipe.stones) fail('灵石不够：画制' + recipe.name + '需要 ' + recipe.stones + ' 灵石（当前 ' + bal.stones + '）')
    if (bal.herbs < recipe.herbs) fail('灵草不够：画制' + recipe.name + '需要 ' + recipe.herbs + ' 株灵草（当前 ' + bal.herbs + '）')
    await c.query(
      `insert into xiu_claims (id, openid, kind, xp, stones, herbs, scrolls, note, ref, created_at)
       values ($1, $2, 'talisman', 0, $3, $4, 0, $5, '', $6)`,
      [newId(), me._id, -recipe.stones, -recipe.herbs, '画符台制符 ' + recipe.name + ' ×' + recipe.yield, now]
    )
    const pouch = pouchOf(st.fu_pouch)
    pouch[recipe.key] = (pouch[recipe.key] || 0) + recipe.yield
    await c.query('update xiu_state set fu_pouch = $2::jsonb where openid = $1', [me._id, JSON.stringify(pouch)])
    return { crafted: recipe.name, yield: recipe.yield }
  })
  return Object.assign(await viewOf(me), res)
}

// 符修 · 装配战斗「符」键所用的本命灵符
async function xiuFuEquip({ me, data }) {
  need(me, 'member')
  await X.needBody(me)
  const key = String((data && data.key) || '')
  const recipe = X.FU_RECIPES.find(r => r.key === key)
  if (!recipe) fail('没有这种灵符')
  await query('update xiu_state set fu_equip = $2 where openid = $1', [me._id, key])
  return Object.assign(await viewOf(me), { equipped: key })
}

module.exports = {
  xiuSchool, xiuSchoolJoin,
  xiuDanCraft, xiuDanEquip,
  xiuFuCraft, xiuFuEquip,
  internal: { costOf }
}
