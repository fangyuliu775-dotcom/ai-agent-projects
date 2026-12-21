import {TermInput} from './TermInput'
import { Award, BriefcaseBusiness, FileText, GraduationCap, Languages, Layers3, ListChecks, NotebookPen, PenLine, Plus, Shapes, ShieldCheck, Trash2, UserRound, X } from 'lucide-react'
import type { Field, ResumeProfile, Row, Section, SectionId } from './resume'
import { personalFields, rowSections } from './resume'

const icons = {
  personal_info: UserRound, summary: FileText, education: GraduationCap,
  experience: BriefcaseBusiness, projects: Layers3, skills: Shapes,
  certifications: ShieldCheck, awards: Award, languages: Languages, additional_sections: NotebookPen,
}

function Value({ value }: { value: Row[string] }) {
  if (Array.isArray(value) && value.length) {
    return <ul className="value-list">{value.map((text, i) => <li key={i}>{text || '—'}</li>)}</ul>
  }
  return typeof value === 'string' && value
    ? <span className="resume-text">{value}</span>
    : <span className="muted">—</span>
}

function ReadFields({ row, fields }: { row: Row; fields: readonly Field[] }) {
  return <dl className="fields read-fields">
    {fields.map((field) => <div key={field.key} className={field.kind && field.kind !== 'text' ? 'full-field' : undefined}>
      <dt>{field.label}</dt><dd><Value value={row[field.key]} /></dd>
    </div>)}
  </dl>
}

export function SectionContent({ profile, id }: { profile: ResumeProfile; id: SectionId }) {
  if (id === 'personal_info') return <ReadFields row={profile.personal_info} fields={personalFields} />
  if (id === 'summary') return profile.summary
    ? <p className="resume-text">{profile.summary}</p> : <p className="muted">尚未填写职业简介。</p>
  if (id === 'skills') return profile.skills.length
    ? <ul className="chips">{profile.skills.map((skill, i) => <li key={i}>{skill || '—'}</li>)}</ul>
    : <p className="muted">尚未填写技能。</p>
  const { fields } = rowSections[id]
  const rows: Row[] = profile[id]
  if (!rows.length) return <p className="muted">尚未添加条目。</p>
  return <div className="entries">{rows.map((row, i) => <article className="entry" key={i}>
    <h4>{row[fields[0].key] || `条目 ${i + 1}`}</h4>
    <ReadFields row={row} fields={fields.slice(1)} />
  </article>)}</div>
}

function StringList({ label, values, long = false, onChange }: {
  label: string; values: string[]; long?: boolean; onChange: (values: string[]) => void
}) {
  return <fieldset className="list-field">
    <legend>{label}</legend>
    {values.map((value, i) => {
      const props = {
        'aria-label': `${label} ${i + 1}`, value,
        onChange: (e: { target: { value: string } }) => {
          const next = e.target.value
          onChange(values.map((current, j) => j === i ? next : current))
        },
      }
      return <div className="list-entry" key={i}>
        {long ? <textarea {...props} rows={3} /> : <TermInput term={label} {...props} />}
        <button className="icon-button subtle" aria-label={`删除${label} ${i + 1}`} onClick={() => onChange(values.filter((_, j) => i !== j))}>
          <X size={17} />
        </button>
      </div>
    })}
    <button className="button subtle add-control" onClick={() => onChange([...values, ''])}><Plus size={17} /> {label === '技能' ? '添加技能' : '添加条目'}</button>
  </fieldset>
}

function EditFields({ row, fields, onChange }: {
  row: Row; fields: readonly Field[]; onChange: (row: Row) => void
}) {
  return <div className="fields">{fields.map((field) => {
    const value = row[field.key]
    const kind = field.kind ?? 'text'
    const set = (next: Row[string]) => onChange({ ...row, [field.key]: next })
    if (kind === 'list' || kind === 'paragraphs') return <div className="full-field" key={field.key}>
      <StringList label={field.label} values={Array.isArray(value) ? value : []} long={kind === 'paragraphs'} onChange={set} />
    </div>
    return <label key={field.key} className={kind === 'long' ? 'full-field' : undefined}>
      <span>{field.label}</span>
      {kind === 'long'
        ? <textarea rows={4} value={typeof value === 'string' ? value : ''} onChange={(event) => set(event.target.value || null)} />
        : <TermInput term={field.key==='name'||field.key==='issuer'?field.label:field.key} value={typeof value === 'string' ? value : ''} onChange={(event) => set(event.target.value || null)} />}
    </label>
  })}</div>
}

function SectionEditor({ id, profile, onChange }: {
  id: SectionId; profile: ResumeProfile; onChange: (profile: ResumeProfile) => void
}) {
  if (id === 'personal_info') return <EditFields row={profile.personal_info} fields={personalFields}
    onChange={(row) => onChange({ ...profile, personal_info: row as ResumeProfile['personal_info'] })} />
  if (id === 'summary') return <label>
    <span>职业简介</span>
    <textarea rows={5} value={profile.summary ?? ''} onChange={(event) => onChange({ ...profile, summary: event.target.value || null })} />
  </label>
  if (id === 'skills') return <StringList label="技能" values={profile.skills} onChange={(skills) => onChange({ ...profile, skills })} />
  const { item, fields } = rowSections[id]
  const rows: Row[] = profile[id]
  const setRows = (next: Row[]) => onChange({ ...profile, [id]: next })
  const emptyRow = () => Object.fromEntries((fields as readonly Field[]).map(({ key, kind }) =>
    [key, kind === 'list' || kind === 'paragraphs' ? [] : null]))
  return <div className="entries">
    {rows.map((row, i) => <article className="entry editing-entry" key={i}>
      <header>
        <h4>{row[fields[0].key] || `条目 ${i + 1}`}</h4>
        <button className="icon-button subtle danger-text" aria-label={`删除${item} ${i + 1}`} onClick={() => setRows(rows.filter((_, j) => i !== j))}>
          <Trash2 size={17} />
        </button>
      </header>
      <EditFields row={row} fields={fields} onChange={(edited) => setRows(rows.map((existing, j) => i === j ? edited : existing))} />
    </article>)}
    <button className="button secondary add-control" onClick={() => setRows([...rows, emptyRow()])}><Plus size={17} /> 添加{item}</button>
  </div>
}

export function SectionCard({ section, profile, editing, changed, locked, onEdit, onChange }: {
  section: Section; profile: ResumeProfile; editing: boolean; changed: boolean; locked: boolean
  onEdit: () => void; onChange: (profile: ResumeProfile) => void
}) {
  const { id, title } = section
  const Icon = icons[id] ?? ListChecks
  return <section id={`section-${id}`} aria-labelledby={`section-title-${id}`} className={`section-card${editing ? ' editor-active' : ''}`}>
    <header className="section-heading">
      <div className="section-title"><span className="section-icon"><Icon size={19} /></span><h3 id={`section-title-${id}`}>{title}</h3>
        {changed && <span className="pill diff-pill">已修改</span>}
      </div>
      <button className="button subtle section-edit" aria-label={editing ? `完成${title}编辑` : `编辑${title}`} disabled={locked} onClick={onEdit}>
        {!editing && <PenLine size={16} />} {editing ? '完成' : '编辑'}
      </button>
    </header>
    <div className="section-body">
      {editing ? <fieldset className="editor-fields" disabled={locked}>
        <SectionEditor id={id} profile={profile} onChange={onChange} />
      </fieldset> : <SectionContent id={id} profile={profile} />}
    </div>
  </section>
}
