import { TermInput } from './TermInput'
import { JobNameInput } from './JobNameInput'
import { useState } from 'react'
import { BookOpen, Plus, Search, Trash2 } from 'lucide-react'
import { categories, jobName, type Review, type Source } from './career'

export const blank: Review = {
  company: '',
  job_title: '',
  interview_date: null,
  round: '',
  method: '',
  questions: [],
  experience: '',
  reflection: '',
  summary: '',
  advice: '',
  tags: [],
}
const splitTags = (text: string) => [
  ...new Set(
    text
      .split(/[,，、]/)
      .map((t) => t.trim())
      .filter(Boolean),
  ),
]

export function ReviewEditor({
  initial,
  busy,
  submit,
  cancel,
}: {
  initial: Review
  busy: boolean
  submit: (data: Review) => void
  cancel: () => void
}) {
  const [data, set] = useState(initial)
  const [ids, setIds] = useState(initial.questions.map(() => crypto.randomUUID()))
  function update(index: number, patch: Partial<Review['questions'][number]>) {
    set({ ...data, questions: data.questions.map((q, i) => (index === i ? { ...q, ...patch } : q)) })
  }
  return (
    <form
      className="section-card career-panel"
      onSubmit={(e) => {
        e.preventDefault()
        submit(data)
      }}
    >
      <div className="career-bar">
        <h2>审核面试资料</h2>
        <b>待确认</b>
      </div>
      <div className="career-grid">
        {(
          [
            ['company', '公司'],
            ['job_title', '岗位'],
            ['round', '面试轮次'],
            ['method', '面试方式'],
          ] as const
        ).map(([key, label]) => (
          <JobNameInput
            key={key}
            label={label}
            kind={key === 'job_title' ? 'title' : key}
            value={data[key]}
            onChange={(value) => set({ ...data, [key]: value })}
          />
        ))}
        <label>
          面试日期
          <input
            type="date"
            value={data.interview_date || ''}
            onChange={(e) => set({ ...data, interview_date: e.target.value || null })}
          />
        </label>
        <label>
          记录标签
          <TermInput
            term="tags"
            placeholder="用逗号分隔"
            defaultValue={data.tags.join('，')}
            onChange={(e) => set({ ...data, tags: splitTags(e.target.value) })}
          />
        </label>
      </div>
      <h3>问题与真实回答 · {data.questions.length}</h3>
      {data.questions.map((q, i) => (
        <div className="career-stack question-edit" key={ids[i]}>
          <div className="career-bar">
            <strong>问题 {i + 1}</strong>
            <button
              type="button"
              className="button subtle danger-text"
              onClick={() => {
                set({ ...data, questions: data.questions.filter((_, n) => n !== i) })
                setIds(ids.filter((_, n) => n !== i))
              }}
            >
              <Trash2 size={16} />
              删除问题
            </button>
          </div>
          <label>
            问题原文
            <textarea
              rows={2}
              required
              maxLength={300}
              value={q.text}
              onChange={(e) => update(i, { text: e.target.value })}
            />
          </label>
          <div className="career-grid">
            <label>
              问题分类
              <select value={q.category} onChange={(e) => update(i, { category: e.target.value })}>
                {categories.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </label>
            <label>
              问题标签
              <TermInput
                term="tags"
                defaultValue={q.tags.join('，')}
                placeholder="用逗号分隔"
                onChange={(e) => update(i, { tags: splitTags(e.target.value) })}
              />
            </label>
          </div>
          <label>
            当时的回答
            <textarea rows={3} value={q.answer} onChange={(e) => update(i, { answer: e.target.value })} />
          </label>
          <label>
            面试官追问
            <textarea rows={2} value={q.followup} onChange={(e) => update(i, { followup: e.target.value })} />
          </label>
        </div>
      ))}
      <button
        type="button"
        className="button secondary"
        onClick={() => {
          setIds([...ids, crypto.randomUUID()])
          set({
            ...data,
            questions: [
              ...data.questions,
              { text: '', answer: '', category: '其他', followup: '', tags: [] },
            ],
          })
        }}
      >
        <Plus size={16} />
        新增问题
      </button>
      {(
        [
          ['experience', '面试经验原文'],
          ['reflection', '个人复盘原文'],
          ['summary', 'AI 总结'],
          ['advice', 'AI 改进建议'],
        ] as const
      ).map(([key, label]) => (
        <label key={key}>
          {label}
          <textarea rows={3} value={data[key]} onChange={(e) => set({ ...data, [key]: e.target.value })} />
        </label>
      ))}
      <div className="career-bar">
        <button type="button" className="button secondary" onClick={cancel}>
          取消编辑
        </button>
        <button disabled={busy} className="button primary">
          确认保存到资料库
        </button>
      </div>
    </form>
  )
}

export function QuestionLibrary({ items, open }: { items: Source[]; open: (id: string) => void }) {
  const [query, setQuery] = useState('')
  const [type, setType] = useState('')
  const [tag, setTag] = useState('')
  const [date, setDate] = useState('')
  const [scope, setScope] = useState('全部')
  const visible = items.filter((q) => {
    const search =
      scope === '公司'
        ? q.company
        : scope === '岗位'
          ? q.job_title
          : scope === '问题'
            ? q.text
            : `${jobName(q)} ${q.text}`
    return (
      search.toLowerCase().includes(query.trim().toLowerCase()) &&
      (!type || type === q.category) &&
      (!tag || q.tags.includes(tag)) &&
      (!date || q.interview_date === date)
    )
  })
  const groups = new Map<string, Source[]>()
  visible.forEach((q) => {
    const list = groups.get(q.question_id) || []
    list.push(q)
    groups.set(q.question_id, list)
  })
  return (
    <>
      <div className="career-filters">
        <select aria-label="搜索范围" value={scope} onChange={(e) => setScope(e.target.value)}>
          {['全部', '公司', '岗位', '问题'].map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <label>
          <Search size={18} />
          <input
            placeholder="搜索公司、岗位或问题"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <select aria-label="按分类筛选" value={type} onChange={(e) => setType(e.target.value)}>
          <option value="">所有分类</option>
          {categories.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
        <select aria-label="按标签筛选" value={tag} onChange={(e) => setTag(e.target.value)}>
          <option value="">所有标签</option>
          {[...new Set(items.flatMap((q) => q.tags))].map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
        <input
          aria-label="按面试日期筛选"
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
        />
      </div>
      {!groups.size && (
        <div className="career-empty">
          <BookOpen />
          <h3>{items.length ? '没有匹配的问题' : '确认面试资料后，问题会出现在这里'}</h3>
        </div>
      )}
      {Array.from(groups, ([id, questions]) => (
        <details className="section-card career-panel" key={id}>
          <summary>
            <b>{questions.length} 条来源</b>　{questions[0].text}
          </summary>
          {questions.map((q) => (
            <article key={q.id} className="career-stack question-edit">
              <strong>
                {jobName(q) || '独立资料'} · {q.round || '未注明轮次'}
              </strong>
              <small>{[q.interview_date, q.category, ...q.tags].filter(Boolean).join(' · ')}</small>
              <p>原题：{q.text}</p>
              <p>回答：{q.answer || '未记录'}</p>
              {q.followup && <p>追问：{q.followup}</p>}
              {q.reflection && <p>复盘：{q.reflection}</p>}
              <button className="button secondary" onClick={() => open(q.record_id)}>
                查看来源：{q.title}
              </button>
            </article>
          ))}
        </details>
      ))}
    </>
  )
}
