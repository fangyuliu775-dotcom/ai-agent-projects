import { useState } from 'react'
import { PanelRightOpen } from 'lucide-react'
import type { Report } from './matching'

const rescan = '请重新从浏览器发送该页面'

export function ChromeFill({ report, disabled }: { report: Report; disabled: boolean }) {
  const [status, setStatus] = useState<{ text: string; warn?: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const desktop = window.applymateDesktop
  if (!desktop || !report.page || report.status === 'cancelled') return null

  async function prepare() {
    if (!desktop?.prepareChromeFill) return setStatus({ text: '请重启桌面应用', warn: true })
    setBusy(true)
    try {
      const jobs = await desktop.getChromeJobs()
      if (!jobs.ok) return setStatus({ text: '浏览器未连接', warn: true })
      const job = jobs.data.find(
        ({ page }) =>
          page.company === report.company &&
          page.job_title === report.job_title &&
          page.domain === report.page?.domain,
      )
      if (!job) return setStatus({ text: rescan, warn: true })
      const scan = await desktop.getChromeJob(job.job_id)
      if (!scan.ok || !scan.data || scan.data.payload.page.url !== report.page_url) return setStatus({ text: rescan, warn: true })
      const result = await desktop.prepareChromeFill(job.job_id, scan.data.request_id, report.session_id)
      if (result.ok) {
        setStatus({ text: `已同步 ${result.data.count} 项至插件` })
      } else if (result.reason === 'invalid') {
        setStatus({ text: '暂无可填写字段', warn: true })
      } else if (result.reason === 'missing') {
        setStatus({ text: rescan, warn: true })
      } else {
        setStatus({ text: '同步失败', warn: true })
      }
    } catch {
      setStatus({ text: '浏览器连接异常', warn: true })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fill-action-row">
      <button type="button" className="button accent" disabled={busy || disabled} onClick={prepare}>
        <PanelRightOpen size={15} />
        {busy ? '同步中…' : '发送到插件填写'}
      </button>
      {status && <span role="status" className={`fill-status-pill${status.warn ? ' warn' : ''}`}>{status.text}</span>}
    </div>
  )
}
