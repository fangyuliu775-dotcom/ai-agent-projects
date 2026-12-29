import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { GraduationCap, BookOpen, BriefcaseBusiness, ArrowRight, ChevronRight, FileText, LayoutGrid, ListChecks } from 'lucide-react'
import { ChromeBridge } from './ChromeBridge'
import { MyResume } from './MyResume'
import { ResumeMatch } from './ResumeMatch'
import { checkBackend } from './api'
import { Applications } from './Applications'
import { Interviews } from './Interviews'
import './styles.css'
import './career.css'
import { Coach } from './Coach'
import './coach.css'

function App() {
  const path = window.location.pathname.replace(/\/+$/, '')
  const onResume = path === '/my-resume'
  const onMatch = path === '/resume-match'
  const jobs = path === '/applications'
  const interviews = path === '/interviews'
  const coach = path === '/coach'
  const title = coach ? '面试教练' : jobs ? '投递管理' : interviews ? '面试资料库' : onResume ? '我的简历' : onMatch ? '简历匹配' : '工作台'
  const [connection, setConnection] = useState<'checking' | 'online' | 'offline'>('checking')

  useEffect(() => {
    document.title = `${title} · ApplyMate`
    void window.applymateDesktop?.getAppInfo().then(({ name }) => {
      document.title = `${title} · ${name}`
    }).catch(() => { /* the ordinary web title is already set */ })
  }, [title])

  useEffect(() => {
    const controller = new AbortController()
    async function poll() {
      try {
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(3000)])
        const healthy = await checkBackend(signal)
        if (!controller.signal.aborted) setConnection(healthy ? 'online' : 'offline')
      } catch {
        if (!controller.signal.aborted) setConnection('offline')
      }
    }
    void poll()
    const interval = window.setInterval(poll, 12_000)
    return () => { controller.abort(); window.clearInterval(interval) }
  }, [])

  return <div className="shell">
    <aside className="sidebar">
      <a className="brand" href="/" aria-label="ApplyMate 首页"><img className="brand-logo" src="/icon.png" width={30} height={30} alt="" /><span>ApplyMate</span></a>
      <nav aria-label="主导航" className="main-navigation">
        <a href="/" aria-current={onResume || onMatch || jobs || interviews || coach ? undefined : 'page'}><LayoutGrid size={17} /> 工作台</a>
        <a href="/my-resume" aria-current={onResume ? 'page' : undefined}><FileText size={17} /> 我的简历</a>
        <a href="/resume-match" aria-current={onMatch ? 'page' : undefined}><ListChecks size={17} /> 简历匹配</a>
        <a href="/applications" aria-current={jobs ? 'page' : undefined}><BriefcaseBusiness size={17} /> 投递管理</a>
        <a href="/coach" aria-current={coach ? 'page' : undefined}><GraduationCap size={17} /> 面试教练</a>
        <a href="/interviews" aria-current={interviews ? 'page' : undefined}><BookOpen size={17} /> 面试资料库</a>
      </nav>
    </aside>
    <div className="main-pane">
      <header className="topbar"><div className="topbar-inner">
        {onResume || onMatch || jobs || interviews || coach ? <><a href="/">工作台</a><ChevronRight size={15} aria-hidden="true" /><span>{title}</span></> : <span>工作台</span>}
        <span role="status" className={`connection ${connection}`}>
          {connection === 'online' ? '服务已连接' : connection === 'offline' ? '服务未连接' : '连接中'}
        </span>
      </div></header>
      {coach ? <Coach /> : jobs ? <Applications /> : interviews ? <Interviews /> : onResume ? <MyResume /> : onMatch ? <ResumeMatch /> : <main className="workspace">
        <div className="page-heading"><h1>工作台</h1></div>
        <div className="dashboard-grid">
          <a className="dashboard-card" href="/my-resume">
            <span className="dashboard-icon"><FileText size={20} /></span>
            <h2>我的简历</h2>
            <ArrowRight className="dashboard-arrow" size={18} />
          </a>
          <a className="dashboard-card" href="/resume-match">
            <span className="dashboard-icon"><ListChecks size={20} /></span>
            <h2>简历匹配</h2>
            <ArrowRight className="dashboard-arrow" size={18} />
          </a>
        </div>
        <ChromeBridge />
      </main>}
    </div>
  </div>
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
