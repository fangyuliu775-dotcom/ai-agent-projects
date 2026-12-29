import { useRef, useState } from 'react'
import { ImagePlus } from 'lucide-react'
import { Dialog } from './Dialog'
import { matchingApi, type JDReport } from './matching'

const limit = 12000

export function JobDescriptionDialog({ initial, target, close, save }: {
  initial: string; target: string; close: () => void; save: (text: string) => void
}) {
  const [text, setText] = useState(initial)
  const [reading, setReading] = useState(false)
  const [error, setError] = useState('')
  const picker = useRef<HTMLInputElement>(null)

  async function readImage(file: File) {
    if (reading) return
    if (!['image/png', 'image/jpeg'].includes(file.type)) { setError('仅支持 PNG / JPEG 截图'); return }
    if (file.size > 8 * 1024 * 1024) { setError('截图超过 8 MB 上限'); return }
    setReading(true)
    setError('')
    try {
      const result = await matchingApi.readImage(file)
      const combined = [text.trim(), result.text].filter(Boolean).join('\n')
      if (combined.length > limit) setError('内容超过 12000 字上限')
      else setText(combined)
    } catch (err) {
      setError(err instanceof Error ? err.message : '截图识别失败')
    } finally { setReading(false) }
  }

  return <Dialog title="岗位 JD" kind="jd-dialog" close={close} busy={reading}>
    <div className="dialog-content editor-fields jd-editor" onPaste={event => {
      const file = event.clipboardData.files[0]
      if (file) { event.preventDefault(); void readImage(file) }
    }}>
      <strong className="match-kicker">{target}</strong>
      <textarea rows={10} value={text} readOnly={reading} autoFocus
        onChange={event => { setText(event.target.value); setError('') }}
        placeholder="粘贴 JD 原文，或直接粘贴截图" />
      <div className="jd-tools">
        <input type="file" ref={picker} hidden aria-label="JD 截图" accept="image/png,image/jpeg"
          onChange={event => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) void readImage(file)
          }} />
        <button type="button" className="button secondary sm" disabled={reading} onClick={() => picker.current?.click()}>
          <ImagePlus size={15} />{reading ? '识别中…' : '上传截图'}</button>
        <span className="muted">{text.length} / {limit}</span>
      </div>
      {(error || text.length > limit) && <p className="notice error" role="alert">{error || '内容超过 12000 字上限'}</p>}
    </div>
    <footer className="dialog-actions">
      {initial && <button type="button" className="button subtle danger-text" disabled={reading} onClick={() => save('')}>移除</button>}
      <button type="button" className="button secondary" disabled={reading} onClick={close}>取消</button>
      <button type="button" className="button primary" disabled={reading || !text.trim() || text.length > limit} onClick={() => save(text.trim())}>保存 JD</button>
    </footer>
  </Dialog>
}

export function JDGaps({ jd }: { jd: JDReport }) {
  const gaps = jd.items.filter(item => item.status !== 'matched')
  const matched = jd.items.filter(item => item.status === 'matched')
  return <div className="jd-card-list">
    {gaps.map(item => <article key={item.requirement} className="jd-item-card">
      <div className="jd-item-head">
        <strong>{item.requirement}</strong>
        <span className={`match-tag ${item.status === 'partial' ? 'confirm' : 'missing'}`}>{item.status === 'partial' ? '可强化' : '待补充'}</span>
      </div>
      {item.quote && <div className="jd-quote">{item.quote}</div>}
      {item.suggestion && <div className="jd-suggestion">{item.suggestion}</div>}
    </article>)}
    {matched.length > 0 && <details className="copy-details"><summary>已覆盖要求（{matched.length}）</summary>
      {matched.map(item => <div key={item.requirement}><strong>{item.requirement}</strong><span className="muted">{item.quote}</span></div>)}
    </details>}
    <details className="copy-details"><summary>JD 原文</summary><p className="jd-source">{jd.text}</p></details>
  </div>
}
