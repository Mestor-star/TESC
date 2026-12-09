/* ============================================================
   敌体 · 现场生成
   ------------------------------------------------------------
    敌人按这一场的**设定现场**生成：一名首领加两名随从，三种不同职能。
    低危险度只首领上场，随从到危险度 5 才同场 —— 整阵一起上会把低阶
    战斗抬成三倍难度（见 derive 的 enemiesOf）。

    有任务种子（Mission.bossId / foeSeeds）时，首领不再现编：从目标池与
    图鉴里取出这一场真正的具名对手，名字、五轴、血量与技能都走档案；
    两趟模型只写两名随从。没有种子时，首领才从这一场的灾害里长出来。

   两趟生成，各管一头：
      · 第一趟看设定、同源图鉴与参考敌体，写三名敌体的名字、定位、形态、来由与破法；
      · 第二趟按同一份设定与三种职能，写三组技能（普攻 / 战技 / 守或扰）；首领已点名时只写两名随从。
   两趟可以走不同通道与不同模型：第一趟用主线通道，第二趟有角色短信
   通道就借它，两个模型各写自己擅长的部分。两趟并行，进场不用等两次。

   三条硬规矩：
     · 通道没配 / 调不通 / 回包读不出来 → 作战系统按同一套档位现推一个
       后备敌阵，战斗入口不会因为没网卡住；
     · 模型只给名字、定位、偏置与技能文案，**数值一律在本地算**。
       五轴、血量、时期增幅都走 tuning 的同一把尺，模型改不动平衡；
     · 设定只用来决定「这一场会长出什么」；除了被点名的首领，不把设定里的专名当敌体名，
       也不照抄设定里的句子。

   生成出来的这一组存在 FoeTarget.pack 里：首领排第 0 位，两名随从按
   危险度决定是否同场（见 lib/battle/foegen 的 packBossOf）。
   ============================================================ */

import { chatCompletion, isReady } from '../api'
import type { ApiSettings, ChatTurn } from '../api'
import { CODEX } from '../../data/codex'
import { MAP_NODES } from '../../data/map'
import { SCENES } from '../../data/scenes'
import { TIMELINE } from '../../data/timeline'
import type { EndEntry, MapNode, Mission } from '../../data/types'
import { place } from './atlas'
import { namedBossOf } from './bosses'
import { codexEntityOf } from './foeclass'
import { foePoolOf } from './foegen'
import type { AxisKey, FoeTarget, FxKind, GenFoe, SkillEffect, SkillSpec } from './types'

const AXES: readonly AxisKey[] = ['破坏力', '敏捷度', '物理抗性', '反现实亲和', '意志力']
const FX: readonly FxKind[] = ['slash', 'blast', 'guitar', 'seal', 'drone', 'noise']

/** 作战系统归档的敌体样式。只借结构、打法与破法，不借名字给这一场。 */
interface FoeRef {
  role: '压阵' | '抢手' | '守扰'
  name: string
  cls: string
  tags: readonly string[]
  hue: string
  fx: FxKind
  axis: AxisKey
  form: string
  beat: string
  weak: string
}

const REFERENCE_FOES: readonly FoeRef[] = [
  {
    role: '压阵',
    name: '门扉侍从',
    cls: '死灵操法',
    tags: ['死灵', '机械', '门', '灵魂', '蓄积', '容器'],
    hue: '#6f8f7a',
    fx: 'seal',
    axis: '物理抗性',
    form: '胸口嵌着一扇还在呼吸的门，门框上挂着没散尽的灵魂。',
    beat: '先把人往门里请，再用手把人拖住；壳很厚，硬碰会吃亏。',
    weak: '别与门扉接触，集中一次超规格冲击把门框连同主体压碎。',
  },
  {
    role: '压阵',
    name: '旧人类巡检机',
    cls: '反现实机械工学',
    tags: ['机械', '工学', '机关', '炉', '装置', '旧人类'],
    hue: '#8f9cb8',
    fx: 'drone',
    axis: '破坏力',
    form: '旧人类留下的巡检机，外壳锈成一层壳，肩上的炮口还在转。',
    beat: '先用火力把人压在掩体后，再靠近用机械臂清场。',
    weak: '核心在胸口的检修口里；打断它的装填，或从背后拆掉传动。',
  },
  {
    role: '抢手',
    name: '断链装填手',
    cls: '机械制成品',
    tags: ['机械', '工学', '装填', '工房', '炉'],
    hue: '#8f9cb8',
    fx: 'drone',
    axis: '破坏力',
    form: '半截装填臂从废料里伸出来，链条断了一边，弹仓还在转。',
    beat: '先用手臂把距离拉开，再趁换弹的空当压上。',
    weak: '打断装填链条，或从弹仓侧面塞进一发哑弹。',
  },
  {
    role: '守扰',
    name: '废料绞盘',
    cls: '机械制成品',
    tags: ['机械', '废料', '工房', '绞盘', '装置'],
    hue: '#8f9cb8',
    fx: 'drone',
    axis: '物理抗性',
    form: '一台把废料卷成团的绞盘，转起来会把场地一起收进去。',
    beat: '用废料堆出掩体，靠绞盘把人和物一起拖近。',
    weak: '卡住绞盘，或把它的支腿拆掉。',
  },
  {
    role: '压阵',
    name: '灰潮聚合',
    cls: '未分类观测体',
    tags: ['残渣', '残留', '混成', '低语', '聚合', '灾害'],
    hue: '#9c9c9c',
    fx: 'blast',
    axis: '意志力',
    form: '从现场的残渣里站起来的一团，轮廓每隔几拍换一次。',
    beat: '不急着成形，先用灰潮把场地铺满，逼人往它想的方向走。',
    weak: '在它彻底成形前把中心那一点拆散；拖久了只会越聚越多。',
  },
  {
    role: '抢手',
    name: '借来的执事',
    cls: '异法',
    tags: ['异法', '不死', '魔术师', '异端', '命令'],
    hue: '#a07fbf',
    fx: 'noise',
    axis: '反现实亲和',
    form: '穿着别人的礼服，脸像从旧照片里剪下来贴上去的。',
    beat: '用一句命令定住人，自己不上前；话越短，越难打断。',
    weak: '封住它的嘴，或把它放逐到没有回声的地方。',
  },
  {
    role: '抢手',
    name: '缝合唱诗',
    cls: '天使之律',
    tags: ['天使', '旧神', '律', '羽', '唱'],
    hue: '#d8cfa0',
    fx: 'guitar',
    axis: '反现实亲和',
    form: '一排缝合的嘴长在羽翼内侧，开口时先听见声音，再看见它。',
    beat: '用唱诗把人的动作拖慢，再让羽翼从侧面切进来。',
    weak: '打断唱诗的节拍，或贴身攻击翼根。',
  },
  {
    role: '抢手',
    name: '因果线偶',
    cls: '旧神',
    tags: ['旧神', '线', '因果', '异界', '龙花'],
    hue: '#8f7fb0',
    fx: 'seal',
    axis: '敏捷度',
    form: '几根细线从它的指节伸出去，线的另一头拴着场地里的东西。',
    beat: '先把人与物的位置换掉，再从不该出现的方向出手。',
    weak: '切断线，或逼它接受一次公平的决斗。',
  },
  {
    role: '守扰',
    name: '十二处之仆',
    cls: '死灵残余',
    tags: ['死灵', '仪式', '灾害', '公寓', '容器'],
    hue: '#8f7f9c',
    fx: 'noise',
    axis: '物理抗性',
    form: '一具被摆正的躯体，颈椎上留着十二处整齐的断口。',
    beat: '把房间隔成一间间容器，靠数量和不肯散场拖住人。',
    weak: '拆掉仪式的地面，或把房间本身打开。',
  },
  {
    role: '守扰',
    name: '空房间',
    cls: '仪式灾害',
    tags: ['仪式', '灾害', '容器', '公寓', '神'],
    hue: '#c2a26a',
    fx: 'seal',
    axis: '意志力',
    form: '一块没有门的墙面，靠近时能听见里面有人轻轻呼吸。',
    beat: '把在场的人一个个算进房间数，先困住，再慢慢收拢。',
    weak: '在它数完之前打断仪式，别走进它划出的边界。',
  },
  {
    role: '守扰',
    name: '折翼羽',
    cls: '异界显形',
    tags: ['天使', '旧神', '羽', '异界', '折翼'],
    hue: '#7f9fc2',
    fx: 'guitar',
    axis: '敏捷度',
    form: '半边羽翼折在身后，另半边遮住半个场地。',
    beat: '用羽翼制造盲区，自己藏在光与影的缝里。',
    weak: '从翼根下方贴身，或把光源移开。',
  },
]

interface Anchor {
  id: string
  name: string
  sigil: string
  hue: string
  cls: string
  trait: string
  from: string
  why: string
  codex?: EndEntry
}

/** 第一趟：只造人，不写技能。技能交给第二趟，两边各看同一份设定。 */
const SYSTEM_ROSTER = [
  '你在为一场战斗现场生成敌体。',
  '先判这一场是什么灾害：死灵、仪式、机械、异界、人形术者。再决定它在这一场留下什么痕迹。',
  '下面会给一段设定摘录：世界规则、地点、这一段发生过什么、同源图鉴、以及可以借结构的参考敌人。',
  '设定给出【这一场站到对面的】时，首领就是那一位，名字照抄，不许改名；没有点名时，首领从这一场的灾害里长出来。',
  '两名随从必须是首领在这一场布下的手段，不能是另一场灾害，也不能是另一个档案里的名字。',
  '名字要具体：写它的材质、器物、职业、躯体特征，不要用「观测体」「残响」「聚合体」这类通用词，除非设定本身这么写。',
  '不要把设定里的专名当作随从名，也不要引用任何已有作品、原作、既有角色或既有剧情里的名字。',
  '不要写比喻，不要写解释，不要写「不是 A 而是 B」，不要用破折号。',
  '只输出 JSON 数组，不要围栏，不要多余的字。',
].join('\n')

/** 第二趟：只写技能。三种职能的顺序与敌阵一致，模型不需要知道名字。 */
const SYSTEM_SKILLS = [
  '你在为一场战斗现场写敌体的三手技能。',
  '先读首领与两名随从的形态、打法与破法，再写技能；每一手都要能从它的形态推得出来。',
  '下面会给同一段设定摘录，以及三种职能：压阵（首领）、抢手、守扰。',
  '技能名、说明与台词要贴这一场的设定，像这一场里真的用得出来的东西。',
  '不要照抄设定里的句子，不要写比喻，不要写解释，不要写「不是 A 而是 B」，不要用破折号。',
  '只输出 JSON 数组，不要围栏，不要多余的字。',
].join('\n')

interface RawSkill {
  name?: unknown
  desc?: unknown
  line?: unknown
  axis?: unknown
  fx?: unknown
  power?: unknown
  effect?: Record<string, unknown>
}

interface RawFoe {
  name?: unknown
  sigil?: unknown
  cls?: unknown
  trait?: unknown
  why?: unknown
  look?: unknown
  weak?: unknown
  hue?: unknown
  hpBias?: unknown
  bias?: Record<string, unknown>
  skills?: RawSkill[]
  canonId?: unknown
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n))
}

function num(v: unknown, fallback: number): number {
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : fallback
}

/** 去掉标签、围栏与破折号；模型偶尔会把这些当语气写进来。 */
function clean(v: unknown, max: number, fallback: string): string {
  let s = typeof v === 'string' ? v : ''
  s = s.replace(/[<>\u0060]/g, '').replace(/[\u2014\u2013]+/g, '，').replace(/\s+/g, ' ').trim()
  if (!s) return fallback
  return s.length > max ? s.slice(0, max).trim() : s
}

/** 设定摘录用：保留原标点，只在太长时截断。 */
function clip(s: string, max: number): string {
  const t = s.replace(/\s+/g, ' ').trim()
  return t.length > max ? t.slice(0, max - 1).trim() + '…' : t
}

function axisOf(v: unknown, fallback: AxisKey): AxisKey {
  return AXES.includes(v as AxisKey) ? (v as AxisKey) : fallback
}

function fxOf(v: unknown, fallback: FxKind): FxKind {
  return FX.includes(v as FxKind) ? (v as FxKind) : fallback
}

function hueOf(v: unknown): string {
  const s = typeof v === 'string' ? v.trim() : ''
  return /^#[0-9a-fA-F]{6}$/.test(s) ? s : '#8f9cb8'
}

function biasOf(v: unknown): Partial<Record<AxisKey, number>> {
  const src = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
  const out: Partial<Record<AxisKey, number>> = {}
  for (const k of AXES) {
    if (!(k in src)) continue
    const n = num(src[k], 1)
    if (n !== 1) out[k] = clamp(n, 0.82, 1.2)
  }
  return out
}

/* ------------------------------------------------------------------
   设定现场：把这一场的任务、地点、时间线与同源图鉴拼成一份摘录
   ------------------------------------------------------------------ */

function normPlace(s: string): string {
  return s.toLowerCase().replace(/[\s·・,，。:：;；/\\\-—_（）()「」『』]/g, '')
}

function nodeOf(placeName: string): MapNode | undefined {
  const whole = normPlace(placeName)
  if (!whole) return undefined
  const parts = placeName
    .split(/[\s·・,，/\\]+/)
    .map(normPlace)
    .filter((s) => s.length >= 2)
  let best: MapNode | undefined
  let bestScore = 0
  for (const node of MAP_NODES) {
    const name = normPlace(node.name)
    if (!name) continue
    let score = 0
    if (whole === name) score = 100
    else if (whole.includes(name) || name.includes(whole)) score = 80 + Math.min(name.length, 20)
    else for (const part of parts) if (name.includes(part)) score += 20 + part.length
    if (score > bestScore) {
      bestScore = score
      best = node
    }
  }
  return bestScore >= 20 ? best : undefined
}

function eventOf(mission: Mission): (typeof TIMELINE)[number] | undefined {
  if (mission.at) {
    const hit = TIMELINE.find((e) => e.id === mission.at)
    if (hit) return hit
  }
  const p = normPlace(mission.place)
  return TIMELINE.find((e) => normPlace(e.place) === p)
}

function codexOf(mission: Mission, node: MapNode | undefined, event: (typeof TIMELINE)[number] | undefined): EndEntry[] {
  const out: EndEntry[] = []
  const push = (e: EndEntry | undefined) => {
    if (e && !out.some((x) => x.id === e.id)) out.push(e)
  }
  for (const id of node?.refs.codex ?? []) push(CODEX.find((e) => e.id === id))
  for (const name of event?.entities ?? []) {
    push(CODEX.find((e) =>
      e.name === name || e.alias === name || (e.no !== '' && name.includes(e.no)),
    ))
  }
  if (out.length === 0) {
    push(CODEX.find((e) =>
      e.classes.some((c) => c.includes(mission.nature) || mission.nature.includes(c))
      || e.detail.includes(mission.nature),
    ))
  }
  return out.slice(0, 2)
}

/**
 * 这一场的设定摘录。
 *
 * 取「这一场为什么会长出敌人」用得上的几层：任务记录、场所、这一段发生过
 * 什么、同源图鉴、章题。只给蒸馏后的设定，不注入原文字句。图鉴里的专名
 * 不直接变成随从名，但它能说清这一带的灾害类型、已知机制与应对要点。
 *
 * 有指名首领时，首领那一条单独写清楚：名字照抄，技能由档案给出，模型
 * 只需要写两名随从。没有指名首领时，首领从这一场的灾害里长出来。
 */
function settingBrief(mission: Mission, anchor?: Anchor, refs: readonly FoeRef[] = []): string {
  const node = nodeOf(mission.place)
  const event = eventOf(mission)
  const codex = codexOf(mission, node, event)
  const scene = mission.at ? SCENES[mission.at] : undefined
  const anchorLine = anchor
    ? anchor.codex
      ? `【这一场站到对面的】${anchor.name}（${anchor.codex.classes.join(' / ')}）\n档案：${clip(anchor.codex.origin, 80)}；${clip(anchor.codex.detail, 180)}；应对：${clip(anchor.codex.counter || '未记录', 100)}\n这一位是这一场的首领，名字照抄，不许改名；他的技能已由档案给出，不用另写。`
      : `【这一场站到对面的】${anchor.name}（${anchor.cls}）\n档案：${clip(anchor.from, 120)}\n这一位是这一场的首领，名字照抄，不许改名。`
    : '【这一场没有指名首领】首领要从这一场的灾害里长出来：谁布下它、它借什么留下痕迹、现场的人怎么称呼它。'
  const usable = anchor ? refs.filter((r) => r.role !== '压阵') : refs
  const refLine = usable.length
    ? '【可参考的敌人】只借结构、打法与破法，不借名字：' + usable.map((r) =>
      `${r.role} · ${r.name}：${r.form}${r.beat}破法：${r.weak}`,
    ).join(' / ')
    : ''
  const sceneLine = scene ? `【章题】${scene.openTag}` : ''
  const lines = [
    `【现场】${mission.no} · ${mission.place} · 危险度 ${mission.stage} / 10 · ${mission.nature}`,
    mission.desc.trim() ? `【任务记录】${clip(mission.desc, 220)}` : '',
    node ? `【场所】${node.name}（${node.layer}）：${clip(node.note, 170)}` : '',
    event ? `【这一段】${event.title}（${event.group} · ${event.phase}）：${clip(event.summary, 220)}` : '',
    codex.length
      ? '【同源图鉴】' + codex.map((e) =>
        `${e.name}：${clip(e.origin, 80)}；${clip(e.detail, 120)}${e.counter ? `；应对：${clip(e.counter, 80)}` : ''}`,
      ).join(' / ')
      : '',
    sceneLine,
    anchorLine,
    refLine,
    '【用法】以上是设定依据，不是敌阵名单。首领若已点名，就写那一位；两名随从必须是它在现场布下的手段。参考样式里的名字不要写进敌阵。',
  ]
  return lines.filter(Boolean).join('\n')
}

/* ------------------------------------------------------------------
   技能与敌体：模型给文案，本地收口
   ------------------------------------------------------------------ */

function effectOf(raw: RawSkill | undefined, slot: 1 | 2): SkillEffect {
  const src = raw?.effect && typeof raw.effect === 'object' ? raw.effect : {}
  if (slot === 1) {
    const mark = clamp(num(src.mark, 0.18), 0.12, 0.28)
    const slow = num(src.slow, 0)
    return slow > 0 ? { mark, slow: clamp(slow, 0.15, 0.4) } : { mark }
  }
  return { shield: clamp(num(src.shield, 0.32), 0.25, 0.55), taunt: true }
}

/** 三手：0 普攻 / 1 伤害战技 / 2 机制或防御。索引 1 必须造成伤害，离线只挑它。 */
function skillsOf(list: RawSkill[] | undefined, key: string, cls: string): SkillSpec[] {
  const s0 = list?.[0] ?? {}
  const s1 = list?.[1] ?? {}
  const s2 = list?.[2] ?? {}
  return [
    place('basic', {
      id: key + '-0',
      name: clean(s0.name, 14, '近身一击'),
      desc: clean(s0.desc, 64, `贴近了打，逼它把「${cls}」的本事露出来。`),
      axis: axisOf(s0.axis, '破坏力'),
      fx: fxOf(s0.fx, 'slash'),
      power: clamp(num(s0.power, 1.2), 1.0, 1.8),
      line: clean(s0.line, 36, '看见你了。'),
    }),
    place('强袭', {
      id: key + '-1',
      name: clean(s1.name, 14, '压上来的重手'),
      desc: clean(s1.desc, 64, '把这一场的力气全压在一处。'),
      axis: axisOf(s1.axis, '破坏力'),
      fx: fxOf(s1.fx, 'blast'),
      power: clamp(num(s1.power, 2.0), 1.7, 2.6),
      effect: effectOf(s1, 1),
      line: clean(s1.line, 36, '这一下躲不开。'),
    }),
    place('坚守', {
      id: key + '-2',
      name: clean(s2.name, 14, '收拢防线'),
      desc: clean(s2.desc, 64, '把露在外面的地方收回去，等下一拍。'),
      axis: axisOf(s2.axis, '物理抗性'),
      power: 0,
      effect: effectOf(s2, 2),
      line: clean(s2.line, 36, '再等一拍。'),
    }),
  ]
}

function foeOf(
  raw: RawFoe,
  key: string,
  origin: string,
  fallbackName: string,
  skills: RawSkill[] | undefined,
): GenFoe {
  const name = clean(raw.name, 16, fallbackName)
  const cls = clean(raw.cls, 12, '现场观测体')
  const look = clean(raw.look, 48, '')
  const weak = clean(raw.weak, 48, '')
  const canonId = typeof raw.canonId === 'string' && raw.canonId ? raw.canonId : ''
  return {
    name,
    sigil: clean(raw.sigil, 1, name.slice(0, 1) || '敌'),
    cls,
    trait: clean(raw.trait, 72, '这一场里凝出来的对手，按自己的性质出手。'),
    why: clean(raw.why, 64, '按这一段的性质、地点与危险度现场推定的对手。'),
    ...(look ? { look } : {}),
    ...(weak ? { weak } : {}),
    ...(canonId ? { canonId } : {}),
    hue: hueOf(raw.hue),
    origin,
    hpBias: clamp(num(raw.hpBias, 1), 0.85, 1.2),
    bias: biasOf(raw.bias),
    skills: skillsOf(skills ?? raw.skills, key, cls),
  }
}

function packOf(
  mission: Mission,
  raws: RawFoe[],
  origin: string,
  fallbackNames: readonly string[],
  skillGroups: RawSkill[][] | null,
): GenFoe[] {
  return [0, 1, 2].map((i) =>
    foeOf(
      raws[i] ?? {},
      'gen-' + mission.id + '-' + i,
      origin,
      fallbackNames[i] ?? '现场观测体',
      skillGroups?.[i],
    ),
  )
}

/** 一个敌阵就是一条：首领排在 pack[0]，两名随从跟在后头（同场与否由 derive 定）。 */
function targetOf(mission: Mission, progress: number, pack: GenFoe[], key: string): FoeTarget {
  const head = pack[0]!
  return {
    key,
    name: head.name,
    stage: mission.stage,
    tier: 'boss',
    origin: head.origin,
    why: head.why,
    forced: mission.forced === true,
    pack,
    progress: clamp(progress, 0, 1),
  }
}

/* ------------------------------------------------------------------
   后备：没有通道 / 调不通时，作战系统按同一套档位现推三位
   ------------------------------------------------------------------ */
interface FallbackRaw extends RawFoe {
  name: string
  sigil: string
  cls: string
  trait: string
  why: string
  hue: string
  hpBias: number
  bias: Partial<Record<AxisKey, number>>
  skills: RawSkill[]
}

const FALLBACK_PATTERNS: Array<{ bias: Partial<Record<AxisKey, number>>; hp: number; power: number }> = [
  { bias: { 破坏力: 1.12, 物理抗性: 0.92 }, hp: 1.05, power: 2.15 },
  { bias: { 敏捷度: 1.15, 意志力: 0.92 }, hp: 0.92, power: 1.85 },
  { bias: { 物理抗性: 1.12, 意志力: 1.08 }, hp: 1.12, power: 1.95 },
]

function familyOf(nature: string): '机械' | '死灵' | '仪式' | '异界' | '混成' {
  if (/机械|机关|人偶|炉|齿轮/.test(nature)) return '机械'
  if (/死|骨|葬|亡|灵/.test(nature)) return '死灵'
  if (/仪式|神|祷|祭|教/.test(nature)) return '仪式'
  if (/异界|次元|门|虚空|星/.test(nature)) return '异界'
  return '混成'
}

/** 这一场若有指名首领，就从任务目标池与图鉴里把他取出来。取不到就返回 undefined。 */
function anchorOf(mission: Mission, progress: number): Anchor | undefined {
  try {
    const target = foePoolOf(mission, progress).find((t) => t.bossId)
    const id = target?.bossId
    if (!id) return undefined
    const base = namedBossOf(id)
    if (!base) return undefined
    const codex = codexEntityOf(id)
    const name = codex?.name ?? base.name.replace(/^NO\.[^\s]+\s*/, '')
    return {
      id,
      name,
      sigil: base.sigil,
      hue: base.hue,
      cls: base.cls,
      trait: base.trait,
      from: base.from,
      why: target?.why ?? base.from,
      ...(codex ? { codex } : {}),
    }
  } catch {
    return undefined
  }
}

/** 每种职能挑一条最贴这一场的参考样式：先看灾害族，再看图鉴职类与任务正文。 */
function refsFor(mission: Mission, anchor?: Anchor): FoeRef[] {
  const fam = familyOf(mission.nature)
  const hay = [mission.title, mission.nature, mission.desc, ...(anchor?.codex?.classes ?? []), anchor?.cls ?? ''].join(' ')
  const pick = (role: FoeRef['role']): FoeRef => {
    const list = REFERENCE_FOES.filter((r) => r.role === role)
    let best = list[0]!
    let bestScore = -1
    for (const r of list) {
      let score = r.tags.includes(fam) ? 3 : 0
      for (const tag of r.tags) if (hay.includes(tag)) score += 2
      if (anchor && r.cls === anchor.cls) score += 3
      if (score > bestScore) {
        bestScore = score
        best = r
      }
    }
    return best
  }
  return [pick('压阵'), pick('抢手'), pick('守扰')]
}

function fallbackRawOf(ref: FoeRef, slot: number, mission: Mission, anchor?: Anchor): FallbackRaw {
  const p = FALLBACK_PATTERNS[slot] ?? FALLBACK_PATTERNS[0]!
  const why = anchor
    ? `随 ${anchor.name} 在这一场布下的${ref.role}。`
    : `按 ${mission.place || '这一场'} 的现场条件与 ${mission.nature} 推定的${ref.role}。`
  return {
    name: ref.name,
    sigil: ref.name.slice(0, 1),
    cls: ref.cls,
    trait: clip(`${ref.form}${ref.beat}`, 72),
    why: clip(why, 64),
    look: clip(ref.form, 48),
    weak: clip(ref.weak, 48),
    hue: ref.hue,
    hpBias: p.hp,
    bias: p.bias,
    skills: [
      { name: '近身一击', desc: `贴近了打，逼它把「${ref.cls}」的本事露出来。`, line: '看见你了。', axis: ref.axis, fx: ref.fx, power: 1.2 },
      {
        name: ref.role === '压阵' ? '压上来的重手' : ref.role === '抢手' ? '抢进来的一手' : '拖住的一手',
        desc: ref.beat,
        line: '这一下躲不开。',
        axis: ref.axis,
        fx: ref.fx,
        power: p.power,
      },
      { name: '收拢防线', desc: ref.weak, line: '再等一拍。', axis: '物理抗性', fx: ref.fx, power: 0 },
    ],
  }
}

function anchorRawOf(a: Anchor): FallbackRaw {
  const c = a.codex
  return {
    name: a.name,
    sigil: a.sigil,
    cls: a.cls,
    trait: clip(a.trait, 72),
    why: clip(c?.origin ?? a.why, 64),
    look: c ? clip(c.detail, 48) : '',
    weak: c ? clip(c.counter, 48) : '',
    hue: a.hue,
    hpBias: 1,
    bias: {},
    skills: [],
    canonId: a.id,
  }
}

function fallbackRaws(mission: Mission, anchor?: Anchor): FallbackRaw[] {
  const refs = refsFor(mission, anchor)
  const escorts = anchor ? refs.filter((r) => r.role !== '压阵') : refs
  const slots = anchor ? [1, 2] : [0, 1, 2]
  const out: FallbackRaw[] = anchor ? [anchorRawOf(anchor)] : []
  for (let i = 0; i < slots.length; i++) {
    const ref = escorts[i] ?? REFERENCE_FOES[i]!
    out.push(fallbackRawOf(ref, slots[i]!, mission, anchor))
  }
  while (out.length < 3) {
    out.push(fallbackRawOf(REFERENCE_FOES[out.length] ?? REFERENCE_FOES[0]!, out.length, mission, anchor))
  }
  return out
}

export function fallbackFoePool(mission: Mission, progress = 0.5): FoeTarget[] {
  const anchor = anchorOf(mission, progress)
  const names = anchor ? [anchor.name, '现场随从 乙', '现场随从 丙'] : ['现场观测体', '现场观测体 乙', '现场观测体 丙']
  const origin = anchor ? '作战系统现推 · 档案锚定' : '作战系统现推 · 现场设定'
  const pack = packOf(mission, fallbackRaws(mission, anchor), origin, names, null)
  return [targetOf(mission, progress, pack, 'sys-' + mission.id)]
}

/* ------------------------------------------------------------------
   模型那两趟
   ------------------------------------------------------------------ */
function rosterPromptOf(mission: Mission, anchor?: Anchor, refs: readonly FoeRef[] = []): string {
  const head = anchor
    ? [
      `首领已经点名：${anchor.name}。第一项 name 必须写成这个名字，一个字都不改。`,
      '第一项只写他在这一场的形态、来由、破法、颜色与偏置；不要给他换名字，不要写他的技能。',
      '第二项写抢手，第三项写守扰。两名随从必须是他在这一场布下的手段，从【可参考的敌人】里挑结构，名字自造。',
    ]
    : [
      '首领从这一场的灾害里长出来，名字要具体；不要用「观测体」「残响」「聚合体」这类通用词，除非设定本身这么写。',
      '三名敌体要分得开：一个压阵、一个抢手、一个守或扰，三种职能各偏一边。',
    ]
  return [
    settingBrief(mission, anchor, refs),
    '',
    '输出 JSON 数组，恰好三项：第一项是首领（压阵），第二项是抢手，第三项是守扰。每项字段：',
    ...head,
    'name 字符串，不超过 16 字；sigil 单字；cls 不超过 12 字；',
    'trait 字符串，不超过 72 字，写它是什么、怎么打，不写比喻；',
    'why 字符串，不超过 64 字，写它为什么在这一场；',
    'look 字符串，不超过 48 字，写它在这一场里的形态；weak 字符串，不超过 48 字，写它的破法或短板；',
    'hue 十六进制颜色 #rrggbb；hpBias 数字 0.85~1.2；',
    'bias 对象，键只能取 破坏力 / 敏捷度 / 物理抗性 / 反现实亲和 / 意志力，值为 0.82~1.2，可省略。',
    '不要写技能，技能由另一趟生成。',
  ].join('\n')
}

function skillsPromptOf(mission: Mission, anchor?: Anchor, refs: readonly FoeRef[] = []): string {
  const head = anchor
    ? [
      `首领 ${anchor.name} 的技能已由档案给出，不用你写。`,
      '只为两名随从写技能，顺序固定：抢手、守扰。输出 JSON 数组，恰好两组，每组三项；组内顺序固定：',
    ]
    : [
      '这一场会长出三种职能的敌体，顺序固定：压阵（首领）、抢手、守扰。',
      '为这三种职能各写三手技能，输出 JSON 数组，恰好三组，每组三项；组内顺序固定：',
    ]
  return [
    settingBrief(mission, anchor, refs),
    '',
    ...head,
    '第 1 手是普攻，第 2 手是造成伤害的战技，第 3 手是防御或干扰。',
    '每项字段：name 不超过 12 字；desc 不超过 60 字；line 不超过 30 字（这一手出手时说的一句话）；',
    'axis 五轴之一；fx 只能取 slash / blast / guitar / seal / drone / noise；power 数字；effect 可选对象。',
    '第 1 手 power 1.0~1.8；第 2 手 power 1.7~2.6，effect 可写 mark 0.12~0.28 或 slow 0.15~0.4；',
    '第 3 手 power 写 0，effect 写 shield 0.25~0.55。',
    '技能名、说明与台词要贴这一场的设定：这一带是什么灾害、这几种职能怎么打，就从那里长出来。',
  ].join('\n')
}

function parseArray(text: string): unknown[] | null {
  let s = text.trim()
  const fence = /^```[A-Za-z]*\s*([\s\S]*?)\s*```$/.exec(s)
  if (fence) s = fence[1]!.trim()
  const cut = (a: string, b: string) => {
    const i = s.indexOf(a)
    const j = s.lastIndexOf(b)
    return i >= 0 && j > i ? s.slice(i, j + 1) : ''
  }
  for (const candidate of [s, cut('[', ']'), cut('{', '}')]) {
    if (!candidate) continue
    try {
      const v = JSON.parse(candidate) as unknown
      if (Array.isArray(v)) return v
      if (v && typeof v === 'object') {
        const rec = v as Record<string, unknown>
        for (const key of ['foes', 'enemies', 'list', 'data', 'skills', 'groups']) {
          if (Array.isArray(rec[key])) return rec[key] as unknown[]
        }
      }
    } catch {
      // 下一档
    }
  }
  return null
}

function parseSkillGroups(text: string): RawSkill[][] | null {
  const v = parseArray(text)
  if (!v) return null
  return [0, 1, 2].map((i) => (Array.isArray(v[i]) ? (v[i] as RawSkill[]) : []))
}

function rawAt(list: unknown[], i: number): RawFoe {
  const v = list[i]
  return v && typeof v === 'object' ? (v as RawFoe) : {}
}

async function ask(
  cfg: ApiSettings,
  system: string,
  user: string,
  act: string,
  maxTokens: number,
): Promise<string | null> {
  const messages: ChatTurn[] = [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ]
  try {
    return await chatCompletion(cfg, messages, {
      maxTokens,
      temperature: 0.9,
      // 两趟是并行的，进场最多等其中一趟：先开口与之后的空闲各留 25 秒。
      firstPacketTimeoutMs: 25000,
      idleTimeoutMs: 25000,
      meta: { channel: '交战推演', act },
    })
  } catch {
    return null
  }
}

function altModelOf(cfg: ApiSettings, alt: ApiSettings | null | undefined): ApiSettings | null {
  if (!alt || !isReady(alt)) return null
  const same = alt.baseUrl.trim() === cfg.baseUrl.trim() && alt.model.trim() === cfg.model.trim()
  return same ? null : alt
}

/**
 * 问两趟模型，造这一场的一个敌阵（首领加两名随从）。失败时**不抛**：
 * 返回作战系统的后备敌阵，调用方不需要再写一层 catch。
 *
 * @param alt 第二趟可用的另一条通道。只有它与主通道的地址或模型不同才会被采用；
 *            不传 / 未配置 / 与主通道相同，就由主通道把两趟都写完。
 */
export async function generateFoePool(
  mission: Mission,
  progress: number,
  cfg: ApiSettings | null,
  alt?: ApiSettings | null,
): Promise<FoeTarget[]> {
  if (!cfg || !isReady(cfg)) return fallbackFoePool(mission, progress)
  const anchor = anchorOf(mission, progress)
  const refs = refsFor(mission, anchor)
  const skillCfg = altModelOf(cfg, alt) ?? cfg
  const twoModel = skillCfg !== cfg
  const [rosterText, skillsText] = await Promise.all([
    ask(cfg, SYSTEM_ROSTER, rosterPromptOf(mission, anchor, refs), '现场生成敌体', 1600),
    ask(skillCfg, SYSTEM_SKILLS, skillsPromptOf(mission, anchor, refs), '现场生成技能', 1800),
  ])
  if (!rosterText) return fallbackFoePool(mission, progress)
  const parsed = parseArray(rosterText)
  if (!parsed || parsed.length === 0) return fallbackFoePool(mission, progress)
  const fallback = fallbackRaws(mission, anchor)
  const raws: RawFoe[] = [0, 1, 2].map((i) => ({ ...fallback[i], ...rawAt(parsed, i) }))
  if (anchor) {
    raws[0] = {
      ...anchorRawOf(anchor),
      ...rawAt(parsed, 0),
      name: anchor.name,
      sigil: anchor.sigil,
      hue: anchor.hue,
      cls: anchor.cls,
      canonId: anchor.id,
    }
  }
  const parsedGroups = skillsText ? parseSkillGroups(skillsText) : null
  const groups = parsedGroups
    ? anchor
      ? [[], parsedGroups[0] ?? [], parsedGroups[1] ?? []]
      : parsedGroups
    : null
  const origin = groups
    ? twoModel
      ? anchor ? '双模型现推 · 档案锚定' : '双模型现推 · 现场设定'
      : anchor ? '模型现推 · 档案锚定' : '模型现推 · 现场设定'
    : anchor ? '模型现推 · 档案锚定' : '模型现推 · 现场设定'
  const names = anchor ? [anchor.name, '现场随从 乙', '现场随从 丙'] : ['现场观测体', '现场观测体 乙', '现场观测体 丙']
  const pack = packOf(mission, raws, origin, names, groups)
  return [targetOf(mission, progress, pack, 'ai-' + mission.id)]
}
