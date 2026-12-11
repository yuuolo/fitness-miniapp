// 炼体宗 · 第四期：元婴自创仙术、蓬莱遗府道统碑、飞升宗门志
//
// 规则（2026-12-07 拍板）：
//   1. 元婴期（realm >= 4）即可自创一门专属仙术并留道统于藏经阁 / 蓬莱遗府；
//      飞升期（realm >= 8）自动载入「宗门志 · 飞升录」。
//   2. 宗门中已有前辈留下道统后，蓬莱遗府现世；后世弟子可参悟习得任一前辈的道统仙术，
//      在战斗中多一个「道」键释放（带创立者署名），创立者获得同门参悟香火（+10 灵石）。
//   3. 测试账号可预览/演练，但不会在公共道统碑留名或发放香火灵石。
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

const BAD_WORDS = ['傻逼', '草泥马', '操你', '妈的', '法轮', '习近平', '色情', '赌博', '诈骗']

function cleanText(raw, maxLen) {
  return String(raw || '').replace(/[\r\n\t<>]/g, '').trim().slice(0, maxLen)
}
function checkSafe(str, fieldName) {
  for (const w of BAD_WORDS) {
    if (str.includes(w)) fail(fieldName + '包含不当词句，请换个雅致些的仙家名号')
  }
}

async function activeCustomArtOf(st) {
  const id = String((st && st.custom_art_id) || '')
  if (!id) return null
  const r = (await query('select * from xiu_custom_arts where id = $1', [id])).rows[0]
  if (!r) return null
  return {
    id: r.id,
    name: r.name,
    creatorName: r.creator_name,
    elem: r.elem,
    form: r.form,
    bonus: r.bonus,
    motto: r.motto || ''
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
    `select s.openid, s.total, s.realm_cap, s.school, m.nick_name, m.phone, m.avatar, a.name as art_name
       from xiu_state s
       join members m on m.openid = s.openid
       left join xiu_custom_arts a on a.creator = s.openid
      where coalesce(m.is_test, false) = false and s.total >= $1
      order by s.total desc limit 50`,
    [rules.thresholds[8] || 60000]
  )).rows
  const ascRows = ascCandidates.filter(r => X.realmCapped(r.total, r.realm_cap, rules.thresholds).realm >= 8).slice(0, 30)

  const formName = k => (FORMS.find(f => f.key === k) || {}).name || k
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
    mine: mine ? {
      id: mine.id, name: mine.name, elem: mine.elem, form: mine.form, formName: formName(mine.form),
      bonus: mine.bonus, bonusName: bonusName(mine.bonus), motto: mine.motto, learners: mine.learners
    } : null,
    arts: artsRows.map(a => ({
      id: a.id,
      mine: a.creator === me._id,
      learned: a.creator === me._id || learnedSet.has(a.id),
      equipped: equippedId === a.id,
      name: a.name,
      creatorName: a.creator_name,
      creatorRealmName: X.REALMS[a.creator_realm] || '元婴',
      elem: a.elem,
      form: a.form,
      formName: formName(a.form),
      bonus: a.bonus,
      bonusName: bonusName(a.bonus),
      motto: a.motto || '',
      learners: a.learners,
      ascended: !!a.ascended
    })),
    hallOfFame: ascRows.map((r, i) => ({
      rank: i + 1,
      name: memberLabel({ nickName: r.nick_name, phone: r.phone }),
      total: r.total,
      artName: r.art_name || ''
    }))
  }
}

// 元婴及以上自创仙术并镌刻道统碑
async function xiuLegacyCreate({ me, data }) {
  need(me, 'member')
  await X.needBody(me)
  if (me.isTest) fail('测试账号不可在公共蓬莱遗府铭刻道统')
  const name = cleanText(data && data.name, 8)
  const elem = String((data && data.elem) || '金')
  const form = String((data && data.form) || 'slash')
  const bonus = String((data && data.bonus) || 'crit')
  const motto = cleanText(data && data.motto, 40)
  if (name.length < 2) fail('仙术名至少需要 2 个字')
  checkSafe(name, '仙术名')
  checkSafe(motto, '寄语')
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
        [newId(), me._id, -LEARN_COST, '蓬莱遗府参悟《' + art.name + '》', now]
      )
      charged = LEARN_COST
      learned.push(artId)
      if (!me.isTest) {
        await c.query('update xiu_custom_arts set learners = learners + 1 where id = $1', [artId])
        await c.query(
          `insert into xiu_claims (id, openid, kind, xp, stones, herbs, scrolls, note, ref, created_at)
           values ($1, $2, 'legacy_incense', 0, $3, 0, 0, $4, '', $5)`,
          [newId(), art.creator, INCENSE_REWARD, memberLabel(me) + '参悟你的道统《' + art.name + '》奉上香火', now]
        )
      }
    }
    await c.query('update xiu_state set custom_art_id = $2, custom_arts_learned = $3::jsonb where openid = $1', [me._id, artId, JSON.stringify(learned)])
    return { artName: art.name, charged, switched: alreadyLearned }
  })
  return Object.assign(await xiuLegacy({ me }), res)
}

module.exports = {
  xiuLegacy,
  xiuLegacyCreate,
  xiuLegacyLearn,
  internal: { activeCustomArtOf, FORMS, BONUSES }
}
