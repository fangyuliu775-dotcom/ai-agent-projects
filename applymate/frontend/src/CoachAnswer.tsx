import { useEffect, useState } from 'react'
import { call, type Draft, type Task } from './coachApi'

export function Answer({ id, task }: { id: string; task: Task }) {
  const [versions, set] = useState<Draft[]>([]),
    [draft, edit] = useState<Draft>(),
    [editing, toggle] = useState(false)
  const url = 'questions/' + id
  useEffect(() => {
    let live = true
    void task.run(async () => {
      const list = await call<Draft[]>(url + '/answers')
      if (live) {
        set(list)
        edit(list[0])
      }
    })
    return () => {
      live = false
    }
  }, [id])
  if (!draft) return null
  const save = (ai: boolean) =>
    void task.run(
      async () => {
        const { answer, approach, advice } = draft
        const item = await call<Draft>(
          url + (ai ? '/regenerate' : '/answers'),
          ai ? 'POST' : 'PUT',
          ai ? undefined : { answer, approach, advice, version: versions[0].version },
        )
        set([item, ...versions])
        edit(item)
        toggle(false)
      },
      ai ? '正在重新生成…' : '正在保存…',
      '已保存新版本。',
    )
  return (
    <>
      <div className="career-bar">
        <h3>参考答案</h3>
        <select
          aria-label="答案版本"
          disabled={editing}
          value={draft.version}
          onChange={(e) => edit(versions.find((a) => a.version === +e.target.value))}
        >
          {versions.map((v) => (
            <option key={v.version} value={v.version}>
              v{v.version} · {v.origin}
            </option>
          ))}
        </select>
      </div>
      {(
        [
          ['approach', '回答思路'],
          ['answer', '练习答案'],
          ['advice', '优化建议'],
        ] as const
      ).map(([k, t]) => (
        <div key={k}>
          <h4>{t}</h4>
          {editing ? (
            <textarea
              aria-label={t}
              rows={k === 'answer' ? 7 : 3}
              maxLength={6000}
              value={draft[k]}
              onChange={(e) => edit({ ...draft, [k]: e.target.value })}
            />
          ) : (
            <p className="coach-copy">{draft[k]}</p>
          )}
        </div>
      ))}
      <div className="page-actions">
        {editing ? (
          <>
            <button className="button primary" onClick={() => save(false)}>
              保存新版本
            </button>
            <button
              className="button secondary"
              onClick={() => {
                edit(versions[0])
                toggle(false)
              }}
            >
              取消
            </button>
          </>
        ) : (
          <>
            <button className="button secondary" onClick={() => toggle(true)}>
              编辑答案
            </button>
            <button className="button secondary" onClick={() => save(true)}>
              重新生成答案
            </button>
          </>
        )}
      </div>
    </>
  )
}
