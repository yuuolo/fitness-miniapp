// 训练记录（原「健身友圈」）：教练代发、列表、详情、删除
// 2026-12-12 起按个人主体过审要求改为私密：每条只有本人和教练及以上能看；点赞、分享海报下线，会员不能搜别人
const https = require('https')
const { query, tx } = require('./db')
const {
  cnDate, cnDateTime, fail, need, newId, memberLabel, memberRow, momentRow,
  configGet, configSet, ROLE_LEVEL
} = require('./common')
const { accessToken } = require('./notify')
const storage = require('./storage')
const limits = require('./limits')
const notifyTopics = require('./notify-topics')
const features = require('./features')
const prints = require('./prints')

const MAX_CONTENT = 500
const MAX_MEDIA = 9
const PAGE_SIZE = 20
const DETAIL_PAGE = 'pages/moments/detail/detail'

// 小程序码 scene 最多 32 字符，用 10 位短码指回动态
function makeShort() {
  const t = Date.now().toString(36).slice(-6)
  const r = Math.random().toString(36).slice(2, 6)
  return t + r
}

function isStaff(me) {
  return (ROLE_LEVEL[me.role] || 0) >= ROLE_LEVEL.admin
}

// 教练或以上都可以帮会员发（代拍）
function canCoach(me) {
  return (ROLE_LEVEL[me.role] || 0) >= ROLE_LEVEL.coach
}

// 训练记录一律私密：作者本人和教练及以上能看，其他会员看不到（含 2026-12-12 以前公开发的历史记录）
function canSee(m, me) {
  return m.openid === me._id || canCoach(me)
}

// 列表和详情共用一套出参，避免前端两套字段
function momentView(m, me) {
  const likedBy = m.likedBy || []
  return {
    _id: m._id,
    openid: m.openid,
    authorName: m.authorName,
    isMine: m.openid === me._id,
    type: m.type,
    content: m.content || '',
    media: m.media || [],
    coachName: m.coachName || '',
    visibility: m.visibility || 'all',
    date: m.date,
    time: cnDateTime(m.createdAt),
    createdAt: m.createdAt,
    likeCount: likedBy.length,
    liked: likedBy.indexOf(me._id) >= 0,
    canDelete: m.openid === me._id || isStaff(me)
  }
}

// 图片/视频先由小程序上传，这里只收地址（云存储 fileID 或自建 https 地址）
// 数量 / 时长 / 体积都按管理页配置校验（limits 不传就用默认值）
function cleanMedia(list, cfg) {
  const c = cfg || limits.DEFAULTS
  const arr = Array.isArray(list) ? list : []
  const maxCount = Math.min(c.maxCount || MAX_MEDIA, MAX_MEDIA)
  if (arr.length > maxCount) fail('最多 ' + maxCount + ' 个视频或照片')

  const out = arr.map(x => ({
    fileID: String(x.fileID || ''),
    type: x.type === 'video' ? 'video' : 'image',
    duration: Number(x.duration) || 0,
    size: Number(x.size) || 0,
    thumb: String(x.thumb || ''),
    // 来源：camera 现拍 / album 相册选的（打卡修为按比例计）；老版本小程序不传，按现拍算
    src: x.src === 'camera' || x.src === 'album' ? x.src : ''
  })).filter(x => /^(cloud:\/\/|https:\/\/)/.test(x.fileID))

  const mb = n => (n / 1024 / 1024).toFixed(1) + 'MB'
  let total = 0
  for (const m of out) {
    if (m.type === 'video') {
      // 0 表示不限
      if (c.maxDuration > 0 && m.duration > c.maxDuration) {
        fail('视频 ' + m.duration + ' 秒，超过 ' + c.maxDuration + ' 秒上限，请拍短一点')
      }
      if (c.maxVideoMB > 0 && m.size > c.maxVideoMB * limits.MB) {
        fail('视频 ' + mb(m.size) + '，超过 ' + c.maxVideoMB + 'MB 上限')
      }
    }
    total += m.size
  }
  if (c.maxTotalMB > 0 && total > c.maxTotalMB * limits.MB) {
    fail('这条动态合计 ' + mb(total) + '，超过 ' + c.maxTotalMB + 'MB 上限，少选几个或选小一点的')
  }
  return out
}

async function insertMoment(client, doc) {
  // short 有唯一索引，小概率冲突时重试
  for (let attempt = 0; attempt < 5; attempt++) {
    const id = newId()
    try {
      await client.query(
        `insert into moments (id, openid, author_name, content, media, type, coach_id, coach_name,
           liked_by, short, poster_qr, status, date, created_at, visibility)
         values ($1, $2, $3, $4, $5, $6, $7, $8, '[]'::jsonb, $9, '', 'normal', $10, $11, $12)`,
        [id, doc.openid, doc.authorName, doc.content, JSON.stringify(doc.media), doc.type,
          doc.coachId, doc.coachName, doc.short, doc.date, doc.createdAt, doc.visibility || 'all']
      )
      return id
    } catch (e) {
      if (e.code === '23505' && attempt < 4) {
        doc.short = makeShort()
        continue
      }
      throw e
    }
  }
  throw new Error('short 生成失败')
}

async function postMoment({ me, data }) {
  need(me, 'coach')
  if (me.role !== 'coach' && me.role !== 'admin') fail('仅教练可代发修炼')
  const targetOpenid = data.openid
  if (!targetOpenid || targetOpenid === me._id) fail('请选择要代发的会员')
  const target = memberRow((await query('select * from members where openid = $1', [targetOpenid])).rows[0])
  if (!target) fail('会员不存在')
  if (target.isTest) fail('测试账号不参与训练打卡和记录')

  const content = String(data.content || '').trim()
  if (content.length > MAX_CONTENT) fail('文字不能超过 ' + MAX_CONTENT + ' 个字')
  const cfg = await limits.get()
  const media = cleanMedia(data.media, cfg).map(item => ({ ...item, training: true }))
  if (!content && !media.length) fail('写点什么，或者选一个视频/照片')

  const now = Date.now()
  const byCoach = target._id !== me._id
  const doc = {
    openid: target._id,
    authorName: memberLabel(target),
    content,
    media,
    type: media.some(x => x.type === 'video') ? 'video' : (media.length ? 'image' : 'text'),
    coachId: byCoach ? me._id : '',
    coachName: byCoach ? memberLabel(me) : '',
    short: makeShort(),
    date: cnDate(now),
    createdAt: now,
    visibility: 'coach' // 一律私密（见 canSee）
  }
  // 炼体宗：发帖前后各同步一次修为，差值就是这条打卡带来的修为（提示「修为 +N」）
  const xiu = await xiuHook()
  let before = 0
  if (xiu) {
    try {
      await xiu.syncMembers([target._id])
      before = await xiu.dayTotal(target._id, doc.date)
    } catch (e) {
      console.warn('xiu sync before post failed', e.message)
    }
  }
  // 打卡防刷：标出以前发过的图（dup），和动态一起写入；之后把指纹绑到这条动态
  const id = await tx(async client => {
    await prints.markDuplicates(client, doc.media, { openid: doc.openid, date: doc.date })
    const newId = await insertMoment(client, doc)
    await prints.bind(client, newId, doc.media)
    return newId
  })
  const view = momentView(momentRow((await query('select * from moments where id = $1', [id])).rows[0]), me)
  if (xiu) {
    try {
      await xiu.syncMembers([target._id])
      view.xiuGain = Math.max(0, (await xiu.dayTotal(target._id, doc.date)) - before)
      view.xiuNote = xiu.checkinNote(doc.media, await xiu.rulesGet(), false)
    } catch (e) {
      console.warn('xiu sync after post failed', e.message)
    }
  }
  return view
}

// 修炼功能开着才挂钩；任何异常都不影响发帖本身
async function xiuHook() {
  try {
    const state = await features.get()
    if (state && state.xiuxian === false) return null
    return require('./xiu').internal
  } catch (e) {
    return null
  }
}

async function momentList({ me, data }) {
  need(me, 'member')
  const before = Number(data.before) || 0
  // 搜索只给教练及以上（会员只看得到自己的记录，不需要搜）；1 个字起就能搜（匹配内容或作者名）
  const keyword = canCoach(me) ? String(data.keyword || '').trim().slice(0, 30) : ''
  const onlyVideo = data.onlyVideo === true || data.onlyVideo === '1'
  const params = [before, PAGE_SIZE, me._id, canCoach(me)]
  let where = "status = 'normal' and ($1::bigint = 0 or created_at < $1::bigint)" +
    " and (openid = $3 or $4::boolean)" +
    " and not exists (select 1 from members tm where tm.openid = moments.openid and tm.is_test)"
  if (keyword) {
    params.push('%' + keyword + '%')
    where += ' and (content ilike $' + params.length + ' or author_name ilike $' + params.length + ')'
  }
  if (onlyVideo) where += " and type = 'video'"
  const sql = 'select * from moments where ' + where + ' order by created_at desc limit $2'
  const list = (await query(sql, params)).rows.map(momentRow)
  const cfg = await limits.get()
  return {
    // 列表里每条最多显示 feedThumbs 个，剩下的在详情页看
    list: list.map(m => {
      const view = momentView(m, me)
      const all = view.media || []
      if (all.length > cfg.feedThumbs) {
        view.media = all.slice(0, cfg.feedThumbs)
        view.mediaCount = all.length
        view.hiddenMedia = all.length - cfg.feedThumbs
      }
      return view
    }),
    hasMore: list.length === PAGE_SIZE,
    feedThumbs: cfg.feedThumbs,
    keyword: String(data.keyword || '').trim(),
    onlyVideo: data.onlyVideo === true || data.onlyVideo === '1'
  }
}
async function momentDetail({ me, data }) {
  need(me, 'member')
  const m = momentRow((await query('select * from moments where id = $1', [data.id])).rows[0])
  if (!m || m.status !== 'normal' || !canSee(m, me)) fail('动态不存在或已删除')
  const view = momentView(m, me)
  // 炼体宗：这条动态的打卡是否已被教练 / 管理员判为无效（只给教练及以上看）
  if (canCoach(me)) {
    try {
      view.xiuVoided = !!(await query('select 1 from xiu_void where moment_id = $1', [m._id])).rows.length
    } catch (e) {
      view.xiuVoided = false
    }
  }
  return view
}

async function deleteMoment({ me, data }) {
  need(me, 'member')
  const m = momentRow((await query('select * from moments where id = $1', [data.id])).rows[0])
  if (!m || m.status !== 'normal') fail('动态不存在或已删除')
  if (m.openid !== me._id && !isStaff(me)) fail('只能删除自己的动态')
  await query("update moments set status = 'deleted' where id = $1", [m._id])
  return { ok: true }
}

// 点赞：事务内读改写整个数组，健身房量级下足够
// 训练记录私密后会员之间不再点赞（2026-12-12）。教练及以上的「点赞」保留，作为「确认这条打卡」：
// 当天 +coachBonus 修为（见 xiu.js），数据仍记在 liked_by
async function likeMoment({ me, data }) {
  need(me, 'member')
  if (!canCoach(me)) fail('训练记录不支持点赞')
  return tx(async client => {
    const m = momentRow((await client.query(
      'select * from moments where id = $1 for update', [data.id]
    )).rows[0])
    if (!m || m.status !== 'normal' || !canSee(m, me)) fail('动态不存在或已删除')
    const likedBy = (m.likedBy || []).slice()
    const idx = likedBy.indexOf(me._id)
    const want = data.like === undefined ? idx < 0 : !!data.like
    if (want && idx < 0) likedBy.push(me._id)
    if (!want && idx >= 0) likedBy.splice(idx, 1)
    await client.query('update moments set liked_by = $2 where id = $1', [m._id, JSON.stringify(likedBy)])
    // 给同门的动态点赞 = 打了一次气（炼体宗奇遇用；测试账号不计入）
    if (want && idx < 0 && m.openid !== me._id && !me.isTest) require('./xiu-qiyu').internal.noteCheer(me._id, 'moment:' + m._id, 'like')
    return { liked: want, likeCount: likedBy.length }
  })
}

// ---------- 分享海报 ----------

function httpsJson(url, body) {
  return new Promise((resolve, reject) => {
    const payload = Buffer.from(JSON.stringify(body))
    const req = https.request(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': payload.length }
    }, res => {
      const chunks = []
      res.on('data', c => chunks.push(c))
      res.on('end', () => {
        const buf = Buffer.concat(chunks)
        const type = res.headers['content-type'] || ''
        if (type.indexOf('application/json') >= 0) {
          let parsed = {}
          try {
            parsed = JSON.parse(buf.toString('utf8'))
          } catch (e) {
            return reject(new Error('小程序码接口返回无法解析'))
          }
          if (parsed.errcode) {
            const err = new Error(parsed.errmsg || '小程序码生成失败')
            err.errcode = parsed.errcode
            return reject(err)
          }
          return reject(new Error('小程序码接口没有返回图片'))
        }
        resolve(buf)
      })
    })
    req.setTimeout(10000, () => req.destroy(new Error('小程序码接口超时')))
    req.on('error', reject)
    req.write(payload)
    req.end()
  })
}

// 分享海报已下线（2026-12-12，训练记录不再对外分享）
async function momentPoster({ me, data }) {
  need(me, 'member')
  fail('训练记录不支持生成分享海报')
  const m = momentRow((await query('select * from moments where id = $1', [data.id])).rows[0])
  if (!m || m.status !== 'normal' || !canSee(m, me)) fail('动态不存在或已删除')
  if (m.visibility === 'coach') fail('仅教练可见的动态不能生成分享海报')
  if (m.posterQr) return { fileID: m.posterQr, cached: true }

  let short = m.short
  if (!short) {
    short = makeShort()
    await query('update moments set short = $2 where id = $1', [m._id, short])
  }

  try {
    const at = await accessToken()
    const buf = await httpsJson(
      'https://api.weixin.qq.com/wxa/getwxacodeunlimit?access_token=' + encodeURIComponent(at),
      { scene: 's=' + short, page: DETAIL_PAGE, width: 280, checkPath: false }
    )
    // 海报图片也走存储抽象层（数据库 / COS / OSS）
    const saved = await storage.put(buf, { ext: 'jpg', mime: 'image/jpeg' })
    const fileID = saved.url
    await query('update moments set poster_qr = $2 where id = $1', [m._id, fileID])
    return { fileID, cached: false }
  } catch (e) {
    console.warn('wxacode.getUnlimited failed', e.errcode || e.message)
    // 个人主体未认证时拿不到动态小程序码，退回到管理员手工上传的静态码
    const fallback = await configGet('posterQr')
    if (fallback && fallback.fileID) {
      return { fileID: fallback.fileID, cached: false, static: true }
    }
    fail('小程序码生成失败(' + (e.errcode || 'unknown') + ')：' + (e.message || ''))
  }
}

// 管理员上传一张静态小程序码，作为未认证主体的兜底入口
async function setPosterQr({ me, data }) {
  need(me, 'admin')
  const fileID = String(data.fileID || '')
  if (!/^(cloud:\/\/|https:\/\/)/.test(fileID)) fail('请先上传一张小程序码图片')
  await configSet('posterQr', { fileID, updatedAt: Date.now(), operator: me._id })
  return { fileID }
}

// 扫海报上的码进来时用短码找动态
async function momentByShort({ me, data }) {
  need(me, 'member')
  const short = String(data.short || '')
  if (!short) fail('缺少短码')
  const m = momentRow((await query(
    "select * from moments where short = $1 and status = 'normal' limit 1", [short]
  )).rows[0])
  if (!m || !canSee(m, me)) fail('动态不存在或已删除')
  return momentView(m, me)
}

// 上传限制（只读，会员也能看）：前端在上传前先用它检查体积/时长
async function uploadLimits({ me }) {
  need(me, 'member')
  const cfg = await limits.get()
  return {
    maxDuration: cfg.maxDuration,
    maxVideoMB: cfg.maxVideoMB,
    maxRawVideoMB: cfg.maxRawVideoMB,
    maxTotalMB: cfg.maxTotalMB,
    maxCount: cfg.maxCount,
    feedThumbs: cfg.feedThumbs
  }
}

module.exports = {
  postMoment, momentList, momentDetail, deleteMoment, likeMoment,
  momentPoster, momentByShort, setPosterQr, uploadLimits
}
