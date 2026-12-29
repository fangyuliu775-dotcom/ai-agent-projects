import { ChromeFill } from './ChromeFill'
import { TermInput } from './TermInput'
import { exportKey, SubmitApplication } from './SubmitApplication'
import { named } from './jobSuggestions'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  AlertCircle, ArrowRight, Check, CheckCheck, CheckCircle2, Clock3, FileSearch, FileText, Layers,
  Paperclip, RefreshCw, RotateCcw, Sparkles, UploadCloud, Wand2,
} from 'lucide-react'
import {
  attachmentAccept, attachmentApi, formatBytes, inferAttachmentKind, type AttachmentInfo,
} from './api'
import type { BridgeJob } from './ChromeBridge'
import { ApplicationCopy } from './ApplicationCopy'
import { Dialog } from './Dialog'
import { JobDescriptionDialog } from './JobDescription'
import {
  matchingApi, type Answer, type BatchAnswerItem, type JDRewrite, type MatchField, type Report,
  type RewriteDecision, type Session, type Supplement, type Value,
} from './matching'

const sessionLabels = { in_progress: '进行中', completed: '已完成', cancelled: '已取消' }
function CollectionNote({ field }: { field: MatchField }) {
  if (!['combobox', 'select', 'listbox'].includes(field.kind)) return null
  const labels: Record<string, string> = {
    complete: '已读全表', partial: '部分选项', searchable: '可搜索', target_found: '已搜到候选',
    cascading: '级联候选', blocked: '读取受阻', unknown: '待现场查找',
  }
  return <span className="fill-item-ctx">{field.multiple ? '多选 · ' : ''}{labels[field.collection_status ?? 'unknown']} · {field.options.length} 项</span>
}
function ChoicePicker({ field, values, disabled, onChange, review = false }: {
  field: MatchField; values: string[]; disabled: boolean; onChange: (v: Value) => void; review?: boolean
}) {
  const [query, setQuery] = useState('')
  const pageSize = 100
  const [limit, setLimit] = useState(pageSize)
  const many = field.options.length > pageSize
  const multiple = field.kind === 'checkbox' || !!field.multiple
  const normalized = (v: string) => v.normalize('NFKC').toLowerCase().replace(/\s+/g, '')
  const needle = normalized(query)
  const matches = needle ? field.options.filter(v => normalized(v).includes(needle)) : field.options
  const visible = [...new Set([...values, ...matches.slice(0, limit)])]
  const remote = ['combobox', 'listbox'].includes(field.kind) &&
    (!field.options.length || ['searchable', 'partial', 'target_found'].includes(field.collection_status ?? ''))
  const canSearch = remote && !!query.trim() && !field.options.includes(query.trim()) && !values.includes(query.trim())
  return <div>
    {(many || remote) && <input className="fill-input" type="search" disabled={disabled}
      placeholder={remote ? '筛选或输入要在网页查找的准确名称' : '搜索全部选项'} maxLength={160}
      aria-label={field.label + '筛选'} value={query}
      onKeyDown={e => { if (e.key === 'Enter') e.preventDefault() }}
      onChange={e => { setQuery(e.target.value); setLimit(pageSize) }} />}
    {multiple && !review ? <div className="fill-chips">
      {visible.map(option => <label key={option} className="fill-chip">
        <input type="checkbox" disabled={disabled} checked={values.includes(option)}
          onChange={e => onChange(e.target.checked ? [...values, option] : values.filter(x => x !== option))} />
        {option}
      </label>)}
    </div> : <select className={'fill-input' + (review ? ' choice-review-select' : '')}
      aria-label={field.label + '官网选项'} multiple={multiple}
      value={multiple ? values : values[0] || ''} disabled={disabled}
      onChange={e => onChange(multiple ? Array.from(e.target.selectedOptions, o => o.value) : e.target.value)}>
      {!multiple && <option value="">请选择</option>}
      {visible.map(opt => <option key={opt} value={opt}>{opt}</option>)}
    </select>}
    {many && <span className="fill-item-ctx">匹配 {matches.length} 项</span>}
    {matches.length > limit && <button type="button" className="button subtle sm"
      onClick={() => setLimit(n => n + pageSize)}>显示更多</button>}
    {canSearch && <button type="button" className="button subtle sm" disabled={disabled}
      onClick={() => { onChange(multiple ? [...values, query.trim()] : query.trim()); setQuery('') }}>
      填写时在网页查找「{query.trim()}」
    </button>}
  </div>
}
const showValue = (value: Value) => Array.isArray(value) ? value.join('、') : value
const stamp = (s: string) => new Date(s).toLocaleString('zh-CN', { hour12: false })
const message = (error: unknown) => error instanceof Error ? error.message : '操作失败'
const idPattern = /^[a-f0-9]{32}$/
const initial = new URLSearchParams(window.location.hash.slice(1))
const hashId = (key: string) => { const value = initial.get(key) || ''; return idPattern.test(value) ? value : '' }
const isOther = (option: string) => /^(其他|其它|other(?:s|\s*\(?please specify\)?)?|其他\s*[（(]?请(?:注明|说明)[）)]?)$/iu.test(option.trim())
const isEditableWebField = (f: MatchField) => f.status === 'missing' || f.status === 'confirm' || f.status === 'application'

type RowDraft = {
  value: Value
  other: string
  syncLibrary: boolean
  dirty: boolean
}

function defaultDraft(field: MatchField): RowDraft {
  const evVal = field.evidence.find(e => e.source === 'resume' || e.source === 'supplement')?.value
  const fallback = !field.options.length && evVal ? evVal : ''
  return {
    value: field.answer ?? field.suggestion ?? fallback,
    other: field.other ?? '',
    syncLibrary: field.resolution === 'answered' ? Boolean(field.synced_to_master) : true,
    dirty: false,
  }
}

function hasFilledValue(value: Value): boolean {
  return Array.isArray(value) ? value.some(v => v.trim().length > 0) : value.trim().length > 0
}

function buildSubmitPayload(field: MatchField, draft: RowDraft): Answer {
  const checked = Array.isArray(draft.value) ? draft.value : draft.value ? [draft.value] : []
  const hasOther = !!field.options.length && checked.some(isOther)
  return {
    value: draft.value,
    ...(hasOther && draft.other.trim() ? { other: draft.other } : {}),
    save_for_future: field.reusable && draft.syncLibrary,
    sync_to_master: draft.syncLibrary,
    include_in_copy: false,
  }
}

function InlineFieldRow({ field, draft, busy, onDraft, save, skip }: {
  field: MatchField; draft: RowDraft; busy: boolean
  onDraft: (next: RowDraft) => void
  save: (answer: Answer) => Promise<void>; skip: () => Promise<void>
}) {
  const [err, setErr] = useState('')
  const options = field.options
  const checked = Array.isArray(draft.value) ? draft.value : draft.value ? [draft.value] : []
  const hasOther = !!options.length && checked.some(isOther)
  const inputType = ['email', 'tel', 'url', 'date', 'month', 'week', 'time', 'datetime-local', 'number'].includes(field.kind) ? field.kind : 'text'

  const setVal = (val: Value) => { setErr(''); onDraft({ ...draft, value: val, dirty: true }) }
  const setOther = (oth: string) => { setErr(''); onDraft({ ...draft, other: oth, dirty: true }) }
  const setSync = (syncLibrary: boolean) => { onDraft({ ...draft, syncLibrary, dirty: true }) }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!hasFilledValue(draft.value)) { setErr('请填写或选择内容'); return }
    setErr('')
    try {
      await save(buildSubmitPayload(field, draft))
    } catch (error) {
      setErr(message(error))
    }
  }

  return <form className={`fill-item${draft.dirty ? ' is-dirty' : ''}`} onSubmit={submit}>
    <div className="fill-item-top">
      <div className="fill-item-title">
        <strong>{field.label}</strong>
        <CollectionNote field={field} />
        {field.required && <span className="bridge-required required">必填</span>}
        {field.record?.title && <span className="fill-item-ctx">{field.record.title}</span>}
        {field.evidence[0] && field.resolution !== 'answered' && (
          <span className="fill-item-ctx">简历库：{showValue(field.evidence[0].value).slice(0, 32)}</span>
        )}
        {field.synced_to_master && <span className="match-tag matched">已入简历库</span>}
      </div>
      <span className={`match-tag ${field.resolution === 'answered' ? 'matched' : field.status}`}>
        {field.resolution === 'answered' ? '已补充' : field.resolution === 'skipped' ? '已跳过' : field.status === 'confirm' ? '待核对' : '待补充'}
      </span>
    </div>

    <div className="fill-item-control">
      {options.length || ['combobox','listbox'].includes(field.kind) ? (
        <ChoicePicker field={field} values={checked} disabled={busy} onChange={setVal} />
      ) : field.kind === 'textarea' || field.status === 'application' ? (
        <textarea className="fill-input" rows={3} maxLength={4000} value={checked[0] || ''} onChange={e => setVal(e.target.value)} placeholder="输入回填内容" />
      ) : (
        <TermInput term={field.standard_key} className="fill-input" type={inputType} step={inputType === 'number' ? 'any' : undefined}
          value={checked[0] || ''} maxLength={4000} onChange={e => setVal(e.target.value)} placeholder="输入回填内容" />
      )}
      {hasOther && <input className="fill-input" value={draft.other} maxLength={4000} onChange={e => setOther(e.target.value)} placeholder="补充说明" />}
    </div>

    {err && <p className="notice error" role="alert">{err}</p>}

    <div className="fill-item-foot">
      <label className="fill-reuse sync-switch">
        <input type="checkbox" checked={draft.syncLibrary} onChange={e => setSync(e.target.checked)} />
        同步至我的简历库
      </label>
      <div className="page-actions">
        {field.resolution === 'pending' && <button type="button" className="button subtle sm" disabled={busy} onClick={() => void skip()}>跳过</button>}
        <button type="submit" className="button secondary sm" disabled={busy}><Check size={14} />{field.resolution === 'answered' ? '更新' : '保存'}</button>
      </div>
    </div>
  </form>
}

function RewriteCard({ rw, busy, decide }: {
  rw: JDRewrite; busy: boolean; decide: (body: RewriteDecision) => Promise<void>
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(rw.edited_text || rw.suggested)
  const [err, setErr] = useState('')
  const finalPreview = rw.edited_text || rw.suggested

  async function accept(custom?: string) {
    setErr('')
    const text = custom !== undefined ? custom.trim() : draft.trim()
    if (!text) { setErr('内容不能为空'); return }
    try {
      await decide({ status: 'accepted', edited_text: text === rw.suggested ? null : text })
      setEditing(false)
    } catch (e) { setErr(message(e)) }
  }

  return <article className={`rewrite-card ${rw.status}`}>
    <div className="rewrite-head">
      <div className="rewrite-meta">
        <span className="fill-item-ctx">{[rw.section_label, rw.entry_title].filter(Boolean).join(' · ') || '简历内容'}</span>
        {rw.keywords.map(kw => <span key={kw} className="kw-pill">{kw}</span>)}
      </div>
      <span className={`match-tag ${rw.status === 'accepted' ? 'matched' : rw.status === 'ignored' ? '' : 'confirm'}`}>
        {rw.status === 'accepted' ? '已采纳' : rw.status === 'ignored' ? '已忽略' : '待确认'}
      </span>
    </div>

    <div className="rewrite-diff">
      <div className="diff-col before">
        <span className="diff-label">原表述</span>
        <p>{rw.original}</p>
      </div>
      <div className="diff-col after">
        <span className="diff-label">精修话术</span>
        {editing ? (
          <textarea className="fill-input" rows={4} maxLength={1200} value={draft} disabled={busy}
            onChange={e => setDraft(e.target.value)} />
        ) : (
          <p>{finalPreview}</p>
        )}
      </div>
    </div>

    {rw.missing_data_hint && (
      <div className="missing-data-bar">
        <AlertCircle size={14} />
        <span>可补充数据：{rw.missing_data_hint}</span>
      </div>
    )}

    {rw.rationale && <div className="rewrite-rationale">{rw.rationale}</div>}
    {err && <p className="notice error" role="alert">{err}</p>}

    <div className="fill-item-foot">
      <span />
      <div className="page-actions">
        {editing ? <>
          <button type="button" className="button subtle sm" disabled={busy} onClick={() => { setDraft(finalPreview); setEditing(false) }}>取消</button>
          <button type="button" className="button primary sm" disabled={busy} onClick={() => void accept(draft)}><Check size={14} />保存并采纳</button>
        </> : <>
          {rw.status !== 'ignored' && <button type="button" className="button subtle sm" disabled={busy} onClick={() => void decide({ status: 'ignored' })}>忽略</button>}
          {rw.status !== 'pending' && <button type="button" className="button subtle sm" disabled={busy} onClick={() => void decide({ status: 'pending' })}><RotateCcw size={13} />恢复</button>}
          <button type="button" className="button secondary sm" disabled={busy} onClick={() => { setDraft(finalPreview); setEditing(true) }}>编辑 / 填数据</button>
          {rw.status !== 'accepted' && <button type="button" className="button primary sm" disabled={busy} onClick={() => void accept(rw.suggested)}><Check size={14} />采纳到简历</button>}
        </>}
      </div>
    </div>
  </article>
}

function JDGapCard({ item, busy, save, skip, phrase }: {
  item: NonNullable<Report['jd']>['items'][number]; busy: boolean
  save: (value: string) => Promise<void>; skip: () => Promise<void>; phrase: () => Promise<{ text: string }>
}) {
  const [text, setText] = useState(item.answer ?? '')
  const [phrasing, setPhrasing] = useState(false)
  const [err, setErr] = useState('')
  const [editing, setEditing] = useState(false)

  async function condense() {
    setPhrasing(true); setErr('')
    try { setText((await phrase()).text) }
    catch (e) { setErr(message(e)) }
    finally { setPhrasing(false) }
  }

  return <article className="jd-item-card">
    <div className="jd-item-head">
      <strong>{item.requirement}</strong>
      <span className={`match-tag ${item.resolution === 'answered' ? 'matched' : item.status === 'partial' ? 'confirm' : 'missing'}`}>
        {item.resolution === 'answered' ? '已补充' : item.resolution === 'skipped' ? '已忽略' : item.status === 'partial' ? '可强化' : '待补充'}
      </span>
    </div>
    {item.quote && <div className="jd-quote">{item.quote}</div>}
    {item.suggestion && <div className="jd-suggestion">{item.suggestion}</div>}

    {editing ? <div className="jd-tailor-editor">
      <textarea className="fill-input" rows={3} maxLength={4000} value={text} disabled={busy || phrasing}
        onChange={e => setText(e.target.value)} placeholder="补充真实经历" />
      {err && <p className="notice error" role="alert">{err}</p>}
      <div className="page-actions">
        <button type="button" className="button primary sm" disabled={busy || phrasing || !text.trim()}
          onClick={() => void save(text.trim()).then(() => setEditing(false)).catch(e => setErr(message(e)))}>
          <Check size={14} />写入简历
        </button>
        {item.answer && text === item.answer && <button type="button" className="button secondary sm" disabled={busy || phrasing} onClick={() => void condense()}>
          <Wand2 size={14} />{phrasing ? '精简中…' : '精简表达'}
        </button>}
        <button type="button" className="button subtle sm" disabled={busy} onClick={() => setEditing(false)}>收起</button>
      </div>
    </div> : <div className="fill-item-foot">
      <span className="muted">{item.answer || ''}</span>
      <div className="page-actions">
        {item.resolution === 'pending' && <button type="button" className="button subtle sm" disabled={busy} onClick={() => void skip()}>忽略</button>}
        <button type="button" className="button secondary sm" disabled={busy} onClick={() => setEditing(true)}>{item.answer ? '编辑' : '补充经历'}</button>
      </div>
    </div>}
  </article>
}

function PeriodDate({ field, disabled, save }: {
  field: MatchField; disabled: boolean; save: (value: string) => void
}) {
  const current = String(field.answer || field.suggestion || '')
  const parts = current.match(/^(\d{4})[-./年](\d{1,2})[-./月](\d{1,2})[日号]?$/)
  const original = parts ? [parts[1], parts[2].padStart(2,'0'), parts[3].padStart(2,'0')].join('-') : ''
  const [value, setValue] = useState(original)
  const title = [field.record?.title, field.standard_label || field.label].filter(Boolean).join(' · ')
  return (
    <div className="choice-review-row">
      <div className="choice-review-meta">
        <strong>{title}</strong>
        <span className="fill-item-ctx">{field.answer ? '本次已确认' : '简历'} · {current}</span>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <input aria-label={title} type="date" min="1900-01-01" max="2199-12-31"
          disabled={disabled} value={value} onChange={e => setValue(e.currentTarget.value)} />
        <button type="button" className="button secondary sm" disabled={disabled || !value || original === value}
          onClick={() => save(value)}>仅本次使用</button>
      </div>
    </div>
  )
}

export function ResumeMatch() {
  const [jobs, setJobs] = useState<BridgeJob[]>([])
  const [jobId, setJobId] = useState(hashId('job'))
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [rowDrafts, setRowDrafts] = useState<Record<string, RowDraft>>({})
  const [jdTarget, setJdTarget] = useState<{ id: string; label: string; attachSessionId?: string } | null>(null)
  const [history, setHistory] = useState<Session[]>([])
  const [supplements, setSupplements] = useState<Supplement[]>([])
  const [attachments, setAttachments] = useState<AttachmentInfo[]>([])
  const [attUploadTarget, setAttUploadTarget] = useState<MatchField | null>(null)
  const attPickerRef = useRef<HTMLInputElement>(null)
  const [report, setReport] = useState<Report | null>(null)
  const [track, setTrack] = useState<'form' | 'jd'>('form')
  const [fieldFilter, setFieldFilter] = useState<'todo' | 'matched' | 'all'>('todo')
  const [copyOpen, setCopyOpen] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState<'start' | 'load' | 'change' | 'batch' | 'jd' | 'library' | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [dialog, setDialog] = useState<'library' | null>(null)

  function syncRowDrafts(current: Report, clearedKeys?: Set<string>) {
    setRowDrafts(prev => {
      const next: Record<string, RowDraft> = {}
      for (const f of current.fields) {
        if (!isEditableWebField(f)) continue
        const existing = prev[f.field_key]
        if (existing && existing.dirty && !(clearedKeys && clearedKeys.has(f.field_key))) {
          next[f.field_key] = existing
        } else {
          next[f.field_key] = defaultDraft(f)
        }
      }
      return next
    })
  }

  function update(current: Report, clearedKeys?: Set<string>) {
    const switched = report?.session_id !== current.session_id
    setReport(current)
    syncRowDrafts(current, switched ? new Set(current.fields.map(f => f.field_key)) : clearedKeys)
    window.history.replaceState(null, '', `#session=${current.session_id}`)
    setHistory(previous => [current, ...previous.filter(row => row.session_id !== current.session_id)])
    if (!current.page && current.jd) setTrack('jd')
    if (current.sync_summary) setNotice(current.sync_summary)
    else if (current.synced_master_version) setNotice(`已同步主简历 v${current.synced_master_version}`)
  }

  useEffect(() => {
    let active = true
    const loadJobs = async () => {
      try {
        const result = await window.applymateDesktop?.getChromeJobs()
        if (active && result?.ok) setJobs(result.data)
      } catch { /* offline */ }
    }
    void loadJobs()
    void attachmentApi.list().then(rows => { if (active) setAttachments(rows) }).catch(() => { /* optional */ })
    const timer = window.setInterval(loadJobs, 3000)
    void matchingApi.history().then(async rows => {
      if (!active) return
      setHistory(rows)
      const selected = hashId('session') || (!hashId('job') ? rows.find(row => row.status === 'in_progress')?.session_id : undefined)
      if (selected) { const current = await matchingApi.report(selected); if (active) update(current) }
    }).catch(err => { if (active) setError(message(err)) }).finally(() => { if (active) setLoaded(true) })
    return () => { active = false; window.clearInterval(timer) }
  }, [])

  const selectedJob = jobId || jobs[0]?.job_id || 'jd'
  const target = jobs.find(job => job.job_id === selectedJob)
  const incomplete = target && (!named(target.page.company) || !named(target.page.job_title))

  async function start() {
    setBusy('start'); setError(''); setNotice('')
    try {
      const next = await matchingApi.start(target?.job_id || '', drafts[selectedJob])
      update(next)
      setTrack(next.page ? 'form' : 'jd')
    } catch (err) { setError(message(err)) }
    finally { setBusy(null) }
  }

  async function attachJDToSession(sessionId: string, text: string) {
    setBusy('jd'); setError(''); setNotice('')
    try {
      const next = await matchingApi.attachJD(sessionId, text)
      update(next)
      setTrack('jd')
      setNotice('JD 匹配与话术建议已生成')
    } catch (err) { setError(message(err)) }
    finally { setBusy(null) }
  }

  async function open(sessionId: string) {
    setBusy('load'); setError(''); setNotice('')
    try { update(await matchingApi.report(sessionId)) }
    catch (err) { setError(message(err)) }
    finally { setBusy(null) }
  }

  async function runChange(operation: () => Promise<Report>, cleared?: string[], msg = '') {
    setBusy('change'); setNotice(''); setError('')
    try {
      const next = await operation()
      update(next, cleared ? new Set(cleared) : undefined)
      if (msg && !next.sync_summary && !next.synced_master_version) setNotice(msg)
      setDialog(null)
    } catch (err) { setError(message(err)); throw err }
    finally { setBusy(null) }
  }

  async function saveAllFilled() {
    if (!report) return
    const payloadItems: BatchAnswerItem[] = []
    for (const f of editableFields) {
      const d = rowDrafts[f.field_key] ?? defaultDraft(f)
      if (!hasFilledValue(d.value)) continue
      if (d.dirty || f.resolution !== 'answered') {
        payloadItems.push({ field_key: f.field_key, ...buildSubmitPayload(f, d) })
      }
    }
    if (!payloadItems.length) {
      // Allow re-syncing all currently filled fields if nothing is dirty
      for (const f of editableFields) {
        const d = rowDrafts[f.field_key] ?? defaultDraft(f)
        if (hasFilledValue(d.value)) payloadItems.push({ field_key: f.field_key, ...buildSubmitPayload(f, d) })
      }
    }
    if (!payloadItems.length) { setError('请先填写至少一项内容'); return }
    setBusy('batch'); setError(''); setNotice('')
    try {
      const next = await matchingApi.answerBatch(report.session_id, payloadItems)
      update(next, new Set(payloadItems.map(i => i.field_key)))
      setNotice(next.sync_summary ? `已一键更新 ${payloadItems.length} 项 · ${next.sync_summary}` : `已一键更新 ${payloadItems.length} 项`)
    } catch (err) {
      setError(message(err))
    } finally {
      setBusy(null)
    }
  }

  async function library() {
    setBusy('library'); setError('')
    try { setSupplements(await matchingApi.supplements()); setDialog('library') }
    catch (err) { setError(message(err)) }
    finally { setBusy(null) }
  }

  async function reuse(item: Supplement) {
    setBusy('library'); setError('')
    try {
      const updated = await matchingApi.reuse(item.key, !item.reusable)
      setSupplements(items => items.map(row => row.key === updated.key ? updated : row))
    } catch (err) { setError(message(err)) }
    finally { setBusy(null) }
  }

  async function uploadFieldAttachment(file?: File) {
    if (!file || !attUploadTarget) return
    const targetField = attUploadTarget
    setAttUploadTarget(null)
    setBusy('change'); setError(''); setNotice('')
    try {
      const kind = inferAttachmentKind(targetField.label)
      const saved = await attachmentApi.upload(file, kind, targetField.label)
      setAttachments(prev => [saved, ...prev.filter(x => x.id !== saved.id)])
      setNotice(`已同步「${saved.filename}」至简历附件库，回填时将自动上传`)
    } catch (err) {
      setError(message(err))
    } finally {
      setBusy(null)
    }
  }

  function matchAttachmentForField(field: MatchField): AttachmentInfo | null {
    if (!attachments.length) return null
    const kind = inferAttachmentKind(field.label)
    const exact = attachments.find(a => a.kind === kind)
    if (exact) return exact
    const lbl = field.label.toLowerCase()
    const byLbl = attachments.find(a => lbl.includes(a.label.toLowerCase()) || a.label.toLowerCase().includes(lbl))
    if (byLbl) return byLbl
    return kind === 'other' ? (attachments.find(a => a.kind === 'resume') ?? null) : null
  }

  let exported = ''
  try { if (report) exported = localStorage.getItem(exportKey(report.session_id)) || '' } catch { /* ignore */ }
  const disabled = !!busy || report?.status === 'cancelled'

  const webFields = report?.fields ?? []
  const fileFields = webFields.filter(f => f.kind === 'file')
  const matchedFields = webFields.filter(f => f.status === 'matched')
  const periodDates = matchedFields.filter(f => f.record && f.target_path && f.options.length === 0 &&
    ['text','date','combobox'].includes(f.kind) &&
    ['work_start','work_end','education_start','graduation','project_start','project_end'].includes(f.standard_key) &&
    ['start_date','end_date'].some(side => f.target_path === f.record!.path + '.' + side))
  const incompleteDates = periodDates.filter(f => !/^\d{4}[-./年]\d{1,2}[-./月]\d{1,2}[日号]?$/.test(String(f.answer || f.suggestion)))
  const matchedChoiceFields = matchedFields.filter(f => !periodDates.includes(f) && (f.options.length > 0 || ['combobox','listbox'].includes(f.kind)) && f.kind !== 'checkbox')
  const editableFields = webFields.filter(isEditableWebField)
  const pendingWebCount = editableFields.filter(f => f.resolution === 'pending').length
  const answeredWebCount = editableFields.filter(f => f.resolution === 'answered').length
  const readyFillCount = matchedFields.length + answeredWebCount
  const batchCandidateCount = editableFields.filter(f => {
    const d = rowDrafts[f.field_key] ?? defaultDraft(f)
    return hasFilledValue(d.value) && (d.dirty || f.resolution !== 'answered')
  }).length
  const totalFilledDrafts = editableFields.filter(f => hasFilledValue((rowDrafts[f.field_key] ?? defaultDraft(f)).value)).length

  const jd = report?.jd ?? null
  const jdItems = jd?.items ?? []
  const jdMatched = jdItems.filter(i => i.status === 'matched')
  const jdGaps = jdItems.filter(i => i.status !== 'matched')
  const jdRewrites = jd?.rewrites ?? []
  const acceptedRewrites = jdRewrites.filter(r => r.status === 'accepted').length
  const jdScore = jd ? (jd.score ?? (jdItems.length ? Math.round((jdMatched.length / jdItems.length) * 100) : 0)) : null

  return <main className="workspace match-workspace">
    <div className="page-heading">
      <h1>简历匹配</h1>
      <button className="button secondary" type="button" disabled={!!busy} onClick={() => void library()}>
        <Layers size={16} aria-hidden="true" />网申资料库
      </button>
    </div>

    {error && <p className="notice error" role="alert">{error}</p>}
    {notice && <p className="notice success" role="status"><CheckCircle2 size={16} aria-hidden="true" />{notice}</p>}

    <div className="match-layout">
      <div className="match-main">
        <section className="section-card match-bar">
          <div className="match-target-actions">
            <label className="visually-hidden" htmlFor="match-job">选择岗位</label>
            <select id="match-job" value={selectedJob} disabled={!!busy} onChange={e => setJobId(e.target.value)}>
              {jobId && jobId !== 'jd' && !target && <option value={jobId}>已选岗位（需重新发送）</option>}
              {jobs.map(job => <option key={job.job_id} value={job.job_id}>{job.page.company || job.page.domain} · {job.page.job_title || '未命名岗位'}</option>)}
              <option value="jd">仅分析 JD</option>
            </select>
            <button className="button secondary" type="button" disabled={!!busy || (!target && selectedJob !== 'jd')} onClick={() => {
              setJobId(selectedJob)
              setJdTarget({ id: selectedJob, label: target ? `${target.page.company || target.page.domain} · ${target.page.job_title || '未命名岗位'}` : '岗位 JD' })
            }}>
              <FileText size={15} />{drafts[selectedJob] ? '编辑 JD' : '添加 JD'}
            </button>
            <button className="button primary" type="button" disabled={!!busy || !!incomplete || !loaded || (!target && !(selectedJob === 'jd' && drafts.jd))} onClick={() => void start()}>
              <Sparkles size={15} aria-hidden="true" />{busy === 'start' ? '分析中…' : '开始匹配'}
            </button>
          </div>
          {drafts[selectedJob] && <span className="jd-chip"><FileText size={13} />JD 已就绪 · {drafts[selectedJob].length} 字</span>}
        </section>

        {incomplete && <p className="notice info">请先在<a href="/">工作台</a>补全公司和岗位名称</p>}
        {exported && report && !copyOpen && <SubmitApplication key={report.session_id} report={report} exported={exported} />}

        {loaded && !report && <div className="empty-state">
          <span className="empty-illustration"><FileSearch size={28} aria-hidden="true" /></span>
          <h2>选择岗位或添加 JD 开始匹配</h2>
          <a className="button secondary" href="/my-resume">查看主简历 <ArrowRight size={15} /></a>
        </div>}

        {report && <>
          <section className="section-card match-hero">
            <div className="match-report-heading">
              <div>
                <p className="match-kicker">{report.company || report.page?.domain || 'JD 定制'} · 主简历 v{report.resume_version_id}</p>
                <h2>{report.job_title || report.page?.title || '岗位简历定制'}</h2>
              </div>
              <div className="page-actions">
                <ChromeFill key={report.updated_at} report={report} disabled={!!busy} />
                <button type="button" className="button primary" disabled={disabled} onClick={() => setCopyOpen(true)}>
                  <FileText size={15} />预览与导出简历{acceptedRewrites > 0 ? ` (${acceptedRewrites})` : ''}
                </button>
                {!exported && <a className="button secondary" href={`/applications#match=${report.session_id}`}>加入投递</a>}
              </div>
            </div>

            <div className="track-tabs" role="tablist" aria-label="匹配模式">
              <button type="button" role="tab" className="track-tab" aria-selected={track === 'form'} onClick={() => setTrack('form')}>
                官网表单补填
                {report.page && <span className={`track-count ${pendingWebCount ? 'warn' : 'ok'}`}>
                  {pendingWebCount ? `${pendingWebCount} 待补` : `${readyFillCount} 就绪`}
                </span>}
              </button>
              <button type="button" role="tab" className="track-tab" aria-selected={track === 'jd'} onClick={() => setTrack('jd')}>
                JD 匹配与话术精修
                <span className="track-count brand">{jdScore != null ? `${jdScore} 分` : '添加 JD'}</span>
              </button>
            </div>
          </section>

          {track === 'form' && (
            report.page ? <>
              <div className="kpi-strip">
                <div className="kpi-card ok"><span>简历已命中</span><strong>{matchedFields.length}</strong></div>
                <div className="kpi-card warn"><span>待补充</span><strong>{pendingWebCount}</strong></div>
                <div className="kpi-card brand"><span>可一键回填</span><strong>{readyFillCount}</strong></div>
              </div>

              {fileFields.length > 0 && (
                <section className="section-card track-panel">
                  <input
                    ref={attPickerRef}
                    className="visually-hidden"
                    type="file"
                    accept={attachmentAccept}
                    tabIndex={-1}
                    onChange={e => {
                      const f = e.currentTarget.files?.[0]
                      e.currentTarget.value = ''
                      void uploadFieldAttachment(f)
                    }}
                  />
                  <div className="track-panel-head">
                    <h3><Paperclip size={15} style={{ verticalAlign: '-2px', marginRight: 6 }} />网页附件上传</h3>
                    <span className="count-tag">{fileFields.length} 项</span>
                  </div>
                  <div className="att-match-list">
                    {fileFields.map(field => {
                      const matched = matchAttachmentForField(field)
                      return (
                        <div key={field.field_key} className="att-match-row">
                          <div className="att-match-info">
                            <strong>{field.label}</strong>
                            {field.required && <span className="bridge-required required">必填</span>}
                            {matched ? (
                              <span className="match-tag matched">已同步：{matched.filename}（{formatBytes(matched.size)}）</span>
                            ) : (
                              <span className="match-tag missing">需上传</span>
                            )}
                          </div>
                          <button
                            type="button"
                            className={`button ${matched ? 'secondary' : 'primary'} sm`}
                            disabled={disabled}
                            onClick={() => {
                              setAttUploadTarget(field)
                              attPickerRef.current?.click()
                            }}
                          >
                            <UploadCloud size={14} />{matched ? '替换文件' : '上传并同步简历库'}
                          </button>
                        </div>
                      )
                    })}
                  </div>
                </section>
              )}

              {periodDates.length > 0 && (
                <details className="section-card track-panel" open={incompleteDates.length > 0}>
                  <summary style={{ cursor: 'pointer' }}>
                    <strong>经历日期核对</strong> · {periodDates.length} 项
                    {incompleteDates.length > 0 && ' · ' + incompleteDates.length + ' 项为至今或缺少具体日'}
                  </summary>
                  <p className="muted">官网要求具体日期时，可在这里确认真实年月日。只用于本次网页填写，不改主简历。官网支持“至今”时可以保留原值。</p>
                  <div className="choice-review-grid">
                    {periodDates.map(field => (
                      <PeriodDate key={[report.session_id,field.field_key,field.answer].join('/')}
                        field={field} disabled={disabled} save={value => void runChange(
                          () => matchingApi.answer(report.session_id, field.field_key, {
                            value, save_for_future: false, sync_to_master: false, include_in_copy: false,
                          }), [field.field_key], '日期已确认，仅用于本次填写。'
                        ).catch(() => undefined)} />
                    ))}
                  </div>
                </details>
              )}
              {matchedChoiceFields.length > 0 && (
                <section className="section-card track-panel">
                  <div className="track-panel-head">
                    <h3>官网下拉选项</h3>
                    <span className="count-tag">{matchedChoiceFields.length} 项已选</span>
                  </div>
                  <div className="choice-review-grid">
                    {matchedChoiceFields.map(field => {
                      const currentVal = typeof field.answer === 'string' && field.answer
                        ? field.answer
                        : typeof field.suggestion === 'string'
                          ? field.suggestion
                          : ''
                      const chosen = field.answer ?? field.suggestion
                      const selectedValues = Array.isArray(chosen) ? chosen : chosen ? [chosen] : []
                      const rawResumeVal = field.evidence[0]?.value ? showValue(field.evidence[0].value) : ''
                      const mappedDiff = rawResumeVal && currentVal && rawResumeVal !== currentVal
                      return (
                        <div key={field.field_key} className="choice-review-row">
                          <div className="choice-review-meta">
                            <strong>{field.record?.title ? `${field.record.title} · ` : ''}{field.label}</strong>
                            <CollectionNote field={field} />
                            {mappedDiff && <span className="fill-item-ctx">简历：{rawResumeVal}</span>}
                          </div>
                          <ChoicePicker review field={field} values={selectedValues} disabled={disabled}
                            onChange={val => {
                              if (!val.length) return
                              void runChange(
                                () => matchingApi.answer(report.session_id, field.field_key, {
                                  value: val,
                                  save_for_future: false,
                                  sync_to_master: false,
                                  include_in_copy: false,
                                }),
                                [field.field_key],
                                `已调整「${field.label}」为「${val}」`,
                              )
                            }}
                          />
                        </div>
                      )
                    })}
                  </div>
                </section>
              )}

              <section className="section-card track-panel">
                <div className="track-panel-head">
                  <h3>官网字段</h3>
                  <div className="filter-pills">
                    <button type="button" aria-pressed={fieldFilter === 'todo'} onClick={() => setFieldFilter('todo')}>待补充 ({editableFields.length})</button>
                    <button type="button" aria-pressed={fieldFilter === 'matched'} onClick={() => setFieldFilter('matched')}>已命中 ({matchedFields.length})</button>
                    <button type="button" aria-pressed={fieldFilter === 'all'} onClick={() => setFieldFilter('all')}>全部 ({webFields.length})</button>
                  </div>
                </div>

                {fieldFilter !== 'matched' && (
                  editableFields.length > 0 ? <>
                    <div className="fill-list">
                      {editableFields.map(field => (
                        <InlineFieldRow
                          key={`${report.session_id}:${field.field_key}`}
                          field={field}
                          draft={rowDrafts[field.field_key] ?? defaultDraft(field)}
                          busy={disabled}
                          onDraft={next => setRowDrafts(prev => ({ ...prev, [field.field_key]: next }))}
                          save={ans => runChange(() => matchingApi.answer(report.session_id, field.field_key, ans), [field.field_key], '已保存')}
                          skip={() => runChange(() => matchingApi.skip(report.session_id, field.field_key), [field.field_key])}
                        />
                      ))}
                    </div>

                    <div className="batch-footer">
                      <span className="muted">
                        {batchCandidateCount > 0 ? `已填待更新 ${batchCandidateCount} 项` : `共已填 ${totalFilledDrafts} 项`}
                      </span>
                      <button
                        type="button"
                        className="button primary"
                        disabled={disabled || totalFilledDrafts === 0}
                        onClick={() => void saveAllFilled()}
                      >
                        <CheckCheck size={16} />
                        {busy === 'batch' ? '正在更新并同步简历库…' : `一键更新全部（${batchCandidateCount || totalFilledDrafts} 项）`}
                      </button>
                    </div>
                  </> : <p className="match-empty"><CheckCircle2 size={16} />暂无待补充字段</p>
                )}

                {fieldFilter !== 'todo' && matchedFields.length > 0 && (
                  <div className="matched-grid">
                    {matchedFields.map(field => {
                      const val = field.answer ? showValue(field.answer) : field.suggestion ? showValue(field.suggestion) : '—'
                      const isLong = field.kind === 'textarea' || val.length > 48 || val.includes('\n')
                      return (
                        <div key={field.field_key} className={`matched-cell${isLong ? ' matched-cell-wide' : ''}`}>
                          <div className="matched-cell-head">
                            <span className="matched-cell-label">
                              {field.record?.title ? `${field.record.title} · ` : ''}{field.label}
                            </span>
                            <span className="match-tag matched">
                              {field.resolution === 'answered' ? '已调整' : field.evidence[0]?.source === 'supplement' ? '资料库命中' : '已命中'}
                            </span>
                          </div>
                          <div className={`matched-cell-val${isLong ? ' multiline' : ''}`}>{val}</div>
                        </div>
                      )
                    })}
                  </div>
                )}

                {fieldFilter === 'all' && webFields.some(f => f.status === 'manual' && f.kind !== 'file') && (
                  <details className="copy-details">
                    <summary>需官网手动确认（{webFields.filter(f => f.status === 'manual' && f.kind !== 'file').length}）</summary>
                    {webFields.filter(f => f.status === 'manual' && f.kind !== 'file').map(f => (
                      <div key={f.field_key}><strong>{f.label}</strong><span className="muted">{f.standard_label}</span></div>
                    ))}
                  </details>
                )}
              </section>
            </> : <div className="empty-state">
              <h2>未关联招聘网页</h2>
              <a className="button secondary" href="/">前往工作台选择浏览器岗位</a>
            </div>
          )}

          {track === 'jd' && (
            jd ? <>
              <section className="section-card jd-overview">
                <div className="jd-overview-top">
                  <div className="score-ring">
                    <strong>{jdScore}</strong>
                    <span>匹配度</span>
                  </div>
                  <div className="dim-grid">
                    {(jd.dimensions ?? []).map(dim => (
                      <div key={dim.name} className="dim-card">
                        <div className="dim-head"><span>{dim.name}</span><strong>{dim.score}</strong></div>
                        <div className="dim-bar"><i style={{ width: `${dim.score}%` }} /></div>
                        {dim.summary && <p>{dim.summary}</p>}
                      </div>
                    ))}
                  </div>
                </div>
                {(jd.strengths?.length ?? 0) > 0 && (
                  <div className="strength-row">
                    {jd.strengths!.map(s => <span key={s} className="strength-pill"><Check size={12} />{s}</span>)}
                  </div>
                )}
                <div className="jd-overview-foot">
                  <span className="muted">已采纳 {acceptedRewrites}/{jdRewrites.length} 条精修</span>
                  <button type="button" className="button secondary sm" disabled={disabled} onClick={() => setJdTarget({
                    id: selectedJob,
                    label: report.company && report.job_title ? `${report.company} · ${report.job_title}` : '岗位 JD',
                    attachSessionId: report.session_id,
                  })}>{busy === 'jd' ? '重新分析中…' : '更新 JD'}</button>
                </div>
              </section>

              {jdRewrites.length > 0 && (
                <section className="section-card track-panel">
                  <div className="track-panel-head">
                    <h3>简历话术精修</h3>
                    <span className="count-tag">{acceptedRewrites} / {jdRewrites.length} 已采纳</span>
                  </div>
                  <div className="jd-card-list">
                    {jdRewrites.map(rw => (
                      <RewriteCard
                        key={`${report.session_id}:${rw.id}:${rw.status}:${rw.edited_text ?? ''}`}
                        rw={rw}
                        busy={disabled}
                        decide={body => runChange(() => matchingApi.decideRewrite(report.session_id, rw.id, body))}
                      />
                    ))}
                  </div>
                </section>
              )}

              <section className="section-card track-panel">
                <div className="track-panel-head">
                  <h3>JD 要求对照</h3>
                  <span className="count-tag">{jdMatched.length} 已覆盖 · {jdGaps.length} 差距</span>
                </div>
                <div className="jd-card-list">
                  {jdGaps.map(item => {
                    const idx = jdItems.indexOf(item)
                    return <JDGapCard
                      key={`${report.session_id}:jd:${idx}:${item.resolution}`}
                      item={item}
                      busy={disabled}
                      phrase={() => matchingApi.phrase(report.session_id, idx)}
                      save={val => runChange(() => matchingApi.replyJD(report.session_id, idx, val))}
                      skip={() => runChange(() => matchingApi.replyJD(report.session_id, idx, null))}
                    />
                  })}
                  {jdMatched.length > 0 && <details className="copy-details">
                    <summary>已匹配要求（{jdMatched.length}）</summary>
                    {jdMatched.map(item => <div key={item.requirement}><strong>{item.requirement}</strong><span className="muted">{item.quote}</span></div>)}
                  </details>}
                  <details className="copy-details"><summary>JD 原文</summary><p className="jd-source">{jd.text}</p></details>
                </div>
              </section>
            </> : <div className="empty-state">
              <span className="empty-illustration"><Wand2 size={26} aria-hidden="true" /></span>
              <h2>添加岗位 JD，生成匹配度评估与话术精修</h2>
              <button type="button" className="button primary" disabled={!!busy} onClick={() => setJdTarget({
                id: selectedJob,
                label: report.company && report.job_title ? `${report.company} · ${report.job_title}` : '岗位 JD',
                attachSessionId: report.session_id,
              })}>{busy === 'jd' ? '分析中…' : '添加岗位 JD'}</button>
            </div>
          )}

          {copyOpen && <ApplicationCopy report={report} close={() => setCopyOpen(false)} />}
        </>}
      </div>

      <aside className="section-card match-history" aria-label="历史记录">
        <h2><Clock3 size={15} aria-hidden="true" />历史记录</h2>
        {history.length === 0 ? <p className="match-empty">暂无记录</p> : history.map(item => (
          <button className="match-history-item" type="button" key={item.session_id}
            aria-current={report?.session_id === item.session_id ? 'true' : undefined}
            disabled={!!busy} onClick={() => void open(item.session_id)}>
            <strong>{item.page_url ? item.job_title || '未命名岗位' : 'JD 定制'}</strong>
            <span>{item.page_url ? item.company || '未命名公司' : stamp(item.created_at)} · {sessionLabels[item.status]}</span>
          </button>
        ))}
      </aside>
    </div>

    {jdTarget && <JobDescriptionDialog initial={jdTarget.attachSessionId ? (report?.jd?.text || '') : (drafts[jdTarget.id] || '')} target={jdTarget.label}
      close={() => setJdTarget(null)} save={text => {
        const sid = jdTarget.attachSessionId
        setJdTarget(null)
        if (sid && text) { void attachJDToSession(sid, text); return }
        setDrafts(old => ({ ...old, [jdTarget.id]: text }))
      }} />}

    {dialog === 'library' && <Dialog title="网申资料库" close={() => setDialog(null)} busy={!!busy}>
      <div className="dialog-content">
        {supplements.length === 0 ? <p className="match-empty">暂无已保存资料</p> : supplements.map(item => (
          <div className="match-supplement" key={item.key}>
            <div><strong>{item.label}</strong><p className="muted">{showValue(item.value)}{item.other && ` · ${item.other}`}</p></div>
            <button className="button secondary sm" type="button" disabled={!!busy} onClick={() => void reuse(item)}>
              <RefreshCw size={13} />{item.reusable ? '停用' : '启用'}
            </button>
          </div>
        ))}
      </div>
    </Dialog>}
  </main>
}
