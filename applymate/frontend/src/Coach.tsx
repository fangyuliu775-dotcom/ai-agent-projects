import { useEffect, useState } from 'react'
import {
  ArrowRight,
  BookOpenCheck,
  CheckCircle2,
  GraduationCap,
  MessagesSquare,
  Plus,
  Timer,
} from 'lucide-react'
import { api, type Job, jobName, stamp, useTask } from './career'
import {
  call,
  tabs,
  label,
  params,
  remember,
  version,
  levels,
  kinds,
  type Brief,
  type Detail,
  type Props,
  type Question,
} from './coachApi'
import { CoachSetup } from './CoachSetup'
import { CoachChat } from './CoachChat'
import { Answer } from './CoachAnswer'
import { CoachMock } from './CoachMock'

export function Coach() {
  const task = useTask()
  const job = params().get('job') || ''
  const [jobs, setJobs] = useState<Job[]>([])
  const [list, setList] = useState<Brief[]>([]),
    [plan, setPlan] = useState<Detail>(),
    [tab, setTab] = useState(Math.max(0, tabs.indexOf(params().get('tab') || ''))),
    [setup, open] = useState<'new' | 'again' | ''>(''),
    [practice, setPractice] = useState('')
  const [question, setQuestion] = useState(params().get('question') || '')
  function go(index: number, q = '') {
    setTab(index)
    task.clear()
    remember('tab', tabs[index])
    remember('mock', '')
    setPractice(index === 3 ? q : '')
    setQuestion(index === 1 ? q : '')
    remember('question', index === 1 ? q : '')
  }
  function show(p: Detail) {
    remember('plan', p.id)
    setPlan(p)
    open('')
    setList((prev) => [p, ...prev.filter((x) => x.id !== p.id)])
  }
  async function load() {
    const [all, applications] = await Promise.all([call<Brief[]>('plans'), api<Job[]>('applications')])
    setJobs(applications)
    setList(all)
    const target =
      all.find((p) => p.id === params().get('plan') && (!job || p.application_id === job)) ||
      all.find((p) => !job || p.application_id === job)
    if (job && params().has('new')) {
      remember('new', '')
      open('new')
    } else if (target) show(await call<Detail>('plans/' + target.id))
    else if (job) open('new')
  }
  useEffect(() => {
    void task.run(load)
  }, [])
  const waiting = jobs.filter(
    (j) =>
      ['已投递', '笔试中', '面试中', '等待反馈'].includes(j.status) &&
      !list.some((p) => p.application_id === j.id && p.match_id === j.match_id),
  )
  const options = list.filter((p) => !job || p.application_id === job)
  function pick(id: string) {
    void task.run(async () => {
      const data = await call<Detail>('plans/' + id)
      go(0)
      remember('chat', '')
      show(data)
    })
  }
  function remove() {
    if (plan && window.confirm('删除此计划的题库、答案、聊天、笔记及模拟报告？此操作无法撤销。'))
      void task.run(async () => {
        await call('plans/' + plan.id, 'DELETE')
        setPlan(undefined)
        remember('plan', '')
        go(0)
        await load()
      })
  }
  return (
    <main className="workspace career coach">
      <div className="page-heading">
        <div>
          <h1>面试教练</h1>
          {job && (
            <a className="career-link" href={`/applications#id=${job}`}>
              ‹ 返回投递详情
            </a>
          )}
        </div>
        <div className="page-actions">
          {options.length > 0 && (
            <select
              aria-label="切换准备计划"
              disabled={!!task.busy}
              value={plan?.id || ''}
              onChange={(e) => pick(e.target.value)}
            >
              {options.map((p) => (
                <option key={p.id} value={p.id}>
                  {jobName(p)} · {stamp(p.created_at)}
                </option>
              ))}
            </select>
          )}
          <button
            disabled={!!task.busy}
            className="button primary"
            onClick={() => {
              task.clear()
              open('new')
            }}
          >
            <Plus size={18} />
            新建准备
          </button>
        </div>
      </div>
      {!job && !setup && waiting.length > 0 && (
        <section className="section-card career-panel coach-stack">
          <h2>待准备的投递</h2>
          {waiting.map((j) => (
            <a
              className="career-bar career-link"
              key={j.id}
              href={`/coach#job=${j.id}&new=1`}
              onClick={(e) => {
                e.preventDefault()
                window.location.hash = `job=${j.id}&new=1`
                window.location.reload()
              }}
            >
              <span>{jobName(j)}</span>开始准备 →
            </a>
          ))}
        </section>
      )}
      {setup && (
        <CoachSetup
          job={job}
          task={task}
          previous={setup === 'again' ? plan : undefined}
          close={() => {
            task.clear()
            open('')
          }}
          created={(p) => {
            show(p)
            go(1)
            remember('chat', '')
          }}
        />
      )}
      {!setup && (task.busy || task.error || task.notice) && (
        <div role="status" className={'notice ' + (task.error ? 'error' : 'info')}>
          {task.busy || task.error || task.notice}
        </div>
      )}
      {!plan && !task.busy && (
        <section className="coach-hero coach-welcome">
          <span className="career-icon">
            <GraduationCap />
          </span>
          <h2>从一份目标岗位开始练习</h2>
          <p>结合简历与岗位描述生成预测题，打磨回答，再进行一次模拟面试。</p>
          <button className="button primary" onClick={() => open('new')}>
            创建第一份准备计划 <ArrowRight size={17} />
          </button>
        </section>
      )}
      {plan && (
        <fieldset key={plan.id} disabled={!!task.busy} className="coach-body">
          <div className="career-tabs">
            {tabs.map((t, i) => (
              <button key={t} aria-pressed={tab === i} onClick={() => go(i)}>
                {t}
              </button>
            ))}
          </div>
          {tab !== 0 && (
            <div className="coach-context">
              <strong>{jobName(plan)}</strong>
              <span>{version(plan)}</span>
              <span>{plan.jd ? '含岗位描述' : '未提供 JD'}</span>
              <span>历史资料 {plan.history.length} 份</span>
            </div>
          )}
          {tab === 0 && (
            <>
              <div className="coach-hero">
                <div>
                  <span className="coach-tag">
                    {plan.kind} · {plan.difficulty} · {plan.language}
                  </span>
                  <h2>{jobName(plan)}</h2>
                  <p>
                    {version(plan)}　{plan.jd ? '已关联 JD' : '无 JD'}　{stamp(plan.created_at)}
                  </p>
                </div>
                <div>
                  <strong>
                    已掌握 {plan.mastered} / {plan.total}
                  </strong>
                  <progress value={plan.mastered} max={plan.total} />
                </div>
              </div>
              <div className="coach-shortcuts">
                {[BookOpenCheck, MessagesSquare, Timer].map((Icon, i) => (
                  <button key={i} className="section-card" onClick={() => go(i + 1)}>
                    <Icon />
                    <strong>{tabs[i + 1]}</strong>
                    <span>
                      {['查看预测题与参考答案', '讨论项目，保存准备笔记', '计时练习，查看复盘报告'][i]}
                    </span>
                  </button>
                ))}
              </div>
              <div className="career-bar">
                <h3>准备依据</h3>
                <button className="button secondary" onClick={() => open('again')}>
                  重新生成新版
                </button>
                <button className="button subtle danger-text" onClick={remove}>
                  删除计划
                </button>
              </div>
              <section className="section-card career-panel coach-stack">
                {plan.warnings.map((w) => (
                  <p key={w}>{w}</p>
                ))}
                {plan.jd && (
                  <details>
                    <summary>岗位描述 · {plan.analysis.length} 条匹配记录</summary>
                    <p className="coach-copy">{plan.jd}</p>
                    {plan.analysis.map((x, i) => (
                      <p key={i}>
                        <b>
                          {x.status === 'matched' ? '已满足' : x.status === 'partial' ? '部分符合' : '待补充'}
                        </b>
                        　{x.requirement} {x.suggestion}
                      </p>
                    ))}
                  </details>
                )}
                <p>
                  {plan.history.length
                    ? '已授权：' + plan.history.map((h) => `${h.title}（${h.source}）`).join('、')
                    : '本计划未使用历史面试资料。'}
                </p>
                {plan.application_id && (
                  <a className="career-link" href={`/applications#id=${plan.application_id}`}>
                    查看关联投递 →
                  </a>
                )}
              </section>
            </>
          )}
          {tab === 1 && (
            <Bank plan={plan} task={task} update={show} target={question} practice={(q) => go(3, q)} />
          )}
          {tab === 2 && <CoachChat plan={plan} task={task} />}
          {tab === 3 && <CoachMock plan={plan} task={task} practice={practice} review={(id) => go(1, id)} />}
        </fieldset>
      )}
    </main>
  )
}

function Bank({
  plan,
  task,
  update,
  target,
  practice,
}: Props & { update: (p: Detail) => void; target: string; practice: (id: string) => void }) {
  const [query, search] = useState(''),
    [kind, choose] = useState(''),
    [level, setLevel] = useState(''),
    [selected, select] = useState(target)
  const list = plan.questions.filter(
    (q) =>
      (!kind || kind === q.category) &&
      (!level || level === q.difficulty) &&
      (q.text + q.ability + q.requirement).toLowerCase().includes(query.toLowerCase()),
  )
  const q = list.find((q) => q.question_id === selected) || list[0]
  return (
    <>
      <div className="career-filters">
        <input
          aria-label="搜索面试题"
          placeholder="搜索题目、能力或岗位要求"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        <select aria-label="题目分类" value={kind} onChange={(e) => choose(e.target.value)}>
          <option value="">全部分类</option>
          {kinds.slice(1).map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
        <select aria-label="题目难度" value={level} onChange={(e) => setLevel(e.target.value)}>
          <option value="">全部难度</option>
          {levels.map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
      </div>
      {!q ? (
        <div className="career-empty">没有符合条件的题目。</div>
      ) : (
        <div className="coach-split">
          <div className="coach-list">
            {list.map((v, i) => (
              <button
                key={v.question_id}
                aria-pressed={v === q}
                onClick={() => {
                  select(v.question_id)
                  remember('question', v.question_id)
                }}
              >
                <small>
                  {i + 1} · {v.category} {v.mastered ? ' · 已掌握' : ''}
                </small>
                <span>{v.text}</span>
              </button>
            ))}
          </div>
          <section className="section-card career-panel coach-stack">
            <div className="career-bar">
              <span className="coach-tag">AI 预测 · {q.credibility}</span>
              <span>{q.priority}优先级</span>
            </div>
            <h2>{q.text}</h2>
            <p>
              <b>考察能力：</b>
              {q.ability}
            </p>
            <p>{q.reason}</p>
            <div className="page-actions">
              <button className="button primary" onClick={() => practice(q.question_id)}>
                自由练习
              </button>
              <button
                className="button secondary"
                onClick={() =>
                  void task.run(async () =>
                    update(
                      await call<Detail>(`questions/${q.question_id}/mastery`, 'PUT', {
                        mastered: !q.mastered,
                      }),
                    ),
                  )
                }
              >
                <CheckCircle2 size={17} />
                {q.mastered ? '取消掌握' : '标记已掌握'}
              </button>
            </div>
            <Evidence question={q} />
            {q.history_ids.map((id) => {
              const h = plan.history.find((h) => h.record_id === id)
              return (
                <p key={id}>
                  参考资料：{h?.title} · {h?.source}
                </p>
              )
            })}
            <Answer key={q.question_id} id={q.question_id} task={task} />
            <details>
              <summary>可能的追问</summary>
              {q.followups.map((t) => (
                <p key={t}>{t}</p>
              ))}
            </details>
          </section>
        </div>
      )}
    </>
  )
}
function Evidence({ question: q }: { question: Question }) {
  return (
    <div className="coach-evidence">
      {q.requirement && (
        <p>
          <b>岗位要求</b>　{q.requirement}
        </p>
      )}
      {Object.entries(q.evidence).map(([k, v]) => (
        <p key={k}>
          <b>{label(k)}</b>　{v}
        </p>
      ))}
      {!Object.keys(q.evidence).length && <span>没有可引用的简历事实，请补充真实案例。</span>}
    </div>
  )
}
