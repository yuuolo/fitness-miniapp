// 测试账号管理模块
//
// 规则：
//   1. 测试账号（members.is_test = true）不参与收益、不参与任何一切的排名和记录。
//   2. 普通账号移入测试账号时，在事务内完整快照该账号在 members（数值字段）及全部 xiu_* 表中的数据；
//      同时将其移出斗法台正榜并压缩后续名次。
//   3. 移出至普通账号时，在事务内严格按快照 100% 还原所有人物数值与修仙表数据，并恢复名次与 normal 身份。
//   4. 处于测试账号状态时，管理员可自由调整其测试境界、法术等级、流派、兵器与灵石等，移出时全部还原。
const { query, tx } = require('./db')
const { fail, memberLabel, newId } = require('./common')

const LEGACY_TEST_OPENID = 'o5bjc4jdaajzZZs582B7ao6qUagM' // 原硬编码的 Yu 测试号
const LEIZHENYU_OPENID = 'o5bjc4qI1ME8eNUtWE09sLqOE4aE'   // 雷阵雨：明确为普通账号（非测试账号）

const CACHE_MS = 5000
let testSetCache = { at: 0, set: null }

function invalidate() {
  testSetCache = { at: 0, set: null }
}

async function getTestSet() {
  if (testSetCache.set && Date.now() - testSetCache.at < CACHE_MS) return testSetCache.set
  const rows = (await query('select openid from members where is_test = true')).rows
  const set = new Set(rows.map(r => r.openid))
  testSetCache = { at: Date.now(), set }
  return set
}

async function isTest(openid) {
  if (!openid) return false
  return (await getTestSet()).has(String(openid))
}

// ---------- 快照覆盖的全部人物表与列定义 ----------
const MEMBER_STAT_COLS = [
  'gender', 'height', 'is_body_public', 'best_lift', 'sbd_total', 'latest_body',
  'no_show', 'block_until', 'challenge_cheat_count', 'challenge_ban_until'
]

const SNAP_TABLES = [
  {
    name: 'xiu_state',
    cols: [
      'openid', 'total', 'seen_level', 'welcomed', 'synced_at', 'figure', 'hair', 'look_changes',
      'idle_from', 'idle_method', 'idle_books', 'idle_saved',
      'realm_cap', 'cap_at', 'trib_fails', 'talisman', 'last_fail_at',
      'loadout', 'legacy_done', 'karma', 'rep',
      'injured_since', 'injured_by', 'heal_ready', 'school', 'schools',
      'enlighten_miss', 'enlighten_last_date',
      'gongfa', 'gongfa_books', 'dan_pouch', 'dan_equip', 'dan_ny_week', 'fu_pouch', 'fu_equip', 'aid_buff', 'custom_art_id', 'custom_arts_learned'
    ],
    jsonCols: new Set(['idle_books', 'idle_saved', 'loadout', 'rep', 'schools', 'gongfa_books', 'dan_pouch', 'fu_pouch', 'aid_buff', 'custom_arts_learned'])
  },
  {
    name: 'xiu_ledger',
    cols: ['id', 'openid', 'source', 'ref', 'amount', 'date', 'week', 'note', 'created_at'],
    jsonCols: new Set()
  },
  {
    name: 'xiu_claims',
    cols: ['id', 'openid', 'kind', 'xp', 'stones', 'herbs', 'scrolls', 'pills', 'note', 'ref', 'created_at'],
    jsonCols: new Set()
  },
  {
    name: 'xiu_spells',
    cols: ['openid', 'key', 'level', 'updated_at'],
    jsonCols: new Set()
  },
  {
    name: 'xiu_items',
    cols: ['id', 'openid', 'slot', 'quality', 'name', 'stats', 'equipped', 'source', 'created_at'],
    jsonCols: new Set(['stats'])
  },
  {
    name: 'xiu_mijing',
    cols: ['id', 'openid', 'chapter', 'status', 'stars', 'ms', 'hp_pct', 'floor', 'note', 'date', 'params', 'started_at', 'finished_at'],
    jsonCols: new Set(['params'])
  },
  {
    name: 'xiu_trib',
    cols: ['id', 'openid', 'tier', 'status', 'ms', 'note', 'params', 'started_at', 'finished_at'],
    jsonCols: new Set(['params'])
  },
  {
    name: 'xiu_duel',
    cols: ['id', 'openid', 'defender', 'status', 'chal_rank', 'def_rank', 'cross_tier', 'ms', 'note', 'date', 'params', 'started_at', 'finished_at'],
    jsonCols: new Set(['params'])
  },
  {
    name: 'xiu_event_runs',
    cols: ['openid', 'chain', 'scene', 'status', 'ready_date', 'need_train', 'cont', 'last_date', 'ending', 'last', 'fight', 'started_at', 'updated_at'],
    jsonCols: new Set(['last', 'fight'])
  },
  {
    name: 'xiu_event_log',
    cols: ['id', 'openid', 'chain', 'scene', 'choice', 'cont', 'date', 'created_at'],
    jsonCols: new Set()
  },
  {
    name: 'xiu_npc',
    cols: ['openid', 'npc', 'rel', 'marks', 'updated_at'],
    jsonCols: new Set(['marks'])
  },
  {
    name: 'xiu_calm',
    cols: ['openid', 'date', 'kind', 'created_at'],
    jsonCols: new Set()
  },
  {
    name: 'xiu_cheer',
    cols: ['openid', 'date', 'ref', 'kind', 'created_at'],
    jsonCols: new Set()
  },
  {
    name: 'xiu_market_listings',
    keyCol: 'seller',
    cols: ['id', 'seller', 'kind', 'item_key', 'item_name', 'item_meta', 'qty', 'price', 'status', 'buyer', 'created_at', 'sold_at'],
    jsonCols: new Set(['item_meta'])
  },
  {
    name: 'xiu_npc_shop_log',
    cols: ['openid', 'date', 'good_key', 'qty'],
    jsonCols: new Set()
  },
  {
    name: 'xiu_aid',
    keyCol: 'from_openid',
    cols: ['id', 'from_openid', 'to_openid', 'school', 'kind', 'note', 'date', 'created_at'],
    jsonCols: new Set()
  },
  {
    name: 'xiu_custom_arts',
    keyCol: 'creator',
    cols: ['id', 'creator', 'creator_name', 'creator_realm', 'name', 'elem', 'form', 'bonus', 'motto', 'learners', 'ascended', 'created_at', 'updated_at'],
    jsonCols: new Set()
  },
  {
    name: 'xiu_npc_chat_log',
    cols: ['id', 'openid', 'npc', 'user_msg', 'reply', 'used_llm', 'date', 'created_at'],
    jsonCols: new Set()
  }
]

const LADDER_COLS = ['openid', 'rank', 'daohao', 'wins', 'losses', 'defends', 'def_seen_at', 'updated_at']

function pickCols(row, cols) {
  const out = {}
  for (const col of cols) out[col] = row[col]
  return out
}

async function insertRows(c, tableName, cols, jsonCols, rows) {
  if (!rows || !rows.length) return
  const placeholders = cols.map((_, i) => '$' + (i + 1)).join(', ')
  const sql = `insert into ${tableName} (${cols.join(', ')}) values (${placeholders})`
  for (const r of rows) {
    const vals = cols.map(col => {
      const v = r[col]
      if (jsonCols && jsonCols.has(col)) {
        return typeof v === 'string' ? v : JSON.stringify(v === undefined ? {} : v)
      }
      return v
    })
    await c.query(sql, vals)
  }
}

async function captureSnapshot(c, openid, memberRowRaw) {
  const snap = {
    version: 1,
    capturedAt: Date.now(),
    member: pickCols(memberRowRaw, MEMBER_STAT_COLS),
    tables: {},
    xiu_ladder: null
  }
  for (const t of SNAP_TABLES) {
    const keyCol = t.keyCol || 'openid'
    const rows = (await c.query(`select ${t.cols.join(', ')} from ${t.name} where ${keyCol} = $1`, [openid])).rows
    snap.tables[t.name] = rows.map(r => pickCols(r, t.cols))
  }
  const ladder = (await c.query(`select ${LADDER_COLS.join(', ')} from xiu_ladder where openid = $1`, [openid])).rows[0]
  snap.xiu_ladder = ladder ? pickCols(ladder, LADDER_COLS) : null
  return snap
}

/** 将普通账号移入测试账号（记录当前所有人物数值快照） */
async function moveIn(openid, opts = {}) {
  const id = String(openid || '').trim()
  if (!id) fail('请提供会员 openid')
  const operator = String(opts.operator || 'admin').slice(0, 40)
  const note = String(opts.note || '').trim().slice(0, 100)
  const now = Date.now()

  const result = await tx(async c => {
    await c.query("select pg_advisory_xact_lock(hashtext('xiu_ledger_sync'))")
    await c.query("select pg_advisory_xact_lock(hashtext('xiu_ladder'))")
    const m = (await c.query('select * from members where openid = $1 for update', [id])).rows[0]
    if (!m) fail('会员不存在')
    if (m.is_test) fail('该账号已经是测试账号')

    const snap = await captureSnapshot(c, id, m)
    await c.query(
      `insert into test_account_snapshots (openid, snapshot, moved_in_at, moved_in_by, note)
       values ($1, $2::jsonb, $3, $4, $5)
       on conflict (openid) do update set
         snapshot = excluded.snapshot, moved_in_at = excluded.moved_in_at,
         moved_in_by = excluded.moved_in_by, note = excluded.note`,
      [id, JSON.stringify(snap), now, operator, note]
    )
    await c.query('update members set is_test = true where openid = $1', [id])

    // 移出斗法台正榜，后续名次前移，不留空洞
    const oldLadder = (await c.query('select rank from xiu_ladder where openid = $1 for update', [id])).rows[0]
    if (oldLadder && oldLadder.rank > 0) {
      await c.query('update xiu_ladder set rank = 0, updated_at = $2 where openid = $1', [id, now])
      await c.query('update xiu_ladder set rank = rank - 1 where rank > $1', [oldLadder.rank])
    }
    return {
      openid: id,
      name: memberLabel({ nickName: m.nick_name, phone: m.phone }),
      movedInAt: now,
      snapshotSummary: summarizeSnapshot(snap)
    }
  })

  invalidate()
  return result
}

/** 将测试账号移出并还原为普通账号（按移入时快照 100% 还原人物数值） */
async function moveOut(openid) {
  const id = String(openid || '').trim()
  if (!id) fail('请提供会员 openid')

  const result = await tx(async c => {
    await c.query("select pg_advisory_xact_lock(hashtext('xiu_ledger_sync'))")
    await c.query("select pg_advisory_xact_lock(hashtext('xiu_ladder'))")
    const m = (await c.query('select * from members where openid = $1 for update', [id])).rows[0]
    if (!m) fail('会员不存在')
    if (!m.is_test) fail('该账号当前不是测试账号')

    const snapRow = (await c.query('select * from test_account_snapshots where openid = $1 for update', [id])).rows[0]
    const snap = snapRow && snapRow.snapshot ? snapRow.snapshot : null

    // 1. 还原 members 数值字段 & 清除测试标记
    if (snap && snap.member) {
      const mb = snap.member
      await c.query(
        `update members set
           is_test = false,
           gender = $2, height = $3, is_body_public = $4,
           best_lift = $5::jsonb, sbd_total = $6, latest_body = $7::jsonb,
           no_show = $8, block_until = $9,
           challenge_cheat_count = $10, challenge_ban_until = $11
         where openid = $1`,
        [
          id,
          mb.gender !== undefined ? mb.gender : m.gender,
          mb.height !== undefined ? mb.height : m.height,
          mb.is_body_public !== undefined ? !!mb.is_body_public : m.is_body_public,
          JSON.stringify(mb.best_lift !== undefined ? mb.best_lift : (m.best_lift || {})),
          mb.sbd_total !== undefined ? mb.sbd_total : m.sbd_total,
          mb.latest_body === null ? null : JSON.stringify(mb.latest_body !== undefined ? mb.latest_body : m.latest_body),
          mb.no_show !== undefined ? mb.no_show : m.no_show,
          mb.block_until !== undefined ? mb.block_until : m.block_until,
          mb.challenge_cheat_count !== undefined ? mb.challenge_cheat_count : m.challenge_cheat_count,
          mb.challenge_ban_until !== undefined ? mb.challenge_ban_until : m.challenge_ban_until
        ]
      )
    } else {
      await c.query('update members set is_test = false where openid = $1', [id])
    }

    // 2. 清空并按快照完整还原全部修仙数据表
    if (snap && snap.tables) {
      for (const t of SNAP_TABLES) {
        const keyCol = t.keyCol || 'openid'
        await c.query(`delete from ${t.name} where ${keyCol} = $1`, [id])
        const rows = Array.isArray(snap.tables[t.name]) ? snap.tables[t.name] : []
        await insertRows(c, t.name, t.cols, t.jsonCols, rows)
      }
    }

    // 3. 还原斗法台梯子（若有正榜名次，则插回原位并把该位及之后的名次顺延 +1）
    await c.query('delete from xiu_ladder where openid = $1', [id])
    if (snap && snap.xiu_ladder) {
      const ld = Object.assign({}, snap.xiu_ladder)
      const maxR = (await c.query('select coalesce(max(rank), 0)::int as m from xiu_ladder')).rows[0].m
      if (Number(ld.rank) > 0) {
        const targetRank = Math.min(Number(ld.rank), maxR + 1)
        await c.query('update xiu_ladder set rank = rank + 1 where rank >= $1', [targetRank])
        ld.rank = targetRank
      }
      await insertRows(c, 'xiu_ladder', LADDER_COLS, null, [ld])
    }

    // 4. 删除快照记录
    await c.query('delete from test_account_snapshots where openid = $1', [id])

    return {
      openid: id,
      name: memberLabel({ nickName: m.nick_name, phone: m.phone }),
      restored: !!snap
    }
  })

  invalidate()
  return result
}

function summarizeSnapshot(snap) {
  if (!snap || typeof snap !== 'object') return null
  const tables = snap.tables || {}
  const st = (tables.xiu_state && tables.xiu_state[0]) || null
  const claims = tables.xiu_claims || []
  let stones = 0, herbs = 0, scrolls = 0, pills = 0
  for (const r of claims) {
    stones += Number(r.stones) || 0
    herbs += Number(r.herbs) || 0
    scrolls += Number(r.scrolls) || 0
    pills += Number(r.pills) || 0
  }
  return {
    total: st ? Number(st.total) || 0 : 0,
    realmCap: st ? Number(st.realm_cap) : -1,
    school: st ? (st.school || '') : '',
    stones,
    herbs,
    scrolls,
    pills,
    spells: (tables.xiu_spells || []).length,
    items: (tables.xiu_items || []).length,
    ladderRank: snap.xiu_ladder ? Number(snap.xiu_ladder.rank) || 0 : 0
  }
}

/** 列出全部测试账号（含当前测试态数值 + 移入前快照摘要） */
async function listTestAccounts() {
  const xiu = require('./xiu').internal
  const rules = await xiu.rulesGet()
  const rows = (await query(
    `select m.openid, m.nick_name, m.phone, m.role, m.gender, m.created_at,
            snap.moved_in_at, snap.moved_in_by, snap.note, snap.snapshot,
            s.total, s.realm_cap, s.school, s.loadout, s.figure, s.hair,
            coalesce((select sum(c.stones) from xiu_claims c where c.openid = m.openid), 0)::int as stones,
            coalesce((select sum(c.herbs) from xiu_claims c where c.openid = m.openid), 0)::int as herbs,
            coalesce((select sum(c.scrolls) from xiu_claims c where c.openid = m.openid), 0)::int as scrolls,
            coalesce((select sum(c.pills) from xiu_claims c where c.openid = m.openid), 0)::int as pills
       from members m
       left join test_account_snapshots snap on snap.openid = m.openid
       left join xiu_state s on s.openid = m.openid
      where m.is_test = true
      order by coalesce(snap.moved_in_at, m.created_at) desc`
  )).rows

  const openids = rows.map(r => r.openid)
  const [spellRows, itemRows] = openids.length
    ? await Promise.all([
      query('select openid, key, level from xiu_spells where openid = any($1::text[])', [openids]),
      query("select openid, slot, quality, name from xiu_items where openid = any($1::text[]) and equipped = true", [openids])
    ])
    : [{ rows: [] }, { rows: [] }]

  const spellsBy = {}
  for (const r of spellRows.rows) {
    if (!spellsBy[r.openid]) spellsBy[r.openid] = {}
    spellsBy[r.openid][r.key] = r.level
  }
  const weaponBy = {}
  for (const r of itemRows.rows) {
    if (r.slot === 'weapon') weaponBy[r.openid] = r.quality
  }

  return rows.map(r => {
    const realmInfo = xiu.realmCapped(Number(r.total) || 0, r.realm_cap === null || r.realm_cap === undefined ? -1 : Number(r.realm_cap), rules.thresholds)
    const snapSummary = summarizeSnapshot(r.snapshot)
    const snapRealm = snapSummary ? xiu.realmCapped(snapSummary.total, snapSummary.realmCap, rules.thresholds).fullName : '—'
    return {
      openid: r.openid,
      name: memberLabel({ nickName: r.nick_name, phone: r.phone }),
      nickName: r.nick_name || '',
      phone: r.phone || '',
      role: r.role || 'member',
      movedInAt: Number(r.moved_in_at) || 0,
      movedInBy: r.moved_in_by || '',
      note: r.note || '',
      hasSnapshot: !!r.snapshot,
      current: {
        total: Number(r.total) || 0,
        realm: realmInfo.realm,
        realmName: realmInfo.fullName,
        school: r.school || '',
        stones: r.stones,
        herbs: r.herbs,
        scrolls: r.scrolls,
        pills: r.pills,
        spells: spellsBy[r.openid] || {},
        loadout: Array.isArray(r.loadout) ? r.loadout : [],
        weaponQuality: weaponBy[r.openid] !== undefined ? weaponBy[r.openid] : -1
      },
      snapshot: snapSummary ? Object.assign({}, snapSummary, { realmName: snapRealm }) : null
    }
  })
}

/** 搜索可移入测试账号的普通会员 */
async function searchNormalMembers(keyword) {
  const xiu = require('./xiu').internal
  const rules = await xiu.rulesGet()
  const kw = String(keyword || '').trim()
  const args = []
  let where = 'm.is_test = false'
  if (kw) {
    args.push('%' + kw.replace(/[\\%_]/g, c => '\\' + c) + '%')
    where += ' and (m.nick_name ilike $1 or m.phone ilike $1 or m.openid ilike $1)'
  }
  const rows = (await query(
    `select m.openid, m.nick_name, m.phone, m.role, m.created_at,
            coalesce(s.total, 0)::int as total, coalesce(s.realm_cap, -1)::int as realm_cap, coalesce(s.school, '') as school,
            coalesce(l.rank, 0)::int as ladder_rank
       from members m
       left join xiu_state s on s.openid = m.openid
       left join xiu_ladder l on l.openid = m.openid
      where ${where}
      order by (case when m.nick_name <> '' then 0 else 1 end), coalesce(s.total, 0) desc, m.created_at desc
      limit 40`, args
  )).rows

  return rows.map(r => {
    const realmInfo = xiu.realmCapped(r.total, r.realm_cap, rules.thresholds)
    return {
      openid: r.openid,
      name: memberLabel({ nickName: r.nick_name, phone: r.phone }),
      nickName: r.nick_name || '',
      phone: r.phone || '',
      role: r.role || 'member',
      total: r.total,
      realm: realmInfo.realm,
      realmName: realmInfo.fullName,
      school: r.school || '',
      ladderRank: r.ladder_rank
    }
  })
}

/** 调整测试账号的人物数值（仅允许 is_test = true 的账号，移出时全部自动还原） */
async function tuneTestAccount(openid, patch = {}) {
  const id = String(openid || '').trim()
  if (!id) fail('请提供测试账号 openid')
  const xiu = require('./xiu').internal
  const rules = await xiu.rulesGet()
  const now = Date.now()

  await tx(async c => {
    const m = (await c.query('select openid, is_test from members where openid = $1 for update', [id])).rows[0]
    if (!m) fail('会员不存在')
    if (!m.is_test) fail('只能调整测试账号的数值，请先将其移入测试账号')

    await c.query('insert into xiu_state (openid, welcomed) values ($1, true) on conflict (openid) do nothing', [id])

    // 境界 / 修为
    if (patch.realm !== undefined && patch.realm !== '' && patch.realm !== null) {
      const r = Math.max(0, Math.min(xiu.REALMS.length - 1, Math.floor(Number(patch.realm))))
      const targetXp = rules.thresholds[r] || 0
      await c.query(
        'update xiu_state set total = $2, realm_cap = greatest(realm_cap, $3), seen_level = $4, welcomed = true where openid = $1',
        [id, targetXp, Math.max(4, r), r * 3]
      )
    } else if (patch.total !== undefined && patch.total !== '' && patch.total !== null) {
      const xp = Math.max(0, Math.min(1e8, Math.round(Number(patch.total) || 0)))
      const r = xiu.realmOf(xp, rules.thresholds).realm
      await c.query(
        'update xiu_state set total = $2, realm_cap = greatest(realm_cap, $3), seen_level = $4, welcomed = true where openid = $1',
        [id, xp, Math.max(4, r), r * 3]
      )
    }

    // 流派
    if (patch.school !== undefined) {
      const sc = String(patch.school || '')
      if (!['', 'jian', 'zhen', 'dan', 'fu'].includes(sc)) fail('流派只能为空、jian、zhen、dan 或 fu')
      const cur = (await c.query('select schools from xiu_state where openid = $1', [id])).rows[0]
      const list = Array.isArray(cur && cur.schools) ? cur.schools.slice() : []
      if (sc && !list.includes(sc)) list.push(sc)
      await c.query('update xiu_state set school = $2, schools = $3::jsonb where openid = $1', [id, sc, JSON.stringify(list)])
    }

    // 一键设置全部法术等级（1..5）
    if (patch.spellLevel !== undefined && patch.spellLevel !== '' && patch.spellLevel !== null) {
      const maxLv = (await xiu.combatGet()).spellMaxLv || 5
      const lv = Math.max(1, Math.min(maxLv, Math.floor(Number(patch.spellLevel))))
      for (const s of xiu.SPELLS) {
        await c.query(
          `insert into xiu_spells (openid, key, level, updated_at) values ($1, $2, $3, $4)
           on conflict (openid, key) do update set level = excluded.level, updated_at = excluded.updated_at`,
          [id, s.key, lv, now]
        )
      }
    }

    // 携带法术槽
    if (Array.isArray(patch.loadout)) {
      const valid = patch.loadout.map(String).filter(k => xiu.SPELLS.some(s => s.key === k)).slice(0, 4)
      if (valid.length) {
        await c.query('update xiu_state set loadout = $2::jsonb where openid = $1', [id, JSON.stringify(valid)])
      }
    }

    // 兵器品质（-1 卸下 / 0~4 装备对应品质剑）
    if (patch.weaponQuality !== undefined && patch.weaponQuality !== '' && patch.weaponQuality !== null) {
      const q = Math.floor(Number(patch.weaponQuality))
      await c.query("update xiu_items set equipped = false where openid = $1 and slot = 'weapon' and equipped = true", [id])
      if (q >= 0 && q <= 4) {
        const wtype = ['sword', 'blade', 'staff', 'fist_w'].includes(String(patch.weaponType || '')) ? String(patch.weaponType) : 'sword'
        const item = xiu.rollItem('weapon', q, null, wtype)
        await c.query(
          `insert into xiu_items (id, openid, slot, quality, name, stats, equipped, source, created_at)
           values ($1, $2, 'weapon', $3, $4, $5::jsonb, true, 'test_tune', $6)`,
          [newId(), id, item.quality, item.name, JSON.stringify(item.stats), now]
        )
      }
    }

    // 灵石 / 灵草 / 残卷 / 凝元丹 目标余额
    const curBal = (await c.query(
      'select coalesce(sum(stones), 0)::int as stones, coalesce(sum(herbs), 0)::int as herbs, coalesce(sum(scrolls), 0)::int as scrolls, coalesce(sum(pills), 0)::int as pills from xiu_claims where openid = $1',
      [id]
    )).rows[0]
    let dStones = 0, dHerbs = 0, dScrolls = 0, dPills = 0
    if (patch.stones !== undefined && patch.stones !== '' && patch.stones !== null) dStones = Math.max(0, Math.round(Number(patch.stones) || 0)) - curBal.stones
    if (patch.herbs !== undefined && patch.herbs !== '' && patch.herbs !== null) dHerbs = Math.max(0, Math.round(Number(patch.herbs) || 0)) - curBal.herbs
    if (patch.scrolls !== undefined && patch.scrolls !== '' && patch.scrolls !== null) dScrolls = Math.max(0, Math.round(Number(patch.scrolls) || 0)) - curBal.scrolls
    if (patch.pills !== undefined && patch.pills !== '' && patch.pills !== null) dPills = Math.max(0, Math.round(Number(patch.pills) || 0)) - curBal.pills
    if (dStones || dHerbs || dScrolls || dPills) {
      await c.query(
        `insert into xiu_claims (id, openid, kind, xp, stones, herbs, scrolls, pills, note, ref, created_at)
         values ($1, $2, 'test_tune', 0, $3, $4, $5, $6, '测试账号调参', '', $7)`,
        [newId(), id, dStones, dHerbs, dScrolls, dPills, now]
      )
    }
  })

  return (await listTestAccounts()).find(x => x.openid === id) || null
}

/** 启动时一次性迁移：
 *  1) 确保原硬编码的 Yu 测试号以完整快照方式迁入测试账号表（可随时移出还原）
 *  2) 确保雷阵雨（o5bjc4qI1ME8eNUtWE09sLqOE4aE）明确为普通账号（is_test = false）并恢复正常斗法台榜位
 */
async function ensureInitialMigration() {
  const ran = (await query(
    `insert into xiu_migrations (key, at) values ('test_accounts_v1', $1)
     on conflict (key) do nothing returning key`,
    [Date.now()]
  )).rows
  if (!ran.length) return

  // 1. 明确保证雷阵雨为非测试账号
  await query('update members set is_test = false where openid = $1', [LEIZHENYU_OPENID])
  await query('delete from test_account_snapshots where openid = $1', [LEIZHENYU_OPENID])

  // 2. 若原 Yu 测试号存在且尚未移入测试账号，则按标准流程（带完整快照）移入
  const yu = (await query('select openid, is_test from members where openid = $1', [LEGACY_TEST_OPENID])).rows[0]
  if (yu && !yu.is_test) {
    try {
      await moveIn(LEGACY_TEST_OPENID, { operator: 'migration', note: '原默认测试号迁移' })
    } catch (e) {
      console.warn('migrate legacy test member failed:', e.message)
    }
  }
  invalidate()
}

module.exports = {
  isTest,
  getTestSet,
  invalidate,
  moveIn,
  moveOut,
  listTestAccounts,
  searchNormalMembers,
  tuneTestAccount,
  ensureInitialMigration,
  LEGACY_TEST_OPENID,
  LEIZHENYU_OPENID
}
