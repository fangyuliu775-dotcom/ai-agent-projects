import { useEffect, useRef, useState } from 'react'
import { Timer, ArrowRight } from 'lucide-react'
import { call, remember, params, type Props, type Options } from './coachApi'
import { Answer } from './CoachAnswer'
import { Choices } from './CoachSetup'
import { stamp } from './career'

type Mock = {
  id: string
  mode: string
  kind: string
  round_name: string
  language: string
  difficulty: string
  status: string
  step: number
  deadline: string | null
  cursor: number
  current: string
  followup: boolean
  created_at: string
  total: number
}
type Turn = {
  step: number
  question_id: string
  question: string
  text: string
  feedback: string
  followup: boolean
}
type Full = Mock & { turns: Turn[] }
type Report = {
  summary: string
  compact: boolean
  dimensions: {
    dimension: string
    evaluation: string
    strength: string
    issue: string
    suggestion: string
    step: number
    quote: string
  }[]
  strong: number[]
  improve: number[]
  retry: number[]
  knowledge: string[]
  next_time: string
}
export function CoachMock({
  plan,
  task,
  practice,
  review,
}: Props & { practice: string; review: (id: string) => void }) {
  const [list, setList] = useState<Mock[]>([]),
    [m, setMock] = useState<Full>(),
    [report, setReport] = useState<Report>(),
    [answer, type] = useState(''),
    [round, name] = useState('初面'),
    [minutes, duration] = useState(15),
    [now, tick] = useState(Date.now())
  const [opts, set] = useState<Options>({
    kind: plan.kind,
    difficulty: plan.difficulty,
    language: plan.language,
    count: Math.min(5, plan.total),
  })
  const base = `plans/${plan.id}/mocks`
  function select(v?: Full) {
    setMock(v)
    setReport(undefined)
    remember('mock', v?.id || '')
    type('')
    tick(Date.now())
    if (v) setList((prev) => [v, ...prev.filter((x) => x.id !== v.id)])
  }
  async function result(v: Full) {
    const data = await call<Report>('mocks/' + v.id + '/report', 'POST')
    select({ ...v, status: '已完成' })
    setReport(data)
  }
  async function view(id: string) {
    const v = await call<Full>('mocks/' + id)
    select(v)
    if (v.status === '已完成' && v.mode === '完整模拟') await result(v)
  }
  function start(id?: string) {
    void task.run(async () => {
      const v = await call<Full>(
        base,
        'POST',
        id ? { mode: '自由练习', question_id: id } : { ...opts, round_name: round, minutes },
      )
      select(v)
    }, '正在准备本轮面试…')
  }
  useEffect(() => {
    let live = true
    void task.run(async () => {
      const items = await call<Mock[]>(base)
      if (!live) return
      setList(items)
      const id = params().get('mock')
      if (id && items.some((x) => x.id === id)) await view(id)
      else if (practice) {
        const v = await call<Full>(base, 'POST', { mode: '自由练习', question_id: practice })
        if (live) select(v)
      }
    })
    return () => {
      live = false
    }
  }, [plan.id, practice])
  const timeoutHandled = useRef('')
  const active = m?.status === '进行中'
  const left = m?.deadline ? Math.max(0, Math.ceil((Date.parse(m.deadline) - now) / 1000)) : null
  useEffect(() => {
    if (active && m?.deadline) {
      const t = setInterval(() => tick(Date.now()), 1000)
      return () => clearInterval(t)
    }
  }, [active, m?.deadline])
  useEffect(() => {
    if (!m || !active || left !== 0 || task.busy || timeoutHandled.current === m.id) return
    timeoutHandled.current = m.id
    void task.run(async () => {
      const ended = await call<Full>('mocks/' + m.id + '/finish', 'POST')
      select(ended)
      if (ended.turns.length) await result(ended)
    }, '本轮时间已到，正在整理已提交的回答…')
  }, [left, active, task.busy])
  function submit(finish = false) {
    if (!m) return
    void task.run(async () => {
      const v = await call<Full>(
        `mocks/${m.id}/${finish ? 'finish' : 'turns'}`,
        'POST',
        finish ? undefined : { step: m.step, text: answer },
      )
      select(v)
      if (v.status === '待复盘' && v.turns.length) await result(v)
    }, '正在核对回答，结束后将生成报告…')
  }
  function remove(id: string) {
    if (confirm('删除这次练习的回答和报告？'))
      void task.run(async () => {
        await call('mocks/' + id, 'DELETE')
        setList(list.filter((x) => x.id !== id))
        if (id === m?.id) select()
      })
  }
  if (!m)
    return (
      <>
        <section className="section-card career-panel coach-stack">
          <h2>完整模拟</h2>
          <p className="muted">文字作答，每题最多追问一次，面试结束后统一复盘。离开页面时继续计时。</p>
          <Choices value={opts} change={set} max={plan.total} />
          <div className="coach-grid">
            <label>
              面试轮次
              <select value={round} onChange={(e) => name(e.target.value)}>
                {['初面', '复面', '终面', '人力资源面'].map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            </label>
            <label>
              时长
              <select value={minutes} onChange={(e) => duration(+e.target.value)}>
                {[5, 10, 15, 30, 45, 60].map((n) => (
                  <option key={n} value={n}>
                    {n} 分钟
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="page-actions">
            <button className="button primary" onClick={() => start()}>
              开始模拟面试 <ArrowRight size={17} />
            </button>
            <button className="button secondary" onClick={() => review('')}>
              去题库选题练习
            </button>
          </div>
        </section>
        <h3>练习记录</h3>
        {!list.length && <div className="career-empty">还没有模拟记录。</div>}
        {list.map((x) => (
          <div key={x.id} className="section-card career-panel career-bar">
            <div>
              <b>
                {x.mode} · {x.round_name} · {x.status}
              </b>
              <p className="muted">
                {stamp(x.created_at)} · 已答 {x.step} 次
              </p>
            </div>
            <button className="button secondary" onClick={() => void task.run(() => view(x.id))}>
              {x.status === '进行中' ? '继续面试' : '查看复盘'}
            </button>
            <button className="button subtle danger-text" onClick={() => remove(x.id)}>
              删除
            </button>
          </div>
        ))}
      </>
    )
  const free = m.mode === '自由练习'
  return (
    <>
      <div className="career-bar">
        <button className="button subtle" onClick={() => select()}>
          ‹ 练习记录
        </button>
        <span>
          {m.mode} · {m.kind} · {m.language} · {m.difficulty}
        </span>
        {active && !free && (
          <button
            className="button secondary"
            onClick={() => {
              if (confirm('提前结束本次模拟并复盘？')) submit(true)
            }}
          >
            结束面试
          </button>
        )}
      </div>
      {active ? (
        <section className="section-card coach-stage coach-stack">
          <div className="career-bar">
            <span className="coach-tag">
              第 {m.cursor + 1} / {m.total} 题 {m.followup ? '· 追问' : ''}
            </span>
            {left !== null && (
              <strong>
                <Timer size={17} /> {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}
              </strong>
            )}
          </div>
          <h2>{m.current}</h2>
          <textarea
            rows={7}
            maxLength={6000}
            aria-label="我的回答"
            placeholder="按真实经历作答，尽量讲清你的具体行动和结果…"
            value={answer}
            onChange={(e) => type(e.target.value)}
          />
          <div className="career-bar">
            <span className="muted">已保存 {m.step} 条回答</span>
            <button
              className="button primary"
              disabled={!answer.trim() || left === 0}
              onClick={() => submit()}
            >
              提交回答
            </button>
          </div>
        </section>
      ) : (
        <>
          {free && m.turns[0] && (
            <section className="section-card career-panel coach-stack">
              <h2>自由练习反馈</h2>
              <h3>{m.turns[0].question}</h3>
              <p>{m.turns[0].text}</p>
              <p className="coach-evidence">{m.turns[0].feedback}</p>
              <div className="page-actions">
                <button className="button primary" onClick={() => start(m.turns[0].question_id)}>
                  重新回答
                </button>
                <button className="button secondary" onClick={() => review(m.turns[0].question_id)}>
                  查看题目依据
                </button>
              </div>
              <Answer id={m.turns[0].question_id} task={task} />
            </section>
          )}
          {!free && !report && (
            <div className="career-empty">
              {m.step ? (
                <>
                  <h3>回答已保存</h3>
                  <button
                    className="button primary"
                    onClick={() => void task.run(() => result(m), '正在生成报告…')}
                  >
                    生成复盘报告
                  </button>
                </>
              ) : (
                '本轮已结束，没有可复盘的回答。'
              )}
            </div>
          )}
          {report && (
            <section className="section-card career-panel coach-stack">
              <h2>模拟面试报告</h2>
              <p>{report.summary}</p>
              <p className="muted">
                仅用于练习，不代表招聘结果。
                {report.compact ? '简版点评来自 Qwen，练习建议和总结由本地整理。' : ''}
              </p>
              <div className="coach-ratings">
                {report.dimensions.map((d) => (
                  <details key={d.dimension}>
                    <summary>{d.dimension}</summary>
                    <p>{d.evaluation}</p>
                    <p>优点：{d.strength}</p>
                    <p>问题：{d.issue}</p>
                    <p>改进：{d.suggestion}</p>
                    {d.quote && (
                      <blockquote>
                        第 {d.step + 1} 次回答：{d.quote}
                      </blockquote>
                    )}
                  </details>
                ))}
              </div>
              {(
                [
                  ['strong', '表现较好'],
                  ['improve', '需要加强'],
                  ['retry', '推荐重练'],
                ] as const
              ).map(([k, t]) => (
                <div key={k}>
                  <b>{t}</b>
                  {report[k].length
                    ? report[k].map((i) => (
                        <p key={i}>
                          {m.turns[i].question}{' '}
                          <button className="career-link" onClick={() => start(m.turns[i].question_id)}>
                            练习原题
                          </button>
                        </p>
                      ))
                    : '　暂无'}
                </div>
              ))}
              <p>待补知识：{report.knowledge.join('、') || '未列出'}</p>
              <p>下次建议：{report.next_time}</p>
            </section>
          )}
          {!free &&
            m.turns.map((t) => (
              <details key={t.step} className="section-card career-panel">
                <summary>
                  {t.step + 1}. {t.question}
                </summary>
                <p className="coach-copy">{t.text}</p>
                <p className="coach-evidence">{t.feedback}</p>
                <button className="button secondary" onClick={() => review(t.question_id)}>
                  回到对应原题
                </button>
              </details>
            ))}
          <button className="button subtle danger-text" onClick={() => remove(m.id)}>
            删除本次记录
          </button>
        </>
      )}
    </>
  )
}
