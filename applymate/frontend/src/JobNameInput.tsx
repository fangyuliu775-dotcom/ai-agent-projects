import { useId, useState, type KeyboardEvent } from 'react'
import { BriefcaseBusiness, Building2 } from 'lucide-react'
import { suggestions } from './jobSuggestions'

type Props = {
  kind: string
  label?: string
  maxLength?: number
  required?: boolean
  value: string
  recent?: (string | null)[]
  disabled?: boolean
  onChange: (value: string) => void
}

export function JobNameInput({
  kind,
  value,
  recent,
  disabled,
  onChange,
  label: custom,
  maxLength = 300,
  required,
}: Props) {
  const id = useId()
  const label = custom || (kind === 'company' ? '公司名称' : '岗位名称')
  const Icon = kind === 'company' ? Building2 : BriefcaseBusiness
  const [open, setOpen] = useState(false)
  const [composing, setComposing] = useState(false)
  const [active, setActive] = useState(-1)
  const options = suggestions(kind, value, recent)
  const expanded = open && !disabled && !composing && options.length > 0

  function toggle(show: boolean) {
    setOpen(show)
    setActive(-1)
  }

  function choose(name: string) {
    onChange(name)
    toggle(false)
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (composing || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
    if (event.key === 'Escape' && expanded) {
      event.preventDefault()
      toggle(false)
    } else if (event.key === 'Enter' && expanded && options[active]) {
      event.preventDefault()
      choose(options[active])
    } else if (options.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault()
      const next =
        event.key === 'ArrowDown'
          ? (active + 1) % options.length
          : active <= 0
            ? options.length - 1
            : active - 1
      setOpen(true)
      setActive(next)
      requestAnimationFrame(() =>
        document.getElementById(`${id}-${next}`)?.scrollIntoView({ block: 'nearest' }),
      )
    }
  }

  return (
    <div className="job-name-input">
      <label htmlFor={id}>
        <span>{label}</span>
      </label>
      <input
        id={id}
        role="combobox"
        aria-autocomplete="list"
        autoComplete="off"
        aria-expanded={expanded}
        aria-controls={expanded ? `${id}-list` : undefined}
        aria-activedescendant={expanded && options[active] ? `${id}-${active}` : undefined}
        placeholder={
          kind === 'company'
            ? '例如：腾讯、字节跳动'
            : kind === 'title'
              ? '例如：技术产品经理、数据分析师'
              : `输入${label}`
        }
        autoFocus={kind === 'company' && !custom}
        value={value}
        required={required}
        maxLength={maxLength}
        disabled={disabled}
        onClick={() => toggle(true)}
        onBlur={() => toggle(false)}
        onKeyDown={onKeyDown}
        onCompositionStart={() => setComposing(true)}
        onCompositionEnd={() => {
          setComposing(false)
          toggle(true)
        }}
        onChange={(event) => {
          onChange(event.target.value)
          toggle(true)
        }}
      />
      {expanded && (
        <ul
          className="job-suggestions"
          id={`${id}-list`}
          role="listbox"
          aria-label={`${label}建议`}
          onMouseDown={(event) => event.preventDefault()}
        >
          {options.map((name, index) => (
            <li
              key={name}
              id={`${id}-${index}`}
              role="option"
              aria-selected={index === active}
              onClick={() => choose(name)}
            >
              <Icon size={16} aria-hidden="true" />
              <span>{name}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
