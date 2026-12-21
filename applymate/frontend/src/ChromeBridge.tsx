import {named} from './jobSuggestions'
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
  text: '文本', email: '邮箱', tel: '电话', url: '网址', number: '数字', date: '日期', 'datetime-local': '日期和时间',
  month: '月份', week: '周', time: '时间', search: '搜索', textarea: '多行文本', select: '下拉选择',
  radio: '单选', checkbox: '复选', file: '文件上传', combobox: '自定义下拉框', listbox: '自定义选项列表', range: '范围滑块', color: '颜色选择',
}
const faultText = {
  offline: '请启动本地 FastAPI 服务。',
  configuration: '请确认 Native Host 已安装且本机连接密钥一致。',
  outdated: '请重启 FastAPI，加载新版浏览器连接接口。',
  missing: '这个岗位已不在列表中，可以从 Chrome 重新发送。',
  invalid: '名称格式有误，请输入普通文本，每项最多 300 字。',
  error: '本地服务暂时无法完成操作，请重试。',
}
const formatDate = (value: string) => new Date(value).toLocaleString('zh-CN', { hour12: false })
const jobTitle = (page: Page) => page.job_title || '岗位未识别'
const companyName = (page: Page) => page.company || '公司未识别'

function ArrangementBadge({ status }: { status: ArrangementStatus }) {
  const names = { pending: 'AI 整理中', ai: 'AI 已整理', local: '本地整理' }
  return <span className={`bridge-badge ${status}`}><Sparkles size={15} aria-hidden="true" />{names[status]}</span>
}

type JobActions = { onEdit: () => void; onDelete: () => void }

function JobCard({ job, onOpen, onEdit, onDelete }: JobActions & { job: BridgeJob; onOpen: () => void }) {
  return <article className="bridge-job-card" aria-label={`${companyName(job.page)} · ${jobTitle(job.page)}`}>
    <button type="button" className="bridge-job" data-job-id={job.job_id} onClick={onOpen}>
      <span className="bridge-job-icon"><Building2 size={27} aria-hidden="true" /></span>
      <span className="bridge-job-title">
        <span className="bridge-company">{companyName(job.page)}</span>
        <strong>{jobTitle(job.page)}</strong>
        <span className="bridge-job-meta"><span><Globe2 size={15} aria-hidden="true" />{job.page.domain}</span><span>{job.screening?.retained_keys.length ?? job.summary.total} 个可用字段</span></span>
      </span>
      <span className="bridge-job-end"><ArrangementBadge status={job.arrangement_status} /><ChevronRight size={20} aria-hidden="true" /></span>
    </button>
    <div className="bridge-job-controls">
      <button type="button" className="icon-button subtle" aria-label="编辑岗位" title="编辑岗位" onClick={onEdit}><Pencil size={18} aria-hidden="true" /></button>
      <button type="button" className="icon-button subtle bridge-job-delete" aria-label="删除岗位" title="删除岗位" onClick={onDelete}><Trash2 size={18} aria-hidden="true" /></button>
    </div>
  </article>
}

function OptionList({ options }: { options: ScanField['options'] }) {
  const render = (items: ScanField['options']) => <ul className="bridge-options">{items.map((option, index) => <li key={index}>{option.label}</li>)}</ul>
  return <>
    {render(options.slice(0, 12))}
    {options.length > 12 && <details className="bridge-extra-options"><summary>查看其余 {options.length - 12} 个选项</summary>{render(options.slice(12))}</details>}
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
      <span className="bridge-job-icon"><Building2 size={27} aria-hidden="true" /></span>
      <div>
        <p className="bridge-company">{companyName(scan.page)}</p>
        <h3>{jobTitle(scan.page)}</h3>
        <p className="bridge-job-meta"><span><Globe2 size={15} aria-hidden="true" />{scan.page.domain}</span><span>收到于 {formatDate(job.received_at)}</span></p>
      </div>
      <ArrangementBadge status={job.arrangement.status} />
    </header>
    {scan.page.title && <p className="bridge-source">原网页：{scan.page.title}</p>}
    <div className="match-scan-action page-actions">
      <a className="button primary" href={`/resume-match#job=${job.job_id}`}><ListChecks size={18} aria-hidden="true" />和主简历匹配</a>
      <a className="button secondary" href={`/applications#job=${job.job_id}`}>加入投递管理</a>
      <button type="button" className="button secondary" onClick={onEdit}><Pencil size={17} aria-hidden="true" />编辑岗位</button>
      <button type="button" className="button subtle bridge-job-delete" onClick={onDelete}><Trash2 size={17} aria-hidden="true" />删除岗位</button>
    </div>
    <dl className="bridge-stats">
      {([['可用字段', fieldsToShow.length], ['必填', fieldsToShow.filter(field => field.required).length], ['已去重', job.screening?.duplicates ?? 0], ['已隐藏未识别', job.screening?.unknown ?? scan.summary.unidentified]] as const)
        .map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>
    {scan.warnings.length > 0 && <details className="bridge-warnings"><summary>网页识别提示（{scan.warnings.length}）</summary>
      <ul>{scan.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul>
    </details>}
    {fieldsToShow.length ? <div className="bridge-groups">{groups.map(([id, title, Icon]) => {
      const fields = byCategory.get(id)
      if (!fields) return null
      return <section key={id} className="bridge-group" aria-labelledby={`bridge-group-${id}`}>
        <div className="bridge-group-heading">
          <span className="bridge-group-icon"><Icon size={20} aria-hidden="true" /></span>
          <h4 id={`bridge-group-${id}`}>{title}</h4><span>{fields.length} 项</span>
        </div>
        <ul className="bridge-fields">{fields.map((field) => <li key={field.field_key}>
          <div className="bridge-field-header">
            <div><strong>{field.label || '未识别字段'}</strong><span className={`bridge-required${field.required ? ' required' : ''}`}>{field.required ? '必填' : '选填'}</span></div>
            <span className="bridge-field-type">{fieldTypes[field.type] || '其他控件'}{field.label && ` · 置信度 ${Math.round(field.confidence * 100)}%`}</span>
          </div>
          {field.semantic_label
            ? <p className="bridge-source">标准语义：{field.semantic_label} · {field.semantic_source === 'ai' ? 'AI 页面理解' : field.semantic_source === 'component' ? '组件知识库' : '本地规则'} · {Math.round((field.semantic_confidence ?? 0) * 100)}%</p>
            : <p className="bridge-source">标准语义：待理解</p>}
          {field.options.length > 0 && <OptionList options={field.options} />}
          {!!field.accept?.length && <p className="bridge-source">接受格式：{field.accept.join('、')}</p>}
        </li>)}</ul>
      </section>
    })}</div> : <p className="bridge-help">当前页面没有可识别的字段。</p>}
  </div>
}

const instruction = '在 Chrome 侧边栏识别表单后，点击「发送到桌面端」。'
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
        setConnection(reason === 'offline' ? '桌面服务未启动' : '连接异常')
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
      setConnection('连接异常')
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
    if(action.kind==='edit'&&(!named(action.title)||!named(action.company))){setActionError('请补全公司和岗位名称。');return}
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
        setJobs([])
        setDetail(null)
        setSelection(null)
        setFeedback('已清除当前识别结果。')
      } else if (action.kind === 'delete') {
        setJobs(items => items.filter(job => job.job_id !== action.jobId))
        setDetail(job => job?.job_id === action.jobId ? null : job)
        setSelection(id => id === action.jobId ? null : id)
        setFeedback('已删除该岗位。')
      } else if (edit) {
        setJobs(items => items.map(job => job.job_id === edit.jobId ? { ...job, page: { ...job.page, ...edit.names } } : job))
        setDetail(job => job?.job_id === edit.jobId ? { ...job, payload: { ...job.payload, page: { ...job.payload.page, ...edit.names } } } : job)
        setFeedback('岗位名称已更新。')
      }
      setManagement(null)
    } catch {
      setActionError('操作未完成。请确认桌面应用和 FastAPI 都已重启，再试一次。')
    } finally {
      mutating.current = false
      setBusy(false)
      void refresh()
    }
  }

  return <section className="section-card browser-bridge" aria-labelledby="bridge-heading">
    <div className="bridge-header">
      <div className="bridge-heading"><span className="bridge-group-icon"><Wifi size={20} aria-hidden="true" /></span><h2 id="bridge-heading">浏览器连接</h2>
        <span className={`connection ${connection === '已连接' ? 'online' : connection === '未连接' ? '' : 'offline'}`} role="status">{connection}</span>
      </div>
      <div className="bridge-actions">
        <button type="button" className="icon-button subtle" aria-label="刷新状态" title="刷新状态" disabled={busy} onClick={() => { setFeedback(''); void refresh() }}><RefreshCw size={18} aria-hidden="true" /></button>
        <button type="button" className="icon-button subtle" aria-label="清除全部识别结果" title="清除全部识别结果" disabled={!jobs.length || busy} onClick={() => openManagement({ kind: 'clear' })}><X size={21} aria-hidden="true" /></button>
      </div>
    </div>
    {problemText && <p className="bridge-help" role="alert">{problemText}</p>}
    {feedback && <p className="bridge-help" role="status">{feedback}</p>}
    {selection ? <>
      <button ref={back} type="button" className="button subtle bridge-back" onClick={() => { setSelection(null); setDetail(null) }}><ArrowLeft size={17} aria-hidden="true" />返回岗位列表</button>
      {detail?.job_id === selection ? <JobDetail job={detail} {...jobActions(detail.job_id, detail.payload.page)} /> : <p className="bridge-help">正在读取岗位详情…</p>}
    </> : jobs.length ? <div className="bridge-list" ref={list}>
      <h3><ListChecks size={19} aria-hidden="true" />已接收岗位 <span>{jobs.length}</span></h3>
      {jobs.map((job) => <JobCard key={job.job_id} job={job} {...jobActions(job.job_id, job.page)} onOpen={() => { if(!named(job.page.company)||!named(job.page.job_title)) return jobActions(job.job_id,job.page).onEdit(); setDetail(null); setSelection(job.job_id) }} />)}
    </div> : <div className="bridge-empty"><ClipboardList size={30} aria-hidden="true" /><div><strong>暂未收到识别结果。</strong><p>{instruction}</p></div></div>}
    {management && <Dialog title={{ edit: '编辑岗位', delete: '删除岗位？', clear: '清除全部识别结果？' }[management.kind]} kind={management.kind === 'edit' ? 'job-editor' : ''} busy={busy} close={() => setManagement(null)}>
      <form onSubmit={event => { event.preventDefault(); void applyManagement(management) }}>
        <div className="dialog-content bridge-manage-content">
          {management.kind === 'edit' ? <div className="editor-fields bridge-edit-fields">
            <JobNameInput kind="company" value={management.company} recent={jobs.map(job => job.page.company)}
              disabled={busy} onChange={company => setManagement({ ...management, company })} />
            <JobNameInput kind="title" value={management.title} recent={jobs.map(job => job.page.job_title)}
              disabled={busy} onChange={title => setManagement({ ...management, title })} />
            <p>公司和岗位名称均为必填项，用于关联投递、面试准备和资料。</p>
          </div> : management.kind === 'delete' ? <>
            <p className="bridge-delete-target"><strong>{companyName(management.page)} · {jobTitle(management.page)}</strong></p>
            <p>该岗位及其扫描结果将从列表移除，已生成的匹配记录会保留。</p>
          </> : <p>清除当前会话中的全部岗位及其扫描结果？</p>}
          {actionError && <p className="notice error" role="alert">{actionError}</p>}
        </div>
        <footer className="dialog-actions">
          <button type="button" className="button secondary" autoFocus={management.kind !== 'edit'} disabled={busy} onClick={() => setManagement(null)}>取消</button>
          <button type="submit" className={`button ${management.kind === 'edit' ? 'primary' : 'danger'}`} disabled={busy}>
            {busy ? '处理中…' : { edit: '保存修改', delete: '确认删除', clear: '确认清除' }[management.kind]}
          </button>
        </footer>
      </form>
    </Dialog>}
  </section>
}
