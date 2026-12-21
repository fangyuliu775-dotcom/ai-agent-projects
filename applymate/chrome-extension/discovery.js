// Stage 1: an explicit, document-scoped structure survey. No resume, model or answer access.
;(() => {
  const tools = globalThis.applyMateDiscoveryTools
  const task = globalThis.applyMateTask
  const url = location.href
  const live = () => task.live() && location.href === url
  const canonical = globalThis.applyMateModuleName
  const boundary = '.send_list > li.send_box,section,fieldset,details,[role=tabpanel],[data-section],.form-section,.resume-form-group,[class*=module i],form > div'
  const field = 'input:not([type=hidden]),textarea,select,[role=combobox],[role=radio],[role=checkbox],[contenteditable=true]'
  const risky = /删除|撤回|移除|保存|提交|下一步|申请|上传|下载|授权|签署|隐私|同意|支付|确认|取消|清空|投递|登录|注册|发送|发布|绑定|delete|save|remove|submit|apply|upload|agree|sign|send|reset|checkout|withdraw|next|cancel/i
  const {evidence,addLabel}=globalThis.applyMateEntrances
  const restricted=/简历附件|附件简历|照片|头像|文件|账号绑定|银行卡|联系人授权|协议|声明|承诺|条款|授权|隐私|验证|签名|推荐码|简历解析|导入|登录|账户|申请信息|基本信息|attachments?|consent|signature|payment|password|privacy/i
  const excluded = `${tools.rowSelector},a,nav,[role=link],[role=menu],[role=dialog],dialog,[role=option],label,[contenteditable],[role=combobox],[role=listbox],[role=switch],[role=checkbox],[role=radio],[aria-haspopup],:disabled,[aria-disabled=true],[formaction],[formtarget],[href],[data-href],[download],button[type=submit],button[type=reset],.is-disabled,.form-item,.ant-form-item,[class*=upload i],[class*=delete i],[class*=remove i],[class*=attach i]`
  const titleOf = (value, scan) => {
    const s = value?.trim().replace(/^[*＊\s]+|[：:*＊\s]+$/g,'').replace(/\s*[（(]\d+[）)]$/,'').replace(/^(?:展开|显示)\s*/, '')
    if (!s || s.length > 28 || (!canonical(s) && scan.isPrivate(s)) || /^(?:更多|添加|新增|收起|更多信息|更多内容|填写|编辑|展开更多)$/.test(s)) return
    return canonical(s) || (/^[\p{L}][\p{L} ·、&/（）()-]*$/u.test(s) && !risky.test(s) ? s : undefined)
  }
  const namesOf = el => [el.getAttribute('aria-label'), el.title, el.textContent].map(s => s?.trim()).filter(Boolean)
  // A form component namespace is not a command. Strip only the namespace,
  // keeping other classes and suffixes such as "submit" or "apply-now" intact.
  function riskyStyle(node, explicitAdd) {
    const classes = node.getAttribute('class') || ''
    if (!risky.test(classes)) return false
    if (classes === 'send_content' && node.matches('.send_list > li.send_box > div')) return false
    if (!explicitAdd) return true
    return [...node.classList].some(name => {
      const tokens = name.replace(/([a-z\d])([A-Z])/g, '$1-$2').replace(/_/g, '-')
      const formStyle = /^apply-form-(?:array|list|row|item|card|add|module|section|group)(?:-|$)/i.test(tokens)
      return risky.test(formStyle ? name.slice('apply'.length) : name)
    })
  }
  function safe(el, scan, sectionTitle) {
    if (!scan.visible(el) || typeof el.click !== 'function' || el.closest(excluded) ||
        el.parentElement?.closest('button,[role=button],summary') ||
        el.querySelector(`${field},a,button,[role=button],[contenteditable]`)) return false
    if (el.matches('button') && el.type!=='button' && (el.form || el.hasAttribute('type') || el.hasAttribute('form'))) return false
    // A plus inside a delete/upload wrapper, or a deceptive inner icon, must veto the whole action.
    const names = namesOf(el)
    const explicitAdd = sectionTitle && el.matches('button[type=button]') &&
      names.some(n => !/^[+＋]$/.test(n)) &&
      names.every(n => addLabel(n, sectionTitle, s => titleOf(s, scan)))
    const clues=['data-action','data-command','data-testid','data-icon','aria-label','title','id','href','xlink:href']
    const dangerous=node=>clues.some(k=>risky.test(node.getAttribute(k) || '')) ||
      riskyStyle(node, explicitAdd)
    if (dangerous(el) || [...el.querySelectorAll('*')].some(dangerous)) return false
    for(let p=el.parentElement;p && !p.matches(boundary+',form,body');p=p.parentElement) if(dangerous(p)) return false
    return !names.some(name => name.length > 36 || risky.test(name) || (!canonical(name) && scan.isPrivate(name)))
  }
  const parent = el => el.parentElement || el.getRootNode().host || el.ownerDocument?.defaultView?.frameElement
  function nearest(el, map) {
    for (let p=el; p; p=parent(p)) if (map.has(p)) return p
  }
  function fingerprint(el) {
    const parts=[]
    for (let p=el;p;p=parent(p)) {
      let i=0
      for (let sibling=p.previousElementSibling;sibling;sibling=sibling.previousElementSibling) i++
      parts.push(`${p.localName}:${i}`)
    }
    return parts.join('/')
  }
  // Hints are only used to veto a structural click, never returned or sent to the panel.
  function autosave(root) {
    const policy = /自动保存|实时保存|即时保存|自动提交|立即生效|自动同步|auto[- ]?sav|saved automatically/i
    if (root.closest('[data-autosave]:not([data-autosave=false]),[data-auto-save]:not([data-auto-save=false])')) return true
    const area = root.closest('form') || root.getRootNode()
    return [...area.querySelectorAll('p,small,span,div,label,[role=status]')].some(n =>
      (!n.closest(boundary) || root.contains(n) || n.closest(boundary)?.contains(root)) &&
      !n.childElementCount && !n.closest('textarea,select,[contenteditable],output') && policy.test(n.textContent))
  }
  // Infer a local disclosure only for a single adjacent, hidden panel of inputs.
  // Never switch a conditional branch or reveal controls by modifying their styles.
  function adjacentPanel(el,root,scan) {
    if (!root || !root.contains(el) || el.hasAttribute('aria-controls')) return
    const controls=[...root.querySelectorAll(field)]
    if (!controls.length || controls.some(n=>scan.visible(n) || n.matches(':disabled,[type=file],[type=password],[type=checkbox],[type=radio]'))) return
    for (let child=el;child && child!==root;child=child.parentElement) {
      const box=child.nextElementSibling
      if (box && !scan.visible(box) && box.matches('div,section,fieldset,[role=region]') &&
          !box.matches('[role=dialog],[role=menu],[role=listbox],[inert],[data-condition]') &&
          controls.every(n=>box.contains(n))) return box
    }
  }
  const formContext='form,[role=form],.resume-form-group,.form-section,[data-section],[class*=resume i]'
  function catalog(scan) {
    const roots = new Map(scan.moduleRoots), actions=[], pending=new Map(), tabs=new Set(), anchors=new Map()
    const pointers = new Map()
    const outsideHeading=`nav,${tools.rowSelector},[role=dialog],[contenteditable],label,[role=option]`
    const put = (root,title,anchor=root) => {
      if (!root || !title || root.matches('html,body,form')) return
      roots.set(root,title)
      if (!anchors.has(title) || !scan.visible(anchors.get(title))) anchors.set(title,anchor)
    }
    for (const [root,title] of roots) {
      put(root,title)
      if (root.matches('.send_list > li.send_box.hide_box')) pending.set(title,'该栏处于无经历状态，请自行核对。')
    }
    for (const scope of scan.scopes) {
      const links=evidence(scope,scan.visible)
      pointers.set(scope,links)
      for(const el of links.keys()) {
        const box=nearest(el,roots) || el.closest(boundary)
        if (!box || roots.has(box)) continue
        const head=box.querySelector(tools.titleSelector) || box.firstElementChild
        if (!head || head===el || head.closest(outsideHeading) || !scan.visible(head)) continue
        // Only read heading nodes, never an arbitrary row or a field's value.
        const nodes=[head,head.firstElementChild,head.firstElementChild?.firstElementChild]
        const name=nodes.filter(n=>n && n!==el && !n.matches('button,a,label,input,textarea,select,[contenteditable]') && !n.querySelector(field))
          .map(n=>titleOf(scan.text(n),scan)).find(t=>t && (canonical(t) || head.matches(tools.titleSelector)))
        if (name) put(box,name,head)
      }
      for (const h of scope.querySelectorAll(tools.titleSelector)) {
        if (!scan.visible(h) || h.closest(`nav,${tools.rowSelector},[role=dialog],[contenteditable],label,[role=option]`)) continue
        const title = titleOf(scan.text(h),scan)
        const root = h.closest(boundary) || h.parentElement
        if (!title || !root || roots.has(root) || !root.querySelector(`${field},${tools.buttons}`)) continue
        if (root.matches('fieldset') && !canonical(title) && root.querySelector('[type=radio],[type=checkbox]')) continue
        if (!canonical(title) && !h.matches('summary,h2,h3,h4,h5,legend,[role=heading],.section-title,.module-title')) continue
        if (h.closest(boundary) && h.parentElement!==root && h.parentElement!==root.firstElementChild && !h.matches('summary')) continue
        put(root,title,h)
      }
      for (const el of scope.querySelectorAll('[role=tab][aria-controls]')) {
        if (!scan.visible(el) || !el.closest('[role=tablist]')) continue
        const title=titleOf(el.getAttribute('aria-label') || el.textContent,scan)
        const box=scope.getElementById(el.getAttribute('aria-controls'))
        if (!title || !box?.matches('[role=tabpanel]') || (!canonical(title) && !box.querySelector(field) && !el.closest('form'))) continue
        put(box,title,el)
        tabs.add(box)
        if (el.matches('[aria-selected=true]')) continue
        if (safe(el,scan) && el.matches('[aria-selected=false]') && el.closest('form')===box.closest('form'))
          actions.push({kind:'tab',el,root:box,title})
        else pending.set(title,'标签页入口不明确，请手动切换。')
      }
    }
    for (const scope of scan.scopes) {
      const candidates = tools.candidates(scope,roots)
      const links=pointers.get(scope)
      for(const el of links.keys()) candidates.add(el)
      for (const el of scope.querySelectorAll('[aria-expanded=false],.collapse-header,[class*=collapseHeader i]')) candidates.add(el)
      for (const el of candidates) {
        if (!scan.visible(el) || el.matches('[role=tab],input,textarea,select,[role=combobox],[aria-expanded=true]') || el.closest('[role=combobox],[role=listbox]')) continue
        const details=el.matches('summary') && el.parentElement.matches('details:not([open])')
        if (el.matches('summary') && !details) continue
        let root=nearest(el,roots)
        const explicit=scope.getElementById(el.getAttribute('aria-controls') || '')
        const icon=links.get(el) || el.matches('.collapse-header,[class*=collapseHeader i],[aria-expanded=false]')
        const inferred=icon && !explicit && adjacentPanel(el,root,scan)
        const controlled=explicit || inferred
        const names=namesOf(el)
        const label=names[0] || ''
        const campus=root?.matches('.send_list > li.send_box')
        if (campus) {
          const title=roots.get(root)
          if (root.matches('.hide_box')) continue
          if (title==='教育经历' && label==='更多') {
            const panel=el.parentElement.nextElementSibling
            if (el.matches('button[type=button]') && el.querySelector('.el-icon-arrow-down') &&
                el.parentElement.matches('.experience_box .info_box') && panel?.matches('.education_more') &&
                !scan.visible(panel) && panel.querySelector('.info_box .subtitle') && panel.querySelector(field) &&
                names.every(n=>n==='更多') && !autosave(root) && safe(el,scan)) {
              actions.push({kind:'open',el,root:panel,title,once:true})
            }
            continue
          }
          if (!globalThis.applyMateCampusAdd(el,title)) continue
        }
        const disclosure=controlled && !scan.visible(controlled) && controlled.querySelector(`${field},button,[role=button]`)
        const expandable=details || el.matches('[aria-expanded=false]') || disclosure || /^(?:展开|显示|查看更多|show more|expand)/i.test(label)
        if (expandable) {
          const title=(details && titleOf(label,scan)) || roots.get(root) || titleOf(label,scan)
          const box=(details && el.parentElement) || controlled || root || el.closest(boundary)
          if (!title || !box || box.matches('[role=listbox],[role=menu],[role=dialog]')) continue
          if (!box.querySelector(`${field},button,[role=button]`) && !box.closest('form') && !canonical(title)) continue
          put(box,title,el)
          const iconOpen=!!(icon && (disclosure || el.matches('[aria-expanded=false]')))
          if (inferred && (!root.closest(formContext) && !canonical(title) || autosave(root))) {
            pending.set(title,'无法确认是本地展开操作，未点击。');continue
          }
          if (!safe(el,scan) || (!names.length && !iconOpen) || !names.every(s=> (iconOpen && /^[+＋]$/.test(s)) || /^(?:展开|显示|查看更多|show more|expand)(?:更多|更多信息|更多内容|内容)?$/i.test(s) || titleOf(s,scan)===title)) {
            pending.set(title,'展开入口含义不明确，请手动展开。'); continue
          }
          actions.push({kind:'open',el,root:box,title,once:!!links.get(el) || !!inferred})
          continue
        }
        if (!safe(el,scan,roots.get(root))) {
          const title=roots.get(root)
          if(title && (links.has(el) || /^[+＋]|^(添加|新增)/.test(label)) && !root.querySelector(field)) {
            pending.set(title,el.matches(':disabled,[aria-disabled=true]')?'添加入口已禁用。':'入口含提交、删除或其他风险标记，未点击。')
          }
          continue
        }
        const known=tools.action(el)
        root = root || known?.root
        const title=roots.get(root) || (known && tools.sectionLabel(known.section))
        if (!root || !title || restricted.test(title) || risky.test(title)) continue
        if (!canonical(title) && !root.closest(formContext) && !root.matches('[role=tabpanel]')) continue
        const generic=campus || (names.length ? names.every(n=>addLabel(n,title,s=>titleOf(s,scan))) : links.get(el))
        if (!(known && !known.expand && tools.sectionLabel(known.section)===title) && !generic) continue
        if (el.closest('[data-field],.form-row,.el-form-item,.arco-form-item')) continue
        if (actions.some(a=>a.kind==='add' && (a.el.contains(el) || el.contains(a.el)))) continue
        put(root,title)
        actions.push({kind:'add',el,root,title})
      }
    }
    return {roots,actions,pending,tabs,anchors}
  }
  // A snapshot is a description, never a reusable DOM address. Repeated labels keep their ordinal.
  function frame(scan, view) {
    const seen=new Map()
    return scan.result.fields.map((f,i)=>{
      const box=nearest(scan.anchors[i],view.roots)
      const title=view.roots.get(box) || f.group?.replace(/ \d+$/,'') || '其他字段'
      const group=f.group?.startsWith(title+' ') ? f.group : title
      const base=JSON.stringify([group,f.label,f.type,f.name || null])
      const n=(seen.get(base)||0)+1
      seen.set(base,n)
      return {key:base+':'+n,title,field:{...f,group}}
    })
  }
  function blank(root) {
    if (root.matches('.send_list > li.send_box')) {
      // Ignore only the outer '无经历' checkbox. Preserve existing rows even if read-only.
      root=root.querySelector(':scope > .send_content')
      if (!root || root.querySelector('.experience_title,.info_list,.el-dropdown')) return false
    }
    return !root.querySelector(`${field},${tools.rowSelector},.resume-item-preview,.experience-card,article,[class*=collapsed i],details:not([open]),[aria-expanded=false],iframe`)
  }
  const attempted = globalThis.applyMateSurveyAttempts ??= new WeakSet()
  const survey = async (only, previous) => {
    const history=new Map(), problems=new Map(), labels=new Set(), visited=new Set(), created=new Set(), opened=new Set()
    const clicked=new Set(), counts=new Map(), warnings=new Set(), started=Date.now()
    let step=0, current=[], stopped=false
    const listen = () => {
      const scan=globalThis.applyMateInspect(), view=catalog(scan)
      current=frame(scan,view)
      for(const title of view.roots.values()) labels.add(title)
      for(const entry of current) {
        labels.add(entry.title)
        history.set(entry.key,entry)
      }
      return {scan,view}
    }
    if (only && previous?.url===url) {
      for(const [key,entry] of previous.history) if(entry.title!==only) history.set(key,entry)
      for(const title of previous.labels) if(title!==only) labels.add(title)
      for(const [name,why] of previous.problems) if(name!==only) problems.set(name,why)
    }
    listen()
    const initial=current.length
    const initialTitles=new Set(current.map(e=>e.title))
    const seenPanels=new Set()
    const scrolled=new Set()
    const positions=new Map()
    function canAdd(a,view) {
      if ([...history.values()].some(e=>e.title===a.title)) return false
      if (!blank(a.root)) {
        problems.set(a.title,'已有记录或折叠字段，已避免重复新增。');return false
      }
      const choices=view.actions.filter(b=>b.kind==='add' && b.title===a.title)
      if (choices.length!==1 || [...view.roots].some(([box,name])=>name===a.title && box!==a.root && !box.contains(a.root) && !a.root.contains(box))) {
        problems.set(a.title,'有多个添加入口，无法确认应在哪一处新增。');return false
      }
      if (autosave(a.root)) {problems.set(a.title,'检测到自动保存提示，未点击添加。');return false}
      if (attempted.has(a.root) || clicked.has(a.title)) {problems.set(a.title,'已尝试添加，未发现字段。请手动检查。');return false}
      return true
    }
    function nextAction(view) {
      for(const root of view.roots.keys()) if(root.matches('details[open]')) seenPanels.add(root)
      for(const tab of view.tabs) if (!tab.hidden && tab.getClientRects().length && !tab.closest('[aria-hidden=true]')) seenPanels.add(tab)
      for(const kind of ['open','add','tab']) for(const a of view.actions) {
        if (a.kind!==kind || (only && a.title!==only)) continue
        const key=`${kind}:${a.title}:${fingerprint(a.el)}`
        if (kind==='tab' && seenPanels.has(a.root)) continue
        if (kind==='open' && a.el.matches('summary') && seenPanels.has(a.root)) continue
        if ((counts.get(key)||0)>=(kind==='open' && !a.once?2:1) || visited.has(key)) continue
        if (kind==='open' && a.once && view.actions.filter(b=>b.kind==='open' && b.title===a.title && b.root===a.root).length>1) {
          problems.set(a.title,'同一栏有多个展开入口，无法确认具体操作。');continue
        }
        if (kind==='add' && !canAdd(a,view)) continue
        return {...a,key}
      }
    }
    function scrollStep(scan) {
      if (only) return
      for(const scope of scan.scopes) {
        const boxes=[scope.scrollingElement,...scope.querySelectorAll('main,form,[role=main],[class*=scroll i]')]
        for(const box of boxes) {
          if (!box || !box.clientHeight || box.scrollHeight<=box.clientHeight+20 || !box.querySelector(`section,form,${field}`) && !box.closest('section,form,fieldset') || box.closest('[role=listbox]')) continue
          if (!positions.has(box) && positions.size>=6) {warnings.add('超过滚动区域检查上限，请手动检查剩余区域。');continue}
          if (!positions.has(box)) positions.set(box,box.scrollTop)
          const end=box.scrollHeight-box.clientHeight
          const n=Math.min(10,Math.ceil(end/(box.clientHeight*0.85)))
          if(end>box.clientHeight*10) warnings.add('页面过长，已分段检查，请核对滚动加载区域。')
          for(let i=0;i<=n;i++) {
            const key=`${fingerprint(box)}:${i}`
            if (scrolled.has(key)) continue
            scrolled.add(key)
            const top=end*i/n
            if (Math.abs(top-box.scrollTop)>2) return {box,top,i,n}
          }
        }
      }
    }
    try {
      while(live() && step<48 && Date.now()-started<45000) {
        if (!await task.check(`复查第 ${step+1} 步 · ${labels.size} 个栏目 · ${history.size} 项`)) break
        const {scan,view}=listen()
        if (tools.dialog(scan.scopes)) {warnings.add('当前有弹窗，请手动处理后重新识别。');break}
        const a=nextAction(view)
        if (!a) {
          const move=scrollStep(scan)
          if (!move) break
          if (!await task.check(`检查滚动加载 · ${move.i}/${move.n} · 已发现 ${history.size} 项`) || !live()) break
          step++
          await tools.change(scan.scopes,()=>move.box.scrollTo({top:move.top,behavior:'instant'}),()=>false,230)
          continue
        }
        const {kind,title,key,el,root}=a
        const label={open:'展开',tab:'查看',add:'创建首个空栏：'}[kind]
        if (!await task.check(`第 ${++step} 步 · ${label}${title} · 已发现 ${history.size} 项`) || !live()) break
        const fresh=globalThis.applyMateInspect(), checked=catalog(fresh)
        if (tools.dialog(fresh.scopes) || !checked.actions.some(b=>b.el===el && b.root===root && b.title===title && b.kind===kind) ||
            (kind==='add' && !canAdd(a,checked))) continue
        counts.set(key,(counts.get(key)||0)+1)
        if(kind==='add') {attempted.add(root);clicked.add(title)}
        const before=new Set(current.map(e=>e.key))
        const beforeActions=new Set(view.actions.map(b=>b.el))
        const ok=await tools.change(fresh.scopes,()=>el.click(),()=>{
          const {scan:after,view:v}=listen()
          if (tools.dialog(after.scopes)) return true
          return current.some(e=>!before.has(e.key) && (e.title===title || kind!=='add')) ||
            (kind!=='add' && v.actions.some(b=>!beforeActions.has(b.el) && b.kind!=='tab'))
        },kind==='add'?2400:1500)
        if (!live()) break
        const after=listen()
        if (tools.dialog(after.scan.scopes)) {problems.set(title,'出现弹窗，未确认或保存。');warnings.add('请手动处理弹窗后重新识别。');break}
        if (ok || el.matches('[aria-expanded=true]') || (el.matches('summary') && root.open)) visited.add(key)
        if (kind==='add' && current.some(e=>e.title===title)) created.add(title)
        if (kind!=='add' && ok) opened.add(title)
        if (!ok && (kind!=='open' || a.once || counts.get(key)>=2 || visited.has(key)))
          problems.set(title,kind==='add'?'已点击添加，但未确认出现新字段；为避免重复，已停止新增。':'已点击展开，未确认出现新字段，请检查页面状态。')
      }
      if(step>=48 || Date.now()-started>=45000) warnings.add('达到探索上限，可能仍有未展开的栏目。')
      stopped=!live()
    } finally {
      for(const [box,top] of positions) if(box.isConnected) box.scrollTo({top,behavior:'instant'})
    }
    if(stopped) return {stopped:true}
    await tools.change([document],()=>{},()=>false,220)
    if(!live() || !await task.check('正在核对栏目与字段快照…')) return {stopped:true}
    const {scan,view}=listen()
    for(const [title,msg] of view.pending) if(!problems.has(title)) problems.set(title,msg)
    for(const scope of scan.scopes) {
      for(const el of scope.querySelectorAll(field)) {
        if (scan.omitted.has(el) || el.closest('.send_list > li.send_box .dep_content') || scan.visible(el) || el.matches(':disabled,[readonly],[type=file],[type=password],[type=button],[type=submit]') || el.closest('[role=listbox],[role=combobox],.ant-select,.semi-select')) continue
        const tab=el.closest('[role=tabpanel]')
        if (tab && seenPanels.has(tab) && !scan.visible(tab)) continue
        const title=view.roots.get(nearest(el,view.roots))
        if (seenPanels.has(el.closest('details:not([open])'))) continue
        if (title) problems.set(title,'仍有隐藏或条件字段，请在官网按实际情况展开后重扫。')
        else warnings.add('仍有隐藏或条件字段，请手动展开后重扫。')
      }
    }
    const keys=new Set(current.map(e=>e.key))
    const snapshots=[]
    for(const [key,{field:f,title}] of history) {
      if (!f.label) problems.set(title,'存在未识别名称的字段，请核对。')
      if(keys.has(key)) continue
      const {locator,trigger_locator,...meta}=f
      snapshots.push({...meta,options:f.options.map(o=>({label:o.label})),field_key:`snapshot_${snapshots.length+1}`})
    }
    for(const name of labels) {
      if (![...history.values()].some(e=>e.title===name) && !problems.has(name)) problems.set(name,'未发现可用字段或安全入口，请手动检查。')
    }
    const sectionType = globalThis.applyMateSectionType
    const sectionEntries = title => current.filter(entry => entry.title === title).map(entry => entry.field)
    const sectionInstances = fields => {
      const indexes = new Set()
      for (const field of fields) {
        const match = field.group?.match(/ (\d+)$/)
        indexes.add(match ? Number(match[1]) : 1)
      }
      return indexes.size || 0
    }
    const safeActionLabel = action => {
      const value = action?.el?.getAttribute('aria-label') || action?.el?.getAttribute('title') ||
        (action?.el?.childElementCount ? '' : action?.el?.textContent) || ''
      return value.trim().replace(/\s+/g, ' ').slice(0, 80) || null
    }
    const modules=[...labels].map(title=>{
      const reason=problems.get(title)
      const state=reason?'待处理':!current.some(e=>e.title===title)?'仅快照':created.has(title)?'已建空栏':opened.has(title)?'已展开':initialTitles.has(title)?'已识别':'新增字段'
      const fields=sectionEntries(title)
      const actions=view.actions.filter(action=>action.kind==='add' && action.title===title)
      const instanceCount=sectionInstances(fields) || (created.has(title) ? 1 : 0)
      const repeatable=actions.length>0 || instanceCount>1
      const requiredFields=fields.filter(field=>field.required).map(field=>field.label).filter(Boolean)
      const confidence=fields.length
        ? Math.round((fields.reduce((sum,field)=>sum+(field.confidence || 0),0)/fields.length)*100)/100
        : canonical(title) ? 0.9 : 0.7
      return {
        title, reason, state,
        section_type: sectionType(title),
        section_title: scan.campusNames.get(title) || title,
        add_button: {
          present: actions.length>0,
          count: actions.length,
          safe: actions.length===1,
          label: actions.length===1 ? safeActionLabel(actions[0]) : null,
        },
        fields: fields.map(field=>({
          field_id: field.field_key,
          field_label: field.label,
          field_type: field.type,
          required: field.required,
          section_type: sectionType(title),
          section_instance_index: Number(field.group?.match(/ (\d+)$/)?.[1] || 1),
          source: field.label_source,
          confidence: field.confidence,
          visibility: 'visible',
          enabled: true,
        })),
        field_labels: fields.map(field=>field.label).filter(Boolean),
        required_fields: [...new Set(requiredFields)],
        repeatable,
        current_instance_count: instanceCount,
        maximum_exploration_count: repeatable ? 10 : 1,
        confidence,
        exploration_status: reason ? 'pending' : state==='仅快照' ? 'snapshot' : state==='已建空栏' ? 'created' : 'explored',
      }
    })
    const result=globalThis.applyMateBindScan()
    result.fields=current.map(e=>e.field)
    result.warnings=result.warnings.filter(w=>!w.startsWith('仍有隐藏或条件字段'))
    const partial=!!(problems.size || warnings.size || result.warnings.some(w=>!/部分下拉框按需加载/.test(w)))
    for(const w of warnings) if (!result.warnings.includes(w)) result.warnings.push(w)
    globalThis.applyMateSurveyCache={url,history,labels,problems}
    globalThis.applyMateLocateSection=title=>{
      if(location.href!==url) return false
      const node=catalog(globalThis.applyMateInspect()).anchors.get(title)
      if(!node?.getClientRects().length)return false
      node.scrollIntoView({block:'center'})
      node.animate([{outline:'3px solid #7257c7'},{outline:'3px solid transparent'}],1800)
      return true
    }
    return {initial,result,snapshots,modules,partial,created:[...created]}
  }
  globalThis.applyMateDiscover=only=>survey(only,globalThis.applyMateSurveyCache)
})()
