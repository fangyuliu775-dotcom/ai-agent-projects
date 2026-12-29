import { ChromeFill } from './ChromeFill'
import { exportKey, SubmitApplication } from './SubmitApplication'
import { useEffect, useRef, useState } from 'react'
import { Download, FileUp, CheckCircle2 } from 'lucide-react'
import { Dialog } from './Dialog'
import { matchingApi, type Layout, type LayoutSource, type Report } from './matching'

function asBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('无法读取文件'))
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
    setBusy('生成预览中…'); setError(''); setSaved(''); setResult(null)
    try {
      if (file && (!/\.(docx|pdf)$/i.test(file.name) || !file.size || file.size > 16 * 1024 * 1024)) throw new Error('仅支持 16 MB 以内的 PDF / DOCX')
      const next: LayoutSource = file ? { format: /\.pdf$/i.test(file.name) ? 'pdf' : 'docx', original: await asBase64(file) } : { format: 'auto' }
      const preview = await matchingApi.layout(report.session_id, next)
      if (request !== generation.current) return
      if (!preview.file || preview.pages !== 1 || preview.previews.length !== 1) throw new Error('未能生成单页预览')
      setResult(preview); setFormat(next.format); setFilename(file?.name || '')
    } catch (err) {
      const msg = (err as Error).message
      if (request === generation.current) setError(msg)
    } finally { if (request === generation.current) setBusy('') }
  }

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0)
    return () => { window.clearTimeout(timer); ++generation.current }
  }, [report.session_id])

  const written = result?.placements.filter(p => !p.skipped).length ?? 0
  const exportFormat = format === 'docx' ? 'docx' : 'pdf'

  async function download(output: 'pdf' | 'docx' = exportFormat) {
    const content = output === 'pdf' && result?.pdf_file ? result.pdf_file : result?.file
    if (!content) return
    setBusy('保存中…'); setError('')
    try {
      if (window.applymateDesktop) {
        const status = await window.applymateDesktop.saveResumeCopy(output, content)
        if (status === 'cancelled') return
        if (status === 'exists') throw new Error('文件名已存在')
        if (status !== 'saved') throw new Error('保存失败')
      } else {
        const link = document.createElement('a')
        link.download = `投递简历.${output}`
        link.href = URL.createObjectURL(new Blob([Uint8Array.from(atob(content), c => c.charCodeAt(0))]))
        link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 1000)
      }
      const time = new Date().toISOString()
      setSaved(time)
      try { localStorage.setItem(exportKey(report.session_id), time) } catch { /* ignore */ }
      requestAnimationFrame(() => document.querySelector('.flow-confirm')?.scrollIntoView({ block: 'nearest' }))
    } catch (err) { setError((err as Error).message) }
    finally { setBusy('') }
  }

  return <Dialog title="投递简历预览" kind="copy-dialog" close={close} busy={!!busy}>
    <div className="dialog-content">
      <div className="page-actions copy-source">
        <button className={`button sm ${format === 'auto' ? 'primary' : 'secondary'}`} disabled={!!busy || (format === 'auto' && !!result)} onClick={() => void load()}>标准 A4</button>
        <button className={`button sm ${format !== 'auto' ? 'primary' : 'secondary'}`} disabled={!!busy} onClick={() => input.current?.click()}><FileUp size={15} />按原版式合并</button>
        <input ref={input} aria-label="简历原件" type="file" accept=".pdf,.docx" hidden onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void load(file) }} />
        {filename && <span className="muted">{filename}</span>}
      </div>
      {result && <div className="copy-preview">
        {result.notice && <p className="notice info">{result.notice}</p>}
        <div className="copy-status" role="status"><CheckCircle2 size={16} /><span>单页已就绪{written > 0 ? ` · 含 ${written} 项定制修改` : ''}</span></div>
        {result.placements.length > 0 && <details className="copy-details">
          <summary>查看修改明细（{written}）</summary>
          {result.placements.map(p => <div key={p.source}>
            <strong>{[p.section, p.title, p.label].filter(Boolean).join(' · ')}</strong>
            <span className={p.skipped ? 'muted' : ''}>{p.skipped ? `未写入：${p.skipped}` : p.text}</span>
          </div>)}
        </details>}
        <ChromeFill key={report.updated_at} report={report} disabled={!!busy} />
        {result.previews.map((data, i) => <img key={i} src={`data:image/png;base64,${data}`} alt={`第 ${i + 1} 页`} />)}
        {saved && <SubmitApplication report={report} exported={saved} />}
      </div>}
    </div>
    <footer className="dialog-actions">
      {error && <p className="notice error" role="alert">{error}</p>}
      {saved && <span className="fill-status-pill" role="status">已导出</span>}
      <button className="button secondary" disabled={!!busy} onClick={close}>关闭</button>
      {result?.pdf_file && <button className="button secondary" disabled={!!busy} onClick={() => void download('pdf')}><Download size={15} />导出 PDF</button>}
      {result ? <button className="button primary" disabled={!!busy} onClick={() => void download()}><Download size={15} />{busy || `导出 ${exportFormat.toUpperCase()}`}</button>
        : <button className="button primary" disabled={!!busy} onClick={() => void load()}>{busy || '重新生成'}</button>}
    </footer>
  </Dialog>
}
