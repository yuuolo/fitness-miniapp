// 炼体宗 · 二期流派：剑修（万剑山剑阁）、阵修（山门藏经阁）
//
// 规则（2026-12-08 定，设定见草案「文字修仙玩法方案」）：
//   筑基起自选主修一门，同时只修一门。入门各 SCHOOL_JOIN 灵石；残剑客奇遇拜过师（沈青崖 master 标记）的剑修免费入门。
//   转修 SCHOOL_SWITCH 灵石；修过的流派记在 xiu_state.schools，进度保留。
//   坟前静坐（jianyi 标记）的剑修开局自带 1 层剑意；战斗规则在 miniprogram/pages/trib/arena.js。
const { query, tx } = require('./db')
const { need, fail, newId } = require('./common')
const xiu = require('./xiu')
const X = xiu.internal

const NAMES = { jian: '剑修', zhen: '阵修' }

// 入门 / 转修要多少灵石：已经在修 → null；拜过沈青崖、第一次修剑 → 0
function costOf(cur, learned, target, master, cfg) {
  if (cur === target) return null
  if (target === 'jian' && master && learned.indexOf('jian') < 0) return 0
  const joinCost = cfg && cfg.schoolJoin !== undefined ? cfg.schoolJoin : X.SCHOOL_JOIN
  const switchCost = cfg && cfg.schoolSwitch !== undefined ? cfg.schoolSwitch : X.SCHOOL_SWITCH
  return cur || learned.indexOf(target) >= 0 ? switchCost : joinCost
}

async function viewOf(me) {
  const now = Date.now()
  await X.syncMembers([me._id], now)
  const [rules, combat] = await Promise.all([X.rulesGet(), X.combatGet()])
  const st = await X.stateOf(me._id)
  const status = X.realmCapped(st.total, st.realm_cap, rules.thresholds)
  const realm = status.realm
  const [marks, wallet, gear] = await Promise.all([X.jianMarks(me._id), X.walletOf(me._id), X.gearTotals(me._id)])
  const cur = X.schoolOf(st, realm)
  const learned = Array.isArray(st.schools) ? st.schools.filter(k => X.SCHOOLS[k]) : []
  const open = realm >= X.SCHOOL_REALM
  return {
    realm, realmName: status.fullName, open, needName: X.REALMS[X.SCHOOL_REALM],
    current: cur, learned, stones: wallet.stones,
    master: marks.master, jianyi: marks.jianyi,
    schools: Object.keys(X.SCHOOLS).map(k => {
      const S = X.SCHOOLS[k]
      const out = { key: k, name: S.name, art: S.art, where: S.where, role: S.role, desc: S.desc, mine: cur === k, learned: learned.indexOf(k) >= 0, cost: costOf(cur, learned, k, marks.master, combat), switching: !!cur && cur !== k }
      // 这一门现在的加成（入门后显示在卡片上）
      if (k === 'jian') {
        out.benming = open ? (combat.benmingCrit !== undefined ? combat.benmingCrit : X.BENMING_CRIT) * (realm - X.SCHOOL_REALM + 1) : 0
        out.hasSword = gear.weaponQ >= 0
        out.note = marks.master ? '你拜过沈青崖为师，他传的《青莲剑歌》不收灵石。' : ''
        if (marks.jianyi) out.note += '你在北山坟前悟过一缕剑意：每场开局自带 1 层剑意。'
      } else {
        out.zhenMax = open ? X.zhenMaxOf(realm) : 0
        out.idleBonus = open ? X.zhenMaxOf(realm) * 10 : 0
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
  const marks = await X.jianMarks(me._id)
  await query('insert into xiu_state (openid) values ($1) on conflict (openid) do nothing', [me._id])
  const res = await tx(async c => {
    // 锁住修炼状态行：入门 / 转修和扣灵石串行
    const st = (await c.query('select * from xiu_state where openid = $1 for update', [me._id])).rows[0]
    const realm = X.realmCapped(st.total, st.realm_cap, rules.thresholds).realm
    if (realm < X.SCHOOL_REALM) fail('到' + X.REALMS[X.SCHOOL_REALM] + '才能修' + NAMES[target])
    const cur = X.schoolOf(st, realm)
    const learned = Array.isArray(st.schools) ? st.schools.filter(k => X.SCHOOLS[k]) : []
    const cost = costOf(cur, learned, target, marks.master, combat)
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

module.exports = {
  xiuSchool, xiuSchoolJoin,
  internal: { costOf }
}
