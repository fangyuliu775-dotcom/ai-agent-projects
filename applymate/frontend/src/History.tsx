import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, Clock3, RotateCcw } from 'lucide-react'
import { resumeApi, type SavedResume, type VersionDetail, type VersionInfo } from './api'
import { Dialog } from './Dialog'
import { sections } from './resume'
import { SectionContent } from './ResumeSections'

export function dateLabel(date: string) {
  return new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(date))
}

export function History({ currentId, hasDraft, close, onRestored }: {
  currentId?: number; hasDraft: boolean; close: () => void; onRestored: (resume: SavedResume) => void
}) {
  const [versions, setVersions] = useState<VersionInfo[] | null>(null)
  const [selected, setSelected] = useState<VersionDetail | null>(null)
  const [loadingVersion, setLoadingVersion] = useState(false)
  const [listError, setListError] = useState('')
  const [detailError, setDetailError] = useState('')
  const [restoreError, setRestoreError] = useState('')
  const [confirmRestore, setConfirmRestore] = useState(false)
  const [restoring, setRestoring] = useState(false)
  const sequence = useRef(0)

  async function loadVersions() {
    setListError('')
    setVersions(null)
    try { setVersions(await resumeApi.versions()) }
    catch (error) { setListError((error as Error).message) }
  }

  useEffect(() => { void loadVersions() }, [])

  async function openVersion(id: number) {
    const requestId = ++sequence.current
    setSelected(null)
    setDetailError('')
    setLoadingVersion(true)
    try {
      const version = await resumeApi.version(id)
      if (sequence.current === requestId) setSelected(version)
    } catch (error) {
      if (sequence.current === requestId) setDetailError((error as Error).message)
    } finally {
      if (sequence.current === requestId) setLoadingVersion(false)
    }
  }

  async function restore() {
    if (!selected || restoring || hasDraft) return
    setRestoring(true)
    setRestoreError('')
    try { onRestored(await resumeApi.restore(selected.version_id)) }
    catch (error) { setRestoreError(`无法恢复版本 ${selected.version_id}。${(error as Error).message}`) }
    finally { setRestoring(false) }
  }

  return <>
    <Dialog title="版本历史" close={close} kind="drawer" busy={restoring}>
      <div className="dialog-content">
        {selected ? <>
          <button className="button subtle back-button" onClick={() => setSelected(null)}><ArrowLeft size={17} /> 所有版本</button>
          <div className="version-detail-head">
            <div><h3>版本 {selected.version_id}</h3><p className="muted">{dateLabel(selected.created_at)}</p></div>
            {selected.version_id === currentId ? <span className="pill current-pill">当前版本</span>
              : <button className="button secondary" disabled={hasDraft} onClick={() => {
                setRestoreError(''); setConfirmRestore(true)
              }}><RotateCcw size={17} /> 恢复</button>}
          </div>
          {hasDraft && selected.version_id !== currentId && <p className="notice info">请先保存或放弃当前草稿，再恢复历史版本。</p>}
          <div className="version-read">
            {sections.map(({ id, title }) => <section key={id} className="version-section">
              <h4>{title}</h4><SectionContent profile={selected.profile} id={id} />
            </section>)}
          </div>
        </> : <>
          {listError ? <div className="notice error" role="alert">{listError} <button className="button secondary" onClick={loadVersions}>重试</button></div>
            : versions === null ? <p role="status" className="muted">正在加载版本历史…</p>
            : versions.length === 0 ? <p className="muted">还没有历史版本。</p>
            : <ul className="version-list">{versions.map((version) => <li key={version.version_id}>
              <button onClick={() => void openVersion(version.version_id)}>
                <Clock3 size={20} />
                <span className="version-label"><strong>版本 {version.version_id}</strong>
                  <time dateTime={version.created_at}>{dateLabel(version.created_at)}</time>
                  {version.restored_from_version_id !== null && <span>恢复自版本 {version.restored_from_version_id}</span>}
                </span>
                {version.version_id === currentId && <span className="pill current-pill">当前版本</span>}
              </button>
            </li>)}</ul>}
          {loadingVersion && <p role="status" className="muted">正在加载版本…</p>}
          {detailError && <p className="notice error" role="alert">{detailError}</p>}
        </>}
      </div>
    </Dialog>
    {confirmRestore && selected && <Dialog title={`恢复版本 ${selected.version_id}？`} close={() => setConfirmRestore(false)} busy={restoring}>
      <div className="dialog-content">
        <p>恢复后，此版本会成为你的主简历，并生成一条新的历史记录。现有版本都会保留。</p>
        {restoreError && <p className="notice error" role="alert">{restoreError}</p>}
      </div>
      <footer className="dialog-actions">
        <button className="button secondary" onClick={() => setConfirmRestore(false)} disabled={restoring}>取消</button>
        <button className="button primary" onClick={() => void restore()} disabled={restoring}>{restoring ? '正在恢复…' : '确认恢复'}</button>
      </footer>
    </Dialog>}
  </>
}
