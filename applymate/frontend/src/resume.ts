export type PersonalInfo = {
  name: string | null
  email: string | null
  phone: string | null
  location: string | null
  linkedin: string | null
  website: string | null
}

export type ResumeProfile = {
  personal_info: PersonalInfo
  summary: string | null
  education: Array<{
    school: string | null; major: string | null; degree: string | null
    start_date: string | null; end_date: string | null; gpa: string | null
    relevant_coursework: string[]
  }>
  experience: Array<{
    company: string | null; position: string | null
    start_date: string | null; end_date: string | null; description: string[]
  }>
  projects: Array<{
    name: string | null; role: string | null; start_date: string | null
    end_date: string | null; description: string[]; technologies: string[]
  }>
  skills: string[]
  certifications: Array<{ name: string | null; issuer: string | null; date: string | null }>
  awards: Array<{ name: string | null; issuer: string | null; date: string | null; description: string | null }>
  languages: Array<{ name: string | null; proficiency: string | null }>
  additional_sections: Array<{ title: string | null; content: string[] }>
}

export type Field = {
  key: string
  label: string
  kind?: 'text' | 'long' | 'list' | 'paragraphs'
}
type TypedField<T> = Field & { key: Extract<keyof T, string> }
export type SectionId = keyof ResumeProfile
export type RowsId = Exclude<SectionId, 'personal_info' | 'summary' | 'skills'>
export type Row = Record<string, string | null | string[]>

export const personalFields = [
  { key: 'name', label: '姓名' },
  { key: 'email', label: '邮箱' },
  { key: 'phone', label: '电话' },
  { key: 'location', label: '所在地' },
  { key: 'linkedin', label: 'LinkedIn' },
  { key: 'website', label: '个人网站' },
] satisfies TypedField<PersonalInfo>[]

export const rowSections = {
  education: { item: '教育经历', fields: [
    { key: 'school', label: '学校' }, { key: 'major', label: '专业' },
    { key: 'degree', label: '学历' }, { key: 'gpa', label: '绩点（GPA）' },
    { key: 'start_date', label: '开始时间' }, { key: 'end_date', label: '结束时间' },
    { key: 'relevant_coursework', label: '相关课程', kind: 'list' },
  ] },
  experience: { item: '工作经历', fields: [
    { key: 'company', label: '公司' }, { key: 'position', label: '职位' },
    { key: 'start_date', label: '开始时间' }, { key: 'end_date', label: '结束时间' },
    { key: 'description', label: '工作描述', kind: 'paragraphs' },
  ] },
  projects: { item: '项目经历', fields: [
    { key: 'name', label: '项目名称' }, { key: 'role', label: '角色' },
    { key: 'start_date', label: '开始时间' }, { key: 'end_date', label: '结束时间' },
    { key: 'description', label: '项目描述', kind: 'paragraphs' },
    { key: 'technologies', label: '使用技术', kind: 'list' },
  ] },
  certifications: { item: '证书', fields: [
    { key: 'name', label: '证书名称' }, { key: 'issuer', label: '颁发机构' },
    { key: 'date', label: '日期' },
  ] },
  awards: { item: '获奖经历', fields: [
    { key: 'name', label: '奖项名称' }, { key: 'issuer', label: '颁发机构' },
    { key: 'date', label: '日期' }, { key: 'description', label: '获奖说明', kind: 'long' },
  ] },
  languages: { item: '语言', fields: [
    { key: 'name', label: '语言' }, { key: 'proficiency', label: '熟练程度' },
  ] },
  additional_sections: { item: '补充信息', fields: [
    { key: 'title', label: '标题' }, { key: 'content', label: '内容', kind: 'paragraphs' },
  ] },
} satisfies { [K in RowsId]: { item: string; fields: TypedField<ResumeProfile[K][number]>[] } }

export const sections = [
  { id: 'personal_info', title: '个人信息' },
  { id: 'summary', title: '职业简介' },
  { id: 'education', title: '教育经历' },
  { id: 'experience', title: '工作经历' },
  { id: 'projects', title: '项目经历' },
  { id: 'skills', title: '技能' },
  { id: 'certifications', title: '证书' },
  { id: 'awards', title: '获奖经历' },
  { id: 'languages', title: '语言能力' },
  { id: 'additional_sections', title: '补充信息' },
] as const satisfies ReadonlyArray<{ id: SectionId; title: string }>

export type Section = typeof sections[number]

function equal(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((value, i) => equal(value, b[i]))
  }
  if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
    const left = a as Record<string, unknown>, right = b as Record<string, unknown>
    return Object.keys(left).length === Object.keys(right).length
      && Object.keys(left).every((key) => Object.hasOwn(right, key) && equal(left[key], right[key]))
  }
  return false
}

export function changedSections(master: ResumeProfile, draft: ResumeProfile) {
  return sections.filter(({ id }) => !equal(master[id], draft[id]))
}
