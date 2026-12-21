import { ChromeFill } from './ChromeFill'
import {TermInput} from './TermInput'
import {exportKey, SubmitApplication} from './SubmitApplication'
import {named} from './jobSuggestions'
import { useEffect, useState, type FormEvent } from 'react'
import { ArrowRight, BriefcaseBusiness, CheckCircle2, Clock3, FileSearch, FileText, Layers, Plus, RefreshCw, Sparkles } from 'lucide-react'
import type { BridgeJob } from './ChromeBridge'
import { ApplicationCopy } from './ApplicationCopy'
import { Dialog } from './Dialog'
import { JDGaps, JobDescriptionDialog } from './JobDescription'
import { matchingApi, type Answer, type Coverage, type MatchField, type MatchStatus, type Report, type Session, type Supplement, type Value } from './matching'

const statuses: Record<MatchStatus, string> = { matched: '已匹配', confirm: '需要确认', missing: '信息缺失', application: '岗位申请问题', manual: '人工处理' }
const sessionLabels = { in_progress: '进行中', completed: '已完成', cancelled: '已取消' }
const sourceLabels = { resume: '主简历', supplement: '求职资料补充库', answer: '用户确认' }
const needsQuestion = (f: MatchField) => f.status === 'confirm' || f.status === 'missing' || f.status === 'application'
const showValue = (value: Value) => Array.isArray(value) ? value.join('、') : value
const stamp = (s: string) => new Date(s).toLocaleString('zh-CN', { hour12: false })
const message = (error: unknown) => error instanceof Error ? error.message : '操作未完成，请稍后重试。'
const idPattern = /^[a-f0-9]{32}$/
const initial = new URLSearchParams(window.location.hash.slice(1))
const hashId = (key: string) => { const value = initial.get(key) || ''; return idPattern.test(value) ? value : '' }
const isOther = (option: string) => /^(其他|其它|other(?:s|\s*\(?please specify\)?)?|其他\s*[（(]?请(?:注明|说明)[）)]?)$/iu.test(option.trim())

function websiteQuestion(field: MatchField) {
  const title = field.record?.title ? `「${field.record.title}」` : ''
  const questions: Record<string, string> = {
    name: '简历上要使用的姓名是什么？', email: '招聘方可以通过哪个邮箱联系你？',
    phone: '招聘方可以通过哪个手机号码联系你？', location: '你目前居住在哪个城市？',
    website: '你的个人主页网址是什么？', linkedin: '你的 LinkedIn 主页链接是什么？',
    school: '上面这段教育经历对应的学校全称是什么？', major: `你在${title}就读的专业全称是什么？`,
    degree: `你在${title}攻读的学历或学位是什么？`, graduation: `你从${title}毕业或预计毕业的时间是什么时候？`,
    education_start: `你是什么时候进入${title}学习的？`, gpa: `你在${title}的绩点是多少？`, coursework: `你在${title}修读了哪些主要课程？`,
    project: '这段经历对应的项目叫什么名字？', project_details: `请用一句话补充${title}的项目简介。`,
    project_role: `你在${title}项目中担任什么角色？`, project_tech: `你在${title}项目中用过哪些技术或工具？`,
    project_start: `你从什么时候开始参与${title}项目？`, project_end: `你什么时候结束了对${title}项目的参与？`,
    work_details: `你在${title}的主要工作职责是什么？`, employer: '这段工作或实习所在的公司全称是什么？',
    position: `你在${title}担任什么职位？`, work_start: `你什么时候入职${title}？`, work_end: `你什么时候离开${title}？`,
    awards: '这项荣誉的完整名称是什么？', award_date: `你是什么时候获得${title}的？`,
    certification: '这张证书的全称是什么？', certificate_date: `你是什么时候取得${title}的？`, certificate_issuer: `${title}由哪家机构颁发？`,
    languages: '这项语言能力对应哪种语言？', language_level: `你的${title}熟练程度如何？`,
    summary: '你想在简历开头放一段怎样的个人简介？', skills: '你有哪些希望列在简历上的技能？',
  }
  return field.resume_field ? questions[field.standard_key] || `请补充${title}的${field.standard_label}。` : field.label
}

function ExperienceQuestion({ item, busy, error, submit, back, phrase }: {
  phrase: () => Promise<{ text: string }>
  item: NonNullable<Report['jd']>['items'][number]; busy: boolean; error: string
  submit: (value: string | null) => void; back?: () => void
}) {
  const [answer, setAnswer] = useState(item.answer ?? '')
  const [phrasing, setPhrasing] = useState(false)
  const [phraseError, setPhraseError] = useState('')
  async function condense() {
    setPhrasing(true); setPhraseError('')
    try { setAnswer((await phrase()).text) }
    catch (err) { setPhraseError(message(err)) }
    finally { setPhrasing(false) }
  }
  return <section className="section-card match-question interview-card">
    <header><span className="section-icon"><Sparkles size={19} /></span><strong>仅对照 JD · 可选补充</strong></header>
    <p className="muted">岗位要求：{item.requirement}</p>
    {item.quote && <blockquote>简历里写到：“{item.quote}”</blockquote>}
    <form className="match-answer-form" onSubmit={e => { e.preventDefault(); if (!phrasing && answer.trim()) submit(answer.trim()) }}>
      <label className="match-question-label" id="match-question-title" htmlFor="experience-answer">有符合这项要求、但简历中还没有写明的事实吗？</label>
      <textarea id="experience-answer" rows={4} maxLength={4000} value={answer} disabled={busy || phrasing} onChange={e => setAnswer(e.target.value)}
        placeholder="仅填写希望加入简历的真实信息，没有需要补充的内容可以跳过。" />
      {(error || phraseError) && <p className="notice error" role="alert">{error || phraseError}</p>}
      <div className="page-actions"><button type="submit" className="button primary" disabled={busy || phrasing || !answer.trim()}>保存回答</button>
        {item.answer && (answer === item.answer
          ? <button type="button" className="button secondary" disabled={busy || phrasing} onClick={() => void condense()}>{phrasing ? '正在整理…' : '用 Qwen 精简此回答'}</button>
          : <button type="button" className="button secondary" disabled={busy} onClick={() => setAnswer(item.answer ?? '')}>恢复原回答</button>)}
        {item.resolution === 'pending' && <button type="button" className="button secondary" disabled={busy} onClick={() => submit(null)}>跳过</button>}
        {back && <button type="button" className="button subtle" disabled={busy} onClick={back}>返回</button>}
      </div>
    </form>
  </section>
}

function Question({ field, related, busy, error, save, skip, back }: {
  field: MatchField; related: MatchField[]; busy: boolean; error: string; save: (answer: Answer) => Promise<void>; skip: () => Promise<void>; back?: () => void
}) {
  const [value, setValue] = useState<Value>(field.answer ?? field.suggestion ?? '')
  const [other, setOther] = useState(field.other ?? field.evidence.find(source => source.source === 'supplement' && field.suggestion === source.value)?.other ?? '')
  const [reuse, setReuse] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [validation, setValidation] = useState('')
  const options = field.options
  const checked = Array.isArray(value) ? value : value ? [value] : []
  const hasOther = !!options.length && checked.some(isOther)
  const inputType = ['email', 'tel', 'url', 'date', 'month', 'week', 'time', 'datetime-local', 'number'].includes(field.kind) ? field.kind : 'text'
  const form = (event: FormEvent) => {
    event.preventDefault()
    if (!checked.some(v => v.trim())) { setValidation('请先填写或选择答案，也可以跳过。'); return }
    setValidation('')
    if (reuse && !confirm) { setConfirm(true); return }
    void save({ value, ...(hasOther && other.trim() ? { other } : {}), save_for_future: reuse }).then(() => setConfirm(false))
  }

  return <section className="section-card match-question" aria-labelledby="match-question-title">
    <header><span className="section-icon"><Sparkles size={19} aria-hidden="true" /></span><div><h2 id="match-question-title">{field.record?.section || (field.resume_field ? '补充简历' : '官网申请信息')} · {field.standard_label}</h2></div></header>
    {field.record && <div className="fact-context">
      <strong>{field.record.title || '待补充名称'}</strong>
      {field.record.detail && <p>{field.record.detail}</p>}
      {related.map(f => <span key={f.field_key}>{f.standard_label}：{showValue(f.answer!)}</span>)}
      <small>{field.record.basis} · 主简历第 {Number(field.record.path.match(/\d+/)?.[0]) + 1} 条{field.record.section}</small>
    </div>}
    {!field.resume_field && <p className="muted">仅用于申请，不写入简历。</p>}
    <form className="match-answer-form" onSubmit={form}>
      <label className="match-question-label" htmlFor={options.length ? undefined : 'match-answer'}>{websiteQuestion(field)} {field.required && <span className="bridge-required required">必填</span>}</label>
      {field.resume_field && <p className="muted">官网原题：{field.label}</p>}
      {field.evidence.length > 0 && <ul className="match-evidence">{field.evidence.map((source, i) => <li key={i}><strong>{sourceLabels[source.source]}</strong>：{showValue(source.value)}{source.other && ` · ${source.other}`} <code>{source.path}</code></li>)}</ul>}
      {options.length ? field.kind === 'checkbox' ? <fieldset className="match-options"><legend className="visually-hidden">官网选项</legend>{options.map(option => <label key={option}>
        <input type="checkbox" checked={checked.includes(option)} onChange={(e) => { setValue(e.target.checked ? [...checked, option] : checked.filter(item => item !== option)); setConfirm(false) }} />{option}</label>)}</fieldset>
        : <label className="match-select-label">官网选项<select value={checked[0] || ''} onChange={(e) => { setValue(e.target.value); setConfirm(false) }}><option value="">请选择</option>{options.map(option => <option key={option}>{option}</option>)}</select></label>
        : field.kind === 'textarea' || field.status === 'application' ? <textarea id="match-answer" value={checked[0] || ''} maxLength={4000} rows={4} onChange={e => { setValue(e.target.value); setConfirm(false) }} placeholder="填写你的答案" />
        : <TermInput term={field.standard_key} id="match-answer" type={inputType} step={inputType === 'number' ? 'any' : undefined} value={checked[0] || ''} maxLength={4000} onChange={e => { setValue(e.target.value); setConfirm(false) }} placeholder={/_date$|_start$|_end$|graduation/.test(field.standard_key) ? '如 2025 年 6 月，按实际精度填写' : '填写你的答案'} />}
      {hasOther && <label className="match-select-label">其他说明 <input value={other} maxLength={4000} onChange={e => { setOther(e.target.value); setConfirm(false) }} /></label>}
      {field.reusable && <label className="match-reuse"><input type="checkbox" checked={reuse} onChange={(e) => { setReuse(e.target.checked); setConfirm(false) }} />同时保存到求职资料补充库，供后续匹配参考</label>}
      {confirm && <p className="notice info" role="status">再次确认后，答案将以「{field.standard_label}」写入补充库。主简历保持原样。</p>}
      {(error || validation) && <p className="notice error" role="alert">{error || validation}</p>}
      <div className="page-actions"><button type="submit" className="button primary" disabled={busy}>{busy ? '正在保存…' : confirm ? '确认保存到补充库' : '确认答案'}</button>
        {field.resolution === 'pending' && <button type="button" className="button secondary" disabled={busy} onClick={() => void skip()}>跳过</button>}
        {back && <button type="button" className="button subtle" disabled={busy} onClick={back}>收起</button>}</div>
    </form>
  </section>
}

function MatchRows({ fields, ask, disabled }: { fields: MatchField[]; ask: (field: MatchField) => void; disabled: boolean }) {
  if (!fields.length) return <p className="match-empty">这一组没有字段。</p>
  return <div className="match-rows">{fields.map(field => {
    const status = field.resolution === 'answered' ? 'matched' : field.status
    const proposed = field.answer ?? field.suggestion
    return <details key={field.field_key} className="match-row"><summary>
      <span><strong>{field.record?.title && `${field.record.title} · `}{field.label}</strong><span className="muted">{field.standard_label}{field.required ? ' · 必填' : ''}</span></span>
      <span className={`match-tag ${status}`}>{field.resolution === 'answered' ? '已确认' : field.resolution === 'skipped' ? '已跳过' : statuses[status]}</span>
    </summary><div className="match-row-body">
      {field.record && <p>{field.record.basis} · {field.record.detail}</p>}
      <p>{field.reason} <span className="muted">字段识别置信度 {Math.round(field.confidence * 100)}%</span></p>
      {proposed !== null && <p><strong>{field.answer !== null ? '已确认答案：' : '有证据的建议：'}</strong>{showValue(proposed)}{field.other && ` · ${field.other}`}</p>}
      {field.evidence.length > 0 && <ul className="match-evidence">{field.evidence.map((source, i) => <li key={i}><strong>{sourceLabels[source.source]}{source.resume_version_id ? ` v${source.resume_version_id}` : ''}</strong> <code>{source.path}</code> · {showValue(source.value)}{source.other && ` · ${source.other}`}</li>)}</ul>}
      {field.options.length > 0 && <details><summary>官网选项（{field.options.length}）</summary><ul className="bridge-options">{field.options.map(option => <li key={option}>{option}</li>)}</ul></details>}
      {needsQuestion(field) && <button type="button" className="button secondary" disabled={disabled} onClick={() => ask(field)}>{field.resolution === 'answered' ? '修改答案' : '处理此问题'}</button>}
    </div></details>
  })}</div>
}

function CoveragePanel({ items }: { items: Coverage[] }) {
  const uncovered = items.filter(item => !item.covered_by.length)
  const covered = items.filter(item => item.covered_by.length)
  function groups(data: Coverage[]) {
    const sections = [...new Set(data.map(item => item.section))]
    return sections.map(section => <details className="match-row" key={section}><summary><strong>{section}</strong><span>{data.filter(item => item.section === section).length} 项</span></summary>
      <ul className="match-evidence match-row-body">{data.filter(item => item.section === section).map(item => <li key={item.path}><strong>{item.label}：</strong>{showValue(item.value)}{!item.covered_by.length && item.related_section_on_form && <span className="match-coverage-hint">官网有同类栏目，建议优先核对</span>}</li>)}</ul>
    </details>)
  }
  return <div className="match-coverage"><div className="match-rows"><h3>未找到对应栏目 · {uncovered.length}</h3><p className="muted">这些内容仍应保留在简历附件中。工作经历、项目、技能和奖项若与岗位有关，可以优先检查。</p>{groups(uncovered)}</div>
    <div className="match-rows"><h3>已覆盖 · {covered.length}</h3><p className="muted">只统计已有明确来源的匹配和已确认答案。</p>{groups(covered)}</div></div>
}

export function ResumeMatch() {
  const [jobs, setJobs] = useState<BridgeJob[]>([])
  const [jobId, setJobId] = useState(hashId('job'))
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [jdTarget, setJdTarget] = useState<{ id: string; label: string } | null>(null)
  const [history, setHistory] = useState<Session[]>([])
  const [supplements, setSupplements] = useState<Supplement[]>([])
  const [report, setReport] = useState<Report | null>(null)
  const [copyOpen, setCopyOpen] = useState(false)
  const [editing, setEditing] = useState<string | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState<'start' | 'load' | 'change' | 'library' | null>(null)
  const [error, setError] = useState('')
  const [answerError, setAnswerError] = useState('')
  const [notice, setNotice] = useState('')
  const [dialog, setDialog] = useState<'cancel' | 'library' | null>(null)

  function update(current: Report) {
    setReport(current)
    window.history.replaceState(null, '', `#session=${current.session_id}`)
    setEditing(null)
    setHistory(previous => [current, ...previous.filter(row => row.session_id !== current.session_id)])
  }

  useEffect(() => {
    let active = true
    const loadJobs = async () => {
      try {
        const result = await window.applymateDesktop?.getChromeJobs()
        if (active && result?.ok) setJobs(result.data)
      } catch { /* The match history remains available even when Chrome is closed. */ }
    }
    void loadJobs()
    const timer = window.setInterval(loadJobs, 3000)
    void matchingApi.history().then(async rows => {
      if (!active) return
      setHistory(rows)
      const selected = hashId('session') || (!hashId('job') ? rows.find(row => row.status === 'in_progress')?.session_id : undefined)
      if (selected) { const current = await matchingApi.report(selected); if (active) update(current) }
    }).catch(err => { if (active) setError(message(err)) }).finally(() => { if (active) setLoaded(true) })
    return () => { active = false; window.clearInterval(timer) }
  }, [])

  async function start() {
    setBusy('start'); setError(''); setAnswerError(''); setNotice('')
    try { update(await matchingApi.start(target?.job_id || '', drafts[selectedJob])); setNotice('匹配报告已保存。') }
    catch (err) { setError(message(err)) }
    finally { setBusy(null) }
  }
  async function open(sessionId: string) {
    setBusy('load'); setError(''); setAnswerError(''); setNotice('')
    try { update(await matchingApi.report(sessionId)) }
    catch (err) { setError(message(err)) }
    finally { setBusy(null) }
  }
  async function change(operation: () => Promise<Report>, caption: string, question = true) {
    setBusy('change'); setNotice(''); setError(''); setAnswerError('')
    try { update(await operation()); setNotice(caption); setDialog(null) }
    catch (err) { (question ? setAnswerError : setError)(message(err)) }
    finally { setBusy(null) }
  }
  async function library() {
    setBusy('library'); setError('')
    try { setSupplements(await matchingApi.supplements()); setDialog('library') }
    catch (err) { setError(message(err)) }
    finally { setBusy(null) }
  }
  async function reuse(item: Supplement) {
    setBusy('library'); setError('')
    try { const updated = await matchingApi.reuse(item.key, !item.reusable); setSupplements(items => items.map(row => row.key === updated.key ? updated : row)) }
    catch (err) { setError(message(err)) }
    finally { setBusy(null) }
  }

  const jdIndex = editing ? (editing.startsWith('jd_') ? Number(editing.slice(3)) : null) : report?.progress.current_jd
  const jdItem = jdIndex != null ? report?.jd?.items[jdIndex] : null
  const current = editing ? report?.fields.find(field => field.field_key === editing) : report?.progress.current
  const responses = [
    ...(report?.jd?.items ?? []).flatMap((item, i) => item.resolution === 'pending' ? [] : [{ key: `jd_${i}`, label: item.requirement, answer: item.answer }]),
    ...(report?.fields ?? []).flatMap(field => field.resolution === 'pending' ? [] : [{ key: field.field_key, label: websiteQuestion(field), answer: field.answer && showValue(field.answer) }]),
  ]
  const selectedJob = jobId || jobs[0]?.job_id || 'jd'
  const target = jobs.find(job => job.job_id === selectedJob)
  const incomplete = target && (!named(target.page.company)||!named(target.page.job_title))
  let exported=''
  try { if (report) exported=localStorage.getItem(exportKey(report.session_id))||'' } catch { /* private storage unavailable */ }
  const disabled = !!busy || report?.status === 'cancelled'
  function ask(key: string) {
    setEditing(key)
    setAnswerError('')
    window.requestAnimationFrame(() => document.getElementById('match-question-title')?.scrollIntoView({ block: 'center' }))
  }

  return <main className="workspace match-workspace">
    <div className="page-heading"><div><h1>简历匹配</h1><p>对照官网表单，补齐简历中缺少的事实，生成投递副本。</p></div>
      <button className="button secondary" type="button" disabled={!!busy} onClick={() => void library()}><Layers size={18} aria-hidden="true" />求职资料补充库</button></div>
    {error && <p className="notice error" role="alert">{error}</p>}
    {notice && <p className="notice success" role="status"><CheckCircle2 size={18} aria-hidden="true" />{notice}</p>}
    <div className="match-layout">
      <div className="match-main">
        <section className="section-card match-target"><div><span className="section-icon"><BriefcaseBusiness size={20} aria-hidden="true" /></span><h2>匹配招聘岗位</h2></div>
          <div className="match-target-actions">
            <label className="visually-hidden" htmlFor="match-job">本次匹配岗位</label>
            <select id="match-job" value={selectedJob} disabled={!!busy} onChange={e => setJobId(e.target.value)}>
              {jobId && jobId !== 'jd' && !target && <option value={jobId}>此前选中的岗位（需重新发送）</option>}
              {jobs.map(job => <option key={job.job_id} value={job.job_id}>{job.page.company || job.page.domain} · {job.page.job_title || '岗位未识别'}</option>)}
              <option value="jd">仅匹配 JD（无需官网表单）</option>
            </select>
            <button className="button secondary" type="button" disabled={!!busy || (!target && selectedJob !== 'jd')} onClick={() => {
              setJobId(selectedJob)
              setJdTarget({ id: selectedJob, label: target ? `${target.page.company || target.page.domain} · ${target.page.job_title || '岗位未识别'}` : '仅匹配 JD' })
            }}>
              <FileText size={17} />{drafts[selectedJob] ? '编辑 JD' : '添加 JD'}</button>
            <button className="button primary" type="button" disabled={!!busy || !!incomplete || !loaded || (!target && !(selectedJob === 'jd' && drafts.jd))} onClick={() => void start()}><Sparkles size={17} aria-hidden="true" />{busy === 'start' ? '正在匹配…' : '开始匹配'}</button>
          </div>
          {drafts[selectedJob] && <p className="jd-preview">已添加 JD · {drafts[selectedJob].length} 字　{drafts[selectedJob]}</p>}
        </section>
        {!loaded && <p className="match-empty" role="status">正在读取匹配记录…</p>}
        {incomplete && <p className="notice info">请先在<a href="/">工作台</a>补全公司和岗位名称。</p>}
        {exported && report && !copyOpen && <SubmitApplication key={report.session_id} report={report} exported={exported} />}
        {loaded && !report && <div className="empty-state match-empty-card"><span className="empty-illustration"><FileSearch size={40} aria-hidden="true" /></span><h2>准备好后，开始匹配</h2><p>先保存主简历，再选择 Chrome 发来的岗位，或直接添加 JD 文字和截图。</p><a className="button secondary" href="/my-resume">查看我的简历 <ArrowRight size={16} aria-hidden="true" /></a></div>}
        {report && <>
          <section className="section-card match-report interview-heading">
            <div className="match-report-heading"><div><p className="match-kicker">{report.company || report.page?.domain || 'JD 匹配'} · 主简历 v{report.resume_version_id}</p>
              <h2>{report.job_title || report.page?.title || '简历补充问答'}</h2></div>
              {!exported && <a className="button secondary" href={`/applications#match=${report.session_id}`}>加入投递时间线</a>}
              <button type="button" className="button primary" disabled={disabled} onClick={() => setCopyOpen(true)}><FileText size={18} />制作投递简历</button></div>
            <p className="muted">{report.status === 'cancelled' ? '本次任务已取消' : `${report.page ? `已自动匹配 ${report.fields.filter(f => f.status === 'matched' && f.resume_field).length} 项简历信息 · ` : ''}已补充 ${report.progress.answered} 项，跳过 ${report.progress.skipped} 项，待补充 ${report.progress.pending} 项`}</p>
        <ChromeFill key={report.updated_at} report={report} disabled={!!busy} />
            {report.progress.total > 0 && <progress max={report.progress.total} value={report.progress.answered + report.progress.skipped} aria-label="问答进度" />}
          </section>
          {jdItem && jdIndex != null && <ExperienceQuestion key={`${report.session_id}:${jdIndex}:${editing}`} item={jdItem} busy={!!busy} error={answerError}
            phrase={() => matchingApi.phrase(report.session_id, jdIndex)}
            submit={value => void change(() => matchingApi.replyJD(report.session_id, jdIndex, value), value ? '回答已保存。' : '已跳过此问题。')}
            back={editing ? () => { setEditing(null); setAnswerError('') } : undefined} />}
          {current && <Question key={`${report.session_id}:${current.field_key}:${current.resolution}:${editing ?? ''}`} field={current}
            related={report.fields.filter(f => current.record && f.record?.path === current.record.path && f.field_key !== current.field_key && f.answer)} busy={!!busy} error={answerError}
            save={answer => change(() => matchingApi.answer(report.session_id, current.field_key, answer), answer.save_for_future ? '答案已确认，并保存到补充库。' : '答案已确认并保存。')}
            skip={() => change(() => matchingApi.skip(report.session_id, current.field_key), '已跳过此问题。')}
            back={editing ? () => { setEditing(null); setAnswerError('') } : undefined} />}
          {report.legacy && <p className="notice info">这是旧版匹配记录，已保存的回答仍可查看。请重新选择岗位并开始匹配，以按具体经历补充信息。</p>}
          {!report.legacy && !current && !jdItem && report.status !== 'cancelled' && <p className="notice success"><CheckCircle2 size={18} />没有待回答的问题了。可以核对回答，制作投递简历。</p>}
          {responses.length > 0 && <section className="section-card match-report"><h2>问答记录</h2>
            {responses.map(item => <div className="match-gap" key={item.key}><div><strong>{item.label}</strong><p>{item.answer || '已跳过'}</p></div>
              <button className="button secondary" disabled={disabled} onClick={() => ask(item.key)}>{item.answer ? '修改回答' : '重新回答'}</button></div>)}
          </section>}
          {report.jd && <details className="section-card match-report interview-details" open={!report.page}><summary>岗位描述对照{report.page && ' · 不计入简历补充进度'}</summary><JDGaps jd={report.jd} /></details>}
          <details className="section-card match-report interview-details"><summary>查看匹配依据与官网原题</summary>

            {report.page && <><p className="match-url">{report.page_url} · {stamp(report.scan_at)}</p>
              <MatchRows fields={report.fields} ask={field => ask(field.field_key)} disabled={disabled} />
              <details><summary>简历覆盖情况</summary><CoveragePanel items={report.coverage} /></details></>}
            {report.status === 'in_progress' && <button className="button subtle danger-text" type="button" disabled={!!busy} onClick={() => setDialog('cancel')}>取消本次任务</button>}
          </details>
          {copyOpen && <ApplicationCopy report={report} close={() => setCopyOpen(false)} />}
        </>}
      </div>
      <aside className="section-card match-history" aria-label="匹配记录"><h2><Clock3 size={19} aria-hidden="true" />匹配记录</h2>
        {history.length === 0 ? <p className="match-empty">暂无历史记录。</p> : history.map(item => <button className="match-history-item" type="button" key={item.session_id} aria-current={report?.session_id === item.session_id ? 'true' : undefined} disabled={!!busy} onClick={() => void open(item.session_id)}>
          <strong>{item.page_url ? item.job_title || '岗位未识别' : '仅匹配 JD'}</strong><span>{item.page_url ? item.company || '公司未识别' : stamp(item.created_at)} · {sessionLabels[item.status]}</span></button>)}
      </aside>
    </div>
    {jdTarget && <JobDescriptionDialog initial={drafts[jdTarget.id] || ''} target={jdTarget.label}
      close={() => setJdTarget(null)} save={text => { setDrafts(old => ({ ...old, [jdTarget.id]: text })); setJdTarget(null) }} />}
    {dialog === 'cancel' && report && <Dialog title="取消本次匹配？" close={() => setDialog(null)} busy={!!busy}><p>已保存的答案会留在记录中。取消后无法继续本次问答。</p>{error && <p className="notice error" role="alert">{error}</p>}
      <div className="dialog-actions"><button type="button" className="button secondary" disabled={!!busy} onClick={() => setDialog(null)}>继续匹配</button><button type="button" className="button danger" disabled={!!busy} onClick={() => void change(() => matchingApi.cancel(report.session_id), '本次匹配已取消。', false)}>确认取消</button></div></Dialog>}
    {dialog === 'library' && <Dialog title="求职资料补充库" close={() => setDialog(null)} busy={!!busy}>
      <p className="muted">只保存你主动确认的资料。停用后，后续匹配不会引用这条资料。</p>
      {error && <p className="notice error" role="alert">{error}</p>}
      {supplements.length === 0 ? <p className="match-empty"><Plus size={18} aria-hidden="true" />还没有可复用资料。</p> : <div className="match-rows">{supplements.map(item => <div className="match-supplement" key={item.key}><div><strong>{item.label}</strong><p>{showValue(item.value)}{item.other && ` · ${item.other}`}</p><p className="muted">用户确认 · {stamp(item.updated_at)}</p></div>
        <button className="button secondary" type="button" disabled={!!busy} onClick={() => void reuse(item)}><RefreshCw size={15} aria-hidden="true" />{item.reusable ? '停用复用' : '启用复用'}</button></div>)}</div>}
    </Dialog>}
  </main>
}
