import type { ResumeProfile } from './resume'

export type VersionInfo = {
  version_id: number
  created_at: string
  restored_from_version_id: number | null
}
export type VersionDetail = VersionInfo & { profile: ResumeProfile }
export type SavedResume = VersionDetail & { updated_at: string }
type ParseResult = { success: true; data: ResumeProfile; warnings: string[] }

export const resumeExtensions = ['.pdf', '.doc', '.docx']
export const resumeFormatHint = '请选择 PDF 或 Word（DOC、DOCX）简历。'

const messages: Record<string, string> = {
  BACKEND_UNAVAILABLE: '无法连接后端，请确认 FastAPI 已启动。',
  UNSUPPORTED_FILE_TYPE: resumeFormatHint,
  FILE_TOO_LARGE: '文件超过 50 MB 上传上限。',
  EMPTY_FILE: '所选文件为空。',
  PDF_NO_TEXT: '无法提取文字，请上传可选中文字的 PDF 或 Word（DOC、DOCX）简历。',
  PDF_READ_ERROR: '无法读取这个 PDF，请尝试其他文件。',
  DOCX_READ_ERROR: '无法读取这个 DOCX，请尝试其他文件。',
  MODEL_NOT_CONFIGURED: '简历解析暂不可用，请检查 DashScope 配置。',
  MODEL_PARSE_FAILED: 'Qwen 无法解析这份简历，请重试或选择其他文件。',
  MODEL_OUTPUT_TRUNCATED: 'AI 返回的内容不完整，请尝试较短的简历。',
  MODEL_INVALID_JSON: 'AI 返回的数据格式无效，请重新解析。',
  RESUME_VALIDATION_FAILED: 'AI 返回的数据未通过简历校验，请重新解析。',
  RESUME_DB_READ_FAILED: '无法读取简历档案，请重试。',
  RESUME_DB_WRITE_FAILED: '无法保存简历，请重试。',
  RESUME_VERSION_NOT_FOUND: '找不到此版本，请重新打开版本历史。',
}

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(path, { cache: 'no-store', ...init })
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    throw new Error(messages.BACKEND_UNAVAILABLE)
  }
  const body = await response.json().catch(() => undefined)
  if (!response.ok) {
    const code = body?.error?.code
    const fallback = path.startsWith('/api/career/') && response.status === 422 ? '请检查必填信息、网址和日期格式。' : response.status === 422 ? (path.startsWith('/api/matching/') ? '答案格式不正确，请检查后重试。' : '简历数据未通过校验。')
      : response.status === 413 ? messages.FILE_TOO_LARGE
      : response.status === 415 ? messages.UNSUPPORTED_FILE_TYPE
      : !body && response.status >= 500 ? messages.BACKEND_UNAVAILABLE
      : `请求失败（${response.status}），请重试。`
    const serverMessage = body?.error?.message
    throw new Error(messages[code] ?? (
      typeof serverMessage === 'string' && /\p{Script=Han}/u.test(serverMessage) ? serverMessage : fallback
    ))
  }
  if (body === undefined) throw new Error('无法读取后端响应。')
  return body as T
}

const profileUrl = '/api/resume/profile'

export const resumeApi = {
  get: (signal?: AbortSignal) => request<SavedResume | null>(profileUrl, { signal }),
  save: (profile: ResumeProfile) => request<SavedResume>(profileUrl, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(profile),
  }),
  versions: () => request<VersionInfo[]>(`${profileUrl}/versions`),
  version: (id: number) => request<VersionDetail>(`${profileUrl}/versions/${id}`),
  restore: (id: number) => request<SavedResume>(`${profileUrl}/versions/${id}/restore`, { method: 'POST' }),
  parse: (file: File) => {
    const form = new FormData()
    form.append('file', file)
    return request<ParseResult>('/api/resume/parse', { method: 'POST', body: form })
  },
}

export type AttachmentKind = 'resume' | 'portfolio' | 'photo' | 'transcript' | 'other'
export type AttachmentInfo = {
  id: string
  kind: AttachmentKind
  label: string
  filename: string
  mime_type: string
  size: number
  created_at: string
  updated_at: string
}

export const attachmentKindLabels: Record<AttachmentKind, string> = {
  resume: '附件简历',
  portfolio: '作品集',
  photo: '个人照片',
  transcript: '成绩单',
  other: '其他材料',
}

export const attachmentAccept = '.pdf,.doc,.docx,.png,.jpg,.jpeg,.webp,.ppt,.pptx,.zip'

export function inferAttachmentKind(label: string): AttachmentKind {
  const t = (label || '').toLowerCase()
  if (/照片|头像|证件照|一寸|photo|avatar|portrait/.test(t)) return 'photo'
  if (/作品|portfolio|demo|设计稿|ppt/.test(t)) return 'portfolio'
  if (/成绩单|transcript|学籍|证明|证书/.test(t)) return 'transcript'
  if (/简历|resume|cv/.test(t)) return 'resume'
  return 'other'
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const s = String(reader.result || '')
      const idx = s.indexOf(',')
      resolve(idx >= 0 ? s.slice(idx + 1) : s)
    }
    reader.onerror = () => reject(new Error('无法读取本地文件。'))
    reader.readAsDataURL(file)
  })
}

export const attachmentApi = {
  list: (signal?: AbortSignal) => request<AttachmentInfo[]>('/api/resume/attachments', { signal }),
  upload: async (file: File, kind: AttachmentKind, label: string) => {
    if (file.size > 15 * 1024 * 1024) throw new Error('单个附件不能超过 15 MB。')
    if (!file.size) throw new Error('所选文件为空。')
    const data_b64 = await fileToBase64(file)
    return request<AttachmentInfo>('/api/resume/attachments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind,
        label: label.trim() || attachmentKindLabels[kind],
        filename: file.name,
        data_b64,
      }),
    })
  },
  remove: async (id: string) => {
    const response = await fetch(`/api/resume/attachments/${id}`, { method: 'DELETE', cache: 'no-store' })
    if (!response.ok) throw new Error(`删除失败（${response.status}）`)
  },
}

export async function checkBackend(signal: AbortSignal) {
  const result = await request<{ status: string }>('/api/health', { signal })
  return result.status === 'ok'
}
