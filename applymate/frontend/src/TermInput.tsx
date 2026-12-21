import { useId, useState, type InputHTMLAttributes } from 'react'
import { suggestions } from './jobSuggestions'
const aliases: Record<string, string> = {
  position: 'title',
  job_title: 'title',
  project_role: 'role',
  university: 'school',
  skills: 'skill',
  technologies: 'skill',
  使用技术: 'skill',
  技能: 'skill',
  相关课程: 'major',
  语言: 'language',
  奖项名称: 'award',
  证书名称: 'certificate',
  颁发机构: 'school',
  work_location: 'location',
  city: 'location',
  preferred_location: 'location',
  工作地点: 'location',
  工作单位: 'company',
  company_name: 'company',
  employer: 'company',
}
export function TermInput({ term, ...props }: InputHTMLAttributes<HTMLInputElement> & { term: string }) {
  const id = useId()
  const [draft, set] = useState(String(props.defaultValue || ''))
  const value = String(props.value ?? draft)
  const prefix =
    term === 'tags'
      ? value.slice(0, Math.max(value.lastIndexOf('，'), value.lastIndexOf(','), value.lastIndexOf('、')) + 1)
      : ''
  const list = suggestions(aliases[term] || term, value.slice(prefix.length))
  return (
    <>
      <input
        {...props}
        onChange={(e) => {
          set(e.target.value)
          props.onChange?.(e)
        }}
        list={list.length ? id : undefined}
      />
      {list.length > 0 && (
        <datalist id={id}>
          {list.map((t) => (
            <option key={t} value={prefix + t} />
          ))}
        </datalist>
      )}
    </>
  )
}
