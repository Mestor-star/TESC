/* ============================================================
   作战数值导出层
   ------------------------------------------------------------
   「档案 → 战斗面板」的唯一翻译处：
     · 五轴（常态评定 × 时期系数 × 成长 + 装具修正） → 战斗用轴值
     · 武装（arms.ts）+ 战斗定位（roster.ts）+ 装具（gear.ts） → 技能表与演出
     · 任务（missions.ts 的 stage / nature）        → 敌阵
   不改原文考据，不改数据口径；这里只做读数。
   ============================================================ */

import { CHARACTERS } from '../../data/chars'
import { SIDE_AXIS } from '../../data/roster'
import { ARMS } from '../../data/arms'
import { AXIS_INF } from '../../data/types'
import type { Character, Mission } from '../../data/types'
import { CAST, OPERATOR_ID, OPERATOR_PERSON, avatarIdOf, personOf } from '../../data/castmeta'
import { nameKey } from '../namekey'
import { opBuiltinOf, opPeriodAtProgress } from '../operator-arc'
import type { OpAbility, OpPeriod } from '../operator-arc'
import { TIMELINE } from '../../data/timeline'
import { furthestDone } from '../operator'
import { researchBonus } from '../research'
import type { ResearchBonus } from '../research'
import { growthBonusOf } from '../growth'
import type { GrowthBonus } from '../growth'
import { ROSTER } from './roster'
import { namedBossOf } from './bosses'
import type { NamedBoss } from './bosses'
import { packBossOf, targetBossOf } from './foegen'
import { critMulOf, critOf } from './duty'
import { GEAR_OF, gearSkillOf } from './gear'
import { AXIS_SCALE, START_GATE, TUNING, UNRATED_AXES, enemyAxesAt } from './tuning'
import { battleAxisOf } from './battle-axis'
import { rFactor, rOfPlace } from './rvalue'
import type {
  AxisKey, AxisRef, AxisSheet, Combatant, FoeTarget, FxKind, SkillEffect, SkillSpec, Target,
} from './types'

const AXES: AxisKey[] = ['破坏力', '敏捷度', '物理抗性', '反现实亲和', '意志力']

/* ---------- 一手吃哪条轴（`AxisRef` 那三把尺，全仓只此一处） ---------- */

/**
 * 这一手按哪条轴读出力 —— 单轴直接读，混合轴取**算术平均**。
 * ⚠️ 别在别处再写 `axes[k.axis]`：混合轴那样读会读出 `undefined`，
 * 而 `undefined * power` 是 NaN —— 一路 NaN 下去不报错，只是这一手打不动人。
 */
export function axisReadOf(axes: AxisSheet, ref: AxisRef): number {
  if (typeof ref === 'string') return axes[ref] ?? 0
  if (ref.length === 0) return 0
  let sum = 0
  for (const k of ref) sum += axes[k] ?? 0
  return sum / ref.length
}

/**
 * 破绽那一层：混合轴里**含**守卫那条轴就算对上，单轴照旧一条对一条。
 * 口径是「你打中它护着的那一处」—— 两轴各半也有半下落在那一处，故放行；
 * 两条轴都对不上的混合（例如对上 破坏力 的守卫、而这一手吃 意志力）照旧削不动。
 */
export function axisHits(guard: AxisKey | undefined, ref: AxisRef): boolean {
  if (!guard) return false
  return typeof ref === 'string' ? ref === guard : ref.includes(guard)
}

/** 一手吃哪条轴，给提示词与界面读的那个**名字**（单轴就是它自己，混合写成「甲+乙」） */
export function axisNameOf(ref: AxisRef): string {
  return typeof ref === 'string' ? ref : ref.join('+')
}

const CORE: Record<string, Character> = Object.fromEntries(CHARACTERS.map((c) => [c.id, c]))

/**
 * 名录 id / 全名 / 别名 → id。
 * 任务简报的 recommend 两种写法都有：派单（missions.ts）写的是中文名，
 * 剧情作战（mainline.ts）直接搬事件在场者的 id —— 两边都要认，
 * 否则剧情那一栏挂出来的就是 'kuro-no-maou' 这种原文 id。
 */
/* 同一个名字在两张表里各写一种中点，精确匹配就整条丢掉 —— 推荐名单因此只剩一两个名字
   （高危任务实际少上人）。所以**建表与查表共用一把尺**：`lib/namekey.ts` 的 nameKey
   （NFKC + 去空白 + 中点统一 U+00B7），全仓只此一份实现。 */

const NAME2ID = (() => {
  const m = new Map<string, string>()
  /** 规范键 → 首次登记的原始写法（撞键时报得出是哪两条） */
  const first = new Map<string, string>()
  const clashes: string[] = []
  const put = (raw: string, id: string) => {
    const key = nameKey(raw)
    if (!key) return
    const prev = m.get(key)
    if (prev === undefined) {
      m.set(key, id)
      first.set(key, raw)
      return
    }
    // 先登记者占位（与旧行为一致）；不同 id 撞到同一个规范键必须报出来，不许悄悄覆盖
    if (prev !== id) clashes.push(`${first.get(key) ?? key} → ${prev} ｜ ${raw} → ${id}`)
  }
  for (const p of CAST) {
    put(p.id, p.id)
    for (const n of [p.name, ...p.names]) put(n, p.id)
  }
  // 操作员不在 CAST 里：推荐名单会写到他（missiongen 的某几个 pool 就带「言万心叶」），
  // 不登记的话那一条永远解析不出来。id 仍是 'operator'，调用点照旧按 OPERATOR_ID 过滤。
  put(OPERATOR_PERSON.name, OPERATOR_ID)
  for (const n of OPERATOR_PERSON.names) put(n, OPERATOR_ID)
  if (clashes.length) {
    console.warn('[battle/derive] NAME2ID 规范键冲突（取先登记者）：\n' + clashes.join('\n'))
  }
  return m
})()

/** 单个名字 / id → 名录 id；认不出返回 null（按上面的规范化那把尺认） */
export function personIdOf(token: string): string | null {
  return NAME2ID.get(nameKey(token)) ?? null
}

/** 任务简报的推荐名单（中文名或 id）→ 名录 id（认不出的丢弃） */
export function squadIdsFrom(names: string[]): string[] {
  const out: string[] = []
  for (const n of names) {
    const id = personIdOf(n)
    if (id && !out.includes(id)) out.push(id)
  }
  return out
}

/**
 * 本人的**节拍上限**：意志力越高越耐打（防御时按同一根轴回复，回得不多）。
 *
 * ⚠️ 传进来的是**面板尺**的意志力，而「这一场能出几手」是**机制**不是面板 ——
 * 所以这里按 AXIS_SCALE 除回去。不除的话，面板尺一放大，全员出手数就翻倍。
 */
export function chTempoMax(will: number): number {
  return Math.round(TUNING.chTempoBase + (will / AXIS_SCALE) * TUNING.chTempoPerWill)
}

/**
 * '∞' → 代入值（数学上代入 AXIS_INF；UI 另标「不可测」）。
 * 战斗数值不设上限：这里只做「读不出数 → 一个数」的翻译，不做钳制。
 */
function numOf(v: number | '∞' | undefined): number {
  if (v === undefined) return 0
  return v === '∞' ? AXIS_INF : v
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)

/**
 * 时期进度 0..1：以「已推进到的最远事件段」在时间线上的位置为准。
 * 这是「能力值按时期变化」的锚 —— 读得越靠后，成长期的角色越接近本身峰值。
 */
export function periodProgress(epDone: Record<string, true>): number {
  const idx = furthestDone(epDone)
  if (idx < 0) return 0
  return clamp01(idx / Math.max(1, TIMELINE.length - 1))
}

/**
 * 逐人的时期曲线 [起点系数, 终点系数]：
 * 已成年／设定上开场即巅峰者恒 1 —— 她们的强不随剧情成长。
 */
const CURVE: Record<string, [number, number]> = {
  hikari: [1, 1],      // 人类最强：从小学六年级起就没变过
  mefisa: [0.92, 1],   // 委员会两翼之一，起手就接近完成形
  luna: [0.74, 1],     // 商会制人偶 → 体验入学 → 一件件取回自己
  nyau: [0.7, 1],      // 后辈：随出战与观测成长最快
}
const DEFAULT_CURVE: [number, number] = [0.8, 1]

/**
 * 面板尺：整张轴表乘上去。**造人出口只此两处**（这里与 `buildFoe`）——
 * 数据表（chars / SIDE_AXIS / bosses / operator-arc）一律写评定尺，
 * 放大只在造人的这一步发生（见 tuning 的 AXIS_SCALE 长注释）。
 */
function scaleAxes(a: AxisSheet): AxisSheet {
  const out = {} as AxisSheet
  for (const k of AXES) out[k] = Math.round(a[k] * AXIS_SCALE)
  return out
}

/** 档案那一侧的五轴（**评定尺**：常态评定 × 时期系数 × 任务成长；不含装具）。
    这一份是「档案上写多少」——**战斗侧那份要再过 `battleAxisOf`**（见下）。 */
function baseAxisSheetOf(id: string, progress: number, growthPct = 0): AxisSheet {
  // 言万心叶：他不走「档案 × 时期系数」那一套——原文里每个时期的面板本身就不一样
  if (id === OPERATOR_ID) {
    const per = opPeriodAtProgress(progress)
    const k = 1 + growthPct / 100
    const out = {} as AxisSheet
    for (const a of AXES) out[a] = Math.round(per.axes[a] * k)
    return out
  }
  const c = CORE[id]
  const [a, b] = CURVE[id] ?? DEFAULT_CURVE
  const f = (a + (b - a) * clamp01(progress)) * (1 + growthPct / 100)
  const out = {} as AxisSheet
  if (!c) {
    /* 名录（chars.ts）只收核心几位；侧翼那二十来号人的五轴定在 SIDE_AXIS 里，
       逐条依原文锚过（见该表上方注释）。这里必须接上它 —— 不然整支侧翼
       全掉进同一个 UNRATED 占位面板：角色档案上写着破 42 的人，
       上了战场是破 26，查档案看到的和打起来用的对不上。 */
    const side = SIDE_AXIS[id]
    if (side) {
      AXES.forEach((k, i) => { out[k] = Math.round((side[i] ?? UNRATED_AXES[k]) * f) })
      return out
    }
    for (const k of AXES) out[k] = Math.round(UNRATED_AXES[k] * f)
    return out
  }
  for (const k of AXES) {
    out[k] = Math.round(numOf(c.stats.find((s) => s.key === k)?.value) * f)
  }
  return out
}

/**
 * 某人此刻的五轴（**评定尺**，战斗侧）—— 档案读数过一道 `battle-axis` 那张表。
 * 那张表默认是空的，只有「量程重标定漏了转换」的人才挂在上面；
 * 挂上去的只影响战场，档案页（`Archive.tsx` 直接读 chars / SIDE_AXIS）一个字不动。
 */
function rawAxisSheetOf(id: string, progress: number, growthPct = 0): AxisSheet {
  return battleAxisOf(id, baseAxisSheetOf(id, progress, growthPct))
}

/** 某人此刻的五轴（**面板尺**：见 tuning 的 AXIS_SCALE）。造人用这一个。 */
export function axisSheetOf(id: string, progress: number, growthPct = 0): AxisSheet {
  return scaleAxes(rawAxisSheetOf(id, progress, growthPct))
}

/** 装具的数值修正（累加到轴上；另有 spd/evade/shield/atk 走别处）。
    装具表写的是**评定尺**的加点，而这里是加在放大后的面板上 ——
    所以同一把尺乘一次，不然一件装具的份量会被摊薄成四分之一。 */
function gearAxes(gearId: string | undefined, axes: AxisSheet): AxisSheet {
  if (!gearId) return axes
  const g = GEAR_OF[gearId]
  if (!g) return axes
  const out = { ...axes }
  for (const k of AXES) {
    const add = g.mods[k]
    if (typeof add === 'number') out[k] = out[k] + add * AXIS_SCALE
  }
  return out
}

/* ---------- 科研（研究室）→ 我方单位 ---------- */

/**
 * 全队科研加成落在轴上的那两笔。
 *
 * 只认两条轴：物理抗性（一头减伤、一头经 hpPerResist 抬生命）与反现实亲和
 * （亲和系那一手的出力）。**攻击那一笔不在这里** —— 它加在 `gearAtk` 上，
 * 因为引擎的 `atkMulOf` 本来就是「1 + 增益 + 装具 + 被动」那条加法链，
 * 科研与装具是同一层的东西，不该各走一条路。
 *
 * ⚠️ **全为 0 时原样返回同一个对象** —— 没有科研时逐字节等于改动前：
 * 不复制、不乘 1、不重新取整（`gearAxes` 出来的值可能是小数，取整就会动数值）。
 * ⚠️ **只给我方**：敌阵走 `buildFoe`，那里一处都不读科研（见 tuning 的敌方曲线注释）。
 */
function researchAxes(axes: AxisSheet, rb: ResearchBonus): AxisSheet {
  if (!rb.resPhysical && !rb.aff && !rb.will) return axes
  const out = { ...axes }
  if (rb.resPhysical) out.物理抗性 = out.物理抗性 * (1 + rb.resPhysical)
  if (rb.aff) out.反现实亲和 = out.反现实亲和 * (1 + rb.aff)
  if (rb.will) out.意志力 = out.意志力 * (1 + rb.will)
  return out
}

/** 科研对最大生命的那一笔（同一口径：0 时原样返回，连乘 1 都不做） */
function researchHp(base: number, rb: ResearchBonus): number {
  return rb.hp ? base * (1 + rb.hp) : base
}

/* ---------- 成长系统（等级之外的技能 / 天赋 / 世界的色彩） ----------
   等级那一份不在这里：它走的是 growthPct（任务成长 + 买来的推进次数，
   在 store 的 effectiveGrowth 里已经合流，由调用方传进来）。
   这里接的是另外两样：
     · 本人技能线 / 天赋线解锁到的那几级（data/growth.ts）
     · 全队共享的「世界的色彩」那 1~7 级
   两者的加成都汇总在 lib/growth 的 growthBonusOf(id) 里，四个函数只是**落点**。

   ⚠️ 三条硬规矩，与上面 researchAxes / researchHp 逐字同源：
     ① **全零时原样返回手里那个对象 / 那个数** —— 不复制、不乘 1、不重新取整。
        零解锁时逐字节等于改动前，靠的就是这一条（mech §43 钉着）。
     ② 只给我方 —— 敌阵走 buildFoe，那里一处都不读成长。
     ③ 轴这一份乘的是**面板尺**上的数（与 gearAxes / researchAxes 同一层），
        所以比例直接乘 1+，没有第二把尺。 */
function growthAxes(axes: AxisSheet, gb: GrowthBonus): AxisSheet {
  if (!gb.atk && !gb.res && !gb.aff && !gb.will) return axes
  const out = { ...axes }
  if (gb.atk) out.破坏力 = out.破坏力 * (1 + gb.atk)
  if (gb.res) out.物理抗性 = out.物理抗性 * (1 + gb.res)
  if (gb.aff) out.反现实亲和 = out.反现实亲和 * (1 + gb.aff)
  if (gb.will) out.意志力 = out.意志力 * (1 + gb.will)
  return out
}

/** 生命上限那一笔（0 时原样返回，与 researchHp 同一条口径） */
function growthHp(base: number, gb: GrowthBonus): number {
  return gb.hp ? base * (1 + gb.hp) : base
}

/**
 * 技能表按一份比例抬上去：倍率乘 k，附带效果里的回复 / 屏障也按同一把尺抬
 * （那两样本来就是「按技能倍率算出来的分量」，只抬伤害会让治愈手原地不动）。
 * 比例为 0 时返回**同一个数组** —— 一格都不改（科研与成长两条链共用这一条）。
 */
function skillsTimes(list: SkillSpec[], bonus: number): SkillSpec[] {
  if (!bonus) return list
  const k = 1 + bonus
  return list.map((s) => {
    const effect = s.effect
      ? {
        ...s.effect,
        ...(s.effect.heal ? { heal: s.effect.heal * k } : {}),
        ...(s.effect.shield ? { shield: s.effect.shield * k } : {}),
      }
      : s.effect
    return { ...s, power: s.power * k, effect }
  })
}

/** 科研对技能倍率的那一笔（第五层与贯通加赠才开始有，0 时原样返回） */
function researchSkills(list: SkillSpec[], rb: ResearchBonus): SkillSpec[] {
  return skillsTimes(list, rb.power)
}

/** 成长（技能线 / 天赋线 / 世界的色彩）对技能倍率的那一笔 */
function growthSkills(list: SkillSpec[], gb: GrowthBonus): SkillSpec[] {
  return skillsTimes(list, gb.power)
}

/* ---------- 武装 → 技能 ---------- */

const FX_OF_KIND: Record<string, FxKind> = {
  弹痕: 'guitar',
  斩击: 'slash',
  片羽: 'seal',
  龙花: 'noise',
  特殊武器: 'drone',
}

/** 该角色持有的武装（arms.ts 以 holderId 关联） */
export function armOf(id: string) {
  return ARMS.find((a) => a.holderId === id)
}

/** 弹痕持有者：其武装本相是「封印」，故普攻/技能走克制口径 */
function isScar(id: string): boolean {
  return ARMS.some((a) => a.holderId === id && a.kind === '弹痕')
}

/** 无名册者的退路：一手通用普攻 + 一手协同压制（不冒充原作技能） */
function fallbackSkills(id: string, armName: string, fx: FxKind): SkillSpec[] {
  const base = armName ? `${armName} · ` : ''
  /* 名册里没写的人（临时编入的侧翼）也照着框架给：普攻、技能、**到达点**。
     终结技现在是人人都有的一份，缺它的那一个上战场就只能看着别人放 ——
     所以这条兜底也必须落到「到达点」这一类上，而不是只补两手伤害。 */
  return [
    {
      id: `${id}-atk`, name: `${base}横扫`, kind: '普攻', desc: '不耗心神的常规一击。',
      cost: TUNING.atkCost, power: TUNING.atkPower, axis: '破坏力', fx, line: '——上了。', target: 'one',
      arch: 'basic',
    },
    {
      id: `${id}-skill`, name: armName ? `${base}解放` : '协同压制', kind: '战技',
      desc: '把观测到的弱点一次打穿。',
      cost: TUNING.skillCost, power: TUNING.skillPower, axis: '破坏力', fx,
      line: '「让开——」', target: 'one',
      arch: '强袭',
    },
    {
      id: `${id}-end`, name: armName ? `${base}全开` : '全力协同', kind: '终结技',
      desc: '攒够印记之后的那一手：把这一仗交了结。',
      cost: 8, power: 2.6, axis: '破坏力', fx,
      line: '「——到此为止。」', target: 'one', cd: 4, needsStack: 3,
      arch: '到达点',
    },
  ]
}

/**
 * 技能表 = 该角色的专属技能（roster.ts）+ 装具附带的一手。
 * 慢启动门（START_GATE）由引擎按 `k.gate` 的次数把关，此处只负责出表。
 */
/** 言万心叶的技能表 = 该时期的「所能做的事」（原文原名） */
function opSkillsOf(per: OpPeriod, progress = 1): SkillSpec[] {
  // 解锁点：还没读到那一段的，这一手此刻不列出来（如「黄金狮子」契约 v1-9）
  const open = per.abilities.filter((a) => {
    if (!a.unlockAt) return true
    const i = TIMELINE.findIndex((e) => e.id === a.unlockAt)
    return i < 0 || progress + 1e-6 >= i / Math.max(1, TIMELINE.length - 1)
  })
  // 一手 OpAbility → 一份 SkillSpec。变身的技能表是同一种写法套一层，
  // 所以这里递归一次，id 挂在父技能下面（`…-fm0`），免得与常规手撞号。
  const spec = (a: OpAbility, id: string): SkillSpec => ({
    id,
    name: a.name,
    kind: a.kind,
    desc: a.desc,
    cost: a.cost ?? (a.kind === '普攻' ? 1 : a.gate ? 2 : a.kind === '终结技' ? 8 : 4),
    power: a.pow,
    axis: a.axis,
    fx: a.fx,
    line: a.line ?? '',
    target: a.target ?? (a.gate ? 'self' : 'one'),
    effect: a.effect,
    turns: a.turns,
    rounds: a.rounds,
    needsStack: a.needsStack,
    // 冷却与名册同一口径：普攻 / 解封门无冷却，终结技 4 拍，其余 2 拍
    cd: a.cd ?? (a.kind === '普攻' || a.gate ? 0 : a.needsStack ? 4 : 2),
    // 框架：这一手按哪一类打的（operator-arc 的 OpAbility 也可以自己标注）
    arch: a.arch,
    // 解封门：归在「战技」格里，只是多一个性质
    gate: a.gate,
    openAfter: a.openAfter,
    // 「合体」类：需同伴在场才可出，出手时把人请下场、若干拍后归位
    requireAlly: a.requireAlly,
    mergeAlly: a.mergeAlly,
    mergeTicks: a.mergeTicks,
    morph: a.morph,
    morphTicks: a.morphTicks,
    morphCd: a.morphCd,
    // 变身（黄金狮子）：名字／五轴／技能表整套换掉，数拍之后还原
    form: a.form
      ? {
        name: a.form.name, note: a.form.note, ticks: a.form.ticks,
        cd: a.form.cd, axes: a.form.axes, basicRamp: a.form.basicRamp,
        skills: a.form.skills.map((k, j) => spec(k, `${id}-fm${j}`)),
      }
      : undefined,
    variance: a.variance,
  })
  return open.map((a, i) => spec(a, `op-${per.at}-${i}`))
}

export function skillsOf(id: string, gearId?: string): SkillSpec[] {
  if (id === OPERATOR_ID) {
    const list = opSkillsOf(opPeriodAtProgress(0), 1)
    return list
  }
  const arm = armOf(id)
  const fx = (arm && FX_OF_KIND[arm.kind]) || 'slash'
  const role = ROSTER[id]
  const list: SkillSpec[] = role ? role.skills.map((s) => ({ ...s })) : fallbackSkills(id, arm?.name ?? '', fx)

  // 名册里没写启动技却设了门 → 补一手通用启动（防呆）
  const gate = START_GATE[id] ?? 0
  if (gate > 0 && !list.some((s) => s.gate)) {
    list.push({
      id: `${id}-start`, name: '镇封起手', kind: '战技', gate: true,
      desc: `解开武装上的一重封印。需先后打出 ${gate} 次，普攻与技能才会解禁。`,
      cost: TUNING.startCost, power: 0, axis: '破坏力', fx, line: '「先按住它。」', target: 'one',
    })
  }

  const gs = gearId ? gearSkillOf(gearId, id) : null
  if (gs) list.push(gs as SkillSpec)
  return list
}

/* ---------- 角色 → 战斗单位 ---------- */

/** 行动条充能：由敏捷度导出（每**窗口**能攒多少，见 engine 的 windowGainOf）。
    ⚠️ 出手次数是**机制**：面板尺放大了敏捷度，这里必须除回去，
    否则 AXIS_SCALE 一开，全场出手数跟着翻四倍。 */
export function speedOf(axes: AxisSheet): number {
  return Math.max(TUNING.spdFloor, TUNING.spdBase + (axes.敏捷度 / AXIS_SCALE) * TUNING.spdPerAgi)
}

export function combatantOf(id: string, progress: number, growthPct = 0, gearId?: string): Combatant {
  const p = personOf(id)
  // 主角：面板整块按时期换页，其余照旧走档案
  if (id === OPERATOR_ID) {
    const per = opPeriodAtProgress(progress)
    // 自带装备：某几段时期他身上本来就带着一件东西（如露娜的丝线），
    // 玩家另外装配的优先——那是他自己买的，比身上的旧物更贴手。
    const gid = gearId ?? opBuiltinOf(per, progress)
    // 科研：全队加成先生成一份，轴 / 生命 / 攻击三处共用（见文件头的 researchAxes）
    const rb = researchBonus()
    // 成长：技能线 / 天赋线 / 世界的色彩（全零时下面三处原样返回，一格不动）
    const gb = growthBonusOf(id)
    const axes = growthAxes(researchAxes(gearAxes(gid, axisSheetOf(id, progress, growthPct)), rb), gb)
    const gear = gid ? GEAR_OF[gid] : undefined
    const hpMax = Math.round(growthHp(researchHp(
      (TUNING.hpBase + axes.物理抗性 * TUNING.hpPerResist + axes.意志力 * TUNING.hpPerWill)
      * (1 + (TUNING.growthHpWeight * (growthPct || 0)) / 100),
      rb,
    ), gb))
    const skills = opSkillsOf(per, progress)
    const gs = gid ? gearSkillOf(gid, id) : null
    // 装具技的 id 不掺角色：与名册那边同一件装通用一枚图标、一份冷却
    if (gs) skills.push(gs as SkillSpec)
    return {
      id,
      side: 'ally',
      name: p?.name ?? '言万心叶',
      sigil: p?.sigil ?? '心',
      hue: p?.hue ?? '#c8a24e',
      avatarId: avatarIdOf(id),
      cls: per.cls,
      // 职能：档案上写了就是它，没写按主音算（duty.ts 的 dutyOf）
      duty: per.duty ?? '主音',
      trait: per.title,
      hp: hpMax,
      hpMax,
      axes,
      skills: growthSkills(researchSkills(skills, rb), gb),
      fx: per.abilities[0]?.fx ?? 'slash',
      rated: true,
      bar: 0,
      spd: speedOf(axes),
      evade: TUNING.evadeBase + (gear?.mods.evade ?? 0) + gb.evade,
      // 暴击的面板：造人时算一次（常数项 + 职能那一份），临场再叠 `crit` 增益
      crit: critOf(per.duty),
      critMul: critMulOf(per.duty),
      buffs: [],
      shield: gear?.mods.shield ?? 0,
      taunt: 0,
      // 防御姿态：这一手选了「防御」才架起来（见 engine 的 guard 分支）
      stance: false,
      stanceBroken: false,
      down: false,
      passive: per.passive,
      endured: 0,
      gone: 0,
      // 破绽 / 护持 / 蓄力：主角三样都没有 —— 破绽是敌方那层「打不穿」
      guardPts: 0,
      guardMax: 0,
      broken: 0,
      guardMend: 0,
      noHealRounds: 0,
      ward: 0,
      charge: 0,
      morph: null,
      tempo: chTempoMax(axes.意志力) + (per.passive?.tempoMaxUp ?? 0) + gb.tempo,
      tempoMax: chTempoMax(axes.意志力) + (per.passive?.tempoMaxUp ?? 0) + gb.tempo,
      startUsed: 0,
      unsealedAt: 0,
      startNeed: START_GATE[id] ?? 0,
      stack: 0,
    chant: {},
      cds: {},
      // 弹痕持有者才蓄印记：主角身上是不是弹痕，看他这一段时期拿的是什么
      scar: /弹痕/.test(per.armSub),
      gear: gid,
      // 科研的攻击那一笔与装具同一条加法链（见 atkMulOf）—— 0 时加的是 0，数值不动
      gearAtk: (gear?.mods.atk ?? 0) + rb.atk,
      gearSpd: gear?.mods.spd ?? 0,
      gearBasic: (gear?.mods.basicMul ?? 0) + (per.passive?.basicMul ?? 0),
      tags: ['委员会'],
      note: `${per.vol.split(' · ')[0]} · ${per.arm}`,
    }
  }
  // 科研：同主角那一支（全为 0 时这三处一个字节都不动）
  const rb = researchBonus()
  // 成长：同主角那一支（技能 / 天赋 / 色彩；全零时下面三处原样返回）
  const gb = growthBonusOf(id)
  const axes = growthAxes(researchAxes(gearAxes(gearId, axisSheetOf(id, progress, growthPct)), rb), gb)
  const gear = gearId ? GEAR_OF[gearId] : undefined
  const hpMax = Math.round(growthHp(researchHp(
    (TUNING.hpBase + axes.物理抗性 * TUNING.hpPerResist + axes.意志力 * TUNING.hpPerWill)
    * (1 + (TUNING.growthHpWeight * (growthPct || 0)) / 100),
    rb,
  ), gb))
  const name = p?.name ?? id
  const role = ROSTER[id]
  const arm = armOf(id)
  return {
    id,
    side: 'ally',
    name,
    sigil: p?.sigil ?? '？',
    hue: p?.hue ?? '#8d8d99',
    avatarId: avatarIdOf(id),
    cls: role?.cls ?? '见习',
    // 职能：名册上写了就是它，没写按主音算（duty.ts 的 dutyOf）
    duty: role?.duty ?? '主音',
    trait: role?.trait,
    hp: hpMax,
    hpMax,
    axes,
    skills: growthSkills(researchSkills(skillsOf(id, gearId), rb), gb),
    fx: role?.skills[0]?.fx ?? ((arm && FX_OF_KIND[arm.kind]) || 'slash'),
    rated: !!CORE[id],
    bar: 0,
    spd: speedOf(axes),
    evade: TUNING.evadeBase + (gear?.mods.evade ?? 0) + gb.evade,
    // 暴击的面板：造人时算一次（常数项 + 职能那一份），临场再叠 `crit` 增益
    crit: critOf(role?.duty),
    critMul: critMulOf(role?.duty),
    buffs: [],
    shield: gear?.mods.shield ?? 0,
    taunt: 0,
    // 防御姿态：同上
    stance: false,
    stanceBroken: false,
    down: false,
    passive: role?.passive,
    endured: 0,
    gone: 0,
    // 破绽 / 护持 / 蓄力：同主角那一支，我方默认三样都没有
    guardPts: 0,
    guardMax: 0,
    broken: 0,
    guardMend: 0,
    noHealRounds: 0,
    ward: 0,
    charge: 0,
    morph: null,
    tempo: chTempoMax(axes.意志力) + (role?.passive?.tempoMaxUp ?? 0) + gb.tempo,
    tempoMax: chTempoMax(axes.意志力) + (role?.passive?.tempoMaxUp ?? 0) + gb.tempo,
    startUsed: 0,
    unsealedAt: 0,
    startNeed: START_GATE[id] ?? 0,
    stack: 0,
    chant: {},
    cds: {},
    scar: isScar(id),
    gear: gearId,
    // 科研的攻击那一笔（与上面那一支同一条口径）
    gearAtk: (gear?.mods.atk ?? 0) + rb.atk,
    gearSpd: gear?.mods.spd ?? 0,
    gearBasic: (gear?.mods.basicMul ?? 0) + (role?.passive?.basicMul ?? 0),
    tags: ['委员会'],
    note: arm ? `${arm.kind} ${arm.name}` : role ? role.cls : undefined,
  }
}

/* ---------- 任务 → 敌阵 ---------- */

/**
 * 敌方型别：任务性质 → 敌方身份与它自己的一套打法。
 * 每一型都有自己的普攻与两门看家技能，各自带冷却 —— 现场打起来
 * 该型该做什么是可预期的，而不是所有敌人共用同一招。
 */
interface FoeSkill {
  id: string
  name: string
  kind: '普攻' | '战技'
  desc: string
  cost: number
  power: number
  axis: AxisKey
  target: Target
  effect?: SkillEffect
  turns?: number
  /** 这一手落下的东西**也走回合钟**（见 types 的 SkillSpec.rounds） */
  rounds?: number
  cd?: number
  /** 召唤：不造成伤害，出手时把一只同场性质的成形体喊上场（见 engine 的 summonFoe） */
  summon?: boolean
  /** 回响：复写我方上一手（整手照抄，所以是技能自己的性质，不在 effect 里） */
  echo?: boolean
  /**
   * 这一手自己的出手话。缺省才退回该型那一句通用的。
   * 普攻也算一手 —— 敌人打出来的每一下都该有名字、有动静，
   * 不能让日志里敌方那几行比小队那几行秃。
   */
  line?: string
}

interface FoeProfile {
  match: RegExp
  name: string
  cls: string
  fx: FxKind
  tags: string[]
  sigil: string
  hue: string
  /** 出手时的一句话（原文语气） */
  line: string
  skills: FoeSkill[]
  /**
   * 终结技能（大招）：只在 boss 级任务（危险度 ≥ TUNING.ultStage）配发。
   * 详见 types.ts 的 SkillSpec.ult 与 engine 的咏唱 / 打断 / 削弱三段反制。
   */
  ult?: { name: string; desc: string; power: number; axis: AxisKey; target: Target; line: string; effect?: SkillEffect; turns?: number; rounds?: number }
}

/**
 * 普攻公用形态：每型的普攻名字、轴与出手话不同，其余口径一致。
 * 出手话是必给的 —— 敌方的普攻也要说得出「它做了什么」。
 */
const foeAtk = (id: string, name: string, desc: string, axis: AxisKey, power: number, line: string): FoeSkill =>
  ({ id, name, kind: '普攻', desc, line, cost: 0, power, axis, target: 'one', cd: 0 })

/**
 * boss 级专属的机制包。
 * ------------------------------------------------------------
 * 口径：**不是每只怪物都有**。只有危险度到顶（≥ TUNING.ultStage）的那几只，
 * 在自己本就有的那几手之外，再挂上这一套「观测机构级别的处置手段」——
 * 普通遭遇战里的小股敌人永远见不到这些。
 *
 * 五手分别对应五种不同的压迫：
 *   停滞   —— 冻结行动条。名字就叫终末停滞，这是它最本位的一手
 *   归档   —— 把人从战场上收走几拍，等于临时少一个人
 *   封锁   —— 压命中：看不见的东西打不准
 *   断拍   —— 把你这一拍从记录里划掉：轮到了也打不出来（与停滞互补：
 *             停滞冻的是条，断拍删的是那一手 —— 被冻住的人还可以先攒着，
 *             被划掉的人条是满的，就那么没了）
 *   回响   —— 把我方刚用过的那招原样打回来
 */
const BOSS_MOVES: FoeSkill[] = [
  {
    id: 'foe-boss-stasis', name: '停滞 · 观测冻结', kind: '战技',
    desc: '把一个人按在原地：行动条冻结两拍，这段时间他一步也走不动。',
    cost: 4, power: 0, axis: '反现实亲和', target: 'one', cd: 4,
    line: '「——」它把谁从记录里按住了，那个人就动不了。',
    effect: { stasis: 2 }, turns: 2,
  },
  {
    id: 'foe-boss-stall', name: '断拍 · 观测中止', kind: '战技',
    desc: '把某个人这一拍从记录里划掉：轮到他了也打不出来，条照样扣掉。',
    cost: 4, power: 0, axis: '反现实亲和', target: 'one', cd: 4,
    line: '「——」它把那一拍划掉了。轮到你了，可你打不出来。',
    effect: { stall: 1 },
  },
  {
    id: 'foe-boss-archive', name: '归档 · 静默收容', kind: '战技',
    desc: '把一名我方从战场上收走两拍：这段时间他不算在场，回来时行动条从零起。',
    cost: 4, power: 0, axis: '反现实亲和', target: 'one', cd: 5,
    line: '「——」不打了。有人被收进档案，场上少了一个。',
    effect: { archive: 2 }, turns: 2,
  },
  {
    id: 'foe-boss-lockdown', name: '观测封锁', kind: '战技',
    desc: '把这一带从观测记录里抹掉：我方全体命中下降 —— 不在记录里的东西，打不准东西。',
    cost: 4, power: 0, axis: '反现实亲和', target: 'all', cd: 4,
    line: '「——」这一带被从记录里抹掉了。不在记录里的东西，打不准东西。',
    effect: { lockdown: 0.25 }, turns: 3,
  },
  {
    id: 'foe-boss-echo', name: '回响 · 复写', kind: '战技',
    desc: '它把小队方才用过的那一手原样念回来，照着同样的分量落回小队自己人身上。',
    cost: 3, power: 0, axis: '反现实亲和', target: 'one', cd: 3, echo: true,
    line: '「——」它把小队方才那一手，原样念了回来。',
  },
]

const ENEMY_PROFILE: FoeProfile[] = [
  {
    match: /魔王/,
    name: '漆黑的影', cls: '魔王之影', fx: 'noise', tags: ['反现实', '异端', '魔王'],
    sigil: '王', hue: '#7a4de0',
    line: '「——」黑金的狮子低下来，那不是咆哮，是重量。',
    skills: [
      foeAtk('foe-maou-bite', '狮子 · 咬碎', '终末化之后仍在咬的那张嘴。', '破坏力', 1.1,
        '「——」那张嘴合上的动静，比咬本身迟一步才到。'),
      {
        id: 'foe-maou-roar', name: '终末化 · 咆哮', kind: '战技',
        desc: '把这一带的现实密度整体压下去：全场受伤，且所有人的行动条被推后。',
        cost: 4, power: 1.4, axis: '反现实亲和', target: 'all', cd: 3,
        effect: { pushBack: 0.35, mark: 0.2 }, turns: 2,
      },
      {
        id: 'foe-maou-crown', name: '黑金的重量', kind: '战技',
        desc: '黑金化的躯体砸落：单体重击，且这个人此后更容易被咬。',
        cost: 3, power: 2.2, axis: '破坏力', target: 'one', cd: 2,
        effect: { mark: 0.35, pushBack: 0.5, bleed: 0.05 }, turns: 2,
      },
    ],
  },
  {
    match: /异端/,
    name: '异端显形', cls: '异端', fx: 'noise', tags: ['反现实', '异端'],
    sigil: '异', hue: '#c8554e',
    line: '「它没有脸，但它在看你。」',
    skills: [
      foeAtk('foe-hetan-hold', '触须 · 掼', '不成形的手抡过来。', '破坏力', 1,
        '「——」那条没有形状的手抡下来，风比它先到。'),
      {
        id: 'foe-hetan-gaze', name: '异端的注视', kind: '战技',
        desc: '被它盯上的人会一直被盯着：标记一名我方，并让其充能变慢。',
        cost: 3, power: 0.9, axis: '反现实亲和', target: 'one', cd: 3,
        effect: { mark: 0.4, slow: 0.3 }, turns: 2,
      },
      {
        id: 'foe-hetan-swarm', name: '显形 · 增殖', kind: '战技',
        desc: '越打越多：它自己的攻击与充能一并抬高。',
        cost: 4, power: 0, axis: '反现实亲和', target: 'self', cd: 4,
        effect: { atkUp: 0.4, spdUp: 0.35 }, turns: 3,
      },
    ],
  },
  {
    match: /机械|工学|制品/,
    name: '反现实制成品', cls: '造物', fx: 'drone', tags: ['反现实', '机械'],
    sigil: '械', hue: '#4ea6c8',
    line: '「它按着图纸办事，图纸上没有『停』。」',
    skills: [
      foeAtk('foe-mech-arm', '机械臂 · 碾压', '工学制品的标准出力。', '破坏力', 1.05,
        '「——」机械臂按着同一个角度落下来。一次，再一次。'),
      {
        id: 'foe-mech-drain', name: '灵魂保存 · 抽离', kind: '战技',
        desc: '工学装置对着人抽一口：单体高伤并直接抹掉一部分行动条。',
        cost: 4, power: 1.8, axis: '反现实亲和', target: 'one', cd: 3,
        effect: { clearBar: true, pierce: true },
      },
      {
        id: 'foe-mech-overload', name: '工学 · 过载放电', kind: '战技',
        desc: '过载一瞬，全场吃电。',
        cost: 4, power: 1.5, axis: '破坏力', target: 'all', cd: 4,
      },
    ],
  },
  {
    match: /残渣|残留|清点|清缴|旧物/,
    name: '反现实残渣', cls: '残渣', fx: 'seal', tags: ['反现实', '残渣'],
    sigil: '末', hue: '#c8a04e',
    line: '「扫不干净的那种东西。」',
    skills: [
      foeAtk('foe-dregs-wear', '残渣 · 磨蚀', '蹭上来的一下，不重，但一直在。', '破坏力', 0.9,
        '「——」蹭上来的一下不重。难办的是它一直在。'),
      {
        id: 'foe-dregs-regather', name: '再聚拢', kind: '战技',
        desc: '被打散的部分重新聚回来：它给自己回一口气，并架起一重减伤。',
        cost: 3, power: 0, axis: '意志力', target: 'self', cd: 3,
        effect: { heal: 0.5, shield: 0.35 }, turns: 2,
      },
      {
        id: 'foe-dregs-wear-down', name: '磨蚀 · 积', kind: '战技',
        desc: '黏上来的东西越积越厚：一名我方被磨软，打不出原来的分量。',
        cost: 3, power: 0.5, axis: '破坏力', target: 'one', cd: 3,
        effect: { frail: 0.3 }, turns: 3,
      },
      {
        id: 'foe-dregs-crush', name: '高密度 · 压覆', kind: '战技',
        desc: '密度堆到一定程度就会压下来：全场受伤并减速。',
        cost: 4, power: 1.4, axis: '反现实亲和', target: 'all', cd: 3,
        effect: { slow: 0.3 }, turns: 2,
      },
    ],
  },
  {
    match: /低语/,
    name: '低语聚合体', cls: '低语', fx: 'seal', tags: ['反现实', '低语', '残渣'],
    sigil: '语', hue: '#3f9c86',
    line: '「很多人同时在你耳朵里说话，但你听得清每一句。」',
    skills: [
      foeAtk('foe-whisper-din', '低语 · 灌耳', '把杂音直接倒进脑子里。', '反现实亲和', 1,
        '「——」几十句话同时钻进同一只耳朵。'),
      {
        id: 'foe-whisper-chorus', name: '杂音 · 共鸣', kind: '战技',
        desc: '全场一起响：我方全体充能变慢，且更容易被听见（易伤）。',
        cost: 4, power: 0.8, axis: '反现实亲和', target: 'all', cd: 3,
        effect: { slow: 0.3, mark: 0.25 }, turns: 3,
      },
      {
        id: 'foe-whisper-mute', name: '杂音 · 封口', kind: '战技',
        desc: '把话从你嘴里拿走：沉默一名我方，这段时间他只剩普攻。',
        cost: 3, power: 0, axis: '反现实亲和', target: 'one', cd: 3,
        effect: { silence: true }, turns: 2,
      },
      {
        id: 'foe-whisper-refold', name: '再聚合 · 齐声', kind: '战技',
        desc: '所有低语合到一处喊出来：全场重击。',
        cost: 4, power: 1.6, axis: '反现实亲和', target: 'all', cd: 4,
      },
    ],
  },
  {
    match: /龙花|异界/,
    name: '异界龙花', cls: '异界龙花', fx: 'slash', tags: ['反现实', '异界', '龙花'],
    sigil: '龙', hue: '#c86a9a',
    line: '「异界开了口，从里面开出来的是花。」',
    skills: [
      foeAtk('foe-ryuka-bloom', '龙花 · 绽', '花瓣边缘是割人的。', '破坏力', 1.05,
        '「——」花瓣张开的那一下，边缘是割人的。'),
      {
        id: 'foe-ryuka-cut', name: '花瓣 · 割伤', kind: '战技',
        desc: '被花瓣边缘带过的地方一直在流血：每拍掉一截生命，不治就一路流下去。',
        cost: 3, power: 0.6, axis: '破坏力', target: 'one', cd: 3,
        effect: { bleed: 0.06 }, turns: 3,
      },
      {
        id: 'foe-ryuka-vine', name: '异界 · 蔓生', kind: '战技',
        desc: '异界的藤从地面铺开：全场受伤，并被缠住慢下来。',
        cost: 4, power: 1.3, axis: '反现实亲和', target: 'all', cd: 3,
        effect: { slow: 0.35 }, turns: 2,
      },
      {
        id: 'foe-ryuka-scale', name: '龙鳞 · 硬质化', kind: '战技',
        desc: '花瓣收拢成龙鳞的硬度：大幅减伤，并回一口气。',
        cost: 3, power: 0, axis: '物理抗性', target: 'self', cd: 4,
        effect: { shield: 0.5, heal: 0.3 }, turns: 3,
      },
    ],
  },
  {
    match: /未分类|观测记录/,
    name: '未分类观测体', cls: '未分类', fx: 'noise', tags: ['反现实', '未分类'],
    sigil: '未', hue: '#8a8f9c',
    line: '「图鉴上没有它。它也没有等你登记。」',
    skills: [
      foeAtk('foe-unk-touch', '记录外 · 触碰', '没被登记过的一次接触。', '反现实亲和', 1,
        '「——」它碰了你一下。图鉴上仍然没有它。'),
      {
        id: 'foe-unk-warp', name: '未分类 · 扭曲', kind: '战技',
        desc: '把观测到的事实扭一下：全场受伤，行动条一并被推后。',
        cost: 4, power: 1.4, axis: '反现实亲和', target: 'all', cd: 3,
        effect: { pushBack: 0.3, mark: 0.2 }, turns: 2,
      },
      {
        id: 'foe-unk-paradox', name: '观测悖论', kind: '战技',
        desc: '「它被观测到」这件事本身就是它的力量：自抬充能，并抹掉自己身上的负面。',
        cost: 3, power: 0, axis: '意志力', target: 'self', cd: 4,
        effect: { spdUp: 0.5, cleanse: true }, turns: 3,
      },
    ],
  },
]

/**
 * 各型敌体的**终结技能**（大招）。按档案名索引，只在 boss 级任务配发。
 * 名字与语气一律取该型在原文里的最高光那一手，不另立设定。
 */
const FOE_ULT: Record<string, NonNullable<FoeProfile['ult']>> = {
  漆黑的影: {
    name: '终末降临 · 黑金的黄昏', desc: '它把这一带的现实整体压低：全场重创，行动条被推后，全员开始流血。',
    power: 2.6, axis: '反现实亲和', target: 'all',
    line: '「——看好了。这就是终末的样子。」',
    effect: { pushBack: 0.45, mark: 0.25, bleed: 0.05 }, turns: 3,
  },
  异端显形: {
    name: '异端审问 · 万目', desc: '无数只眼睛同时睁开：单体审判，无视减伤与闪避。',
    power: 3.2, axis: '反现实亲和', target: 'one',
    line: '「它没有脸 —— 可它把你看完了。」', effect: { pierce: true, mark: 0.3 }, turns: 2,
  },
  反现实制成品: {
    name: '灵魂蓄积器TM · 全功率', desc: '装置开到顶：全场抽离，行动条一并被抹掉。',
    power: 2.4, axis: '反现实亲和', target: 'all',
    line: '「——抽离进度：百分之一百。」', effect: { clearBar: true, pierce: true }, turns: 2,
  },
  反现实残渣: {
    name: '残余再聚拢 · 结晶', desc: '碎屑在同一瞬间重新长成一样东西：全场重创。',
    power: 2.2, axis: '反现实亲和', target: 'all',
    line: '「散了一地的东西，又自己站起来了。」', effect: { mark: 0.3 }, turns: 3,
  },
  低语聚合体: {
    name: '万声齐鸣', desc: '所有低语同时开口：全场受创，充能一并被拖慢。',
    power: 2.3, axis: '反现实亲和', target: 'all',
    line: '「你听见的每一句，都是它说的。」', effect: { slow: 0.4, mark: 0.25 }, turns: 3,
  },
  异界龙花: {
    name: '异界龙花 · 满开', desc: '花在同一瞬开满整片地：全场斩击，护罩被一并抹去。',
    power: 2.5, axis: '破坏力', target: 'all',
    line: '「开花的动静，比雷还大。」', effect: { pierce: true }, turns: 2,
  },
  未分类观测体: {
    name: '观测终止 · 悖论坍缩', desc: '它把「自己被观测到」这件事一并了结：全场受到重创，它自己身上的不利也随之消去。',
    power: 2.4, axis: '意志力', target: 'all',
    line: '「记录到这里为止。」', effect: { cleanse: true, mark: 0.25 }, turns: 3,
  },
}

/** 兜底：性质对不上任何型别时，按「未分类观测体」处理 */
const FALLBACK_PROFILE = ENEMY_PROFILE[ENEMY_PROFILE.length - 1]

/**
 * 破绽：每一型反现实实体「怕哪条轴」。
 * ------------------------------------------------------------
 * 反现实实体的难缠不该只写成血厚 —— 血厚只是「多打几下」，
 * 而它该是「打不穿」：身上挂着一层护盾，只有**对上这条轴**的攻击才削得动。
 * 削穿之后它停一拍、且这一拍里挨打加成（见 engine 的破绽三段）。
 *
 * 这么定是为了让五轴各自有活干：从前除了破坏力，另外四条轴只影响
 * 充能、减伤、克制系数这些「背后的数」；有了破绽，「它怕什么」就成了
 * 一件要读、要记、要带对的人上场的事 —— 也正好是委员会的本职动作（观测）。
 *
 * 轴照型别本身的质地取，不掷骰子 —— 同一型每一场都一样，
 * 这样玩家才学得会，balance.mjs 也才复现得了。
 */
const GUARD_AXIS: Record<string, AxisKey> = {
  漆黑的影: '意志力',       // 魔王之影压的是人心：撑住它的不是拳头，是不肯低头
  异端显形: '反现实亲和',   // 不成形的东西，得用同一条轴去够它
  反现实制成品: '破坏力',   // 图纸造得再精，也是被砸坏的那一类
  反现实残渣: '意志力',     // 磨人的不是痛，是「它一直在」—— 拼的是谁先烦
  低语聚合体: '意志力',     // 万声齐鸣：只要还听得见自己那一句，就散不了
  异界龙花: '破坏力',       // 花开花落是物理的事，斩下去就断
  未分类观测体: '反现实亲和', // 观测体本身是「被看见」才成立的，那就用亲和对上它
}

/* 同型多只时的排行用字。要够长：一场仗最多 6 只（TUNING.enemyCap），
   初始最多 3 只，所以召唤物会排在丁之后 —— 只写到丁的话，后面几只全叫「丁」。 */
const SUFFIX = ['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛']

/**
 * 召唤 · 成形体诱出：首领与精英那一档才带的一手。
 * 它自己不造成伤害（power 0）—— 出手权换一个站场的人，这是它全部的意义。
 * 冷却走「自身出手次数」（见 engine 的 beginAction），所以首领大致是
 * 打几手、喊一个，而不是每一手都在喊。
 */
const SUMMON_MOVE: FoeSkill = {
  id: 'foe-summon', name: '召唤 · 成形体诱出', kind: '战技',
  desc: '不朝谁动手：把旁边那一片还没成形的东西喊起来，场上多一个。',
  cost: 2, power: 0, axis: '反现实亲和', target: 'self', cd: 5,
  line: '「——」它没看谁。它只是把旁边的什么喊醒了。',
  summon: true,
}

/**
 * 按任务阶段生成敌阵（阶段越高，数量与数值越强）。
 * 再按**该地 R 值**加一层：偏离正常区间越远，实体越凝实 ——
 * 只抬血量与「反现实亲和」，不动攻击与充能（理由见 rvalue.ts 文件头）。
 *
 * 再再按**时期**加一层（`progress`）——
 * 这一层是复核跑出来的，不是设计时想到的：在此之前敌方只认任务阶段，
 * 与小队推进到哪一卷毫无关系。而小队是会长的（言万叶的五轴整块按时期换页，
 * 卷末那几段的出力是开局的五倍多）。两边一错开，同一个危险度的含义
 * 就随着读到的卷数一路贬值：时期 0.15 时危险度 9/10 胜率 42%/38%（打不过），
 * 时期 0.90 时危险度 5/6/7/8 胜率 100%/100%/100%/99%（没得打）。
 * 一套数值在不同时期指向完全不同的难度，那它就不算一套数值。
 *
 * 所以实体也随现实变薄而凝实：越往后，同样一档危险度站上来的东西越硬。
 * 增益只给血量与破坏力 —— 充能不给，免得快起来的是「出手次数」，
 * 那一条已经在血量的马拉松里被算过一遍了（见 tuning 的 enemyAtkPerStage）。
 */
export function enemiesOf(m: Mission, progress = 0, target?: FoeTarget): Combatant[] {
  /* 现场生成的一阵是「一首领 + 两随从」：低危险度只让首领上场，
     危险度到 5 才把两名随从一起摆出来 —— 整阵一起上会把低阶战斗抬成三倍难度。
     没有生成结果（平衡脚本 / 旧入口）时沿用旧口径。 */
  const count = m.stage >= 5 ? (target?.pack?.length ?? 3) : 1
  const seed: FoeSeed = {
    missionId: m.id, nature: m.nature, place: m.place, stage: m.stage, progress,
    // 只站一只的时候不挂「甲」—— 甲乙丙丁是拿来分彼此的，只有一只就没得分
    solo: count === 1,
  }
  const out: Combatant[] = []
  for (let i = 0; i < count; i++) {
    /* 现场生成的一组（见 lib/battle/enemygen）优先：挑中的那一位当首领，
       其余两位当同行者；没挑（平衡脚本 / 旧入口）就照旧读任务挂的 bossId。
       bossId 现在只留档，作战屏不再按它点名。 */
    const named = target?.pack?.[i]
      ? packBossOf(target, i)
      : i === 0
        ? (target ? targetBossOf(target) : namedBossOf(m.bossId))
        : undefined
    // 有 named 时：第 0 位站首领档，同行者站精英档（现场生成的一组也走这条）。
    // 没有 named 时：头一名先按精英算，危险度到 bossTierStage 再升格为首领。
    // 一支小队清完一整场却没碰上一个像样的东西，那不算作战，只算打扫。
    // 危险度那道线**不是** ultStage（那管的是终结技能，见 tuning 的 bossTierStage）。
    const tier: Combatant['tier'] = named
      ? (i === 0 ? 'boss' : 'elite')
      : i > 0
        ? undefined
        : m.stage >= TUNING.bossTierStage ? 'boss' : 'elite'
    out.push(buildFoe(seed, i, tier, named))
  }
  return out
}

/**
 * 造一只敌体。`enemiesOf` 与 `minionOf`（召唤）共用这一份 ——
 * 召唤物不能是另写一套的「影子数值」：同一场里站着的两种东西若各按各的口径缩放，
 * 血量、护盾、体力、R 值、时期增幅就会悄悄分成两套，迟早对不上。
 */
interface FoeSeed {
  /** 原始任务 id（拼进敌体 id：同一场里所有敌体同源） */
  missionId: string
  /** 这一场的敌方性质 —— 召唤物得跟同场的是同一种东西 */
  nature: string
  place: string
  stage: number
  progress: number
  /** 单只上场的型别：名字不挂甲乙丙丁 */
  solo: boolean
  /** 召唤物：半成形（成形体诱出喊起来的东西还没站稳），血量与出力打折 */
  half?: boolean
}

function buildFoe(seed: FoeSeed, i: number, tier: Combatant['tier'], named?: NamedBoss): Combatant {
  const { nature, stage, solo } = seed
  const prof = ENEMY_PROFILE.find((p) => p.match.test(nature)) ?? FALLBACK_PROFILE
  const r = rOfPlace(seed.place, stage)
  const rf = rFactor(r.r)
  // 时期增幅：开局 ×1，卷末 ×(1 + enemyProgressGain)
  const pf = 1 + Math.max(0, Math.min(1, seed.progress)) * TUNING.enemyProgressGain
  // 半成形的那一档：血量与出力各打一个折（来由见 TUNING.summonHpMul）
  const halfHp = seed.half ? TUNING.summonHpMul : 1
  const halfAtk = seed.half ? TUNING.summonAtkMul : 1
  {
    // 首领与精英各走各的倍数：只写 elite 那一支的话，升格成首领反而掉回 ×1
    // 首领的血倍数分两档：危险度到顶（≥ ultStage）那一档才是 bossHpMul，
    // 6~7 的首领按 bossHpMulMid 站（来由见 tuning 那一格的头注 —— 线性血曲线
    // 在两档之间涨不出要的那一跳，跳只能落在倍数上）。
    const bossHp = stage >= TUNING.ultStage ? TUNING.bossHpMul : TUNING.bossHpMulMid
    const hpMul = (tier === 'boss' ? bossHp : tier === 'elite' ? TUNING.eliteHpMul : 1) * halfHp
    const atkMul = (tier === 'boss' ? TUNING.bossAtkMul : tier === 'elite' ? TUNING.eliteAtkMul : 1) * halfAtk
    const willMul = tier === 'boss' ? TUNING.bossWillMul : tier === 'elite' ? TUNING.eliteWillMul : 1
    /* 一位有名有姓的对手，血量按**哪一档**算？
       一般是这一场的危险度（任务的阶段）。但图鉴实体自带一个数 ——
       图鉴上登记的 Stage 就是委员会给它评的危险度，与任务阶段同一根标尺。
       所以它写了自己的那个数时按它自己的算：同一只实体，在主线那一场
       （阶段按时间线位置推出来的）与在现场撞上（阶段由现场定）该是一样厚，
       不能因为这次撞见它的地方排得靠前，就把 Stage10『终焉』的星鲸削成半只。 */
    const hpStage = named?.codexStage ?? stage
    const hpMax = named
      // 有名有姓的那位按自己的档案读数站场：血量走同一套曲线，
      // 但再乘一次他自己的 hpMul —— RANK6 与 RANK47 不该一样硬。
      // 指名首领**不吃时期增幅**：他是档案里的人，读数就该跟档案页一致，
      // 不能因为玩家多读了一卷，同一个人在档案上还是那个数、打起来却更厚。
      ? Math.round((TUNING.enemyHpBase + hpStage * TUNING.enemyHpPerStage)
        * rf.mul * TUNING.bossHpMul * named.hpMul)
      : Math.round((TUNING.enemyHpBase + stage * TUNING.enemyHpPerStage) * rf.mul * hpMul * pf)
    const rawAxes: AxisSheet = named
      // 五轴照档案：与档案页读的是同一组数（roster 的 SIDE_AXIS 口径）
      ? {
        破坏力: named.axes?.[0] ?? SIDE_AXIS[named.id]?.[0] ?? 0,
        敏捷度: named.axes?.[1] ?? SIDE_AXIS[named.id]?.[1] ?? 0,
        物理抗性: named.axes?.[2] ?? SIDE_AXIS[named.id]?.[2] ?? 0,
        反现实亲和: named.axes?.[3] ?? SIDE_AXIS[named.id]?.[3] ?? 0,
        意志力: named.axes?.[4] ?? SIDE_AXIS[named.id]?.[4] ?? 0,
      }
      // 五轴一律从 tuning 的 enemyAxesAt 取（只此一处算法）。
      // 从前这一段是就地算的，反现实亲和还写死了一个 4 —— 于是「五轴可调」
      // 只在四条上成立，且图鉴实体另算一份就必然与这里对不上。
      : enemyAxesAt(stage, { atkMul, willMul, progressMul: pf, rMul: rf.mul })
    // 面板尺：与 axisSheetOf 同一个出口口径 —— **敌我同乘**（见 tuning 的 AXIS_SCALE）。
    // 放在这里、而不是放在 enemyAxesAt 里，是为了让 endfoes / bosses 的字面轴表
    // 与 SIDE_AXIS 保持同一把尺：全部写评定尺，放大只发生在造人这一步。
    const axes = scaleAxes(rawAxes)
    const tag = tier === 'boss' ? '首领' : tier === 'elite' ? '精英' : ''
    const ename = named
      ? named.name
      : !solo
        ? `${prof.name} ${SUFFIX[i]}${tag ? ` · ${tag}` : ''}`
        : tag ? `${prof.name} · ${tag}` : prof.name
    // 敌方节拍随其意志力走：意志越硬，这一场能出的手越多（与角色同一口径）
    const tempoMax = chTempoMax(axes.意志力)
    /* 破绽：型别定轴、档位定点数。
       指名首领**只认自己写的那一份** —— 不能回退到型别那张表：
       天空竞技祭那几位是同行、是弹痕持有者，不是「打不穿的反现实实体」，
       给他们糊一层护盾等于替他们新造了机制（bosses.ts 的规矩：
       每一个名字、每一句台词、每一手机制都得有原文依据）。
       所以 named 在场时，没写 guardAxis 就是没有破绽。 */
    /* 机制包（BOSS_MOVES）与终结技能这两样**只按危险度配发**，不跟档位走 ——
       见 tuning 的 ultStage 与下面 BOSS_MOVES 的头注（「只有危险度到顶的那几只」）。
       tier 管的是「站在最前面的是谁、倍数按哪一档」，不含「带不带那套机构级手段」：
       6~7 定回首领档之后，这一行就是「8 起才有大招」这句话唯一的落点。 */
    const topDanger = tier === 'boss' && stage >= TUNING.ultStage
    const guardAxis = named ? named.guardAxis : GUARD_AXIS[prof.name]
    const guardPts = !guardAxis ? 0
      : named?.guardPts
        ?? (tier === 'boss' ? TUNING.guardBoss : tier === 'elite' ? TUNING.guardElite : TUNING.guardMinion)
    return {
      id: `foe-${seed.missionId}-${i}`,
      side: 'enemy',
      name: ename,
      sigil: named?.sigil ?? prof.sigil,
      hue: named?.hue ?? prof.hue,
      cls: named?.cls ?? prof.cls,
      /* 职能：**有档案的那几位**带着自己那一份（`NamedBoss.duty`，见 bosses.ts），
         其余（杂兵 / 图鉴实体）挂「主音」这个占位。
         下面 `crit` 那两行认的是「档案上写没写 duty」，不是这个字段落在了什么值上 ——
         所以这个占位不会给杂兵换来任何东西（`dutyOf` 自己的兜底另算，见那一行）。 */
      duty: named?.duty ?? '主音',
      trait: named?.trait ?? nature,
      ...(named?.look ? { look: named.look } : {}),
      ...(named?.weak ? { weak: named.weak } : {}),
      ...(named?.from ? { from: named.from } : {}),
      tier,
      // 认人用：场上的 id 只有位次，认不出档案里是谁（见 Combatant.namedId）
      namedId: named?.anonymous ? undefined : named?.id,
      hp: hpMax,
      hpMax,
      axes,
      passive: named?.passive,
      skills: named ? [
        // 指名首领：整套手都是他自己的（含兼任终结技能的到达点）。
        // 不挂通用机制包，也不挂「未分类观测体」的那记大招 ——
        // 他是谁，就该拿谁的招式打。
        ...named.skills,
      ] : [
        ...prof.skills.map((k) => ({
          id: k.id, name: k.name, kind: k.kind, desc: k.desc,
          cost: k.cost, power: k.power, axis: k.axis, fx: prof.fx,
          // 每一手都带自己的话：普攻也算一手，缺省才退回该型那一句
          line: k.line ?? prof.line,
          target: k.target, effect: k.effect, turns: k.turns, rounds: k.rounds,
          cd: k.cd ?? 0,
        } satisfies SkillSpec)),
        // boss 级的机制包：只有「危险度到顶」的那几只才配这套（见 BOSS_MOVES）——
        // 判的是危险度，不是头上那一档：6~7 的首领照样是正经对手，只是还没到机构级。
        ...(topDanger
          ? BOSS_MOVES.map((k) => ({
              id: k.id, name: k.name, kind: k.kind, desc: k.desc,
              cost: k.cost, power: k.power, axis: k.axis, fx: prof.fx,
              line: k.line ?? prof.line, target: k.target, effect: k.effect, turns: k.turns,
              rounds: k.rounds, cd: k.cd ?? 0, echo: k.echo,
            } satisfies SkillSpec))
          : []),
        /* 召唤：首领与精英都带这一手（危险度底下的小兵不带 —— 见 SUMMON_MOVE）。
           注意排在这儿而不是型别技能表里：`enemyAct` 挑「重手」时取的是
           skills 里**第一手** kind === '战技' 的，召唤排到后面去，
           它才不会把首领的常规重手顶掉。
           指名首领也不带：那几位是同行、是弹痕持有者，不是「从这片现实里拆出人来」
           的东西 —— 他们的每一手机制都得有原文依据，不替他们新造（bosses.ts 的规矩）。 */
        ...(tier === 'boss' || tier === 'elite'
          ? [{
              id: SUMMON_MOVE.id, name: SUMMON_MOVE.name, kind: SUMMON_MOVE.kind,
              desc: SUMMON_MOVE.desc, cost: SUMMON_MOVE.cost, power: SUMMON_MOVE.power,
              axis: SUMMON_MOVE.axis, fx: prof.fx, line: SUMMON_MOVE.line ?? prof.line,
              target: SUMMON_MOVE.target, cd: SUMMON_MOVE.cd ?? 0,
              summon: true,
            } satisfies SkillSpec]
          : []),
        // boss 级的终结技能：不占常规出手，蓄满自己放（见 engine 的咏唱三段）
        ...(topDanger
          ? [{
              id: 'foe-ult',
              name: (FOE_ULT[prof.name] ?? FOE_ULT.未分类观测体).name,
              kind: '战技' as const,
              desc: (FOE_ULT[prof.name] ?? FOE_ULT.未分类观测体).desc,
              cost: 0,
              power: (FOE_ULT[prof.name] ?? FOE_ULT.未分类观测体).power,
              axis: (FOE_ULT[prof.name] ?? FOE_ULT.未分类观测体).axis,
              fx: prof.fx,
              line: (FOE_ULT[prof.name] ?? FOE_ULT.未分类观测体).line,
              target: (FOE_ULT[prof.name] ?? FOE_ULT.未分类观测体).target,
              effect: (FOE_ULT[prof.name] ?? FOE_ULT.未分类观测体).effect,
              turns: (FOE_ULT[prof.name] ?? FOE_ULT.未分类观测体).turns,
              rounds: (FOE_ULT[prof.name] ?? FOE_ULT.未分类观测体).rounds,
              cd: 0,
              ult: TUNING.ultCharge,
              ultBreak: TUNING.ultBreak,
            } satisfies SkillSpec]
          : []),
      ],
      fx: named?.skills[0]?.fx ?? prof.fx,
      rated: true,
      bar: 0,
      spd: speedOf(axes),
      evade: 0,
      /* 暴击：敌我也暴击（同一套骨架）。
         有档案、且**档案上明写了职能**的那几位拿自己那一份（critOf / critMulOf）；
         杂兵与图鉴实体仍拿常数项。判的条件是「有没有 `duty`」而不是「`dutyOf` 兜出什么」——
         `dutyOf(undefined)` 会兜到主音，照那个兜底写等于给整个敌阵白送 6% 暴击（见 A7 对照）。 */
      crit: named?.duty ? critOf(named.duty) : TUNING.critBase,
      critMul: named?.duty ? critMulOf(named.duty) : TUNING.critMul,
      buffs: [],
      shield: 0,
      taunt: 0,
      // 防御姿态：同上（敌方也架盾 —— 敌我同一套骨架）
      stance: false,
      stanceBroken: false,
      down: false,
      endured: 0,
      gone: 0,
      /* 破绽：反现实实体身上那层「只有对上这条轴才削得动」的护盾。
         轴由型别定（见 GUARD_AXIS），点数按档位给：小兵一层、精英三层、首领五层 ——
         越像样的对手，越值得先读懂它怕什么。指名首领可以自带自己那份。 */
      guardPts: guardPts,
      guardMax: guardPts,
      guardAxis: guardAxis,
      broken: 0,
      guardMend: 0,
      noHealRounds: 0,
      ward: 0,
      charge: 0,
      morph: null,
      startUsed: 0,
      unsealedAt: 0,
      tempo: tempoMax,
      tempoMax,
      startNeed: 0,
      stack: 0,
    chant: {},
      cds: {},
      scar: false,
      gearAtk: 0,
      gearSpd: 0,
      gearBasic: 0,
      tags: prof.tags,
      note: rf.out
        ? `${nature} · ${r.known ? '' : '推算 '}R ${r.r.toFixed(3)}`
        : nature,
    }
  }
}

/**
 * 场中召唤出来的那一只（见 engine 的 summonFoe）。
 *
 * 与 `enemiesOf` 共用 `buildFoe`，所以它跟场上其余敌体走的是**同一套**口径：
 * 同一个型别、同一个地点的 R 值、同一个时期增幅、同样的护盾轴与体力换算。
 * 两处唯一的差别是名字与档位 ——
 *   · 它是小兵档（`tier` 留空）：首领喊来的不会是第二个首领，
 *     不然「首领」这个头衔就成了可以复制的量词；
 *   · 它是**半成形**的（`half`）：成形体诱出喊起来的东西还没站稳，
 *     血量与出力各打一个折（见 TUNING.summonHpMul）。
 *
 * `slot` 决定它叫「戊」还是「己」：接着场上已有的往下排，免得同一场里两个「丙」。
 */
export function minionOf(a: {
  missionId: string
  nature: string
  place: string
  stage: number
  progress: number
  /**
   * 它在这一场敌体里的排位 —— 就是召唤那一刻的 `s.enemies.length`。
   * 一个数同时管两件事：id 的后缀、以及甲乙丙丁排到第几个。
   * 之所以直接拿长度当排位，是因为 s.enemies 只增不减（倒下的也留着），
   * 长度天然就是「这一场站过多少东西」，不会重号。
   */
  slot: number
}): Combatant {
  return buildFoe(
    {
      missionId: a.missionId, nature: a.nature, place: a.place, stage: a.stage,
      progress: a.progress,
      // 召唤物一定带排行字：场上本来就还有别的东西，甲乙丙丁正是拿来分它们的
      solo: false,
      half: true,
    },
    a.slot,
    undefined,
    undefined,
  )
}

/**
 * 敌阵的三列站位：**头目档站正中，其余分列两翼**。
 *
 * 早先的做法是「编个先后序、排成一行」，中位落在「第 ⌊(n-1)/2⌋ 格」上。
 * 两处都站不住：一发召唤把人从 3 只推到 4 只，中位就跟着挪一格，
 * 首领当场往边上滑；窄屏一行铺不下就折行，而战场是 `overflow: hidden`，
 * 折下去的那几张被裁掉半截 —— **看得见一点、却点不中**
 * （挑目标点的是卡本体，被裁掉的一半不在可命中区里，按了没反应）。
 *
 * 所以改由**三列**定死：两翼各自贴向中列（左翼右对齐、右翼左对齐），
 * 中列便永远在正中，与场上有几只无关；翼上的卡随宽度自己收窄，
 * 不再折行。中列优先取**此刻还站着的**头目档 —— 第二阶段的首领是顶上来的
 * 一位（见 `nextBossOf`），排位在阵尾，照 `arr[0]` 摆会把一具尸首供在正中。
 *
 * 两翼按原位分列（头目前面的去左翼、后面的去右翼），多出来的一只从外侧
 * 匀到少的那边，两翼张角尽量对称。只动显示，`st.enemies` 本身不动：
 * 引擎、存档、战报全按 id 找，谁站哪一格与规则无关。
 *
 * 中列依次退让：**还站着的头目档 → 还站着的任意一个 → 任意一个头目档 → 头一名**。
 * 中间那两级是给「头目倒了、杂兵还在」留的 —— 那种时候正中摆一具尸首
 * （`tier` 还在，`down` 已是 true）比空着更糟：两翼会在它两边对着站，
 * 看着像被围，其实是中间没人了。
 */
export function enemyFormation<T extends { down?: boolean; tier?: string }>(
  arr: readonly T[],
): { left: T[]; mid: T | null; right: T[] } {
  if (!arr.length) return { left: [], mid: null, right: [] }
  let k = arr.findIndex((c) => !c.down && !!c.tier)
  if (k < 0) k = arr.findIndex((c) => !c.down)
  if (k < 0) k = arr.findIndex((c) => !!c.tier)
  if (k < 0) k = 0
  const left = arr.slice(0, k)
  const right = arr.slice(k + 1)
  /*
    匀平：两翼差超过一只，就从多的一侧挪一只到少的一侧。

    挪的恒是**离中列最远的那一个**（左翼取头、右翼取尾），落到另一侧的**最远端**
    —— 于是「离中列越近、排位越靠前」这条读法两翼都成立：
    `[...right, ...left]` 拼出来永远等于原阵去掉中列那一位。
    召唤物是带排行字的（甲乙丙丁，见 minionOf），排位一乱就分不清谁是谁了；
    按这条挪，两边各自内部保序，只是整体绕中列摆成雁形。
  */
  while (left.length - right.length > 1) right.push(left.shift() as T)
  while (right.length - left.length > 1) left.unshift(right.pop() as T)
  return { left, mid: arr[k] as T, right }
}

/**
 * 第二阶段 —— 第一阶段清空的那一拍顶上来的那一位（见 engine 的 phaseTwo）。
 *
 * 走的是 `buildFoe` 与 `enemiesOf` 同一条路，所以「第二阶段」不是另造一套数值：
 * 五轴、技能、破绽、护盾全是他自己那份档案，血量走同一套曲线再乘他自己那个 hpMul。
 * 唯一的差别是**出场时机** —— 他不是这一场开局站在那儿的，是打到一半来的。
 *
 * `slot` 取顶上来的那一刻 s.enemies 的长度：id 要接着往下排，
 * 不能与第一阶段那位撞号（撞了 find 会认到已经倒下的那一个身上）。
 */
export function nextBossOf(a: {
  missionId: string
  nature: string
  place: string
  stage: number
  progress: number
  slot: number
  /** 顶上来的那一位的档案 id（bosses.ts 那一栏） */
  id: string
}): Combatant | undefined {
  const named = namedBossOf(a.id)
  if (!named) return undefined
  return buildFoe(
    {
      missionId: a.missionId, nature: a.nature, place: a.place, stage: a.stage,
      progress: a.progress,
      solo: true,
    },
    a.slot,
    'boss',
    named,
  )
}

/**
 * 「他是被唤上来的那一个」这枚标记。
 *
 * 两处认它，且只认它：
 *   · 引擎数队伍时 —— 本体喊到名单第几个了、场上还有几位同行者；
 *   · 收场那一段 —— 本体倒了，军团跟着散（见 engine 的 checkEnd）。
 * 用标记而不是用 id 前缀去认：前缀是防重名的（他可能与编队里的本人同场），
 * 标记说的是「这个敌体的来路」。两件事，两个记号。
 */
export const RIVAL_TAG = '异次元'

/**
 * 同行者的 id 前缀。**后面原样接档案 id**（`rival-reiya`）——
 * 前缀只是把「对面这一位」与我方编队里同名的那一位分开（引擎的 find 先我方后敌方，
 * 同 id 会认错人），档案 id 得留着，不然认不出这一位档案里是谁。
 *
 * 导出给 `banter`：那边要拿它把「对面这一位」还原成「档案里是谁」，
 * 台词池认的是人、不是他站在哪一边（见 banter 头注）。
 */
export const RIVAL_PREFIX = 'rival-'

/**
 * 这一位是不是「被唤上来的同行者」；是的话，档案里是谁。
 * 认的是前缀本身，不是「前缀 + 谁」—— 名单读的是 bosses.ts 的那一栏，
 * 引擎不该把某几个名字抄第二遍。
 */
export function rivalArchiveIdOf(c: Combatant): string | null {
  return c.side === 'enemy' && c.id.startsWith(RIVAL_PREFIX)
    ? c.id.slice(RIVAL_PREFIX.length)
    : null
}

/**
 * 异次元的同行者 —— 面具心叶从另一侧唤出来的卡乌斯学院学生（见 engine 的 summonFoe）。
 *
 * 与召唤杂兵的分工，一句话：**杂兵是空壳，这一支是人**。
 *   · 杂兵是这片现实里现推的半成形体，随便什么首领与精英都喊得动；
 *   · 这一支是档案角色 —— 五轴、技能表、被动、弹痕全部走 combatantOf 那一份，
 *     一个字不改。所以「技能能力都相同」不是形容词：场上那位奈奈抡的确实是
 *     「大麻烦」，蕾雅锯下去的确实是「热沃当的少女」。
 *
 * 只有两处必须改：
 *   · **id 加前缀**。他可能与玩家编队里的同一个人同场（卡乌斯学院就那五个人，
 *     名单上写得出名字），而引擎的 find 是先我方后敌方的 —— 同 id 会认错人。
 *     前缀之后**原样保留档案 id**（`rival-reiya`），所以引擎还能从 id 认出
 *     「这一位档案里是谁」—— 对面那一记连携就是靠这个认人的
 *     （见 rivalArchiveIdOf 与 engine 的 fireRivalLink）。
 *   · **身板改走敌方曲线**。他是站到对面来的对手，我方那条曲线（190~280）
 *     在这儿等于一掌一个。技能照搬、身板另算，这才是「同一个人站在对面」。
 *
 * 破绽不挂：他们是人，不是「打不穿的反现实实体」—— 与指名首领同一条规矩。
 */
export function rivalOf(a: {
  /** 档案 id（roster / sidecast / 档案页同一套键） */
  id: string
  progress: number
  stage: number
  place: string
}): Combatant {
  const base = combatantOf(a.id, a.progress, 0)
  // 与同场杂兵同一套缩放：地点 R 值 × 时期增幅（见 buildFoe）
  const rf = rFactor(rOfPlace(a.place, a.stage).r)
  const pf = 1 + clamp01(a.progress) * TUNING.enemyProgressGain
  const hpMax = Math.round(
    (TUNING.enemyHpBase + a.stage * TUNING.enemyHpPerStage) * rf.mul * pf,
  )
  return {
    ...base,
    // 前缀 + 原样的档案 id：前缀防重名，后缀让人认得出他是谁
    id: `${RIVAL_PREFIX}${a.id}`,
    side: 'enemy',
    name: `${base.name} · 异次元`,
    // 小兵档：首领喊来的不会是第二个首领，来的是一位同行者
    tier: undefined,
    hp: hpMax,
    hpMax,
    bar: 0,
    buffs: [],
    taunt: 0,
    down: false,
    gone: 0,
    guardPts: 0,
    guardMax: 0,
    guardAxis: undefined,
    broken: 0,
    guardMend: 0,
    noHealRounds: 0,
    ward: 0,
    charge: 0,
    morph: null,
    chant: {},
    cds: {},
    /* 认得出「他是被唤来的」那枚标记 —— 连携那一手只认这个标记
       （见 engine 的 fireRivalLink）。不带标记的敌体是这一场的原住民，
       不会替异次元来的人接招。
       这里**整份换掉**、而不是往 base.tags 后面追加：base 那一份写的是
       `['委员会']` —— 那是他在自己那一侧的身份。站到对面来的这一位不是委员，
       顶着那个标签还会被 pickTarget 当成「机械 / 魔王」一类的敌体挑目标
       （见 engine 的 pickTarget），那是替另一个人写的打法。 */
    tags: [RIVAL_TAG],
    note: '异次元 · 被唤出',
  }
}
