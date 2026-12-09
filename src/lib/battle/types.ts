/* ============================================================
   任务作战子系统 · 类型层
   ------------------------------------------------------------
   只描述战斗本身。一切数值由 derive.ts 从既有档案
   （chars.ts 五轴 / arms.ts 武装 / roster.ts 定位 / missions.ts 任务）导出，
   本目录不改动那些数据的任何口径。
   ============================================================ */

/** 演出效果标签（ui 层按此播全屏特效） */
export type FxKind =
  | 'slash'    // 斩击：斜切白光
  | 'blast'    // 爆破：径向冲击环
  | 'guitar'   // 弹痕 · 声波：同心音环
  | 'seal'     // 封印 / 亲和：六边形网格脉冲
  | 'drone'    // 反现实机械：故障扫描线
  | 'noise'    // 终末：暗噪点 + 抖屏
  | 'guard'    // 防御：护盾折光
  | 'heal'     // 回复：上升光粒
  | 'item'     // 道具：补给闪光
  | 'gear'     // 装具：装填声

/**
 * 演出的「调子」。
 * ------------------------------------------------------------
 * FxKind 说的是这一手**怎么动**（斜切、冲击环、音环…），调子说的是它**是什么性质**：
 * 同样是「一圈光」，治疗该是青的、增益该是暖的、压制该是红的 —— 不看字也认得出这一手在干嘛。
 * 由技能自己的 effect 推出来（见 toneOf），不看动画类别，所以「治疗技被配上斩击动画」
 * 这种本来就是数据的毛病也不会串到观感上。
 */
export type FxTone =
  | 'strike'   // 纯伤：用技能自己的色相，招招不同
  | 'mend'     // 回复 / 解除负面：青
  | 'ward'     // 增益 / 护盾 / 提速：暖金
  | 'hex'      // 压制 / 负面：红

/** 这一手是什么性质 —— 治疗的观感和压制绝不能长一个样 */
export function toneOf(k: SkillSpec): FxTone {
  const e = k.effect
  if (!e) return 'strike'
  if (e.heal || e.cleanse || e.revive) return 'mend'
  if (e.mark || e.slow || e.pushBack || e.silence || e.bleed || e.frail
    || e.stasis || e.archive || e.lockdown || e.stall || e.breakGuard
    || e.stanceBreak) return 'hex'
  if (e.atkUp || e.spdUp || e.shield || e.evade || e.accUp || e.pushBar || e.taunt
    || e.ward || e.charge) return 'ward'
  return 'strike'
}

/**
 * 这个人的到达点（终结技）。
 * 现在每个人都有且只有一手 —— 战斗面板要印「印记 2/3」得先知道门槛是几层，
 * 门槛写在到达点自己身上（arch 的 needsStack），所以从这里取，不另设常量。
 */
export function endOf(c: { skills: SkillSpec[] }): SkillSpec | undefined {
  return c.skills.find((k) => k.kind === '终结技')
}

export type AxisKey = '破坏力' | '敏捷度' | '物理抗性' | '反现实亲和' | '意志力'

export type AxisSheet = Record<AxisKey, number>

/**
 * 一手吃哪条轴 —— 单轴写一个名字；**混合轴**写一条，读的时候取算术平均。
 *
 * 混合是给「出力一半在这一栏、一半在那一栏」的人开的。开到今天只有一个人：
 * 言万心叶的拳法写 `['破坏力', '意志力']` —— 他五轴里破坏力最低、意志力最高，
 * 一双手只是形状，把拳头推出去的是「低语者」。
 * 读的地方一律走 `derive` 那三把尺（`axisReadOf` / `axisHits` / `axisNameOf`），
 * 别在别处再写一遍 `axes[k.axis]` —— 混合轴那样读会读出 `undefined`。
 */
export type AxisRef = AxisKey | readonly AxisKey[]

/**
 * 技能类别（四格制）：普攻 / 战技 / 终结技 / 天赋。
 * ------------------------------------------------------------
 * 前三格是**手上点得出来的**（`legalSkills` 只吐这三个）；第四格「天赋」永远不出按钮 ——
 * 它的数据源在 `PassiveSpec.talents`，不在技能表里，所以 `SkillSpec.kind` 只可能是前三个值。
 * 「四格看得到、底下只有三格是按钮」就是这个意思（主人 2026-09-14 定：「全部自动，一格都不能点」）。
 *
 * 旧三值是怎么挪过来的：
 *   · `'技能'` → `'战技'`（战技格可以有多枚，每人 2~3 手，各不相同 —— 从武器技能里挑）；
 *   · `'到达点'` → `'终结技'`（**id 与名字一个字节不改**，`place('到达点', …)` 照旧）；
 *   · `'启动'` **不再是一格** —— 降成性质 `SkillSpec.gate`，那些手归进「战技」格。
 *     拆开是因为原先 `kind === '启动'` 同时表达两件事：「这一手是解封门」与
 *     「它排菜单第一格」。这两件事并不总是一起发生，混在一格里的写法既读不出、也改不动。
 *
 * 防御 / 道具 / 更换装备 / 战略撤退 是「指令」而非技能，不在技能表内。
 */
export type SkillKind = '普攻' | '战技' | '终结技' | '天赋'

export type Target = 'one' | 'all' | 'self' | 'allyOne' | 'allyAll'

/**
 * 被动技能。
 * ------------------------------------------------------------
 * 不是「一手」，是那个人一直带着的东西：原文里他怎么站着、
 * 身子是什么做的、别人为什么打不中他 —— 逐条落成这里的数。
 * 全部只作用于本人（不做光环），引擎在读数处各加一笔即可。
 */
export interface PassiveSpec {
  /** 被动名（原文措辞） */
  name: string
  /** 一句话说明它从原文哪儿来 */
  desc: string
  /**
   * 回复的最大生命比例（丝线之躯自己往回长）。
   *
   * ⚠ **这一栏写的是「每拍」，落地的却是「每一格充能脉冲」** —— 见 engine 的 `advance`：
   * 那一段在空转分支里**逐格**结算，而一「拍」（一次出手）中间要过好几格
   * （一格涨 `windowBase + 速度`）。于是 `0.05` 实际不是「每拍 5%」，量出来是它的好几倍。
   * 这是 2026-09-18 主人报「狂热者格尔在攻击时会莫名回血」时挖出来的那一处：
   * 血条看着在涨回去，是因为这一份**从来没在屏上说过它有多大**（现已在作战屏的
   * 详情面板补了一行「回复」把它摆出来，见 Battle.tsx 的 FoeInfoPanel）。
   * ⚠ 在「按拍还是按格」定案之前，这一栏**按格读**，别按拍读；也别照着上面的字面值
   * 去标平衡 —— 那会差出好几倍。
   */
  regen?: number
  /**
   * 每拍回复的节拍（角色自己那一份，不是终端那一池）—— 节拍的恢复途径②。
   * 按**拍**算（本人每次出手结算时加一笔），不是按回合。
   */
  tempoRegen?: number
  /**
   * 战斗续行：致命伤只留 1 点，每场可触发几次（-1 = 不限次）。
   * 原文里心脏破了也照样站着的那些人走这条。
   */
  endure?: number
  /**
   * 续行的**加算**：某位同伴还在场上站着时，本场多给几次。
   * 露娜的丝线是她自己织的，但「回来」那一下不是 —— 是心叶站在那儿（见 roster.luna）。
   * 判据是「此刻场上还有谁」：倒了、被归档收走的不算，跟着队伍来不算。
   */
  endurePlus?: { with: string; extra: number }
  /** 常驻闪避（绝对值） */
  evade?: number
  /** 常驻命中：抵消对方闪避（绝对值） */
  acc?: number
  /** 攻击必中：出手不打空（低语者听得见对方往哪躲） */
  sureHit?: boolean
  /** 常驻减伤 */
  shield?: number
  /** 常驻攻击加成（比例） */
  atk?: number
  /** 常驻充能加成（比例） */
  spd?: number
  /** 节拍上限加成（绝对值） */
  tempoMaxUp?: number
  /** 开场行动条领先（0..1，占一整条的比例） */
  headStart?: number
  /** 冷却缩短：每次自身行动多减几拍 */
  cdCut?: number
  /** 残血时的攻击加成（比例）——「血越薄，拳头越重」 */
  lowHpAtk?: number
  /** 普攻倍率提升（比例）——「这门东西打起来比别人重」 */
  basicMul?: number
  /**
   * 天赋（四格制里的第四格）—— 全是**自动触发**的，一格都不点。
   * 不进 SkillSpec、不进 legalSkills、不加 Command 变体：
   * 界面上它是一行只读的字（名字 + 说明），底下的触发交给引擎（见 fireTalents）。
   * 上面那些字段是「一直在生效」的被动；这一栏是「满足条件才响一次」的那部分。
   */
  talents?: TalentSpec[]
}

/* ============================================================
   职能（五档）与天赋
   ------------------------------------------------------------
   职能框的是「这个人靠哪条轴吃饭」：主攻轴、战技格许挑哪几类框架、
   节拍怎么花 / 每拍回多少、暴击的底子。名字全用原文名词（〜担当体例）。
   `RoleDef.cls`（独奏者 / 织线者 / 骑手 / 黑锤 / 王子殿下…）一个字不动 ——
   那说的是这个人在原文里是谁；职能说的是他在队里干哪一摊。两层叠着，不互相顶替。
   ============================================================ */

export type DutyId = '主音' | '护卫' | '和音' | '调度' | '取材'

/** 天赋的触发条件。全是**引擎自己看得见的事**，不轮流问玩家。 */
export type TalentTrigger =
  /** 开场那一下 */
  | { on: 'battleStart' }
  /** 本人出手（结算完这一手之后） */
  | { on: 'act' }
  /** 本人这一手打实了（被闪开 / 被护持挡掉不算） */
  | { on: 'hit' }
  /** 本人打出暴击 */
  | { on: 'crit' }
  /** 本人挨了一记暴击 */
  | { on: 'critTaken' }
  /** 场上倒下一个敌人 */
  | { on: 'foeDown' }
  /** 场上倒下一个同伴 */
  | { on: 'allyDown' }
  /** 本人生命跌破这条线（0..1）。只在**跌穿的那一下**响一次，不每拍重复响 */
  | { on: 'hpBelow'; ratio: number }
  /** 每逢每 N 个回合（回合 = 我方全员各出手一次，见 BattleState.acted） */
  | { on: 'round'; every: number }

export interface TalentSpec {
  /** 天赋名（原文措辞；没有原文专名的照 SIDE_TRAIT 那条规矩 —— 只记类别，不臆造） */
  name: string
  desc: string
  trigger: TalentTrigger
  /**
   * 落在谁身上 —— 缺省 self（本人）。
   * **必须能指向某个职能**：节拍的恢复途径④「天赋定向给某个职能回」就落在这里
   * （例：和音在同伴出手时给主音递一节拍）。
   */
  to?: 'self' | 'trigger' | 'allyAll' | { duty: DutyId } | { lowestTempo: true }
  /** 附带的技能效果（数按 place 那一套夹进效果带） */
  effect?: SkillEffect
  /** 直接加减节拍（正数=回，负数=抽）—— 恢复途径④的落点 */
  tempo?: number
  /**
   * 附带的增益 / 减益。
   * ⚠️ `rounds` 数的是**回合**，不是拍（主人 2026-09-14：「增益是回合计算，不是拍数计算」）。
   * 引擎把它接到 Buff 的 rt 那一栏，在 endBeat 里减。
   */
  buffs?: Array<{ k: BuffKey; v: number; rounds: number }>
  /** 每场最多响几次；-1 = 不限。缺省 1 —— 天赋是「响一次」的东西，不是光环 */
  uses?: number
}
/* 这里没有 manual 一栏，也永远不会有：天赋全部自动触发，一格都不能点（主人 2026-09-14 定） */

/** 一手技能除伤害之外能做的事（全部由 roster.ts 的数据驱动） */
export interface SkillEffect {
  /** 行动条充能速度 +（比例，0.5 = +50%） */
  spdUp?: number
  /** 立刻推动行动条（0.5 = 直接填半条） */
  pushBar?: number
  /** 闪避率 +（绝对值，0.3 = +30%） */
  evade?: number
  /** 命中率 +（绝对值，抵消对方闪避） */
  accUp?: number
  /** 减伤（这一段内持续） */
  shield?: number
  /** 回复（× 意志力） */
  heal?: number
  /** 攻击 +（比例） */
  atkUp?: number
  /**
   * 全技能倍率**乘算**（2 = 全部翻倍）。
   * 与 atkUp 分开是为了让它说得清：atkUp 加的是「打得重一点」，
   * 这一条改的是「他这门东西本身的规格」—— 旧吉他一解封就该是后者。
   */
  skillMul?: number
  /** 被击时受伤 +（比例）——「标记」 */
  mark?: number
  /** 敌方充能 −（比例） */
  slow?: number
  /** 敌方行动条推后（比例，1 = 清零） */
  pushBack?: number
  /** 命中段数 */
  hits?: number
  /** 无视减伤与闪避 */
  pierce?: boolean
  /** 解除负面 */
  cleanse?: boolean
  /**
   * 护持：接下来 N 次负面效果无效（用掉一层就少一次）。
   * 与 cleanse 分工明确 —— cleanse 治**已经中了**的，ward 挡**还没中**的。
   * 两者都想要就得都写；只写一个的话，面板上读得出来它管哪一头。
   */
  ward?: number
  /**
   * 蓄力：这一手本拍不出手，换下一手伤害 ×N。
   * 是「把一拍存起来」而不是「这一拍打得更重」，所以通常配 power: 0。
   * 存着的这一口气会被打散 —— 期间单次挨到最大生命 chargeBreak 的伤害即中断。
   */
  charge?: number
  /** 引仇：敌方优先打他（持续 turns） */
  taunt?: boolean
  /** 把目标的行动条清零（镇静剂一类） */
  clearBar?: boolean
  /** 把失能者拉回战列（复活类道具） */
  revive?: boolean
  /** 增益同时及于自己（载具一类「带上我」的技能） */
  selfToo?: boolean

  /* —— 暴击与防御姿态（Black Souls 2 那一套的落点，见引擎的 rollCrit 与 Combatant.stance） —— */
  /**
   * 暴击率 +（绝对值，0.15 = +15%）。
   * 这条加的是**出手者**自己的暴击率，不是给目标上的；所以它既不进 buff 表、
   * 也不算负面 —— 它是这一手自带的性质，与 power 同一个层次。
   */
  crit?: number
  /** 暴击伤害倍数 +（绝对值，0.5 = 该次暴击多打 50%） */
  critMul?: number
  /** 这一手必暴（终结技一类「必定打实」的手用） */
  sureCrit?: boolean
  /**
   * 这一手绝不暴 —— 稳扎稳打的多段连打用。
   * 它也是**复核脚本的把手**：求伤害均值那几段靠 noCrit 把随机性按住，
   * 与 sureHit / TUNING.critOn 是同一路数。
   */
  noCrit?: boolean
  /** 打散目标的防御姿态：架着的盾当场被打脱手（姿态失效，且这一拍里不再免暴） */
  stanceBreak?: boolean
  /** 打「架着盾」的目标时受伤 +（比例）—— 专克防御的手 */
  stanceAmp?: number

  /* —— 敌方向我方施加的负面（持续拍数取 turns） —— */
  /** 沉默：这段时间里出不了技能，只剩普攻与防御 */
  silence?: boolean
  /**
   * 断拍：取消目标接下来 N 次出手 —— 轮到他了他也打不出来，条照扣。
   * 与 stasis 的分工：stasis 冻的是**条**（攒不起来），断拍删的是**那一手**（条满了也白满）。
   * 也因此它不动行动条 —— 不是「把他推后」，是「把他这一拍划掉」，
   * 与「行动条只许梅芙和会长碰」那条约束不冲突（见 atlas.ts 头注）。
   */
  stall?: number
  /**
   * 削破绽：直接敲掉目标轴护盾这么多点，不看这一手的轴。
   * 不写就按这一手自己的轴算（对上护盾轴才削得动，每次命中削 1）。
   * 专门用来给「拆破绽」这一类辅助手一个位置。
   */
  breakGuard?: number
  /**
   * 破绽尽碎：把目标的破绽**一次削到零，且这一段时间里不准重凝**（时长见
   * `TUNING.guardClearRounds` —— 那一格数的是**回合**，不是手）。
   *
   * 与 `breakGuard` 的分工：那是「多削几点」，走的是破绽原本那条路 ——
   * 削穿了护盾会**按满点重新凝起来**（见 engine 的 stripGuard），那是「一段窗口」；
   * 这一条要的是**真的 0 防**：护盾归零，且整段时间里都是零。
   * 所以它不是「削得更多」，是**另一条路**，单独立一个键。
   *
   * 为什么必须要一个布尔键、不能拿 `breakGuard` 拉满代替：首领那层是 **5 点**
   * （`TUNING.guardBoss`），而 `breakGuard` 的效果带**上限就是 3** —— 拉满也削不到零。
   * 这个键是 2026-09-17 主人点名要「变成 0 防」时立的。
   */
  guardClear?: boolean
  /**
   * 禁疗：**这一整段时间里，目标一滴血也回不上来**（时长见 `TUNING.noHealRounds`，
   * 那一格数的是**回合**，不是手）。
   *
   * 堵的是两条路，缺一条就等于没堵：
   *   · **被动回血**（`PassiveSpec.regen` 那一路，见 engine 的充能窗口）——
   *     那是「丝线之躯自己往回长」，不占出手、不花资源；
   *   · **一切走 `SkillEffect.heal` 的回复** —— 我方奶妈那一手，
   *     以及**道具**那一支（补给它也走同一条 `applyEffect`，见 engine 的 item 分支）。
   *     两条边界写死成「走哪条路」而不是「谁来治」：补给袋也好、谁唱的歌也好，
   *     落到引擎里是**同一行代码**，没有道理一个挡得住一个挡不住。
   * 这条路上的每一笔都归零。**复活不算**：那是「从失能里站起来」，不是「回血」，
   * 是另一件事（复活走的是道具里的 `revive` 那一条独立支线），不受这一条管。
   *
   * 为什么立一个布尔键、不拿「减治疗效果」的百分比键代替：按百分比削的话，
   * 削到 99% 对一只每回合回三成血的 boss 仍然是白削 —— 而这一手要的就是
   * **它这一整段回不上去**。要不要给「削几成」那种中间档，等真有角色需要再说。
   *
   * 时效和 `guardClear` 完全同路：**不挂 buff 的 `t`**（那一栏数的是本人出手几次，
   * 而被钉住的人未必轮得到出手），走 endBeat 那条收拍钟，和停滞一样。
   * 名字是 2026-09-18 主人点名要「玛吉娜能禁疗」时立的。
   */
  noHeal?: boolean
  /** 流血：每拍掉最大生命的这个比例，攒着不治会一路流下去 */
  bleed?: number
  /** 减攻：破坏力 −（比例） */
  frail?: number

  /* —— boss 专属，只有危险度到顶的那几只才有 —— */
  /** 停滞：目标行动条冻结这么多拍（不按行动次数算，按拍算） */
  stasis?: number
  /** 观测封锁：目标命中 −（绝对值），持续 turns */
  lockdown?: number
  /** 归档：把目标暂时从战场上收走这么多拍（与「合体」同一套离场机制） */
  archive?: number
  /* 回响不在这一层：它是「这一手整手照抄」，是技能自己的性质，写在 SkillSpec 上 */
}

/**
 * `SkillEffect` 里**值为数字**的那些键。
 *
 * 效果带（见 atlas 的 `Arch.effBand` 与 tuning 的 `EFF_BAND`）只夹这一批：
 * 布尔键没有「多大」可言，它们走白名单（`Arch.allow`）—— 不在名单里就直接丢掉并报错。
 * 分这两条路是有意的：能夹的量夹住，不能夹的量**根本不放行**。
 */
export type NumericEffectKey = {
  [K in keyof SkillEffect]-?: SkillEffect[K] extends number | undefined ? K : never
}[keyof SkillEffect]

/** `SkillEffect` 里值为布尔的那些键（白名单认它） */
export type FlagEffectKey = {
  [K in keyof SkillEffect]-?: SkillEffect[K] extends boolean | undefined ? K : never
}[keyof SkillEffect]

/** 变身后的那副面目（黄金狮子一类：出手者当场换一副样子，连打法一起换） */
export interface SkillForm {
  /** 变身后顶上来的名字 */
  name: string
  /** 名字底下的注（本体是谁、这份力从哪来） */
  note?: string
  /**
   * 持续**回合数**：数满自行还原本相。
   * 口径是**回合**（我方全员各出手一次，见 BattleState.acted / endBeat），
   * 不是「本人出手几回」—— 所以它数的是场上过了多久。
   * 验收时推 `advance` 的 tick（那是回合数），别数自己的出手。
   */
  ticks: number
  /** 解除之后这一手的冷却 */
  cd?: number
  /**
   * 变身期间覆写的五轴（缺省沿用本体）。
   * 值是**按未成长时的时期面板**写下的绝对值，引擎覆写时会乘上本人的成长系数
   * （见 engine 的 form 分支）：形是他的另一副面目，本人练到哪它就该到哪。
   */
  axes?: Partial<AxisSheet>
  /**
   * 每过一拍，普攻倍率往上加这么多（缺省 0 = 不涨）。
   * 数的是**全局拍**，跟 ticks 同一把尺子：这副面目顶了几拍，普攻就长了多少。
   * 涨的只是这一份拷贝，解除时随技能表一起还回去，不落到本体头上。
   * 给「越站越凶」的形态用 —— 黄金狮子就是靠它把普攻顶成全作最高。
   */
  basicRamp?: number
  /** 变身期间的技能表 —— 整份替换，不是追加 */
  skills: SkillSpec[]
}

export interface SkillSpec {
  id: string
  name: string
  kind: SkillKind
  /**
   * 「解封门 / 铺垫手」这个**性质**（原先的 `kind: '启动'`）。
   * 由 atlas 的 `Arch.gate` 自动置位，档案里不手写。
   * 这些手归在「战技」格里 —— 于是它既点得出来（`legalSkills` 吐它），
   * 又带着「解封一层」的机制。引擎里一律读 `k.gate`，不再读 `k.kind`。
   */
  gate?: boolean
  desc: string
  /** 节拍消耗（吃本人的 `Combatant.tempo`，不是终端那一池） */
  cost: number
  /** 倍率（× 对应轴）；0 = 本手不造成伤害 */
  power: number
  /** 这一手的乘区：单轴一个名字，混合轴一条（见 `AxisRef`） */
  axis: AxisRef
  fx: FxKind
  /** 出手时的一句台词（原作有则用原文） */
  line: string
  target: Target
  effect?: SkillEffect
  /**
   * 这一手落下的东西**本人出手几次**——落进 `Buff.t` 那一栏，上限 `TUNING.buffTurnsCap`。
   *
   * ⚠ 这一栏数的是**拍**（本人出手），不是回合。别说「主人 2026-09-14 定的是回合」
   * 就往这儿写回合数：那条口径落在**别处** —— 增益吃回合上限是 `wearsByRound` 给的
   * （`addBuff` 里那个 `rt: buffRoundsCap`），与这一栏无关。两栏并行、谁先到零算谁：
   * 增益的 rt 管寿命，这一栏只是兜底（本人一直不出手时别让它挂到天荒地老）。
   * 负面不吃 rt（`wearsByRound` 明写不收），所以**对负面来说这一栏就是唯一的寿命**。
   * 2026-09-17 之前这段注释写的是「数的是回合、落进 rt 那一栏」，与实现不符，已改正。
   */
  turns?: number
  /**
   * 这一手落下的东西**也走回合钟**——挂 N 回合（收拍，见 `endBeat`）。
   * 写了它，效果落下的每一条 buff 都**多**一栏 `rt = N`，与 `turns` 并行、谁先到零算谁。
   *
   * 为什么要它：负面天生不吃回合钟（见上），寿命只数「目标本人几次出手」——
   * 而首领一回合里出手几次，取决于速度差、断拍、停滞，玩家算不出来。
   * 要一句「整整一个回合」说得死，就得让它们跟回合走。
   * `guardClear` 那条窗口（`guardMend`）走的正是这个钟，两个一起写在**同一个技能**上，
   * 窗口就是同一个：护盾重凝的那一刻，挂在它身上的这几条也一起散。
   *
   * 一格 = 一个回合（我方全员各出手一次），**不是**拍。
   * ⚠ 只给**点得出理由**的那几手写 —— 全给负面加回合钟等于把敌方压制一起削了
   * （`wearsByRound` 头注就是为这一条写的），所以它是个别技能自己认领的，不是全局口径。
   *
   * 管到的范围：这一手在 **buff 表**里落下的每一条（mark / slow / frail / bleed /
   * silence / lockdown / stall / 各类增益……）。管不到两处，都是故意的：
   * 引仇 / 护持 / 蓄力各自是一个计数器、写在场次身上，本来就不按拍或回合走；
   * 停滞与归档另有自己的钟（stasisCap / archiveCap），那是首领战的反制链，不动。
   */
  rounds?: number
  /** 「到达点」：需先蓄到 N 层印记才可发动 */
  needsStack?: number
  /** 冷却：出手后 N 次自身行动之内不得再出（0 / 缺省 = 无冷却） */
  cd?: number
  /** 需场上同在者（角色 id）：此人不在场或已失能，这一手就不可用 */
  requireAlly?: string
  /**
   * 解封之后还要过几拍才放得出来（慢启动门的角色用）。
   * 旧吉他解封就是这一条：门一解不等于立刻能甩，得先过两拍 ——
   * 一解封就丢出去的话，那五下启动就只是纯亏的过场。
   */
  openAfter?: number
  /**
   * 「启动」类专有：解封是一层一层拧开的，所以每一层有每一层的台词。
   * 第 n 次启动报 startLines[n-1]，最后一句留给「尽解」那一拍（见 engine 的解封分支）。
   * 比 startNeed 短就连报最后一句 —— 中途没词了不算错，只是那几层不吭声。
   */
  startLines?: string[]
  /** 这一手在技能框架里按哪一类打的（见 atlas.ts；档案与作战面板都写它） */
  arch?: string
  /**
   * 连携技：参加者名单（角色 id）—— 一个都不能少，少一个这一手就不列出来。
   * 出手时参加者各自按同一轴再补一份出力（见 linkPow），事后把先手让出去。
   */
  requireAll?: string[]
  /** 连携技：参与合击的人（不含出手者本人） */
  linkUnits?: string[]
  /**
   * 连携技里「别人替我出多少」：每位参加者按本手同一轴 × 此比例补进伤害。
   * 缺省 0 —— 只有出手者出力的「连携」不算连携。
   */
  linkPow?: number
  /**
   * 回响：不复写自己的倍率，而是把我方上一手（BattleState.lastSkill）原样打回来。
   * 只有 boss 的「回响 · 复写」用它 —— 见 engine 的 resolve。
   */
  echo?: boolean
  /**
   * 复写（片羽「申告虚伪」）：出手时当场照抄**任意一个角色**的一手，原样打出去。
   * 与回响的分工：回响抄的是「我方刚出的那一手」，复写抄的是「她挑的那一手」。
   * 门（启动）与印记（到达点）抄不过来 —— 借来的手没有那五下启动、也没有印记；
   * `uncopyable` 的那些同样抄不过来。
   */
  copy?: boolean
  /**
   * 抄不过来。恋兔的吉他写的就是这一条：
   * 那把琴是弹痕「樱之残影」的形状，真正出力的是她本人 ——
   * 抄得来一把琴，抄不来弹它的那股力，因为那股力本来就不在吉他上。
   */
  uncopyable?: boolean
  /**
   * 召唤：这一手不造成伤害，出手时把一只**同场性质**的成形体喊上场（见 engine 的 summonFoe）。
   * 只有首领与精英带得了这一手 —— 底下的小兵没有「喊人」这个动作，
   * 否则低危场会变成一场添油：玩家打的不是敌人，是刷不完的人头。
   */
  summon?: boolean
  /**
   * 这一手唤的是**谁**：填了就是「唤出异次元的同行者」——按名单依次喊出档案角色，
   * 能力与技能照搬本人（见 derive 的 rivalOf）。
   * 缺省则喊的是这片现实里现推的半成形杂兵（见 derive 的 minionOf）。
   * 两者不是一套东西：杂兵是同场性质的一个空壳，这一支是真正站在对面的人。
   */
  summonPack?: string[]
  /** 合体：出这一手时把 requireAlly 那位暂时请下场，蛰伏 N 拍后自行归位 */
  mergeAlly?: string
  mergeTicks?: number
  /**
   * 终结技能（boss 级的大招）：不占常规出手、也不由玩家点 ——
   * 持有者每出一手给咏唱 +1，蓄满 `ult` 拍的那一手改成放它。
   * 反制有三条：① 咏唱期间一次打掉最大生命 ultBreak 的比例即打断；
   * ② 咏唱期间它身上每挂一层减益，威力少一截（见 TUNING.ultDebuffCut）；
   * ③ 「镇静剂」一类能清行动条的效果同时把咏唱清零。
   */
  ult?: number
  /** 打断阈值：咏唱期间一次被打掉自身最大生命的这个比例（0.14 = 14%） */
  ultBreak?: number
  /**
   * 变身（noapusa「变成他人」）：照着一份「已解锁的档案角色」变成对方，
   * 连能力（五轴与技能表）一并复制过来；队伍里的人复制不了。
   * morphTicks 拍后自行解除，解除当时才起算冷却 morphCd 拍，
   * 且这几拍里自身出力与充能略降——借来的东西还回去，总要缓一缓。
   */
  morph?: boolean
  morphTicks?: number
  morphCd?: number
  /**
   * 变自己（黄金狮子）：出手当场换成另一副面目，连带名字、五轴与整份技能表
   * 一起换掉，form.ticks 拍后自行还原本相。与 morph 的区别写在 SkillForm 上。
   */
  form?: SkillForm
  /**
   * 倍率浮动：这一手每次出去的轻重差很多（出力在 power × (1 ± variance) 之间摇）。
   * 给「性能极端、全凭运气」的手用；缺省 0 = 稳定。
   */
  variance?: number
}

/**
 * 增益 / 减益：k = 类别，v = 量（比例或绝对值），t = 剩余行动次数。
 * 后三种是敌方专给我方的：沉默 / 流血 / 减攻 ——
 * 它们同时算作「负面」，能喂给 boss 的终结技能（咏唱期间挂得越多，大招越软）。
 */
export type BuffKey =
  | 'atk' | 'spd' | 'evade' | 'acc' | 'shield' | 'mark' | 'slow'
  | 'silence' | 'bleed' | 'frail'
  /**
   * 全技能倍率乘算（旧吉他解封：+1 即全部翻倍）。
   * 不是「打得重一点」那种加算 —— 它改的是这个人这门东西的规格，
   * 所以单独占一个键，也**不算负面**（不是 DEBUFF_KEYS 的成员）。
   */
  | 'skillMul'
  /**
   * 暴击率 +（绝对值，0.15 = +15%）。
   * **不算负面** —— 它是增益，进不了 DEBUFF_KEYS：于是它不削 boss 的终结技
   * （ultDebuffCut）、也不会被「解除负面」顺手洗掉。裁法写在这一句里，
   * 与下面 DEBUFF_KEYS 那道必答题对得上。
   */
  | 'crit'
  /* —— boss 的看家机制 —— */
  /** 停滞：行动条原地冻结，一格都不涨（终末停滞委员会这个名字，指的是这东西） */
  | 'stasis'
  /** 观测封锁：命中率被压下去 —— 看不见，就打不准 */
  | 'lockdown'
  /** 断拍：轮到了也打不出来，这一次出手被划掉（条照扣） */
  | 'stall'

/**
 * 负面减益一览：能喂终结技能、也能被「解除负面」一并清掉。
 *
 * ⚠️ 加新键前先答一个问题：**它算不算负面？**
 *   · 算了就要进这张表 —— 于是敌人的每一次负面，都会削 boss 大招一截
 *     （ultDebuffCut），玩家的「解除负面」也能洗掉它；
 *   · 不算就别进 —— 但那就等于给了双方一样「boss 化解不掉」的免费压制。
 * 两种裁法都成立，要的是**显式裁一次**，不能顺手漏掉：漏掉的那些键会安静地
 * 变成平衡之外的东西。既有的三种先例：`skillMul` 乘算但刻意不算负面（它是规格，
 * 不是压制）；`stall` 算（它确确实实是取消对方出手）；`crit` 不算（它是增益 ——
 * 加暴击率是给自己长本事，与「压住对方」是两回事）。
 */
export const DEBUFF_KEYS: BuffKey[] = [
  'mark', 'slow', 'silence', 'bleed', 'frail', 'stasis', 'lockdown', 'stall',
]

/** 这条 buff 是不是负面的 */
export function isDebuff(k: BuffKey): boolean {
  return DEBUFF_KEYS.includes(k)
}

/**
 * 「规格」类：改的是这个人这门东西的底子，不是一时的状态。
 * 所以它们**不吃回合上限**（TUNING.buffRoundsCap）—— 一次解封就是这一场的底子，
 * 挂上就不走了。要不是这一条，旧吉他的解封链会在半路自己散掉：
 * 链走完之前规格就没了，等于白解。
 */
export const SPEC_KEYS: BuffKey[] = ['skillMul']

/** 这条 buff 是「规格」还是「一时的状态」 */
export function isSpec(k: BuffKey): boolean {
  return SPEC_KEYS.includes(k)
}

/* ============================================================
   仇恨账的读法（选敌判据只此一份）
   ------------------------------------------------------------
   敌人的 AI 有三条腿：离线的 pickTarget、离线的 foeplan、接通接口的 ai.ts。
   三条腿挑人用的是**同一套判据** —— 只有写在同一个函数里，才谈得上「同一套」。
   放在 types 而不是 engine，是因为 foeplan 与 engine 互相 import（engine 调
   planFoeAct），把判据挪进两者都依赖的那一层才不会有环。
   ============================================================ */

/**
 * 这一份仇恨记到多少（没记过 = 0）。
 *
 * 为什么这一栏是可缺的（`threat?: number`）而不是必填：造人那四处在 derive，
 * 那一份这一轮不动；把这一栏做成可缺的，「没记过」与「记了个 0」读出来是同一个数，
 * 而 createBattle / 召唤 / 阶段切换不用各自再补一格。 */
export function threatOf(c: { threat?: number }): number {
  return c.threat ?? 0
}

/** `foeTargetOf` 的附加口径（见那条注释） */
export interface FoeTargetOpts {
  /** 补刀线：有人血量比例跌破它 → 先咬最残的那个（0 / 缺省 = 不开这一层） */
  finishBelow?: number
}

/**
 * 该先处理谁 —— 敌方选敌的唯一出口。
 *
 * ① **嘲讽是硬规则**：只要名单里有人 `taunt > 0`，候选池就只剩这几个人
 *    （多个引仇者里挑威胁最高的那个）。嘲讽之所以不参与「权衡」，是因为它是
 *    一个**明说的**机制：玩家花了那一手换来的就是「这几拍只能打我」。
 * ② 没有嘲讽 → 挑威胁最高的。
 *    例外只有一层：`finishBelow` 那一档补刀（有人跌破血线就先咬最残的那个）。
 *    它不给嘲讽开口子（嘲讽在上面就返回了），也不改「威胁最高」这条主判据 ——
 *    只在「账最高的那位正满血、而有人快倒了」这种局面里翻盘。为什么非得有它，
 *    见 tuning 的 threatFinishAt 那一段。
 * 并列时按 id 稳定排序 —— 离线那一路要可复现，不把随机数塞进判据里。
 *
 * @param pool 候选（调用方先滤掉倒下的 / 蛰伏的）
 * @param opts.finishBelow 补刀线（0 / 缺省 = 不开这一层）
 */
export function foeTargetOf(pool: Combatant[], opts?: FoeTargetOpts): Combatant | undefined {
  if (!pool.length) return undefined
  const byThreat = (list: Combatant[]) => [...list]
    .sort((a, b) => threatOf(b) - threatOf(a) || a.id.localeCompare(b.id))[0]
  const taunting = pool.filter((c) => c.taunt > 0)
  if (taunting.length) return byThreat(taunting)
  const line = opts?.finishBelow ?? 0
  if (line > 0) {
    const weak = pool.filter((c) => c.hpMax > 0 && c.hp / c.hpMax <= line)
    if (weak.length) return [...weak].sort((a, b) => a.hp - b.hp || a.id.localeCompare(b.id))[0]
  }
  return byThreat(pool)
}

export interface Buff {
  k: BuffKey
  v: number
  /**
   * 还能顶几次**本人出手**（`beginAction` 里扣；断拍 / 破绽那一路也照扣）。
   * ⚠️ 这一栏数的是**拍**，不是回合。而**增益的时限以回合为准** —— 见 `rt`。
   * （主人 2026-09-14：「增益是回合计算哦，不是拍数计算。」）
   * 所以对增益来说 t 只是个兜底：本人一直不出手时，别让一条增益挂到天荒地老。
   * 真正管寿命的是 rt。负面（`DEBUFF_KEYS`）不吃 rt，那一边就靠 t 数「本人几次出手」。
   */
  t: number
  /**
   * 还能顶几**回合**（我方全员各出手一次，见 `endBeat`）—— **增益的时限就是它**，
   * 上限是 TUNING.buffRoundsCap。只挂在增益上（见 `wearsByRound`）：
   * 负面与「规格」类（旧吉他的解封）都不吃这道闸。
   * 与 t 两条并行，谁先到零算谁；但按主人 2026-09-14 那条，算寿命的是这一条。
   */
  rt?: number
}

export interface Combatant {
  id: string
  side: 'ally' | 'enemy'
  name: string
  sigil: string
  hue: string
  avatarId?: string
  /** 战斗定位（职业）——取自原文意象；敌军为「反现实实体」等。**一个字不动** */
  cls: string
  /**
   * 职能（五档：主音 / 护卫 / 和音 / 调度 / 取材）—— 说他在队里干哪一摊。
   * 与 cls 是叠着的两层：cls 说的是「原文里他是谁」，这一栏说的是「队里这摊谁管」。
   * 主攻轴、战技格许挑哪几类框架、节拍怎么花 / 每拍回多少、暴击的底子，全由它定
   * （见 duty.ts 的 DUTY）。恋兔光是**唯一**可以不听这一栏的人（RoleDef.dutyExempt）。
   */
  duty: DutyId
  /** 专属机制（被动）一句话 */
  trait?: string
  /** 这一场里的形态（现场生成的敌体才有） */
  look?: string
  /** 破法或短板（现场生成的敌体才有） */
  weak?: string
  /** 来历（现场生成时由设定摘录合成；指名首领写自己的出处） */
  from?: string
  /** 敌阵里的头目档：每场至少一个 —— 低危是精英，危险度到顶换成首领（Boss）。
      我方不带这个字段（谁强谁弱写在名册的五轴上，不靠贴标签）。 */
  tier?: 'elite' | 'boss'
  /** 指名首领：**档案里是谁**（bosses.ts 那一套键）。通用观测体与同行者不带这个字段。
      场上的 id 是 `foe-<任务>-<位次>`，认不出人；敌方那几条只认人的规矩
      （对面那一记连携得找的是「异次元的言万心叶」本人）得靠这一栏。
      同行者不走它 —— 他们的 id 里就带着档案 id（见 derive 的 rivalArchiveIdOf）。 */
  namedId?: string
  hp: number
  hpMax: number
  axes: AxisSheet
  skills: SkillSpec[]
  /** 主演出效果（无技能专属时用） */
  fx: FxKind
  /** false = 无五轴档案的「未评定」面板（不冒充原作数值） */
  rated: boolean
  /** 行动条：0 → barMax（可溢出，出手后扣除一整条并保留余量） */
  bar: number
  /** 每**窗口**充能量（由敏捷度导出，可被 spd 增益改变）—— 窗口是行动条那一层，见 engine 的 windowGainOf */
  spd: number
  /** 基础闪避率 */
  evade: number
  /** 基础暴击率（绝对值，0.1 = 10%）。职能 + 天赋 + 装具合出来的底子，收口在 duty 的 critOf */
  crit: number
  /** 暴击倍数（1.5 = 暴击打 1.5 倍）。收口在 duty 的 critMulOf */
  critMul: number
  buffs: Buff[]
  /** 本段减伤（持续到自身下次行动前） */
  shield: number
  /** 引仇剩余行动次数 */
  taunt: number
  /**
   * 仇恨（威胁值）—— **敌方的选敌账**：这一场里谁造出了多少「该先被处理」的分量。
   * 记在**造成分量的人**头上：伤害 ×1.0 / 治疗 ×0.5 / 护盾 ×0.5 / 终结技 ×1.5 /
   * 坦克护卫类定位 ×1.8（权重全在 tuning 的「仇恨账」那一节），每回合 ×0.9 衰减。
   *
   * 只在**我方**身上有意义（敌方也照记，只是没人读它）—— 读它的是敌方 AI 那三条腿，
   * 判据统一在 `foeTargetOf`：嘲讽优先，其次威胁最高。
   * 可缺省：造人那几处在 derive（见 `threatOf` 的注）。
   */
  threat?: number
  /**
   * 防御姿态（架着盾）：这一手选了「防御」，本人下次出手之前一直架着。
   * 好处是充能 ×TUNING.stanceSpdMul、免暴击、吃掉 TUNING.stanceImmune 里那几样硬直；
   * 代价是闪避归零（架着盾就是必挨打），而且这层盾自己会被 `effect.stanceBreak` 打脱手。
   * 本人下次出手时自动撤（见 beginAction）。
   */
  stance: boolean
  /**
   * 姿态被打散过（这一手带着 `stanceBreak` 打中了架盾的人）。
   * 与 stance 分开是两件事都要读得出来：盾已经没了（stance = false），
   * 但「是被打脱手的」这件事本身还在身上 —— 演出与日志要靠它把这一下念出来。
   * 与 stance 一起在本人下次出手时清。
   */
  stanceBroken: boolean
  down: boolean
  /** 被动技能（本人常驻；缺省 = 无名录条目） */
  passive?: PassiveSpec
  /** 战斗续行已触发的次数 */
  endured: number
  /** 合体蛰伏：>0 表示此人暂时不在场上（不充能、不可选、不算失能），归零即归位 */
  gone: number

  /* —— 破绽（轴护盾）——
     反现实实体不是「血厚」而是「打不穿」：它身上挂着一层护盾，只有**对上那条轴**
     的攻击才削得动它。削到零即「观测成立」—— 它当场停一拍，且这一拍里受伤加成。
     这是给「破坏力」之外那四条轴一个存在理由：读得懂它怕哪条轴，比堆伤害管用。 */
  /** 护盾剩余点数（0 = 没有护盾，或已经被打穿重置中） */
  guardPts: number
  /** 护盾满点（打穿之后按它重置） */
  guardMax: number
  /** 削得动这层护盾的那条轴；缺省 = 这个人没有破绽层，谁打都照常 */
  guardAxis?: AxisKey
  /** 破绽成立：还剩几拍不出手（>0 即「已打穿」，这期间受伤加成） */
  broken: number
  /**
   * 破绽尽碎还剩几**回合**（>0 即护盾**归零且不重凝** —— 见 SkillEffect.guardClear）。
   *
   * 与 `broken` 是两件事，别混：`broken` 是「被打穿、这几拍不许动」，
   * 护盾那时**已经按满点凝回去了**；这一条只管「护盾是零」，
   * 它不拦着谁出手。一个是停了，一个是裸着。
   *
   * 按**回合**往下走（收拍那条钟，和 stasis 同一条路，见 engine 的 endBeat）——
   * 不能挂在 buff 的 `t` 上：那一栏数的是**本人出手几次**，两回事。
   */
  guardMend: number

  /**
   * 禁疗还剩几**回合**（>0 即这段里一滴血也回不上来 —— 见 SkillEffect.noHeal）。
   *
   * 单独立一格、不并进 `buffs`，理由与 `guardMend` 逐字相同：buff 的 `t` 数的是
   * **本人出手几次**，而被钉住的人可能一直轮不到他出手（正被冻着、正被断拍），
   * 挂上去就是永远不减。这一格走 endBeat 那条**收拍**钟，一回合减一。
   */
  noHealRounds: number

  /**
   * 狂暴过几次（>0 即「这一个形态已经打红了眼」）。
   *
   * 与阶段切换（BattleState.nextBoss）是两件事，别混：
   *   阶段切换 —— **换个人**：这一具倒下，档案里写着的那一位顶上来（见 engine 的 phaseTwo）。
   *   狂暴    —— **同一个人**：血跌破 TUNING.enrageAt 那一下攻速上抬、破绽整个掀开。
   * 一个形态只狂暴一次，所以它是计数不是钟 —— 换形态就是另一个 Combatant，各算各的。
   * 开关在 TUNING.enrageOn：关掉时这一栏永远是 0，引擎一处都不读它。
   */
  enraged?: number

  /** 护持：还能挡掉几次负面（挡一次少一层） */
  ward: number
  /** 蓄力：>1 时下一手伤害乘这个数（打出去或被打断即清零） */
  charge: number
  /**
   * 变身（noapusa）：借来的五轴 / 借来的名字 / 还剩几拍 / 变回来时该还到哪里。
   * 解除时把 base 还回 axes，并把 morphCd 记到 skillId 的冷却上。
   */
  morph?: {
    /** 'other' = 借来的形（变成他人）；'form' = 自己的另一副面目（变身） */
    kind: 'other' | 'form'
    /** 顶着的名字（界面上标「化身 · X · N 拍」） */
    name: string
    /** 变回来要还到哪里：自己的五轴、速度与技能表 */
    base: { axes: AxisSheet; spd: number; skills: SkillSpec[] }
    ticks: number
    skillId: string
    cd: number
    /** 每过一回合，普攻倍率往上加这么多（见 SkillForm.basicRamp；本体走 `other` 时为 0） */
    ramp: number
  } | null
  /** 本场生效的羁绊名（队伍羁绊与双人羁绊；供界面挂牌，不改数值） */
  synergy?: string[]
  /** 已使用的「启动技」次数 */
  startUsed: number
  /** 需要几次启动技才解禁普攻/技能（0 = 无门） */
  startNeed: number
  /** 解封发生在第几拍（s.hand）；没解封过是 0。带 openAfter 的手按它算解禁时间 */
  unsealedAt: number
  /**
   * 本人这一场的**节拍**（与终端上的小队出击体力 `BattleState.sp` 是两回事：出手从这里扣）。
   * 一人一份，**不设全队共享池** —— 池一共享，谁还看自己这一份，现有的消耗系统就废了。
   * 花在技能的 `cost` 上；回的路上有四条：
   *   ① 普攻回一点（`DutyDef.basicTempo`）
   *   ② 被动每空转一格回（`PassiveSpec.tempoRegen` —— **只有个别角色有**，
   *      职能那一半已于 2026-09-16 撤走，见 tuning 的「砍恢复路径」）
   *   ③ 道具 / 打穿破绽回
   *   ④ 天赋定向给某个职能递（`TalentSpec.to` + `TalentSpec.tempo`）
   * 外加防御 / 休整自己回的那一口（一直都有）。
   */
  tempo: number
  tempoMax: number
  /** 已蓄印记层数（弹痕持有者 = 樱印） */
  stack: number
  /** 终结技能的咏唱进度（大招技能 id → 已蓄拍数）；蓄满即当手放出 */
  chant: Record<string, number>
  /** 各技能剩余冷却（技能 id → 还需几次自身行动） */
  cds: Record<string, number>
  /** 持有「弹痕」类武装（决定对反现实实体的克制） */
  scar: boolean
  /** 装配的反现实辅助装备 id（每人至多一件） */
  gear?: string
  /** 装具常驻的攻击加成（比例） */
  gearAtk: number
  /** 装具常驻的充能加成（比例） */
  gearSpd: number
  /** 常驻的普攻倍率提升（比例，含装具与被动） */
  gearBasic: number
  /** 敌方性质标签（克制判定用） */
  tags: string[]
  note?: string
}

export interface LogEntry {
  round: number
  actorId: string
  actor: string
  side: 'ally' | 'enemy'
  skillId: string
  skill: string
  kind: SkillKind | '指令'
  fx: FxKind
  /** 这一手的性质（回复 / 增益 / 压制 / 纯伤）—— 演出按它上色，不按动画类别 */
  tone?: FxTone
  /** 这一手落在几个人身上：'all' = 全体，演出走全屏；'one' = 单体，演出贴着挨打的那个 */
  scope?: 'one' | 'all'
  targetId?: string
  target?: string
  dmg?: number
  heal?: number
  /**
   * 这一手**落下之前**，受术者还有多少血。
   *
   * 一次出手是原子的：引擎把整手算完才交出来，日志一口气追加好几条，而回放
   * 是一条一条落的（见 Battle.tsx 的 `impacted`）。所以要「特效打到才掉血」，
   * 视图必须知道每条账打之前长什么样 —— 拿 `dmg` 从当前血量倒加回去是**错的**，
   * 三处都对不上：斩杀溢出（打 30 血的人报 500 伤）、「不倒」（血被摁成 1
   * 但账上仍报全额）、「战斗续行」（同理）。记前值就没有这些例外。
   */
  hpBefore?: number
  down?: boolean
  miss?: boolean
  line?: string
  /** 特殊备注（解禁 / 到达点 / 力竭 / 回气 / 换装 …） */
  note?: string
  /**
   * 这一手是「连携」—— 参加者与招式名整份带上。
   * 不由视图拿 skillId 去反查：作战记录是唯一的事实来源，回放时也得独立成立。
   */
  link?: { id: string; name: string; members: string[] }
  /** 这一手是「解封手」（战技格里的一层性质，不是单独一格 —— 见 SkillSpec.gate） */
  gate?: boolean
  /** 这一手打出了暴击 */
  crit?: boolean
  /** 这一手暴击的倍数（crit 为真时才有意义；演出按它分级） */
  critMul?: number
  /**
   * 防御姿态的两笔账：
   *   'on'    = 这一手是「架盾」（选了防御指令）；
   *   'break' = 架着的盾被打脱手了（吃了带 stanceBreak 的一手）。
   */
  stance?: 'on' | 'break'
}

/**
 * 'think' = 轮到敌方、但这一手要由「视图那边算」（接通接口时交给模型决定）。
 * 引擎在这里让出控制权，视图算完用 enemysTurn() 续上，引擎本身始终是同步的。
 */
export type Phase = 'select' | 'think' | 'won' | 'lost' | 'fled'

/** 敌方这一手的决定：由谁指挥、出哪一门、打谁 */
export interface EnemyIntent {
  /** 出手者 id */
  foeId: string
  /** 选定的技能 id（必须是 legalSkills 里列得出来的一个） */
  skillId: string
  /** 目标 id（缺省 = 交给引擎按离线规则挑） */
  targetId?: string
  /** 谁指挥的这一手：'ai' = 接通接口由模型决定；'offline' = 引擎自带的判断 */
  by: 'ai' | 'offline'
  /** 模型给出的战意一句话（可空；作战记录里看得见） */
  note?: string
}

export interface BattleState {
  missionId: string
  no: string
  title: string
  place: string
  /** 这一场的敌方性质（`m.nature`）。留着是为了场中召唤 —— 喊上来的那一只
      得跟同场的是同一种东西，而敌体自己身上那份 `trait` 可能是指名首领的档案标签。 */
  nature: string
  stage: number
  /**
   * 本场已经喊上场的杂兵数。上限判的是 `s.enemies.length`（见 TUNING.enemyCap），
   * 这个数只用来编号 —— 喊上来的那一只该叫「戊」还是「己」，得看它是第几个。
   */
  summoned: number
  /**
   * **回合数** —— 一回合 = **我方存活者各出手一次**（满编 6 人 = 6 拍，TUNING.squadMax）。
   * 边界由我方出手划：敌方的每一手照常打、照常记（见 hand），也算在当前这一回合里，
   * 只是**不单独给敌人开一回合**
   * （主人 2026-09-14：「不是不数敌人的，在下次我方角色出手之前都为当前回合」）。
   * 拉条 / 回手给的那一次不计入（见 acted）。
   * 不是「充能脉冲」：脉冲是行动条还没满时的空转，一轮里空转几格取决于双方速度差，
   * 拿它当回合的尺子，读出来的数跟玩家眼里的回合对不上。
   * 结算在 endBeat()：变身时长、停滞、流血、**增益的按回合时限**都挂在这上面。
   * ⚠️ 口径与措辞都换了，代码名 `tick` / `beatActs` / `endBeat` 一律不动。
   */
  tick: number
  /**
   * ⚠️ **已废弃**（收拍口径改成 acted 之后不再有它的份，见 endBeat）。
   * 留着是因为「代码名 beatActs / tick / endBeat 一律不动」这条约定，
   * 且它进了 `BattleState` 的形状、旧存档里带着这一栏；新代码一律读 acted。
   */
  beatActs: number
  /**
   * 本回合已出过手的我方 id（endBeat 清空）—— **收拍的判据就是它**。
   * 用名单而不是拿 beatActs 去凑：速度差摆在那儿，快的人一回合里会出手两回，
   * 数手数要么提前收、要么永远凑不齐；而名单去重之后，每个活人迟早都会进名单。
   * 拉条 / 回手（s.again === c.id）给的那一次**不入名单**（主人：「拉条不计入」）。
   */
  acted: string[]
  /** 已经打出的手数（含敌方；log 里标为 T1 / T2 …） */
  hand: number
  /** 当前满条可行动者 id（null = 无人待命 / 已收场） */
  actor: string | null
  /**
   * 「回手」：下一手仍旧是这一位，不看行动条先后（用完即清）。
   * 只有一处会写它 —— 解封尽解的那一拍（见 engine 的 `k.gate` 分支）：
   * 五下启动把回合全让出去了，尽解不给一手回手的话，解封本身就是白亏五拍。
   * ⚠️ 回手给的那一次**不登记进 acted**：它不是「本回合的一次出手」，
   * 是本人这一拍多打的一下（主人：「拉条不计入」）。
   */
  again: string | null
  allies: Combatant[]
  enemies: Combatant[]
  log: LogEntry[]
  phase: Phase
  /**
   * 敌方由谁指挥：'offline' = 引擎自带的离线判断（缺省，永远可用）；
   * 'ai' = 接通接口时交给模型 —— 引擎会停在 'think' 等视图把这一手交回来。
   */
  command: 'offline' | 'ai'
  /** 视图算好、待引擎消费的这一手（用完即清） */
  intent: EnemyIntent | null
  /**
   * 我方上一手用过的技能（整份留下，不是只留 id）。
   * boss 的「回响」要照着它原样复写一遍，所以连倍率、轴、目标口径都得在手上。
   */
  lastSkill?: SkillSpec
  /** 过载出击（体力不足仍上阵）：全场我方输出打折 */
  overdrive: boolean
  /**
   * 小队出击**体力** —— 终端上那一池，跨场结算的那条。
   * ⚠️ 与各人手里的**节拍**（`Combatant.tempo`）是两回事：节拍一人一份、按本人出手花、
   * 按拍回；这一池是整队出击的油量表。改名那一轮里，**这两个名字一个字节不动**。
   */
  sp: number
  spMax: number
  /**
   * 本场携带的道具余量（id → 个数）。
   *
   * ⚠️ 2026-09-21 起**引擎不再读它的余量**：道具在战斗里不限次数
   * （主人要求，见 swap.ts），背包既不扣数也不当闸。这一格留着是因为
   * 存档读写与战果回写还要它（`onSettled(…, st.bag)`），别当它是活的账。
   */
  bag: Record<string, number>
  /**
   * 军需库存（装具 id → 件数）—— **换武装只用来说「背包里有没有这一件」**。
   * 旧入口 / 复核脚本不传就当「不限库存」，只走「认不认这个人」那一道
   * （见 swap.ts 的 canSwapTo）。
   */
  owned?: Record<string, number>
  /** 军需点（结算后写回；商店消费） */
  coin: number
  /** 本场入手的装具（胜利掉落） */
  loot: string[]
  /** 当前撤退成功率（供 UI 展示） */
  fleeOdds: number
  /** 变身可借的档案池（已解锁、且不在本场队伍里的角色 id） */
  morphPool: string[]
  /**
   * 暴击总开关。**只作复核开关，不作平衡钮** —— 伤害均值那几段断言（500 次求均值）
   * 必须能从外面把随机性按住（`CreateOpts.crit` 一路传进来；复核里有与 `sureHit` 同款的助手）。
   * 正式对局是开的，而且**双向**：敌我也暴击（「敌我同一套骨架」的直接推论）。
   */
  critOn: boolean
  /**
   * 本回合两条「不消耗回合」的指令各用掉几次（endBeat 清零）。
   *
   * 2026-09-21 起两条的**额度不再是同一件事**：
   *   · `gear` 仍然是闸，上限 `TUNING.freePerBeat.gear`（= 1，见 swap.ts 的 SWAP_PER_BEAT）；
   *   · `item` 只剩**读数**：道具不限次数（主人要求），引擎不再拿它拦，
   *     这一格记的是「这一回合丢了几剂」，endBeat 照旧清零。
   * 两条都不走 beginAction：不扣条、不减冷却、不扣增益时限、不记手数、不蓄追击槽。
   * 少了最后那一条，全队轮流甩道具就能把追击刷出来。
   */
  freeUsed: Record<'item' | 'gear', number>
  /* ---- 追击与连携 ----
     两套东西触发机制不同（见 engine 的 fireFollows / fireTeamLink）：
       · **追击**（含双人连携）：看**条件** —— 搭档这一手打穿了破绽、或对面正在咏唱，
         另一位就自己接一手。没有槽可攒，只有冷却。
       · **团队羁绊连携**（synergy 的 Bond.squad，恋兔队那条）：看**共鸣槽** ——
         名单上每个人都得把自己那份能量攒满。 */
  /**
   * 追击槽（**角色 id** → 已蓄拍数）。只有团队羁绊连携读它 ——
   * 一人一条自己的能量，别人替他攒不了；全员都满、且全员都还在场上，才成立。
   *
   * ⚠️ 键是**人的 id**，不是羁绊 id ——「全员到齐」这件事只能一人一笔地记。
   * 双人那些不在这儿：它们走条件（见引擎的 followCondition）。
   */
  follow: Record<string, number>
  /**
   * 追击 / 连携的冷却（羁绊 id → 还剩几拍）。每条自带 cd（见 synergy 的 BondLink.cd），
   * 接完一手就进冷却。**我方**那些（团队连携 `xxx-full`、双人各条）由 `tickFollowCd`
   * 按我方出手统一减；**对面**那一记（`rival-vow`）按敌方出手减、走 `fireRivalLink` 自己那一格。
   * 两本账共用一张表，但各减各的 —— 混着减就说不通了。
   *
   * 对面那一格是**数敌人头**的：军团站满时对面一轮出六手，cd 3 的连携因此转得比
   * 单人场上快得多（定点复核里每个首领回合都接得上）。这是有意的 ——
   * 它打的是我方**血最少**的那一个，是压制不是斩首；
   * 真要它稀下来，该调的是 synergy 的 RIVAL_LINK.cd，不是这里的记法。
   */
  followCd: Record<string, number>
  /**
   * 这一手打穿了谁的破绽（敌体 id，可能是多个：多段手连着削穿）。
   * **每手开头由 act 清空** —— 追击的条件①读的就是「搭档这一手」打穿的，
   * 不清的话上一手打穿过的那一笔会一直挂着，后来每一手都白接一记追击。
   */
  lastBreak: string[]
  /**
   * 连携点（全队共用一池，0 ~ chainMax）。
   *
   * 这是**第三条**可运营的循环，另两条是节拍（单人手头的钱）与共鸣槽（一人一条）：
   *   · 进账：敲穿破绽 / 破防尽碎 / 打掉一个敌体 / 打掉一个首领形态；
   *   · 出账：攒满即自动放「同调」（全队几拍加成 + 全体敌体破绽各削一点）；
   *   · 存着：合击按点数加重（TUNING.chainLinkPerPoint，封顶 chainLinkCap）。
   * 于是「读它怕哪条轴 → 敲破绽 → 换合击」是同一条链。
   *
   * 全部可选：这一栏立起来之前跑出来的状态、以及关掉 TUNING.chainOn 的对局，
   * 读它一律按 0 算（引擎里那一处判断只看有没有这一格，不看它是几）。
   */
  chain?: number
  /** 连携点上限（开局由 TUNING.chainMax 落下来；缺省同值） */
  chainMax?: number
  /** 连着几拍没有新进账（到 TUNING.chainIdleBeats 就一拍漏一点，进账即清零） */
  chainIdle?: number
  /** 这一场放出过几次「同调」（战果回写读它） */
  syncs?: number
  /** 连携点的峰值（战果回写读它 —— 收场时池子多半是空的，峰值才是「运营到哪一步」） */
  chainPeak?: number
  /** 集火焦点（敌体 id）—— 几只敌体咬同一个人，见 foeplan 的 planFoeAct */
  focus?: string
  /**
   * 上一手用了哪一招（敌体 id → 技能 id）。只为「换招」这一条服务：
   * 同一招连着放要打折，否则敌方的招式表只是装饰。按人记，跨回合留着。
   */
  foeLast?: Record<string, string>
  /**
   * 天赋响过几次（键 `${角色 id}:${天赋在这人 PassiveSpec.talents 里的下标}`）。
   *
   * 键里带下标而不是只带名字：同一个人挂两条同名天赋是允许的（一条管开场、一条管残血），
   * 用名字当键的话第二条会被第一条的名额吃掉。`uses` 一栏由它核（缺省 1 = 响一次）。
   * 换装整块重建面板不会清它 —— 名额是按**这一场**算的，不是按这副装备算的。
   */
  talentUsed: Record<string, number>
  /**
   * 天赋的重入深度（>0 = 正有一条天赋在结算）。
   *
   * 天赋自己那一下**不再引爆别的天赋** —— 少了这道闸，两条互补的天赋
   * （A 响 → 触 B → 再触 A）会在同一帧里对着转起来，日志一屏刷满、当场卡死。
   * 这一条与 `TUNING.critOn` 同路数：不是平衡钮，是**不许递归**的护栏。
   */
  talentDepth: number
  /**
   * 第二阶段顶上来的那一位（档案 id）。开局由任务挂的 bossId 解析出来（见 engine 的
   * createBattle），第一阶段收场时消费掉一次（见 engine 的 phaseTwo）。
   * 缺省 = 这一场只打一个阶段，赢了就是赢了。
   */
  nextBoss?: string
  /**
   * 每人与你的羁绊读数（0~100）。整场只读不写 —— 仗打完了才回写（见 settle 的 bondPerWin）。
   * 场上只有两处用到它：共鸣槽的拍数、本人五轴的加成，两处都在 synergy 里。
   */
  bond: Record<string, number>
  /** 时期进度与成长（换装时重算面板要用） */
  progress: number
  growth: Record<string, number>
  /** 主线作战：记录要求出「详细战斗过程」 */
  mainline?: boolean
}

/** 一场作战的记录（写入隐藏存档，供作战记录页与后续生成取用） */
export interface BattleRecord {
  id: string
  missionId: string
  no: string
  title: string
  place: string
  stage: number
  /** 只有胜仗会被归档；败 / 撤不写记录、不推进剧情 */
  outcome: '胜' | '败' | '撤'
  rounds: number
  /** 战斗历时（回合数） */
  ticks: number
  at: number
  /** 参战角色 id */
  squad: string[]
  /** 本场出力最重者的显示名（给人读的：面板 / 正文都用它） */
  mvp: string
  /**
   * 同一位的**角色 id** —— 结算那一格羁绊（`TUNING.bondMvp`）照它发。
   *
   * 独立一格而不是让结算拿 `mvp` 反查名录，是因为 `mvp` 是**名牌**：
   * derive 会按时期 / 档位 / 同型编号改写它，反查就可能一个也认不出，
   * 于是那 +1 静默落空（见 engine 的 mvpIdOf）。
   * 旧档没有这一栏 —— 结算那头留着按名字反查的兜底，不追溯改写既有记录。
   */
  mvpId?: string
  /** 逐回合做了什么 —— 给模型与作战记录共用的一份事实底稿 */
  digest: string
  turns: LogEntry[]
  narrative: string
  narrativeBy: '推演' | '模板'
  /** 本场入手的装具与军需点 */
  loot: string[]
  coin: number
  /** 主线作战：归入正史，成文按「逐手复现全过程」写 */
  mainline?: boolean
  /** 本场对手的档位（首领 / 精英 / 常规）——回填推演的剧情正文按它定分寸 */
  tier?: 'elite' | 'boss'
  /**
   * —— 以下是「战果 → 主线」那一侧的数据（全部可选，旧档没有就是没有）——
   * 这一批字段**只写不读**：写在这里、由 settle 的 plotTieInOf 产出一份「本场留下了什么」，
   * 调用方（作战屏 / 推演）本轮一个字没动。缺读者时它们躺在存档里也不碍事。
   */
  /** 连携点峰值 —— 「这一场运营得怎么样」 */
  chainPeak?: number
  /** 放过几次「同调」 */
  syncs?: number
  /** 这一场打过几个首领形态（1 = 没换形态；>1 = 打穿了阶段） */
  phases?: number
  /** 有敌体狂暴过几次（狂暴是打红了眼，不是换人） */
  enraged?: number
  /** 本场成立的羁绊 id（队伍协同 / 双人连携）—— 主线可以照着它点名 */
  ties?: string[]
  /** 这场打的是哪一位指名首领（档案 id）—— 阶段切换与图鉴都认它 */
  bossId?: string
  /** 敲穿破绽的次数（我方）—— 「读对了它怕哪条轴」的计数 */
  breaks?: number
}

/** 体力（小队共用一条；只在执行任务时消耗，平时随观测进度缓慢回复） */
export interface StaminaState {
  cur: number
  max: number
  /** 上次结算时已收束的事件数（用于按观测间隔补回体力） */
  chargeAt: number
}

/* ============================================================
   军需：道具 / 反现实辅助装备
   ------------------------------------------------------------
   装具与弹痕、斩击、片羽无关——它们是被造出来的物件，只改写数值，
   或给「特殊武器」补一手额外的用法。每人至多装配一件。
   ============================================================ */

export interface ItemDef {
  id: string
  name: string
  desc: string
  /** 目标：'one' = 选一名我方 · 'allyAll' = 全队 · 'enemyOne' = 选一名敌人 */
  target: 'one' | 'allyAll' | 'enemyOne'
  effect: SkillEffect
  /** 商店售价；0 = 非卖品（只能靠搜刮 / 掉落） */
  price: number
}

export interface GearDef {
  id: string
  name: string
  sub: string
  desc: string
  /** 装配后常驻的数值修正 */
  mods: Partial<Record<AxisKey, number>> & {
    /** 行动条充能 +（比例） */
    spd?: number
    /** 闪避 +（绝对值） */
    evade?: number
    /** 减伤（常驻） */
    shield?: number
    /** 攻击 +（比例） */
    atk?: number
    /** 普攻倍率提升（比例，0.5 = 普攻 ×1.5） */
    basicMul?: number
  }
  /** 附带的一手额外用法（占用「技能」菜单，不消耗额外回合） */
  skill?: {
    name: string
    desc: string
    cost: number
    power: number
    axis: AxisKey
    fx: FxKind
    line: string
    effect?: SkillEffect
  }
  /** 商店售价；0 = 非卖品（只能靠交战掉落） */
  price: number
  /** 稀有度（用于掉落权重与标色） */
  rank: 1 | 2 | 3
  /** 不入掉落池：某个人身上的私物，别人捡到也没用 */
  noDrop?: boolean
  /**
   * 特殊装备：须先完成这一段主线（时间线事件 id）才在军需处上架。
   * 未完成时只挂牌、不出货，也不进交战的掉落池 —— 它不是捡来的，是拿正史换的。
   */
  unlockMain?: string
  /**
   * 专属：只有名单上的人装得上（露娜的丝线是系在他手腕上的，
   * 换个人拿在手里就是一团废丝）。缺省 = 谁都能装。
   */
  onlyFor?: string[]
  /**
   * 商店限购件数（缺省不限）。研究所产出的特殊装备一人只兑一件 ——
   * 它是「拿贡献点换的配给」，不是货架上的商品。
   */
  maxOwn?: number
}

/* ============================================================
   敌阵 · 目标池（按场面生成，玩家挑一个打）
   ------------------------------------------------------------
   这一栏不是「图鉴的索引」，是**这一场现场生成的三位对手**：
   enemygen 按编号、地点、阶段、性质现造；通道不可用时按同一套规则
   拼出后备，每一条都带着「从哪来、为什么在这一段」。
   玩家挑中的那一条随之进入 createBattle({ target })，enemiesOf
   拿它当场上头名；不挑（平衡脚本、旧入口）就照旧走现推的观测体。
   ============================================================ */
export interface FoeTargetVariant {
  /** 变体标签（挂在名牌尾巴上） */
  label: string
  /** 血量倍数（叠在档案自己的 hpMul 上） */
  hpMul: number
  /** 五轴偏置（乘在档案读数上） */
  bias?: Partial<Record<AxisKey, number>>
  /**
   * 换弱点：写 null = 这一形态没有破绽；不写 = 照档案。
   * 只允许「本来就有破绽」的那几只换轴 —— 给没有破绽的糊一层是替它新造机制。
   */
  guardAxis?: AxisKey | null
  /** 换招：把档案里第 index 手（0 起）的说明与效果换掉，名字照旧挂变体标签 */
  tune?: { index: number; effect?: SkillEffect; note: string }
}

/**
 * 现场生成的敌体。只存「它是谁、往哪边偏」，不存最终数值：
 * 同一份 pack 里第 0 位当首领、其余当同行者，五轴与血量要按位次现算
 * （见 lib/battle/foegen 的 packBossOf）。
 */
export interface GenFoe {
  /** 牌面名 */
  name: string
  /** 一字纹章 */
  sigil: string
  /** 战斗定位（一行短词） */
  cls: string
  /** 它是什么、怎么打（一行，不写比喻） */
  trait: string
  /** 名牌色相 #rrggbb */
  hue: string
  /** 为什么站在这一场 */
  why: string
  /** 这一场里的形态（外貌、材质、轮廓；一行，不写比喻） */
  look?: string
  /** 破法或短板（先打哪里、怕什么；一行） */
  weak?: string
  /** 若这一位是档案里的具名首领，写档案 id：packBossOf 会直接取档案的数值与技能 */
  canonId?: string
  /** 生成来源（模型 / 作战系统后备） */
  origin: string
  /** 血量偏置（0.85~1.2），最终还要乘档位与时期 */
  hpBias: number
  /** 五轴偏置（1 = 不偏） */
  bias: Partial<Record<AxisKey, number>>
  /** 三手：0 普攻，1 伤害战技，2 机制 / 防御 */
  skills: SkillSpec[]
}

export interface FoeTarget {
  /** 池内唯一键（同一场里不重号） */
  key: string
  /** 档案 id；缺省 = 这一段没有可归档的对手，上现推的观测体 */
  bossId?: string
  /** 牌面名 */
  name: string
  /** 这一位按哪一档站 */
  stage: number
  tier: 'boss' | 'elite'
  /** 来源：哪份档案 / 哪一条原文 */
  origin: string
  /** 为什么在这一段出现 */
  why: string
  /** 这一场不能挑（被袭击 / 伏击，玩家没得选） */
  forced: boolean
  variant?: FoeTargetVariant
  /** 它喊上来的同行者（档案 id，按顺序） */
  escortIds?: string[]
  /** 现场生成的一组敌体：选中哪一条，哪一条排在第 0 位 */
  pack?: GenFoe[]
  /** 这一场在观测进度上的位置（0..1），算时期增幅用 */
  progress?: number
}
