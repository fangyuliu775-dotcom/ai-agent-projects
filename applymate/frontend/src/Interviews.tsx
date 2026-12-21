import { localTime } from './RoundDialog'
import { useEffect, useState } from 'react'
import { AudioLines, BookOpen, ChevronRight, Download, FileText, Plus, Sparkles } from 'lucide-react'
import { Dialog } from './Dialog'
import { blank, QuestionLibrary, ReviewEditor } from './InterviewReview'
import {
  api,
  download,
  jobName,
  stamp,
  useTask,
  type Entry,
  type FileInfo,
  type Job,
  type RecordDetail,
  type Source,
  type Timeline,
} from './career'

const params = new URLSearchParams(location.hash.slice(1))
const kinds = ['输入文字', '上传录音', '上传 Word']
const providers: Record<string, string> = { dashscope: '阿里云转写', local: '本地转写', manual: '手动录入' }
const fileInfo = (f: FileInfo) =>
  `${f.filename} · ${(f.size / 1024 / 1024).toFixed(2)} MB · ${stamp(f.uploaded_at)}`

export function Interviews() {
  const [jobs, setJobs] = useState<Job[]>([])
  const [records, setRecords] = useState<Entry[]>([])
  const [questions, setQuestions] = useState<Source[]>([])
  const [kept, setKept] = useState<FileInfo[]>([])
  const [available, setAvailable] = useState<string[]>([])
  const [record, setRecord] = useState<RecordDetail | null>(null)
  const [tab, setTab] = useState('面试记录')
  const [filter, setFilter] = useState('')
  const [mode, setMode] = useState(0)
  const [dialog, setDialog] = useState<'' | 'create' | 'file' | 'delete' | 'metadata' | 'ai' | 'cloud'>('')
  const [cloud, setCloud] = useState('')
  const [editing, edit] = useState(false)
  const [occurrence, setOccurrence] = useState<Timeline>()
  const [context, setContext] = useState<Timeline>()
  const [readingRound, readRound] = useState(false)
  const [linked, setLinked] = useState(params.get('job') || '')
  const task = useTask()
  const busy = !!task.busy
  const associated = jobs.find((j) => j.id === record?.application_id)
  const path = `records/${record?.id}`
  const visible = records.filter((r) =>
    [
      r.title,
      jobs.find((j) => j.id === r.application_id)?.company,
      jobs.find((j) => j.id === r.application_id)?.job_title,
    ]
      .join(' ')
      .toLowerCase()
      .includes(filter.toLowerCase()),
  )
  async function reload() {
    const [applications, all, sources, files, asr] = await Promise.all([
      api<Job[]>('applications'),
      api<Entry[]>('records'),
      api<Source[]>('questions'),
      api<FileInfo[]>('retained'),
      api<string[]>('providers'),
    ])
    setJobs(applications)
    setRecords(all)
    setQuestions(sources)
    setKept(files)
    setAvailable(asr)
    return applications
  }
  function display(next: RecordDetail | null) {
    setRecord(next)
    setOccurrence(undefined)
    edit(false)
    setDialog('')
    task.clear()
    window.history.replaceState(null, '', next ? `#id=${next.id}` : '/interviews')
    window.scrollTo(0, 0)
  }
  function open(id: string) {
    void task.run(async () => display(await api(`records/${id}`)))
  }
  useEffect(() => {
    void task.run(async () => {
      const apps = await reload()
      const id = params.get('id')
      if (id) {
        display(await api(`records/${id}`))
        const file = params.get('file')
        if (file) requestAnimationFrame(() => document.getElementById(file)?.scrollIntoView())
      } else if (linked) {
        if (!apps.some((j) => j.id === linked)) throw new Error('找不到对应的投递记录。')
        const event = params.get('event')
        if (event) {
          const items = await api<Timeline[]>(`applications/${linked}/events`)
          const t = items.find((t) => t.id === event && t.confirmed && t.name.startsWith('参加'))
          if (!t) throw new Error('该场面试已移除，请返回投递时间线。')
          if (t.record_id) {
            display(await api(`records/${t.record_id}`))
            return
          }
          setOccurrence(t)
          setMode(1)
        }
        setDialog('create')
      }
    })
  }, [])
  useEffect(() => {
    let active = true
    setContext(undefined)
    readRound(!!record?.application_id)
    if (record?.application_id)
      void api<Timeline[]>(`applications/${record.application_id}/events`)
        .then((list) => {
          if (active)
            setContext(
              list.find((t) => t.confirmed && t.record_id === record.id && t.name.startsWith('参加')),
            )
        })
        .catch(() => {})
        .finally(() => {
          if (active) readRound(false)
        })
    return () => {
      active = false
    }
  }, [record?.id, record?.application_id])
  useEffect(() => {
    function warn(e: BeforeUnloadEvent) {
      if (editing) {
        e.preventDefault()
        e.returnValue = true
      }
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [editing])
  function update(
    route: string,
    method: string,
    body: unknown,
    progress: string,
    message: string,
    review = false,
  ) {
    void task.run(
      async () => {
        const data = await api<RecordDetail>(route, method, body)
        display(data)
        edit(review)
        await reload()
      },
      progress,
      message,
    )
  }
  function describe(r: Entry) {
    const job = jobs.find((j) => j.id === r.application_id)
    return job ? jobName(job) : '独立资料'
  }
  function submit(data: FormData) {
    if (dialog === 'metadata') {
      update(
        path,
        'PUT',
        { title: data.get('title'), application_id: linked || null },
        '正在保存…',
        '资料信息已更新。',
      )
      return
    }
    const file = data.get('file')
    if (file instanceof File && file.size > (mode === 1 ? 100 : 20) * 1024 * 1024) {
      void task.run(async () => {
        throw new Error('录音最大 100 MB，Word 最大 20 MB。')
      })
      return
    }
    if (dialog === 'create' && linked) data.set('application_id', linked)
    if (dialog === 'create' && occurrence) data.set('event_id', occurrence.id)
    update(
      dialog === 'create' ? 'records' : `${path}/files`,
      'POST',
      data,
      '正在保存到本机…',
      '资料已保存在本机。',
    )
  }
  function transcribe(id: string, provider: string) {
    update(
      `files/${id}/transcribe`,
      'POST',
      { provider, cloud_consent: provider === 'dashscope' },
      '正在转写，请保持页面打开…',
      '转写完成，请校对文字。',
    )
  }
  function removeFile(f: FileInfo) {
    if (!confirm('永久删除这份原件和对应提取、转写文本？已保存的整理结果会保留。')) return
    void task.run(
      async () => {
        await api(`files/${f.id}`, 'DELETE')
        if (record) setRecord(await api(path))
        await reload()
      },
      '正在删除…',
      '已删除文件及转写文本。',
    )
  }
  const feedback = task.error ? (
    <p role="alert" className="notice error">
      {task.error}
    </p>
  ) : busy ? (
    <p role="status" className="notice info">
      {task.busy}
    </p>
  ) : (
    task.notice && <p className="notice success">{task.notice}</p>
  )
  const parentJob = jobs.find((j) => j.id === linked)
  const initial = record?.draft || record?.reviewed || blank
  const review = record?.reviewed
  return (
    <main className="workspace career">
      <div className="page-heading">
        <div>
          <h1>面试资料库</h1>
          <p>整理录音、面试笔记和复盘，按问题回看每次回答。</p>
        </div>
        {!editing && (
          <div className="page-actions">
            <button
              disabled={busy}
              className="button secondary"
              onClick={() => void task.run(() => download(), '正在导出…')}
            >
              <Download size={17} />
              导出求职资料
            </button>
            <button
              disabled={busy}
              className="button primary"
              onClick={() => {
                setMode(0)
                setLinked('')
                setOccurrence(undefined)
                setDialog('create')
                task.clear()
              }}
            >
              <Plus size={18} />
              新增资料
            </button>
          </div>
        )}
      </div>
      {!dialog && feedback}
      {record && associated && !editing && (
        <div className="career-bar">
          <a className="career-link" href={`/applications#id=${associated.id}`}>
            投递时间线
          </a>
          <a className="career-link" href={`/coach#job=${associated.id}`}>
            面试教练
          </a>
        </div>
      )}
      {record?.draft && associated && !context && record.draft.interview_date && (
        <p className="notice info">请在投递时间线核对建议，确认后才记录面试。</p>
      )}
      {!record ? (
        <>
          <div className="career-tabs">
            {['面试记录', '问题知识库', '保留的文件'].map((name, i) => (
              <button key={name} aria-pressed={tab === name} onClick={() => setTab(name)}>
                {name} · {[records.length, new Set(questions.map((q) => q.question_id)).size, kept.length][i]}
              </button>
            ))}
          </div>
          {tab === '问题知识库' ? (
            <QuestionLibrary items={questions} open={open} />
          ) : tab === '保留的文件' ? (
            <>
              {!kept.length && <p className="career-empty">暂无单独保留的原始文件。</p>}
              {kept.map((f) => (
                <div className="career-bar section-card career-panel" key={f.id}>
                  <strong>{fileInfo(f)}</strong>
                  <button className="button secondary" onClick={() => void task.run(() => download(f))}>
                    导出原件
                  </button>
                  <button className="button subtle danger-text" onClick={() => removeFile(f)}>
                    永久删除
                  </button>
                </div>
              ))}
            </>
          ) : (
            <>
              <div className="career-filters">
                <input
                  placeholder="搜索资料标题、公司或岗位"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                />
                <span className="muted">
                  待审核 {records.filter((r) => r.status === '待审核').length}　待转写{' '}
                  {records.filter((r) => r.status === '待转写').length}
                </span>
              </div>
              {!visible.length && !busy && (
                <div className="career-empty">
                  <BookOpen />
                  <h3>{records.length ? '没有匹配的资料' : '保存第一份面试资料'}</h3>
                  <p>支持文字、DOCX 以及 MP3、M4A、WAV 录音。</p>
                </div>
              )}
              {visible.map((r) => (
                <button
                  key={r.id}
                  className="section-card career-item"
                  disabled={busy}
                  onClick={() => open(r.id)}
                >
                  <span className="career-icon">{r.status === '待转写' ? <AudioLines /> : <FileText />}</span>
                  <span>
                    <strong>{r.title}</strong>
                    <small>
                      {describe(r)} · {stamp(r.updated_at)}
                    </small>
                  </span>
                  <b>{r.status}</b>
                  <ChevronRight size={18} />
                </button>
              ))}
            </>
          )}
        </>
      ) : (
        <>
          {!editing && (
            <div className="career-bar">
              <button className="button subtle" disabled={busy} onClick={() => display(null)}>
                ‹ 返回资料库
              </button>
              <button
                disabled={busy}
                className="button secondary"
                onClick={() => {
                  setDialog('metadata')
                  setLinked(record.application_id || '')
                }}
              >
                编辑与关联
              </button>
              <button
                disabled={busy}
                className="button subtle danger-text"
                onClick={() => setDialog('delete')}
              >
                删除资料
              </button>
            </div>
          )}
          <section className="section-card career-panel">
            <div className="career-bar">
              <h2>{record.title}</h2>
              <b>{record.status}</b>
            </div>
            <small>
              {describe(record)} · 更新于 {stamp(record.updated_at)}
            </small>
            {!editing && (
              <div className="page-actions">
                <button
                  disabled={busy}
                  className="button primary"
                  onClick={() => {
                    task.clear()
                    setDialog('ai')
                  }}
                >
                  <Sparkles size={16} />用 Qwen 整理
                </button>
                <button
                  disabled={busy || readingRound}
                  className="button secondary"
                  onClick={() => edit(true)}
                >
                  {record.draft ? '审核草稿' : review ? '编辑已确认资料' : '手动整理'}
                </button>
                <button
                  disabled={busy}
                  className="button secondary"
                  onClick={() => {
                    setMode(1)
                    setDialog('file')
                  }}
                >
                  添加附件
                </button>
              </div>
            )}
          </section>
          <div className={editing ? 'career-review' : 'career-stack'}>
            <section className="section-card career-panel career-original">
              <h3>原始材料</h3>
              {record.original && <p className="career-text">{record.original}</p>}
              {record.files.map((f) => (
                <article key={f.id + record.updated_at} id={f.id} className="career-stack question-edit">
                  <strong>{fileInfo(f)}</strong>
                  <small>
                    {f.status} {providers[f.provider]} · 原件保存在本机
                  </small>
                  {f.kind === 'docx' ? (
                    <p className="career-text">{f.extracted}</p>
                  ) : (
                    <>
                      {!editing && (
                        <>
                          <p className="muted">
                            上传不外发。只有确认云端转写后，才会将这份录音发送给阿里云。
                          </p>
                          {!available.length && <p>未配置语音服务，请手动粘贴转写文本。</p>}
                          <div className="page-actions">
                            {available.map((provider) => (
                              <button
                                key={provider}
                                disabled={busy}
                                className="button secondary"
                                onClick={() => {
                                  if (provider === 'dashscope') {
                                    setCloud(f.id)
                                    setDialog('cloud')
                                  } else if (!f.transcript || confirm('用本地转写结果替换当前转写文本？'))
                                    transcribe(f.id, provider)
                                }}
                              >
                                {providers[provider]}
                              </button>
                            ))}
                          </div>
                        </>
                      )}
                      {editing ? (
                        <p className="career-text">{f.transcript || '尚未转写'}</p>
                      ) : (
                        <form
                          className="career-stack"
                          onSubmit={(e) => {
                            e.preventDefault()
                            const text = String(new FormData(e.currentTarget).get('text'))
                            if (text.trim())
                              update(
                                `files/${f.id}/transcript`,
                                'PUT',
                                { text },
                                '正在保存…',
                                '转写文本已保存。',
                              )
                          }}
                        >
                          <label>
                            转写文本
                            <textarea
                              name="text"
                              required
                              rows={6}
                              maxLength={100000}
                              defaultValue={f.transcript}
                              placeholder="可手动粘贴转写文本，校对后保存"
                            />
                          </label>
                          <div className="page-actions">
                            <button className="button secondary" disabled={busy}>
                              保存转写文本
                            </button>
                            {f.transcript && (
                              <button
                                type="button"
                                className="button subtle danger-text"
                                disabled={busy}
                                onClick={() => {
                                  if (confirm('清除这份转写及时间戳？整理结果仍保留。'))
                                    update(
                                      `files/${f.id}/transcript`,
                                      'PUT',
                                      { text: '' },
                                      '正在清除…',
                                      '转写已清除。',
                                    )
                                }}
                              >
                                清除转写
                              </button>
                            )}
                          </div>
                        </form>
                      )}
                      {!!f.segments.length && (
                        <details>
                          <summary>时间戳</summary>
                          {f.segments.map((s, i) => (
                            <p key={i}>
                              {s.start.toFixed(1)}–{s.end.toFixed(1)} 秒　{s.text}
                            </p>
                          ))}
                        </details>
                      )}
                    </>
                  )}
                  {!editing && (
                    <div className="page-actions">
                      <button
                        className="button subtle"
                        disabled={busy}
                        onClick={() => void task.run(() => download(f))}
                      >
                        导出原件
                      </button>
                      <button
                        className="button subtle danger-text"
                        disabled={busy}
                        onClick={() => removeFile(f)}
                      >
                        删除文件
                      </button>
                    </div>
                  )}
                </article>
              ))}
            </section>
            {editing && (
              <ReviewEditor
                initial={{
                  ...initial,
                  round: initial.round || context?.name.slice(2) || '',
                  method: initial.method || context?.description.match(/^面试方式：(.+)/)?.[1] || '',
                  interview_date:
                    initial.interview_date ||
                    (context ? localTime(new Date(context.occurred_at)).slice(0, 10) : null),
                  company: initial.company || associated?.company || '',
                  job_title: initial.job_title || associated?.job_title || '',
                }}
                busy={busy}
                cancel={() => edit(false)}
                submit={(content) =>
                  update(
                    `${path}/review`,
                    'PUT',
                    { updated_at: record.updated_at, content },
                    '正在保存…',
                    '已确认入库，可在问题知识库中搜索。',
                  )
                }
              />
            )}
            {!editing && review && (
              <section className="section-card career-panel">
                <h2>已确认资料</h2>
                <p>
                  {[jobName(review), review.interview_date, review.round, review.method, ...review.tags]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
                {review.questions.map((q, i) => (
                  <details key={i}>
                    <summary>
                      {q.category} · {q.text}
                    </summary>
                    <p>当时的回答：{q.answer || '未记录'}</p>
                    {q.followup && <p>追问：{q.followup}</p>}
                  </details>
                ))}
                {review.experience && <p>面试经验：{review.experience}</p>}
                {review.reflection && <p>个人复盘：{review.reflection}</p>}
                {review.summary && <p>AI 总结：{review.summary}</p>}
                {review.advice && <p>AI 建议：{review.advice}</p>}
              </section>
            )}
          </div>
        </>
      )}
      {dialog && (
        <Dialog
          title={
            {
              create: '新增面试资料',
              file: '添加附件',
              metadata: '编辑与关联',
              delete: '删除面试资料',
              ai: '确认使用 Qwen 整理',
              cloud: '确认云端转写',
            }[dialog]
          }
          kind="career-modal"
          busy={busy}
          close={() => {
            setDialog('')
            if (dialog === 'create') {
              setOccurrence(undefined)
              window.history.replaceState(null, '', '/interviews')
            }
            task.clear()
          }}
        >
          {feedback}
          {dialog === 'delete' ? (
            <form
              className="career-stack"
              onSubmit={(e) => {
                e.preventDefault()
                const remove = new FormData(e.currentTarget).has('remove')
                void task.run(
                  async () => {
                    await api(path + (remove ? '/all' : ''), 'DELETE')
                    display(null)
                    await reload()
                  },
                  '正在删除…',
                  '资料已删除。',
                )
              }}
            >
              <p>将删除此资料、转写文本、草稿和关联的问题来源。其他面试记录不受影响。</p>
              <label>
                <input name="remove" type="checkbox" /> 同时永久删除本机原始文件
              </label>
              <small>未勾选时，可在「保留的文件」中导出或删除原件。</small>
              <button disabled={busy} className="button danger">
                确认删除
              </button>
            </form>
          ) : dialog === 'ai' ? (
            <div className="career-stack">
              <p>
                将把本条记录中的文字、Word 提取内容和已保存的转写文本发送给阿里云
                Qwen。录音和原始文件留在本机。
              </p>
              <p>结果会替换待审核草稿，确认前不会写入题库。</p>
              <button
                disabled={busy}
                className="button primary"
                onClick={() =>
                  update(
                    `${path}/analyze`,
                    'POST',
                    { consent: true, updated_at: record?.updated_at },
                    'Qwen 正在整理…',
                    '草稿已生成，请对照原文审核。',
                    true,
                  )
                }
              >
                确认发送文字并整理
              </button>
            </div>
          ) : dialog === 'cloud' ? (
            <div className="career-stack">
              <p>
                将把「{record?.files.find((f) => f.id === cloud)?.filename}
                」发送给阿里云语音识别服务，可能产生费用。成功后将替换已有转写文本。请确认已获云端处理授权。
              </p>
              <button
                disabled={busy}
                className="button primary"
                onClick={() => transcribe(cloud, 'dashscope')}
              >
                同意发送本次录音并转写
              </button>
            </div>
          ) : (
            <form
              className="career-stack"
              onSubmit={(e) => {
                e.preventDefault()
                submit(new FormData(e.currentTarget))
              }}
            >
              {dialog !== 'file' && (
                <>
                  <label>
                    资料标题
                    <input
                      name="title"
                      required
                      maxLength={300}
                      defaultValue={
                        dialog === 'metadata'
                          ? record?.title
                          : parentJob
                            ? [
                                jobName(parentJob),
                                occurrence?.name.slice(2) || '面试复盘',
                                occurrence && stamp(occurrence.occurred_at),
                              ]
                                .filter(Boolean)
                                .join(' · ')
                                .slice(0, 300)
                            : ''
                      }
                      placeholder="例如：产品经理一面复盘"
                    />
                  </label>
                  <label>
                    关联投递
                    <select
                      disabled={!!occurrence}
                      value={linked}
                      onChange={(e) => setLinked(e.target.value)}
                    >
                      <option value="">独立保存</option>
                      {jobs.map((j) => (
                        <option key={j.id} value={j.id}>
                          {jobName(j)}
                        </option>
                      ))}
                    </select>
                  </label>
                </>
              )}
              {dialog !== 'metadata' && (
                <>
                  <div className="career-tabs">
                    {kinds.map((k, i) =>
                      dialog === 'file' && i === 0 ? null : (
                        <button type="button" key={k} aria-pressed={mode === i} onClick={() => setMode(i)}>
                          {k}
                        </button>
                      ),
                    )}
                  </div>
                  {mode === 0 ? (
                    <label>
                      原始内容
                      <textarea
                        name="original"
                        maxLength={100000}
                        rows={10}
                        required
                        placeholder="粘贴面试问题、回答或个人复盘，原文单独保留。"
                      />
                    </label>
                  ) : (
                    <label key={mode}>
                      {mode === 1 ? '录音文件 · 最大 100 MB' : 'Word 文档 · DOCX 最大 20 MB'}
                      <input
                        type="file"
                        name="file"
                        required
                        accept={mode === 1 ? '.mp3,.m4a,.wav' : '.docx'}
                      />
                    </label>
                  )}
                  {mode === 1 && (
                    <>
                      <p className="muted">支持 MP3、M4A、WAV。仅保存在本机，云端转写需要另外确认。</p>
                      <label>
                        <input name="authorized" type="checkbox" required value="true" />{' '}
                        我已取得保存和处理这份录音所需的授权
                      </label>
                    </>
                  )}
                </>
              )}
              <button className="button primary" disabled={busy}>
                {dialog === 'metadata' ? '保存修改' : '保存到本机'}
              </button>
            </form>
          )}
        </Dialog>
      )}
    </main>
  )
}
