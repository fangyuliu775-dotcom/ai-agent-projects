import { useEffect, useRef, useState } from 'react'
import { ArrowDown, Check, ChevronRight, FileText, FileUp, GitCompareArrows, History as HistoryIcon, LoaderCircle, PenLine, UploadCloud } from 'lucide-react'
import { resumeApi, resumeExtensions, resumeFormatHint, type SavedResume } from './api'
import { Dialog } from './Dialog'
import { dateLabel, History } from './History'
import { SectionCard, SectionContent } from './ResumeSections'
import { changedSections, sections, type ResumeProfile, type SectionId } from './resume'

type Draft = {
  profile: ResumeProfile
  baseVersion: number | null
  source: 'upload' | 'edit'
  filename?: string
  warnings?: string[]
}
type Confirmation = { type: 'save' | 'discard' } | { type: 'upload'; file: File }
type Master = { status: 'loading' } | { status: 'failed'; message: string } | { status: 'ready'; value: SavedResume | null }
const draftKey = 'applymate.resume.draft.v1'
const maxFileBytes = 50 * 1024 * 1024
const resumeAccept = [...resumeExtensions, 'application/pdf', 'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document'].join(',')

function readDraft(): Draft | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(draftKey) ?? 'null')
    return value && (value.source === 'upload' || value.source === 'edit')
      && value.profile?.personal_info && sections.every(({ id }) => id in value.profile) ? value : null
  } catch {
    return null
  }
}

export function MyResume() {
  const [master, setMaster] = useState<Master>({ status: 'loading' })
  const [draft, setDraft] = useState<Draft | null>(readDraft)
  const [editing, setEditing] = useState<SectionId | null>(null)
  const [busy, setBusy] = useState<'parse' | 'save' | null>(null)
  const [error, setError] = useState('')
  const [confirmationError, setConfirmationError] = useState('')
  const [success, setSuccess] = useState('')
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null)
  const [history, setHistory] = useState(false)
  const [comparison, setComparison] = useState(false)
  const [loadAttempt, setLoadAttempt] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const current = master.status === 'ready' ? master.value : null
  const display = draft?.profile ?? current?.profile
  const diff = draft && current ? changedSections(current.profile, draft.profile) : []
  const staleDraft = draft && master.status === 'ready' && draft.baseVersion !== (current?.version_id ?? null)

  useEffect(() => {
    const controller = new AbortController()
    resumeApi.get(controller.signal).then((value) => {
      if (!controller.signal.aborted) setMaster({ status: 'ready', value })
    }).catch((reason: Error) => {
      if (!controller.signal.aborted) setMaster({ status: 'failed', message: reason.message })
    })
    return () => controller.abort()
  }, [loadAttempt])

  useEffect(() => {
    if (!draft) return
    const guard = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true }
    window.addEventListener('beforeunload', guard)
    return () => window.removeEventListener('beforeunload', guard)
  }, [draft])

  function keepDraft(next: Draft | null) {
    setDraft(next)
    try {
      if (next) sessionStorage.setItem(draftKey, JSON.stringify(next))
      else sessionStorage.removeItem(draftKey)
    } catch {
      if (next) setError('当前环境无法在刷新后保留草稿，请先保存再离开。')
    }
  }

  function startEdit(id: SectionId, jump = false) {
    if (busy || !display) return
    setSuccess('')
    if (!draft) keepDraft({ profile: display, baseVersion: current?.version_id ?? null, source: 'edit' })
    setEditing((open) => open === id && !jump ? null : id)
    if (jump) requestAnimationFrame(() => document.getElementById(`section-${id}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }))
  }

  async function parse(file: File) {
    setConfirmation(null)
    setBusy('parse')
    setError('')
    setSuccess('')
    try {
      const result = await resumeApi.parse(file)
      if (!result?.data) throw new Error('解析服务没有返回简历内容。')
      keepDraft({
        profile: result.data, baseVersion: current?.version_id ?? null,
        source: 'upload', filename: file.name, warnings: result.warnings,
      })
      setEditing(null)
      if (current) setComparison(true)
    } catch (reason) {
      setError((reason as Error).message)
    } finally {
      setBusy(null)
    }
  }

  function chooseFile(file?: File) {
    if (!file || busy || master.status !== 'ready') return
    setError('')
    setSuccess('')
    if (!resumeExtensions.some(ext => file.name.toLowerCase().endsWith(ext))) return setError(resumeFormatHint)
    if (file.size > maxFileBytes) return setError('文件超过 50 MB 上传上限。')
    if (!file.size) return setError('所选文件为空。')
    if (draft) return setConfirmation({ type: 'upload', file })
    void parse(file)
  }

  async function save() {
    if (!draft || busy || master.status !== 'ready') return
    setBusy('save')
    setConfirmationError('')
    try {
      const saved = await resumeApi.save(draft.profile)
      setMaster({ status: 'ready', value: saved })
      keepDraft(null)
      setEditing(null)
      setConfirmation(null)
      setComparison(false)
      setError('')
      setSuccess(`主简历已保存为版本 ${saved.version_id}。`)
    } catch (reason) {
      setConfirmationError(`${(reason as Error).message} 草稿仍然保留。`)
    } finally {
      setBusy(null)
    }
  }

  const openPicker = () => input.current?.click()
  const uploadLabel = current ? '上传新版本' : '上传简历'

  return <main className="workspace">
    <input ref={input} className="visually-hidden" type="file" accept={resumeAccept} tabIndex={-1}
      aria-label="简历文件" disabled={!!busy || master.status !== 'ready'} onChange={(event) => {
        const selected = event.currentTarget.files?.[0]
        event.currentTarget.value = ''
        chooseFile(selected)
      }} />
    <div className="page-heading">
      <div className="page-heading-text">
        <h1>主简历</h1>
        {current ? <p>最后更新 <time dateTime={current.updated_at}>{dateLabel(current.updated_at)}</time>
          <span className="meta-dot" aria-hidden="true">·</span> 版本 {current.version_id}</p>
          : <p>查看和管理你保存的主简历。</p>}
      </div>
      {display && <div className="page-actions">
        <button className="button secondary" onClick={openPicker} title="支持 PDF 和 Word（DOC、DOCX），最大 50 MB" disabled={!!busy || master.status !== 'ready'}><FileUp size={18} /> {uploadLabel}</button>
        {current && <button className="button secondary" onClick={() => setHistory(true)} disabled={!!busy}><HistoryIcon size={18} /> 版本历史</button>}
        {current && !draft && <button className="button primary" onClick={() => startEdit('personal_info', true)} disabled={!!busy}><PenLine size={17} /> 编辑简历</button>}
      </div>}
    </div>
    {master.status === 'loading' && <p role="status" className="notice info"><LoaderCircle className="spinner" size={19} /> 正在加载主简历…</p>}
    {master.status === 'failed' && <div className="notice error" role="alert">
      <span>{master.message}</span>
      <button className="button secondary" onClick={() => { setMaster({ status: 'loading' }); setLoadAttempt((n) => n + 1) }}>重试</button>
    </div>}
    {error && <p className="notice error" role="alert">{error}</p>}
    {success && <p className="notice success" role="status"><Check size={19} /> {success}</p>}
    {busy === 'parse' && <p className="notice info" role="status"><LoaderCircle className="spinner" size={19} /> 正在读取并解析简历…</p>}

    {!display && master.status === 'ready' && <section className="empty-state">
      <div className="empty-illustration" aria-hidden="true">
        <FileText size={53} strokeWidth={1.3} /><span><ArrowDown size={19} /></span>
      </div>
      <h2>上传你的第一份简历</h2>
      <p>上传后可检查并编辑提取结果，确认无误再保存。</p>
      <button className="button primary large" onClick={openPicker} disabled={!!busy}><UploadCloud size={20} /> 上传简历</button>
      <div className="file-types"><span>PDF</span><span>Word（DOC、DOCX）</span><span className="file-limit">最大 50 MB</span></div>
    </section>}

    {draft && <section className="draft-bar" aria-label="未保存的简历草稿">
      <div className="draft-copy">
        <span className="pill draft-pill">未保存</span>
        <strong>{draft.source === 'upload' ? '检查解析结果' : '编辑简历草稿'}</strong>
        {draft.filename && <span className="draft-filename">{draft.filename}</span>}
        {current && <button className="button subtle compare-trigger" disabled={!!busy} onClick={() => setComparison(true)}><GitCompareArrows size={17} /> {diff.length ? `查看 ${diff.length} 处区块改动` : '查看差异'}</button>}
      </div>
      <div className="draft-actions">
        <button className="button secondary" disabled={!!busy} onClick={() => setConfirmation({ type: 'discard' })}>放弃草稿</button>
        <button className="button primary" disabled={!!busy || master.status !== 'ready'} onClick={() => {
          setConfirmationError(''); setConfirmation({ type: 'save' })
        }}>保存为主简历</button>
      </div>
    </section>}
    {staleDraft && <p className="notice info">创建草稿后，主简历已有更新。请先检查差异，再确认保存。</p>}
    {!!draft?.warnings?.length && <ul className="notice info">{draft.warnings.map((warning, i) => <li key={i}>{warning}</li>)}</ul>}

    {display && <div className="resume-layout">
      <div className="resume-sections">
        {sections.map((section) => <SectionCard key={section.id} section={section} profile={display} editing={editing === section.id}
          changed={diff.includes(section)} locked={!!busy} onEdit={() => startEdit(section.id)}
          onChange={(profile) => { if (draft) keepDraft({ ...draft, profile }) }} />)}
      </div>
      <nav className="outline" aria-label="简历目录">
        <h2>简历目录</h2>
        {sections.map((section) => <a key={section.id} href={`#section-${section.id}`}>
          {section.title}{diff.includes(section) && <span className="outline-dot" aria-label="有改动" />}
        </a>)}
      </nav>
    </div>}

    {confirmation?.type === 'upload' && <Dialog title="替换当前草稿？" close={() => setConfirmation(null)}>
      <div className="dialog-content"><p>解析成功后会替换当前草稿，失败则保留草稿。已保存的主简历不会被覆盖。</p></div>
      <footer className="dialog-actions">
        <button className="button secondary" onClick={() => setConfirmation(null)}>取消</button>
        <button className="button primary" onClick={() => void parse(confirmation.file)}>解析新文件</button>
      </footer>
    </Dialog>}
    {confirmation?.type === 'discard' && <Dialog title="放弃当前草稿？" close={() => setConfirmation(null)}>
      <div className="dialog-content"><p>未保存的改动将丢失。已保存的主简历和历史版本会保留。</p></div>
      <footer className="dialog-actions">
        <button className="button secondary" onClick={() => setConfirmation(null)}>继续编辑</button>
        <button className="button danger" onClick={() => {
          keepDraft(null); setEditing(null); setConfirmation(null); setError(''); setSuccess('')
        }}>放弃草稿</button>
      </footer>
    </Dialog>}
    {confirmation?.type === 'save' && <Dialog title="保存为主简历？" close={() => setConfirmation(null)} busy={busy === 'save'}>
      <div className="dialog-content">
        <p>{current
          ? '此草稿将成为你的主简历。原来的简历仍可在版本历史中查看。'
          : '此草稿将成为你的主简历，并创建第一条历史记录。'}</p>
        {confirmationError && <p className="notice error" role="alert">{confirmationError}</p>}
      </div>
      <footer className="dialog-actions">
        <button className="button secondary" disabled={!!busy} onClick={() => setConfirmation(null)}>取消</button>
        <button className="button primary" disabled={!!busy} onClick={() => void save()}>{busy ? '正在保存…' : '确认保存'}</button>
      </footer>
    </Dialog>}
    {comparison && current && draft && <Dialog title="查看差异" close={() => setComparison(false)} kind="compare-dialog">
      <div className="dialog-content comparison">
        {!diff.length ? <p className="muted">这份草稿与已保存的主简历一致。</p> : diff.map(({ id, title }) => <section key={id} className="compare-section">
          <h3>{title}</h3>
          <div className="compare-columns">
            <div><h4>已保存版本 <ChevronRight size={15} /></h4><SectionContent profile={current.profile} id={id} /></div>
            <div><h4>草稿</h4><SectionContent profile={draft.profile} id={id} /></div>
          </div>
        </section>)}
      </div>
    </Dialog>}
    {history && <History currentId={current?.version_id} hasDraft={!!draft} close={() => setHistory(false)}
      onRestored={(saved) => {
        setMaster({ status: 'ready', value: saved }); setHistory(false); setError('')
        setSuccess(`已恢复版本 ${saved.restored_from_version_id}，并保存为版本 ${saved.version_id}。`)
      }} />}
  </main>
}
