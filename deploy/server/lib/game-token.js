// 游戏 H5 令牌（纯函数，不依赖数据库，便于本地单测）
//
// 两段式：
//   1) game_token：小程序内以 wx 登录态调用 gameTokenMint 签发，绑 openid，5 分钟 TTL，一次性
//      → 塞进 web-view URL：https://game.novrein.com/?t=<game_token>
//   2) game_session：H5 用 game_token 换得，2 小时 TTL，H5 后续所有请求都带它
//
// 签名：base64url(payload) + '.' + base64url(HMAC-SHA256(payload)) 截断 43 字符
// 密钥：GAME_TOKEN_SECRET 优先；未配置时由现有部署密钥派生（同一台服务器稳定），
//       避免新增必填环境变量导致老部署起不来。生产建议显式配置 GAME_TOKEN_SECRET。
const crypto = require('crypto')

const TTL_TOKEN = 5 * 60e3        // game_token：5 分钟
const TTL_SESSION = 2 * 3600e3    // game_session：2 小时

function secret() {
  if (process.env.GAME_TOKEN_SECRET) return process.env.GAME_TOKEN_SECRET
  return crypto.createHash('sha256')
    .update('lianti|' + (process.env.WX_SECRET || '') + '|' + (process.env.ADMIN_PASSWORD || ''))
    .digest('hex')
}

function b64u(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
function unb64u(str) {
  return Buffer.from(String(str).replace(/-/g, '+').replace(/_/g, '/'), 'base64')
}
function hmac(payload) {
  return b64u(crypto.createHmac('sha256', secret()).update(payload).digest()).slice(0, 43)
}

function sign(openid, ttl, typ) {
  const body = { o: openid, typ, exp: Date.now() + ttl, nonce: crypto.randomBytes(9).toString('base64url') }
  const payload = b64u(Buffer.from(JSON.stringify(body), 'utf8'))
  return { token: payload + '.' + hmac(payload), exp: body.exp, nonce: body.nonce }
}

function verify(token, typ) {
  if (!token || typeof token !== 'string') return null
  const dot = token.lastIndexOf('.')
  if (dot <= 0) return null
  const payload = token.slice(0, dot)
  const sig = token.slice(dot + 1)
  const want = hmac(payload)
  const a = Buffer.from(sig)
  const b = Buffer.from(want)
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null
  let body = null
  try { body = JSON.parse(unb64u(payload).toString('utf8')) } catch (e) { return null }
  if (!body || body.typ !== typ || !body.o || !(body.exp > Date.now())) return null
  return body
}

function mintToken(openid, ttl) { return sign(openid, ttl || TTL_TOKEN, 'gt') }
function mintSession(openid, ttl) { return sign(openid, ttl || TTL_SESSION, 'gs') }
function verifyToken(token) { return verify(token, 'gt') }
function verifySession(token) { return verify(token, 'gs') }

module.exports = { mintToken, mintSession, verifyToken, verifySession, TTL_TOKEN, TTL_SESSION }
