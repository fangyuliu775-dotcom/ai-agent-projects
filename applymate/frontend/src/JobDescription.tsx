import { useRef, useState } from 'react'
import { FileText, ImagePlus } from 'lucide-react'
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
    if (!['image/png', 'image/jpeg'].includes(file.type)) { setError('请选择 PNG 或 JPEG 格式的截图。'); return }
    if (file.size > 8 * 1024 * 1024) { setError('每张截图不能超过 8 MB。'); return }
    setReading(true)
    setError('')
    try {
      const result = await matchingApi.readImage(file)
      const combined = [text.trim(), result.text].filter(Boolean).join('\n')
      if (combined.length > limit) setError('合并后的岗位描述超过 12000 字，请精简后重新添加截图。')
      else setText(combined)
    } catch (err) {
      setError(err instanceof Error ? err.message : '截图识别失败，请重试。')
    } finally { setReading(false) }
  }

  return <Dialog title="岗位描述（JD）" kind="jd-dialog" close={close} busy={reading}>
    <div className="dialog-content editor-fields jd-editor" onPaste={event => {
      const file = event.clipboardData.files[0]
      if (file) { event.preventDefault(); void readImage(file) }
    }}>
      <strong className="match-kicker">{target}</strong>
      <label><span>岗位职责与任职要求</span>
        <textarea rows={9} value={text} readOnly={reading} autoFocus
          onChange={event => { setText(event.target.value); setError('') }}
          placeholder="粘贴招聘页面的 JD 原文，或直接在这里粘贴截图。识别出的文字可以在此修改。" />
      </label>
      <div className="jd-tools">
        <input type="file" ref={picker} hidden aria-label="JD 截图" accept="image/png,image/jpeg"
          onChange={event => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) void readImage(file)
          }} />
        <button type="button" className="button secondary" disabled={reading} onClick={() => picker.current?.click()}>
          <ImagePlus size={18} />{reading ? '正在识别截图…' : '添加截图'}</button>
        <span className="muted">{text.length} / {limit} 字</span>
      </div>
      <p className="muted">截图在本机识别，可逐张追加。开始匹配后，JD 文字和简历正文将交给 Qwen 分析，个人信息栏不发送。</p>
      {(error || text.length > limit) && <p className="notice error" role="alert">{error || '请将岗位描述精简至 12000 字以内。'}</p>}
    </div>
    <footer className="dialog-actions">
      {initial && <button type="button" className="button subtle danger-text" disabled={reading} onClick={() => save('')}>移除 JD</button>}
      <button type="button" className="button secondary" disabled={reading} onClick={close}>取消</button>
      <button type="button" className="button primary" disabled={reading || !text.trim() || text.length > limit} onClick={() => save(text.trim())}>用于本次匹配</button>
    </footer>
  </Dialog>
}

export function JDGaps({ jd }: { jd: JDReport }) {
  const gaps = jd.items.filter(item => item.status !== 'matched')
  const matched = jd.items.filter(item => item.status === 'matched')
  return <section className="section-card match-report jd-report" aria-label="岗位要求对比">
    <h2><FileText size={20} />JD 建议补充 · {gaps.length}</h2>
    {gaps.length === 0 && <p className="muted">本次提取的岗位要求均找到了简历依据。</p>}
    {gaps.map(item => <article key={item.requirement} className="jd-gap">
      <span className={`match-tag ${item.status === 'partial' ? 'confirm' : 'missing'}`}>{item.status === 'partial' ? '证据不完整' : '简历未提及'}</span>
      <strong>{item.requirement}</strong>
      <p>{item.suggestion}</p>
      {item.quote && <p className="muted">简历原文：{item.quote} · <code>{item.path}</code></p>}
    </article>)}
    {!!matched.length && <details><summary>已有简历依据 · {matched.length}</summary>
      <ul className="match-evidence">{matched.map(item => <li key={item.requirement}><strong>{item.requirement}</strong>
        <p>{item.quote} · <code>{item.path}</code></p></li>)}</ul>
    </details>}
    <details><summary>查看本次 JD 原文</summary><p className="jd-source">{jd.text}</p></details>
  </section>
}
