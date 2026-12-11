// 炼体宗 · 法术、世界地图、秘境与储物袋法宝
const { query, tx } = require('./db')
const { need, fail, cnDate, memberLabel, newId } = require('./common')
const { combatGet } = require('./xiu-combat-cfg')
const defs = require('./xiu-defs')

const MIJING_MIN_WIN_MS = 60e3

// 今天还能打几次：每天免费 mijingFree 次，当天打过卡再加 mijingPerCheckin 次
async function mijingAttempts(openid, rules, now) {
  const today = cnDate(now)
  const [used, chk] = await Promise.all([
    query('select count(*)::int as n from xiu_mijing where openid = $1 and date = $2', [openid, today]),
    query("select 1 from xiu_ledger where openid = $1 and source = 'checkin' and date = $2 limit 1", [openid, today])
  ])
  const total = rules.mijingFree + (chk.rows.length ? rules.mijingPerCheckin : 0)
  const u = used.rows[0].n
  return { used: u, total, left: Math.max(0, total - u), checkedIn: !!chk.rows.length }
}

async function mijingProgress(openid) {
  const rows = (await query(
    `select chapter, max(stars)::int as stars, count(*) filter (where status = 'win')::int as wins
       from xiu_mijing where openid = $1 group by chapter`, [openid])).rows
  const out = {}
  rows.forEach(r => { out[r.chapter] = { stars: r.stars, wins: r.wins } })
  return out
}

function createMijing(core) {
  const {
    rulesGet, needBody, syncMembers, stateOf, walletOf, spellLevels, gearTotals,
    grantItem, migrateLegacy, chancesOf, tribInfo, fighterStats, practiceOf, applyPractice,
    isStaff, duelNews, TRIB_EXPIRE_MS
  } = core

  // ---------- 法术 ----------
  async function spellBook(me) {
    const [rules, combat] = await Promise.all([rulesGet(), combatGet()])
    const [st, levels, wallet] = await Promise.all([stateOf(me._id), spellLevels(me._id), walletOf(me._id)])
    const status = defs.realmCapped(st.total, st.realm_cap, rules.thresholds)
    const realm = status.realm
    const loadout = defs.loadoutOf(st, realm)
    const maxLv = combat.spellMaxLv || defs.SPELL_MAX_LV
    const step = (combat.spellLevelStep !== undefined ? combat.spellLevelStep : 15) / 100
    const costBase = combat.spellCostBase !== undefined ? combat.spellCostBase : 30
    return {
      realm,
      realmName: status.fullName,
      slots: defs.slotsOf(realm),
      loadout,
      wallet,
      elems: defs.ELEMS,
      beats: defs.BEATS,
      maxLv,
      stepPct: Math.round(step * 100),
      spells: defs.SPELLS.map(s => {
        const lv = Math.min(maxLv, levels[s.key] || 1)
        const dynCd = combat[s.key + 'Cd'] !== undefined ? combat[s.key + 'Cd'] : s.cd
        return Object.assign({}, s, {
          cd: dynCd,
          unlocked: s.realm <= realm,
          unlockName: defs.REALMS[s.realm],
          level: lv,
          power: Math.round((1 + step * (Math.max(1, lv) - 1)) * 100),
          cost: lv < maxLv ? costBase * lv : 0,
          equipped: loadout.indexOf(s.key) >= 0
        })
      })
    }
  }

  async function xiuSpells({ me }) {
    need(me, 'member')
    await syncMembers([me._id])
    return spellBook(me)
  }

  async function xiuSpellEquip({ me, data }) {
    need(me, 'member')
    const keys = Array.isArray(data && data.keys) ? data.keys.map(String) : []
    const rules = await rulesGet()
    const st = await stateOf(me._id)
    const realm = defs.realmCapped(st.total, st.realm_cap, rules.thresholds).realm
    if (!keys.length) fail('至少带一个法术')
    if (new Set(keys).size !== keys.length) fail('同一个法术不能带两次')
    if (keys.length > defs.slotsOf(realm)) fail('法术槽只有 ' + defs.slotsOf(realm) + ' 个，境界越高槽越多')
    for (const k of keys) {
      const s = defs.SPELL_BY_KEY.get(k)
      if (!s) fail('没有这个法术')
      if (s.realm > realm) fail(s.name + '要到' + defs.REALMS[s.realm] + '才能学')
    }
    await query(
      `insert into xiu_state (openid, loadout) values ($1, $2)
       on conflict (openid) do update set loadout = excluded.loadout`, [me._id, JSON.stringify(keys)]
    )
    return spellBook(me)
  }

  async function xiuSpellUpgrade({ me, data }) {
    need(me, 'member')
    const key = String((data && data.key) || '')
    const s = defs.SPELL_BY_KEY.get(key)
    if (!s) fail('没有这个法术')
    const [rules, combat] = await Promise.all([rulesGet(), combatGet()])
    const maxLv = combat.spellMaxLv || defs.SPELL_MAX_LV
    const costBase = combat.spellCostBase !== undefined ? combat.spellCostBase : 30
    await query('insert into xiu_state (openid) values ($1) on conflict (openid) do nothing', [me._id])
    const now = Date.now()
    const res = await tx(async c => {
      const st = (await c.query('select total, realm_cap from xiu_state where openid = $1 for update', [me._id])).rows[0]
      const realm = defs.realmCapped(st.total, st.realm_cap, rules.thresholds).realm
      if (s.realm > realm) fail(s.name + '要到' + defs.REALMS[s.realm] + '才能学')
      const cur = (await c.query('select level from xiu_spells where openid = $1 and key = $2', [me._id, key])).rows[0]
      const lv = cur ? cur.level : 1
      if (lv >= maxLv) fail(s.name + '已经满级了')
      const useScroll = !!(data && data.useScroll)
      const cost = useScroll ? 0 : costBase * lv
      const bal = (await c.query(
        'select coalesce(sum(stones), 0)::int as stones, coalesce(sum(scrolls), 0)::int as scrolls from xiu_claims where openid = $1',
        [me._id])).rows[0]
      if (useScroll && bal.scrolls < 1) fail('没有法术残卷了：秘境首次通关、首次三星都送残卷')
      if (!useScroll && bal.stones < cost) fail('灵石不够：升到 ' + (lv + 1) + ' 级要 ' + cost + '，还差 ' + (cost - bal.stones))
      await c.query(
        `insert into xiu_claims (id, openid, kind, xp, stones, herbs, scrolls, note, ref, created_at)
         values ($1, $2, 'spell', 0, $3, 0, $4, $5, '', $6)`,
        [newId(), me._id, -cost, useScroll ? -1 : 0, s.name + ' 升到 ' + (lv + 1) + ' 级' + (useScroll ? '（用残卷）' : ''), now]
      )
      await c.query(
        `insert into xiu_spells (openid, key, level, updated_at) values ($1, $2, $3, $4)
         on conflict (openid, key) do update set level = excluded.level, updated_at = excluded.updated_at`,
        [me._id, key, lv + 1, now]
      )
      return { key, level: lv + 1, cost, usedScroll: useScroll }
    })
    return Object.assign(res, { book: await spellBook(me) })
  }

  // ---------- 世界地图与秘境 ----------
  async function xiuMap({ me }) {
    need(me, 'member')
    await needBody(me)
    const now = Date.now()
    await syncMembers([me._id], now)
    const rules = await rulesGet()
    const st = await stateOf(me._id)
    const status = defs.realmCapped(st.total, st.realm_cap, rules.thresholds)
    const [chances, prog, att, news, gear, legacyCntRow] = await Promise.all([
      chancesOf(me._id, now, st.cap_at), mijingProgress(me._id), mijingAttempts(me._id, rules, now), duelNews(me._id), gearTotals(me._id),
      query('select count(*)::int as n from xiu_custom_arts a join members m on m.openid = a.creator where coalesce(m.is_test, false) = false')
    ])
    const legacyCount = legacyCntRow.rows[0] ? legacyCntRow.rows[0].n : 0
    const trib = await tribInfo(me._id, st, status, rules, now, chances)
    const qy = await require('./xiu-qiyu').internal.summary(me, now, { st, realm: status.realm })
    return {
      realm: status.realm, realmName: status.fullName,
      karma: qy.karma, title: qy.title, qiyuLeft: qy.left,
      tasksUnclaimed: await require('./xiu-task').internal.unclaimedCount(me, now),
      art: Object.assign({}, defs.MAP_ART, { url: defs.MAP_ART.url + '?v=' + defs.MAP_ART.v }),
      look: defs.lookOf(defs.figureOf(st, me.gender), { outfitQ: Math.max(0, gear.bodyQ), weapon: gear.weaponQ >= 0 ? { type: gear.weaponType || 'sword', q: gear.weaponQ } : null }, st),
      regions: defs.MAP_REGIONS.map(r => {
        const open = status.realm >= r.realm
        const out = { key: r.key, name: r.name, dir: r.dir, kind: r.kind, desc: r.desc, open, unlockName: defs.REALMS[r.realm] }
        if (r.key === 'penglai') out.legacyCount = legacyCount
        if (r.kind === 'mijing') {
          const p = prog[r.chapter] || { stars: 0, wins: 0 }
          out.chapter = r.chapter
          out.stars = p.stars
          out.cleared = p.wins > 0
        }
        if (r.key === 'shanmen') out.duelNews = news || 0
        if (r.school) {
          out.school = r.school
          out.schoolName = defs.SCHOOLS[r.school] ? defs.SCHOOLS[r.school].name : ''
          out.schoolOpen = status.realm >= defs.SCHOOL_REALM
          out.mySchool = defs.schoolOf(st, status.realm) === r.school
        }
        if (r.kind === 'trib') out.trib = trib ? { name: trib.name, xpReady: !!trib.xpReady, ready: !!trib.ready } : null
        out.events = qy.list.filter(e => e.region === r.key)
        return out
      }),
      mijingLeft: att.left
    }
  }

  async function xiuMijing({ me }) {
    need(me, 'member')
    const now = Date.now()
    await syncMembers([me._id], now)
    const rules = await rulesGet()
    const [st, prog, att, wallet] = await Promise.all([
      stateOf(me._id), mijingProgress(me._id), mijingAttempts(me._id, rules, now), walletOf(me._id)
    ])
    const realm = defs.realmCapped(st.total, st.realm_cap, rules.thresholds).realm
    return {
      attempts: att,
      wallet,
      canPractice: true, practiceFull: isStaff(me),
      chapters: Object.keys(defs.MIJING).map(Number).map(n => {
        const c = defs.MIJING[n]
        const p = prog[n] || { stars: 0, wins: 0 }
        return {
          n, name: c.name, elem: c.elem, bossName: c.bossName, terrain: c.terrain,
          unlocked: realm >= c.realm, unlockName: defs.REALMS[c.realm],
          stars: p.stars, cleared: p.wins > 0,
          bg: (c.bgArt || ('/xiu/mj/' + c.key + '_bg.png')) + '?v=' + defs.ART_VERSION
        }
      }),
      more: [
        { n: 5, name: '厚土地宫', elem: '土', unlockName: '化神' },
        { n: 6, name: '心魔幻境', elem: '五行', unlockName: '合体' }
      ]
    }
  }

  async function xiuMijingStart({ me, data }) {
    need(me, 'member')
    await needBody(me)
    const now = Date.now()
    const n = Math.floor(Number(data && data.chapter) || 0)
    const C = defs.MIJING[n]
    if (!C) fail('没有这一章')
    const pr = practiceOf(me, data)
    await syncMembers([me._id], now)
    const rules = await rulesGet()
    const st = await stateOf(me._id)
    const status = defs.realmCapped(st.total, st.realm_cap, rules.thresholds)
    if (!pr && status.realm < C.realm) fail(C.name + '要到' + defs.REALMS[C.realm] + '才能进')
    const att = await mijingAttempts(me._id, rules, now)
    if (!pr && att.left <= 0) fail(att.checkedIn ? '今天的秘境次数用完了，明天再来' : '今天的免费次数用完了：请教练代记一次修炼，再送一次')
    const [chances, prog] = await Promise.all([chancesOf(me._id, now, st.cap_at), mijingProgress(me._id)])
    const [stats, combatCfg] = await Promise.all([fighterStats(me._id, status.realm, chances, st, { consumeSupply: !pr }), combatGet()])
    const figure = defs.figureOf(st, me.gender)
    const first = !pr && !(prog[n] && prog[n].wins > 0)
    const id = newId()
    const params = {
      mode: 'mijing', chapter: n, key: C.key, name: C.name, elem: C.elem, terrain: C.terrain,
      bossElem: C.elem, boss: C.boss, bossName: C.bossName, minionKinds: C.minions,
      minionHp: Math.round(stats.atk * 3 * C.hpMul), eliteHp: Math.round(stats.atk * 14 * C.hpMul),
      bossHp: Math.round(stats.atk * 75 * C.hpMul), dmgMul: C.dmgMul, combatCfg,
      first, story: { intro: first ? C.intro : [], clear: first ? C.clear : [] },
      player: applyPractice(Object.assign(stats, { name: memberLabel(me), portrait: defs.artOf(status.realm, figure === 'f' ? 'female' : 'male').portrait, look: defs.lookOf(figure, stats, st) }), pr),
      art: {
        bg: (C.bgArt || ('/xiu/mj/' + C.key + '_bg.png')) + '?v=' + defs.ART_VERSION,
        boss: (C.bossArt || ('/xiu/mj/' + C.boss + '.png')) + '?v=' + defs.ART_VERSION,
        minions: C.minions.reduce((o, k) => { o[k] = (k === 'lazy' ? '/xiu/trib/minion.png' : '/xiu/mj/' + k + '.png') + '?v=' + defs.ART_VERSION; return o }, {})
      }
    }
    if (pr) return Object.assign({ id: '', practice: true }, params)
    await query(
      `insert into xiu_mijing (id, openid, chapter, status, date, params, started_at) values ($1, $2, $3, 'started', $4, $5, $6)`,
      [id, me._id, n, cnDate(now), JSON.stringify(params), now]
    )
    return Object.assign({ id }, params)
  }

  async function xiuMijingFinish({ me, data }) {
    need(me, 'member')
    const now = Date.now()
    const rules = await rulesGet()
    const id = String((data && data.id) || '')
    const ms = Math.max(0, Math.min(36e5, Math.round(Number(data && data.ms) || 0)))
    const hpPct = Math.max(0, Math.min(100, Math.round(Number(data && data.hpPct) || 0)))
    const floor = Math.max(0, Math.min(5, Math.round(Number(data && data.floor) || 0)))
    const loot = Math.max(0, Math.min(30, Math.round(Number(data && data.loot) || 0)))
    const doubled = !!(data && data.doubled)
    const out = await tx(async c => {
      const row = (await c.query('select * from xiu_mijing where id = $1 and openid = $2 for update', [id, me._id])).rows[0]
      if (!row) fail('找不到这次秘境')
      if (row.status !== 'started') fail('这次秘境已经结算过了')
      const elapsed = now - Number(row.started_at)
      let win = !!(data && data.win === true)
      let note = ''
      if (win && (ms < MIJING_MIN_WIN_MS || elapsed < MIJING_MIN_WIN_MS - 5000)) { win = false; note = '用时异常，按失败处理' }
      if (elapsed > TRIB_EXPIRE_MS) { win = false; note = '秘境超时' }
      const n = row.chapter
      const stars = defs.starsOf(win, ms, hpPct)
      if (me.isTest) {
        await c.query(
          'update xiu_mijing set status = $2, stars = $3, ms = $4, hp_pct = $5, floor = $6, note = $7, finished_at = $8 where id = $1',
          [id, 'test', stars, ms, hpPct, floor, note || '测试账号不计收益与记录', now]
        )
        return {
          win, note: note || '测试账号不计收益与记录', stars, firstClear: false, firstThree: false,
          rewards: { stones: 0, herbs: 0, scrolls: 0, xp: 0 },
          drops: [],
          story: [],
          name: defs.MIJING[n].name,
          bossName: defs.MIJING[n].bossName,
          testAccount: true
        }
      }
      const st = (await c.query('select total, realm_cap from xiu_state where openid = $1 for update', [me._id])).rows[0]
      const beforeTotal = st ? Number(st.total) || 0 : 0
      const realmCap = st ? st.realm_cap : -1
      const before = (await c.query(
        `select coalesce(max(stars), 0)::int as stars, count(*) filter (where status = 'win')::int as wins
           from xiu_mijing where openid = $1 and chapter = $2 and id <> $3`, [me._id, n, id])).rows[0]
      const firstClear = win && before.wins === 0
      const firstThree = stars === 3 && before.stars < 3
      let stones = 0
      let herbs = 0
      let scrolls = 0
      let firstXp = 0
      const drops = []
      if (win) drops.push(await grantItem(c, me._id, defs.rollItem(null, defs.rollQuality(n, stars)), 'mijing', now))
      if (data && data.chest && floor >= 3) drops.push(await grantItem(c, me._id, defs.rollItem(null, defs.rollQuality(n, stars) + 1), 'chest', now))
      if (win) {
        stones = (40 * n + loot) * (doubled ? 2 : 1)
        herbs = 2
        if (firstClear) scrolls++
        if (firstThree) scrolls++
        if ((rules.mijingFirstXp || 0) > 0) {
          const fRef = 'mijing_first:' + me._id + ':' + n
          const ins = await c.query(
            `insert into xiu_claims (id, openid, kind, xp, note, ref, created_at)
             values ($1, $2, 'mijing_first', $3, $4, $5, $6) on conflict do nothing returning id`,
            [newId(), me._id, rules.mijingFirstXp, '首次击败' + defs.MIJING[n].bossName, fRef, now]
          )
          if (ins.rowCount) firstXp = rules.mijingFirstXp
        }
      } else {
        stones = 5 * floor + Math.floor(loot / 2)
      }
      await c.query(
        'update xiu_mijing set status = $2, stars = $3, ms = $4, hp_pct = $5, floor = $6, note = $7, finished_at = $8 where id = $1',
        [id, win ? 'win' : 'lose', stars, ms, hpPct, floor, note, now]
      )
      if (stones || herbs || scrolls) {
        await c.query(
          `insert into xiu_claims (id, openid, kind, xp, stones, herbs, scrolls, note, ref, created_at)
           values ($1, $2, 'mijing', 0, $3, $4, $5, $6, $7, $8)`,
          [newId(), me._id, stones, herbs, scrolls, defs.MIJING[n].name + (win ? ' 通关' : ' 第 ' + floor + ' 层'), 'mijing:' + id, now]
        )
      }
      return {
        win, note, stars, firstClear, firstThree,
        rewards: { stones, herbs, scrolls, xp: firstXp },
        drops,
        story: firstClear ? defs.MIJING[n].clear : [],
        name: defs.MIJING[n].name,
        bossName: defs.MIJING[n].bossName,
        _beforeTotal: beforeTotal,
        _realmCap: realmCap,
        _firstXp: firstXp
      }
    })
    if (out._firstXp > 0) {
      await syncMembers([me._id], now)
      const afterSt = await stateOf(me._id)
      out.xpProgress = defs.xpProgressOf(out._beforeTotal, afterSt.total, out._realmCap, rules.thresholds, out._firstXp, '首次击败' + out.bossName)
    }
    delete out._beforeTotal
    delete out._realmCap
    delete out._firstXp
    return out
  }

  // ---------- 储物袋 ----------
  async function bagView(me) {
    const rows = (await query('select * from xiu_items where openid = $1 order by equipped desc, quality desc, created_at desc', [me._id])).rows
    const items = rows.map(defs.itemView)
    const g = await gearTotals(me._id)
    return {
      slots: defs.ITEM_SLOTS.map(s => ({ id: s.id, name: s.name, statName: defs.STAT_NAME[s.stat], item: items.find(i => i.equipped && i.slot === s.id) || null, icon: '/xiu/items/' + s.id + '_0.png?v=' + defs.ART_VERSION })),
      items: items.filter(i => !i.equipped),
      cap: defs.BAG_CAP,
      count: items.length,
      totals: { atk: g.atk, hp: g.hp, cd: g.cd, elem: g.elem, spd: g.spd, crit: g.crit },
      totalsText: defs.statText({ atk: g.atk, hp: g.hp, cd: g.cd, elem: g.elem, spd: g.spd, crit: g.crit }) || '还没穿法宝',
      quality: defs.QUALITY.map((n, i) => ({ name: n, color: defs.QUALITY_COLOR[i] })),
      wallet: await walletOf(me._id)
    }
  }

  async function xiuBag({ me }) {
    need(me, 'member')
    await syncMembers([me._id])
    const migrated = await migrateLegacy(me._id)
    return Object.assign(await bagView(me), { migrated })
  }

  async function xiuItemEquip({ me, data }) {
    need(me, 'member')
    const id = String((data && data.id) || '')
    await tx(async c => {
      const it = (await c.query('select * from xiu_items where id = $1 and openid = $2 for update', [id, me._id])).rows[0]
      if (!it) fail('没有这件法宝')
      await c.query('update xiu_items set equipped = false where openid = $1 and slot = $2 and equipped', [me._id, it.slot])
      await c.query('update xiu_items set equipped = true where id = $1', [id])
    })
    return bagView(me)
  }

  async function xiuItemUnequip({ me, data }) {
    need(me, 'member')
    const slot = String((data && data.slot) || '')
    if (!defs.SLOT_BY_ID.has(slot)) fail('没有这个部位')
    await query('update xiu_items set equipped = false where openid = $1 and slot = $2 and equipped', [me._id, slot])
    return bagView(me)
  }

  async function xiuItemSalvage({ me, data }) {
    need(me, 'member')
    const ids = Array.isArray(data && data.ids) ? data.ids.map(String).slice(0, defs.BAG_CAP) : []
    if (!ids.length) fail('先选要分解的法宝')
    const now = Date.now()
    const got = await tx(async c => {
      const rows = (await c.query('delete from xiu_items where openid = $1 and id = any($2::text[]) and not equipped returning quality, name', [me._id, ids])).rows
      if (!rows.length) fail('选中的法宝不能分解（穿着的要先卸下）')
      const stones = rows.reduce((a, r) => a + (defs.SALVAGE[r.quality] || 5), 0)
      await c.query(
        `insert into xiu_claims (id, openid, kind, stones, note, created_at) values ($1, $2, 'salvage', $3, $4, $5)`,
        [newId(), me._id, stones, '分解法宝 ' + rows.length + ' 件', now]
      )
      return { n: rows.length, stones }
    })
    return Object.assign(await bagView(me), { salvaged: got })
  }

  return {
    spellBook, xiuSpells, xiuSpellEquip, xiuSpellUpgrade,
    mijingAttempts, mijingProgress, xiuMap, xiuMijing, xiuMijingStart, xiuMijingFinish,
    bagView, xiuBag, xiuItemEquip, xiuItemUnequip, xiuItemSalvage
  }
}

module.exports = { createMijing }
