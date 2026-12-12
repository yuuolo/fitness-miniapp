// 炼体宗 · 第四期：元婴自创仙术、蓬莱遗府道统碑、飞升宗门志
//
// 规则（2026-12-07 拍板）：
//   1. 元婴期（realm >= 4）即可自创一门专属仙术并留道统于藏经阁 / 蓬莱遗府；
//      飞升期（realm >= 8）自动载入「宗门志 · 飞升录」。
//   2. 宗门中已有前辈留下道统后，蓬莱遗府现世；后世弟子可参悟习得任一前辈的道统仙术，
//      在战斗中多一个「道」键释放（带创立者署名），创立者获得同门参悟香火（+10 灵石）。
//   3. 测试账号可预览/演练，但不会在公共道统碑留名或发放香火灵石。
//   4. 2026-12-12 个人主体过审：仙术名和寄语不再自由输入。名号 = 前缀词 + 招式词（词库点选），
//      寄语从预设句子里选；以前自由输入的名号 / 寄语展示时按词库校验，不合规的名号显示为「五行 + 招式形态」、寄语不显示。
const { query, tx } = require('./db')
const { need, fail, newId, memberLabel } = require('./common')
const xiu = require('./xiu')
const X = xiu.internal

const CREATE_REALM = 4        // 元婴起可自创留道统
const CREATE_COST = 100       // 铭刻道统灵石
const LEARN_COST = 30         // 参悟前辈道统灵石
const INCENSE_REWARD = 10     // 创立者收到的香火灵石

const FORMS = [
  { key: 'slash', name: '破空斩', desc: '凝聚五行兵罡斩向前方，高额单体与小范围穿透伤害' },
  { key: 'blast', name: '天穹轰', desc: '在目标处引爆五行法印，大范围轰击并击退敌群' },
  { key: 'ward',  name: '护体诀', desc: '周身展开五行法相护体，回复气血并获得强力护盾' },
  { key: 'seal',  name: '镇压印', desc: '落下上古道印镇压四周敌人，造成伤害并眩晕减速' }
]
const BONUSES = [
  { key: 'crit',   name: '必暴破甲', desc: '此次仙术必定暴击，威势倍增' },
  { key: 'stun',   name: '震慑定身', desc: '额外附带 1.4 秒眩晕控制' },
  { key: 'heal',   name: '气血回涌', desc: '施法同时立即回复 14% 最大生命' },
  { key: 'shield', name: '护身道盾', desc: '施法同时获得 18% 最大生命的护盾' }
]

// 仙术名号词库：前缀 + 招式，共 16 × 12 种
const NAME_HEADS = ['太虚', '九霄', '玄天', '紫电', '青冥', '赤霄', '寒川', '无极', '混元', '苍龙', '白虹', '金乌', '归墟', '星河', '洪荒', '云海']
const NAME_TAILS = ['断岳斩', '破军式', '焚天印', '镇海诀', '惊雷击', '归元掌', '落星拳', '碎山劲', '摘星手', '伏魔印', '裂空斩', '撼岳拳']
// 前辈寄语：只能从这些句子里选
const MOTTOS = [
  '练一天，算一天，不白练。',
  '重量会骗人，汗水不会。',
  '先把动作做对，再把重量加上去。',
  '今日不练，明日更难。',
  '深蹲到底，修行到底。',
  '稳住呼吸，稳住心。',
  '慢就是快，贵在坚持。',
  '伤了就养，好了再练。',
  '只和昨天的自己比。',
  '每一滴汗都算数。',
  '道在日常，功在坚持。',
  '后来的同门，一起加油。'
]
const NAME_SET = new Set([].concat.apply([], NAME_HEADS.map(h => NAME_TAILS.map(t => h + t))))

function formNameOf(k) { return (FORMS.find(f => f.key === k) || {}).name || k }
// 展示用：词库里的名号照常显示；以前自由输入的名号显示成「金系破空斩」
function safeName(a) {
  const n = String((a && a.name) || '')
  return NAME_SET.has(n) ? n : (String((a && a.elem) || '') + '系' + formNameOf(a && a.form))
}
function safeMotto(m) {
  return MOTTOS.indexOf(String(m || '')) >= 0 ? String(m) : ''
}
// 从词库下标拼名号 / 取寄语（下标越界就报错，不接受任何自由文本）
function pickName(data) {
  const h = Number(data && data.head)
  const t = Number(data && data.tail)
  if (!(h >= 0 && h < NAME_HEADS.length && Math.floor(h) === h)) fail('请选择仙术名号的前缀')
  if (!(t >= 0 && t < NAME_TAILS.length && Math.floor(t) === t)) fail('请选择仙术名号的招式')
  return NAME_HEADS[h] + NAME_TAILS[t]
}
function pickMotto(data) {
  const raw = data && data.motto
  if (raw === undefined || raw === null || raw === '' || Number(raw) < 0) return ''
  const i = Number(raw)
  if (!(i >= 0 && i < MOTTOS.length && Math.floor(i) === i)) fail('请从预设寄语里选一句')
  return MOTTOS[i]
}

async function activeCustomArtOf(st) {
  const id = String((st && st.custom_art_id) || '')
  if (!id) return null
  const r = (await query('select * from xiu_custom_arts where id = $1', [id])).rows[0]
  if (!r) return null
  return {
    id: r.id,
    name: safeName(r),
    creatorName: r.creator_name,
    elem: r.elem,
    form: r.form,
    bonus: r.bonus,
    motto: safeMotto(r.motto)
  }
}

async function xiuLegacy({ me }) {
  need(me, 'member')
  await X.needBody(me)
  const now = Date.now()
  await X.syncMembers([me._id], now)
  const [rules, st, wallet] = await Promise.all([X.rulesGet(), X.stateOf(me._id), X.walletOf(me._id)])
  const status = X.realmCapped(st.total, st.realm_cap, rules.thresholds)
  const artsRows = (await query(
    `select a.*
       from xiu_custom_arts a
       join members m on m.openid = a.creator
      where coalesce(m.is_test, false) = false
      order by a.ascended desc, a.learners desc, a.created_at desc limit 50`
  )).rows
  const mine = artsRows.find(a => a.creator === me._id) || null
  if (mine && status.realm >= 8 && !mine.ascended) {
    await query('update xiu_custom_arts set ascended = true, creator_realm = greatest(creator_realm, $2) where id = $1', [mine.id, status.realm])
    mine.ascended = true
    mine.creator_realm = Math.max(Number(mine.creator_realm) || 4, status.realm)
  }
  const equippedId = String(st.custom_art_id || '')
  const learnedSet = new Set(Array.isArray(st.custom_arts_learned) ? st.custom_arts_learned.map(String) : [])
  if (equippedId) learnedSet.add(equippedId)

  // 宗门志 · 飞升录（真正渡过天劫、达到飞升境 realm >= 8 的正常弟子）
  const ascCandidates = (await query(
    `select s.openid, s.total, s.realm_cap, s.school, m.nick_name, m.phone, m.avatar, a.name as art_name, a.elem as art_elem, a.form as art_form
       from xiu_state s
       join members m on m.openid = s.openid
       left join xiu_custom_arts a on a.creator = s.openid
      where coalesce(m.is_test, false) = false and s.total >= $1
      order by s.total desc limit 50`,
    [rules.thresholds[8] || 60000]
  )).rows
  const ascRows = ascCandidates.filter(r => X.realmCapped(r.total, r.realm_cap, rules.thresholds).realm >= 8).slice(0, 30)

  const formName = formNameOf
  const bonusName = k => (BONUSES.find(b => b.key === k) || {}).name || k

  return {
    isTest: !!me.isTest,
    realm: status.realm,
    realmName: status.fullName,
    stones: wallet.stones,
    canCreate: status.realm >= CREATE_REALM,
    createNeedName: X.REALMS[CREATE_REALM],
    createCost: CREATE_COST,
    learnCost: LEARN_COST,
    equippedId,
    forms: FORMS,
    bonuses: BONUSES,
    elems: ['金', '木', '水', '火', '土'],
    nameHeads: NAME_HEADS,
    nameTails: NAME_TAILS,
    mottos: MOTTOS,
    mine: mine ? {
      id: mine.id, name: safeName(mine), elem: mine.elem, form: mine.form, formName: formName(mine.form),
      bonus: mine.bonus, bonusName: bonusName(mine.bonus), motto: safeMotto(mine.motto), learners: mine.learners,
      head: NAME_HEADS.findIndex(h => NAME_SET.has(mine.name) && String(mine.name).indexOf(h) === 0),
      tail: NAME_TAILS.findIndex(t => NAME_SET.has(mine.name) && String(mine.name).slice(-t.length) === t),
      mottoIdx: MOTTOS.indexOf(String(mine.motto || ''))
    } : null,
    arts: artsRows.map(a => ({
      id: a.id,
      mine: a.creator === me._id,
      learned: a.creator === me._id || learnedSet.has(a.id),
      equipped: equippedId === a.id,
      name: safeName(a),
      creatorName: a.creator_name,
      creatorRealmName: X.REALMS[a.creator_realm] || '元婴',
      elem: a.elem,
      form: a.form,
      formName: formName(a.form),
      bonus: a.bonus,
      bonusName: bonusName(a.bonus),
      motto: safeMotto(a.motto),
      learners: a.learners,
      ascended: !!a.ascended
    })),
    hallOfFame: ascRows.map((r, i) => ({
      rank: i + 1,
      name: memberLabel({ nickName: r.nick_name, phone: r.phone }),
      total: r.total,
      artName: r.art_name ? safeName({ name: r.art_name, elem: r.art_elem, form: r.art_form }) : ''
    }))
  }
}

// 元婴及以上自创仙术并镌刻道统碑
async function xiuLegacyCreate({ me, data }) {
  need(me, 'member')
  await X.needBody(me)
  if (me.isTest) fail('测试账号不可在公共蓬莱遗府铭刻道统')
  const name = pickName(data)
  const elem = String((data && data.elem) || '金')
  const form = String((data && data.form) || 'slash')
  const bonus = String((data && data.bonus) || 'crit')
  const motto = pickMotto(data)
  if (!['金', '木', '水', '火', '土'].includes(elem)) fail('请选择五行属性')
  if (!FORMS.some(f => f.key === form)) fail('无效的招式形态')
  if (!BONUSES.some(b => b.key === bonus)) fail('无效的附加道韵')
  if (form === 'ward' && (bonus === 'crit' || bonus === 'stun')) {
    fail('护体诀为防守回血招式，附加道韵请选择「气血回涌」或「护身道盾」')
  }

  const now = Date.now()
  await X.syncMembers([me._id], now)
  const rules = await X.rulesGet()

  const res = await tx(async c => {
    await c.query('insert into xiu_state (openid) values ($1) on conflict (openid) do nothing', [me._id])
    const st = (await c.query('select * from xiu_state where openid = $1 for update', [me._id])).rows[0]
    const realm = X.realmCapped(st.total, st.realm_cap, rules.thresholds).realm
    if (realm < CREATE_REALM) fail('需达到' + X.REALMS[CREATE_REALM] + '境方可开山自创仙术留道统')

    const existing = (await c.query('select * from xiu_custom_arts where creator = $1 for update', [me._id])).rows[0]
    let charged = 0
    if (!existing) {
      const bal = (await c.query('select coalesce(sum(stones), 0)::int as stones from xiu_claims where openid = $1', [me._id])).rows[0]
      if (bal.stones < CREATE_COST) fail('灵石不够：铭刻道统需 ' + CREATE_COST + ' 灵石（当前 ' + bal.stones + '）')
      await c.query(
        `insert into xiu_claims (id, openid, kind, xp, stones, herbs, scrolls, note, ref, created_at)
         values ($1, $2, 'legacy_create', 0, $3, 0, 0, $4, '', $5)`,
        [newId(), me._id, -CREATE_COST, '蓬莱遗府铭刻自创仙术《' + name + '》', now]
      )
      charged = CREATE_COST
      const artId = newId()
      await c.query(
        `insert into xiu_custom_arts (id, creator, creator_name, creator_realm, name, elem, form, bonus, motto, learners, ascended, created_at, updated_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, 1, $10, $11, $11)`,
        [artId, me._id, memberLabel(me), realm, name, elem, form, bonus, motto, realm >= 8, now]
      )
      await c.query('update xiu_state set custom_art_id = $2 where openid = $1', [me._id, artId])
      return { artId, charged, updated: false }
    } else {
      await c.query(
        `update xiu_custom_arts set creator_name = $2, creator_realm = greatest(creator_realm, $3),
                name = $4, elem = $5, form = $6, bonus = $7, motto = $8, ascended = (ascended or $9), updated_at = $10
          where id = $1`,
        [existing.id, memberLabel(me), realm, name, elem, form, bonus, motto, realm >= 8, now]
      )
      await c.query('update xiu_state set custom_art_id = $2 where openid = $1', [me._id, existing.id])
      return { artId: existing.id, charged: 0, updated: true }
    }
  })
  return Object.assign(await xiuLegacy({ me }), res)
}

// 参悟并装备前辈/自创道统仙术
async function xiuLegacyLearn({ me, data }) {
  need(me, 'member')
  await X.needBody(me)
  const artId = String((data && data.id) || '')
  if (!artId) fail('请选择一门道统仙术')
  const now = Date.now()
  await X.syncMembers([me._id], now)

  const res = await tx(async c => {
    const art = (await c.query('select * from xiu_custom_arts where id = $1 for update', [artId])).rows[0]
    if (!art) fail('这道石碑上的仙术已散佚')
    await c.query('insert into xiu_state (openid) values ($1) on conflict (openid) do nothing', [me._id])
    const st = (await c.query('select * from xiu_state where openid = $1 for update', [me._id])).rows[0]
    if (st.custom_art_id === artId) fail('你已装备这门道统仙术')

    const learned = Array.isArray(st.custom_arts_learned) ? st.custom_arts_learned.map(String) : []
    const alreadyLearned = art.creator === me._id || learned.includes(artId)
    let charged = 0
    if (!alreadyLearned) {
      const bal = (await c.query('select coalesce(sum(stones), 0)::int as stones from xiu_claims where openid = $1', [me._id])).rows[0]
      if (bal.stones < LEARN_COST) fail('灵石不够：参悟道统需要 ' + LEARN_COST + ' 灵石（当前 ' + bal.stones + '）')
      await c.query(
        `insert into xiu_claims (id, openid, kind, xp, stones, herbs, scrolls, note, ref, created_at)
         values ($1, $2, 'legacy_learn', 0, $3, 0, 0, $4, '', $5)`,
        [newId(), me._id, -LEARN_COST, '蓬莱遗府参悟《' + safeName(art) + '》', now]
      )
      charged = LEARN_COST
      learned.push(artId)
      if (!me.isTest) {
        await c.query('update xiu_custom_arts set learners = learners + 1 where id = $1', [artId])
        await c.query(
          `insert into xiu_claims (id, openid, kind, xp, stones, herbs, scrolls, note, ref, created_at)
           values ($1, $2, 'legacy_incense', 0, $3, 0, 0, $4, '', $5)`,
          [newId(), art.creator, INCENSE_REWARD, memberLabel(me) + '参悟你的道统《' + safeName(art) + '》奉上香火', now]
        )
      }
    }
    await c.query('update xiu_state set custom_art_id = $2, custom_arts_learned = $3::jsonb where openid = $1', [me._id, artId, JSON.stringify(learned)])
    return { artName: safeName(art), charged, switched: alreadyLearned }
  })
  return Object.assign(await xiuLegacy({ me }), res)
}

module.exports = {
  xiuLegacy,
  xiuLegacyCreate,
  xiuLegacyLearn,
  internal: { activeCustomArtOf, FORMS, BONUSES, NAME_HEADS, NAME_TAILS, MOTTOS, safeName }
}
