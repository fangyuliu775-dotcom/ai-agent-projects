import { named } from './jobSuggestions'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ArrowLeft, BriefcaseBusiness, Building2, ChevronRight, ClipboardList, Globe2, GraduationCap,
  Layers, ListChecks, Paperclip, Pencil, RefreshCw, Sparkles, Target, Trash2, UserRound, Wifi, X,
} from 'lucide-react'
import { Dialog } from './Dialog'
import { JobNameInput } from './JobNameInput'

export type BridgeResponse<T> = { ok: true; data: T } | { ok: false; reason: 'offline' | 'configuration' | 'outdated' | 'missing' | 'invalid' | 'error' }
export type BridgeStatus = { connected: boolean; last_communication_at: string | null }
type Page = { url: string; domain: string; title: string; company: string | null; job_title: string | null }
type ScanSummary = { total: number; required: number; optional: number; unidentified: number }
type ScanField = {
  field_key: string
  label: string | null
  type: string
  required: boolean
  confidence: number
  options: { label: string }[]
  accept?: string[] | null
  semantic_key?: string | null
  semantic_label?: string | null
  semantic_confidence?: number | null
  semantic_source?: 'component' | 'knowledge_base' | 'context' | 'ai' | 'unresolved' | null
}
type ArrangementStatus = 'pending' | 'ai' | 'local'
type Screening = { retained_keys: string[]; duplicates: number; unknown: number }

const groups = [
  ['personal', '基本与联系信息', UserRound],
  ['education', '教育背景', GraduationCap],
  ['experience', '工作与项目经历', BriefcaseBusiness],
  ['skills', '技能与资质', Sparkles],
  ['preferences', '求职意向', Target],
  ['attachments', '上传材料', Paperclip],
  ['other', '其他字段', Layers],
] as const
type Category = (typeof groups)[number][0]

export type BridgeJob = {
  job_id: string
  received_at: string
  page: Page
  summary: ScanSummary
  screening?: Screening
  arrangement_status: ArrangementStatus
}
export type BridgeLatest = {
  job_id: string
  request_id: string
  received_at: string
  payload: { page: Page; summary: ScanSummary; fields: ScanField[]; warnings: string[] }
  arrangement: { status: ArrangementStatus; categories: Record<string, Category> }
  screening?: Screening
}
const fieldTypes: Record<string, string> = {
  text: '文本', email: '邮箱', tel: '电话', url: '网址', number: '数字', date: '日期', 'datetime-local': '日期时间',
  month: '月份', week: '周', time: '时间', search: '搜索', textarea: '多行文本', select: '下拉',
  radio: '单选', checkbox: '多选', file: '文件', combobox: '下拉', listbox: '列表', range: '滑块', color: '颜色',
}
const faultText = {
  offline: '本地服务未启动。',
  configuration: 'Native Host 配置异常。',
  outdated: '请重启后端服务。',
  missing: '岗位不存在。',
  invalid: '名称格式有误。',
  error: '操作失败，请重试。',
}
const formatDate = (value: string) => new Date(value).toLocaleString('zh-CN', { hour12: false })
const jobTitle = (page: Page) => page.job_title || '未命名岗位'
const companyName = (page: Page) => page.company || '未命名公司'

type JobActions = { onEdit: () => void; onDelete: () => void }

function JobCard({ job, onOpen, onEdit, onDelete }: JobActions & { job: BridgeJob; onOpen: () => void }) {
  const ready = named(job.page.company) && named(job.page.job_title)
  return <article className="bridge-job-card" aria-label={`${companyName(job.page)} · ${jobTitle(job.page)}`}>
    <button type="button" className="bridge-job" data-job-id={job.job_id} onClick={onOpen}>
      <span className="bridge-job-icon"><Building2 size={20} aria-hidden="true" /></span>
      <span className="bridge-job-title">
        <span className="bridge-company">{companyName(job.page)}</span>
        <strong>{jobTitle(job.page)}</strong>
        <span className="bridge-job-meta">
          <span><Globe2 size={13} aria-hidden="true" />{job.page.domain}</span>
          <span>{job.screening?.retained_keys.length ?? job.summary.total} 项字段</span>
        </span>
      </span>
      <span className="bridge-job-end"><ChevronRight size={17} aria-hidden="true" /></span>
    </button>
    <div className="bridge-job-controls">
      {ready && <a className="button primary sm" href={`/resume-match#job=${job.job_id}`}>开始匹配</a>}
      <button type="button" className="icon-button subtle" aria-label="编辑岗位" title="编辑岗位" onClick={onEdit}><Pencil size={15} aria-hidden="true" /></button>
      <button type="button" className="icon-button subtle bridge-job-delete" aria-label="删除岗位" title="删除岗位" onClick={onDelete}><Trash2 size={15} aria-hidden="true" /></button>
    </div>
  </article>
}

function OptionList({ options }: { options: ScanField['options'] }) {
  const render = (items: ScanField['options']) => <ul className="bridge-options">{items.map((option, index) => <li key={index}>{option.label}</li>)}</ul>
  return <>
    {render(options.slice(0, 12))}
    {options.length > 12 && <details className="bridge-extra-options"><summary>展开其余 {options.length - 12} 项</summary>{render(options.slice(12))}</details>}
  </>
}

function JobDetail({ job, onEdit, onDelete }: JobActions & { job: BridgeLatest }) {
  const scan = job.payload
  const retained = job.screening ? new Set(job.screening.retained_keys) : null
  const fieldsToShow = scan.fields.filter(field => field.label && (!retained || retained.has(field.field_key)))
  const known = new Set<Category>(groups.map(([id]) => id))
  const byCategory = new Map<Category, ScanField[]>()
  for (const field of fieldsToShow) {
    const choice = job.arrangement.categories[field.field_key]
    const category = known.has(choice) ? choice : 'other'
    const existing = byCategory.get(category)
    if (existing) existing.push(field)
    else byCategory.set(category, [field])
  }

  return <div className="bridge-detail">
    <header className="bridge-detail-heading">
      <span className="bridge-job-icon"><Building2 size={20} aria-hidden="true" /></span>
      <div>
        <p className="bridge-company">{companyName(scan.page)}</p>
        <h3>{jobTitle(scan.page)}</h3>
        <p className="bridge-job-meta"><span><Globe2 size={13} aria-hidden="true" />{scan.page.domain}</span><span>{formatDate(job.received_at)}</span></p>
      </div>
    </header>
    <div className="match-scan-action page-actions">
      <a className="button primary" href={`/resume-match#job=${job.job_id}`}><ListChecks size={16} aria-hidden="true" />进入简历匹配</a>
      <a className="button secondary" href={`/applications#job=${job.job_id}`}>加入投递</a>
      <button type="button" className="button secondary" onClick={onEdit}><Pencil size={15} aria-hidden="true" />编辑</button>
      <button type="button" className="button subtle bridge-job-delete" onClick={onDelete}><Trash2 size={15} aria-hidden="true" />删除</button>
    </div>
    <dl className="bridge-stats">
      {([['总字段', fieldsToShow.length], ['必填', fieldsToShow.filter(field => field.required).length], ['选填', fieldsToShow.filter(field => !field.required).length]] as const)
        .map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>
    {scan.warnings.length > 0 && <details className="bridge-warnings"><summary>提示（{scan.warnings.length}）</summary>
      <ul>{scan.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul>
    </details>}
    {fieldsToShow.length > 0 && <div className="bridge-groups">{groups.map(([id, title, Icon]) => {
      const fields = byCategory.get(id)
      if (!fields) return null
      return <section key={id} className="bridge-group" aria-labelledby={`bridge-group-${id}`}>
        <div className="bridge-group-heading">
          <span className="bridge-group-icon"><Icon size={15} aria-hidden="true" /></span>
          <h4 id={`bridge-group-${id}`}>{title}</h4><span>{fields.length}</span>
        </div>
        <ul className="bridge-fields">{fields.map((field) => <li key={field.field_key}>
          <div className="bridge-field-header">
            <div><strong>{field.label}</strong><span className={`bridge-required${field.required ? ' required' : ''}`}>{field.required ? '必填' : '选填'}</span></div>
            <span className="bridge-field-type">{fieldTypes[field.type] || '其他'}</span>
          </div>
          {field.options.length > 0 && <OptionList options={field.options} />}
          {!!field.accept?.length && <p className="bridge-source">{field.accept.join(' / ')}</p>}
        </li>)}</ul>
      </section>
    })}</div>}
  </div>
}

type JobManagement =
  | { kind: 'edit'; jobId: string; company: string; title: string }
  | { kind: 'delete'; jobId: string; page: Page }
  | { kind: 'clear' }

export function ChromeBridge() {
  const desktop = window.applymateDesktop
  const [connection, setConnection] = useState('未连接')
  const [problemText, setProblemText] = useState('')
  const [jobs, setJobs] = useState<BridgeJob[]>([])
  const [selection, setSelection] = useState<string | null>(null)
  const [detail, setDetail] = useState<BridgeLatest | null>(null)
  const [management, setManagement] = useState<JobManagement | null>(null)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState('')
  const [feedback, setFeedback] = useState('')
  const generation = useRef(0)
  const mutating = useRef(false)
  const back = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const lastOpened = useRef<string | null>(null)

  const refresh = useCallback(async () => {
    if (!desktop || mutating.current) return
    const current = ++generation.current
    try {
      const [status, catalog, selected] = await Promise.all([
        desktop.getChromeStatus(), desktop.getChromeJobs(), selection ? desktop.getChromeJob(selection) : null,
      ])
      if (current !== generation.current) return
      if (!status.ok || !catalog.ok || selected?.ok === false) {
        const reason = !status.ok ? status.reason : !catalog.ok ? catalog.reason : selected?.ok === false ? selected.reason : 'error'
        setConnection(reason === 'offline' ? '未启动' : '异常')
        setProblemText(faultText[reason])
        if (reason === 'offline' || reason === 'configuration') { setJobs([]); setDetail(null); setSelection(null) }
        return
      }
      setConnection(status.data.connected ? '已连接' : '未连接')
      setProblemText('')
      setJobs(catalog.data)
      setDetail(selected?.data ?? null)
      if (selection && !catalog.data.some((job) => job.job_id === selection)) setSelection(null)
    } catch {
      if (current !== generation.current) return
      setConnection('异常')
      setProblemText(faultText.error)
    }
  }, [desktop, selection])

  useEffect(() => {
    if (!desktop) return
    void refresh()
    const timer = window.setInterval(refresh, 1500)
    return () => { ++generation.current; window.clearInterval(timer) }
  }, [desktop, refresh])

  useEffect(() => {
    if (selection) {
      lastOpened.current = selection
      back.current?.focus()
    } else if (lastOpened.current) {
      list.current?.querySelector<HTMLButtonElement>(`[data-job-id="${lastOpened.current}"]`)?.focus()
      lastOpened.current = null
    }
  }, [selection])

  if (!desktop) return null

  function openManagement(action: JobManagement) {
    setManagement(action)
    setActionError('')
    setFeedback('')
  }

  function jobActions(jobId: string, page: Page): JobActions {
    return {
      onEdit: () => openManagement({ kind: 'edit', jobId, company: page.company ?? '', title: page.job_title ?? '' }),
      onDelete: () => openManagement({ kind: 'delete', jobId, page }),
    }
  }

  async function applyManagement(action: JobManagement) {
    if (!desktop || mutating.current) return
    if (action.kind === 'edit' && (!named(action.title) || !named(action.company))) { setActionError('请填写公司和岗位名称。'); return }
    mutating.current = true
    ++generation.current
    setBusy(true)
    setActionError('')
    try {
      const edit = action.kind === 'edit'
        ? { jobId: action.jobId, names: { company: action.company.trim() || null, job_title: action.title.trim() || null } }
        : null
      const result = edit
        ? await desktop.editChromeJob(edit.jobId, edit.names.company, edit.names.job_title)
        : action.kind === 'delete' ? await desktop.deleteChromeJob(action.jobId) : await desktop.clearChromeLatest()
      if (!result.ok) {
        setActionError(faultText[result.reason])
        return
      }
      if (action.kind === 'clear') {
        setJobs([]); setDetail(null); setSelection(null); setFeedback('已清空')
      } else if (action.kind === 'delete') {
        setJobs(items => items.filter(job => job.job_id !== action.jobId))
        setDetail(job => job?.job_id === action.jobId ? null : job)
        setSelection(id => id === action.jobId ? null : id)
      } else if (edit) {
        setJobs(items => items.map(job => job.job_id === edit.jobId ? { ...job, page: { ...job.page, ...edit.names } } : job))
        setDetail(job => job?.job_id === edit.jobId ? { ...job, payload: { ...job.payload, page: { ...job.payload.page, ...edit.names } } } : job)
      }
      setManagement(null)
    } catch {
      setActionError('操作失败，请重试。')
    } finally {
      mutating.current = false
      setBusy(false)
      void refresh()
    }
  }

  return <section className="section-card browser-bridge" aria-labelledby="bridge-heading">
    <div className="bridge-header">
      <div className="bridge-heading">
        <span className="bridge-group-icon"><Wifi size={16} aria-hidden="true" /></span>
        <h2 id="bridge-heading">浏览器岗位</h2>
        <span className={`connection ${connection === '已连接' ? 'online' : connection === '未连接' ? '' : 'offline'}`} role="status">{connection}</span>
      </div>
      <div className="bridge-actions">
        <button type="button" className="icon-button subtle" aria-label="刷新" title="刷新" disabled={busy} onClick={() => { setFeedback(''); void refresh() }}><RefreshCw size={15} aria-hidden="true" /></button>
        <button type="button" className="icon-button subtle" aria-label="清空" title="清空" disabled={!jobs.length || busy} onClick={() => openManagement({ kind: 'clear' })}><X size={16} aria-hidden="true" /></button>
      </div>
    </div>
    {problemText && <p className="notice error" role="alert">{problemText}</p>}
    {feedback && <p className="notice success" role="status">{feedback}</p>}
    {selection ? <>
      <button ref={back} type="button" className="button subtle sm bridge-back" onClick={() => { setSelection(null); setDetail(null) }}><ArrowLeft size={15} aria-hidden="true" />返回列表</button>
      {detail?.job_id === selection ? <JobDetail job={detail} {...jobActions(detail.job_id, detail.payload.page)} /> : <p className="bridge-help">加载中…</p>}
    </> : jobs.length ? <div className="bridge-list" ref={list}>
      {jobs.map((job) => <JobCard key={job.job_id} job={job} {...jobActions(job.job_id, job.page)} onOpen={() => { if (!named(job.page.company) || !named(job.page.job_title)) return jobActions(job.job_id, job.page).onEdit(); setDetail(null); setSelection(job.job_id) }} />)}
    </div> : <div className="bridge-empty"><ClipboardList size={22} aria-hidden="true" /><strong>暂无来自浏览器的岗位</strong></div>}

    {management && <Dialog title={{ edit: '编辑岗位', delete: '删除岗位', clear: '清空岗位列表' }[management.kind]} kind={management.kind === 'edit' ? 'job-editor' : ''} busy={busy} close={() => setManagement(null)}>
      <form onSubmit={event => { event.preventDefault(); void applyManagement(management) }}>
        <div className="dialog-content bridge-manage-content">
          {management.kind === 'edit' ? <div className="editor-fields bridge-edit-fields">
            <JobNameInput kind="company" value={management.company} recent={jobs.map(job => job.page.company)}
              disabled={busy} onChange={company => setManagement({ ...management, company })} />
            <JobNameInput kind="title" value={management.title} recent={jobs.map(job => job.page.job_title)}
              disabled={busy} onChange={title => setManagement({ ...management, title })} />
          </div> : management.kind === 'delete' ? (
            <p className="bridge-delete-target"><strong>{companyName(management.page)} · {jobTitle(management.page)}</strong></p>
          ) : <p>清空全部已接收岗位？</p>}
          {actionError && <p className="notice error" role="alert">{actionError}</p>}
        </div>
        <footer className="dialog-actions">
          <button type="button" className="button secondary" autoFocus={management.kind !== 'edit'} disabled={busy} onClick={() => setManagement(null)}>取消</button>
          <button type="submit" className={`button ${management.kind === 'edit' ? 'primary' : 'danger'}`} disabled={busy}>
            {busy ? '处理中…' : { edit: '保存', delete: '删除', clear: '清空' }[management.kind]}
          </button>
        </footer>
      </form>
    </Dialog>}
  </section>
}
