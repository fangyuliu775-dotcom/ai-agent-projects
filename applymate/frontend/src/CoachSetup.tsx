import { JobNameInput } from './JobNameInput'
import { useEffect, useState } from 'react'
import { Dialog } from './Dialog'
import { api, jobName, stamp, type Job, type Entry } from './career'
import { matchingApi, type Session } from './matching'
import { resumeApi } from './api'
import { call, kinds, levels, languages, type Detail, type Task, type Options } from './coachApi'

export function Choices({
  value,
  change,
  max = 10,
}: {
  value: Options
  change: (o: Options) => void
  max?: number
}) {
  return (
    <div className="coach-grid">
      {(
        [
          ['kind', '面试类型', kinds],
          ['difficulty', '难度', levels],
          ['language', '回答语言', languages],
        ] as const
      ).map(([key, title, items]) => (
        <label key={key}>
          {title}
          <select value={value[key]} onChange={(e) => change({ ...value, [key]: e.target.value })}>
            {items.map((i) => (
              <option key={i}>{i}</option>
            ))}
          </select>
        </label>
      ))}
      <label>
        题目数量
        <select value={value.count} onChange={(e) => change({ ...value, count: +e.target.value })}>
          {Array.from({ length: max }, (_, i) => (
            <option key={i} value={i + 1}>
              {i + 1} 题
            </option>
          ))}
        </select>
      </label>
    </div>
  )
}
export function CoachSetup({
  job,
  task,
  close,
  created,
  previous,
}: {
  job: string
  task: Task
  close: () => void
  created: (p: Detail) => void
  previous?: Detail
}) {
  const [jobs, setJobs] = useState<Job[]>([]),
    [matches, setMatches] = useState<Session[]>([]),
    [entries, setEntries] = useState<Entry[]>([]),
    [versions, setVersions] = useState<number[]>([])
  const [id, select] = useState(previous?.application_id || job),
    [mid, match] = useState(previous?.match_id || ''),
    [vid, version] = useState(previous?.resume_version_id?.toString() || '')
  const [company, setCompany] = useState(previous?.company || ''),
    [title, setTitle] = useState(previous?.job_title || ''),
    [jd, setJD] = useState('')
  const [history, authorize] = useState<Record<string, string>>({}),
    [consent, confirm] = useState(false),
    [tailored, tailor] = useState(previous?.tailored ?? true)
  const [opts, set] = useState<Options>({
    kind: previous?.kind || kinds[0],
    difficulty: previous?.difficulty || levels[1],
    language: previous?.language || languages[0],
    count: previous?.total || 5,
  })
  const app = jobs.find((j) => j.id === id),
    session = matches.find((m) => m.session_id === mid)
  useEffect(() => {
    void task.run(async () => {
      const [a, b, c, d] = await Promise.all([
        api<Job[]>('applications'),
        matchingApi.history(),
        resumeApi.versions(),
        api<Entry[]>('records'),
      ])
      setJobs(a)
      setMatches(b)
      setVersions(c.map((v) => v.version_id))
      setEntries(d.filter((e) => e.status === '已入库'))
      const j = a.find((x) => x.id === id)
      if (j) {
        match(j.match_id || '')
        version(j.resume_version_id?.toString() || '')
      }
    })
  }, [])
  const [loadingJD, reading] = useState(false)
  const [jdNotice, notify] = useState('')
  useEffect(() => {
    let active = true
    setJD('')
    notify('')
    if (!id && !mid) {
      reading(false)
      return
    }
    reading(true)
    const source =
      id && (!mid || app?.match_id === mid)
        ? api<{ jd: string }>(`applications/${id}/jd`).then((r) => r.jd)
        : matchingApi.report(mid).then((r) => r.jd?.text || '')
    void source
      .then((text) => {
        if (active) {
          setJD(text)
          notify(text ? '已自动带入岗位 JD' : '未找到 JD，可粘贴岗位描述或直接练习')
        }
      })
      .catch(() => {
        if (active) notify('读取 JD 失败，请重新选择投递或手动补充。')
      })
      .finally(() => {
        if (active) reading(false)
      })
    return () => {
      active = false
    }
  }, [id, mid, app?.match_id])
  const list = Object.entries(history)
    .filter(([, source]) => source)
    .map(([record_id, source]) => ({ record_id, source }))
  function submit() {
    void task.run(
      async () => {
        const p = await call<Detail>('plans', 'POST', {
          ...opts,
          application_id: id || null,
          match_id: mid || null,
          resume_version_id: vid ? +vid : null,
          company,
          job_title: title,
          jd,
          tailored: tailored && !!mid,
          history: list,
          history_consent: consent,
        })
        created(p)
      },
      'Qwen 正在生成题目、核对简历依据和参考答案…',
      '已保存新的准备计划。',
    )
  }
  return (
    <Dialog
      title={previous ? '重新生成一份准备计划' : '新建面试准备'}
      kind="coach-setup"
      close={close}
      busy={!!task.busy}
    >
      <div className="dialog-content coach-stack">
        <fieldset className="coach-stack" disabled={!!task.busy}>
          <label>
            关联投递
            <select
              value={id}
              disabled={!!job}
              onChange={(e) => {
                const j = jobs.find((x) => x.id === e.target.value)
                select(e.target.value)
                match(j?.match_id || '')
                version(j?.resume_version_id?.toString() || '')
                setJD('')
                setTitle('')
                setCompany('')
                tailor(true)
              }}
            >
              <option value="">独立练习（公司和岗位可留空）</option>
              {jobs.map((j) => (
                <option key={j.id} value={j.id}>
                  {jobName(j)}
                </option>
              ))}
            </select>
          </label>
          {!app && (
            <div className="coach-grid">
              <JobNameInput
                kind="company"
                label="公司名称"
                recent={jobs.map((j) => j.company)}
                value={company}
                onChange={setCompany}
              />
              <JobNameInput
                kind="title"
                label="目标岗位"
                recent={jobs.map((j) => j.job_title)}
                value={title}
                onChange={setTitle}
              />
            </div>
          )}
          <div className="coach-grid">
            <label>
              关联匹配
              <select
                value={mid}
                disabled={!!app?.match_id}
                onChange={(e) => {
                  const m = matches.find((x) => x.session_id === e.target.value)
                  if (!id) {
                    setCompany(m?.company || '')
                    setTitle(m?.job_title || '')
                  }
                  match(e.target.value)
                  version(m?.resume_version_id.toString() || '')
                  tailor(true)
                }}
              >
                <option value="">不关联匹配</option>
                {mid && !session && <option value={mid}>已关联的岗位匹配</option>}
                {matches
                  .filter(
                    (m) =>
                      !app ||
                      app.match_id === m.session_id ||
                      (app.company === m.company && app.job_title === m.job_title),
                  )
                  .map((m) => (
                    <option key={m.session_id} value={m.session_id}>
                      {m.company || m.job_title || '岗位匹配'} {m.job_title || ''} · {stamp(m.created_at)}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              简历版本
              <select value={vid} onChange={(e) => version(e.target.value)}>
                <option value="">
                  {mid || app?.resume_version_id
                    ? '关联的简历版本'
                    : versions.length
                      ? '当前主简历'
                      : '无简历 · 通用练习'}
                </option>
                {versions.map((v) => (
                  <option key={v} value={v}>
                    主简历 v{v}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {mid && (!vid || !session || session.resume_version_id === +vid) && (
            <label>
              <input type="checkbox" checked={tailored} onChange={(e) => tailor(e.target.checked)} />{' '}
              使用该岗位已确认的简历补充内容
            </label>
          )}
          <label>
            岗位描述（JD）
            <textarea
              disabled={loadingJD}
              rows={3}
              maxLength={30000}
              placeholder={mid || app ? '留空时读取关联 JD，没有则按岗位练习' : '粘贴 JD，留空也可练习'}
              value={jd}
              onChange={(e) => setJD(e.target.value)}
            />
          </label>
          <small role="status">{loadingJD ? '正在读取岗位 JD…' : jdNotice}</small>
          {previous?.jd && (
            <button className="career-link" onClick={() => setJD(previous.jd)}>
              沿用上次 JD
            </button>
          )}
          <Choices value={opts} change={set} />
          <details>
            <summary>选用历史资料 · {list.length} / 5</summary>
            {entries.length === 0 && <p>暂无已确认入库的资料。</p>}
            {entries.map((r) => (
              <label key={r.id} className="coach-source">
                {r.title}
                <select
                  value={history[r.id] || ''}
                  onChange={(e) => {
                    authorize({ ...history, [r.id]: e.target.value })
                    confirm(false)
                  }}
                >
                  <option value="">不使用</option>
                  {['亲历面试', '公开面经', 'AI 生成'].map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
              </label>
            ))}
          </details>
          {list.length > 0 && (
            <label>
              <input type="checkbox" checked={consent} onChange={(e) => confirm(e.target.checked)} />{' '}
              同意在本计划中保存所选问题、经验及复盘摘录，并发给 Qwen 辅助练习。
            </label>
          )}
        </fieldset>
        <p className="muted">
          生成时将岗位、简历正文及所选资料发给 Qwen。题目为 AI 预测，原简历和旧计划均保留。
        </p>
      </div>
      <footer className="dialog-actions">
        {(task.busy || task.error) && <p role="status">{task.busy || task.error}</p>}
        <button
          className="button primary"
          disabled={loadingJD || !!task.busy || list.length > 5 || (!!list.length && !consent)}
          onClick={submit}
        >
          生成专属面试题
        </button>
      </footer>
    </Dialog>
  )
}
