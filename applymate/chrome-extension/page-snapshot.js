// Passive evidence only. Never add entries to the action map or issue browser interactions.
// Each injection starts a fresh ID namespace; surviving nodes retain IDs across the two samples.
;(() => {
  const ids=new WeakMap()
  let serial=0
  let latestLookup=null
  function id(node) {
    if (!node) return null
    if (!ids.has(node)) ids.set(node,'n'+(++serial))
    return ids.get(node)
  }
  const explicit='button,[role=button],a,summary,[tabindex],[onclick],[aria-controls],[aria-expanded],[aria-haspopup],[data-action],input:is([type=button],[type=submit],[type=image])'
  const skip='script,style,template,noscript,textarea,select,option,output,[contenteditable],[role=textbox],[role=combobox],[role=listbox],[role=option],[role=searchbox],[role=status],[aria-live]'
  const action=/按钮|操作|补录|添加|新增|增加|新建|创建|补充|增添|加一|录入|填写|编辑|完善|继续|展开|收起|更多|删除|移除|提交|保存|取消|上传|导入|下一步|修改|[+＋]|\b(?:add|new|create|insert|append|another|more|edit|expand|remove|submit|save|upload)\b/i
  const limit=320
  const cleanTitle=s=>s?.trim().replace(/\s+/g,' ').replace(/^[＊*\s]+|[＊*：:\s]+$/g,'').replace(/\s*[（(]\d+[）)]$/,'')
  function caption(raw,ctx) {
    const s=raw?.trim().replace(/\s+/g,' ')
    if (!s || s.length>48 || !action.test(s) || ctx.isPrivate(s) ||
        /[@<>\\/=:：]|\d{4}|\.[a-z]{2,}\b|[\u200b-\u200f]/i.test(s)) return null
    return s
  }
  function blocked(el,ctx) {
    for(let n=el;n;n=n.parentElement || n.getRootNode().host) {
      if (n.matches(skip) || ctx.possibleAnswer(n)) return true
      if (!n.parentElement && n.getRootNode().host==null) break
    }
    return false
  }
  // Read short action labels only; never read form properties, a container's innerText or raw HTML.
  function label(el,ctx) {
    const chunks=[]
    let count=0
    function visit(node) {
      if (++count>28) return
      if (node.nodeType===3) {chunks.push(node.data.slice(0,64));return}
      if (node.nodeType!==1 || node.matches('input,svg,img,iframe,'+skip) || ctx.possibleAnswer(node)) return
      if (node!==el && node.matches('button,a,[role=button],[hidden],[aria-hidden=true]')) return
      for (const child of node.childNodes) {
        if (count>28) break
        visit(child)
      }
    }
    visit(el)
    return caption(chunks.join(''),ctx)
  }
  function explicitTarget(el) {
    const ref=el.getAttribute('aria-controls') || el.getAttribute('data-target')?.match(/^#(\S+)$/)?.[1]
    return ref && !/\s/.test(ref) ? el.getRootNode().getElementById(ref) : null
  }
  function ancestry(el) {
    const parents=[]
    for (let n=el.parentElement;n && parents.length<5;n=n.parentElement) parents.push(id(n))
    return parents
  }
  function findTitleElement(box,title,ctx) {
    const want=cleanTitle(title)
    if (!want) return null
    const queue=[]
    let cur=box.firstElementChild
    for (let depth=0; cur && depth<4; depth++) {
      queue.push(cur)
      for (const child of cur.children) if (!child.matches('button,a,input,textarea,select,[role=button],[role=combobox],[contenteditable]')) queue.push(child)
      cur=cur.firstElementChild
    }
    let best=null
    for (const node of queue) {
      if (!ctx.visible(node) || node.matches('button,a,input,textarea,select,[role=button],[role=combobox],[contenteditable]')) continue
      const direct=[...node.childNodes].filter(n=>n.nodeType===3).map(n=>n.data).join(' ')
      const matched=cleanTitle(direct)===want || cleanTitle(node.textContent)===want
      if (matched) best=node
    }
    return best
  }
  function structure(ctx,section,rect) {
    const {box,anchor,title,data}=section
    // Prefer the content heading over a remote navigation anchor.
    const heading=box.matches(ctx.heading) ? box :
      [...box.querySelectorAll(ctx.heading)].find(h=>ctx.visible(h) && ctx.owner(h)===section) ||
      (anchor!==box && ctx.visible(anchor) && !anchor.closest('nav,[role=navigation]') ? anchor : null)
    const matchedTitle=!heading ? findTitleElement(box,title,ctx) : null
    const fallbackFirst=!heading && !matchedTitle && box.firstElementChild && ctx.visible(box.firstElementChild) &&
      !box.firstElementChild.matches('input,textarea,select,button,[role=button],[role=combobox]') ? box.firstElementChild : null
    const head=heading || matchedTitle || fallbackFirst || (ctx.visible(box) ? box : null)
    const boxRect=ctx.visible(box)?rect(box):null
    const headingRect=head && ctx.visible(head) && head.getRootNode()===box.getRootNode()?rect(head):boxRect
    return {section_id:section.id,node_id:id(box),ancestors:ancestry(box),scope_id:id(box.getRootNode()),parent_id:data.parent_id,
      title:ctx.isPrivate(title)?null:title,state:data.state,field_count:data.instances.reduce((n,r)=>n+r.field_keys.length,0),
      rect:boxRect,heading_id:id(head),heading_rect:headingRect,
      heading_source:head===anchor && anchor!==box?'anchor':head?'heading':null}
  }
  function collect(ctx,map) {
    const {rect,describe}=globalThis.applyMateSpatial
    const scopes=ctx.scopes.map(root=>{
      const view=(root.ownerDocument || root).defaultView
      return {scope_id:id(root),kind:root.host?'shadow':root===document?'document':'frame',
        viewport:{width:view.innerWidth,height:view.innerHeight,scroll_x:view.scrollX,scroll_y:view.scrollY}}
    })
    const sections=ctx.ordered.map(s=>structure(ctx,s,rect))
    const sectionNodes=new Map(ctx.ordered.map(s=>[s.id,s]))
    // Keep field identity and geometry without copying options, control state or locators.
    const fields=map.field_catalog.map((f,i)=>{
      const anchor=ctx.anchorFor(i)
      return {field_id:f.field_id,section_id:f.section_id,node_id:id(anchor),scope_id:id(anchor.getRootNode()),
        component:f.component,rect:ctx.visible(anchor)?rect(anchor):null}
    })
    const candidates=new Map()
    const pointer=el=>el.ownerDocument.defaultView.getComputedStyle(el).cursor==='pointer'
    const directText=globalThis.applyMateEntrances.directText
    // Enumerate independently of add/expand classification and owner requirements.
    for(const root of ctx.scopes) {
      for(const el of root.querySelectorAll(explicit+',div,span,i,svg,use,[role],[data-icon],img,em,strong,b,[style*="pointer"],[aria-label],[title]')) {
        const standard=el.matches(explicit)
        const graphic=el.matches('svg,use,i,img,[data-icon],[class]') && globalThis.applyMateEntrances.plusGraphic(el)
        const plain=!el.childElementCount && !el.matches('input,svg,use,'+skip) && el.textContent.length<=64
        const own=!el.matches('input,svg,use,'+skip) ? directText(el) : ''
        const ownHint=own.length>0 && own.length<=48 && action.test(own)
        const hint=ownHint || plain && action.test(el.textContent) || action.test(el.getAttribute('aria-label')||'') ||
          action.test(el.getAttribute('title')||'')
        if (!standard && !graphic && !hint && !(plain && pointer(el))) continue
        let target=el.closest(explicit)
        if (!target) {
          const adapters=globalThis.applyMateAdapters
          const known=adapters?.addButtonSelector ? el.closest(adapters.addButtonSelector) : null
          if (known && !known.querySelector(explicit+',input,select,textarea') &&
              known.textContent.trim().length<=48) {
            target=known
          } else {
            target=el
            // Combine wrapper and icon (including :hover-only pointer containers) without merging adjacent actions.
            while (target.parentElement?.matches('div,span,i') &&
                   (pointer(target.parentElement) ||
                     adapters?.isLikelyAddContainer(target.parentElement, graphic || /^[＋+]$/.test(own), action.test(target.parentElement.textContent.trim()))) &&
                   target.parentElement.childElementCount<=4 && (target.parentElement.childElementCount===1 ||
                     [...target.parentElement.children].filter(n=>action.test(n.textContent.trim().replace(/^[＋+]$/,''))).length<=1) && !target.parentElement.querySelector(explicit+',input,select,textarea') &&
                   target.parentElement.textContent.trim().length<=48) target=target.parentElement
          }
        }
        if (blocked(target,ctx) || (target!==el && blocked(el,ctx))) continue
        let plus=graphic || (plain && /^[＋+]$/.test(el.textContent.trim())) || /^[＋+]$/.test(own)
        if (!plus && plain && !el.textContent.trim() && pointer(el))
          plus=['::before','::after'].some(p=>/^["'][+＋]["']$/.test(el.ownerDocument.defaultView.getComputedStyle(el,p).content))
        const old=candidates.get(target)
        if (old) {old.plus ||= plus;continue}
        if (target.matches('label') || (!standard && !plus && !hint && !pointer(target))) continue
        const text=label(target,ctx)
        const aria_label=caption(target.getAttribute('aria-label'),ctx)
        const title=caption(target.getAttribute('title'),ctx)
        const rule=ctx.actions.get(target)
        const signals=[]
        if (target.matches('a[href]')) signals.push('link')
        if (target.hasAttribute('aria-haspopup')) signals.push('popup')
        if (target.matches('[role=tab]')) signals.push('tab')
        if (target.matches('input')) signals.push('input')
        if (target.matches(':is(button,input)[type=submit]') || target.matches('button') && target.type==='submit' && target.form) signals.push('submit')
        if (target.closest(ctx.excluded)) signals.push('excluded_region')
        const visible=ctx.visible(target)
        const linked=explicitTarget(target)
        const dom_owner=ctx.owner(target)?.id || null
        const item={element_id:id(target),scope_id:id(root),tag:target.localName,ancestors:ancestry(target),
          previous_id:id(target.previousElementSibling),next_id:id(target.nextElementSibling),
          has_graphic:!!target.querySelector('svg,img,i,[data-icon]') || graphic || target.matches('svg,img,i,[data-icon]'),
          text,aria_label,title,plus,pointer:pointer(target),visible,disabled:ctx.disabled(target),
          rect:visible?rect(target):null,signals,dom_owner,rule_action:rule?.kind || null,
          target_id:id(linked),target_section:linked?ctx.owner(linked)?.id || null:null}
        candidates.set(target,item)
      }
    }
    if (globalThis.applyMateAdapters?.dedupeNested) {
      globalThis.applyMateAdapters.dedupeNested(
        candidates,
        p => p.matches('section,form,main,fieldset,article,ul,ol,table') || p.textContent.trim().length > 48
      )
    }
    const elementNodes=new Map([...candidates.entries()].map(([el,item])=>[item.element_id,el]))
    const all=[...candidates.values()]
    const priority=e=>Number(!!(e.plus || e.text || e.aria_label || e.title || e.rule_action==='add'))
    const interactive_elements=all.sort((a,b)=>priority(b)-priority(a)).slice(0,limit)
    for(const e of interactive_elements) Object.assign(e,describe(e,sections))
    const snapshot_id=crypto.getRandomValues(new Uint32Array(4)).join('-')
    // Private isolated-world lookup for safety-gated execution; never leaves this page context.
    latestLookup={snapshot_id, url:location.href, elements:elementNodes, sections:sectionNodes}
    return {version:1,snapshot_id,scopes,sections,fields,interactive_elements,omitted_count:all.length-interactive_elements.length}
  }
  globalThis.applyMateSnapshotLookup=snapshotId=>
    latestLookup && latestLookup.snapshot_id===snapshotId && latestLookup.url===location.href ? latestLookup : null
  globalThis.applyMateSectionHead=findTitleElement
  globalThis.applyMateObserveMap=()=>{
    let context
    const map=globalThis.applyMateReadMap(c=>{context=c})
    try {return {map,snapshot:collect(context,map)}}
    catch {return {map,snapshot:null}}
  }
})()
