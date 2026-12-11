// 炼体宗 · 奇遇内容（文字修仙第一期试水：两条事件链 + 四个单次奇遇）
//
// 写法：
//   场景 scene：{ title, npc, lines, choices }
//     lines 每项是一句话，或 { if: 条件, t: '句子' }（条件满足才出现，用来做 NPC 记得你的台词）
//   选项 choice：{ label, req, cost, eff, text, go } 或 { label, req, fight: { foe, mul, win: {...}, lose: {...} } }
//     req  条件（不满足时选项灰掉并说明差什么）：
//          herbs / stones 持有灵草、灵石；week 本周练了几天；days7 近 7 天练了几天；calm7 近 7 天静修了几天（不用锻炼）；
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
  laozhe: { name: '摆摊老者', title: '坊市', faction: 'sanxiu' },
  xiaoqi: { name: '苏小七', title: '丹鼎阁外门弟子', faction: 'danding' },
  yaogu: { name: '药姑', title: '丹鼎阁丹师', faction: 'danding' },
  xuanwei: { name: '玄微道人', title: '紫霄峰守山人', faction: 'sanxiu' },
  lihanyuan: { name: '厉寒渊', title: '血煞长老', faction: 'xuesha' },
  zhouxuanji: { name: '周玄机', title: '藏经阁守阵老者', faction: 'lianti' },
  lutieshan: { name: '陆铁山', title: '落霞老镖头', faction: 'sanxiu' }
}

// 奇遇里的对手：强度按你自己的属性乘 mul，法术等级跟你的境界走
const FOES = {
  hanshuang: { name: '韩霜', title: '万剑山弟子', elem: '金', spells: ['ice', 'guard'], weapon: 2, hair: 'topknot_silver', figure: 'f' },
  zhao: { name: '赵三刀', title: '劫修', elem: '土', spells: ['fireball'], weapon: 0, hair: 'topknot_brown', figure: 'm' },
  qian: { name: '钱九', title: '血煞门', elem: '火', spells: ['fireball', 'heal'], weapon: 1, hair: 'topknot_navy', figure: 'm' },
  lihanyuan: { name: '厉寒渊', title: '血煞长老', elem: '火', spells: ['fireball', 'palm', 'guard'], weapon: 3, hair: 'topknot_silver', figure: 'm' },
  jiebiao: { name: '黑风寨主', title: '落霞劫修', elem: '土', spells: ['spike', 'fireball'], weapon: 1, hair: 'topknot_brown', figure: 'm' },
  // 心魔：你自己的影子——法术、兵器、样子都和你一样（mirror）
  xinmo: { name: '心魔', title: '你的影子', mirror: true }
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
            eff: { xp: 80, xpReason: '寒潭取剑拜师沈青崖', karma: 5, rep: { wanjian: 10 }, npc: { rel: 30, mark: 'master' }, item: { slot: 'weapon', q: 2, name: '秋水剑' } },
            text: ['这一周练下来气血正旺，你一口气潜到潭底，摸到了那半截剑。', '两截断剑在你手里合拢，发出一声清越的长鸣。', '沈青崖接过剑看了很久，又把它递回给你：「它认你了。你可愿意，叫我一声师父？」', '他传你一卷《青莲剑歌》。（剑修开放后可以直接修习）'],
            go: { end: 'master' }
          },
          {
            label: '凭筋骨硬抗寒气，潜下去',
            req: { grade: 2 },
            eff: { xp: 80, xpReason: '寒潭取剑拜师沈青崖', karma: 5, rep: { wanjian: 10 }, npc: { rel: 30, mark: 'master' }, item: { slot: 'weapon', q: 2, name: '秋水剑' } },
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
  },

  // ---------- 坊市假丹（青石坊市）：揭穿 / 搭伙 / 袖手；不用锻炼的路一样走得通 ----------
  jiadan: {
    title: '坊市假丹', region: 'fangshi', realm: 1, npc: 'xiaoqi', start: 'n1',
    endings: {
      passby: '路过', profit: '倒卖发财', left: '袖手旁观', herbs: '丹鼎阁的谢礼', apprentice: '结缘丹鼎阁',
      modest: '分文不取', betrayer: '坑害同门', turncoat: '反戈一击', dumped: '一倒了之'
    },
    scenes: {
      n1: {
        title: '坊市卖丹',
        lines: [
          '青石坊市今天格外热闹，人都挤在一个小摊前。',
          '摊主是个十四五岁的少年，穿着丹鼎阁的外门袍子，嗓子都喊哑了：「筑基丹！丹鼎阁的筑基丹！八十灵石一颗，今天最后十颗！」',
          '筑基丹在坊市里少说也要五百灵石。你看了一眼他手里的瓷瓶，瓶口的封蜡是新的，还没干透。'
        ],
        choices: [
          {
            label: '买一颗试试',
            req: { stones: 80 }, cost: { stones: 80 },
            eff: { npc: { mark: 'bought' } },
            text: ['少年飞快地把一颗丹塞进你手里，又转身去招呼下一个人。', '那颗丹黑得发亮，闻着有一股淡淡的香火味。'],
            go: { scene: 'n2', gap: 1 }
          },
          {
            label: '掐一点灵草，和丹药比一比药性',
            req: { herbs: 1 }, cost: { herbs: 1 },
            eff: { karma: 2, npc: { mark: 'tested' } },
            text: ['你借口看货，把一点灵草汁抹在丹药上。灵草汁碰到丹药，「嗤」地冒起一缕黑烟。', '少年脸色一白，一把把丹药收了回去。'],
            go: { scene: 'n2', gap: 1 }
          },
          {
            label: '不买，问他丹从哪来',
            eff: { npc: { rel: 5, mark: 'asked' } },
            text: ['少年支支吾吾：「是……是一位钱前辈托我卖的，卖一颗给我一成。」', '他说完就后悔了，低下头不再看你。'],
            go: { scene: 'n2', gap: 1 }
          },
          {
            label: '不关我的事，走开',
            text: ['你从人堆边上挤了过去。身后还在喊：「最后九颗！」'],
            go: { end: 'passby' }
          }
        ]
      },
      n2: {
        title: '丹里有灰',
        lines: [
          { if: { mark: 'bought' }, t: '回到洞府，你把那颗丹掰开——里头是香灰和泥捏的，外面裹了一层血红的粉。' },
          { if: { mark: 'tested' }, t: '你认出了那缕黑烟：血煞门的「蚀灵粉」，吃下去灵气只出不进。' },
          { if: { mark: 'asked' }, t: '「钱前辈」——坊市里姓钱、又敢冒丹鼎阁名头的，只有血煞门的钱九。' },
          '第二天，坊市里已经有好几个散修吃坏了身子，嚷嚷着要去砸丹鼎阁的招牌。',
          '那个卖丹的少年不见了。'
        ],
        choices: [
          {
            label: '去坊市后巷找那个少年',
            eff: { npc: { mark: 'confront' } },
            text: ['你打听了一圈，有人说看见那少年被两个黑衣人带进了后巷。'],
            go: { scene: 'n3', gap: 1 }
          },
          {
            label: '把这事告诉坊市执事，请他们去查',
            eff: { karma: 3, rep: { sanxiu: 5 }, npc: { mark: 'reported' } },
            text: ['坊市执事听完，脸色沉了下来：「血煞门的手伸到这里来了？你先去后巷看看，我召集人手，随后就到。」'],
            go: { scene: 'n3', gap: 1 }
          },
          {
            label: '趁乱低价收一批，转手卖去别处',
            req: { karmaMax: 10 },
            eff: { stones: 60, karma: -10, rep: { danding: -10 } },
            text: ['你用三十灵石收下了少年剩下的丹，转手在落霞古道卖给了过路的散修。', '一来一回，赚了六十灵石。没有人知道是你。'],
            go: { end: 'profit' }
          }
        ]
      },
      n3: {
        title: '后巷',
        lines: [
          '后巷尽头，那个少年被按在墙上。一个精瘦的黑衣人捏着他的下巴，正是钱九。',
          '「卖不完的丹，就拿你的命抵。」',
          { if: { mark: 'confront' }, t: '少年看见你，眼泪一下涌了出来：「道友……我也是被骗的。」' },
          { if: { mark: 'reported' }, t: '巷口传来脚步声，坊市执事带的人还在路上。' },
          '钱九转过头，上下打量你：「炼体宗的？别多管闲事。」'
        ],
        choices: [
          {
            label: '拔剑救人',
            fight: {
              foe: 'qian', mul: 1,
              win: {
                text: ['钱九被你一掌拍在墙上，捂着胸口翻墙跑了，跑之前丢下一袋灵石想买条路。', '少年扑通一声跪下：「我叫苏小七！道友的恩情，丹鼎阁一定记着！」'],
                eff: { stones: 40, karma: 8, rep: { danding: 15, xuesha: -10 }, npc: { rel: 30, mark: 'saved' } },
                go: { scene: 'n4a', gap: 1 }
              },
              lose: {
                text: ['你被钱九一脚踹翻，他从你身上摸走三十灵石，冷笑着走了。', '少年把你扶起来，哭着说：「我叫苏小七……道友是为我挨的打。」'],
                eff: { stones: -30, karma: 5, npc: { rel: 25, mark: 'saved' } },
                go: { scene: 'n4a', gap: 1 }
              }
            }
          },
          {
            label: '一把揪住钱九，扔出巷子',
            req: { week: 3 },
            eff: { xp: 40, karma: 8, rep: { danding: 15, xuesha: -10 }, npc: { rel: 30, mark: 'saved' } },
            text: ['这一周练下来，你浑身是劲。你揪住钱九的后领，像扔一袋米似的把他扔出了巷口。', '少年愣了半天才回过神：「我、我叫苏小七！」'],
            go: { scene: 'n4a', gap: 1 }
          },
          {
            label: '替少年还上这笔账',
            req: { stones: 60 }, cost: { stones: 60 },
            eff: { karma: 5, npc: { rel: 25, mark: 'paid' } },
            text: ['你数出六十灵石丢给钱九。他掂了掂，松开了手：「算你识相。」', '少年红着眼说：「我叫苏小七，这笔钱我一定还你。」'],
            go: { scene: 'n4a', gap: 1 }
          },
          {
            label: '拖住钱九，等坊市执事赶到',
            req: { mark: 'reported' },
            eff: { karma: 5, rep: { sanxiu: 10, xuesha: -5 }, npc: { rel: 25, mark: 'saved' } },
            text: ['你和钱九东拉西扯，拖了一盏茶的工夫。执事带着十几个散修冲进巷子，钱九见势不妙，翻墙跑了。', '少年拉着你的袖子：「我叫苏小七！」'],
            go: { scene: 'n4a', gap: 1 }
          },
          {
            label: '「这买卖，带我一个。」',
            req: { karmaMax: 0 },
            eff: { stones: 50, karma: -10, rep: { xuesha: 15 }, npc: { rel: -30, mark: 'joined' } },
            text: ['钱九松开少年，眯着眼笑了：「炼体宗也有明白人。」他丢给你五十灵石：「过两天，有桩差事给你。」'],
            go: { scene: 'n4b', gap: 2 }
          },
          {
            label: '管不了，悄悄退出去',
            eff: { karma: -2 },
            text: ['你退出了后巷。身后传来少年的一声闷哼。'],
            go: { end: 'left' }
          }
        ]
      },
      n4a: {
        title: '丹鼎阁来人',
        npc: 'yaogu',
        lines: [
          '苏小七带着一位青衣女子找到了你的洞府。女子腰间挂着丹鼎阁的玉牌。',
          '「我是小七的师父，丹鼎阁药姑。这孩子贪那一成抽成，差点把命都搭进去。多谢道友。」',
          '「丹鼎阁有恩必报。道友想要什么？」'
        ],
        choices: [
          {
            label: '要几株好灵草',
            eff: { herbs: 3, xp: 30, rep: { danding: 10 }, npc: { rel: 15 } },
            text: ['药姑从袖里取出三株灵草，株株带着露水：「丹鼎阁药圃里最好的。」'],
            go: { end: 'herbs' }
          },
          {
            label: '「我想学一点炼丹。」',
            eff: { xp: 60, rep: { danding: 20 }, npc: { rel: 25, mark: 'student' } },
            text: ['药姑笑了：「体修学炼丹，倒是少见。」她教了你一套辨药的法子，又说：「丹鼎阁的门，随时为你开着。」', '（丹修开放后，你可以直接拜入丹鼎阁）'],
            go: { end: 'apprentice' }
          },
          {
            label: '「举手之劳，不必了。」',
            eff: { karma: 5, rep: { danding: 15 }, npc: { rel: 20 }, item: { slot: 'waist', q: 2, name: '丹鼎阁玉坠' } },
            text: ['药姑执意把一枚玉坠塞进你手里：「那就收下这个。丹鼎阁的人见了它，会把你当自己人。」'],
            go: { end: 'modest' }
          }
        ]
      },
      n4b: {
        title: '血煞门的差事',
        npc: 'qian',
        lines: [
          '钱九把一只木箱放在你的洞府门口，里头整整齐齐码着几十颗「筑基丹」。',
          '「拿回炼体宗，卖给你那些师兄弟。卖完了，三成归你。」'
        ],
        choices: [
          {
            label: '照他说的办',
            eff: { stones: 120, karma: -15, rep: { lianti: -15, xuesha: 10 } },
            text: ['你在山门里悄悄卖了半个月，箱子空了，灵石袋鼓了。', '那个月，宗门里好几个师弟闭关时灵气倒流，躺了好些天。'],
            go: { end: 'betrayer' }
          },
          {
            label: '抱着箱子去丹鼎阁揭发他',
            eff: { xp: 40, karma: 10, rep: { danding: 15, xuesha: -20 } },
            text: ['丹鼎阁的人看了箱子，当夜就去坊市拿人。钱九跑了，可他在坊市的几处暗桩被连根拔起。', '你再走过坊市，有人朝你点头致意。'],
            go: { end: 'turncoat' }
          },
          {
            label: '把丹全倒进溪里，谁也不帮',
            eff: { karma: 3 },
            text: ['你把整箱丹药倒进灵谷的溪水，看着那层红粉被冲散。钱九再也没来找过你。'],
            go: { end: 'dumped' }
          }
        ]
      }
    }
  },

  // ---------- 云海心魔（紫霄峰）：修身也修心；静修过的人有自己的路 ----------
  xinmo: {
    title: '云海心魔', region: 'zixiao', realm: 2, npc: 'xuanwei', start: 'n1',
    endings: {
      declined: '下山', conquered: '斩心魔', reconciled: '与心魔和解', fled: '落荒而逃', haunted: '心魔未除', disciple: '拜入门下'
    },
    scenes: {
      n1: {
        title: '云海问心',
        lines: [
          '紫霄峰顶，云海就在脚下翻涌。',
          '崖边坐着一个白发道人，膝上横着一根竹杖。他没回头：「炼体宗的？筋骨不错。」',
          '「你修的是身。可曾修过心？」他拍了拍身边的蒲团。'
        ],
        choices: [
          {
            label: '坐下，跟着他调息',
            eff: { npc: { rel: 10, mark: 'sat' } },
            text: ['你在蒲团上坐了一个时辰。云海起落，道人的呼吸和云一样慢。', '临走时他说：「这几天夜里若睡不着，再上来找我。我叫玄微。」'],
            go: { scene: 'n2', gap: 1 }
          },
          {
            label: '留一株灵草作供奉，再坐下',
            req: { herbs: 1 }, cost: { herbs: 1 },
            eff: { karma: 2, npc: { rel: 20, mark: 'sat' } },
            text: ['道人接过灵草闻了闻，笑道：「有心了。」你们一起看了一下午的云。', '「这几天夜里若睡不着，再上来找我。我叫玄微。」'],
            go: { scene: 'n2', gap: 1 }
          },
          {
            label: '「我只练身，不修心。」',
            eff: { npc: { mark: 'proud' } },
            text: ['道人哈哈大笑：「好！那就过几天，看看心来不来找你。」'],
            go: { scene: 'n2', gap: 2 }
          },
          {
            label: '告辞下山',
            text: ['你拱拱手，转身下山。云海在身后合拢，再看时，崖边已经没有人了。'],
            go: { end: 'declined' }
          }
        ]
      },
      n2: {
        title: '夜半杂念',
        lines: [
          '夜里你躺在洞府的石床上，怎么也睡不着。',
          '脑子里有个声音，一件一件数你的不是：「那天为什么偷懒？说好的练满一周呢？」',
          { if: { karmaMax: -10 }, t: '它还提起了你做过的那些亏心事，一桩一桩，说得清清楚楚。' },
          { if: { mark: 'proud' }, t: '你想起玄微道人的话：看看心来不来找你。' },
          '那声音越来越像你自己。'
        ],
        choices: [
          {
            label: '起身打一套拳，把杂念打散',
            req: { days7: 3 },
            eff: { xp: 30, npc: { mark: 'fist' } },
            text: ['这几天练得勤，拳头一出，气血就热了。一套拳打完，那声音小了许多。', '可第二天夜里，它又来了。'],
            go: { scene: 'n3', gap: 1 }
          },
          {
            label: '照玄微教的法子静坐',
            req: { calm7: 2 },
            eff: { xp: 30, npc: { rel: 10, mark: 'still' } },
            text: ['这几天你静修过，呼吸很快就慢了下来。那声音还在，可你能听着它，不跟它走。', '天快亮时，你决定再上一趟紫霄峰。'],
            go: { scene: 'n3', gap: 1 }
          },
          {
            label: '咬着牙硬撑，不理它',
            eff: { npc: { mark: 'ignore' } },
            text: ['你睁着眼熬到天亮。那声音说了一夜，你一句也没回。', '早上照镜子，镜子里的人好像比你晚眨了一下眼。'],
            go: { scene: 'n3', gap: 1 }
          }
        ]
      },
      n3: {
        title: '心魔现形',
        lines: [
          '你再上紫霄峰。玄微道人看了你一眼：「它已经成形了。」',
          '他用竹杖在地上一点。你的影子慢慢立了起来，长出了脸——和你一模一样。',
          { if: { karmaMax: -10 }, t: '它比你还高半个头，眼里全是你做过的恶事。' },
          { if: { mark: 'still' }, t: '你发现自己并不怕它。它也没有急着动手。' },
          '「打得赢它，它就散了。」道人说，「打不赢……也有别的法子。」'
        ],
        choices: [
          {
            label: '与它一战',
            fight: {
              foe: 'xinmo', mul: 1,
              win: {
                text: ['最后一拳打在它胸口，它像墨汁滴进水里一样散开了。', '玄微道人点点头，把头上的冠摘下来扣在你头上：「心魔斩了一回，往后还会来。来了，就再斩。」'],
                eff: { xp: 100, karma: 3, npc: { rel: 20, mark: 'conquered' }, item: { slot: 'head', q: 2, name: '紫霄静心冠' } },
                go: { end: 'conquered' }
              },
              lose: {
                text: ['它的每一招你都认得，可就是快你半拍。你被打倒在地，它弯下腰，钻回了你的影子里。', '玄微道人扶你起来：「不急。过几天再来。」'],
                eff: { npc: { mark: 'lost' } },
                go: { scene: 'n4', gap: 2 }
              }
            }
          },
          {
            label: '不打。坐下来，听它把话说完',
            req: { calm7: 3 },
            eff: { xp: 120, karma: 5, npc: { rel: 30, mark: 'accepted' } },
            text: ['你在它对面盘腿坐下。它数落你的懒、你的怕、你半途而废的每一件事。', '你一件一件点头认了。它说完最后一句，安静了很久，然后慢慢矮下去，变回了你的影子。', '玄微道人轻声说：「认得，就放下了。」'],
            go: { end: 'reconciled' }
          },
          {
            label: '转身就跑',
            text: ['你一路跑下紫霄峰。回头看，影子好好地跟在你脚下，什么也没发生。', '可你知道，它还在。'],
            go: { end: 'fled' }
          }
        ]
      },
      n4: {
        title: '再上紫霄',
        lines: [
          '玄微道人在崖边等你：「心魔就是你自己。你哪里没练到，它就从哪里打你。」',
          '你的影子在脚下微微晃动，像在等你开口。'
        ],
        choices: [
          {
            label: '再战一次',
            fight: {
              foe: 'xinmo', mul: 0.9,
              win: {
                text: ['这一回，你看穿了它的每一招。它散开时，像是松了一口气。', '玄微道人把头上的冠扣在你头上：「好。往后它来了，你就知道怎么办了。」'],
                eff: { xp: 100, karma: 3, npc: { rel: 20, mark: 'conquered' }, item: { slot: 'head', q: 2, name: '紫霄静心冠' } },
                go: { end: 'conquered' }
              },
              lose: {
                text: ['你又一次倒下。影子钻回脚下，你躺在地上看了很久的云。', '玄微道人说：「它不会走的。等你哪天准备好了，它也就打不过你了。」'],
                eff: { xp: 30 },
                go: { end: 'haunted' }
              }
            }
          },
          {
            label: '先静坐几日，把心养稳',
            req: { calm7: 2 },
            eff: { xp: 100, karma: 5, npc: { rel: 30, mark: 'accepted' } },
            text: ['你在崖边静坐了三天。第三天傍晚，影子自己伏了下去，再也没有立起来。', '玄微道人说：「不战而胜，是上乘。」'],
            go: { end: 'reconciled' }
          },
          {
            label: '献上两株灵草，拜玄微为师',
            req: { herbs: 2 }, cost: { herbs: 2 },
            eff: { xp: 80, npc: { rel: 40, mark: 'disciple' } },
            text: ['玄微道人收下灵草，受了你三拜：「我教你修心，你教心魔认输。」', '从那以后，你每月都上一趟紫霄峰。'],
            go: { end: 'disciple' }
          }
        ]
      }
    }
  },

  // ---------- 链 5：血煞暗约（血煞谷）：正邪抉择与恶名专属分支 ----------
  xuesha_trial: {
    title: '血煞暗约', region: 'xuesha', realm: 3, npc: 'lihanyuan', start: 'n1',
    endings: {
      slain: '斩血煞长老', pact: '结血煞密约', walked: '抽身离去', beaten: '负伤撤退'
    },
    scenes: {
      n1: {
        title: '血雾谷口',
        lines: [
          '血煞谷终年笼罩着铁锈味的红雾。谷口石碑上挂着一盏不灭的赤灯。',
          '红袍老者厉寒渊负手立在灯下，瞥了你一眼：「炼体宗的？筋骨倒是扎实。敢孤身来我血煞谷，胆子不小。」',
          { if: { karmaMax: -10 }, t: '他眼里闪过一丝笑意：「你身上带着煞气，倒是比那些伪君子顺眼多了。」' }
        ],
        choices: [
          {
            label: '「听说血煞门暗中放出了懒魔，我来讨个说法。」',
            eff: { karma: 5, npc: { rel: -10, mark: 'confront' } },
            text: ['厉寒渊冷笑一声：「好大的口气！既然来问罪，便随我进谷见见血煞潭。」'],
            go: { scene: 'n2', gap: 1 }
          },
          {
            label: '「正道规矩太多，我来瞧瞧血煞门的门道。」',
            eff: { karma: -8, rep: { xuesha: 15 }, npc: { rel: 20, mark: 'curious' } },
            text: ['厉寒渊大笑：「痛快！血煞门不看出身，只看拳头。过两日入谷，我给你一份差事。」'],
            go: { scene: 'n2', gap: 1 }
          },
          {
            label: '拱手退去，不沾魔门是非',
            eff: { karma: 2, xp: 20 },
            text: ['你按住心神，转身离开血雾。身后传来厉寒渊一声意味不明的轻哼。'],
            go: { end: 'walked' }
          }
        ]
      },
      n2: {
        title: '血煞潭试炼',
        lines: [
          '谷深处的血煞潭冒着暗红气泡，潭边石台上放着一枚赤血玉简。',
          '厉寒渊淡淡道：「要我回答你的问题，或是拿走潭边的地品法宝，先过我这一关。」'
        ],
        choices: [
          {
            label: '拔拳迎战，正面击破厉寒渊',
            fight: {
              foe: 'lihanyuan', mul: 1.05,
              win: {
                text: ['你一招震散血雾，厉寒渊退后三步，嘴角溢血：「好一个炼体宗！这枚玄铁臂甲归你，谷中暗桩我自会撤去。」'],
                eff: { xp: 80, karma: 12, stones: 80, rep: { lianti: 15, xuesha: -20 }, npc: { rel: -20, mark: 'defeated' }, item: { slot: 'arms', q: 3, name: '镇煞护臂' } },
                go: { end: 'slain' }
              },
              lose: {
                text: ['血煞真气霸道异常，你被震出谷口。厉寒渊摆手道：「练够了再来。」'],
                eff: { xp: 25 },
                go: { end: 'beaten' }
              }
            }
          },
          {
            label: '收下赤血玉简，与血煞门暗中合作',
            req: { karmaMax: 0 },
            eff: { xp: 70, stones: 150, karma: -15, rep: { xuesha: 25, lianti: -10 }, npc: { rel: 35, mark: 'pact' } },
            text: ['你接过赤血玉简，青石坊市的血煞暗市从此把你当自己人，灵石袋也沉甸甸的。'],
            go: { end: 'pact' }
          },
          {
            label: '留下 50 灵石买下谷中情报，转身离去',
            req: { stones: 50 }, cost: { stones: 50 },
            eff: { xp: 55, karma: 3, scrolls: 1 },
            text: ['厉寒渊掂了掂灵石，随手抛给你一卷残卷：「算你聪明，拿去吧。」'],
            go: { end: 'walked' }
          }
        ]
      }
    }
  },

  // ---------- 链 6：残阵迷踪（后山灵谷）：阵法秘闻，不靠锻炼也能智破 ----------
  zhen_secret: {
    title: '残阵迷踪', region: 'lingu', realm: 2, npc: 'zhouxuanji', start: 'n1',
    endings: {
      solved: '破阵得卷', guarded: '护阵有功', left: '暂且作罢'
    },
    scenes: {
      n1: {
        title: '灵谷石阵',
        lines: [
          '后山灵谷深处的一片青苔下，埋着七根刻满古篆的青石柱，灵气正一丝丝往外漏。',
          '藏经阁的周玄机老先生蹲在石柱旁直摇头：「这是祖师爷留下的聚灵残阵，年久失修，快散了。」'
        ],
        choices: [
          {
            label: '用 30 灵石补齐阵眼灵气',
            req: { stones: 30 }, cost: { stones: 30 },
            eff: { xp: 30, karma: 4, npc: { rel: 20, mark: 'funded' } },
            text: ['灵石嵌进凹槽，七根石柱嗡地一声亮起青光。周玄机抚须大喜：「明日随我来推演内阵！」'],
            go: { scene: 'n2', gap: 1 }
          },
          {
            label: '静下心跟着老先生辨认阵纹',
            eff: { xp: 20, npc: { rel: 15, mark: 'studied' } },
            text: ['你盘腿坐了一下午，把残缺的坎离二位抄录下来。周玄机点点头：「悟性不错，过两日来收尾。」'],
            go: { scene: 'n2', gap: 1 }
          },
          {
            label: '帮老先生把倒塌的石柱搬回原位',
            req: { days7: 2 },
            eff: { xp: 35, karma: 3, npc: { rel: 20, mark: 'lifted' } },
            text: ['你双臂发力，把几百斤重的石柱稳稳扶正。周玄机笑道：「还是炼体宗的筋骨靠谱！」'],
            go: { scene: 'n2', gap: 1 }
          }
        ]
      },
      n2: {
        title: '古阵重明',
        lines: [
          '七星石柱重新连成一片淡金光幕，阵心浮出一卷古旧玉简和两株吸收了灵气的灵草。',
          '周玄机笑道：「这残阵既是你我修好的，里面的造化分你一份。」'
        ],
        choices: [
          {
            label: '收下阵心残卷与灵草',
            eff: { xp: 65, herbs: 2, scrolls: 2, rep: { lianti: 10 }, npc: { rel: 20, mark: 'solved' } },
            text: ['玉简入手微温，灵草清香扑鼻。你对灵气运转与法术阵理又深了一层理解。'],
            go: { end: 'solved' }
          },
          {
            label: '只留灵草，将古阵玉简上交藏经阁',
            eff: { xp: 75, karma: 8, stones: 60, herbs: 1, rep: { lianti: 20 }, npc: { rel: 30, mark: 'guarded' } },
            text: ['周玄机肃然起敬，当场在藏经阁记了你一笔大功，宗门赏了你六十灵石。'],
            go: { end: 'guarded' }
          }
        ]
      }
    }
  },

  // ---------- 链 7：落霞旧镖（落霞古道）：护镖长线与劫镖之战 ----------
  luoxia_escort: {
    title: '落霞旧镖', region: 'luoxia', realm: 1, npc: 'lutieshan', start: 'n1',
    endings: {
      delivered: '平安抵关', hero: '斩匪护镖', declined: '婉拒押镖'
    },
    scenes: {
      n1: {
        title: '古道茶棚',
        lines: [
          '落霞古道的茶棚里，白须镖头陆铁山正盯着三辆裹着油布的镖车发愁。',
          '「前头黑风口聚了一伙劫修，我这几个伙计怕是护不住这批玄铁矿。炼体宗的道友，可愿搭把手？」'
        ],
        choices: [
          {
            label: '应下护镖，随车队启程',
            eff: { karma: 3, npc: { rel: 15, mark: 'escort' } },
            text: ['陆铁山抱拳大喜：「有炼体宗弟子压阵，这一趟稳了一半！明日卯时在黑风口前汇合。」'],
            go: { scene: 'n2', gap: 1 }
          },
          {
            label: '分给他一株灵草应急，自己不便远行',
            req: { herbs: 1 }, cost: { herbs: 1 },
            eff: { xp: 25, karma: 4, stones: 25, npc: { rel: 10 } },
            text: ['陆铁山感激地收下灵草，回赠了你二十五灵石作谢礼。'],
            go: { end: 'declined' }
          },
          {
            label: '告辞离开',
            text: ['你拱拱手继续赶路，茶棚里的镖师们叹了口气。'],
            go: { end: 'declined' }
          }
        ]
      },
      n2: {
        title: '黑风口伏击',
        lines: [
          '车队刚入黑风口，两侧山崖便滚下乱石。黑风寨主扛着鬼头刀跳到路中：「留下玄铁，饶你们不死！」',
          '陆铁山低声道：「道友，是硬拼，还是绕山脊小道甩开他们？」'
        ],
        choices: [
          {
            label: '挺身迎战黑风寨主',
            fight: {
              foe: 'jiebiao', mul: 0.95,
              win: {
                text: ['几个回合下来，黑风寨主节节败退，丢下兵器带着喽啰逃进深山。', '镖车安然入关，陆铁山重重拍着你的肩膀，捧出百枚灵石和一柄精铁宝剑！'],
                eff: { xp: 75, stones: 90, karma: 8, rep: { sanxiu: 15 }, npc: { rel: 30, mark: 'hero' }, item: { slot: 'weapon', q: 2, name: '落霞青锋' } },
                go: { end: 'hero' }
              },
              lose: {
                text: ['劫修人多势众，你护着镖师边打边退，总算把人全带了出来，只是丢了一车矿石。'],
                eff: { xp: 35, stones: 30, karma: 3 },
                go: { end: 'delivered' }
              }
            }
          },
          {
            label: '趁夜走落霞小道绕行避敌',
            eff: { xp: 55, stones: 60, karma: 4, rep: { sanxiu: 10 }, npc: { rel: 20, mark: 'delivered' } },
            text: ['你们熄灭火把沿着绝壁小道急行一夜，天亮时已安然抵达关口。陆铁山大赞你沉稳机敏。'],
            go: { end: 'delivered' }
          }
        ]
      }
    }
  },

  // ---------- 链 8：火脉古炉（炎狱火山）：丹鼎阁与地火秘密 ----------
  yanyu_fire: {
    title: '火脉古炉', region: 'yanyu', realm: 3, npc: 'yaogu', start: 'n1',
    endings: {
      refined: '借火成丹', calmed: '安抚火脉', retreated: '暂退火山'
    },
    scenes: {
      n1: {
        title: '熔岩丹室',
        lines: [
          '炎狱火山半山腰藏着一座天然石洞，药姑正守在一座裂纹斑驳的紫铜古炉前，额头全是汗。',
          '「地底火脉忽然暴动，这座丹鼎阁传承三百年的古炉快压不住了。道友来得正好！」'
        ],
        choices: [
          {
            label: '投入 2 株灵草中和地火燥气',
            req: { herbs: 2 }, cost: { herbs: 2 },
            eff: { xp: 40, karma: 4, rep: { danding: 15 }, npc: { rel: 20, mark: 'cooled' } },
            text: ['灵草入炉化作青烟，狂暴的火柱顿时温顺了三分。药姑松了口气：「再守一日，这炉地火灵丹便可揭盖！」'],
            go: { scene: 'n2', gap: 1 }
          },
          {
            label: '以体修气血硬扛热浪，替药姑稳住炉盖',
            eff: { xp: 35, karma: 5, rep: { danding: 15 }, npc: { rel: 20, mark: 'held' } },
            text: ['炙热火气烤得衣袍发焦，你咬牙稳住双臂直到火势回落。药姑赞道：「不愧是炼体宗弟子！」'],
            go: { scene: 'n2', gap: 1 }
          },
          {
            label: '火势太猛，先退回山脚从长计议',
            text: ['你提醒药姑小心，先行撤出了灼热的石洞。'],
            go: { end: 'retreated' }
          }
        ]
      },
      n2: {
        title: '紫铜开炉',
        lines: [
          '次日清晨，紫铜古炉发出一声清越龙吟，炉盖自启，丹香飘出十里。',
          '药姑笑盈盈地捧出玉盒：「地火平息了，这一炉既有极品灵草，也有一件借地火淬炼的法宝，你挑一样吧。」'
        ],
        choices: [
          {
            label: '取地火淬炼的玄品法袍与修为心得',
            eff: { xp: 80, stones: 60, rep: { danding: 15 }, npc: { rel: 20, mark: 'refined' }, item: { slot: 'body', q: 3, name: '炎阳玄蚕袍' } },
            text: ['法袍触手微暖，隐隐流转火纹。药姑笑道：「穿它去闯金戈古战场，定能护你周全。」'],
            go: { end: 'refined' }
          },
          {
            label: '要一捆上等灵草与法术残卷',
            eff: { xp: 75, herbs: 5, scrolls: 2, stones: 50, rep: { danding: 20 }, npc: { rel: 25, mark: 'calmed' } },
            text: ['你收下五株灵草和两卷残卷，丹鼎炉与法术的底子一下子厚实了许多。'],
            go: { end: 'calmed' }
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
      { label: '递给他一壶水', eff: { karma: 2, xp: 8, xpReason: '赠水挑夫结善缘' }, text: ['他咕咚咕咚喝完，抹抹嘴：「小仙长心善，必有好报。」'], go: { end: 'ok' } },
      { label: '陪他歇一会儿，听他说说山下的事', eff: { karma: 1, stones: 10 }, text: ['他说坊市最近灵草涨价了，又从怀里摸出几块碎灵石硬塞给你：「谢你陪我说话。」'], go: { end: 'ok' } },
      { label: '绕过去', text: ['你侧身让过，继续往上走。'], go: { end: 'ok' } }
    ]
  },
  tingsong: {
    title: '松下听风', region: 'shanmen', pool: 'calm',
    lines: ['你在山门后的老松下坐定。风过松针，沙沙如潮，心里那些杂念一层层沉了下去。'],
    choices: [
      { label: '顺着风声调息', eff: { xp: 15, xpReason: '松下调息' }, text: ['一呼一吸，渐渐和松涛合在一处。再睁眼时，周身轻了几分。'], go: { end: 'ok' } },
      { label: '把这些日子的修行理一理', eff: { xp: 12, xpReason: '松下理气', karma: 1 }, text: ['你想起几处练得太急的地方，暗暗记下：下回慢些，稳些。'], go: { end: 'ok' } },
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
