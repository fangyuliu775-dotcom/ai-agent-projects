import { api, type useTask } from './career'
export type Task = ReturnType<typeof useTask>
export const call = <T>(path: string, method = 'GET', body?: unknown) => api<T>('coach/' + path, method, body)
export const kinds = [
  '综合面试',
  '自我介绍',
  '简历深挖',
  '行为面试',
  '岗位专业知识',
  '技术问题',
  '案例分析',
  '公司及岗位动机',
  '简历薄弱点',
]
export const levels = ['基础', '进阶', '挑战']
export const languages = ['中文', '英文']
export const params = () => new URLSearchParams(location.hash.slice(1))
export function remember(key: string, value: string) {
  const query = params()
  if (value) query.set(key, value)
  else query.delete(key)
  history.replaceState(null, '', '#' + query)
}
export type Options = { kind: string; language: string; difficulty: string; count: number }
export type Brief = Omit<Options, 'count'> & {
  id: string
  application_id: string | null
  match_id: string | null
  resume_version_id: number | null
  tailored: boolean
  company: string
  job_title: string
  total: number
  mastered: number
  created_at: string
}
export type Question = {
  question_id: string
  text: string
  category: string
  ability: string
  reason: string
  priority: string
  credibility: string
  followups: string[]
  mastered: boolean
  requirement: string
  difficulty: string
  evidence: Record<string, string>
  history_ids: string[]
}
export type Detail = Brief & {
  jd: string
  history: { source: string; title: string; record_id: string }[]
  warnings: string[]
  analysis: { requirement: string; status: string; suggestion: string }[]
  questions: Question[]
}
export type Draft = {
  version: number
  origin: string
  advice: string
  answer: string
  approach: string
  created_at: string
}
export type Props = { plan: Detail; task: Task }
export const version = (p: Brief) =>
  p.resume_version_id ? `${p.tailored ? '岗位副本 · ' : ''}主简历 v${p.resume_version_id}` : '无简历'
export const tabs = ['准备概览', '岗位题库', 'AI 问答', '模拟面试']
export const label = (path: string) => {
  const names: Record<string, string> = {
    projects: '项目',
    name: '名称',
    description: '描述',
    role: '职责',
    technologies: '技术',
    education: '教育',
    experience: '工作',
    company: '公司',
    position: '岗位',
    skills: '技能',
    summary: '简介',
    awards: '奖项',
    certifications: '证书',
    languages: '语言',
    additional_sections: '补充',
    start_date: '开始时间',
    end_date: '结束时间',
    school: '院校',
    major: '专业',
    degree: '学位',
    content: '内容',
    title: '标题',
    issuer: '颁发单位',
    proficiency: '熟练度',
    date: '日期',
    gpa: '绩点',
    relevant_coursework: '相关课程',
  }
  return path
    .replace(/[a-z_]+/g, (k) => names[k] || '简历')
    .replace(/\[(\d+)\]/, (_, n) => ` ${+n + 1}`)
    .replace('.', ' · ')
}
