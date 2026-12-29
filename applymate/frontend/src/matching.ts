import { request } from './api'

export type MatchStatus = 'matched' | 'confirm' | 'missing' | 'application' | 'manual'
export type SessionStatus = 'in_progress' | 'completed' | 'cancelled'
export type Value = string | string[]
export type MatchField = {
  field_key: string; label: string; standard_label: string; standard_key: string; kind: string; required: boolean
  options: string[]; multiple?: boolean; collection_status?: string; status: MatchStatus; confidence: number; reason: string; suggestion: Value | null
  evidence: { source: 'resume' | 'supplement' | 'answer'; path: string; value: Value; other: string | null; resume_version_id: number | null }[]
  target_path: string | null; ask: boolean
  record: { path: string; title: string; detail: string; section: string; basis: string } | null
  reusable: boolean; resume_field: boolean; resolution: 'pending' | 'answered' | 'skipped'; answer: Value | null; other: string | null
  saved_for_future: boolean; include_in_copy?: boolean; synced_to_master?: boolean
}
export type Session = {
  session_id: string; company: string | null; job_title: string | null; page_url: string; scan_at: string
  created_at: string; updated_at: string; status: SessionStatus; resume_version_id: number
}
export type Coverage = { section: string; label: string; path: string; value: Value; covered_by: string[]; keep_in_attachment: boolean; related_section_on_form: boolean }
export type JDDimension = { name: string; score: number; summary: string }
export type JDRewrite = {
  id: string; target_path: string; section_label: string; entry_title: string
  original: string; suggested: string; keywords: string[]; rationale: string; missing_data_hint: string
  status: 'pending' | 'accepted' | 'ignored'; edited_text: string | null
}
export type JDReport = {
  text: string
  score?: number | null
  dimensions?: JDDimension[]
  strengths?: string[]
  rewrites?: JDRewrite[]
  items: { requirement: string; status: 'matched' | 'partial' | 'missing'; path: string; quote: string; suggestion: string
    question: string; answer: string | null; resolution: 'pending' | 'answered' | 'skipped' }[]
}
export type Report = Session & {
  legacy: boolean; jd: JDReport | null
  page: { domain: string; title: string } | null; counts: Record<MatchStatus, number>; fields: MatchField[]; coverage: Coverage[]
  screening: { duplicates: number; unknown: number }; engine: 'ai' | 'local'
  progress: { total: number; answered: number; skipped: number; pending: number; current: MatchField | null; current_jd: number | null }
  synced_master_version?: number | null
  sync_summary?: string | null
}
export type Supplement = { key: string; label: string; value: Value; other: string | null; reusable: boolean; created_at: string; updated_at: string }
export type SupplementUpsert = { label: string; value: Value; other?: string | null; reusable?: boolean }
export type Answer = { value: Value; other?: string; save_for_future: boolean; sync_to_master?: boolean; include_in_copy?: boolean }
export type BatchAnswerItem = Answer & { field_key: string }
export type RewriteDecision = { status: 'pending' | 'accepted' | 'ignored'; edited_text?: string | null }
export type Placement = { source: string; label: string; section: string; title: string; text: string; skipped: string }
export type LayoutSource = { format: 'auto' | 'pdf' | 'docx'; original?: string }
export type Layout = { placements: Placement[]; notice: string; pdf_file: string | null; file: string | null; previews: string[]; pages: number | null }

const base = '/api/matching'
const access = { 'X-ApplyMate-Workspace': '1' }
function send<T>(path: string, method = 'GET', body?: object) {
  return request<T>(`${base}${path}`, { method, headers: body ? { ...access, 'Content-Type': 'application/json' } : access,
    ...(body ? { body: JSON.stringify(body) } : {}) })
}
export const matchingApi = {
  attachJD: (id: string, jd_text: string) => send<Report>(`/sessions/${id}/jd`, 'POST', { jd_text }),
  decideRewrite: (id: string, rewriteId: string, body: RewriteDecision) => send<Report>(`/sessions/${id}/rewrites/${rewriteId}`, 'PUT', body),
  replyJD: (id: string, index: number, value: string | null) => send<Report>(`/sessions/${id}/jd/${index}`, 'PUT', { value }),
  phrase: (id: string, index: number) => send<{ text: string }>(`/sessions/${id}/phrase/${index}`, 'POST'),
  layout: (id: string, source: LayoutSource) => send<Layout>(`/sessions/${id}/layout`, 'POST', { ...source, automatic: true }),
  start: (jobId: string, jd?: string) => send<Report>('/sessions', 'POST', { job_id: jobId || null, jd_text: jd || null, jd_only: !jobId }),
  readImage: (image: File) => request<{ text: string }>(`${base}/jd/image`, {
    method: 'POST', headers: { ...access, 'Content-Type': image.type }, body: image,
  }),
  history: () => send<Session[]>('/sessions'),
  report: (id: string) => send<Report>(`/sessions/${id}`),
  answer: (id: string, key: string, body: Answer) => send<Report>(`/sessions/${id}/answers/${key}`, 'PUT', body),
  answerBatch: (id: string, items: BatchAnswerItem[]) => send<Report>(`/sessions/${id}/answers/batch`, 'PUT', { items }),
  skip: (id: string, key: string) => send<Report>(`/sessions/${id}/skip/${key}`, 'POST'),
  cancel: (id: string) => send<Report>(`/sessions/${id}/cancel`, 'POST'),
  supplements: () => send<Supplement[]>('/supplements'),
  createSupplement: (body: SupplementUpsert) => send<Supplement>('/supplements', 'POST', body),
  updateSupplement: (key: string, body: SupplementUpsert) => send<Supplement>(`/supplements/${key}`, 'PUT', body),
  deleteSupplement: (key: string) => send<void>(`/supplements/${key}`, 'DELETE'),
  reuse: (key: string, reusable: boolean) => send<Supplement>(`/supplements/${key}`, 'PATCH', { reusable }),
}
