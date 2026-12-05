// 媒体地址守卫：只认本系统存储产出的地址
//
// 两个好处：
//   1) 不会有人往业务里塞广告/违规外链
//   2) 删业务行时，字节能真的被清掉（外链的字节我们管不到）
//
// 认这两种：
//   · 数据库驱动：<baseUrl>/api/media/<32hex>，且 media 表里确实有这条
//   · 云存储驱动：当前 COS / OSS 配置的访问域名（管理页可切驱动，切了旧地址仍要能认）
const { query } = require('./db')
const { fail } = require('./common')
const storage = require('./storage')

function mediaIdOf(url) {
  const m = String(url || '').trim().match(/\/api\/media\/([0-9a-f]{32})(?:[?#]|$)/)
  return m ? m[1] : ''
}

async function ownBaseUrls() {
  const cfg = await storage.getConfig()
  const allow = []
  if (cfg.driver === 'cos') {
    if (cfg.cos.publicBaseUrl) allow.push(cfg.cos.publicBaseUrl.replace(/\/+$/, '') + '/')
    if (cfg.cos.bucket && cfg.cos.region) {
      allow.push('https://' + cfg.cos.bucket + '.cos.' + cfg.cos.region + '.myqcloud.com/')
    }
  } else if (cfg.driver === 'oss') {
    if (cfg.oss.publicBaseUrl) allow.push(cfg.oss.publicBaseUrl.replace(/\/+$/, '') + '/')
    if (cfg.oss.bucket && cfg.oss.region) {
      allow.push('https://' + cfg.oss.bucket + '.' + cfg.oss.region + '.aliyuncs.com/')
    }
  }
  return allow
}

// 空值返回 ''，非法地址直接 fail
async function assertOwnMediaUrl(url, label) {
  const raw = String(url || '').trim()
  if (!raw) return ''
  const name = label || '文件'

  const id = mediaIdOf(raw)
  if (id) {
    const exists = (await query('select 1 from media where id = $1', [id])).rows.length
    if (!exists) fail(name + '还没上传成功，请重新上传')
    return raw
  }

  const allow = await ownBaseUrls()
  if (allow.some(p => raw.indexOf(p) === 0)) return raw
  fail(name + '只能上传到本系统，不支持外部链接')
}

module.exports = { mediaIdOf, assertOwnMediaUrl }
