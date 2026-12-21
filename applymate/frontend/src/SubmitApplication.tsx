import { useEffect, useState } from 'react'
import { CheckCircle2 } from 'lucide-react'
import { api, jobName, stamp, type Job } from './career'
import { named, sameName } from './jobSuggestions'
import { JobNameInput } from './JobNameInput'
import type { Report } from './matching'

export const exportKey = (id: string) => `applymate.exported.${id}`

export function SubmitApplication({ report, exported }: { report: Report; exported: string }) {
  const [jobs, setJobs] = useState<Job[]>([])
  const [company, setCompany] = useState(named(report.company) ? report.company! : '')
  const [title, setTitle] = useState(named(report.job_title) ? report.job_title! : '')
  const [selection, select] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    void api<Job[]>('applications')
      .then(setJobs)
      .catch(() => setError('投递列表暂时无法读取，提交时会再次检查。'))
  }, [])
  const linked = jobs.filter((j) => j.match_id === report.session_id)
  const same = linked.length
    ? linked
    : jobs.filter((j) => sameName(j.company, company) && sameName(j.job_title, title))
  const choose =
    same.length > 1 ||
    (!linked.length &&
      same.length === 1 &&
      (!!same[0].match_id || !['待准备', '准备中'].includes(same[0].status)))
  async function submit() {
    setBusy(true)
    setError('')
    try {
      const j = await api<Job>('applications/submit', 'POST', {
        match_id: report.session_id,
        company,
        job_title: title,
        exported_at: exported,
        new_application: selection === 'new',
        application_id: selection && selection !== 'new' ? selection : null,
      })
      window.location.assign(`/applications#id=${j.id}`)
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
      void api<Job[]>('applications')
        .then(setJobs)
        .catch(() => {})
    }
  }
  if (linked.length === 1 && !['准备中', '待准备'].includes(linked[0].status))
    return (
      <a className="button secondary" href={`/applications#id=${linked[0].id}`}>
        查看投递时间线 · {linked[0].status}
      </a>
    )
  if (!exported || report.status === 'cancelled') return null
  return (
    <div className="career flow-confirm">
      <strong>{[company, title].filter(Boolean).join(' · ') || '确认本次投递'}</strong>
      <span>
        请先在招聘官网提交简历，再点击下方按钮记录投递。{report.jd ? '岗位 JD 将自动带入面试教练。' : ''}
      </span>
      {!named(report.company) && (
        <JobNameInput
          kind="company"
          value={company}
          recent={jobs.map((j) => j.company)}
          disabled={busy}
          onChange={(v) => {
            setCompany(v)
            select('')
          }}
        />
      )}
      {!named(report.job_title) && (
        <JobNameInput
          kind="title"
          value={title}
          recent={jobs.map((j) => j.job_title)}
          disabled={busy}
          onChange={(v) => {
            setTitle(v)
            select('')
          }}
        />
      )}
      {choose && (
        <label>
          选择同名投递
          <select value={selection} onChange={(e) => select(e.target.value)}>
            <option value="">请选择记录</option>
            {same.map((j) => (
              <option key={j.id} value={j.id}>
                {jobName(j)} · {j.status} · {stamp(j.created_at)} {j.location}
              </option>
            ))}
            {!linked.length && <option value="new">这是新的投递</option>}
          </select>
        </label>
      )}
      {error && <p role="alert">{error}</p>}
      <button
        className="button primary"
        disabled={busy || !named(company) || !named(title) || (choose && !selection)}
        onClick={() => void submit()}
      >
        <CheckCircle2 size={17} />
        {busy ? '正在记录…' : '我已在官网投递'}
      </button>
    </div>
  )
}
