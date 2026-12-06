// 打卡防刷：上传文件的内容指纹
//
// 每个经服务器上传的文件（图片、视频）记一条指纹：
//   sha256 —— 字节完全相同（同一个文件再传一次）
//   dhash  —— 64 位差值哈希（缩成 9×8 灰度图比相邻像素明暗），图片重新压缩 / 截图 / 缩放后仍基本不变；
//             视频取封面帧算。两张图 dhash 相差不超过 DHASH_MAX 位，视为同一张图。
// 发动态时用它判断「这张图以前发过」：重复的图不计打卡修为（动态照常发布）。
const crypto = require('crypto')
const fsp = require('fs/promises')
const os = require('os')
const path = require('path')
const { execFile } = require('child_process')
const { query } = require('./db')

const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg'
const DHASH_MAX = 4

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex')
}

// 9×8 灰度像素 → 64 位 dhash（返回带符号 bigint 的十进制字符串，直接存 Postgres bigint）
function dhashOfPixels(px) {
  if (!px || px.length < 72) return null
  let v = 0n
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      v = (v << 1n) | (px[r * 9 + c] > px[r * 9 + c + 1] ? 1n : 0n)
    }
  }
  return BigInt.asIntN(64, v).toString()
}

function grayPixels(file) {
  return new Promise(resolve => {
    execFile(FFMPEG, [
      '-loglevel', 'error', '-i', file, '-frames:v', '1',
      '-vf', 'scale=9:8:flags=area,format=gray', '-f', 'rawvideo', 'pipe:1'
    ], { encoding: 'buffer', timeout: 20000, maxBuffer: 1024 * 1024 }, (err, stdout) => {
      resolve(err ? null : stdout)
    })
  })
}

/** 图片字节 → dhash；ffmpeg 不可用或解码失败返回 null（只是少了感知比对，不影响上传） */
async function dhashOf(buf, ext) {
  if (!buf || !buf.length) return null
  const file = path.join(os.tmpdir(), 'print-' + crypto.randomBytes(8).toString('hex') + '.' + (ext || 'jpg'))
  try {
    await fsp.writeFile(file, buf)
    return dhashOfPixels(await grayPixels(file))
  } catch (e) {
    return null
  } finally {
    await fsp.rm(file, { force: true }).catch(() => {})
  }
}

/** 上传成功后记一条指纹；失败只打日志，绝不影响上传本身 */
async function record(url, { openid, kind, bytes, ext, frame }) {
  try {
    if (!url) return
    const sha = bytes ? sha256(bytes) : ''
    // 图片用原图算 dhash；视频用封面帧（frame，jpg）
    const dh = kind === 'video' ? (frame ? await dhashOf(frame, 'jpg') : null) : await dhashOf(bytes, ext)
    await query(
      `insert into media_prints (url, openid, kind, sha256, dhash, created_at)
       values ($1, $2, $3, $4, $5, $6) on conflict (url) do nothing`,
      [url, openid || '', kind === 'video' ? 'video' : 'image', sha, dh, Date.now()]
    )
  } catch (e) {
    console.warn('media print failed', e.message)
  }
}

/**
 * 给一条即将发布的动态的每个文件标记是否重复（m.dup = true）。
 * 算重复的情况：
 *   ① 这个文件本身已经用在另一条正常的动态里（同一地址重发）；
 *   ② 和更早的动态里的文件字节相同；
 *   ③ 不是现拍的（相册选的 / 来源不明）且 dhash 很接近。
 * 比对范围：本人任何一天的动态 + 其他会员「不同日期」的动态。
 *   同一天别人发过的同一张图不算重复 —— 一起上课的合照，每个人都练了。
 * 现拍的图只做字节比对，免得每天在同一面镜子前的自拍被误判。
 */
async function markDuplicates(client, media, { openid, date }) {
  const urls = media.map(m => m.fileID)
  if (!urls.length) return media
  const own = (await client.query(
    `select p.url, p.sha256, p.dhash::text as dhash,
            exists (select 1 from moments m where m.id = p.moment_id and m.status = 'normal') as used
       from media_prints p where p.url = any($1::text[])`, [urls]
  )).rows
  const byUrl = new Map(own.map(r => [r.url, r]))
  for (const m of media) {
    const p = byUrl.get(m.fileID)
    if (!p) continue                 // 没有指纹（老文件 / 云存储地址）：不判
    if (p.used) { m.dup = true; continue }
    const fuzzy = m.src !== 'camera' && p.dhash != null
    const hit = (await client.query(
      `select 1 from media_prints q join moments mo on mo.id = q.moment_id
        where q.url <> $1 and mo.status = 'normal'
          and (mo.openid = $2 or mo.date <> $3)
          and ((q.sha256 <> '' and q.sha256 = $4)
               or ($5 and q.dhash is not null and bit_count((q.dhash # $6::bigint)::bit(64)) <= $7))
        limit 1`,
      [m.fileID, openid, date, p.sha256, fuzzy, fuzzy ? p.dhash : '0', DHASH_MAX]
    )).rows
    if (hit.length) m.dup = true
  }
  return media
}

/** 动态发布后把它用到的文件指纹绑定到这条动态 */
async function bind(client, momentId, media) {
  const urls = media.map(m => m.fileID).filter(Boolean)
  if (!urls.length) return
  await client.query(
    // 之前绑定的动态已删除的，改绑到新动态（删了重发同一张图，之后照样能查出重复）
    `update media_prints set moment_id = $2
      where url = any($1::text[])
        and (moment_id = '' or not exists (
          select 1 from moments m where m.id = media_prints.moment_id and m.status = 'normal'))`,
    [urls, momentId]
  )
}

module.exports = { sha256, dhashOf, dhashOfPixels, record, markDuplicates, bind, DHASH_MAX }
