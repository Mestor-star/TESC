/* ============================================================
   剧情推进 · 全屏 VN 舞台（PlotStage）

   这是「剧情推进」这一页的可见层：纯白舞台、透明立绘、底部对话匣。
   旧的消息流仍留在 Plot 的隐藏账本里（冒烟与回放都认那一份把手），
   这一层只用 data-vn-*，两边不抢同一个量尺。

   为什么另起一份、不直接复用 components/Galgame.tsx：
   那个是约会专线的 56vh 卡片舞台，带渐变底与白底 jpg 的 multiply 抠图，
   主线要的是整屏、纯白、最多三张透明 cut。共用的只有「按行切、名字＋冒号认人」
   这条口径 —— 这里自己写一遍，反而不会把约会那边改坏。
   ============================================================ */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ArrowRight, BookOpen, Eye, EyeSlash, FloppyDisk, Play, SkipForward, X } from '@phosphor-icons/react'

import type { ChatMsg, TimelineEvent } from '../data/types'
import { OPERATOR_PERSON, VOICE_ONLY, personOf, speakerOf } from '../data/castmeta'
import { Portrait } from './Portrait'
import { castOf, rosterRowsFor } from '../lib/cast'
import type { CastRow } from '../lib/cast'
import type { ConcludedMark, PendingBattleMark } from '../lib/plotpending'
import type { StorageFault } from '../lib/slots'
import { probeCg } from '../lib/cg'
import { splitSpeech } from '../lib/dialogue'
import { inkOf } from '../lib/hue'
import css from './PlotStage.module.css'

export interface PlotStagePast {
  id: string
  title: string
  place: string
  day: string
  log: ChatMsg[]
}

export interface PlotStageProps {
  ev: TimelineEvent | null
  total: number
  done: number
  recordCount: number
  lane: 'main' | 'date' | 'past'
  onLane: (v: 'main' | 'date' | 'past') => void
  log: ChatMsg[]
  /** 往期事件已经推过的会话账；历史回放按事件分线程读。 */
  past?: PlotStagePast[]
  liveText: string
  busy: boolean
  mode: 'online' | 'offline'
  ready: boolean
  cfgLoaded: boolean
  opName: string
  castRows: CastRow[]
  options: string[]
  concluded: ConcludedMark | null
  pendingBattle: PendingBattleMark | null
  /** 上一仗是打输了回来的（不是主动撤出） */
  battleLost?: boolean
  freeMode: boolean
  freeEvent: boolean
  lastEnded: { id: string; title: string; digest: string; diverged: boolean; mode: string } | null
  fault: StorageFault | null
  readonly: boolean
  rollbackArmed: boolean
  undoAccounts: boolean
  offState: { state: 'idle' | 'loading' | 'ok' | 'miss'; text?: string; msg?: string }
  onSend: (text?: string) => void
  onStop: () => void
  onPickOption: (op: string) => void
  onAdvanceConcluded: () => void
  onViewRecords: () => void
  onFinishOffline: () => void
  onEndFree: () => void
  onToggleFree: () => void
  onRollback: () => void
  onToggleUndo: () => void
  onMode: (m: 'online' | 'offline') => void
  onEnterBattle: () => void
  onOpenSave: () => void
  onSettings: () => void
  onExit: () => void
  onReopen: () => void
  editor?: ReactNode
}

type BeatKind = 'you' | 'say' | 'quote' | 'narration'

interface Beat {
  key: string
  msgId: string
  kind: BeatKind
  who: string | null
  text: string
  time: string
  live?: boolean
}

const cx = (...xs: Array<string | false | null | undefined>) => xs.filter(Boolean).join(' ')
const base = import.meta.env.BASE_URL

/* 一行一拍：认人、剥外层引号都交给 lib/dialogue 的同一把尺。
   舞台、历史、往期回放与约会舞台从此不再各写一套「名字＋冒号」——
   sidecast、别名、加粗名字、名字后直接接引号这些写法都由同一张表管。
   认不出名字的整行仍是旁白；只有整行被一对引号包住时才算无名台词。 */
function beatsOf(log: ChatMsg[]): Beat[] {
  const out: Beat[] = []
  for (const m of log) {
    const rows = (m.text ?? '').replace(/\r\n?/g, '\n').split('\n').map((s) => s.trim()).filter(Boolean)
    rows.forEach((t, i) => {
      const key = m.id + '#' + i
      if (m.from === 'user') {
        out.push({ key, msgId: m.id, kind: 'you', who: null, text: t, time: m.time ?? '' })
        return
      }
      const seg = splitSpeech(t)[0]
      if (!seg) {
        out.push({ key, msgId: m.id, kind: 'narration', who: null, text: t, time: m.time ?? '' })
        return
      }
      if (seg.kind === 'you') {
        out.push({ key, msgId: m.id, kind: 'you', who: null, text: seg.text, time: m.time ?? '' })
        return
      }
      if (seg.kind === 'say') {
        out.push({ key, msgId: m.id, kind: 'say', who: seg.id, text: seg.text, time: m.time ?? '' })
        return
      }
      if (seg.kind === 'quote') {
        out.push({ key, msgId: m.id, kind: 'quote', who: null, text: seg.text, time: m.time ?? '' })
        return
      }
      out.push({ key, msgId: m.id, kind: 'narration', who: null, text: seg.text || t, time: m.time ?? '' })
    })
  }
  return out
}

const CHAR_MS = 34

/** 唯一一张实际 CG（public/cg/lunaSFW/cg-date-shop-luna.webp）；探不到就空着，不造假图。 */
const GALLERY = [{ id: 'cg-date-shop-luna', dir: 'lunaSFW', name: '露娜 · 商店街 · 约会', note: '约会专线 · 换上新衣' }]

/** 旁白按句读切拍：一次只摆一小段，长段不把对话匣撑成正文页。 */
function chunkNarr(text: string, max = 240): string[] {
  const parts = text.replace(/\r\n?/g, '\n').split(/(?<=[。！？!?…])/).flatMap((s) => s.split('\n'))
  const out: string[] = []
  let buf = ''
  for (const raw of parts) {
    const t = raw.trim()
    if (!t) continue
    if (buf && buf.length + t.length > max) { out.push(buf); buf = t } else buf += t
  }
  if (buf) out.push(buf)
  return out
}

/** 离线原文也走同一套拍子：连续旁白并成一段再切，台词单独认人。 */
function offlineBeats(raw: string): Beat[] {
  const out: Beat[] = []
  let buf: string[] = []
  let seq = 0
  const flush = () => {
    if (!buf.length) return
    const mid = 'off-' + seq++
    chunkNarr(buf.join('\n')).forEach((t, j) => out.push({ key: mid + '-' + j, msgId: mid, kind: 'narration', who: null, text: t, time: '' }))
    buf = []
  }
  splitSpeech(raw).forEach((s) => {
    if (s.kind === 'narr') { buf.push(s.text); return }
    flush()
    const mid = 'off-' + seq++
    if (s.kind === 'quote') { out.push({ key: mid, msgId: mid, kind: 'quote', who: null, text: s.text, time: '' }); return }
    if (s.kind === 'say') { out.push({ key: mid, msgId: mid, kind: 'say', who: s.id, text: s.text, time: '' }); return }
    out.push({ key: mid, msgId: mid, kind: 'you', who: null, text: s.text, time: '' })
  })
  flush()
  return out
}

const OPTION_KINDS = ['说', '做', '闹'] as const

/** 模型的选项偶尔自带「说：」「[做]」一类前缀；上屏与回传都只取正文。 */
function optionBody(op: string): string {
  const s = op.replace(/^\s*[【\[(（]?\s*(?:说|做|闹|说话|动作|搞笑)\s*[】\])）]?\s*[：:｜|]\s*/, '').trim()
  return s || op.trim()
}

/** 三张立绘里最先可以让位的那一席：没开过口的最先走，同温按位置从前往后。 */
function victimSlot(ids: string[], keep: string, heat: Record<string, number>): number {
  let at = -1
  let low = Number.POSITIVE_INFINITY
  ids.forEach((id, i) => {
    if (id === keep) return
    const h = heat[id] ?? -1
    if (h < low) { low = h; at = i }
  })
  return at < 0 ? 0 : at
}

const sameIds = (a: string[], b: string[]): boolean => a.length === b.length && a.every((id, i) => id === b[i])

interface StageFigureProps {
  row: CastRow
  index: number
  active: boolean
  ghost?: boolean
  broken: boolean
  open: boolean
  onBroken: (id: string) => void
  onOpen: (id: string) => void
}

/** 一张立绘：图没到之前先摆一块骨架，图到了再淡进来；换人时由父层保留旧席做淡出。 */
function StageFigure({ row, index, active, ghost, broken, open, onBroken, onOpen }: StageFigureProps) {
  /* 换下去的旧席已经显示过这张图了：它一上来就该是完整的，只做淡出。
     若也跟着「先骨架再淡入」，那 260ms 里看到的是一块闪光的空框。 */
  const [loaded, setLoaded] = useState(!!ghost)
  return (
    <div
      className={cx(css.fig, css['fig' + index], !ghost && active && css.figOn, ghost && css.figGhost)}
      data-vn-figure={ghost ? undefined : row.id}
      data-vn-figure-ghost={ghost ? '1' : undefined}
      data-vn-figure-slot={index}
      data-vn-figure-load={ghost ? undefined : loaded ? '1' : '0'}
      role={ghost ? undefined : 'button'}
      tabIndex={ghost ? -1 : 0}
      aria-hidden={ghost ? true : undefined}
      title={ghost ? undefined : row.name + ' · 点击看台词'}
      aria-pressed={ghost ? undefined : open}
      onClick={ghost ? undefined : (e) => { e.stopPropagation(); onOpen(row.id) }}
      onKeyDown={ghost ? undefined : (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); onOpen(row.id) }
      }}
    >
      <span className={css.figInner}>
        {!broken && !loaded ? <span className={css.figSkeleton} aria-hidden="true" /> : null}
        <span className={cx(css.figShot, broken && css.figShotBroken)}>
          {broken ? (
            <span className={css.figGlyph} style={{ color: inkOf(row.hue) }}>{row.sigil}</span>
          ) : (
            <img
              className={cx(css.figImg, loaded && css.figImgOn)}
              src={base + 'charimg/cut/' + row.id + '.webp'}
              alt={row.name}
              onLoad={() => setLoaded(true)}
              onError={() => { setLoaded(true); onBroken(row.id) }}
            />
          )}
          <span className={css.figName}>{row.name}</span>
        </span>
      </span>
    </div>
  )
}

interface FigureGhost {
  key: string
  row: CastRow
  slot: number
}

export function PlotStage(props: PlotStageProps) {
  const {
    ev, total, done, recordCount, lane, onLane, log, past, liveText, busy, mode, ready, cfgLoaded,
    opName, castRows, options, concluded, pendingBattle, battleLost, freeMode, freeEvent, lastEnded, fault,
    readonly, rollbackArmed, undoAccounts, offState,
    onSend, onStop, onPickOption, onAdvanceConcluded, onViewRecords, onFinishOffline, onEndFree,
    onToggleFree, onRollback, onToggleUndo, onMode, onEnterBattle,
    onOpenSave, onSettings, onExit, onReopen, editor,
  } = props

  /* 离线通读不另开一套版式：原文照样切拍，走同一个舞台与对话匣。
     只有这一处决定「拍子从哪儿来」——在线取会话账，离线取本段原文。 */
  const script = useMemo(() => {
    if (mode === 'offline') return offState.state === 'ok' && offState.text ? offlineBeats(offState.text) : []
    return beatsOf(log)
  }, [mode, offState.state, offState.text, log])
  const beats = useMemo<Beat[]>(() => {
    const live = mode === 'online' ? liveText.trim() : ''
    return live ? [...script, { key: 'live', msgId: 'live', kind: 'narration', who: null, text: live, time: '', live: true }] : script
  }, [script, liveText, mode])

  const [idx, setIdx] = useState(0)
  const [shown, setShown] = useState(0)
  const [auto, setAuto] = useState(false)
  const [skip, setSkip] = useState(false)
  const [hidden, setHidden] = useState(false)
  const [history, setHistory] = useState(false)
  const [histThread, setHistThread] = useState('cur')
  const [castOpen, setCastOpen] = useState<string | null>(null)
  const [menu, setMenu] = useState(false)
  const [cgOpen, setCgOpen] = useState(false)
  const [cgView, setCgView] = useState<string | null>(null)
  const [cgUrl, setCgUrl] = useState<string | null | undefined>(undefined)
  const [sel, setSel] = useState(0)
  const [draft, setDraft] = useState('')
  const [reduced, setReduced] = useState(false)
  const [broken, setBroken] = useState<Record<string, boolean>>({})
  const [slotIds, setSlotIds] = useState<string[]>([])
  const [ghosts, setGhosts] = useState<FigureGhost[]>([])
  const seenRef = useRef<number | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const histRef = useRef<HTMLDivElement | null>(null)
  const slotsRef = useRef<string[]>([])
  const ghostTimers = useRef<number[]>([])


  const cur = beats.length ? beats[Math.min(idx, beats.length - 1)] : null
  const text = cur?.text ?? ''
  const typing = !!cur && shown < text.length
  const speakerId = cur?.kind === 'say' ? cur.who : null
  const plate = cur ? (cur.kind === 'you' ? opName : cur.kind === 'say'
    ? (personOf(cur.who ?? '')?.name ?? VOICE_ONLY.find((p) => p.id === cur.who)?.name ?? '在场者')
    : cur.kind === 'quote' ? '台词' : '旁白') : ''
  const atEnd = beats.length > 0 && idx >= beats.length - 1
  const shownOptions = options.slice(0, 3)
  const optionsHere = mode === 'online' && atEnd && shownOptions.length > 0 && !busy
  /* 选项换了一批时 sel 可能还停在旧的自定义位；越界就落回第一条。 */
  const activeSel = sel >= 0 && sel <= shownOptions.length ? sel : 0
  const evId = ev?.id ?? ''
  const concludedHere = !!concluded && concluded.evId === evId
  const pendingHere = !!pendingBattle && pendingBattle.evId === evId
  const canContinue = atEnd && !optionsHere && !concludedHere && !pendingHere && !freeEvent
    && !busy && mode === 'online' && ready

  /* 历史按事件分线程：本段在上，往期按新到旧排。往期只读，不把舞台跳过去。 */
  const histThreads = useMemo(() => {
    const cur = {
      id: 'cur', title: ev?.title ?? '本段', place: ev?.place ?? '', day: ev?.day ?? '', beats, current: true,
    }
    const older = (past ?? [])
      .map((p) => ({ id: p.id, title: p.title, place: p.place, day: p.day, beats: beatsOf(p.log), current: false }))
      .filter((p) => p.beats.length > 0)
      .reverse()
    return [cur, ...older]
  }, [ev?.title, ev?.place, ev?.day, beats, past])
  const histData = histThreads.find((t) => t.id === histThread) ?? histThreads[0]

  /* 点立绘看台词：只收本段里那个人的开口行；点一句跳回那一拍。 */
  const castLines = useMemo(() => {
    if (!castOpen) return []
    return beats.flatMap((b, i) => (b.kind === 'say' && b.who === castOpen ? [{ beat: b, i }] : []))
  }, [beats, castOpen])
  const castPerson = castOpen ? speakerOf(castOpen) : undefined

  /* 离线没有 AI 生成的分支：把原文里现成的台词/接续摘成三段落点，
     点一段只是跳回原文，不新增分支、不改写原文。 */
  const canonChoices = useMemo(() => {
    if (mode !== 'offline' || !atEnd || freeEvent || beats.length < 2) return []
    const out: Array<{ text: string; label: string; at: number }> = []
    const push = (text: string, label: string, at: number) => {
      const s = text.trim()
      if (s.length < 4 || at < 0 || out.some((x) => x.text === s || x.at === at)) return
      out.push({ text: s, label, at })
    }
    for (const line of ev?.script ?? []) {
      const s = line.text.trim()
      if (s.length < 4) continue
      const at = beats.findIndex((b) => b.text.includes(s) || s.includes(b.text))
      const label = line.who === 'you'
        ? opName
        : line.who === 'narration'
          ? '旁白'
          : (line.speaker ?? speakerOf(line.who)?.name ?? '原著')
      push(s, label, at)
      if (out.length >= 3) break
    }
    if (out.length < 3) {
      for (let i = beats.length - 1; i >= 0 && out.length < 3; i -= 1) {
        const b = beats[i]!
        if (b.kind === 'narration') continue
        push(b.text, b.kind === 'you' ? opName : b.kind === 'quote' ? '台词' : (speakerOf(b.who ?? '')?.name ?? '原著'), i)
      }
    }
    if (out.length < 3) {
      for (let i = beats.length - 1; i >= 0 && out.length < 3; i -= 1) {
        push(beats[i]!.text, '旁白', i)
      }
    }
    return out.slice(0, 3)
  }, [mode, atEnd, freeEvent, beats, ev?.script, opName])

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    const on = () => setReduced(mq.matches)
    on()
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])

  /* 在线 / 离线切换是换了一本账，旧账的「看到哪儿」不能带过去。 */
  useEffect(() => { seenRef.current = null }, [mode])

  /* 账上多了新的一条 -> 停在**新长出来的第一拍**（最后一条回复的第一行）。
     刚进来时同理：不把整场从第一句重放一遍。 */
  useEffect(() => {
    /* 离线原文一载入就从第一拍读起，不能像在线账那样跳到「最后一条」。 */
    if (mode === 'offline') { setIdx(0); return }
    const prev = seenRef.current
    seenRef.current = script.length
    if (script.length > (prev ?? -1) || prev === null) {
      const lastMsgId = log.length ? log[log.length - 1]!.id : ''
      const at = lastMsgId ? script.findIndex((b) => b.msgId === lastMsgId) : -1
      setIdx(at >= 0 ? at : Math.max(0, script.length - 1))
    }
  }, [script.length, log, mode])

  useEffect(() => {
    if (idx > beats.length - 1) setIdx(Math.max(0, beats.length - 1))
  }, [beats.length, idx])

  /* 打字机：换一拍从头打；reduce / live / skip 时直接给整句 */
  useEffect(() => {
    setShown(0)
    if (!cur) return
    if (reduced || skip || cur.live) { setShown(cur.text.length); return }
    let n = 0
    const ms = mode === 'offline' ? 12 : CHAR_MS
    const t = window.setInterval(() => {
      n += 1
      setShown(n)
      if (n >= cur.text.length) window.clearInterval(t)
    }, ms)
    return () => window.clearInterval(t)
  }, [cur?.key, cur?.text, cur?.live, reduced, skip, mode])

  const reveal = useCallback(() => {
    if (cur) setShown(cur.text.length)
  }, [cur])

  const go = useCallback(() => {
    if (!cur) return
    if (typing) { reveal(); return }
    if (idx < beats.length - 1) setIdx((i) => i + 1)
  }, [cur, typing, reveal, idx, beats.length])

  /* 自动 / 跳过：一拍一拍走。到选项、收束、待战就停，不替操作员做决定。 */
  useEffect(() => {
    if (!(auto || skip) || busy || hidden || history || menu || cgOpen || castOpen) return
    const wait = skip ? 90 : 1500
    const t = window.setTimeout(() => {
      if (typing) { reveal(); return }
      if (optionsHere || concludedHere || pendingHere) { setAuto(false); setSkip(false); return }
      if (idx < beats.length - 1) setIdx((i) => i + 1)
      else { setAuto(false); setSkip(false) }
    }, wait)
    return () => window.clearTimeout(t)
  }, [auto, skip, busy, hidden, history, menu, cgOpen, castOpen, typing, reveal, optionsHere, concludedHere, pendingHere, idx, beats.length])

  /* 键盘：Z / Enter / 空格推进，A 自动，H 隐藏，Esc 先关浮层再退出，选项 ↑↓ + Z */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) {
        if (e.key === 'Escape') t.blur()
        return
      }
      if (e.key === 'Escape') {
        if (cgView) { setCgView(null); return }
        if (cgOpen) { setCgOpen(false); return }
        if (history) { setHistory(false); return }
        if (menu) { setMenu(false); return }
        if (castOpen) { setCastOpen(null); return }
        if (hidden) { setHidden(false); return }
        onExit()
        return
      }
      if (hidden) { setHidden(false); return }
      if (history || menu || cgOpen || castOpen) return
      if (e.key === 'h' || e.key === 'H') { setHidden(true); return }
      if (e.key === 'a' || e.key === 'A') { setAuto((v) => !v); return }
      if (optionsHere) {
        const max = shownOptions.length
        if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.min(max, s + 1)); return }
        if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(0, s - 1)); return }
        if (e.key === 'z' || e.key === 'Z' || e.key === 'Enter') {
          e.preventDefault()
          if (sel >= max) { inputRef.current?.focus(); return }
          const op = shownOptions[sel]
          if (op) onPickOption(optionBody(op))
          return
        }
      }
      if (e.key === 'z' || e.key === 'Z' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        go()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [cgView, cgOpen, history, menu, castOpen, hidden, optionsHere, shownOptions, sel, go, onPickOption, onExit])

  /* CG 鉴赏：只在打开时探一次；探不到就空着，不拿立绘冒充 CG。 */
  useEffect(() => {
    if (!cgOpen || cgUrl !== undefined) return
    let alive = true
    void probeCg({ id: GALLERY[0]!.id, dir: GALLERY[0]!.dir }).then((u) => { if (alive) setCgUrl(u) })
    return () => { alive = false }
  }, [cgOpen, cgUrl])

  /* 打开历史 / 换线程时把读数停在当前拍；往期直接落到最新一条。 */
  useEffect(() => {
    if (!history) return
    const el = histRef.current
    if (!el) return
    const active = el.querySelector('[data-vn-hist-on="1"]') as HTMLElement | null
    if (histThread === 'cur' && active) {
      el.scrollTop = Math.max(0, active.offsetTop - el.clientHeight / 2 + active.clientHeight / 2)
    } else {
      el.scrollTop = el.scrollHeight
    }
  }, [history, histThread, histData?.beats.length])

  /* 舞台名册不从一处取：实时在场、这一段里开过口的人、事件原本的 cast，
     三路并起来才不会再出现「说话的人不在台上」。castRows 真为空时不强补，
     保留「此刻场上没有人」那种静场。 */
  const stageRows = useMemo<CastRow[]>(() => {
    const out: CastRow[] = []
    const seen = new Set<string>()
    const add = (row: CastRow | null | undefined) => {
      if (!row || row.id === OPERATOR_PERSON.id || seen.has(row.id)) return
      seen.add(row.id)
      out.push(row)
    }
    castRows.forEach(add)
    for (const b of script) {
      if (b.kind !== 'say' || !b.who) continue
      const row = rosterRowsFor([b.who])[0]
      if (row) add(row)
      else {
        const p = speakerOf(b.who)
        if (p) add({ id: p.id, name: p.name, sigil: p.sigil, hue: p.hue })
      }
    }
    if (castRows.length && ev) rosterRowsFor(castOf(ev)).forEach(add)
    return out
  }, [castRows, script, ev])
  const stageKey = stageRows.map((r) => r.id).join('|')
  /* 谁最近开过口：换席时先让没说话的人让位，别把正在说的人换下去。 */
  const lastSpoke = useMemo(() => {
    const m: Record<string, number> = {}
    script.forEach((b, i) => { if (b.kind === 'say' && b.who) m[b.who] = i })
    return m
  }, [script])
  const preferredSlots = useMemo(() => {
    const ids = stageRows.slice(0, 3).map((r) => r.id)
    if (!speakerId || !stageRows.some((r) => r.id === speakerId) || ids.includes(speakerId)) return ids
    if (ids.length < 3) return [...ids, speakerId]
    const at = victimSlot(ids, speakerId, lastSpoke)
    const next = [...ids]
    next[at] = speakerId
    return next
  }, [stageRows, speakerId, lastSpoke])

  /* 换事件先把三席清空；不清的话上一场的面孔会跟着下一场一起淡入。 */
  useEffect(() => {
    slotsRef.current = []
    setSlotIds([])
    setGhosts([])
    for (const t of ghostTimers.current) window.clearTimeout(t)
    ghostTimers.current = []
  }, [ev?.id])

  /* 说话人不在席上时让位：不足三席就补进来，满三席就把最久没开口的那席换下。
     被换下的那一张不立刻消失，先留在原席做 260ms 淡出，下一次再说话时换回来。 */
  useEffect(() => {
    if (!stageRows.length) {
      if (slotsRef.current.length) { slotsRef.current = []; setSlotIds([]) }
      return
    }
    const rows = new Map(stageRows.map((r) => [r.id, r]))
    const next = slotsRef.current.filter((id) => rows.has(id)).slice(0, 3)
    let leaving: FigureGhost | null = null
    if (speakerId && rows.has(speakerId) && !next.includes(speakerId)) {
      if (next.length < 3) next.push(speakerId)
      else {
        const at = victimSlot(next, speakerId, lastSpoke)
        const oldId = next[at]!
        const row = rows.get(oldId)
        if (row) leaving = { key: 'ghost-' + oldId + '-' + at + '-' + Date.now(), row, slot: at }
        next[at] = speakerId
      }
    }
    for (const r of stageRows) {
      if (next.length >= 3) break
      if (!next.includes(r.id)) next.push(r.id)
    }
    if (sameIds(next, slotsRef.current)) return
    slotsRef.current = next
    setSlotIds(next)
    if (leaving) {
      const g = leaving
      setGhosts((prev) => [...prev.filter((x) => x.key !== g.key), g])
      const t = window.setTimeout(() => setGhosts((prev) => prev.filter((x) => x.key !== g.key)), 260)
      ghostTimers.current.push(t)
    }
  }, [stageKey, stageRows, speakerId, lastSpoke])

  useEffect(() => () => {
    for (const t of ghostTimers.current) window.clearTimeout(t)
  }, [])

  const shownSlotIds = slotIds.length ? slotIds : preferredSlots
  const shownRows = shownSlotIds
    .map((id) => stageRows.find((r) => r.id === id))
    .filter((r): r is CastRow => !!r)
  const stageCount = Math.min(3, Math.max(shownRows.length, ghosts.reduce((m, g) => Math.max(m, g.slot + 1), 0)))
  const stageClick = () => {
    if (hidden) { setHidden(false); return }
    if (history || menu || cgOpen) return
    if (castOpen) { setCastOpen(null); return }
    if (optionsHere) return
    go()
  }

  const sendDraft = () => {
    const s = draft.trim()
    setDraft('')
    setAuto(false)
    onSend(s)
  }

  /* 完结态：全屏落幕卡 */
  if (!ev) {
    return (
      <div className={css.vn} data-vn-stage="done">
        <div className={css.doneWrap}>
          <div className={css.kicker}>STORY / CURTAIN</div>
          <h1 className={css.doneTitle}>主线与插曲全部推演完毕</h1>
          <p className={css.doneText}>
            已收束 {total} 个事件，写入 {recordCount} 条记录。整条记录流留在低语者日志里。
          </p>
          <div className={css.doneActs}>
            <button className={css.btn} onClick={onViewRecords} data-vn-done-records>
              <BookOpen size={14} weight="bold" /> 低语者日志
            </button>
            <button className={css.btn} onClick={onExit}>返回终端</button>
          </div>
          <div className={css.doneFoot}>观测记录 · 第 {done} / {total} 段</div>
        </div>
      </div>
    )
  }

  return (
    <div className={cx(css.vn, hidden && css.vnHidden)} data-vn-stage={ev.id} data-vn-lane={lane}>
      {!hidden ? (
        <header className={css.top} data-vn-top>
          <div className={css.topL}>
            <span className={css.evId}>{ev.id.toUpperCase()}</span>
            <b className={css.evTitle}>{ev.title}</b>
            <span className={css.evMeta}>{ev.place} · {ev.day}</span>
            <span className={css.evProg}>{done} / {total}</span>
          </div>
          <div className={css.topR}>
            <button className={cx(css.tool, auto && css.toolOn)} data-vn-auto aria-pressed={auto}
              onClick={() => setAuto((v) => !v)} title="自动播放：一拍停 1.5 秒">
              <Play size={13} weight="bold" /> 自动
            </button>
            <button className={cx(css.tool, skip && css.toolOn)} data-vn-skip aria-pressed={skip}
              onClick={() => setSkip((v) => !v)} title="跳过：一拍 90 毫秒，到选项 / 收束即停">
              <SkipForward size={13} weight="bold" /> 跳过
            </button>
            <button className={css.tool} data-vn-history onClick={() => { setHistThread('cur'); setHistory(true) }} title="历史回放">
              <BookOpen size={13} weight="bold" /> 历史
            </button>
            <button className={css.tool} data-vn-save onClick={onOpenSave} title="存读档">
              <FloppyDisk size={13} weight="bold" /> 存读档
            </button>
            <button className={css.tool} data-vn-cg onClick={() => setCgOpen(true)} title="CG 鉴赏">CG</button>
            <button className={css.tool} data-vn-hide onClick={() => setHidden(true)} title="隐藏界面（H）">
              <EyeSlash size={13} weight="bold" /> 隐藏
            </button>
            <button className={css.tool} data-vn-menu onClick={() => setMenu(true)} title="更多控制">菜单</button>
            <button className={css.tool} data-vn-exit onClick={onExit} title="退出剧情（Esc）">
              <X size={13} weight="bold" /> 退出
            </button>
          </div>
        </header>
      ) : null}

      {!hidden && fault ? (
        <div className={css.fault} data-vn-fault={fault.key}>
          <b>本地存储写不进去</b>
          <span>{fault.reason}</span>
          <button className={css.link} onClick={onSettings}>去设置</button>
        </div>
      ) : null}
      {!hidden && readonly ? (
        <div className={css.fault} data-vn-readonly>
          <b>只读</b><span>另一个标签页在写这一份进度；这里先看，不动账。</span>
        </div>
      ) : null}

      {hidden ? (
        <button className={css.showBtn} data-vn-show onClick={() => setHidden(false)}>
          <Eye size={14} weight="bold" /> 显示界面
        </button>
      ) : null}

      {!hidden ? (
        <div className={css.body} data-vn-reader={mode === 'offline' ? '' : undefined} onClick={stageClick}>
          <>
              <div className={css.figures} data-count={stageCount} data-vn-figure-total={stageRows.length}>
                {ghosts.map((g) => (
                  <StageFigure
                    key={g.key}
                    row={g.row}
                    index={g.slot}
                    active={false}
                    ghost
                    broken={!!broken[g.row.id]}
                    open={false}
                    onBroken={(id) => setBroken((b) => ({ ...b, [id]: true }))}
                    onOpen={() => {}}
                  />
                ))}
                {shownRows.map((p, i) => (
                  <StageFigure
                    key={p.id}
                    row={p}
                    index={i}
                    active={speakerId === p.id}
                    broken={!!broken[p.id]}
                    open={castOpen === p.id}
                    onBroken={(id) => setBroken((b) => ({ ...b, [id]: true }))}
                    onOpen={setCastOpen}
                  />
                ))}
                {!shownRows.length && !ghosts.length ? (
                  <div className={css.noCast}>
                    <span>此刻场上没有登记在场者</span>
                    <span>台词仍会照常推演；名册可在菜单里看。</span>
                  </div>
                ) : null}
              </div>

              {lastEnded && lastEnded.id !== ev.id ? (
                <div className={css.lastEnded} data-vn-last-ended={lastEnded.id}>
                  <b>《{lastEnded.title}》已写入低语者日志</b>
                  <span>{lastEnded.digest}</span>
                </div>
              ) : null}

              <div className={css.dock} onClick={(e) => e.stopPropagation()}>
                {concludedHere ? (
                  <div className={css.card} data-vn-concluded>
                    <b>本事件已收束 · 《{concluded.title}》</b>
                    <p>{concluded.digest}</p>
                    <div className={css.cardActs}>
                      <button className={css.btnPrimary} data-vn-next-ev onClick={onAdvanceConcluded} disabled={busy}>
                        前往下一幕 <ArrowRight size={14} weight="bold" />
                      </button>
                      <button className={css.btn} onClick={onViewRecords}>查看记录</button>
                    </div>
                  </div>
                ) : null}

                {pendingHere ? (
                  <div className={css.card} data-vn-battle={pendingBattle.name} data-vn-battle-lost={battleLost ? '1' : undefined}>
                    <b>{battleLost ? `上一仗没过 · ${pendingBattle.name}` : `打到一半 · ${pendingBattle.name}`}</b>
                    <p>
                      {battleLost
                        ? '目标还在，剧情停在这里。点下面再打一次。'
                        : '这一场的对手已经落定；打完再回来推进这一段。'}
                    </p>
                    <div className={css.cardActs}>
                      <button className={css.btnPrimary} data-vn-enter-battle onClick={onEnterBattle} disabled={busy}>
                        {battleLost ? '再战' : '进入战斗'} <ArrowRight size={14} weight="bold" />
                      </button>
                    </div>
                  </div>
                ) : null}

                {freeEvent ? (
                  <div className={css.card} data-vn-free>
                    <b>自由时间</b>
                    <p>这一格由操作员收尾；羁绊在这期间不动。</p>
                    <div className={css.cardActs}>
                      <button className={css.btnPrimary} data-vn-free-advance onClick={onEndFree} disabled={busy}>
                        进入下一卷 <ArrowRight size={14} weight="bold" />
                      </button>
                    </div>
                  </div>
                ) : null}

                {mode === 'offline' && canonChoices.length ? (
                  <div className={css.canonOptions} data-vn-canon-options>
                    <div className={css.canonHead}>
                      <b>原著可选段落</b>
                      <span>只跳读，不新增分支</span>
                    </div>
                    {canonChoices.map((c, i) => (
                      <button
                        key={c.at + ':' + c.text}
                        className={css.canonOpt}
                        data-vn-canon-opt={i}
                        onClick={() => { setIdx(c.at); setShown(beats[c.at]?.text.length ?? 0) }}
                      >
                        <span className={css.optNo}>{String(i + 1).padStart(2, '0')}</span>
                        <span className={css.canonWho}>{c.label}</span>
                        <span className={css.canonText}>{c.text.length > 64 ? c.text.slice(0, 64) + '…' : c.text}</span>
                      </button>
                    ))}
                  </div>
                ) : null}

                {optionsHere ? (
                  <div className={css.options} data-vn-options>
                    {shownOptions.map((op, i) => (
                      <button
                        key={op + i}
                        className={cx(css.opt, i === activeSel && css.optOn)}
                        data-vn-opt={i}
                        data-vn-opt-on={i === activeSel ? '1' : '0'}
                        onMouseEnter={() => setSel(i)}
                        onClick={() => onPickOption(optionBody(op))}
                      >
                        <span className={css.optNo}>{String(i + 1).padStart(2, '0')}</span>
                        <span className={css.optKind}>{OPTION_KINDS[i] ?? '选'}</span>
                        <span>{optionBody(op)}</span>
                      </button>
                    ))}
                    <button
                      className={cx(css.opt, css.optCustom, activeSel === shownOptions.length && css.optOn)}
                      data-vn-opt-custom="1"
                      data-vn-opt-on={activeSel === shownOptions.length ? '1' : '0'}
                      onMouseEnter={() => setSel(shownOptions.length)}
                      onClick={() => inputRef.current?.focus()}
                    >
                      <span className={css.optNo}>＋</span>
                      <span className={css.optKind}>写</span>
                      <span>自己写一句，或做一件别的事</span>
                    </button>
                  </div>
                ) : null}

                {mode === 'offline' && offState.state !== 'ok' ? (
                  <div className={css.card} data-vn-reader-note>
                    <b>{offState.state === 'loading' ? '正在取本段原文' : offState.state === 'miss' ? '原文切片缺失' : '等待原文'}</b>
                    <p>
                      {offState.state === 'loading'
                        ? '原文到了就从第一拍读起；这期间舞台不摆拍。'
                        : offState.state === 'miss'
                          ? (offState.msg ?? '缺少切片文件。') + ' 进度不会卡死，仍可直接归档本段。'
                          : '这一段还没有载入原文。'}
                    </p>
                  </div>
                ) : null}

                <div className={css.box} data-vn-box onClick={(e) => { e.stopPropagation(); stageClick() }}>
                  <div className={css.plate} data-vn-speaker>{cur ? plate : '舞台'}</div>
                  <div className={cx(css.line, cur?.kind === 'narration' && css.lineNarr)} data-vn-line>
                    {cur ? (
                      <>
                        {typing ? text.slice(0, shown) : <Text text={text} />}
                        {typing ? <span className={css.caret} aria-hidden="true" /> : null}
                      </>
                    ) : (
                      <span className={css.wait}>{mode === 'offline'
                        ? offState.state === 'loading' ? '正在取本段原文…' : offState.state === 'miss' ? '原文切片缺失；仍可直接归档本段。' : '这一段还没有载入原文。'
                        : busy ? '导演正在编织叙事…' : '这一段还没有开口。写下这一手要做的事，或直接继续推演。'}</span>
                    )}
                  </div>
                  <div className={css.boxFoot}>
                    <span className={css.hint}>
                      {mode === 'offline'
                        ? beats.length ? '离线通读 · 第 ' + (idx + 1) + ' / ' + beats.length + ' 拍' : '离线通读'
                        : busy ? '生成中' : optionsHere ? '选择一条 · ↑↓ 与 Z' : canContinue ? '继续推演 · 点击舞台或按 Z' : 'Z / Enter / 空格 推进'}
                    </span>
                    {mode === 'offline' && !freeEvent ? (
                      <button className={css.btnPrimary} data-vn-finish onClick={onFinishOffline} disabled={busy}>
                        前往下一幕 <ArrowRight size={14} weight="bold" />
                      </button>
                    ) : busy ? (
                      <button className={css.btn} onClick={onStop} data-vn-stop>停止</button>
                    ) : canContinue ? (
                      <button className={css.btnPrimary} data-vn-continue onClick={() => onSend()}>
                        继续推演 <ArrowRight size={14} weight="bold" />
                      </button>
                    ) : null}
                  </div>
                </div>

                {mode === 'online' ? (
                  <form className={css.ask} onSubmit={(e) => { e.preventDefault(); if (!busy) sendDraft() }}>
                    <input
                      ref={inputRef}
                      className={css.input}
                      data-vn-input
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      placeholder="写下要做的事，或直接点『继续推演』"
                      aria-label="要做的事"
                    />
                    <button className={css.send} type="submit" data-vn-send disabled={busy || !ready}>
                      {busy ? '生成中' : '推演'}
                    </button>
                  </form>
                ) : (
                  <div className={css.offlineFoot} data-vn-reader-foot>
                    <span className={css.kicker}>OFFLINE / READ</span>
                    <span>
                      {offState.text
                        ? '本段原文 · 约 ' + offState.text.replace(/\s/g, '').length + ' 字'
                        : '读毕原文后归档'}
                    </span>
                    <span className={css.hint}>点击舞台或按 Z 翻拍</span>
                  </div>
                )}
              </div>
          </>
        </div>
      ) : null}

      {castOpen ? (
        <div className={css.castPanel} data-vn-cast={castOpen} onClick={(e) => e.stopPropagation()}>
          <div className={css.castHead}>
            <span className={css.castTitle}>
              <b>{castPerson?.name ?? castOpen}</b>
              <i>本段台词 · {castLines.length}</i>
            </span>
            <button className={css.iconBtn} onClick={() => setCastOpen(null)} aria-label="关闭台词" data-vn-cast-close>
              <X size={15} weight="bold" />
            </button>
          </div>
          <div className={css.castList}>
            {castLines.length ? castLines.map(({ beat, i }, n) => (
              <button
                key={beat.key}
                className={cx(css.castLine, i === idx && css.castLineOn)}
                data-vn-cast-line={i}
                onClick={() => { setIdx(i); setShown(beat.text.length); setCastOpen(null) }}
              >
                <span className={css.castNo}>{String(n + 1).padStart(2, '0')}</span>
                <span>{beat.text}</span>
              </button>
            )) : (
              <p className={css.castEmpty}>
                {mode === 'offline'
                  ? '离线通读的原文不标说话人；切到在线推演后，台词会按人归档。'
                  : `这一段里 ${castPerson?.name ?? 'TA'} 还没有单独开口。`}
              </p>
            )}
          </div>
        </div>
      ) : null}

      {history ? (
        <div className={css.overlay} data-vn-history>
          <div className={css.overlayTop}>
            <b>历史回放 · {histData?.beats.length ?? 0} 拍</b>
            <div className={css.histTopRight}>
              <span className={css.hint}>本段可跳回；往期只读</span>
              <button className={css.iconBtn} onClick={() => setHistory(false)} aria-label="关闭历史" data-vn-history-close>
                <X size={15} weight="bold" />
              </button>
            </div>
          </div>
          <div className={css.historyShell}>
            <aside className={css.histRail} aria-label="历史线程">
              {histThreads.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className={cx(css.histThread, t.id === histData?.id && css.histThreadOn)}
                  data-vn-hist-thread={t.id}
                  onClick={() => setHistThread(t.id)}
                >
                  <span className={css.histThreadTag}>{t.current ? '本段' : '往期'}</span>
                  <b className={css.histThreadTitle}>{t.title}</b>
                  <span className={css.histThreadMeta}>{t.place}{t.day ? ' · ' + t.day : ''} · {t.beats.length} 拍</span>
                </button>
              ))}
            </aside>
            <div className={css.historyList} ref={histRef}>
              {histData?.beats.length ? histData.beats.map((b, i) => {
                const isCur = histData.current
                const person = b.kind === 'you' ? OPERATOR_PERSON
                  : b.kind === 'say' ? speakerOf(b.who ?? '') : undefined
                const name = b.kind === 'you' ? opName : b.kind === 'say'
                  ? (person?.name ?? '在场者') : b.kind === 'quote' ? '台词' : '旁白'
                return (
                  <button
                    key={b.key}
                    type="button"
                    className={cx(css.histRow, b.kind === 'you' && css.histRowYou, isCur && i === idx && css.histOn, !isCur && css.histRowPast)}
                    data-vn-hist={i}
                    data-vn-hist-on={isCur && i === idx ? '1' : '0'}
                    data-vn-hist-current={isCur ? '1' : '0'}
                    aria-disabled={!isCur}
                    onClick={isCur ? () => { setIdx(i); setShown(b.text.length); setHistory(false) } : undefined}
                  >
                    <span className={css.histAva}>
                      {b.kind === 'narration' || b.kind === 'quote' || !person ? (
                        <span className={css.histNarrMark}>{b.kind === 'narration' ? '旁' : b.kind === 'quote' ? '言' : '?'}</span>
                      ) : (
                        <Portrait
                          avatarId={b.kind === 'you' ? OPERATOR_PERSON.id : (b.who ?? '')}
                          name={name}
                          hue={person.hue}
                          sigil={person.sigil}
                          size={34}
                        />
                      )}
                    </span>
                    <span className={css.histBody}>
                      <span className={css.histMeta}>
                        <b style={{ color: person ? inkOf(person.hue) : undefined }}>{name}</b>
                        {b.time ? <i>{b.time}</i> : null}
                      </span>
                      <span className={cx(css.histBubble, b.kind === 'narration' && css.histBubbleNarr)}>{b.text}</span>
                    </span>
                  </button>
                )
              }) : <p className={css.histEmpty}>这一段还没有会话记录。</p>}
            </div>
          </div>
        </div>
      ) : null}

      {menu ? (
        <div className={cx(css.overlay, css.menuPage)} data-vn-menu-panel>
          <div className={css.overlayTop}>
            <div className={css.menuTitle}>
              <b>设置</b>
              <span>STORY / CONTROL</span>
            </div>
            <button className={css.iconBtn} onClick={() => setMenu(false)} aria-label="关闭菜单" data-vn-menu-close><X size={15} weight="bold" /></button>
          </div>
          <div className={css.menuBody}>
            <p className={css.menuIntro}>
              这一页只改这一段怎么读、怎么写；舞台与进度都留在后面。选完即生效，关掉设置就回到对话。
            </p>
            <div className={css.menuGrid}>
            <div className={css.menuSec}>
              <span className={css.menuHead}>视图</span>
              <div className={css.menuRow}>
                {(['main', 'date', 'past'] as const).map((k) => (
                  <button key={k} className={cx(css.btn, lane === k && css.toolOn)} data-vn-lane={k}
                    onClick={() => { onLane(k); setMenu(false) }}>
                    {k === 'main' ? '主线' : k === 'date' ? '约会' : '往期'}
                  </button>
                ))}
              </div>
            </div>
            <div className={css.menuSec}>
              <span className={css.menuHead}>推演通道</span>
              <div className={css.menuRow}>
                <button className={cx(css.btn, mode === 'online' && css.toolOn)} data-vn-mode="online"
                  onClick={() => onMode('online')} disabled={!cfgLoaded}>在线</button>
                <button className={cx(css.btn, mode === 'offline' && css.toolOn)} data-vn-mode="offline"
                  onClick={() => onMode('offline')}>离线通读</button>
              </div>
              <span className={css.menuNote}>
                {!cfgLoaded ? '读取配置…' : ready ? '主线通道已接通' : '主线通道未配置'}
              </span>
            </div>
            <div className={css.menuSec}>
              <span className={css.menuHead}>自由活动</span>
              <div className={css.menuRow}>
                <button className={cx(css.btn, freeMode && css.toolOn)} data-vn-free-toggle={freeMode ? '1' : '0'}
                  onClick={onToggleFree}>{freeMode ? '自由活动中' : '自由活动'}</button>
              </div>
              <span className={css.menuNote}>脱纲推演，羁绊不动；时间随剧情自然往前走。</span>
            </div>
            <div className={css.menuSec}>
              <span className={css.menuHead}>回退</span>
              <div className={css.menuRow}>
                <button className={css.btn} data-vn-rollback onClick={onRollback} disabled={!lastEnded}>
                  {rollbackArmed ? '再按一次确认' : '回退到上一段'}
                </button>
                <button className={cx(css.btn, undoAccounts && css.toolOn)} data-vn-undo-accounts={undoAccounts ? '1' : '0'}
                  onClick={onToggleUndo}>段账一起退</button>
              </div>
              <span className={css.menuNote}>回退只撤最近收束的那一段；会话正文还留着，能重读、也能再推一遍。</span>
            </div>
            <div className={css.menuSec}>
              <span className={css.menuHead}>存档与设置</span>
              <div className={css.menuRow}>
                <button className={css.btn} onClick={onOpenSave}>存读档</button>
                <button className={css.btn} onClick={onSettings}>前往设置</button>
                {lastEnded ? <button className={css.btn} onClick={() => { onReopen(); setMenu(false) }}>撤最后一段</button> : null}
              </div>
            </div>
            <div className={css.menuSec}>
              <span className={css.menuHead}>这一段</span>
              <span className={css.menuNote}>{ev.phase} · {ev.group} · {ev.place} · {ev.day}</span>
              <span className={css.menuNote}>{freeEvent ? '自由时间：由操作员收尾。' : '收束由导演回执或人工落幕判定。'}</span>
            </div>
            </div>
            <div className={css.menuFoot}>
              <button className={css.btn} data-vn-menu-exit onClick={onExit}>退出剧情</button>
              <span className={css.menuNote}>Esc 关闭设置，回到舞台。</span>
            </div>
          </div>
        </div>
      ) : null}

      {cgOpen ? (
        <div className={css.overlay} data-vn-cg-panel>
          <div className={css.overlayTop}>
            <b>CG 鉴赏</b>
            <button className={css.iconBtn} onClick={() => setCgOpen(false)} aria-label="关闭 CG"><X size={15} weight="bold" /></button>
          </div>
          <div className={css.cgBody}>
            {cgUrl === undefined ? <p className={css.readerNote}>正在取图…</p> : null}
            {cgUrl === null ? <p className={css.readerNote}>这一册还没有可看的 CG。</p> : null}
            {cgUrl ? (
              <button className={css.cgCard} data-vn-cg-item onClick={() => setCgView(cgUrl)}>
                <img src={cgUrl} alt={GALLERY[0]!.name} />
                <span>{GALLERY[0]!.name}</span>
                <i>{GALLERY[0]!.note}</i>
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {cgView ? (
        <div className={css.cgView} onClick={() => setCgView(null)} data-vn-cg-view>
          <img src={cgView} alt={GALLERY[0]!.name} />
          <span>点击任意处关闭</span>
        </div>
      ) : null}

      {editor}
    </div>
  )
}

/* 台词里的关键词跳转交给旧的 Speech；这一层只把纯文本摊开。 */
function Text({ text }: { text: string }) {
  return <>{text}</>
}