import { useState } from 'react'
import { Dialog } from './Dialog'
import { JobNameInput } from './JobNameInput'
import { api, jobName, type Job, type Timeline } from './career'
import { rounds } from './jobSuggestions'

export const localTime = (date = new Date()) =>
  new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
export const uploadLink = (job: string, event: Timeline) =>
  event.record_id ? `/interviews#id=${event.record_id}` : `/interviews#job=${job}&event=${event.id}`
export function RoundDialog({
  job,
  timeline,
  close,
  refresh,
  scheduled,
}: {
  job: Job
  timeline: Timeline[]
  close: () => void
  refresh: () => Promise<void>
  scheduled?: Timeline
}) {
  const last = timeline.find((t) => t.confirmed && t.name.startsWith('参加'))
  const [round, change] = useState(
    scheduled?.name.slice(2) || rounds[Math.min(5, rounds.indexOf(last?.name.slice(2) || '') + 1)],
  )
  const [method, setMethod] = useState(scheduled?.description.match(/^面试方式：(.+)/)?.[1] || '')
  const [date, setDate] = useState(
    scheduled && new Date(scheduled.occurred_at) <= new Date()
      ? localTime(new Date(scheduled.occurred_at))
      : localTime(),
  )
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [note, setNote] = useState('')
  async function submit(stage: '预约' | '参加') {
    setBusy(true)
    setError('')
    try {
      const event = await api<Timeline>(`applications/${job.id}/rounds`, 'POST', {
        round_name: round,
        method,
        stage,
        occurred_at: new Date(date).toISOString(),
        note,
      })
      if (stage === '参加') window.location.assign(uploadLink(job.id, event))
      else {
        await refresh()
        close()
      }
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const valid = !!date && !!round.trim() && !busy
  return (
    <Dialog title="记录面试进度" close={close} busy={busy} kind="career-modal">
      <div className="career-stack">
        <strong>{jobName(job)}</strong>
        <div className="career-tabs">
          {['一面', '二面', '三面', '终面', 'HR 面'].map((r) => (
            <button key={r} aria-pressed={r === round} onClick={() => change(r)}>
              {r}
            </button>
          ))}
        </div>
        <div className="coach-grid">
          <JobNameInput kind="round" label="面试轮次" maxLength={50} value={round} onChange={change} />
          <JobNameInput kind="method" label="面试方式" maxLength={100} value={method} onChange={setMethod} />
        </div>
        <label>
          面试时间
          <input type="datetime-local" required value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label>
          备注（选填）
          <textarea
            rows={2}
            placeholder="会议地点、面试重点等"
            maxLength={1000}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
        <p className="muted">预约只记录时间。参加后将进入面试资料库，可上传录音、Word 或填写复盘。</p>
        {error && (
          <p role="alert" className="notice error">
            {error}
          </p>
        )}
        <div className="page-actions">
          {!scheduled && (
            <button className="button secondary" disabled={!valid} onClick={() => submit('预约')}>
              预约{round}
            </button>
          )}
          <button
            className="button primary"
            disabled={!valid || date > localTime()}
            onClick={() => submit('参加')}
          >
            参加{round}并记录
          </button>
        </div>
      </div>
    </Dialog>
  )
}
