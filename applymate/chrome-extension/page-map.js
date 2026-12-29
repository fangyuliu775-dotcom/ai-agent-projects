// Structure-only pass. Node references stay in the isolated world. This module has no executor.
;(() => {
  globalThis.applyMateDropdownResults=new WeakMap()
  const heading = 'h2,h3,h4,h5,h6,[role=heading],legend,summary,caption,.group-title,[class*="section-title" i],[class*="sectionTitle" i]'
  const region = 'section,article,fieldset,details,table,[role=region],[role=tabpanel],[role=dialog],[data-section]'
  const excluded = 'nav,footer,aside,[role=navigation],[role=contentinfo],[role=banner],[role=alert],[role=menu],[role=option],[role=listbox],[role=combobox],[aria-live],[contenteditable],output,[data-ad],[role=complementary]'
  const evidence = 'input:not([type=hidden]),textarea,select,[role=combobox],[role=textbox],button,[role=button],summary,[contenteditable=true]'
  const aliases = new Map([
    ['招聘信息来源','招聘信息来源'],['荣誉奖励','获奖经历'],['所获荣誉','获奖经历'],['论文/期刊','论文发表'],
    ['发明成果专利','专利信息'],['语言','语言能力'],['在校实践','校园经历'],['校园任职','校园经历'],
    ['academic history','教育经历'],['educational background','教育经历'],['education history','教育经历'],
    ['employment history','工作经历'],['professional experience','工作经历'],['personal details','基本信息'],
    ['resume attachment','简历附件'],['resume upload','简历附件'],['certificates & licenses','资格证书'],
  ])
  function canonical(title) {
    return aliases.get(title.toLowerCase()) || globalThis.applyMateModuleName(title)
  }
  function classify(title) {
    const known = canonical(title)
    if (known) return [known]
    const parts = title.split(/\s*(?:[、/／&＆·]|\band\b)\s*/i).map(canonical)
    return parts.every(Boolean) ? [...new Set(parts)] : []
  }
  const parent = el => el.parentElement || el.getRootNode().host || el.ownerDocument.defaultView?.frameElement
  const keyFor = text => text?.trim().replace(/\s+/g,' ').replace(/^[＊*\s]+|[＊*：:\s]+$/g,'').replace(/\s*[（(]\d+[）)]$/,'')
  globalThis.applyMateBuildMap = ({scopes,moduleRoots,campusNames,fields,anchors,fieldAnchors,visible,caption,isPrivate,possibleAnswer,disabled,locate,capture,componentInfo}) => {
    const boxes = new Map(), ranges = new Set(), actions = new Map(), order = new Map()
    const invalid = el => !el || el.closest(excluded) || possibleAnswer(el)
    function clean(raw) {
      const s=keyFor(raw)
      if (!s || s.length>48 || !/[\p{L}]/u.test(s) || /[@<>\n]|\d{5}|\.(?:pdf|docx?|jpe?g|png)\b|^(?:添加|修改|删除|提交|展开|收起|上传|保存|取消|请选择|请填写|add\b|submit\b)/i.test(s)) return null
      return isPrivate(s) && !canonical(s) ? null : s
    }
    function label(el) {
      if (invalid(el) || !visible(el) || el.matches('input,textarea,select,option,button,[role=button],label') ||
          el.closest('[class*="selected-value" i],[class*="file-name" i],[class*="filename" i]')) return null
      // Prefer a short structural caption; do not concatenate values or action labels.
      const direct = [...el.childNodes].filter(n=>n.nodeType===3).map(n=>n.data).join(' ').trim()
      if (direct) return clean(direct)
      const child = el.firstElementChild
      return clean(caption(child)) || clean(caption(el))
    }
    function first(box) {
      let el=box.firstElementChild
      for (let i=0;el && i<4;i++,el=el.firstElementChild) {
        if (el.matches('label,button,a,input,textarea,select,[role=button],[role=combobox],[contenteditable]')) break
        const name=label(el)
        if (name) return name
      }
    }
    function record(box,title,source,anchor=box,collapsed=false) {
      if (!title || box.closest(excluded) || box.matches('body,html,form,main')) return
      const existing=boxes.get(box)
      if (existing) {
        existing.evidence.add(source)
        existing.collapsed ||= collapsed
        if (source==='heading' && existing.title!==title) {
          existing.conflict = canonical(existing.title)!==canonical(title) || !canonical(title)
          existing.title=title
        }
        return
      }
      boxes.set(box,{box,title,anchor,evidence:new Set([source]),collapsed})
    }
    // Only a real in-document destination counts. Never visit a URL or treat navigation as a form.
    function references(root) {
      for (const link of root.querySelectorAll('a[href^="#"],[aria-controls],[data-target^="#"]')) {
        if (!visible(link) || link.closest('footer,[role=contentinfo],[role=combobox],[role=listbox]') ||
          link.matches('input,select,textarea,[role=combobox],[aria-haspopup]')) continue
        const tab=link.matches('[role=tab]'), disclosure=link.hasAttribute('aria-expanded')
        if (!tab && disclosure && globalThis.applyMateEntrances.addText(link)) continue
        const fragment=link.getAttribute('href') || link.getAttribute('data-target')
        if (!tab && !disclosure && (!fragment || link.matches('button,[role=button]')) && !link.closest('nav,[role=navigation]')) continue
        const key=fragment?.startsWith('#') ? fragment.slice(1) : link.getAttribute('aria-controls')
        const target=key && root.getElementById(key)
        if (!target || target.contains(link) || target.closest(excluded) || target.matches('input,textarea,select,button,[role=listbox]')) continue
        const name=clean(link.getAttribute('aria-label')) || clean([...link.childNodes].filter(n=>n.nodeType===3).map(n=>n.data).join(' ')) || clean(caption(link.firstElementChild))
        if (!name || (!target.closest('form,[role=form]') && !target.querySelector(evidence) && !(target.matches(region) && (tab || disclosure || canonical(name))))) continue
        const collapsed=link.getAttribute('aria-expanded')==='false' || (tab && link.getAttribute('aria-selected')==='false') || !visible(target)
        record(target,name,tab?'tab':disclosure?'disclosure':'anchor',link,collapsed)
        if (tab || disclosure) actions.set(link,{kind:tab?'tab':'expand',target})
      }
    }
    function headings(root, extra) {
      const cardSelector = globalThis.applyMateAdapters?.sectionCardSelector
      const hasAddIn = box => extra && [...extra.keys()].some(el => box.contains(el))
      for (const head of root.querySelectorAll(heading)) {
        const toggle=head.querySelector(':scope > button[aria-expanded],:scope > [role=button][aria-expanded]')
        if (toggle && actions.has(toggle)) continue // already bound by aria-controls
        const title=label(head) || (toggle && !invalid(toggle) && visible(toggle) &&
          (clean(toggle.getAttribute('aria-label')) || clean([...toggle.childNodes].filter(n=>n.nodeType===3).map(n=>n.data).join(' ')) || clean(caption(toggle.firstElementChild))))
        if (!title || head.closest('label,button,a,[role=button],.form-item,[data-field]')) continue
        let box=head.parentElement
        if (!box) continue
        // A heading wrapper with no fields is not a second section. Walk up to the card.
        while (box.parentElement && box.matches('div,header,span') && !boxes.has(box) && !moduleRoots.has(box) &&
          !box.matches(region) && !box.querySelector('input,textarea,select,[role=combobox]') &&
          !box.parentElement.matches('main,form,body,[role=form]') && box.parentElement.querySelectorAll(heading).length===1) {
          box=box.parentElement
        }
        const knownCard = !!(cardSelector && box.matches(cardSelector) && (canonical(title) || hasAddIn(box)))
        if (!box.closest('form,[role=form]') && !box.querySelector(evidence) && !boxes.has(box) && !(box.matches(region) && canonical(title)) && !knownCard && !hasAddIn(box)) continue
        if (box.matches('body,form,main,[role=form]') || box.querySelectorAll(':scope > :is('+heading+')').length>1) {
          // A flat sequence of headings defines sibling ranges, not a single shared container.
          let next=head.nextElementSibling
          while (next && !next.matches(heading) && !next.matches(evidence) && !next.querySelector(evidence)) next=next.nextElementSibling
          if (!box.closest('form,[role=form]') && (!next || next.matches(heading) || next.matches('form'))) continue
          ranges.add(head)
          box=head
        }
        const closed=box.matches('details:not([open])')
        record(box,title,'heading',head,closed)
        if (closed) actions.set(head,{kind:'expand',target:box})
      }
    }
    // Repeated SPA cards can lack form tags, IDs, anchors and stable classes. Require a
    // family of sibling headers, multiple known categories and controls in separate bodies.
    function siblingCards(root) {
      const families=new Set()
      for (const control of root.querySelectorAll(evidence)) {
        if (control.closest(excluded)) continue
        for (let el=control.parentElement;el && !el.matches('body,html');el=el.parentElement) {
          if (el.childElementCount>=2 && el.matches('main,div,ul,ol,form,[role=form]')) families.add(el)
        }
      }
      for (const family of families) {
        const cards=[]
        for (const box of family.children) {
          const head=box.firstElementChild
          if (!box.matches('div,li,article,section') || !head?.nextElementSibling || !visible(head) ||
              !head.matches('div,span,header,strong') || head.querySelector('label,input,textarea,select,[contenteditable]') ||
              head.matches('[role=button],[role=combobox],[role=tab]')) continue
          const name=first(box)
          if (name) cards.push({box,name})
        }
        const known=new Set(cards.flatMap(c=>classify(c.name)))
        if (known.size<2 || !cards.some(c=>c.box.querySelector(evidence))) continue
        for (const {box,name} of cards) record(box,name,'siblings')
      }
    }
    for (const root of scopes) {
      for (const el of root.querySelectorAll('*')) order.set(el,order.size)
      const extra=globalThis.applyMateEntrances?.evidence(root,visible) || new Map()
      references(root)
      headings(root, extra)
      for (const box of root.querySelectorAll(region+',form > div,[role=form] > div')) {
        if (boxes.has(box) || invalid(box) || !visible(box) || box.matches('fieldset:disabled')) continue
        const labelled=box.getAttribute('aria-labelledby')?.split(/\s+/).map(id=>label(root.getElementById(id))).find(Boolean)
        const name=clean(box.getAttribute('aria-label')) || labelled
        const inForm=box.closest('form,[role=form]')
        if (name && (inForm || box.querySelector(evidence))) record(box,name,'region')
        else if (inForm && !moduleRoots.has(box) && box.firstElementChild && !box.firstElementChild.querySelector(evidence)) {
          const raw=first(box)
          const control=box.querySelector('button,[role=button]')
          if (raw && (canonical(raw) || (box.matches(region) && !box.firstElementChild.matches('label')) ||
            (control && /^(?:[+＋]|添加|新增|add\b)/i.test(control.textContent.trim())))) record(box,raw,'container')
        }
      }
      siblingCards(root)
      const controls=root.querySelectorAll('button,[role=button],[aria-expanded],[tabindex],a:not([href]),[style*="pointer"]')
      const addPattern=/^(?:[+＋]\s*)?(?:(?:立即|去|点击|点此|再|继续)?(?:添加|新增|增加|新建|补充|补录)|add\b|create new\b)|^[＋+]$/i
      const {danger:dangerText,benignLabel}=globalThis.applyMateEntrances
      for (const el of new Set([...controls,...extra.keys()])) {
        if (actions.has(el) || !visible(el) || invalid(el) || el.matches('a[href],input,[role=tab],[aria-haspopup]') ||
            el.parentElement?.closest('button,[role=button]')) continue
        const texts=[el.textContent.trim(),el.getAttribute('aria-label')?.trim(),el.title?.trim()].filter(Boolean)
        if (el.getAttribute('aria-expanded')==='false' && !el.matches('[role=combobox]') && !globalThis.applyMateEntrances.addText(el)) {
          actions.set(el,{kind:'expand'})
          continue
        }
        const safeAdd=texts.length && !texts.some(s=>dangerText.test(s)) && texts.some(s=>addPattern.test(s)) &&
          texts.every(s=>addPattern.test(s) || benignLabel(s,'',v=>v) || !!globalThis.applyMateModuleName?.(s))
        if (safeAdd || extra.get(el)) actions.set(el,{kind:'add',plus:extra.get(el)===true})
      }
    }
    for (const [box,title] of moduleRoots) {
      const raw=campusNames.get(title) || first(box)
      record(box,raw && canonical(raw)===title ? raw : title,'layout')
    }
    // Ownership is by closest DOM boundary (or preceding sibling heading), never by title.
    function owner(node) {
      for (let el=node;el;el=parent(el)) {
        if (boxes.has(el)) return boxes.get(el)
        if (el.matches('form,body') || (el.matches(excluded) && !(el===node && el.matches('[role=combobox],[contenteditable]')))) break
        if (ranges.size) for (let prev=el.previousElementSibling;prev;prev=prev.previousElementSibling) {
          if (ranges.has(prev)) return boxes.get(prev)
          if (prev.matches(heading)) break
        }
      }
    }
    const ordered=[...boxes.values()].sort((a,b)=>order.get(a.box)-order.get(b.box))
    for (const [i,item] of ordered.entries()) item.id=`section_${i+1}`
    const sections=ordered.map(item=>{
      const {box,title,anchor,collapsed}=item
      const types=classify(title).map(globalThis.applyMateSectionType)
      const parentSection=owner(parent(box))
      item.data={section_id:item.id,parent_id:parentSection?.id || null,original_title:title,
        section_type:types.length>1?'composite':types[0] || 'other',section_types:types,
        evidence:[...item.evidence],confidence:item.conflict?'low':types.length?'high':'medium',
        state:collapsed?'collapsed':'empty',locator:locate(anchor),instances:[],actions:[]}
      return item.data
    })
    for (const [el,{kind,target}] of actions) {
      const section=(target?boxes.get(target):owner(el))?.data
      if (!section) continue
      section.actions.push({kind,locator:locate(el),enabled:!el.closest(':disabled,[aria-disabled=true],[inert]'),
        authorization:'not_evaluated',executed:false})
    }
    const unassigned_field_keys=[]
    const field_catalog=[]
    const anchorFor=(i)=>fieldAnchors?.[i] || anchors[i]
    function component(el,field) {
      const adapters=globalThis.applyMateAdapters || {}
      const cascader=adapters.cascaderSelector || '.el-cascader,.ant-cascader,.ant-cascader-picker,.arco-cascader,.semi-cascader,[aria-haspopup=tree]'
      const multi=adapters.multiSelectSelector || 'select[multiple],.ant-select-multiple,.el-select--multiple,[aria-multiselectable=true]'
      if (el.isContentEditable) return 'rich_text'
      if (el.closest(cascader)) return 'cascader'
      if (el.matches(multi) ||
          el.querySelector('.el-select__tags,.ant-select-selection-overflow,[aria-multiselectable=true]')) return 'multi_select'
      if (field.type==='combobox' && (el.matches('input[type=search],[aria-autocomplete=list]') || el.querySelector('input[type=search],[aria-autocomplete=list]'))) return 'search_select'
      if (el.matches('input') && el.closest('.ant-picker,.el-date-editor,.semi-datepicker-range-input,.arco-picker-range')) return 'date_picker'
      return field.type
    }
    // Only pair complementary roles from the same physical row. Identical titles
    // or two dates elsewhere in the same section are insufficient evidence.
    const pairs=[
      ['date_range','开始时间','结束时间','start','end'],
      ['phone','电话区号','手机号码','country_code','number'],
      ['identity_document','证件类型','证件号码','type','number'],
      ['gpa','平均绩点','满分绩点','score','scale'],
    ]
    const rowCounts=new WeakMap()
    for (const el of anchors) {
      for(let n=el.parentElement;n && !n.matches('form,body,section,fieldset');n=n.parentElement)
        rowCounts.set(n,(rowCounts.get(n)||0)+1)
    }
    function pairFields() {
      for(let i=1;i<field_catalog.length;i++) {
        const left=field_catalog[i-1],right=field_catalog[i]
        if (left.section_id!==right.section_id || left.section_instance_index!==right.section_instance_index) continue
        const pair=pairs.find(([,a,b])=>left.field_label===a && right.field_label===b)
        if (!pair) continue
        let row=anchors[i-1].parentElement
        while(row && !row.contains(anchors[i])) row=row.parentElement
        if (!row || !rowCounts.has(row) || (rowCounts.get(row)>2 && !(rowCounts.get(row)===3 &&
          field_catalog[i+1]?.field_label==='至今' && row.contains(anchors[i+1])))) continue
        const [kind,,,first,second]=pair
        const id=`${kind}_${left.field_id}`
        left.compound={id,kind,role:first}
        right.compound={id,kind,role:second}
      }
    }
    for (const [i,field] of fields.entries()) {
      const anchor=anchorFor(i)
      const proof=globalThis.applyMateAddedOwner?.(anchors[i])
      const section=(owner(anchors[i]) || boxes.get(proof?.box))?.data
      const observed=globalThis.applyMateDropdownResults?.get(anchors[i])
      const menu=observed && observed.label===field.label && observed.group===field.group &&
        observed.type===field.type && observed.owner===owner(anchors[i])?.box ? observed : null
      const options=menu ? menu.options : (field.options || []).map(o=>o.label).filter(Boolean)
      const info=componentInfo?.get(anchors[i])
      const kind=info?.kind || component(anchors[i],field)
      const compound=['radio','checkbox'].includes(field.type) ? {kind:field.type,role:'choice_group'} :
        field.type==='file'?{kind:'attachment',role:'upload'}:null
      const meta={component:kind,placeholder:field.placeholder,field_id:field.field_key,field_label:field.label || null,field_type:field.type,
        native_type:field.native_type || field.type,required:!!field.required,label_source:field.label_source || 'unidentified',
        confidence:Number(field.confidence || 0),group:field.group || null,section_id:section?.section_id || null,
        section_instance_index:Number(field.group?.match(/ (\d+)$/)?.[1] || 1),visibility:field.trigger_locator || visible(anchors[i]) || visible(anchor)?'visible':'unavailable',
        ...(info?{review_only:true,component_reason:info.reason}:{}),
        enabled:!info?.locked && !disabled(anchor),option_count:options.length,
        ...(menu?{option_status:menu.status}:{}),options,accept:field.accept || [],compound,locator:field.trigger_locator || field.locator,
        ...(field.semantic_key ? {semantic_key:field.semantic_key,semantic_label:field.semantic_label,
          semantic_confidence:field.semantic_confidence,semantic_source:field.semantic_source} : {})}
      field_catalog.push(meta)
      if (!section) {unassigned_field_keys.push(field.field_key);continue}
      const index=meta.section_instance_index
      let instance=section.instances.find(it=>it.index===index)
      if (!instance) {
        instance={instance_id:`${section.section_id}_${index}`,index,field_keys:[]}
        section.instances.push(instance)
      }
      instance.field_keys.push(field.field_key)
      meta.instance_id=instance.instance_id
      section.state='visible'
    }
    pairFields()
    for (const section of sections) {
      if (section.state==='empty' && section.actions.some(a=>a.kind==='expand')) section.state='collapsed'
      if (section.state==='empty' && section.actions.some(a=>a.kind==='add')) section.state='add_candidate'
    }
    // Keep the actual nodes private to this scan. Repeated headings have distinct IDs.
    capture?.({ordered,owner,actions,ranges,heading,canonical,scopes,visible,isPrivate,possibleAnswer,disabled,excluded,anchorFor})
    const targets = new Map(ordered.map(item => [item.id, item]));
    const scanUrl = location.href;
    globalThis.applyMateLocateReadOnlySection = id => {
      const item = targets.get(id);
      if (!item || location.href !== scanUrl || !item.box.isConnected) return false;
      // Prefer the content region over a navigation link. A collapsed panel may only have a visible trigger.
      const el = visible(item.box) ? item.box : item.anchor;
      if (!el?.isConnected || !visible(el)) return false;
      el.scrollIntoView({block:'center',inline:'nearest'});
      el.animate([{outline:'3px solid #7655dd',outlineOffset:'3px'},{outline:'3px solid transparent'}],1800);
      return true;
    };
    return {version:1,mode:'read_only',sections,unassigned_field_keys,
      field_catalog,components:fields.map(f=>({field_key:f.field_key,kind:f.type}))}
  }
})()
