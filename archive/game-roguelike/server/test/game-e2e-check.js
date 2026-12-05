// 一次性联调脚本：确认当前环境的签票地址 + 票能否在本环境换到会话
// 用法（容器内）：node test/game-e2e-check.js
const { query } = require('../lib/db')
const { getMember } = require('../lib/common')
const game = require('../lib/game')

async function main() {
  const row = (await query('select openid from members limit 1')).rows[0]
  if (!row) {
    console.log('库里没有会员，跳过')
    return
  }
  const me = await getMember(row.openid)
  const r = await game.gameTokenMint({ me })
  console.log('openid:', me._id)
  console.log('url   :', r.url)
  const s = await game.gameSessionExchange({ me, data: { token: r.token } })
  console.log('session:', s.session ? 'OK' : 'FAIL')
  console.log('member :', s.member && s.member.name, '| 起始层', s.talent && s.talent.startFloor)
}

main().then(() => process.exit(0)).catch(e => {
  console.log('ERR', e.message)
  process.exit(1)
})
