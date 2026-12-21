import { useState } from 'react'
import { request } from './api'

export const statuses = [
  '待准备',
  '准备中',
  '已投递',
  '笔试中',
  '面试中',
  '等待反馈',
  '已获得 Offer',
  '未通过',
  '已撤回',
]
export const categories = [
  '自我介绍',
  '简历深挖',
  '技术问题',
  '行为面试',
  '产品分析',
  '商业分析',
  '案例分析',
  '人力资源',
  '其他',
]
export type JobForm = {
  company: string
  job_title: string
  url: string
  location: string
  channel: string
  status: string
  resume_version_id: number | null
  match_id: string | null
}
export type Job = JobForm & { id: string; created_at: string; updated_at: string }
export type Timeline = {
  id: string
  name: string
  description: string
  occurred_at: string
  created_at: string
  source: string
  confirmed: boolean
  record_id: string | null
  file_id: string | null
}
export type FileInfo = {
  id: string
  filename: string
  size: number
  kind: string
  uploaded_at: string
  transcript: string
  extracted: string
  provider: string
  status: string
  segments: { start: number; end: number; text: string }[]
}
export type Entry = {
  id: string
  title: string
  status: string
  application_id: string | null
  updated_at: string
  created_at: string
}
export type Question = { text: string; category: string; answer: string; followup: string; tags: string[] }
export type Review = {
  company: string
  job_title: string
  interview_date: string | null
  round: string
  method: string
  questions: Question[]
  experience: string
  reflection: string
  summary: string
  advice: string
  tags: string[]
}
export type RecordDetail = Entry & {
  original: string
  draft: Review | null
  reviewed: Review | null
  files: FileInfo[]
}
export type Source = Question &
  Pick<Review, 'company' | 'job_title' | 'interview_date' | 'round' | 'reflection'> & {
    id: string
    question_id: string
    record_id: string
    title: string
  }
export const stamp = (value: string) =>
  new Date(value).toLocaleString('zh-CN', { hour12: false, dateStyle: 'medium', timeStyle: 'short' })
export const jobName = (job: Pick<Job, 'company' | 'job_title'>) =>
  [job.company, job.job_title].filter(Boolean).join(' · ')
export const headers = { 'X-ApplyMate-Workspace': '1' }
export function api<T>(path: string, method = 'GET', body?: unknown) {
  const form = body instanceof FormData
  return request<T>(`/api/career/${path}`, {
    method,
    headers: body && !form ? { ...headers, 'Content-Type': 'application/json' } : headers,
    body: form ? body : body ? JSON.stringify(body) : undefined,
  })
}
export function useTask() {
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  async function run(action: () => Promise<void>, loading = '正在读取…', success = '') {
    setBusy(loading)
    setError('')
    setNotice('')
    try {
      await action()
      setNotice(success)
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败，请重试。')
    } finally {
      setBusy('')
    }
  }
  return {
    busy,
    error,
    notice,
    run,
    clear: () => {
      setError('')
      setNotice('')
    },
  }
}
export async function download(file?: FileInfo) {
  const extension = file?.kind ?? 'json'
  if (window.applymateDesktop) {
    const status = await window.applymateDesktop.exportCareer(file?.id || 'export', extension)
    if (status === 'cancelled') return
    if (status !== 'saved')
      throw new Error(status === 'exists' ? '请换一个文件名，已有文件不会被覆盖。' : '导出失败，请检查文件路径。')
  } else {
    const response = await fetch('/api/career/' + (file ? `files/${file.id}` : 'export'), { headers })
    if (!response.ok) throw new Error('无法读取该资料。')
    const link = document.createElement('a')
    link.href = URL.createObjectURL(await response.blob())
    link.download = file?.filename || '求职资料.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  }
}
