import { ChromeFill } from './ChromeFill'
import {exportKey, SubmitApplication} from './SubmitApplication'
import { useEffect, useRef, useState } from 'react'
import { Download, FileUp, CheckCircle2 } from 'lucide-react'
import { Dialog } from './Dialog'
import { matchingApi, type Layout, type LayoutSource, type Report } from './matching'

function asBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('无法读取该文件。'))
    reader.onload = () => resolve(String(reader.result).split(',')[1])
    reader.readAsDataURL(file)
  })
}

export function ApplicationCopy({ report, close }: { report: Report; close: () => void }) {
  const [format, setFormat] = useState<LayoutSource['format']>('auto')
  const [filename, setFilename] = useState('')
  const [result, setResult] = useState<Layout | null>(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [saved, setSaved] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const generation = useRef(0)
  async function load(file?: File) {
    const request = ++generation.current
    setBusy('正在合并回答并核对单页版式…'); setError(''); setSaved(''); setResult(null)
    try {
      if (file && (!/\.(docx|pdf)$/i.test(file.name) || !file.size || file.size > 16 * 1024 * 1024)) throw new Error('请提供不超过 16 MB 的 PDF 或 DOCX 原件。')
      const next: LayoutSource = file ? { format: /\.pdf$/i.test(file.name) ? 'pdf' : 'docx', original: await asBase64(file) } : { format: 'auto' }
      const preview = await matchingApi.layout(report.session_id, next)
      if (request !== generation.current) return
      if (!preview.file || preview.pages !== 1 || preview.previews.length !== 1) throw new Error('未能生成单页预览，请确认已重启新版后端。')
      setResult(preview); setFormat(next.format); setFilename(file?.name || '')
    } catch (err) {
      const message = (err as Error).message
      if (request === generation.current) setError(message === '请检查修改内容，每条最多 1200 字。'
        ? '当前后端尚未支持自动合并。请先保存暂存岗位，再重启 ApplyMate 后端。' : message)
    } finally { if (request === generation.current) setBusy('') }
  }
  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0)
    return () => { window.clearTimeout(timer); ++generation.current }
  }, [report.session_id])

  const written = result?.placements.filter(p => !p.skipped).length ?? 0
  const skipped = (result?.placements.length ?? 0) - written
  const exportFormat = format === 'docx' ? 'docx' : 'pdf'
  async function download(output: 'pdf' | 'docx' = exportFormat) {
    const content = output === 'pdf' && result?.pdf_file ? result.pdf_file : result?.file
    if (!content) return
    setBusy('正在保存…'); setError('')
    try {
      if (window.applymateDesktop) {
        const status = await window.applymateDesktop.saveResumeCopy(output, content)
        if (status === 'cancelled') return
        if (status === 'exists') throw new Error('文件名已存在，请换一个名称保存副本。')
        if (status !== 'saved') throw new Error('保存失败，请检查目录和文件扩展名。')
      } else {
        const link = document.createElement('a')
        link.download = `投递简历.${output}`
        link.href = URL.createObjectURL(new Blob([Uint8Array.from(atob(content), c => c.charCodeAt(0))]))
        link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 1000)
      }
      const time = new Date().toISOString()
      setSaved(time)
      try { localStorage.setItem(exportKey(report.session_id),time) } catch { /* available in this dialog */ }
      requestAnimationFrame(()=>document.querySelector('.flow-confirm')?.scrollIntoView({block:'nearest'}))
    } catch (err) { setError((err as Error).message) }
    finally { setBusy('') }
  }

  return <Dialog title="制作投递简历" kind="copy-dialog" close={close} busy={!!busy}>
    <div className="dialog-content">
      <p>自动将回答合并到对应经历，生成一页投递副本。主简历 v{report.resume_version_id} 保持原样。</p>
      <div className="page-actions copy-source">
        <button className={`button ${format === 'auto' ? 'primary' : 'secondary'}`} disabled={!!busy || (format === 'auto' && !!result)} onClick={() => void load()}>自动排版 A4</button>
        <button className={`button ${format !== 'auto' ? 'primary' : 'secondary'}`} disabled={!!busy} onClick={() => input.current?.click()}><FileUp size={17} />按原版式合并 PDF / DOCX</button>
        <input ref={input} aria-label="简历原版文件" type="file" accept=".pdf,.docx" hidden onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void load(file) }} />
      </div>
      {result && <div className="copy-preview">
        {filename && <p className="muted">原件：{filename}</p>}
        {result.notice && <p className="notice info">{result.notice}</p>}
        <div className="copy-status" role="status"><CheckCircle2 size={19} /><strong>已排为 1 页</strong></div>
        {result.placements.length ? <details className="copy-details">
          <summary>已自动合并 {written} 项{skipped ? ` · 未写入 ${skipped} 项` : ''} · 查看明细</summary>
          {result.placements.map(p => <div key={p.source}>
            <strong>{[p.section, p.title, p.label].filter(Boolean).join(' · ')}</strong>
            <span className={p.skipped ? 'muted' : ''}>{p.skipped ? `未写入：${p.skipped}` : p.text}</span>
          </div>)}
        </details> : <p className="muted">暂无已确认的补充内容，已按原有内容生成副本。</p>}
        <ChromeFill key={report.updated_at} report={report} disabled={!!busy} />
        {result.previews.map((data, i) => <img key={i} src={`data:image/png;base64,${data}`} alt={`投递简历第 ${i + 1} 页`} />)}
        {saved && <SubmitApplication report={report} exported={saved} />}
      </div>}
    </div>
    <footer className="dialog-actions">
      {error && <p className="notice error" role="alert">{error}</p>}
      {saved && <p role="status">已导出简历副本。</p>}
      <button className="button secondary" disabled={!!busy} onClick={close}>关闭</button>
      {result?.pdf_file && <button className="button secondary" disabled={!!busy} onClick={() => void download('pdf')}><Download size={17} />导出单页 PDF</button>}
      {result ? <button className="button primary" disabled={!!busy} onClick={() => void download()}><Download size={17} />{busy || `确认导出 ${exportFormat.toUpperCase()}`}</button>
        : <button className="button primary" disabled={!!busy} onClick={() => void load()}>{busy || '重新生成 A4 预览'}</button>}
    </footer>
  </Dialog>
}
