// Structural evidence only. New candidates can be located without granting fill permission.
;(() => {
  const candidates='input,button,[role=button],[tabindex],[aria-expanded],[aria-haspopup],[aria-controls],[aria-owns],[aria-autocomplete],[data-placeholder],div,span'
  const exclude='nav,aside,footer,header,[role=navigation],[role=menu],[role=tablist],[role=option],[role=listbox],[role=treeitem],[role=alert],[contenteditable],a[href],[aria-live],[inert]'
  const token=el=>(el?.getAttribute('class')||'').replace(/([a-z])([A-Z])/g,'$1-$2').toLowerCase().split(/[\s_-]+/)
  const dateHint=/日期|年月|月份|年限起止|开始时间|结束时间|入学时间|毕业时间|出生时间|yyyy|年.*月|(?:^|\W)(?:date|month|year)(?:\W|$)/i
  const choose=/^(?:请选择|选择|请搜索|select\b|choose\b|search\b)/i
  const named=(el,...attrs)=>attrs.map(k=>el.getAttribute(k)||'').join(' ').trim()
  const dateTokens=names=>names.some(n=>/^(?:calendar|datepicker|monthpicker|daterange|yearpicker)$/.test(n)) ||
    (names.includes('picker') && names.some(n=>['month','date','year'].includes(n)))
  function discover(root,{visible,disabled,referenced,known,picker,layoutLabel,caption,explicitLabel}) {
    const found=new Map()
    const icon=':scope > :is([class*=chevron i],[class*=caret i],[class*=arrow i],[data-icon*=down i],[class*=calendar i])'
    for (const el of root.querySelectorAll(candidates)) {
      const input=el.matches('input')
      if (input && !['search','text'].includes(el.type)) continue
      if (el.matches('button:not([type=button]),[role=tab],[role=checkbox],[role=radio],[role=switch],select,textarea,summary,details')) continue
      // Existing comboboxes stay on their original path unless locked or calendar controls.
      const standard=el.matches(known)
      const tokens=token(el)
      const parent=el.parentElement
      const names=input ? [...tokens,...token(parent)] : tokens
      const glyph=!input && el.childElementCount>0 && el.childElementCount<=5 && el.querySelector(icon)
      const calendar=dateTokens(names) || !!glyph && dateTokens(token(glyph))
      const cascade=names.includes('cascader')
      const styled=cascade || names.some(n=>['select','dropdown','combobox','autocomplete'].includes(n))
      const focusable=el.matches('button,[tabindex],[role=button],[onclick],[aria-controls],[aria-owns],[aria-haspopup],[aria-expanded],[data-placeholder]')
      if (!input && !standard && !focusable && !calendar && !styled && !glyph) continue
      if (el.closest(exclude) || el.parentElement?.closest(known) || el.closest(picker)) continue
      if (!input && !standard && el.querySelector('input:not([type=hidden]),select:not([hidden]),textarea,button,[role=combobox],[role=button]')) continue
      if (!input && !standard && names.some(n=>['option','menu','listbox','item','indicator','popup','tooltip','value'].includes(n))) continue
      const placeholder=named(el,'placeholder','aria-placeholder','data-placeholder')
      const search=el.matches('[aria-autocomplete=list],[aria-autocomplete=both]')
      if (input && !standard && !el.readOnly && !search && !focusable && !calendar && !styled && !dateHint.test(placeholder)) continue
      if (!visible(el)) continue
      const refs=[...referenced(el,'aria-controls'),...referenced(el,'aria-owns')]
      const list=refs.some(r=>r.matches('[role=listbox],[role=tree]') || r.querySelector('[role=option],[role=treeitem]'))
      const grid=refs.some(r=>r.matches('[role=grid]') || r.querySelector('[role=grid],[role=gridcell]'))
      const locked=disabled(el) || el.matches('[aria-readonly=true],.is-disabled') ||
        !!el.querySelector('input:not([type=hidden]):disabled,input[aria-disabled=true]')
      const label=explicitLabel(el)?.label || named(el,'aria-label','title') || caption(layoutLabel(el)) || ''
      const paired=!!parent && !!el.previousElementSibling?.matches('span,dt,label,strong') && parent.childElementCount===2
      const local=!!label || paired || !!el.closest('[data-field],label')
      const range=input && el.readOnly && parent && parent.querySelectorAll('input[readonly]').length===2 &&
        /^(?:在校|在职|起止|实习|项目|工作|任职)(?:日期|时间|年月)$/.test(label)
      const date=range || calendar || dateHint.test(placeholder) ||
        (dateHint.test(label) && (grid || el.readOnly || el.matches('[aria-haspopup=dialog],[aria-haspopup=grid]')))
      if (standard && !locked && !date) continue
      const arrow=!!glyph || !input && !!el.querySelector('[class*=chevron i],[class*=caret i],[class*=arrow i],[data-icon*=down i]')
      const peer=!input && !!parent?.querySelector(':scope > select[hidden]')
      const prompt=choose.test(placeholder)
      const menu=list || search || styled || peer || (input && el.readOnly && prompt) || (arrow && (focusable || local))
      const unsure=el.matches('[aria-haspopup=dialog],[aria-haspopup=grid]') && !!label && el.hasAttribute('aria-expanded')
      if (!date && !menu && !standard && !unsure) continue
      if (!input && !standard && !focusable && !peer && !list && !(local && (arrow || el.querySelector('i,svg')))) continue
      if (!input && !standard && !local && !list && !peer && !el.hasAttribute('aria-labelledby')) continue
      if (el.parentElement?.closest('[data-action],button,[role=button]')) continue
      if (el.matches('button,[role=button]') && /^(?:添加|新增|展开|收起|删除|上传|保存|下一步|提交|add\b|submit\b)/i.test(el.textContent.trim())) continue
      if (!input && !standard && el.querySelector('[tabindex],[aria-controls],[aria-haspopup]')) continue
      if (!standard && !el.closest('form,fieldset,section,[role=form],[data-field]') && !label && !list) continue
      const kind=date?'date_picker':cascade?'cascader':search?'search_select':menu||standard?'combobox':'unknown'
      // Do not infer choices or dates from a displayed answer. Never open a popup here.
      found.set(el,{kind,locked,reason:locked?'控件标记为只读或不可用':kind==='unknown'?'组件类型待确认':
        date?'日期格式或日历结构':list?'关联选项列表':search?'搜索建议属性':'选择控件结构'})
    }
    return found
  }
  globalThis.applyMateComponentDiscovery={discover}
})()
