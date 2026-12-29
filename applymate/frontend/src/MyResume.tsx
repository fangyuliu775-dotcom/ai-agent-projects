import { useEffect, useRef, useState } from 'react'
import { ArrowDown, Check, ChevronRight, Database, FileText, FileUp, GitCompareArrows, History as HistoryIcon, LoaderCircle, Paperclip, PenLine, Plus, Trash2, UploadCloud } from 'lucide-react'
import {
  attachmentAccept, attachmentApi, attachmentKindLabels, formatBytes, resumeApi, resumeExtensions, resumeFormatHint,
  type AttachmentInfo, type AttachmentKind, type SavedResume,
} from './api'
import { Dialog } from './Dialog'
import { dateLabel, History } from './History'
import { matchingApi, type Supplement } from './matching'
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
  const [supplements, setSupplements] = useState<Supplement[]>([])
  const [suppEditor, setSuppEditor] = useState<{ key?: string; label: string; value: string } | null>(null)
  const [suppBusy, setSuppBusy] = useState(false)
  const [attachments, setAttachments] = useState<AttachmentInfo[]>([])
  const [attKind, setAttKind] = useState<AttachmentKind>('resume')
  const [attBusy, setAttBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const attInput = useRef<HTMLInputElement>(null)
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
    void matchingApi.supplements().then(rows => {
      if (!controller.signal.aborted) setSupplements(rows)
    }).catch(() => { /* optional */ })
    void attachmentApi.list(controller.signal).then(rows => {
      if (!controller.signal.aborted) setAttachments(rows)
    }).catch(() => { /* optional */ })
    return () => controller.abort()
  }, [loadAttempt])

  async function uploadAttachment(file?: File) {
    if (!file) return
    setAttBusy(true); setError(''); setSuccess('')
    try {
      const saved = await attachmentApi.upload(file, attKind, attachmentKindLabels[attKind])
      setAttachments(prev => [saved, ...prev.filter(x => x.id !== saved.id)])
      setSuccess(`已上传附件：${saved.filename}`)
    } catch (e) { setError((e as Error).message) }
    finally { setAttBusy(false) }
  }

  async function removeAttachment(id: string) {
    setAttBusy(true); setError('')
    try {
      await attachmentApi.remove(id)
      setAttachments(prev => prev.filter(x => x.id !== id))
    } catch (e) { setError((e as Error).message) }
    finally { setAttBusy(false) }
  }

  async function saveSupplement() {
    if (!suppEditor || !suppEditor.label.trim() || !suppEditor.value.trim()) return
    setSuppBusy(true); setError('')
    try {
      const saved = suppEditor.key
        ? await matchingApi.updateSupplement(suppEditor.key, { label: suppEditor.label.trim(), value: suppEditor.value.trim(), reusable: true })
        : await matchingApi.createSupplement({ label: suppEditor.label.trim(), value: suppEditor.value.trim(), reusable: true })
      setSupplements(prev => [saved, ...prev.filter(x => x.key !== saved.key)])
      setSuppEditor(null)
    } catch (e) { setError((e as Error).message) }
    finally { setSuppBusy(false) }
  }

  async function removeSupplement(key: string) {
    setSuppBusy(true); setError('')
    try {
      await matchingApi.deleteSupplement(key)
      setSupplements(prev => prev.filter(x => x.key !== key))
    } catch (e) { setError((e as Error).message) }
    finally { setSuppBusy(false) }
  }

  async function toggleSupplement(item: Supplement) {
    setSuppBusy(true); setError('')
    try {
      const updated = await matchingApi.reuse(item.key, !item.reusable)
      setSupplements(prev => prev.map(x => x.key === updated.key ? updated : x))
    } catch (e) { setError((e as Error).message) }
    finally { setSuppBusy(false) }
  }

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
        {current && <p>版本 {current.version_id}<span className="meta-dot" aria-hidden="true">·</span><time dateTime={current.updated_at}>{dateLabel(current.updated_at)}</time></p>}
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

        <section id="section-knowledge" className="section-card">
          <div className="section-heading">
            <div className="section-title">
              <span className="section-icon"><Database size={16} aria-hidden="true" /></span>
              <h3>网申资料库</h3>
              <span className="count-tag">{supplements.length} 项</span>
            </div>
            <button type="button" className="button secondary sm" disabled={suppBusy} onClick={() => setSuppEditor({ label: '', value: '' })}>
              <Plus size={14} />新增资料
            </button>
          </div>
          <div className="section-body">
            {suppEditor && (
              <div className="kb-editor">
                <input className="fill-input" placeholder="字段名称（如 意向城市、可入职时间）" maxLength={100}
                  value={suppEditor.label} onChange={e => setSuppEditor({ ...suppEditor, label: e.target.value })} />
                <input className="fill-input" placeholder="内容" maxLength={4000}
                  value={suppEditor.value} onChange={e => setSuppEditor({ ...suppEditor, value: e.target.value })} />
                <div className="page-actions">
                  <button type="button" className="button subtle sm" disabled={suppBusy} onClick={() => setSuppEditor(null)}>取消</button>
                  <button type="button" className="button primary sm" disabled={suppBusy || !suppEditor.label.trim() || !suppEditor.value.trim()} onClick={() => void saveSupplement()}>保存</button>
                </div>
              </div>
            )}
            {supplements.length === 0 ? (
              <p className="muted">暂无网申复用资料</p>
            ) : (
              <div className="kb-grid">
                {supplements.map(item => (
                  <div key={item.key} className={`kb-item${item.reusable ? '' : ' is-off'}`}>
                    <div className="kb-item-main">
                      <strong>{item.label}</strong>
                      <span>{Array.isArray(item.value) ? item.value.join('、') : item.value}{item.other ? ` · ${item.other}` : ''}</span>
                    </div>
                    <div className="kb-item-actions">
                      <button type="button" className="button subtle sm" disabled={suppBusy} onClick={() => void toggleSupplement(item)}>
                        {item.reusable ? '已启用' : '已停用'}
                      </button>
                      <button type="button" className="icon-button subtle" aria-label="编辑" disabled={suppBusy}
                        onClick={() => setSuppEditor({ key: item.key, label: item.label, value: Array.isArray(item.value) ? item.value.join('、') : item.value })}>
                        <PenLine size={14} />
                      </button>
                      <button type="button" className="icon-button subtle bridge-job-delete" aria-label="删除" disabled={suppBusy}
                        onClick={() => void removeSupplement(item.key)}>
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        <section id="section-attachments" className="section-card">
          <input
            ref={attInput}
            className="visually-hidden"
            type="file"
            accept={attachmentAccept}
            tabIndex={-1}
            disabled={attBusy}
            onChange={(e) => {
              const f = e.currentTarget.files?.[0]
              e.currentTarget.value = ''
              void uploadAttachment(f)
            }}
          />
          <div className="section-heading">
            <div className="section-title">
              <span className="section-icon"><Paperclip size={16} aria-hidden="true" /></span>
              <h3>附件材料库</h3>
              <span className="count-tag">{attachments.length} 项</span>
            </div>
            <div className="page-actions">
              <select
                className="att-kind-select"
                aria-label="附件类型"
                value={attKind}
                disabled={attBusy}
                onChange={e => setAttKind(e.target.value as AttachmentKind)}
              >
                {(Object.keys(attachmentKindLabels) as AttachmentKind[]).map(k => (
                  <option key={k} value={k}>{attachmentKindLabels[k]}</option>
                ))}
              </select>
              <button type="button" className="button secondary sm" disabled={attBusy} onClick={() => attInput.current?.click()}>
                <UploadCloud size={14} />{attBusy ? '上传中…' : '上传附件'}
              </button>
            </div>
          </div>
          <div className="section-body">
            {attachments.length === 0 ? (
              <p className="muted">暂无已同步附件</p>
            ) : (
              <div className="kb-grid">
                {attachments.map(item => (
                  <div key={item.id} className="kb-item">
                    <div className="kb-item-main">
                      <strong>
                        <span className="match-tag matched">{attachmentKindLabels[item.kind]}</span>
                        {' '}{item.filename}
                      </strong>
                      <span>{formatBytes(item.size)} · {dateLabel(item.updated_at)}</span>
                    </div>
                    <div className="kb-item-actions">
                      <button type="button" className="icon-button subtle bridge-job-delete" aria-label="删除附件" disabled={attBusy}
                        onClick={() => void removeAttachment(item.id)}>
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>
      <nav className="outline" aria-label="简历目录">
        <h2>简历目录</h2>
        {sections.map((section) => <a key={section.id} href={`#section-${section.id}`}>
          {section.title}{diff.includes(section) && <span className="outline-dot" aria-label="有改动" />}
        </a>)}
        <a href="#section-knowledge">网申资料库</a>
        <a href="#section-attachments">附件材料库</a>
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
