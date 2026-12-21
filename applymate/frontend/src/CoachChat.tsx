import { useEffect, useRef, useState } from 'react'
import { Bookmark, Send } from 'lucide-react'
import { call, remember, params, type Props } from './coachApi'
import { headers, stamp } from './career'

type Message = {
  id: string
  chat_id: string
  role: 'user' | 'assistant'
  text: string
  edited: boolean
  saved: boolean
}
type Session = { id: string; updated_at: string; title: string }
type Full = Session & { messages: Message[] }
async function streamChat(path: string, payload: object, signal: AbortSignal, update: (v: string) => void) {
  const response = await fetch(`/api/career/coach/${path}`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json', Accept: 'application/x-ndjson' },
    body: JSON.stringify(payload),
    signal,
  }).catch(() => {
    throw new Error('无法连接面试教练，请检查桌面服务。')
  })
  if (!response.ok || !response.body)
    throw new Error(response.status === 409 ? '对话已更新，请刷新后重试。' : '问答暂时不可用，请重试。')
  if (response.headers.get('content-type')?.includes('application/json'))
    return (await response.json()) as Full
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = '',
    answer = ''
  try {
    while (true) {
      const { done, value } = await reader.read().catch(() => {
        throw new Error('连接中断，请重试。')
      })
      if (done) throw new Error('未收到完整回答，请重试。')
      const lines = (buffer + value).split('\n')
      buffer = lines.pop() || ''
      for (const line of lines) {
        if (!line) continue
        const event = JSON.parse(line)
        if (event.type === 'error') throw new Error(event.message)
        if (event.type === 'done') return event.conversation as Full
        if (event.type === 'delta') {
          answer += event.text
          update(answer)
        }
      }
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
}

export function CoachChat({ plan, task }: Props) {
  const base = `plans/${plan.id}`
  const [all, setAll] = useState<Session[]>([]),
    [chat, setChat] = useState<Full>(),
    [notes, setNotes] = useState<Message[]>([]),
    [saved, show] = useState(false),
    [text, type] = useState(''),
    [draft, edit] = useState<Message>()
  const [pending, setPending] = useState<{ question: string; reply: string }>()
  const active = useRef<AbortController | null>(null)
  useEffect(() => () => active.current?.abort(), [])
  const feed = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (feed.current) feed.current.scrollTop = feed.current.scrollHeight
  }, [chat, pending])
  function select(c?: Full) {
    setChat(c)
    remember('chat', c?.id || '')
    show(false)
    edit(undefined)
  }
  async function load(id = '') {
    const [list, items] = await Promise.all([
      call<Session[]>(base + '/chats'),
      call<Message[]>(base + '/notes'),
    ])
    setAll(list)
    setNotes(items)
    const found = list.find((x) => x.id === id) || list[0]
    select(found ? await call<Full>('chats/' + found.id) : undefined)
  }
  useEffect(() => {
    void task.run(() => load(params().get('chat') || ''))
  }, [plan.id])
  async function create() {
    const v = await call<Full>(base + '/chats', 'POST')
    select(v)
    setAll([v, ...all])
    return v
  }
  function send(retry = false) {
    if (active.current || task.busy) return
    const controller = new AbortController()
    active.current = controller
    const question = retry ? '' : text.trim()
    setPending({ question, reply: '' })
    if (!retry) type('')
    void task.run(async () => {
      try {
        const c = chat || (await create())
        const next = await streamChat(
          `chats/${c.id}/${retry ? 'regenerate' : 'messages'}`,
          {
            updated_at: c.updated_at,
            ...(retry ? {} : { text: question }),
          },
          controller.signal,
          (reply) => setPending({ question, reply }),
        )
        select(next)
        setAll([next, ...all.filter((x) => x.id !== c.id)])
      } catch (error) {
        if (!retry) type(question)
        if (!controller.signal.aborted) throw error
      } finally {
        active.current = null
        setPending(undefined)
      }
    }, '正在回答…')
  }
  function mark(m: Message, save: boolean) {
    void task.run(
      async () => {
        await call('messages/' + m.id, 'PUT', { text: m.text, saved: save })
        await load(chat?.id)
        show(saved)
      },
      '正在保存…',
      save ? '已加入准备笔记。' : '修改已保存。',
    )
  }
  return (
    <div className="coach-split">
      <aside className="coach-list">
        <button
          onClick={() =>
            void task.run(async () => {
              await create()
            })
          }
        >
          ＋ 新建会话
        </button>
        <button
          aria-pressed={saved}
          onClick={() => {
            show(true)
            edit(undefined)
          }}
        >
          准备笔记 · {notes.length}
        </button>
        {all.map((c) => (
          <button
            key={c.id}
            aria-pressed={!saved && chat?.id === c.id}
            onClick={() => void task.run(async () => select(await call<Full>('chats/' + c.id)))}
          >
            <span>{c.title}</span>
            <small>{stamp(c.updated_at)}</small>
          </button>
        ))}
      </aside>
      <section className="section-card career-panel coach-stack">
        <div className="career-bar">
          <h3>{saved ? '准备笔记' : 'AI 面试问答'}</h3>
          {chat && !saved && (
            <button
              className="button subtle danger-text"
              onClick={() => {
                if (confirm('删除此对话及其中保存的笔记？'))
                  void task.run(async () => {
                    await call('chats/' + chat.id, 'DELETE')
                    await load()
                  })
              }}
            >
              删除会话
            </button>
          )}
        </div>
        <p className="muted">
          {saved
            ? '仅保存在这份准备计划中。'
            : `参考本计划的 ${plan.total} 道题、岗位和简历相关片段${plan.history.length ? '及已授权面经' : ''}。`}
        </p>
        <div ref={feed} className="coach-feed">
          {saved && !notes.length && <p>点击助手回答下的「保存到笔记」即可在这里查看。</p>}
          {!saved && !pending && !chat?.messages.length && (
            <>
              <h3>你想先准备什么？</h3>
              {['如何用我的项目解释岗位要求？', '面试官可能追问哪些细节？', '帮我用英文练习自我介绍。'].map(
                (s) => (
                  <button className="button secondary" key={s} onClick={() => type(s)}>
                    {s}
                  </button>
                ),
              )}
            </>
          )}
          {(saved ? notes : chat?.messages || []).map((m) => (
            <div key={m.id} className={'coach-bubble ' + m.role}>
              <b>{m.role === 'user' ? '我' : m.edited ? '已编辑的回答' : '面试教练'}</b>
              {draft?.id === m.id ? (
                <>
                  <textarea
                    rows={6}
                    maxLength={6000}
                    aria-label="编辑回复"
                    value={draft.text}
                    onChange={(e) => edit({ ...draft, text: e.target.value })}
                  />
                  <button
                    className="button secondary"
                    disabled={!draft.text.trim()}
                    onClick={() => mark(draft, draft.saved)}
                  >
                    保存修改
                  </button>
                  <button className="button subtle" onClick={() => edit(undefined)}>
                    取消
                  </button>
                </>
              ) : (
                <>
                  <p className="coach-copy">{m.text}</p>
                  {m.role === 'assistant' && (
                    <div className="page-actions">
                      <button className="button subtle" onClick={() => edit(m)}>
                        编辑
                      </button>
                      <button className="button subtle" onClick={() => mark(m, !m.saved)}>
                        <Bookmark size={16} />
                        {m.saved ? '从笔记移除' : '保存到笔记'}
                      </button>
                      {!saved && m === chat?.messages.at(-1) && (
                        <button className="button subtle" onClick={() => send(true)}>
                          重新回答
                        </button>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          ))}
          {pending && (
            <>
              {pending.question && (
                <div className="coach-bubble user">
                  <b>我</b>
                  <p className="coach-copy">{pending.question}</p>
                </div>
              )}
              <div className="coach-bubble assistant" aria-busy="true">
                <b>面试教练</b>
                <p className="coach-copy">{pending.reply || '正在结合岗位和简历思考…'}</p>
              </div>
            </>
          )}
        </div>
        {!saved && (
          <div className="coach-compose">
            <textarea
              rows={3}
              aria-label="向教练提问"
              placeholder="提出问题，或粘贴一段回答…"
              maxLength={6000}
              value={text}
              onChange={(e) => type(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && text.trim()) send()
              }}
            />
            <button className="button primary" disabled={!text.trim()} onClick={() => send()}>
              <Send size={17} />
              发送
            </button>
          </div>
        )}
      </section>
    </div>
  )
}
