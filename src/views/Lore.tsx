import { useMemo, useState } from 'react'
import { LORE } from '../data/lore'
import { MANUAL } from '../data/manual'
import { CHARACTERS } from '../data/chars'
import { SIDECAST } from '../data/sidecast'
import { DOSSIER } from '../data/dossiers'
import { ROSTER_GROUPS } from '../data/roster'
import { personOf } from '../data/castmeta'
import { TIMELINE } from '../data/timeline'
import { MAP_KIND_LABEL, MAP_LAYER_LABEL, MAP_NODES } from '../data/map'
import { FoldAll, FoldHead, useFolds } from '../components/Fold'
import { LoreManager } from './lorebook/LoreManager'

import css from './Lore.module.css'

type ThinkCat = '世界观' | '势力' | '概念' | '人物' | '事件' | '地点'

interface ThinkEntry {
  id: string
  cat: ThinkCat
  title: string
  sub: string
  body: string
  tags: string[]
  ref?: string
}

const CATS: { key: ThinkCat; label: string }[] = [
  { key: '世界观', label: '世界观 · 世界运行的规则' },
  { key: '势力', label: '势力 · 组织与机构' },
  { key: '概念', label: '概念 · 术语与法理' },
  { key: '人物', label: '人物 · 登场者档案' },
  { key: '事件', label: '事件 · 时间线与卷目' },
  { key: '地点', label: '地点 · 场所与危险度' },
]

/** 手册各节的折叠键（= 节的 id），给 FoldAll 用 */
const MANUAL_KEYS = MANUAL.map((s) => s.id)

function uniq(xs: (string | undefined)[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const x of xs) {
    const s = (x ?? '').trim()
    if (!s || seen.has(s)) continue
    seen.add(s)
    out.push(s)
  }
  return out
}

/** 人物条目：主役取 chars 的档案，协力者取卷首人物页，关系再叠一层 dossiers。 */
function personEntries(): ThinkEntry[] {
  const out: ThinkEntry[] = []
  for (const group of ROSTER_GROUPS) {
    for (const id of group.ids) {
      const p = personOf(id)
      if (!p) continue
      const core = CHARACTERS.find((c) => c.id === id)
      const side = SIDECAST.find((s) => s.id === id)
      const dossier = DOSSIER[id]
      const parts: string[] = []
      if (dossier?.persona) parts.push(dossier.persona)
      if (core?.bio) parts.push(core.bio)
      else if (side?.desc) parts.push(side.desc)
      if (dossier?.relations.length) parts.push('关系：' + dossier.relations.join(' '))
      const quote = core?.quote ?? side?.quote
      if (quote) parts.push('台词：「' + quote + '」')
      out.push({
        id: 'person-' + id,
        cat: '人物',
        title: p.name,
        sub: uniq([core?.callsign, core?.role ?? side?.role, group.label]).join(' · '),
        body: parts.join('\n\n'),
        tags: uniq([
          group.label,
          core?.division,
          core?.scar,
          core?.potential,
          side?.alias,
          side?.role,
          ...(p.names ?? []),
        ]),
        ref: core ? '档案 · 主役' : [side?.volLabel, side?.page].filter(Boolean).join(' · '),
      })
    }
  }
  return out
}

/** 事件条目：时间线即卷目索引，正文只取已整理好的 summary，不搬原文。 */
function eventEntries(): ThinkEntry[] {
  return TIMELINE.map((e) => {
    const who = (e.cast && e.cast.length ? e.cast : e.chars).map((id) => personOf(id)?.name ?? id)
    const body = e.summary + (who.length ? '\n\n在场：' + who.join('、') : '')
    return {
      id: 'event-' + e.id,
      cat: '事件',
      title: e.title,
      sub: uniq([e.place, e.day]).join(' · '),
      body,
      tags: uniq([e.group, e.phase, e.day, e.place, ...who]),
      ref: e.group + ' / ' + e.phase,
    }
  })
}

/** 地点条目：与「地点」世界书同一批节点，只取上图的地点（整图归属的 frame 不列）。 */
function placeEntries(): ThinkEntry[] {
  return MAP_NODES.filter((n) => !n.frame).map((n) => {
    const refs = [...(n.refs.events ?? []), ...(n.refs.codex ?? [])].filter(Boolean)
    return {
      id: 'place-' + n.id,
      cat: '地点',
      title: n.name,
      sub: uniq([MAP_LAYER_LABEL[n.layer], MAP_KIND_LABEL[n.kind]]).join(' · '),
      body: [
        n.note.trim(),
        '危险度：' + (n.threat == null ? '未标定' : n.threat + ' / 10'),
        n.r == null ? '' : 'R 值：' + n.r.toFixed(3),
      ].filter(Boolean).join('\n\n'),
      tags: uniq([MAP_LAYER_LABEL[n.layer], MAP_KIND_LABEL[n.kind], ...refs]),
      ref: refs.length ? '关联 · ' + refs.join('、') : undefined,
    }
  })
}

const CANON: ThinkEntry[] = LORE.map((l) => ({ ...l }))
const PEOPLE = personEntries()
const EVENTS = eventEntries()
const PLACES = placeEntries()
const ENTRIES: ThinkEntry[] = [...CANON, ...PEOPLE, ...EVENTS, ...PLACES]
const TOTAL = ENTRIES.length

export function Lore() {
  const [cat, setCat] = useState<ThinkCat>('世界观')
  const [query, setQuery] = useState('')
  const [openId, setOpenId] = useState<string | null>(null)
  /* 手册是「按需查阅」的文档，不是要通读的文章：默认折着，先给九行标题，
     要点哪一节再摊开哪一节。 */
  const folds = useFolds()

  const counts = useMemo(() => {
    const c: Record<string, number> = {}
    for (const e of ENTRIES) c[e.cat] = (c[e.cat] ?? 0) + 1
    return c
  }, [])

  const list = useMemo(() => {
    const q = query.trim().toLowerCase()
    const pool = ENTRIES.filter((e) => e.cat === cat)
    if (!q) return pool
    return pool.filter((e) => {
      const hay = [e.title, e.sub, e.body, e.ref ?? '', ...e.tags].join(' ')
      return hay.toLowerCase().includes(q)
    })
  }, [cat, query])

  const sel = list.find((e) => e.id === openId) ?? list[0]

  return (
    <div className="vpage">
      <div className="vhead">
        <div>
          <div className="vhead__kicker">DATA / THINK TANK</div>
          <h1>智库</h1>
          <div className="vhead__sub">
            本页即世界书管理器：上方管理与编辑内置八类世界书（人物、图鉴、势力、事件、作战、主角、文风、地点），
            可启用命中 / 浏览编辑 / 新建 / 删除 / 导出；世界书只在本终端内编译，不接收外部导入。
            下方为只读总览，按世界观、势力、概念、人物、事件、地点六类收录，共 {TOTAL} 条。
          </div>
        </div>
        <div className="vhead__right">
          <span className="chip">canon 词条 {LORE.length}</span>
          <span className="chip">总览 · {TOTAL} 条</span>
        </div>
      </div>

      {/* 世界书管理器（整页内嵌） */}
      <div className={css.secHead + ' ' + css.secHeadFirst}>
        <span className={css.secKicker}>WORLDINFO / MANAGER</span>
        <h2 className={css.secTitle}>世界书管理器</h2>
        <span className="chip">密级 · 委员会内部</span>
      </div>
      <LoreManager embedded />

      {/* 观测终端操作手册（文本教程）—— 讲这台终端怎么用，不是设定，故不进世界书 */}
      <div className={css.secHead}>
        <span className={css.secKicker}>MANUAL / OPERATION</span>
        <h2 className={css.secTitle}>观测终端操作手册</h2>
        <span className="chip">共 {MANUAL.length} 节 · 可照着做</span>
      </div>
      <FoldAll folds={folds} keys={MANUAL_KEYS} label={MANUAL.length + ' 节'}
        className={css.manualBar}
        hint={MANUAL.length + ' 节默认都折着：先看标题，点哪一节的抬头就摊开哪一节。'} />
      <div className={css.rows} data-manual>
        {MANUAL.map((s) => (
          <article key={s.id} className={css.mRow} data-sub={s.no} data-manual-section={s.id}>
            <FoldHead k={s.id} open={folds.isOpen(s.id)} folds={folds} className={css.mHead} plain>
              <h3 className={css.mTitle}>{s.title}</h3>
              <span className={css.mSub}>{s.no}</span>
              <span className={css.mRef}>{s.at}</span>
            </FoldHead>
            <div className={css.mBody} data-fold-body>
              <p className={css.mLead}><b>{s.lead}</b></p>
              <ol className={css.mList}>
                {s.items.map((t) => (
                  <li key={t} className={css.mItem}>{t}</li>
                ))}
              </ol>
            </div>
          </article>
        ))}
      </div>

      {/* 全库总览：世界观 / 势力 / 概念 / 人物 / 事件 */}
      <div className={css.secHead}>
        <span className={css.secKicker}>CANON / OVERVIEW</span>
        <h2 className={css.secTitle}>世界观测总览</h2>
        <span className={css.secNote}>只读陈列 · 内容编辑请在上方世界书管理器</span>
      </div>

      <div className={css.shell} data-think>
        <nav className={css.tree}>
          <div className={css.searchWrap}>
            <input
              className={css.searchInput}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索当前分类…"
              aria-label="搜索智库条目"
              data-think-search
            />
          </div>
          {CATS.map((c) => (
            <div key={c.key} className={css.treeGroup}>
              <button
                className={css.groupRow + ' ' + (cat === c.key ? css.groupOn : '')}
                onClick={() => { setCat(c.key); setOpenId(null) }}
                data-think-cat={c.key}
              >
                <span className={css.groupLabel}>{c.label}</span>
                <span className={css.groupNum}>{counts[c.key] ?? 0}</span>
              </button>
              {cat === c.key
                ? (list.length
                    ? list.map((l) => (
                        <button
                          key={l.id}
                          className={css.node + ' ' + (sel?.id === l.id ? css.nodeOn : '')}
                          data-sub={l.sub}
                          data-think-entry={l.id}
                          onClick={() => setOpenId(l.id)}
                        >
                          <span className={css.nodeTitle}>{l.title}</span>
                          <span className={css.nodeSub}>{l.sub}</span>
                        </button>
                      ))
                    : <span className={css.noHit}>没有匹配的条目。</span>)
                : null}
            </div>
          ))}
        </nav>

        <div className={css.read}>
          {sel ? (
            <article className={css.article}>
              <div className={css.articleHead}>
                <h3 className={css.articleTitle}>{sel.title}</h3>
                <span className={css.articleSub}>{sel.sub}</span>
                {sel.ref ? <span className={css.articleRef}>出处 {sel.ref}</span> : null}
              </div>
              {sel.body.split('\n').filter(Boolean).map((p, i) => (
                <p key={i} className={css.articleBody}>{p}</p>
              ))}
              <div className={css.articleTags}>
                {sel.tags.map((t) => (
                  <span key={t} className={css.tag}>{t}</span>
                ))}
              </div>
            </article>
          ) : (
            <div className={css.noArticle}>当前分类下没有条目。</div>
          )}
        </div>
      </div>
    </div>
  )
}
