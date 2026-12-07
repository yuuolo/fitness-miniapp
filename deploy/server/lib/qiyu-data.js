// 炼体宗 · 奇遇内容（文字修仙第一期试水：两条事件链 + 四个单次奇遇）
//
// 写法：
//   场景 scene：{ title, npc, lines, choices }
//     lines 每项是一句话，或 { if: 条件, t: '句子' }（条件满足才出现，用来做 NPC 记得你的台词）
//   选项 choice：{ label, req, cost, eff, text, go } 或 { label, req, fight: { foe, mul, win: {...}, lose: {...} } }
//     req  条件（不满足时选项灰掉并说明差什么）：
//          herbs / stones 持有灵草、灵石；week 本周练了几天；days7 近 7 天练了几天；
//          grade 体测根骨品级（0 下品 1 中品 2 上品 3 天品）；karmaMin / karmaMax 善恶；mark / notMark 这个 NPC 记得的事
//     cost 选了就扣（灵草、灵石）
//     eff  后果：xp 修为、stones、herbs、scrolls 法术残卷、karma 善恶、rep { 势力: 增减 }、
//          npc { id（默认场景的 npc）, rel 好感, mark 记住一件事 }、item { slot, q 品质 0~4, name }
//     go   下一步：{ scene, gap } gap 天后继续（这期间没修过身再晚一天；gap 0 = 当场接着演）；{ end: 结局 }；{ stay: true } 留在这一幕改日再来
//   战斗 fight：用斗法台的引擎打一个 NPC（foe 见 FOES），mul 是相对你自己的强度
// 训练是加成不是门槛：链的下一节隔 gap 天解锁，这期间修过身（练过 / 静修 / 打气 / 体测）到点就续，没有就再晚一天；
// 每天奇遇练过 3 次、没练 2 次；每个检定场景至少留一个不靠训练的选项。

const FACTIONS = { lianti: '炼体宗', sanxiu: '散修盟', danding: '丹鼎阁', wanjian: '万剑山', xuesha: '血煞魔门' }

const NPCS = {
  shen: { name: '沈青崖', title: '残剑客', faction: 'wanjian' },
  hanshuang: { name: '韩霜', title: '万剑山弟子', faction: 'wanjian' },
  zhao: { name: '赵三刀', title: '劫修', faction: 'sanxiu' },
  qian: { name: '钱九', title: '血煞门', faction: 'xuesha' },
  laozhe: { name: '摆摊老者', title: '坊市', faction: 'sanxiu' }
}

// 奇遇里的对手：强度按你自己的属性乘 mul，法术等级跟你的境界走
const FOES = {
  hanshuang: { name: '韩霜', title: '万剑山弟子', elem: '金', spells: ['ice', 'guard'], weapon: 2, hair: 'topknot_silver', figure: 'f' },
  zhao: { name: '赵三刀', title: '劫修', elem: '土', spells: ['fireball'], weapon: 0, hair: 'topknot_brown', figure: 'm' },
  qian: { name: '钱九', title: '血煞门', elem: '火', spells: ['fireball', 'heal'], weapon: 1, hair: 'topknot_navy', figure: 'm' }
}

const CHAINS = {
  // ---------- 残剑客（万剑山，剑修入门）：第三节的一次选择分出三条路 ----------
  canjian: {
    title: '残剑客', region: 'wanjian', realm: 1, npc: 'shen', start: 'n1',
    endings: {
      master: '拜师', feud: '夺剑结仇', beaten: '夺剑未成', returned: '物归原主',
      bury: '葬剑悟意', rust: '拾得锈剑', incense: '一炷清香', refused: '擦肩而过'
    },
    scenes: {
      n1: {
        title: '山道遇残剑客',
        lines: [
          '你练完功，沿万剑山的山道往下走。',
          '路边石上靠着一个灰衣剑客，脸色青白，怀里抱着一柄断成两截的剑。',
          '「道友……」他声音很轻，「我被人追了三天三夜。这把「秋水」不能落到他们手里，替我保管几日，伤好了我来取。」'
        ],
        choices: [
          {
            label: '收下断剑',
            eff: { karma: 3, npc: { rel: 10, mark: 'kept' } },
            text: ['你把断剑包好，收进储物袋。剑客点点头，起身没入山林。', '走出几步，他回头说：「我叫沈青崖。」'],
            go: { scene: 'n2', gap: 2 }
          },
          {
            label: '用一份灵草替他止血，再收下断剑',
            req: { herbs: 1 }, cost: { herbs: 1 },
            eff: { karma: 6, npc: { rel: 25, mark: 'healed' } },
            text: ['你嚼碎灵草敷在他的伤口上，血慢慢止住了。', '「沈青崖记下了。」他把断剑交到你手里，起身没入山林。'],
            go: { scene: 'n2', gap: 2 }
          },
          {
            label: '不想惹麻烦，摇头离开',
            text: ['你绕过他继续下山。走出很远再回头，石上已经没人了。'],
            go: { end: 'refused' }
          }
        ]
      },
      n2: {
        title: '断剑夜鸣',
        lines: [
          '这几天你又练了一次。夜里，储物袋里的断剑忽然嗡嗡作响。',
          '你把它取出来，剑尖自己转向北方，像在找什么人。'
        ],
        choices: [
          {
            label: '循着剑鸣，明天去北山',
            eff: { npc: { rel: 5 } },
            text: ['你把断剑横在膝上，守了它一夜。天亮时剑鸣小了，剑尖仍然指着北山。'],
            go: { scene: 'n3', gap: 1 }
          },
          {
            label: '拿去青石坊市找人估价',
            eff: { stones: 20, karma: -3, npc: { mark: 'appraised' } },
            text: ['掌柜端详半天，只肯付二十灵石押金：「秋水？这是万剑山的东西，烫手。」', '你收了押金，把剑又带了回来。剑鸣一夜没停。'],
            go: { scene: 'n3', gap: 1 }
          }
        ]
      },
      n3: {
        title: '北山寻人',
        lines: [
          '你在北山一处石洞里找到了沈青崖。他伤得比上次更重，身下的血已经发黑。',
          { if: { mark: 'healed' }, t: '「又是你……上回的灵草，我还没谢你。」' },
          { if: { mark: 'appraised' }, t: '他瞥了一眼你腰间：「剑……还在就好。」' },
          '洞外传来脚步声，追他的人不远了。'
        ],
        choices: [
          {
            label: '用两份灵草救治他',
            req: { herbs: 2 }, cost: { herbs: 2 },
            eff: { karma: 8, rep: { wanjian: 10 }, npc: { rel: 30, mark: 'saved' } },
            text: ['你把灵草捣成泥敷上，又渡了一口真气给他。追兵在洞外转了两圈，走远了。', '沈青崖缓过一口气：「断剑的另一半，沉在北冥寒潭底。你若肯替我取来……」'],
            go: { scene: 'n4a', gap: 1 }
          },
          {
            label: '背起他硬闯出去',
            req: { grade: 2 },
            eff: { karma: 8, rep: { wanjian: 10 }, npc: { rel: 30, mark: 'saved' } },
            text: ['你把他背上肩，从追兵的缝隙里硬冲了出去，一口气跑回了山门。', '沈青崖伏在你背上笑了：「好筋骨。断剑的另一半在北冥寒潭底，你若肯替我取来……」'],
            go: { scene: 'n4a', gap: 1 }
          },
          {
            label: '趁他昏迷，拿走他的剑鞘和剑谱',
            eff: { karma: -12, rep: { wanjian: -10 }, npc: { rel: -60, mark: 'robbed' } },
            text: ['你把剑鞘和一卷剑谱揣进怀里，悄悄退出石洞。', '身后，追兵的脚步声停在了洞口。'],
            go: { scene: 'n4b', gap: 1 }
          },
          {
            label: '把断剑放在他手边，转身离开',
            eff: { npc: { mark: 'left' } },
            text: ['你把断剑轻轻放在他手边，转身出了石洞。洞外的脚步声越来越近。'],
            go: { scene: 'n4c', gap: 2 }
          }
        ]
      },
      n4a: {
        title: '寒潭取剑',
        lines: [
          '沈青崖的伤好了些，他带你来到北冥寒潭边。',
          '「另一半「秋水」就在潭底。潭水极寒，气血不旺的人下去，就上不来了。」'
        ],
        choices: [
          {
            label: '潜入寒潭',
            req: { week: 3 },
            eff: { xp: 80, karma: 5, rep: { wanjian: 10 }, npc: { rel: 30, mark: 'master' }, item: { slot: 'weapon', q: 2, name: '秋水剑' } },
            text: ['这一周练下来气血正旺，你一口气潜到潭底，摸到了那半截剑。', '两截断剑在你手里合拢，发出一声清越的长鸣。', '沈青崖接过剑看了很久，又把它递回给你：「它认你了。你可愿意，叫我一声师父？」', '他传你一卷《青莲剑歌》。（剑修开放后可以直接修习）'],
            go: { end: 'master' }
          },
          {
            label: '凭筋骨硬抗寒气，潜下去',
            req: { grade: 2 },
            eff: { xp: 80, karma: 5, rep: { wanjian: 10 }, npc: { rel: 30, mark: 'master' }, item: { slot: 'weapon', q: 2, name: '秋水剑' } },
            text: ['寒气刺骨，你咬牙凭一身筋骨扛了下来，摸到了潭底的半截剑。', '两截断剑在你手里合拢，发出一声清越的长鸣。', '沈青崖接过剑看了很久，又把它递回给你：「它认你了。你可愿意，叫我一声师父？」', '他传你一卷《青莲剑歌》。（剑修开放后可以直接修习）'],
            go: { end: 'master' }
          },
          {
            label: '气血还不够，练几天再来',
            text: ['「不急。」沈青崖说，「气血足了再来。剑在潭底，跑不了。」'],
            go: { stay: true }
          }
        ]
      },
      n4b: {
        title: '仇家上门',
        npc: 'hanshuang',
        lines: [
          '两天后，一个白衣剑修堵在了你的洞府门口。',
          '「万剑山，韩霜。」她的剑尖垂着，「沈师兄的剑鞘和剑谱，交出来。」'
        ],
        choices: [
          {
            label: '拔剑迎战',
            fight: {
              foe: 'hanshuang', mul: 1,
              win: {
                text: ['韩霜的剑被你震脱了手。她捡起剑，咬着牙退出洞府：「万剑山记住你了。」', '你翻开剑谱，扉页写着两个字：秋水。'],
                eff: { stones: 60, karma: -8, rep: { wanjian: -15 }, npc: { id: 'shen', mark: 'feud' }, item: { slot: 'weapon', q: 1, name: '残剑·秋水' } },
                go: { end: 'feud' }
              },
              lose: {
                text: ['你被一剑挑飞了兵器。韩霜收回剑谱，又从你身上拿走三十灵石：「算是沈师兄的汤药钱。」'],
                eff: { stones: -30, npc: { id: 'shen', mark: 'feud' } },
                go: { end: 'beaten' }
              }
            }
          },
          {
            label: '交还剑鞘和剑谱，赔个不是',
            eff: { karma: 5, rep: { wanjian: 5 }, npc: { id: 'shen', rel: 20, mark: 'returned' } },
            text: ['你把东西双手奉还。韩霜愣了一下，收剑入鞘。', '「沈师兄说过，那天在北山，是你替他引开了一半追兵。」她顿了顿，「这件事，到此为止。」'],
            go: { end: 'returned' }
          }
        ]
      },
      n4c: {
        title: '北山孤坟',
        lines: [
          '几天后你又路过北山。石洞外多了一座新坟，坟前插着那半截断剑。',
          '风吹过剑身，发出低低的鸣声。'
        ],
        choices: [
          {
            label: '在坟前静坐',
            req: { days7: 4 },
            eff: { xp: 120, karma: 5, npc: { mark: 'jianyi' } },
            text: ['这一周你练得勤，心也静。你在坟前坐到天黑，剑鸣渐渐和你的呼吸合在了一起。', '你悟出了一缕剑意。（剑修开放后，这缕剑意会让你多叠一层剑意）'],
            go: { end: 'bury' }
          },
          {
            label: '拔走断剑',
            eff: { karma: -3, item: { slot: 'weapon', q: 0, name: '锈剑' } },
            text: ['剑一离土就锈了，像是不愿跟你走。'],
            go: { end: 'rust' }
          },
          {
            label: '敬一炷香，离开',
            eff: { karma: 2, xp: 30 },
            text: ['香火燃尽，剑鸣也停了。'],
            go: { end: 'incense' }
          }
        ]
      }
    }
  },

  // ---------- 劫修拦路（落霞古道）：收服 / 放走 / 反劫 ----------
  jiexiu: {
    title: '劫修拦路', region: 'luoxia', realm: 1, npc: 'zhao', start: 'n1',
    endings: {
      robbed: '破财', escaped: '脱身', paid: '破财消灾', subdued: '收服', subdued_good: '收服',
      freed: '放走', counter: '反劫', counter_lost: '反被劫', repaid: '物归原主'
    },
    scenes: {
      n1: {
        title: '古道遇劫',
        lines: [
          '落霞古道上，一个满脸横肉的汉子拎着三把刀，从树后跳了出来。',
          '「此路是我开！留下五十灵石，饶你过去。」'
        ],
        choices: [
          {
            label: '拔剑',
            fight: {
              foe: 'zhao', mul: 0.8,
              win: {
                text: ['三把刀被你一把一把打落在地。赵三刀扑通跪下：「好汉饶命！」'],
                go: { scene: 'beg', gap: 0 }
              },
              lose: {
                text: ['你被打翻在地。赵三刀摸走了你二十灵石，扬长而去。'],
                eff: { stones: -20, npc: { mark: 'beat_me' } },
                go: { end: 'robbed' }
              }
            }
          },
          {
            label: '转身就跑',
            req: { days7: 3 },
            eff: { npc: { mark: 'escaped' } },
            text: ['你这一周没少练，脚下生风。赵三刀追了二里地，扶着树喘得直不起腰。'],
            go: { end: 'escaped' }
          },
          {
            label: '破财消灾，给他五十灵石',
            req: { stones: 50 }, cost: { stones: 50 },
            eff: { npc: { rel: 5, mark: 'paid' } },
            text: ['赵三刀掂了掂灵石，咧嘴一笑，让开了路。'],
            go: { end: 'paid' }
          }
        ]
      },
      beg: {
        title: '跪地求饶',
        lines: ['赵三刀磕头如捣蒜：「小的上有老下有小，实在是饿急了才干这个……」'],
        choices: [
          {
            label: '收服他，让他替你跑腿',
            eff: { karma: 4, rep: { sanxiu: 5 }, npc: { rel: 30, mark: 'subdued' } },
            text: ['「从今往后，你跟着我。」', '赵三刀愣了半天，眼圈一红：「是，老大！」'],
            go: { scene: 'n2s', gap: 2 }
          },
          {
            label: '训斥一顿，放他走',
            eff: { karma: 6, npc: { rel: 15, mark: 'freed' } },
            text: ['你把他骂了个狗血淋头，又把他的刀扔进了山涧。', '赵三刀抱着头跑了，跑出很远还回头鞠了一躬。'],
            go: { scene: 'n2f', gap: 2 }
          },
          {
            label: '反劫：把他身上的东西全拿走',
            eff: { stones: 60, karma: -15, rep: { sanxiu: -10 }, npc: { rel: -50, mark: 'counter' } },
            text: ['你从他身上摸出六十灵石，连那三把刀也拿走了。', '赵三刀坐在地上，恶狠狠地盯着你：「你等着。」'],
            go: { scene: 'n2c', gap: 2 }
          }
        ]
      },
      n2s: {
        title: '跟班来报',
        lines: ['赵三刀一路小跑来找你：「老大！我打听到古道边有个散修的旧洞府，荒了好几年，没人看着！」'],
        choices: [
          {
            label: '带他去看看',
            eff: { xp: 40, stones: 30, herbs: 3, npc: { rel: 10 } },
            text: ['洞府里只剩些坛坛罐罐，角落的药圃倒还活着。你们挖了三株灵草，又在石缝里摸出三十灵石。'],
            go: { end: 'subdued' }
          },
          {
            label: '让他把东西如数上交宗门',
            eff: { xp: 40, karma: 5, rep: { lianti: 10 }, npc: { rel: 10 } },
            text: ['赵三刀把洞府里的东西一样不落地送到了宗门。管事长老多看了你两眼。'],
            go: { end: 'subdued_good' }
          }
        ]
      },
      n2f: {
        title: '古道回礼',
        lines: ['你再走落霞古道时，路边石头上放着一个布包。', '布包里是两株灵草，还有一张歪歪扭扭的字条：「改了。——赵」'],
        choices: [
          {
            label: '收下',
            eff: { xp: 30, herbs: 2, karma: 3, npc: { rel: 10 } },
            text: ['你把字条折好，收进了袖子里。'],
            go: { end: 'freed' }
          }
        ]
      },
      n2c: {
        title: '大哥寻仇',
        npc: 'qian',
        lines: [
          '赵三刀带着一个独臂的高大汉子拦在古道上：「就是他！」',
          '「血煞门，钱九。」独臂汉子咧嘴一笑，「抢我兄弟的东西，得还。」'
        ],
        choices: [
          {
            label: '迎战',
            fight: {
              foe: 'qian', mul: 1.05,
              win: {
                text: ['钱九捂着肩膀退了三步，啐了一口：「血煞门记下你了。」他拽着赵三刀消失在古道尽头，丢下一个钱袋。'],
                eff: { stones: 80, karma: -5, rep: { xuesha: -15 }, npc: { mark: 'beaten_by_me' } },
                go: { end: 'counter' }
              },
              lose: {
                text: ['你被一掌拍进了路边的泥里。钱九从你身上拿回了六十灵石，又多拿了一些。'],
                eff: { stones: -60 },
                go: { end: 'counter_lost' }
              }
            }
          },
          {
            label: '把抢来的六十灵石还回去',
            req: { stones: 60 }, cost: { stones: 60 },
            eff: { karma: 8, npc: { id: 'zhao', rel: 30, mark: 'repaid' } },
            text: ['钱九接过灵石，挑了挑眉：「倒是个讲理的。」', '赵三刀低着头，没敢看你。'],
            go: { end: 'repaid' }
          }
        ]
      }
    }
  }
}

// 单次奇遇：每天一个，按今天做了什么换池子；练力量的多在万剑山，跑步骑车的多在落霞古道
const ONCE = {
  jianzhong: {
    title: '剑冢试剑', region: 'wanjian', pool: 'strength',
    lines: ['万剑山的剑冢里插满了无主的古剑。传说只有气力够的人，才拔得动其中一柄。'],
    choices: [
      {
        label: '试着拔一柄',
        req: { grade: 1 },
        eff: { xp: 20, item: { slot: 'weapon', q: 1 } },
        text: ['你握住一柄青锈斑斑的剑，一发力，剑身「锵」地一声离了石。'],
        go: { end: 'ok' }
      },
      {
        label: '在剑冢前练一套剑',
        eff: { xp: 30 },
        text: ['剑风扫过，满冢古剑轻轻震了一下，像是在应和。'],
        go: { end: 'ok' }
      }
    ]
  },
  shangdui: {
    title: '护送商队', region: 'luoxia', pool: 'aerobic',
    lines: ['一支商队在落霞古道边歇脚。领队愁眉苦脸：前面那段路常有劫修。'],
    choices: [
      {
        label: '护送他们一程',
        req: { week: 2 },
        eff: { stones: 40, karma: 3, rep: { sanxiu: 5 } },
        text: ['你陪着商队走完了那段山路，一路平安。领队硬塞给你一袋灵石。'],
        go: { end: 'ok' }
      },
      {
        label: '给他们指一条绕开的小路',
        eff: { xp: 20, karma: 2 },
        text: ['领队千恩万谢，带着商队拐进了小路。'],
        go: { end: 'ok' }
      }
    ]
  },
  xiaolu: {
    title: '迷路的鹿妖', region: 'lingu', pool: '',
    lines: ['灵谷的草丛里缩着一只小鹿妖，后腿上缠着猎户的套索，见了你直发抖。'],
    choices: [
      {
        label: '解开套索，放它走',
        eff: { karma: 5, herbs: 1 },
        text: ['它一溜烟跑了。过了一会儿又跑回来，叼着一株灵草放在你脚边。'],
        go: { end: 'ok' }
      },
      {
        label: '抓去坊市卖了',
        eff: { karma: -8, stones: 35 },
        text: ['坊市的药商给了你三十五灵石。小鹿妖被关进笼子时，一直看着你。'],
        go: { end: 'ok' }
      },
      {
        label: '不管它',
        text: ['你走开了。身后的草丛里，呜咽声越来越小。'],
        go: { end: 'ok' }
      }
    ]
  },
  canye: {
    title: '摆摊老者', region: 'fangshi', pool: '', npc: 'laozhe',
    lines: ['青石坊市的角落，一个老者守着一摊发黄的书页：「法术残卷，五十灵石一卷，童叟无欺。」'],
    choices: [
      {
        label: '买一卷',
        req: { stones: 50 }, cost: { stones: 50 },
        eff: { scrolls: 1, npc: { rel: 5 } },
        text: ['老者从最底下抽出一卷递给你：「这卷是真的。」'],
        go: { end: 'ok' }
      },
      {
        label: '帮他收摊',
        eff: { xp: 20, karma: 3, npc: { rel: 10, mark: 'helped' } },
        text: ['天快黑了，你帮老者把书页一摞摞捆好。他拍拍你的肩：「好孩子，下回给你便宜些。」'],
        go: { end: 'ok' }
      },
      {
        label: '看看就走',
        text: ['老者也不招呼你，眯着眼晒太阳。'],
        go: { end: 'ok' }
      }
    ]
  }
,

  // ---- 下面这些不靠训练也会遇到（不能锻炼的人也有得玩）----
  // pool：travel 游历（谁都可能遇到）/ calm 静修打卡那天 / cheer 给同门打过气那天 / test 做了体测那天 / injury 养伤期间 / heal 伤愈出关（只一次）
  qiju: {
    title: '石桌残局', region: 'shanmen', pool: 'travel',
    lines: ['山门外的石桌上摆着一局残棋，四下无人，棋盘边压着一张纸条：「解得开者，可取桌下之物。」'],
    choices: [
      { label: '琢磨一番', eff: { stones: 15 }, text: ['你盯着棋盘看了半炷香，落下一子。桌下的木匣「咔」地弹开，里面是十五块灵石。'], go: { end: 'ok' } },
      { label: '不碰别人的东西', eff: { karma: 1 }, text: ['你摇摇头走了。身后的松林里，似乎有人轻笑了一声。'], go: { end: 'ok' } }
    ]
  },
  tiaofu: {
    title: '石阶上的挑夫', region: 'wentian', pool: 'travel',
    lines: ['问天峰的石阶上，一个挑夫歇在半道，担子压得他直不起腰。'],
    choices: [
      { label: '递给他一壶水', eff: { karma: 2, xp: 8 }, text: ['他咕咚咕咚喝完，抹抹嘴：「小仙长心善，必有好报。」'], go: { end: 'ok' } },
      { label: '陪他歇一会儿，听他说说山下的事', eff: { karma: 1, stones: 10 }, text: ['他说坊市最近灵草涨价了，又从怀里摸出几块碎灵石硬塞给你：「谢你陪我说话。」'], go: { end: 'ok' } },
      { label: '绕过去', text: ['你侧身让过，继续往上走。'], go: { end: 'ok' } }
    ]
  },
  tingsong: {
    title: '松下听风', region: 'shanmen', pool: 'calm',
    lines: ['你在山门后的老松下坐定。风过松针，沙沙如潮，心里那些杂念一层层沉了下去。'],
    choices: [
      { label: '顺着风声调息', eff: { xp: 15 }, text: ['一呼一吸，渐渐和松涛合在一处。再睁眼时，周身轻了几分。'], go: { end: 'ok' } },
      { label: '把这些日子的修行理一理', eff: { xp: 12, karma: 1 }, text: ['你想起几处练得太急的地方，暗暗记下：下回慢些，稳些。'], go: { end: 'ok' } },
      { label: '靠着树干打个盹', eff: { stones: 8 }, text: ['松风太舒服，你睡着了。醒来时一只松鼠蹲在你膝上，留下几块亮晶晶的碎灵石就跑了。'], go: { end: 'ok' } }
    ]
  },
  guanxing: {
    title: '半山观星', region: 'wentian', pool: 'calm',
    lines: ['入夜，你登上问天峰半腰。星河低垂，像是伸手就能摸到。'],
    choices: [
      { label: '静观星移', eff: { xp: 15 }, text: ['你看了很久。群星各行其道，不急不缓——修行大概也是这样。'], go: { end: 'ok' } },
      { label: '对着星空许个愿', eff: { karma: 2 }, text: ['「愿同门都练得长久，少些伤病。」说完，你自己也笑了。'], go: { end: 'ok' } }
    ]
  },
  xieli: {
    title: '同门的谢意', region: 'shanmen', pool: 'cheer',
    lines: ['一位同门在山门口叫住你：「前几天你给我打气，那天我差点就不想练了。」他往你手里塞了个小布包。'],
    choices: [
      { label: '收下', eff: { stones: 20, karma: 2 }, text: ['布包里是二十块灵石，还有一张字条：「下回一起练。」'], go: { end: 'ok' } },
      { label: '推辞：举手之劳', eff: { karma: 4, xp: 10 }, text: ['他挠挠头，硬是拉着你在山门前走了一圈才肯放你走。'], go: { end: 'ok' } }
    ]
  },
  xiaoshimei: {
    title: '小师妹的心事', region: 'shanmen', pool: 'cheer',
    lines: ['新入门的小师妹蹲在斗法台边抹眼泪：怎么练都追不上别人。'],
    choices: [
      { label: '陪她说说话', eff: { karma: 3, xp: 10 }, text: ['你说起自己刚入门时的狼狈样，她破涕为笑：「原来你也这样过啊。」'], go: { end: 'ok' } },
      { label: '教她一个省力的窍门', eff: { karma: 2, xp: 15 }, text: ['你把发力的窍门讲给她听。她试了两遍，眼睛亮了。'], go: { end: 'ok' } }
    ]
  },
  cegu: {
    title: '测骨台', region: 'shanmen', pool: 'test',
    lines: ['你刚做完体测，宗门的测骨台上灵光微亮。值守长老捋着胡子打量你。', { if: { grade: 2 }, t: '「根骨上品以上，难得，难得。」' }],
    choices: [
      { label: '请长老指点', eff: { xp: 25 }, text: ['长老按了按你的肩背：「哪里弱，就从哪里练起。」他在你的修行簿上添了几笔。'], go: { end: 'ok' } },
      { label: '把结果记进宗门簿', eff: { stones: 20 }, text: ['你在宗门簿上写下这次的体测，执事按例给了一份灵石。'], go: { end: 'ok' } }
    ]
  },
  yaolu: {
    title: '药庐', region: 'shanmen', pool: 'injury',
    lines: ['药庐里飘着苦香。看炉的孙婆婆瞥你一眼：「伤了就好好养，急不得。」'],
    choices: [
      { label: '讨一碗药汤', eff: { herbs: 1 }, text: ['药汤苦得你直皱眉。孙婆婆又塞给你一株灵草：「回去泡水喝。」'], go: { end: 'ok' } },
      { label: '坐着帮她分拣药材', eff: { xp: 15, karma: 2 }, text: ['你坐着拣了一下午药材，手没闲着，伤处也没累着。'], go: { end: 'ok' } }
    ]
  },
  jingguan: {
    title: '洞府静观', region: 'shanmen', pool: 'injury',
    lines: ['伤处还隐隐作痛，你干脆在洞府里静坐，什么也不做。'],
    choices: [
      { label: '在心里把功法走一遍', eff: { xp: 15 }, text: ['一招一式在心里过了一遍，竟比真练时看得更清楚。'], go: { end: 'ok' } },
      { label: '听演武场的呼喝声', eff: { xp: 8, karma: 1 }, text: ['同门们练得热闹。你听着，心里痒痒的，又多了几分盼头。'], go: { end: 'ok' } }
    ]
  },
  chuguan: {
    title: '伤愈出关', region: 'shanmen', pool: 'heal',
    lines: ['伤好了。你推开洞府的石门，山风扑面，演武场上的同门远远朝你招手。'],
    choices: [
      { label: '先从最轻的练起', eff: { xp: 30, herbs: 1 }, text: ['你一点点找回手感。执事远远看着，点了点头：「这就对了，别一回来就猛练。」'], go: { end: 'ok' } },
      { label: '去斗法台露个面', eff: { stones: 30, karma: 2 }, text: ['同门们围上来问长问短，有人把攒下的灵石分了你一份：「出关贺礼！」'], go: { end: 'ok' } }
    ]
  }
}

module.exports = { FACTIONS, NPCS, FOES, CHAINS, ONCE }
