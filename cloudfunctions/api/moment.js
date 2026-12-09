const {
  cloud, db, _, cnDate, cnDateTime, fail, need, getDoc, memberLabel, ROLE_LEVEL
} = require('./common')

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
  return (ROLE_LEVEL[me.role] || 0) >= ROLE_LEVEL.staff
}

// 教练或以上都可以帮会员发（代拍）
function canCoach(me) {
  return (ROLE_LEVEL[me.role] || 0) >= ROLE_LEVEL.coach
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
    date: m.date,
    time: cnDateTime(m.createdAt),
    createdAt: m.createdAt,
    likeCount: likedBy.length,
    liked: likedBy.indexOf(me._id) >= 0,
    canDelete: m.openid === me._id || isStaff(me)
  }
}

// 视频/图片先由小程序上传到云存储，这里只收 fileID
function cleanMedia(list) {
  const arr = Array.isArray(list) ? list : []
  if (arr.length > MAX_MEDIA) fail('最多 ' + MAX_MEDIA + ' 个视频或照片')
  return arr.map(x => ({
    fileID: String(x.fileID || ''),
    type: x.type === 'video' ? 'video' : 'image',
    duration: Number(x.duration) || 0,
    thumb: String(x.thumb || '')
  })).filter(x => /^cloud:\/\//.test(x.fileID))
}

async function postMoment({ me, data }) {
  need(me, 'coach')
  if (me.role !== 'coach' && me.role !== 'admin') fail('仅教练可代发修炼')
  const targetOpenid = data.openid
  if (!targetOpenid || targetOpenid === me._id) fail('请选择要代发的会员')
  const target = await getDoc('members', targetOpenid)
  if (!target) fail('会员不存在')

  const content = String(data.content || '').trim()
  if (content.length > MAX_CONTENT) fail('文字不能超过 ' + MAX_CONTENT + ' 个字')
  const media = cleanMedia(data.media)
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
    likedBy: [],
    short: makeShort(),
    posterQr: '',
    status: 'normal',
    date: cnDate(now),
    createdAt: now
  }
  const res = await db.collection('moments').add({ data: doc })
  return momentView(Object.assign({ _id: res._id }, doc), me)
}

async function momentList({ me, data }) {
  need(me, 'member')
  const before = Number(data.before) || 0
  const where = before ? { status: 'normal', createdAt: _.lt(before) } : { status: 'normal' }
  const list = (await db.collection('moments').where(where)
    .orderBy('createdAt', 'desc').limit(PAGE_SIZE).get()).data
  return {
    list: list.map(m => momentView(m, me)),
    hasMore: list.length === PAGE_SIZE
  }
}

async function momentDetail({ me, data }) {
  need(me, 'member')
  const m = await getDoc('moments', data.id)
  if (!m || m.status !== 'normal') fail('动态不存在或已删除')
  return momentView(m, me)
}

async function deleteMoment({ me, data }) {
  need(me, 'member')
  const m = await getDoc('moments', data.id)
  if (!m || m.status !== 'normal') fail('动态不存在或已删除')
  if (m.openid !== me._id && !isStaff(me)) fail('只能删除自己的动态')
  await db.collection('moments').doc(m._id).update({ data: { status: 'deleted' } })
  return { ok: true }
}

// 点赞：读改写整个数组，健身房量级下足够，避免引入数组原子操作
async function likeMoment({ me, data }) {
  need(me, 'member')
  const m = await getDoc('moments', data.id)
  if (!m || m.status !== 'normal') fail('动态不存在或已删除')
  const likedBy = (m.likedBy || []).slice()
  const idx = likedBy.indexOf(me._id)
  const want = data.like === undefined ? idx < 0 : !!data.like
  if (want && idx < 0) likedBy.push(me._id)
  if (!want && idx >= 0) likedBy.splice(idx, 1)
  await db.collection('moments').doc(m._id).update({ data: { likedBy } })
  return { liked: want, likeCount: likedBy.length }
}

// 生成这条动态的小程序码（分享海报用），生成一次后缓存在动态文档上
async function momentPoster({ me, data }) {
  need(me, 'member')
  const m = await getDoc('moments', data.id)
  if (!m || m.status !== 'normal') fail('动态不存在或已删除')
  if (m.posterQr) return { fileID: m.posterQr, cached: true }

  let short = m.short
  if (!short) {
    short = makeShort()
    await db.collection('moments').doc(m._id).update({ data: { short } })
  }

  let fileID = ''
  try {
    // scene 会出现在被扫码页面的 options.scene 里，形如 s=xxxxxxxxxx
    const res = await cloud.openapi.wxacode.getUnlimited({
      scene: 's=' + short,
      page: DETAIL_PAGE,
      width: 280,
      checkPath: false
    })
    const up = await cloud.uploadFile({
      cloudPath: 'posters/' + m._id + '_' + Date.now() + '.jpg',
      fileContent: res.buffer
    })
    fileID = up.fileID
  } catch (e) {
    console.warn('wxacode.getUnlimited failed', e.errCode, e.errMsg || e.message)
    // 个人主体未认证时拿不到动态小程序码，退回到管理员手工上传的静态码
    const fallback = await getDoc('config', 'posterQr')
    if (fallback && fallback.fileID) {
      return { fileID: fallback.fileID, cached: false, static: true }
    }
    fail('小程序码生成失败(' + (e.errCode || 'unknown') + ')：' + (e.errMsg || e.message || ''))
  }

  await db.collection('moments').doc(m._id).update({ data: { posterQr: fileID } })
  return { fileID, cached: false }
}

// 管理员上传一张静态小程序码，作为未认证主体的兜底入口
async function setPosterQr({ me, data }) {
  need(me, 'staff')
  const fileID = String(data.fileID || '')
  if (!/^cloud:\/\//.test(fileID)) fail('请先上传一张小程序码图片')
  await db.collection('config').doc('posterQr').set({
    data: { fileID, updatedAt: Date.now(), operator: me._id }
  })
  return { fileID }
}

// 扫海报上的码进来时用短码找动态
async function momentByShort({ me, data }) {
  need(me, 'member')
  const short = String(data.short || '')
  if (!short) fail('缺少短码')
  const list = (await db.collection('moments').where({ short, status: 'normal' }).limit(1).get()).data
  if (!list.length) fail('动态不存在或已删除')
  return momentView(list[0], me)
}

module.exports = {
  postMoment, momentList, momentDetail, deleteMoment, likeMoment,
  momentPoster, momentByShort, setPosterQr
}
