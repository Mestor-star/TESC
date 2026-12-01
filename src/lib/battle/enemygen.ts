/* ============================================================
   敌体 · 现场生成
   ------------------------------------------------------------
   敌人不再从原文档案里点名。进战斗之前，拿这一场的**设定现场**
   问推演通道，让它现造一个敌阵：一名首领加两名随从，三种不同职能。
   低危险度只首领上场，随从到危险度 5 才同场 —— 整阵一起上会把低阶
   战斗抬成三倍难度（见 derive 的 enemiesOf）。原文里的具名对手不再
   作为对手出场。

   两趟生成，各管一头：
     · 第一趟只看设定，写三名敌体的名字、定位、形态、来由与破法；
     · 第二趟按同一份设定与三种职能，写三组技能（普攻 / 战技 / 守或扰）。
   两趟可以走不同通道与不同模型：第一趟用主线通道，第二趟有角色短信
   通道就借它，两个模型各写自己擅长的部分。两趟并行，进场不用等两次。

   三条硬规矩：
     · 通道没配 / 调不通 / 回包读不出来 → 作战系统按同一套档位现推一个
       后备敌阵，战斗入口不会因为没网卡住；
     · 模型只给名字、定位、偏置与技能文案，**数值一律在本地算**。
       五轴、血量、时期增幅都走 tuning 的同一把尺，模型改不动平衡；
     · 设定只用来决定「这一场会长出什么」，不把设定里的专名当敌体名，
       也不照抄设定里的句子。

   生成出来的这一组存在 FoeTarget.pack 里：首领排第 0 位，两名随从按
   危险度决定是否同场（见 lib/battle/foegen 的 packBossOf）。
   ============================================================ */

import { chatCompletion, isReady } from '../api'
import type { ApiSettings, ChatTurn } from '../api'
import { CODEX } from '../../data/codex'
import { MAP_NODES } from '../../data/map'
import { TIMELINE } from '../../data/timeline'
import type { EndEntry, MapNode, Mission } from '../../data/types'
import { place } from './atlas'
import type { AxisKey, FoeTarget, FxKind, GenFoe, SkillEffect, SkillSpec } from './types'

const AXES: readonly AxisKey[] = ['破坏力', '敏捷度', '物理抗性', '反现实亲和', '意志力']
const FX: readonly FxKind[] = ['slash', 'blast', 'guitar', 'seal', 'drone', 'noise']

/** 第一趟：只造人，不写技能。技能交给第二趟，两边各看同一份设定。 */
const SYSTEM_ROSTER = [
  '你在为一场战斗现场生成敌体。',
  '下面会给一段设定摘录：世界规则、地点、这一段发生过什么、同源图鉴。',
  '设定只用来决定这一场会长出什么：形态、职能、来由、破法都要从里面长出来。',
  '不要把设定里的专名当作敌体名，也不要引用任何已有作品、原作、既有角色或既有剧情里的名字。',
  '不要写比喻，不要写解释，不要写「不是 A 而是 B」，不要用破折号。',
  '只输出 JSON 数组，不要围栏，不要多余的字。',
].join('\n')

/** 第二趟：只写技能。三种职能的顺序与敌阵一致，模型不需要知道名字。 */
const SYSTEM_SKILLS = [
  '你在为一场战斗现场写敌体的三手技能。',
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
 * 只取「这一场为什么会长出敌人」用得上的四层：任务记录、场所、这一段发生过
 * 什么、同源图鉴。图鉴里的专名不直接变成敌人名，但它能说清这一带的灾害类型、
 * 已知机制与应对要点 —— 生成的敌体就不再是三个通用观测体。
 */
function settingBrief(mission: Mission): string {
  const node = nodeOf(mission.place)
  const event = eventOf(mission)
  const codex = codexOf(mission, node, event)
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
    '【用法】以上是设定依据，不是敌阵名单：只用来决定这一场会长出什么，不要把其中的专名当作敌体名，也不要照抄句子。',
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
  return {
    name,
    sigil: clean(raw.sigil, 1, name.slice(0, 1) || '敌'),
    cls,
    trait: clean(raw.trait, 72, '这一场里凝出来的对手，按自己的性质出手。'),
    why: clean(raw.why, 64, '按这一段的性质、地点与危险度现场推定的对手。'),
    ...(look ? { look } : {}),
    ...(weak ? { weak } : {}),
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

function familyOf(nature: string): '机械' | '死灵' | '仪式' | '异界' | '混成' {
  if (/机械|机关|人偶|炉|齿轮/.test(nature)) return '机械'
  if (/死|骨|葬|亡|灵/.test(nature)) return '死灵'
  if (/仪式|神|祷|祭|教/.test(nature)) return '仪式'
  if (/异界|次元|门|虚空|星/.test(nature)) return '异界'
  return '混成'
}

function fallbackRaws(nature: string, placeName: string): FallbackRaw[] {
  const fam = familyOf(nature)
  const bank: Record<typeof fam, { names: string[]; cls: string; trait: string; hue: string; fx: FxKind }> = {
    机械: {
      names: ['锈蚀巡察机', '断链装填手', '废料绞盘'],
      cls: '机械制成品',
      trait: '铁壳、铆钉与不合规的传动轴。打起来先压火力，再靠外壳硬吃。',
      hue: '#8f9cb8',
      fx: 'drone',
    },
    死灵: {
      names: ['无名葬列', '骨塔守夜人', '空白悼词'],
      cls: '死灵残余',
      trait: '没有呼吸的东西，靠数量与不肯散场撑着。近身之后越拖越沉。',
      hue: '#8f7f9c',
      fx: 'noise',
    },
    仪式: {
      names: ['空祷者', '残响祭司', '蜡封见证人'],
      cls: '仪式灾害',
      trait: '把这一场当成祭坛。它不急着打，先在地上摆出下一手的形状。',
      hue: '#c2a26a',
      fx: 'seal',
    },
    异界: {
      names: ['界隙游荡者', '折光观测体', '低语载体'],
      cls: '异界显形',
      trait: '轮廓不稳定的东西，靠近时先听见声音，再看见它。',
      hue: '#7f9fc2',
      fx: 'guitar',
    },
    混成: {
      names: ['未定形观测体', '灰潮聚合体', '现场残响'],
      cls: '未分类观测体',
      trait: '这一场自己长出来的东西，形状与出手都跟着现场走。',
      hue: '#9c9c9c',
      fx: 'blast',
    },
  }
  const b = bank[fam]
  const patterns: Array<{ bias: Partial<Record<AxisKey, number>>; hp: number; power: number }> = [
    { bias: { 破坏力: 1.12, 物理抗性: 0.92 }, hp: 1.05, power: 2.15 },
    { bias: { 敏捷度: 1.15, 意志力: 0.92 }, hp: 0.92, power: 1.85 },
    { bias: { 物理抗性: 1.12, 意志力: 1.08 }, hp: 1.12, power: 1.95 },
  ]
  const why = clip('按 ' + (placeName || '这一场') + ' 的现场条件与 ' + nature + ' 推定的对手。', 64)
  return b.names.map((name, i) => ({
    name,
    sigil: name.slice(0, 1),
    cls: b.cls,
    trait: b.trait,
    why,
    look: b.cls + '，轮廓与这一带的' + nature + '同源。',
    weak: '先看它把哪条轴露在外面，再决定从哪边压。',
    hue: b.hue,
    hpBias: patterns[i]!.hp,
    bias: patterns[i]!.bias,
    skills: [
      { name: '近身一击', desc: '贴近了打，不给对面拉开的空当。', line: '看见你了。', axis: '破坏力', fx: b.fx, power: 1.2 },
      { name: '压上来的重手', desc: '把这一场的力气全压在一处。', line: '这一下躲不开。', axis: '破坏力', fx: b.fx, power: patterns[i]!.power },
      { name: '收拢防线', desc: '把露在外面的地方收回去，等下一拍。', line: '再等一拍。', axis: '物理抗性', fx: b.fx, power: 0 },
    ],
  }))
}

export function fallbackFoePool(mission: Mission, progress = 0.5): FoeTarget[] {
  const pack = packOf(
    mission,
    fallbackRaws(mission.nature, mission.place),
    '作战系统现推 · 现场设定',
    ['现场观测体', '现场观测体 乙', '现场观测体 丙'],
    null,
  )
  return [targetOf(mission, progress, pack, 'sys-' + mission.id)]
}

/* ------------------------------------------------------------------
   模型那两趟
   ------------------------------------------------------------------ */
function rosterPromptOf(mission: Mission): string {
  return [
    settingBrief(mission),
    '',
    '输出 JSON 数组，恰好三项：第一项是首领（压阵），第二项是抢手，第三项是守扰。每项字段：',
    'name 字符串，不超过 16 字，不能是设定里已有的专名；sigil 单字；cls 不超过 12 字；',
    'trait 字符串，不超过 72 字，写它是什么、怎么打，不写比喻；',
    'why 字符串，不超过 64 字，写它为什么在这一场；',
    'look 字符串，不超过 48 字，写它在这一场里的形态；weak 字符串，不超过 48 字，写它的破法或短板；',
    'hue 十六进制颜色 #rrggbb；hpBias 数字 0.85~1.2；',
    'bias 对象，键只能取 破坏力 / 敏捷度 / 物理抗性 / 反现实亲和 / 意志力，值为 0.82~1.2，可省略。',
    '首领与两名随从要分得开：一个压阵、一个抢手、一个守或扰，三种职能各偏一边。',
    '不要写技能，技能由另一趟生成。',
  ].join('\n')
}

function skillsPromptOf(mission: Mission): string {
  return [
    settingBrief(mission),
    '',
    '这一场会长出三种职能的敌体，顺序固定：压阵（首领）、抢手、守扰。',
    '为这三种职能各写三手技能，输出 JSON 数组，恰好三组，每组三项；组内顺序固定：',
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
  const skillCfg = altModelOf(cfg, alt) ?? cfg
  const twoModel = skillCfg !== cfg
  const [rosterText, skillsText] = await Promise.all([
    ask(cfg, SYSTEM_ROSTER, rosterPromptOf(mission), '现场生成敌体', 1600),
    ask(skillCfg, SYSTEM_SKILLS, skillsPromptOf(mission), '现场生成技能', 1800),
  ])
  if (!rosterText) return fallbackFoePool(mission, progress)
  const parsed = parseArray(rosterText)
  if (!parsed || parsed.length === 0) return fallbackFoePool(mission, progress)
  const fallback = fallbackRaws(mission.nature, mission.place)
  const raws: RawFoe[] = [0, 1, 2].map((i) => ({ ...fallback[i], ...rawAt(parsed, i) }))
  const groups = skillsText ? parseSkillGroups(skillsText) : null
  const origin = groups
    ? twoModel ? '双模型现推 · 现场设定' : '模型现推 · 现场设定'
    : '模型现推 · 现场设定'
  const pack = packOf(mission, raws, origin, ['现场观测体', '现场观测体 乙', '现场观测体 丙'], groups)
  return [targetOf(mission, progress, pack, 'ai-' + mission.id)]
}
