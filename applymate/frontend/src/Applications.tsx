import { JobNameInput } from './JobNameInput'
import { RoundDialog, localTime, uploadLink } from './RoundDialog'
import { sameName } from './jobSuggestions'
import { useEffect, useState } from 'react'
import { BriefcaseBusiness, ChevronRight, Clock3, Plus, Search } from 'lucide-react'
import { resumeApi } from './api'
import { matchingApi } from './matching'
import { Dialog } from './Dialog'
import {
  api,
  jobName,
  stamp,
  statuses,
  useTask,
  type Entry,
  type Job,
  type JobForm,
  type RecordDetail,
  type Timeline,
} from './career'

const empty: JobForm = {
  company: '',
  job_title: '',
  url: '',
  location: '',
  channel: '',
  status: statuses[0],
  resume_version_id: null,
  match_id: null,
}
const events = [
  '发现岗位',
  '保存岗位 JD',
  '分析 JD',
  '完成表单匹配',
  '生成岗位专属简历',
  '完成网申',
  '收到笔试邀请',
  '完成笔试',
  '收到面试邀请',
  '完成面试',
  '收到面试反馈',
  '获得 Offer',
  '被拒绝',
  '主动撤回',
  '自定义事件',
]
const params = new URLSearchParams(location.hash.slice(1))
const sources: Record<string, string> = {
  manual: '手动记录',
  system: 'ApplyMate 自动记录',
  suggestion: 'AI 建议',
}
const jobData = (job: Job): JobForm =>
  Object.fromEntries(Object.keys(empty).map((k) => [k, job[k as keyof Job]])) as JobForm

export function Applications() {
  const [round, setRound] = useState<Timeline | true | null>(null)
  const [custom, setCustom] = useState('')
  const [jobs, setJobs] = useState<Job[]>([])
  const [versions, setVersions] = useState<number[]>([])
  const [selected, select] = useState('')
  const [timeline, setTimeline] = useState<Timeline[]>([])
  const [records, setRecords] = useState<Entry[]>([])
  const [dialog, setDialog] = useState<'' | 'new' | 'edit' | 'delete' | 'event'>('')
  const [form, setForm] = useState<JobForm>(empty)
  const [imported, setImported] = useState<string[]>([])
  const [actionTime, setActionTime] = useState<string | null>(null)
  const [existing, setExisting] = useState('')
  const [search, setSearch] = useState('')
  const [company, setCompany] = useState('')
  const [status, setStatus] = useState('')
  const [sort, setSort] = useState('最近更新')
  const [eventType, setEventType] = useState('收到面试邀请')
  const [linked, setLinked] = useState<RecordDetail | null>(null)
  const task = useTask()
  const job = jobs.find((j) => j.id === selected)
  const visible = jobs
    .filter(
      (j) =>
        (!company || j.company === company) &&
        (!status || j.status === status) &&
        jobName(j).toLowerCase().includes(search.toLowerCase()),
    )
    .sort((a, b) =>
      sort === '最近更新'
        ? b.updated_at.localeCompare(a.updated_at)
        : (sort === '最早创建' ? 1 : -1) * a.created_at.localeCompare(b.created_at),
    )
  async function load(key = '') {
    const [items, entries, history] = await Promise.all([
      api<Job[]>('applications'),
      api<Entry[]>('records'),
      resumeApi.versions(),
    ])
    setJobs(items)
    setRecords(entries)
    setVersions(history.map((v) => v.version_id))
    const id = items.some((j) => j.id === key) ? key : ''
    const list = id ? await api<Timeline[]>(`applications/${id}/events`) : []
    select(id)
    setTimeline(list)
    return items
  }
  useEffect(() => {
    void task.run(async () => {
      const all = await load(params.get('id') || '')
      function reuse(company: string | null, title: string | null, mid?: string) {
        const matches = all.filter(
          (j) => company && title && sameName(company, j.company) && sameName(title, j.job_title),
        )
        const linked = mid ? all.filter((j) => j.match_id === mid) : []
        if (linked.length === 1) setExisting(linked[0].id)
        else if (
          matches.length === 1 &&
          !matches[0].match_id &&
          ['待准备', '准备中'].includes(matches[0].status)
        )
          setExisting(matches[0].id)
      }
      const match = params.get('match'),
        chrome = params.get('job')
      if (match) {
        const report = await matchingApi.report(match)
        reuse(report.company, report.job_title, match)
        setForm({
          ...empty,
          company: report.company || '',
          job_title: report.job_title || '',
          url: report.page_url,
          match_id: match,
          resume_version_id: report.resume_version_id,
        })
        setImported(
          params.has('copy')
            ? ['生成岗位专属简历']
            : [...(report.page ? ['完成表单匹配'] : []), ...(report.jd ? ['分析 JD'] : [])],
        )
        setDialog('new')
      } else if (chrome) {
        const response = await window.applymateDesktop?.getChromeJob(chrome)
        if (!response?.ok || !response.data) throw new Error('岗位已过期，请从浏览器重新发送。')
        const page = response.data.payload.page
        reuse(page.company, page.job_title)
        setForm({
          ...empty,
          company: page.company || '',
          job_title: page.job_title || '',
          url: page.url,
          channel: '招聘官网',
        })
        setActionTime(response.data.received_at)
        setImported(['从浏览器获取岗位'])
        setDialog('new')
      }
    })
  }, [])
  function close() {
    setDialog('')
    setCustom('')
    setImported([])
    setActionTime(null)
    setExisting('')
    setLinked(null)
    task.clear()
    window.history.replaceState(null, '', selected ? `#id=${selected}` : '/applications')
  }
  function open(id: string) {
    void task.run(async () => {
      await load(id)
      window.history.replaceState(null, '', id ? `#id=${id}` : '/applications')
    })
  }
  function save(data: JobForm, id = '') {
    void task.run(
      async () => {
        const result = await api<Job>(id ? `applications/${id}` : 'applications', id ? 'PUT' : 'POST', {
          ...data,
          actions: imported,
          action_time: actionTime,
        })
        close()
        await load(result.id)
        window.history.replaceState(null, '', `#id=${result.id}`)
      },
      '正在保存…',
      '投递已保存。',
    )
  }
  function addEvent(data: FormData) {
    void task.run(
      async () => {
        const name = eventType === '自定义事件' ? custom : eventType
        await api(`applications/${selected}/events`, 'POST', {
          name,
          occurred_at: new Date(String(data.get('date'))).toISOString(),
          description: data.get('description'),
          record_id: linked?.id ?? null,
          file_id: data.get('file') || null,
        })
        close()
        await load(selected)
      },
      '正在保存…',
      '已记录时间线事件。',
    )
  }
  const feedback = task.error ? (
    <p role="alert" className="notice error">
      {task.error}
    </p>
  ) : task.busy ? (
    <p className="muted">{task.busy}</p>
  ) : (
    task.notice && <p className="notice success">{task.notice}</p>
  )
  return (
    <main className="workspace career">
      <div className="page-heading">
        <div>
          <h1>投递管理</h1>
          <p>跟进每一份申请，记录关键进展。</p>
        </div>
        <button
          className="button primary"
          disabled={!!task.busy}
          onClick={() => {
            task.clear()
            setForm(empty)
            setDialog('new')
          }}
        >
          <Plus size={18} />
          新建投递
        </button>
      </div>
      {!dialog && feedback}
      {!job ? (
        <>
          <div className="career-metrics">
            {[
              ['全部投递', jobs.length],
              ['进行中', jobs.filter((j) => statuses.slice(2, 6).includes(j.status)).length],
              ['面试中', jobs.filter((j) => j.status === '面试中').length],
              ['已获得 Offer', jobs.filter((j) => j.status === statuses[6]).length],
            ].map(([label, n]) => (
              <div className="section-card" key={label}>
                <span>{label}</span>
                <strong>{n}</strong>
              </div>
            ))}
          </div>
          <div className="career-filters">
            <label>
              <Search size={18} />
              <input
                aria-label="搜索投递"
                placeholder="搜索公司或岗位"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
            <select aria-label="公司筛选" value={company} onChange={(e) => setCompany(e.target.value)}>
              <option value="">全部公司</option>
              {[...new Set(jobs.map((j) => j.company))].map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
            <select aria-label="状态筛选" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">全部状态</option>
              {statuses.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
            <select aria-label="投递排序" value={sort} onChange={(e) => setSort(e.target.value)}>
              {['最近更新', '最近创建', '最早创建'].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </div>
          {!visible.length && !task.busy && (
            <div className="career-empty">
              <BriefcaseBusiness />
              <h3>{jobs.length ? '没有符合条件的投递' : '还没有投递记录'}</h3>
              <p>可以手动新建，也可以从工作台的官网岗位加入。</p>
            </div>
          )}
          {visible.map((j) => (
            <button key={j.id} className="section-card career-item" onClick={() => open(j.id)}>
              <span className="career-icon">{j.company.slice(0, 1)}</span>
              <span>
                <strong>{jobName(j)}</strong>
                <small>
                  {[j.location, j.channel, `更新于 ${stamp(j.updated_at)}`].filter(Boolean).join(' · ')}
                </small>
              </span>
              <b>{j.status}</b>
              <ChevronRight size={18} />
            </button>
          ))}
        </>
      ) : (
        <>
          <div className="career-bar">
            <button className="button subtle" onClick={() => open('')}>
              ‹ 全部投递
            </button>
            <button
              className="button secondary"
              onClick={() => {
                setForm(jobData(job))
                setDialog('edit')
              }}
            >
              编辑投递
            </button>
            <button className="button subtle danger-text" onClick={() => setDialog('delete')}>
              删除投递
            </button>
          </div>
          <section className="section-card career-panel">
            <div className="career-bar">
              <h2>{jobName(job)}</h2>
              <select
                aria-label="当前投递状态"
                disabled={!!task.busy}
                value={job.status}
                onChange={(e) => save({ ...jobData(job), status: e.target.value }, job.id)}
              >
                {statuses.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </div>
            <p>
              {job.location || '未填写地点'} · {job.channel || '未填写渠道'} ·{' '}
              {job.resume_version_id ? `主简历 v${job.resume_version_id}` : '未关联简历'}
            </p>
            {job.url && <p className="muted">岗位链接：{job.url}</p>}
            {job.match_id && (
              <a className="career-link" href={`/resume-match#session=${job.match_id}`}>
                查看关联匹配记录
              </a>
            )}
            <small>
              创建于 {stamp(job.created_at)}　更新于 {stamp(job.updated_at)}
            </small>
            <div className="page-actions">
              <a className="button secondary" href={`/coach#job=${job.id}`}>
                面试准备与练习记录
              </a>
              <button className="button primary" onClick={() => setRound(true)}>
                记录面试进度
              </button>
              <a className="career-link" href={`/interviews#job=${job.id}`}>
                ＋ 关联新面试资料
              </a>
              {records
                .filter((r) => r.application_id === job.id)
                .map((r) => (
                  <a key={r.id} className="career-link" href={`/interviews#id=${r.id}`}>
                    {r.title}
                  </a>
                ))}
            </div>
          </section>
          <section className="section-card career-panel">
            <div className="career-bar">
              <h2>
                <Clock3 size={20} /> 投递时间线
              </h2>
              <button className="button primary" onClick={() => setDialog('event')}>
                记录事件
              </button>
            </div>
            {!timeline.length && <p>暂无事件。</p>}
            {[false, true].map((confirmed) =>
              timeline
                .filter((t) => t.confirmed === confirmed)
                .map((t) => (
                  <article key={t.id} className={`career-event ${confirmed ? '' : 'pending'}`}>
                    <strong>
                      {!confirmed && '待确认建议 · '}
                      {t.name}
                    </strong>
                    <p>{t.description}</p>
                    <small>
                      {confirmed ? stamp(t.occurred_at) : '尚未记入实际进展'} · {sources[t.source]} · 记录于{' '}
                      {stamp(t.created_at)}
                    </small>
                    {t.confirmed &&
                      t.name.startsWith('预约') &&
                      !timeline.some(
                        (x) =>
                          x.confirmed && x.name === '参加' + t.name.slice(2) && x.created_at >= t.created_at,
                      ) && (
                        <button className="button secondary" onClick={() => setRound(t)}>
                          参加{t.name.slice(2)}
                        </button>
                      )}
                    {t.confirmed && t.name.startsWith('参加') && !t.record_id && (
                      <a className="career-link" href={uploadLink(job.id, t)}>
                        补充面试资料 →
                      </a>
                    )}
                    {t.record_id && (
                      <a
                        className="career-link"
                        href={`/interviews#id=${t.record_id}${t.file_id ? `&file=${t.file_id}` : ''}`}
                      >
                        {t.file_id ? '查看关联附件' : '查看面试记录'}
                      </a>
                    )}
                    {!confirmed && (
                      <form
                        className="career-bar"
                        onSubmit={(e) => {
                          e.preventDefault()
                          const occurred_at = new Date(
                            String(new FormData(e.currentTarget).get('when')),
                          ).toISOString()
                          void task.run(async () => {
                            await api(`events/${t.id}/confirm`, 'POST', { occurred_at })
                            await load(selected)
                          })
                        }}
                      >
                        <label>
                          实际发生时间
                          <input type="datetime-local" name="when" required />
                        </label>
                        <button disabled={!!task.busy} className="button secondary">
                          确认发生
                        </button>
                      </form>
                    )}
                    <button
                      className="button subtle danger-text"
                      onClick={() => {
                        if (confirm('确认移除这条时间线记录？'))
                          void task.run(async () => {
                            await api(`events/${t.id}`, 'DELETE')
                            await load(selected)
                          })
                      }}
                    >
                      {confirmed ? '移除' : '忽略'}
                    </button>
                  </article>
                )),
            )}
          </section>
        </>
      )}
      {round && job && (
        <RoundDialog
          job={job}
          timeline={timeline}
          scheduled={round === true ? undefined : round}
          refresh={async () => {
            await load(job.id)
          }}
          close={() => setRound(null)}
        />
      )}
      {dialog && (
        <Dialog
          title={
            {
              new: imported.length ? '加入投递时间线' : '新建投递',
              edit: '编辑投递',
              event: '记录事件',
              delete: '删除投递',
            }[dialog]
          }
          close={close}
          busy={!!task.busy}
          kind="career-modal"
        >
          {feedback}
          {dialog === 'delete' ? (
            <>
              <p>确认删除「{job?.company}」的投递及时间线？关联面试资料、简历和匹配记录将保留。</p>
              <button
                className="button danger"
                disabled={!!task.busy}
                onClick={() =>
                  void task.run(
                    async () => {
                      await api(`applications/${selected}`, 'DELETE')
                      close()
                      await load()
                      setCompany('')
                      window.history.replaceState(null, '', '/applications')
                    },
                    '正在删除…',
                    '已删除投递。',
                  )
                }
              >
                确认删除
              </button>
            </>
          ) : dialog === 'event' ? (
            <form
              className="career-stack"
              onSubmit={(e) => {
                e.preventDefault()
                addEvent(new FormData(e.currentTarget))
              }}
            >
              <label>
                事件名称
                <select value={eventType} onChange={(e) => setEventType(e.target.value)}>
                  {events.map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
              </label>
              {eventType === '自定义事件' && (
                <JobNameInput
                  label="自定义名称"
                  kind="event"
                  recent={timeline.map((t) => t.name)}
                  value={custom}
                  required
                  onChange={setCustom}
                />
              )}
              <label>
                发生时间
                <input name="date" type="datetime-local" required defaultValue={localTime()} />
              </label>
              <label>
                描述
                <textarea name="description" rows={3} />
              </label>
              <label>
                关联面试记录
                <select
                  value={linked?.id || ''}
                  onChange={(e) => {
                    const id = e.target.value
                    setLinked(null)
                    if (id) void task.run(async () => setLinked(await api(`records/${id}`)))
                  }}
                >
                  <option value="">不关联</option>
                  {records
                    .filter((r) => !r.application_id || r.application_id === selected)
                    .map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.title}
                      </option>
                    ))}
                </select>
              </label>
              {!!linked?.files.length && (
                <label>
                  关联附件
                  <select name="file">
                    <option value="">不关联</option>
                    {linked.files.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.filename}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <button className="button primary" disabled={!!task.busy}>
                保存事件
              </button>
            </form>
          ) : (
            <form
              className="career-stack"
              onSubmit={(e) => {
                e.preventDefault()
                const old = jobs.find((j) => j.id === existing)
                save(
                  old ? { ...jobData(old), match_id: form.match_id || old.match_id } : form,
                  old?.id || (dialog === 'edit' ? selected : ''),
                )
              }}
            >
              {!!imported.length && (
                <>
                  <p>将记录：{imported.join('、')}</p>
                  <label>
                    加入到
                    <select value={existing} onChange={(e) => setExisting(e.target.value)}>
                      <option value="">新建投递</option>
                      {jobs
                        .filter(
                          (j) =>
                            (j.match_id === form.match_id && !!form.match_id) ||
                            (sameName(j.company, form.company) && sameName(j.job_title, form.job_title)),
                        )
                        .map((j) => (
                          <option key={j.id} value={j.id}>
                            {jobName(j)}
                          </option>
                        ))}
                    </select>
                  </label>
                </>
              )}
              {!existing && (
                <>
                  {(
                    [
                      ['company', '公司名称'],
                      ['job_title', '岗位名称'],
                      ['url', '岗位链接'],
                      ['location', '工作地点'],
                      ['channel', '投递渠道'],
                    ] as const
                  ).map(([key, label]) =>
                    key === 'url' ? (
                      <label key={key}>
                        {label}
                        <input
                          type="url"
                          value={form.url}
                          onChange={(e) => setForm({ ...form, url: e.target.value })}
                        />
                      </label>
                    ) : (
                      <JobNameInput
                        key={key}
                        kind={key === 'job_title' ? 'title' : key}
                        label={label}
                        value={form[key]}
                        recent={jobs.map((j) => j[key])}
                        required={key === 'company' || key === 'job_title'}
                        onChange={(v) => setForm({ ...form, [key]: v })}
                      />
                    ),
                  )}
                  <label>
                    投递状态
                    <select
                      value={form.status}
                      onChange={(e) => setForm({ ...form, status: e.target.value })}
                    >
                      {statuses.map((s) => (
                        <option key={s}>{s}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    关联主简历
                    <select
                      disabled={!!imported.length && !!form.match_id}
                      value={form.resume_version_id || ''}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          resume_version_id: Number(e.target.value) || null,
                          match_id: null,
                        })
                      }
                    >
                      <option value="">暂不关联</option>
                      {versions.map((v) => (
                        <option key={v} value={v}>
                          主简历 v{v}
                        </option>
                      ))}
                    </select>
                  </label>
                </>
              )}
              <button className="button primary" disabled={!!task.busy}>
                保存投递
              </button>
            </form>
          )}
        </Dialog>
      )}
    </main>
  )
}
