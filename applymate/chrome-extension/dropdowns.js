// Scan only: never invoke an option, type a query, set a value or issue selection keys.
;(() => {
  const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))
  const adapters=globalThis.applyMateAdapters || {}
  const libSelect=adapters.selectWidgetSelector || '.ant-select,.el-select,.el-select-v2,.arco-select,.semi-select,.ivu-select,.t-select,.n-select,.ud__select,.atsx-select'
  const cascaderSel=adapters.cascaderSelector || '.ant-cascader,.ant-cascader-picker,.el-cascader,.arco-cascader,.semi-cascader,.t-cascader,.n-cascader,[aria-haspopup="tree"]'
  const triggerSel=adapters.selectTriggerSelector || '.ant-select-selector,.el-select__wrapper,.el-select-v2__wrapper,.el-input__inner,.arco-select-view,.semi-select-selection,.t-input,.n-base-selection,.ivu-select-selection'
  const extraOptions=adapters.selectOptionSelector ? ','+adapters.selectOptionSelector : ''
  const extraPopups=adapters.selectPopupSelector ? ','+adapters.selectPopupSelector : ''
  const option='[role=option],option,[data-option],.option,[class$="-option"],[class*="dropdown__item"]'+extraOptions
  const list='[role=listbox],[data-listbox],.dropdown-menu,.options,[class*="select-dropdown"],[class*="option-list"],[class*="select-popup"],[class*="select-menu"]'+extraPopups
  const forbiddenBase='a,nav,aside,footer,dialog,[role=dialog],[role=menu],[role=option],[role=tab],[role=tree],[contenteditable],[inert],:disabled,[aria-disabled=true],[aria-readonly=true],[data-disabled=true],[formaction],[data-href],[href],[download],button:not([type=button]),[aria-haspopup]:not([aria-haspopup=listbox]):not([aria-haspopup=false])'
  const forbidden=forbiddenBase+',[aria-multiselectable=true]'
  const complex='[aria-autocomplete]:not([aria-autocomplete=none]),input[type=search],[aria-haspopup=tree],[aria-multiselectable=true],[role=tree],[role=grid]'
  const libComplex='[aria-haspopup=tree],[role=tree],[role=grid]'
  const risk=/提交|申请|删除|保存|授权|同意|隐私|支付|上传|下载|撤销|添加|新增|登录|确认|验证码|签署|submit|delete|upload|download|save|consent|confirm|checkout|payment|reset|remove|sign.in/i
  const isLibSelect=el=>el.matches(libSelect) && !el.matches(cascaderSel) && !el.closest(cascaderSel)
  const expanded=el=>el.matches('[aria-expanded=true],.ant-select-open,.arco-select-popup-visible,.semi-select-open') || !!el.querySelector('[aria-expanded=true]')
  const sources=el=>[el,...el.querySelectorAll('[aria-controls],[aria-owns]')]
  const ids=el=>[...new Set(sources(el).flatMap(n=>['aria-controls','aria-owns'].flatMap(k=>(n.getAttribute(k)||'').split(/\s+/).filter(Boolean))))]
  function visible(node) {
    if (!node.isConnected || node.closest('[hidden],[inert],[aria-hidden=true]')) return false
    const rects=[...node.getClientRects()]
    if (!rects.some(r=>r.width>0 && r.height>0)) return false
    return node.checkVisibility({checkVisibilityCSS:true,checkOpacity:true})
  }
  function clippedZero(node,stop) {
    for (let cur=node.parentElement;cur && cur!==stop && cur!==node.ownerDocument.body;cur=cur.parentElement) {
      const st=cur.ownerDocument.defaultView.getComputedStyle(cur)
      if (/hidden|clip/i.test(st.overflow+st.overflowY+st.overflowX) && (cur.clientHeight===0 || cur.clientWidth===0)) return true
    }
    return false
  }
  const modal=root=>[...root.querySelectorAll('dialog[open],[role=dialog],[role=alertdialog],[aria-modal=true]')].some(visible)
  function panels(root) {
    const candidates=new Set([...root.querySelectorAll(list)].filter(n=>visible(n) && !n.matches(option) && !n.matches('[class*="__item"],[class*="__wrap"],[class*="__list"]')))
    for(const n of root.querySelectorAll('[role=option],[data-option]'+extraOptions)) {
      if(!visible(n) || clippedZero(n) || n.closest(list+',select,datalist')) continue
      const parent=n.parentElement
      if(parent && !parent.matches('body,form,main,section')) candidates.add(parent)
    }
    // Use the innermost list, not a second copy from its floating wrapper.
    return [...candidates].filter(el=>![...candidates].some(n=>n!==el && el.contains(n)))
  }
  function triggerFor(el) {
    if (isLibSelect(el)) {
      const inner=el.querySelector(triggerSel)
      if (inner && visible(inner) && !inner.closest('a,button:not([type=button]),[data-action]')) return inner
    }
    return el
  }
  function fireClick(node) {
    const init={bubbles:true,cancelable:true,view:node.ownerDocument.defaultView}
    node.dispatchEvent(new MouseEvent('mousedown',init))
    if (!node.isConnected) return
    node.dispatchEvent(new MouseEvent('mouseup',init))
    if (node.isConnected) node.click()
  }
  function safe(el,field,meta) {
    const lib=isLibSelect(el)
    if (!visible(el) || !meta.enabled || !field.label || meta.review_only || meta.component==='cascader') return false
    if (lib) {
      if (!['combobox','search_select','multi_select'].includes(meta.component) ||
          el.closest(forbiddenBase+',.is-disabled,.ant-select-disabled,.arco-select-disabled,.semi-select-disabled,.t-is-disabled,.n-select--disabled') ||
          el.matches(libComplex) || el.querySelector(libComplex) ||
          el.querySelector('input[type=password],input[type=file],a,button:not([type=button]),textarea,select,[contenteditable]')) return false
    } else {
      if (meta.component!=='combobox' ||
          el.closest(forbidden) || el.matches(complex) || el.querySelector(complex) ||
          el.querySelector('input[type=password],input[type=file],a,button,textarea,select,[contenteditable]')) return false
    }
    const trigger=triggerFor(el)
    if (typeof trigger.click!=='function' || el.ownerDocument.defaultView.getComputedStyle(trigger).pointerEvents==='none') return false
    if (el.closest('[data-autosave]:not([data-autosave=false]),[data-auto-save]:not([data-auto-save=false]),[class*=upload i],[class*=delete i],[class*=remove i]')) return false
    if (risk.test(field.label) || [el,...el.querySelectorAll('[data-action],[data-command],[title],[aria-label]')].some(n=>
      ['data-action','data-command','aria-label','title','onclick','id'].some(k=>risk.test(n.getAttribute(k)||'')))) return false
    if (el.matches('button,[role=button]') && risk.test(el.textContent)) return false
    if (el.matches('input') && !el.readOnly && !el.matches('[role=combobox]')) return false
    if (el.matches('input') && !el.readOnly && el.getAttribute('autocomplete')==='one-time-code') return false
    if (lib) return true
    return el.matches('[role=combobox],[aria-haspopup=listbox]') ||
      !!el.querySelector('[role=combobox],[aria-haspopup=listbox]') ||
      ids(el).some(id=>el.getRootNode().getElementById(id)?.matches('[role=listbox]')) ||
      (el.matches('input[readonly]') && !!el.closest('form,[role=form]')) ||
      (el.matches('[role=button],button[type=button],[tabindex="0"]') && !!el.querySelector('[class*=chevron i],[class*=caret i],[class*=arrow i]'))
  }
  function resolve(el,root,before) {
    const lib=isLibSelect(el)
    const fresh=panels(root).filter(n=>!before.has(n))
    const refs=ids(el)
    const targets=refs.flatMap(id=>[...root.querySelectorAll('#'+CSS.escape(id))])
    let eligible=fresh.filter(n=>el.contains(n) || targets.some(t=>t===n || t.contains(n) || n.contains(t)))
    if (!eligible.length && fresh.length===1) {
      const unique=fresh[0]
      const sibling=unique.parentElement===el.parentElement && !el.parentElement?.matches('form,body,section')
      if (!refs.length && (expanded(el) || (sibling && unique.matches('[role=listbox]')))) eligible=fresh
      else if (lib && !targets.length && (unique.matches(list) || !!unique.querySelector(option))) eligible=fresh
    }
    if (eligible.length!==1 || targets.length>refs.length) return {fresh}
    const panel=eligible[0]
    if (panel.closest('nav,aside,footer,dialog,[role=dialog]')) return {fresh}
    if (lib) {
      if (panel.matches(libComplex) || panel.querySelector('[role=treeitem],a[href],button:not([type=button]),textarea,[contenteditable]')) return {fresh}
    } else {
      if (panel.matches(complex) || panel.querySelector('[role=treeitem],input,button,a,textarea,[contenteditable]')) return {fresh}
    }
    // Never borrow an explicitly owned list from another controller.
    for (const other of root.querySelectorAll('[aria-controls],[aria-owns]')) {
      if (other===el || el.contains(other) || other.contains(el) || panel.contains(other)) continue
      if (['aria-controls','aria-owns'].some(k=>(other.getAttribute(k)||'').split(/\s+/).some(id=>
        id && (id===panel.id || targets.some(t=>t.id===id && t.contains(panel)))))) return {fresh}
    }
    return {fresh,panel}
  }
  function findScroller(panel) {
    const candidates=[
      ...panel.querySelectorAll('.rc-virtual-list-holder,.el-scrollbar__wrap,.el-select-dropdown__wrap,.arco-virtual-list,.semi-select-option-list,.t-select__list,.n-vl,[role=listbox]'),
      panel,
    ]
    const seen=new Set()
    for (const node of candidates) {
      if (!node || seen.has(node) || !visible(node)) continue
      seen.add(node)
      if (node.clientHeight>0 && node.scrollHeight>node.clientHeight+2) {
        const oy=node.ownerDocument.defaultView.getComputedStyle(node).overflowY
        if (/auto|scroll|overlay/i.test(oy) || node.matches('.rc-virtual-list-holder,.el-scrollbar__wrap,[role=listbox]')) return node
      }
    }
    return null
  }
  const MAX_OPTIONS=250
  function readInto(panel,scan,labels,state) {
    const rows=panel.querySelectorAll(option)
    const items=rows.length?rows:panel.querySelectorAll(':scope > li')
    let added=0
    for (const n of items) {
      if (!visible(n) || clippedZero(n,panel) || n.closest(':disabled,[aria-disabled=true],.disabled,.is-disabled,.ant-select-item-option-disabled,[data-disabled=true]') ||
          n.querySelector(option) || n.closest('[role=group][aria-disabled=true]')) continue
      const setSize=Number(n.getAttribute('aria-setsize'))
      if (setSize>state.maxSetSize) state.maxSetSize=setSize
      const label=(n.getAttribute('aria-label') || scan.text(n) || '').trim().replace(/\s+/g,' ')
      if (!label || label.length>160 || scan.isPrivate(label) || /^(?:请选择|加载中|暂无数据|无数据|loading|no results)[….\s]*$/i.test(label)) continue
      if (labels.has(label)) continue
      if (labels.size>=MAX_OPTIONS) {state.overCap=true;break}
      labels.add(label)
      added++
    }
    return added
  }
  async function collectAll(panel,scan,live,samePage,isChanged,isModal) {
    const labels=new Set()
    const state={overCap:false,maxSetSize:0,truncated:false}
    readInto(panel,scan,labels,state)
    const scroller=findScroller(panel)
    if (scroller && !state.overCap && live() && samePage() && !isChanged() && !isModal()) {
      const initialTop=scroller.scrollTop
      const scrollDeadline=Date.now()+2600
      let steps=0, bottomHits=0
      try {
        while (steps<65 && Date.now()<scrollDeadline && live() && samePage() && !isChanged() && !isModal() && !state.overCap && scroller.isConnected) {
          const atBottom=scroller.scrollTop+scroller.clientHeight>=scroller.scrollHeight-2
          if (atBottom) {
            bottomHits++
            if (bottomHits>=2) break
            await sleep(45)
            readInto(panel,scan,labels,state)
            continue
          }
          bottomHits=0
          const prevTop=scroller.scrollTop
          const step=Math.max(48,Math.floor(scroller.clientHeight*0.9))
          scroller.scrollTop=Math.min(scroller.scrollHeight,prevTop+step)
          scroller.dispatchEvent(new Event('scroll'))
          steps++
          await sleep(30)
          if (!live() || !samePage() || isChanged() || isModal() || !scroller.isConnected) break
          readInto(panel,scan,labels,state)
          if (scroller.scrollTop<=prevTop && scroller.scrollTop+scroller.clientHeight<scroller.scrollHeight-2) {
            state.truncated=true
            break
          }
        }
        if (!state.overCap && scroller.isConnected && scroller.scrollTop+scroller.clientHeight<scroller.scrollHeight-2) {
          state.truncated=true
        }
      } finally {
        if (scroller.isConnected) scroller.scrollTop=initialTop
      }
    }
    const panelOverflow=panel.ownerDocument.defaultView.getComputedStyle(panel).overflowY
    const partial=state.overCap || state.truncated || (state.maxSetSize>labels.size) ||
      (!scroller && /auto|scroll|hidden|clip/i.test(panelOverflow) && panel.scrollHeight>panel.clientHeight+2)
    const status=state.overCap
      ? '选项超过 250 项（仅预览前 250 项），填写时实时检索'
      : partial ? '仅读取当前可见选项' : '已读取展开列表'
    return {options:[...labels],partial,overCap:state.overCap,complete:!partial && labels.size>0 && labels.size<=MAX_OPTIONS,status}
  }
  async function inspect(el,scan,live) {
    const root=el.getRootNode(), before=new Set(panels(root))
    const trigger=triggerFor(el)
    let changed=false, answer={options:[],status:'未发现可读取的选项',complete:false}, closed=true
    const guard=()=>{changed=true}
    const doc=el.ownerDocument
    const url=doc.URL
    const samePage=()=>el.isConnected && doc.URL===url && el.getRootNode()===root
    for(const name of ['input','change']) root.addEventListener(name,guard,true)
    try {
      fireClick(trigger)
      const end=Date.now()+1650
      let signature, quiet=0, readyPanel=null
      while(live() && samePage() && !changed && Date.now()<end && !modal(root)) {
        await sleep(55)
        const {fresh,panel}=resolve(el,root,before)
        if (!panel || panel.closest('[aria-busy=true]')) {
          signature=null
          readyPanel=null
          answer={options:[],status:fresh.length?'无法确认选项归属':'未发现可读取的选项',complete:false}
          if (fresh.length>1 && !ids(el).length) break
          continue
        }
        const preview=new Set(), previewState={overCap:false,maxSetSize:0,truncated:false}
        readInto(panel,scan,preview,previewState)
        const current=JSON.stringify([...preview])
        if (current!==signature) {signature=current;quiet=Date.now()}
        if (preview.size && Date.now()-quiet>=230) {
          readyPanel=panel
          break
        }
      }
      if (readyPanel && live() && samePage() && !changed && !modal(root)) {
        answer=await collectAll(readyPanel,scan,live,samePage,()=>changed,()=>modal(root))
      }
    } finally {
      try {
        const open=()=>samePage() && (expanded(el) || panels(root).some(n=>!before.has(n)))
        if (open() && !modal(root) && !changed) {
          const esc=()=>new KeyboardEvent('keydown',{key:'Escape',code:'Escape',bubbles:true,cancelable:true,composed:true})
          if (doc.activeElement && (el.contains(doc.activeElement) || doc.activeElement===el)) doc.activeElement.dispatchEvent(esc())
          el.dispatchEvent(esc())
          await sleep(110)
          if (live() && !changed && open() && (expanded(el) || isLibSelect(el)) && !modal(root) && resolve(el,root,before).panel) {
            fireClick(trigger)
            await sleep(140)
          }
          if (live() && !changed && open() && !modal(root)) {
            if (doc.activeElement && (el.contains(doc.activeElement) || doc.activeElement===el)) doc.activeElement.blur?.()
            await sleep(80)
          }
          if (live() && !changed && open() && !modal(root) && doc.body) {
            const init={bubbles:true,cancelable:true,view:doc.defaultView}
            doc.body.dispatchEvent(new MouseEvent('mousedown',init))
            doc.body.dispatchEvent(new MouseEvent('mouseup',init))
            doc.body.dispatchEvent(new MouseEvent('click',init))
            await sleep(120)
          }
        }
        closed=!open() && samePage() && !modal(root)
      } finally {
        for(const name of ['input','change']) root.removeEventListener(name,guard,true)
      }
    }
    if (changed) return {status:'检测到输入变化，请手动核对',options:[],complete:false,stop:true}
    if (!samePage() || modal(root)) return {...answer,complete:false,stop:true}
    return {...answer,unclosed:!closed,stop:false}
  }
  function overlaps(a,b) {
    const r1=a.getBoundingClientRect(), r2=b.getBoundingClientRect()
    return r1.width>0 && r1.height>0 && r2.width>0 && r2.height>0 &&
      r1.left<r2.right && r1.right>r2.left && r1.top<r2.bottom && r1.bottom>r2.top
  }
  globalThis.applyMateExploreMenus=async ({snapshot,live,task,warnings})=>{
    globalThis.applyMateDropdownResults=new WeakMap()
    const results=globalThis.applyMateDropdownResults
    const ctx=snapshot()
    if(ctx.modal) return
    const {scan}=ctx
    const map=scan.readMap()
    const referenced=new Map()
    for (const [i,n] of scan.anchors.entries()) {
      if (scan.result.fields[i].type!=='combobox') continue
      const root=n.getRootNode()
      if (!referenced.has(root)) referenced.set(root,new Map())
      const counts=referenced.get(root)
      for (const id of ids(n)) counts.set(id,(counts.get(id)||0)+1)
    }
    const start=Date.now()
    const stuck=new Set()
    const unclosedPopups=new Set()
    const pushWarn=msg=>{if(!warnings.includes(msg)) warnings.push(msg)}
    for(const [i,field] of scan.result.fields.entries()) {
      if(!live()) return
      if (!['select','combobox','listbox'].includes(field.type)) continue
      const el=scan.anchors[i],meta=map.field_catalog[i],owner=ctx.owner(el)?.box
      const record=data=>results.set(el,{type:field.type,group:field.group,label:field.label,owner,...data})
      if (field.type==='combobox' && ids(el).some(id=>(referenced.get(el.getRootNode())?.get(id)||0)>1)) {
        record({options:[],complete:false,status:'多个字段共用列表，无法确认归属'})
        continue
      }
      const fixed=field.options.map(o=>o.label)
      if (fixed.length || field.type!=='combobox') {
        record({options:fixed,complete:fixed.length>0 && fixed.length<=MAX_OPTIONS,status:fixed.length?'已读取页面选项':'未加载选项'})
        continue
      }
      if (scan.anchors.some(n=>n!==el && !stuck.has(n) && n.isConnected && n.matches('[role=combobox],[aria-haspopup=listbox]') && expanded(n)) ||
          [...unclosedPopups].some(p=>p.isConnected && visible(p) && overlaps(p,el))) {
        record({options:[],complete:false,status:'其他下拉框已打开，未操作'})
        continue
      }
      if (!await task.check('正在读取选项 · '+(field.label||'未知字段')) || !live()) return
      if (!el.isConnected || !safe(el,field,meta) || expanded(el) || modal(el.getRootNode()) ||
          ids(el).some(id=>{const target=el.getRootNode().getElementById(id);return target && visible(target)})) {
        record({options:[],complete:false,status:'已跳过，需手动核对'})
        continue
      }
      if (Date.now()-start>45000) {pushWarn('选项探索达到时限，剩余字段请手动核对。');break}
      // A prior menu may have rerendered or repurposed this row. Recheck before acting.
      const now=globalThis.applyMateInspect()
      const j=now.anchors.indexOf(el), current=now.result.fields[j]
      if(!current || current.type!==field.type || current.label!==field.label || current.group!==field.group ||
         ctx.owner(el)?.box!==owner || !live()) continue
      const beforePanels=new Set(panels(el.getRootNode()))
      const answer=await inspect(el,scan,live)
      record(answer)
      if (answer.stop) {pushWarn('下拉框未能安全收起或检测到输入变化，已停止后续探索，请手动核对。');break}
      if (answer.unclosed) {
        stuck.add(el)
        for (const p of panels(el.getRootNode())) if (!beforePanels.has(p)) unclosedPopups.add(p)
        pushWarn('部分下拉框未能安全收起，请手动核对。')
      }
    }
  }
})()
