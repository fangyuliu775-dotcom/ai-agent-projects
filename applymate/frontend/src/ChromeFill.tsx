import { useState } from 'react'
import { PanelRightOpen } from 'lucide-react'
import type { Report } from './matching'

const rescan = '请在对应官网打开插件，重新识别并发送到桌面端，保持侧边栏开启。'

export function ChromeFill({ report, disabled }: { report: Report; disabled: boolean }) {
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const desktop = window.applymateDesktop
  if (!desktop || !report.page || report.status === 'cancelled') return null
  async function prepare() {
    if (!desktop?.prepareChromeFill) return setStatus('请退出并重新打开 ApplyMate 桌面应用。')
    setBusy(true)
    try {
      const jobs = await desktop.getChromeJobs()
      if (!jobs.ok) return setStatus('请检查桌面服务及浏览器连接。')
      const job = jobs.data.find(
        ({ page }) =>
          page.company === report.company &&
          page.job_title === report.job_title &&
          page.domain === report.page?.domain,
      )
      if (!job) return setStatus(rescan)
      const scan = await desktop.getChromeJob(job.job_id)
      if (!scan.ok || !scan.data || scan.data.payload.page.url !== report.page_url) return setStatus(rescan)
      const result = await desktop.prepareChromeFill(job.job_id, scan.data.request_id, report.session_id)
      if (result.ok) {
        setStatus(`已准备 ${result.data.count} 项。请在 5 分钟内回到插件，点击「一键填写」。`)
      } else if (result.reason === 'invalid')
        setStatus('暂无可安全填写的内容，请检查简历或展开官网表单后重新识别。')
      else if (result.reason === 'missing') setStatus(rescan)
      else setStatus('准备失败，请检查桌面服务和插件是否已更新并连接。')
    } catch {
      setStatus('请重启桌面应用并检查浏览器连接。')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="page-actions copy-source">
      <button type="button" className="button secondary" disabled={busy || disabled} onClick={prepare}>
        <PanelRightOpen size={17} />
        {busy ? '正在核对官网字段…' : '发送到插件填写'}
      </button>
      <span role="status" className="muted">
        {status || `${report.page.domain} · 用岗位简历一键填写官网，不提交申请`}
      </span>
    </div>
  )
}
