// Explicit smart scan. All identities and ownership proofs stay in this isolated document.
;(() => {
  const {safe,restricted,danger,addLabel,benignLabel}=globalThis.applyMateEntrances
  const state=globalThis.applyMateSurvey ??= {
    attempts:new Set(), boxes:new WeakSet(), buttons:new WeakSet(), fields:new WeakMap()
  }
  const occupied='.resume-item-preview,[class*=collapsed i],[data-record],[data-row-id],[role=row],[role=listitem],input:not([type=hidden]),textarea,select,[contenteditable=true],[role=textbox],[role=combobox],[role=radio],[role=checkbox],[role=switch],[role=spinbutton],article,[data-repeat-row],[data-experience-row],[data-record-id],.experience-card,.resume-item,.repeat-row,.form-list-item,details:not([open]),[aria-expanded=false],[aria-busy=true],[data-autosave]:not([data-autosave=false]),[data-auto-save]:not([data-auto-save=false])'
  const compact=s=>s.trim().toLowerCase().replace(/\s+/g,' ')
  const stem=s=>s.replace(/(?:经历|经验|信息|情况|记录|背景|列表|成果|模块)$/, '')
  const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))
  const actionEvidence=new Set(['wording','plus'])
  const ownerEvidence=new Set(['dom','target','row','column','inside','nearest'])
  let session=null

  globalThis.applyMateAddedOwner=node=>{
    const proof=state.fields.get(node)
    if (proof?.url!==location.href || !proof.box.isConnected || !proof.root.contains(node)) return
    if (proof.link && (!proof.box.contains(proof.trigger) || attached(proof.trigger)!==proof.link)) return
    return proof
  }

  function sectionGeometry(ctx) {
    const {rect}=globalThis.applyMateSpatial
    const scopeIds=new Map()
    let seq=0
    const scopeOf=root=>{
      if (!scopeIds.has(root)) scopeIds.set(root,'s'+(++seq))
      return scopeIds.get(root)
    }
    const sections=ctx.ordered.map(s=>{
      const {box,anchor,title}=s
      const heading=box.matches(ctx.heading) ? box :
        [...box.querySelectorAll(ctx.heading)].find(h=>ctx.visible(h) && ctx.owner(h)===s) ||
        (anchor!==box && ctx.visible(anchor) && !anchor.closest('nav,[role=navigation]') ? anchor : null)
      const matched=!heading ? globalThis.applyMateSectionHead?.(box,title,ctx) : null
      const fallback=!heading && !matched && box.firstElementChild && ctx.visible(box.firstElementChild) &&
        !box.firstElementChild.matches('input,textarea,select,button,[role=button],[role=combobox]') ? box.firstElementChild : null
      const head=heading || matched || fallback || (ctx.visible(box) ? box : null)
      const boxRect=ctx.visible(box)?rect(box):null
      const heading_rect=head && ctx.visible(head) && head.getRootNode()===box.getRootNode()?rect(head):boxRect
      return {section_id:s.id, scope_id:scopeOf(box.getRootNode()), rect:boxRect, heading_rect}
    })
    return {scopeOf, sections}
  }

  function normalizeTitle(s,ctx) {
    return compact(ctx.canonical(s) || (s==='学历'?'教育经历':s))
  }

  function labelsFor(el) {
    return [el.textContent,el.title,el.getAttribute('aria-label')].map(s=>s?.trim()).filter(Boolean)
  }

  function labelsCompatible(labels,plus,title,ctx) {
    const norm=s=>normalizeTitle(s,ctx)
    const targetTitle=norm(title)
    if (!labels.length && !plus) return false
    if (labels.some(s=>s.length>48 || restricted.test(s) || danger.test(s))) return false
    const hasAdd=plus || labels.some(s=>addLabel(s,targetTitle,norm,title))
    if (!hasAdd) return false
    return labels.every(s=>benignLabel(s,targetTitle,norm,title))
  }

  function explicitTitleMention(labels,title,ctx) {
    const norm=s=>normalizeTitle(s,ctx)
    const targetTitle=norm(title)
    const titleStem=stem(targetTitle), rawStem=stem(compact(title))
    return labels.some(s=>{
      const m=s.match(/^[+＋]?\s*(?:(?:立即|去|点击|点此|再|继续)?(?:添加|新增|增加|新建|补充|补录)|add\b|create new\b)\s*(?:一段|另一段|一条|另一条|一项|一个|更多|新的|another\b|new\b)?\s*(.+)$/i)
      if (!m) return false
      const noun=m[1].trim()
      if (!noun || /^(?:经历|记录|条目|内容|信息|项)$/.test(noun)) return false
      const ns=stem(noun.toLowerCase())
      return norm(noun)===targetTitle || (ns.length>=2 && (ns===titleStem || ns===rawStem || compact(title).startsWith(ns)))
    })
  }

  function attachExternal(ctx) {
    const unowned=[]
    for (const [el,action] of ctx.actions) {
      if (action.kind==='add' && !ctx.owner(el) && ctx.visible(el) && safe(el,true)) unowned.push([el,action])
    }
    if (!unowned.length) return
    const {rect,describe}=globalThis.applyMateSpatial
    const {scopeOf,sections}=sectionGeometry(ctx)
    const byId=new Map(ctx.ordered.map(s=>[s.id,s]))
    const empty=ctx.ordered.filter(s=>!s.add.length && !s.conflict && s.data.state!=='collapsed' &&
      !restricted.test(s.title) && !s.data.instances.length)
    if (!empty.length) return
    const titleCounts=new Map()
    for (const s of ctx.ordered) {
      const k=scopeOf(s.box.getRootNode())+':'+normalizeTitle(s.title,ctx)
      titleCounts.set(k,(titleCounts.get(k)||0)+1)
    }
    const emptySet=new Set(empty.map(s=>s.id))
    const bySection=new Map(), byButton=new Map()
    for (const [el,action] of unowned) {
      const scope=scopeOf(el.getRootNode())
      const elRect=rect(el)
      const spatial=describe({scope_id:scope,rect:elRect,dom_owner:null},sections)
      const labels=labelsFor(el)
      const matched=new Set()
      // Rule 1: unique nearest heading on the same horizontal row.
      if (spatial.nearest_heading && emptySet.has(spatial.nearest_heading) &&
          spatial.same_row_as.includes(spatial.nearest_heading)) {
        const item=byId.get(spatial.nearest_heading)
        const rel=spatial.relations.find(r=>r.section_id===item.id)
        if (rel && rel.gap<=520 && labelsCompatible(labels,action.plus,item.title,ctx)) matched.add(item)
      }
      // Rule 2: explicit section-name add button adjacent to or nearest that unique empty section.
      if (!matched.size) {
        for (const item of empty) {
          if (scopeOf(item.box.getRootNode())!==scope) continue
          const uniqKey=scope+':'+normalizeTitle(item.title,ctx)
          if (titleCounts.get(uniqKey)!==1) continue
          if (!labelsCompatible(labels,action.plus,item.title,ctx) || !explicitTitleMention(labels,item.title,ctx)) continue
          const adjacent=item.box.parentElement && item.box.parentElement.contains(el) &&
            (item.box.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) &&
            !ctx.ordered.some(other=>other!==item && item.box.parentElement.contains(other.box) &&
              (item.box.compareDocumentPosition(other.box) & Node.DOCUMENT_POSITION_FOLLOWING) &&
              (other.box.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING))
          if (spatial.nearest_heading===item.id || adjacent) matched.add(item)
        }
      }
      if (matched.size===1) {
        const [item]=matched
        byButton.set(el,item)
        if (!bySection.has(item)) bySection.set(item,[])
        bySection.get(item).push(el)
      }
    }
    for (const [item,list] of bySection) {
      if (list.length===1 && byButton.get(list[0])===item) item.externalAdd=list
    }
  }

  function snapshot() {
    const scan=globalThis.applyMateInspect()
    let context
    scan.readMap(data=>{context=data})
    const {ordered,actions,owner}=context
    const byKey=new Map(), totals=new Map(), byId=new Map(ordered.map(s=>[s.id,s]))
    // Section numbers and field keys can both shift when a preceding card renders.
    function identify(item) {
      if (item.key) return item.key
      const parent=byId.get(item.data.parent_id)
      item.family=JSON.stringify([parent?identify(parent):'',compact(item.title)])
      const n=(totals.get(item.family)||0)+1
      totals.set(item.family,n)
      item.key=item.family+'#'+n
      item.add=[]
      item.externalAdd=[]
      byKey.set(item.key,item)
      return item.key
    }
    ordered.forEach(identify)
    for (const [el,action] of actions) if (action.kind==='add') owner(el)?.add.push(el)
    const modal=scan.scopes.some(root=>[...root.querySelectorAll('dialog[open],[role=dialog],[role=alertdialog],[aria-modal=true]')].some(scan.visible))
    const ctx={...context,scan,byKey,totals,modal}
    attachExternal(ctx)
    return ctx
  }
  function areas(item,ctx) {
    const roots=[item.box]
    if (ctx.ranges.has(item.box)) {
      for (let n=item.box.nextElementSibling;n && !n.matches(ctx.heading);n=n.nextElementSibling) roots.push(n)
    }
    return roots
  }
  function attached(el) {
    const id=el.getAttribute('aria-controls') || el.getAttribute('data-target')?.slice(1)
    if (!id || /\s/.test(id) || (el.hasAttribute('data-target') && el.getAttribute('data-target')!=='#'+id)) return
    const root=el.getRootNode()
    const hits=root.querySelectorAll('#'+CSS.escape(id))
    if (hits.length!==1 || hits[0].contains(el) || hits[0].matches('body,form,main,dialog,[role=dialog]')) return
    const refs=[...root.querySelectorAll('[aria-controls],[data-target]')].filter(n=>
      n.getAttribute('aria-controls')===id || n.getAttribute('data-target')==='#'+id)
    if (refs.length===1) return hits[0]
  }
  // Only a caption tied to this very section can identify its absence checkbox.
  function absence(node,title) {
    if (!node?.matches('input[type=checkbox],[role=checkbox]')) return
    const label=node.closest('label,[role=checkbox]') || node.labels?.[0] || node
    const input=node.matches('input') ? node : node.querySelector('input[type=checkbox]')
    const control=input || node
    if (control.matches(':indeterminate,:disabled') || control.closest('[inert],[aria-disabled=true],[aria-readonly=true],[aria-checked=mixed],.is-disabled') ||
        label.matches('[aria-disabled=true],[aria-checked=mixed]') || label.querySelectorAll('input').length>1) return
    const ref=control.getAttribute('aria-labelledby')
    const linked=ref && control.getRootNode().getElementById(ref)
    const caption=(label.getAttribute('aria-label') || control.getAttribute('aria-label') ||
      linked?.textContent || label.textContent).replace(/\s+/g,'')
    const cleanTitle=title.replace(/\s+/g,'')
    const titleStem=stem(cleanTitle)
    const targets=[cleanTitle, ...(titleStem.length>=2 && titleStem!==cleanTitle ? [titleStem] : [])]
    const matched=['无','暂无','没有','无相关','暂无相关','没有相关'].some(prefix=>
      targets.some(t=>caption===prefix+t))
    if (!matched) return
    if (!input && !node.matches('[aria-checked=true],[aria-checked=false]')) return
    const checked=input ? input.checked : node.matches('[aria-checked=true]')
    if (input && label.hasAttribute('aria-checked') && label.matches('[aria-checked=true]')!==checked) return
    return {control,label,checked}
  }
  const optOut=(node,title)=>absence(node,title)?.checked===false
  function blank(root,title,reveal) {
    const occupiedNodes=[root,...root.querySelectorAll(occupied)]
    for (const n of occupiedNodes) {
      if (n===root && (!n.matches(occupied) || n.matches('article,[role=listitem]') &&
          !n.matches('[data-record],[data-record-id],[aria-busy=true],[data-autosave],[data-auto-save]'))) continue
      if (n===reveal?.trigger || (reveal?.panel.contains(n) && n.matches('input:not([type=file]):not([type=password]),textarea,select,[role=combobox]'))) continue
      if (!optOut(n,title)) return false
    }
    if ([...root.querySelectorAll('button,a,[role=button]')].some(el=>
        /^(?:编辑|修改|查看详情|edit\b)/i.test((el.getAttribute('aria-label')||el.textContent).trim()))) return false
    if (root.querySelector('[data-action=edit],[data-action=delete],.experience-item,[class*=upload i]')) return false
    // Inspect short static notices only, never read form values.
    const notice=/自动保存|立即保存|直接保存|auto[- ]?sav|saved automatically/i
    return ![root,...root.querySelectorAll('p,small,span,div,strong,em,li')].some(el=>
      [...el.childNodes].some(n=>n.nodeType===3 && notice.test(n.data)))
  }
  function deferredId(el) {
    const id=el.getAttribute('aria-controls') || el.getAttribute('data-target')?.slice(1)
    if (!id || /\s/.test(id) || (el.hasAttribute('data-target') && el.getAttribute('data-target')!=='#'+id)) return
    if (el.getRootNode().getElementById(id)) return
    const refs=[...el.getRootNode().querySelectorAll('[aria-controls],[data-target]')].filter(n=>
      n.getAttribute('aria-controls')===id || n.getAttribute('data-target')==='#'+id)
    if (refs.length===1) return id
  }
  function sectionNodes(item,ctx) {
    const members=item.data.instances.flatMap(instance=>instance.field_keys)
    return members.map(key=>ctx.scan.anchors[ctx.scan.result.fields.findIndex(f=>f.field_key===key)])
  }
  function candidate(item,ctx) {
    const skip=reason=>{item.skip=reason}
    if (sectionNodes(item,ctx).some(node=>!optOut(node,item.title))) return
    if (item.data.state==='collapsed') return skip('栏目折叠，需手动展开')
    const external=!item.add.length && item.externalAdd.length>0
    const list=external ? item.externalAdd : item.add
    if (!list.length) return skip('未找到明确添加入口')
    if (item.conflict || list.length!==1) return skip('栏目或添加入口不唯一')
    const [el]=list
    if (state.attempts.has(item.key) || state.boxes.has(item.box) || state.buttons.has(el)) return skip('本页已尝试，不重复添加')
    if (restricted.test(item.title) || !ctx.scan.visible(el) || !safe(el,true)) return skip('入口不可用或存在操作风险')
    const labels=labelsFor(el)
    const plus=ctx.actions.get(el)?.plus
    if (!labelsCompatible(labels,plus,item.title,ctx))
      return skip('入口含义与栏目不匹配')
    const roots=areas(item,ctx)
    let link
    if (el.matches('[aria-controls],[data-target]')) {
      link=attached(el)
      if ((!link && (!deferredId(el) || !labels.some(s=>/[\p{L}]/u.test(s)))) ||
          (link && ctx.owner(link) && ctx.owner(link)!==item)) return skip('添加目标区域不明确')
      if (link) roots.push(link)
    }
    const reveal=link && el.matches('[aria-expanded=false]') && !ctx.scan.visible(link) && item.box.contains(link)
      ? {trigger:el,panel:link} : null
    if (ctx.ordered.some(other=>other!==item && roots.some(r=>r.contains(other.box)))) return skip('含其他子栏目，逐栏核对')
    if (!roots.every(root=>blank(root,item.title,reveal))) return skip('检测到已有控件、记录或自动保存提示')
    return {el,link,external,container:external ? el.parentElement : null}
  }

  function reviewedTarget(decision,before,lookup) {
    if (!decision || decision.kind!=='add' || !decision.section || !Array.isArray(decision.evidence)) return null
    const evidence=decision.evidence
    if (evidence.includes('submit') || evidence.includes('link')) return null
    if (!evidence.some(k=>actionEvidence.has(k)) || !evidence.some(k=>ownerEvidence.has(k))) return null
    const el=lookup.elements.get(decision.id)
    const snapSection=lookup.sections.get(decision.section)
    if (!el?.isConnected || !snapSection?.box?.isConnected) return null
    if (el.getRootNode()!==snapSection.box.getRootNode()) return null
    const item=before.ordered.find(s=>s.box===snapSection.box)
    if (!item || item.conflict || item.data.state==='collapsed' || restricted.test(item.title)) return null
    if (sectionNodes(item,before).some(node=>!optOut(node,item.title))) return null
    if (state.attempts.has(item.key) || state.boxes.has(item.box) || state.buttons.has(el)) return null
    if (!before.scan.visible(el) || el.closest(before.excluded)) return null
    const allowDialog=el.getAttribute('aria-haspopup')==='dialog' && !el.parentElement?.closest('[aria-haspopup]')
    if (!safe(el,true,allowDialog)) return null
    const labels=labelsFor(el)
    if (labels.some(s=>s.length>48 || restricted.test(s) || danger.test(s))) return null
    // Reject only if a label explicitly points to a different known section.
    const norm=s=>normalizeTitle(s,before)
    const targetTitle=norm(item.title)
    for (const s of labels) {
      const m=s.match(/^[+＋]?\s*(?:(?:立即|去|点击|点此|再|继续)?(?:添加|新增|增加|新建|补充|补录)|add\b|create new\b)\s*(?:一段|另一段|一条|另一条|一项|一个|更多|新的|another\b|new\b)?\s*(.+)$/i)
      if (!m) continue
      const noun=m[1].trim()
      if (!noun || /^(?:经历|记录|条目|内容|信息|项)$/.test(noun)) continue
      const canonical=globalThis.applyMateModuleName?.(noun)
      if (canonical && norm(canonical)!==targetTitle) return null
    }
    const roots=areas(item,before)
    let link
    if (el.matches('[aria-controls],[data-target]')) {
      link=attached(el)
      if ((!link && !deferredId(el)) || (link && before.owner(link) && before.owner(link)!==item)) return null
      if (link) roots.push(link)
    }
    const reveal=link && !before.scan.visible(link) && item.box.contains(link) ? {trigger:el,panel:link} : null
    if (before.ordered.some(other=>other!==item && roots.some(r=>r.contains(other.box)))) return null
    if (!roots.every(root=>blank(root,item.title,reveal))) return null
    const external=!item.box.contains(el) && before.owner(el)!==item
    return {item, el, link, external, container:external ? el.parentElement : null, elementId:decision.id}
  }

  function betweenSections(node,fresh,after,container) {
    if (!container.contains(node)) return false
    const peers=after.ordered.filter(s=>s!==fresh && container.contains(s.box))
    if (!peers.length) return true
    if (!(fresh.box.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING)) return false
    return !peers.some(other=>
      (fresh.box.compareDocumentPosition(other.box) & Node.DOCUMENT_POSITION_FOLLOWING) &&
      (other.box.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING))
  }

  function delta(before,after,item,link,meta) {
    const fresh=after.byKey.get(item.key)
    if (!fresh || fresh.conflict || before.totals.get(item.family)!==after.totals.get(item.family)) return []
    const old=new Set(before.scan.anchors)
    const roots=areas(fresh,after)
    const changes=[]
    const group=after.canonical(fresh.title)||fresh.title
    for (const node of after.scan.anchors) {
      if (old.has(node)) continue
      const section=after.owner(node)
      const root=section===fresh ? roots.find(r=>r.contains(node)) : !section && link?.contains(node) ? link : null
      if (root) changes.push({node,root,link:root===link?link:null,trigger:meta.el,box:fresh.box,group,url:location.href})
    }
    if (!changes.length && meta?.external && meta.container?.isConnected) {
      for (const node of after.scan.anchors) {
        if (old.has(node) || after.owner(node)) continue
        if (betweenSections(node,fresh,after,meta.container)) {
          changes.push({node,root:meta.container,link:null,trigger:meta.el,box:fresh.box,group,url:location.href})
        }
      }
    }
    return changes
  }
  async function probe(before,item,target,live) {
    const {el,link,container}=target
    let changed=Date.now(), checked=false
    const observer=new MutationObserver(()=>{changed=Date.now();checked=false})
    for (const r of new Set([item.box.parentElement || item.box,link,container].filter(Boolean)))
      observer.observe(r,{childList:true,subtree:true,attributes:true,attributeFilter:['hidden','aria-hidden','disabled','class','style']})
    try {
      state.attempts.add(item.key)
      state.boxes.add(item.box)
      state.buttons.add(el)
      el.click()
      const deadline=Date.now()+2400
      while (live()) {
        await sleep(55)
        if (!live()) break
        const expired=Date.now()>=deadline
        if (!expired && (checked || Date.now()-changed<240)) continue
        const after=snapshot()
        if (after.modal) return {modal:true}
        const targetLink=el.isConnected ? attached(el) : null
        const changes=delta(before,after,item,!link || targetLink===link ? targetLink : undefined,target)
        if (changes.length || expired) return {changes}
        checked=true
      }
      return {stopped:true}
    } finally { observer.disconnect() }
  }
  function checkedAbsence(item,ctx) {
    if (item.conflict || restricted.test(item.title) || item.data.state==='collapsed' ||
        !/经历|经验|实践|活动|培训|实习|教育|工作|获奖|竞赛|志愿|项目|证书|交流|科研|论文|专利|社团|荣誉|技能|校园|作品/.test(item.title)) return
    const matches=new Map()
    for (const root of areas(item,ctx)) {
      for (const n of [root,...root.querySelectorAll('input[type=checkbox],[role=checkbox]')]) {
        if (ctx.owner(n)!==item) continue
        const match=absence(n,item.title)
        if (!match?.checked) continue
        const {control,label}=match
        if (control.closest('a,button,dialog,[role=dialog],[role=menu],[role=option],[role=listbox],[contenteditable]') ||
            label.querySelector('a,button,select,textarea') || !ctx.scan.visible(control) &&
              !(label.control===control && ctx.scan.visible(label))) continue
        matches.set(control,match)
      }
    }
    if (matches.size===1) return [...matches.values()][0]
  }
  async function release(item,match,live) {
    if (!live() || !match.control.isConnected || !absence(match.control,item.title)?.checked) return false
    match.control.click()
    // Frameworks can replace the checkbox and render an editor before showing an add control.
    const until=Date.now()+1800
    let stable=Date.now()
    const observer=new MutationObserver(()=>{stable=Date.now()})
    observer.observe(item.box.parentElement || item.box,{subtree:true,childList:true,attributes:true,
      attributeFilter:['aria-checked','aria-disabled','class','style','hidden','disabled']})
    try {
      while (live() && Date.now()<until) {
        await sleep(70)
        if (Date.now()-stable>=600 && (!match.control.isConnected ||
            absence(match.control,item.title)?.checked===false)) break
      }
      if (!live()) return false
      if (match.control.isConnected) return absence(match.control,item.title)?.checked===false
      const after=snapshot()
      const current=after.byKey.get(item.key)
      if (!current || current.conflict || after.modal) return false
      return !areas(current,after).some(root=>[root,...root.querySelectorAll('input[type=checkbox],[role=checkbox]')]
        .some(node=>after.owner(node)===current && absence(node,current.title)?.checked))
    } finally {observer.disconnect()}
  }

  function countRemainingEmpty(ctx) {
    let count=0
    for (const item of ctx.ordered) {
      if (item.conflict || item.data.state==='collapsed' || restricted.test(item.title)) continue
      if (state.attempts.has(item.key) || state.boxes.has(item.box)) continue
      if (!sectionNodes(item,ctx).some(node=>!optOut(node,item.title))) count++
    }
    return count
  }

  globalThis.applyMateDiscoverStart=async (url,id)=>{
    const task=globalThis.applyMateTask
    const live=()=>task?.id===id && task.live() && location.href===url
    if (!live()) return {stopped:true}
    session={
      id, url, warnings:[], clicked:new Map(), qwenKeys:new Set(), tried:new Set(),
      released:[], attempts:0, qwenAttempts:0, blocked:false, mutated:false, start:Date.now()
    }
    // Rebuild after every mutation. Queueing only the first snapshot misses later sections.
    while (live()) {
      if (!await task.check('正在检查空栏目') || !live()) return {stopped:true}
      const before=snapshot()
      if (before.modal) { session.blocked=true;session.warnings.push('页面存在弹窗，已停止探索。');break }
      let item,next,check
      for (const entry of before.ordered) {
        const match=checkedAbsence(entry,before)
        if (match && !session.tried.has(entry.key)) {item=entry;check=match;break}
        next=candidate(entry,before)
        if (next) {item=entry;break}
      }
      if (!item) break
      if (session.attempts+session.tried.size>=24 || Date.now()-session.start>45000) {
        session.warnings.push('达到单次探索上限，请核对后再扫描。'); break
      }
      if (check) {
        session.tried.add(item.key)
        task.progress='正在取消无经历勾选 · '+item.title
        if (await release(item,check,live)) { session.released.push(item.title); session.mutated=true }
        else session.warnings.push(item.title+'的无经历状态未能确认，请核对。')
        continue
      }
      task.progress='正在检查空栏目 · '+item.title
      if (!live()) return {stopped:true}
      session.attempts++
      session.mutated=true
      session.clicked.set(item.key,[])
      const result=await probe(before,item,next,live)
      if (result.stopped) return result
      if (result.modal) { session.blocked=true;session.warnings.push(item.title+'出现弹窗，已停止添加，请手动核对。');break }
      if (!result.changes.length) {
        session.warnings.push(item.title+'未确认到新增字段，本页不再重试，请手动核对。')
        continue
      }
      session.clicked.set(item.key,result.changes)
      for (const change of result.changes) state.fields.set(change.node,change)
    }
    if (!live()) return {stopped:true}
    const current=snapshot()
    const remainingEmpty=countRemainingEmpty(current)
    if (remainingEmpty>0) task.progress='正在核对剩余空栏目入口…'
    return {stopped:false, blocked:session.blocked, mutated:session.mutated, remainingEmpty}
  }

  globalThis.applyMateDiscoverReviewed=async (url,id,snapshotId,decisions)=>{
    const task=globalThis.applyMateTask
    const live=()=>task?.id===id && task.live() && location.href===url
    if (!live() || !session || session.id!==id || session.url!==url) return {stopped:true}
    if (session.blocked || !Array.isArray(decisions) || !decisions.length) return {stopped:false, applied:0, executed:{}, remainingEmpty:0}
    const lookup=globalThis.applyMateSnapshotLookup?.(snapshotId)
    if (!lookup) return {stopped:false, applied:0, executed:{}, remainingEmpty:0}
    const executed={}
    let applied=0
    while (live() && !session.blocked) {
      if (!await task.check('正在按 Qwen 入口建议核对空栏目') || !live()) return {stopped:true}
      const before=snapshot()
      if (before.modal) { session.blocked=true;session.warnings.push('页面存在弹窗，已停止探索。');break }
      const bySection=new Map()
      for (const decision of decisions) {
        const target=reviewedTarget(decision,before,lookup)
        if (!target) continue
        if (!bySection.has(target.item.key)) bySection.set(target.item.key,[])
        bySection.get(target.item.key).push(target)
      }
      let chosen=null
      for (const list of bySection.values()) {
        // Collapse nested parent/child elements of the same button before conflict check.
        const unique=new Map(list.map(t=>[t.el,t]))
        for (const el of [...unique.keys()]) {
          for (const other of unique.keys()) {
            if (other!==el && other.contains(el)) { unique.delete(el); break }
          }
        }
        // Keep intra-section conflict protection: do not guess between competing buttons inside one section.
        if (unique.size!==1) continue
        chosen=[...unique.values()][0]
        break
      }
      if (!chosen) break
      if (session.attempts+session.tried.size>=24 || Date.now()-session.start>45000) {
        session.warnings.push('达到单次探索上限，请核对后再扫描。'); break
      }
      task.progress='正在按 Qwen 入口建议展开 · '+chosen.item.title
      if (!live()) return {stopped:true}
      session.attempts++
      session.qwenAttempts++
      session.mutated=true
      session.qwenKeys.add(chosen.item.key)
      session.clicked.set(chosen.item.key,[])
      const result=await probe(before,chosen.item,chosen,live)
      if (result.stopped) return result
      if (result.modal) {
        session.blocked=true
        session.warnings.push(chosen.item.title+'出现弹窗，已停止添加，请手动核对。')
        executed[chosen.elementId]={confirmed:0,modal:true}
        break
      }
      applied++
      if (!result.changes.length) {
        session.warnings.push(chosen.item.title+'未确认到新增字段，本页不再重试，请手动核对。')
        executed[chosen.elementId]={confirmed:0}
        continue
      }
      session.clicked.set(chosen.item.key,result.changes)
      for (const change of result.changes) state.fields.set(change.node,change)
      executed[chosen.elementId]={confirmed:result.changes.length}
    }
    if (!live()) return {stopped:true}
    const current=snapshot()
    return {stopped:false, blocked:session.blocked, applied, executed, remainingEmpty:countRemainingEmpty(current)}
  }

  globalThis.applyMateDiscoverFinish=async (url,id)=>{
    const task=globalThis.applyMateTask
    const live=()=>task?.id===id && task.live() && location.href===url
    if (!live() || !session || session.id!==id || session.url!==url) return {stopped:true}
    // Rebind real targets and signatures after the final DOM change.
    if (!session.blocked) await globalThis.applyMateExploreMenus({snapshot,live,task,warnings:session.warnings})
    if (!live()) return {stopped:true}
    const final=snapshot()
    const exploration={}
    for (const item of final.ordered) {
      candidate(item,final)
      if (item.skip || !item.data.instances.length) exploration[item.id]=item.skip || '本次未执行，请核对'
    }
    const visible=new Set(final.scan.anchors)
    const additions={}, qwenAdditions={}
    for (const [key,changes] of session.clicked) {
      const current=final.byKey.get(key)
      if (current) {
        const count=changes.filter(c=>visible.has(c.node)).length
        additions[current.id]=count
        if (session.qwenKeys.has(key)) qwenAdditions[current.id]=count
      }
    }
    const result=globalThis.applyMateBindScan()
    const catalog=globalThis.applyMateReadMap().field_catalog
    const menus=catalog.filter(f=>f.option_status && f.option_count>0).length
    if (!catalog.some(f=>['combobox','listbox'].includes(f.field_type) && !f.option_count)) {
      result.warnings=result.warnings.filter(s=>!s.startsWith('部分下拉框按需加载'))
    }
    const report={
      result, warnings:session.warnings, released:session.released, attempts:session.attempts,
      qwenAttempts:session.qwenAttempts, additions, qwenAdditions, exploration, menus,
      confirmed:Object.values(additions).reduce((n,count)=>n+count,0),
    }
    session=null
    return report
  }

  globalThis.applyMateDiscover=async (url,id)=>{
    const first=await globalThis.applyMateDiscoverStart(url,id)
    if (!first || first.stopped) return first || {stopped:true}
    return globalThis.applyMateDiscoverFinish(url,id)
  }
})()
