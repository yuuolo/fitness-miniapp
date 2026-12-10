// 会员：首页、资料、我的卡
const https = require('https')
const { query } = require('./db')
const { fail, need } = require('./common')
const { isInitialized } = require('./system')
const features = require('./features')
const limits = require('./limits')
const layout = require('./layout')
const { accessToken } = require('./notify')

// 必填三件事：头像、昵称、手机号，缺一项就不算填完
// 前端据此强制引导到「完善资料」页，服务端也会拦掉非白名单 action
const PHONE_RE = /^1\d{10}$/

function profileMissing(me) {
  const miss = []
  if (!String((me && me.avatar) || '').trim()) miss.push('avatar')
  if (!String((me && me.nickName) || '').trim()) miss.push('nickName')
  if (!PHONE_RE.test(String((me && me.phone) || '').trim())) miss.push('phone')
  return miss
}

function profileReady(me) {
  return profileMissing(me).length === 0
}

// 缺项对应的中文名，前后端提示共用一套说法
const PROFILE_LABELS = {
  avatar: '头像',
  nickName: '昵称',
  phone: '手机号'
}

function profileMissingText(me) {
  return profileMissing(me).map(k => PROFILE_LABELS[k] || k).join('、')
}

function publicMe(me) {
  if (!me) return null
  const missing = profileMissing(me)
  return {
    _id: me._id,
    nickName: me.nickName,
    phone: me.phone,
    role: me.role,
    blockUntil: me.blockUntil || 0,
    avatar: me.avatar || '',
    gender: me.gender || '',
    isTest: !!me.isTest,
    // 前端用来强制/提示「资料还没填完」
    profileReady: missing.length === 0,
    profileMissing: missing
  }
}

// 调微信接口（POST JSON）
function postJson(url, body) {
  return new Promise((resolve, reject) => {
    const payload = Buffer.from(JSON.stringify(body || {}))
    const req = https.request(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': payload.length }
    }, res => {
      let raw = ''
      res.on('data', c => { raw += c })
      res.on('end', () => {
        try {
          resolve(JSON.parse(raw))
        } catch (e) {
          reject(new Error('微信接口返回异常'))
        }
      })
    })
    req.setTimeout(10000, () => req.destroy(new Error('微信接口超时')))
    req.on('error', reject)
    req.write(payload)
    req.end()
  })
}

async function home({ openid, me }) {
  const [initialized, featureState, blocks, mediaLimits] = await Promise.all([
    isInitialized(),
    features.memberState(me),
    layout.forRole(me && me.role),
    limits.get()
  ])
  const visibleBlocks = featureState.xiuxian ? blocks : blocks.filter(b =>
    b.type !== 'link' || !/^\/pages\/(xiu|mijing|duel|spells|bag|trib)\//.test(b.page))
  if (!initialized || !me) {
    return {
      initialized: false,
      me: publicMe(me),
      features: featureState,
      layout: visibleBlocks,
      mediaLimits
    }
  }
  // 炼体宗开着时带上「相册选的按 %」，发帖页提示用（规则有缓存，不会每次查库）
  let xiuAlbumPct
  if (featureState && featureState.xiuxian !== false) {
    try {
      xiuAlbumPct = (await require('./xiu').internal.rulesGet()).albumPct
    } catch (e) {}
  }
  return {
    initialized,
    me: publicMe(me),
    features: featureState,
    // 首页布局：管理员按角色配好的模块顺序
    layout: visibleBlocks,
    // 上传与展示限制（管理页可调）
    mediaLimits,
    xiuAlbumPct
  }
}

async function updateProfile({ openid, me, data }) {
  need(me, 'member')
  const patch = {}
  if (data.nickName !== undefined) {
    const n = String(data.nickName).trim()
    if (!n || n.length > 20) fail('昵称需为 1–20 个字')
    patch.nickName = n
  }
  if (data.phone !== undefined) {
    const p = String(data.phone).trim()
    if (!/^1\d{10}$/.test(p)) fail('请输入 11 位手机号')
    patch.phone = p
  }
  if (data.avatar !== undefined) {
    const a = String(data.avatar || '')
    // 云开发时代是 cloud:// 文件 ID；自建后端之后是 https:// 图片地址
    if (a && !/^(cloud:\/\/|https:\/\/)/.test(a)) fail('头像地址不正确，请重新选择')
    patch.avatar = a
  }
  if (!Object.keys(patch).length) fail('没有要修改的内容')

  const sets = []
  const values = [openid]
  const map = { nickName: 'nick_name', phone: 'phone', avatar: 'avatar' }
  for (const [k, v] of Object.entries(patch)) {
    values.push(v)
    sets.push(map[k] + ' = $' + values.length)
  }
  await query(`update members set ${sets.join(', ')} where openid = $1`, values)
  return publicMe(Object.assign({}, me, patch))
}



// 一键获取手机号：小程序端 <button open-type="getPhoneNumber"> 拿到 code，
// 服务端用它换真实号码（需要小程序已认证，个人主体用不了，会返回错误码）。
async function bindPhone({ openid, me, data }) {
  need(me, 'member')
  const code = String(data.code || '').trim()
  if (!code) fail('缺少手机号授权 code')

  const at = await accessToken()
  const res = await postJson(
    'https://api.weixin.qq.com/wxa/business/getuserphonenumber?access_token=' + encodeURIComponent(at),
    { code }
  )
  if (res.errcode) {
    // 常见：-6010 未认证主体 / 40029 code 无效 / 40001 token 失效
    const tips = {
      '-6010': '小程序未完成认证，无法一键获取手机号',
      40029: '授权已过期，请重试',
      40001: '服务端凭证失效，请稍后重试'
    }
    fail(tips[res.errcode] || ('获取手机号失败：' + (res.errmsg || res.errcode)))
  }
  const info = res.phone_info || {}
  const phone = String(info.purePhoneNumber || info.phoneNumber || '').replace(/^\+?86/, '')
  if (!/^1\d{10}$/.test(phone)) fail('获取到的手机号格式不正确')

  await query('update members set phone = $2 where openid = $1', [openid, phone])
  return publicMe(Object.assign({}, me, { phone }))
}

module.exports = {
  home, updateProfile, bindPhone, publicMe,
  // 以下三个是纯函数，供 index.js 做资料门禁，已列入 INTERNAL_EXPORTS
  profileMissing, profileReady, profileMissingText
}
