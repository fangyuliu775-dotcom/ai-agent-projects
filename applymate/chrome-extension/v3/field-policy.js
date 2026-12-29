// Runs before any page outline, option probe, desktop payload or automatic action.
// Keep this in the isolated world and the extension panel. No per-site configuration.
;(() => {
  const zh = /身份证|身份證|证件(?:类型|种类|号|号码|编号|信息|有效|照)|护照|港澳通行证|社保号|医保号|税号|银行卡|银行(?:账号|账户|卡号)|信用卡|借记卡|支付密码|验证码|动态码|校验码|密码|口令|健康(?:情况|状况|信息|证明|问题|史)?|病史|残(?:疾|障)|伤残|疾病|体检|医疗史|家庭(?:成员|情况|信息|住址|地址|联系人|关系|背景|电话|人口)|亲属|家属|父母|父亲|母亲|子女|配偶|紧急联[络系]|应急联系人|监护人|紧急电话|亲戚|直系亲人|民族(?!大学|学院|师范|职业技术|中学|学专业|学类|研究院)|宗教|政治(?:面貌|身份|情况)|党派|党员|婚姻|婚育|生育|结婚|是否已婚|是否有孩|孕产|详细(?:住址|地址)|(?:居住|现居|常住|联系|通讯|通信|收件|邮寄|户籍|户口|住宅|永久|居所|实际|家庭)(?:所在)?(?:地址|住址)|住址|街道地址|门牌号|薪资|薪酬|月薪|年薪|工资|薪水|收入证明|签名|签署|授权|隐私|同意.{0,15}(?:条款|协议|声明|政策)|出生|生日|生辰|出生地|证人电话|推荐人(?:姓名|电话|邮箱|联系方式)/u
  const en = /\b(?:date of birth|birth(?:day| date| day| year| month| time| place)?|dob|bday|passport|national id|identity (?:card|number|document)|id (?:card|number|no|type)|social security|ssn|tax id|bank (?:account|card)|credit card|debit card|iban|cvv|cvc|password|passcode|passwd|pin code|otp|captcha|verification code|one time code|health|disability|disabled status|disabilities|medical (?:history|condition)|family (?:information|members?|contacts?|background|details)|next of kin|emergency (?:contact|phone|person)|guardian|spouse|parent name|ethnicity|ethnic|race|religion|religious|political|party membership|marital|marriage|fertility|pregnan\w*|children|street address|address line[123]?|address[123]|home address|residential address|mailing address|postal address|full address|salary|compensation|pay expectation|wages?|signature|consent|privacy|authorization|authorisation)\b/i
  const secret = /(?:^|\D)(?:[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[012])(?:0[1-9]|[12]\d|3[01])\d{3}[\dxX]|\d{16,19})(?:\D|$)/
  const sensitive = value => {
    if (typeof value !== 'string') return false
    const text = value.normalize('NFKC').replace(/([a-z0-9])([A-Z])/g,'$1 $2').replace(/[^\p{L}\p{N}]+/gu,' ').trim()
    return zh.test(text.replace(/\s/g,'')) || en.test(text) || secret.test(text) ||
      /^(?:dob|birthdate|dateofbirth|idcard|idnumber|politicalstatus|maritalstatus|emergencycontact|expected salary|address|详细地址|出生|户口所在地)$/i.test(text)
  }
  const field = f => f && [f.label, f.group, f.section_title, f.placeholder, f.semantic_key, f.semantic_label,
    f.name, f.id, f.format_hint, f.standard_label].some(sensitive)
  const clean = s => (s || '').replace(/\s+/g, ' ').replace(/^[*＊\s]+|[：:*＊\s]+$/g, '').trim().slice(0,140)
  const attr = (el, key) => el?.getAttribute?.(key) || ''
  const controls = 'input:not([type=hidden]),textarea,select,[role=combobox],[role=listbox],[aria-haspopup],[contenteditable=true]'
  const labelSel = 'label,legend,[data-label],[class*="label" i],dt,th'
  function caption(node) {
    if (!node || node.matches?.('input,textarea,select,[role=option],[role=combobox],button,[contenteditable]')) return ''
    const copy = node.cloneNode?.(true)
    if (!copy) return ''
    for (const c of copy.querySelectorAll(controls + ',button,option,output,[aria-selected],[hidden],[class*="selected" i]')) c.remove()
    return clean(copy.textContent)
  }
  function context(el) {
    const root = el.getRootNode?.()
    const refs = attr(el,'aria-labelledby').split(/\s+/).filter(Boolean).map(id => root?.getElementById?.(id))
    const nodes = [...(el.labels || []), ...refs, el.closest?.('label')].filter(Boolean)
    const meta = ['name','id','aria-label','placeholder','aria-placeholder','data-placeholder','autocomplete','data-field','title'].map(k=>attr(el,k))
    let box = null
    for (let cur = el, depth = 0; cur && depth < 4; depth++, cur = cur.parentElement) {
      const prev = cur.previousElementSibling
      if (prev && !prev.matches(controls) && !prev.querySelector(controls) &&
          (prev.matches(labelSel) || (prev.matches('span,div,p,strong') && prev.textContent.length < 45))) nodes.push(prev)
      const p = cur.parentElement
      if (!p || p.matches('body,main,form,html,section,article,fieldset')) break
      if ([...p.querySelectorAll(controls)].some(c => c !== el && !el.contains(c) && !c.contains(el))) break
      const own = p.querySelector(':scope > label,:scope > [class*="label" i],:scope > dt,:scope > legend')
      if (own && !own.contains(el)) nodes.push(own)
      const text = [...p.childNodes].filter(n => n.nodeType === 3).map(n=>n.data).join(' ').trim()
      if (text) meta.push(text)
      meta.push(attr(p,'data-field'),attr(p,'aria-label'))
      box = p
    }
    // A shared label may sit outside a two-input picker. Check it before
    // exposing either side, even when neither placeholder is sensitive itself.
    const range = el.matches?.('input') && rangeOf(el)
    if (range) {
      const previous = range.box.previousElementSibling
      if (previous?.matches(labelSel) || previous?.matches('span,div,p,strong') &&
          !previous.querySelector(controls) && previous.textContent.length<45) nodes.push(previous)
      meta.push(attr(range.box,'aria-label'),attr(range.box,'data-field'))
    }
    const group = el.closest?.('fieldset,section,[role=group],[data-repeat-row],[data-experience-row]')
    const groupTitle = clean(attr(group,'aria-label') || caption(group?.querySelector(':scope > legend,:scope > h1,:scope > h2,:scope > h3,:scope > h4,:scope > [role=heading]')))
    const captions = [...new Set(nodes)].map(caption).filter(Boolean)
    const label = clean(captions[0] || attr(el,'aria-label') || meta[8] || attr(el,'placeholder') || attr(el,'data-placeholder') || attr(el,'name'))
    // Some applications group family/health fields inside plain divs with a heading.
    for (let p = el.parentElement, i = 0; p && i < 5 && !p.matches('form,body,main,html'); p = p.parentElement,i++) {
      const headings = [...p.children].filter(n=>n.matches('legend,h1,h2,h3,h4,h5,h6,[role=heading],[class*="section-title" i],[class*="group-title" i]'))
      if (headings.length === 1 && sensitive(caption(headings[0]))) {
        meta.push(caption(headings[0]))
        nodes.push(headings[0])
        break
      }
    }
    const blocked = el.type === 'password' || /^(?:cc-|one-time-code|bday|street-address|address-line)/i.test(attr(el,'autocomplete')) ||
      [...meta, ...captions, groupTitle].some(sensitive)
    return { label, blocked, nodes, box, groupTitle }
  }

  function inspect(root) {
    const hidden = new WeakSet()
    const scanned = new WeakSet()
    const controlsSeen = new Set()
    function index(doc) {
      if (!doc || scanned.has(doc)) return
      scanned.add(doc)
      for (const el of doc.querySelectorAll(controls + ',button,[role=button],[role=radio],[role=checkbox],[role=switch],[tabindex],[data-placeholder],[class*="select" i],[class*="dropdown" i]')) {
        if (el.matches('[role=option],option,body,main,form,html,section,fieldset')) continue
        if (!el.matches(controls) && el.querySelector(controls)) continue
        const info = context(el)
        if (!info.blocked) continue
        const wrapper = el.closest('[role=combobox],[role=listbox],[aria-haspopup=listbox],[aria-haspopup=tree]')
        if (wrapper) hidden.add(wrapper)
        controlsSeen.add(el)
        hidden.add(el)
        if (info.box && info.box.querySelectorAll(controls + ',button,[role=button]').length <= 1) hidden.add(info.box)
        for (const n of info.nodes) if (sensitive(caption(n))) hidden.add(n)
        for (const id of (attr(el,'aria-controls') + ' ' + attr(el,'aria-owns')).split(/\s+/)) {
          const popup = id && doc.getElementById?.(id)
          if (popup) hidden.add(popup)
        }
      }
    }
    index(root)
    return {index, hidden, count:() => controlsSeen.size}
  }

  // Identify one shared picker, never two unrelated native inputs in the same record.
  function boundary(el) {
    const hint = [attr(el,'placeholder'), attr(el,'aria-label'), attr(el,'name')].join(' ')
    const start = /开始|起始|入学|入职|start|begin|\bfrom\b/i.test(hint)
    const end = /结束|截止|终止|毕业|离职|\bend\b|endDate|end_date|\bto\b|\buntil\b/i.test(hint)
    return start === end ? '' : start ? 'start' : 'end'
  }
  function rangeOf(el) {
    if (!el?.matches('input') || !['text',''].includes(el.type)) return null
    let box = el.parentElement
    for (let i=0; i<4 && box && !box.matches('form,section,body,fieldset,tr'); i++,box=box.parentElement) {
      const inputs = [...box.querySelectorAll('input')].filter(n=>n.type==='text'||n.type==='')
      if (inputs.length < 2) continue
      if (inputs.length !== 2 || !inputs.includes(el)) return null
      const widget = /(?:date|picker)range|range(?:date|picker)|(?:^|[-_ ])range(?:$|[-_ ])/i
      const range = widget.test(box.className || '') || box.hasAttribute('data-date-range') ||
        inputs.every(n=>widget.test(n.className || ''))
      const separator = /^[~～至—–\-]$/.test(box.textContent.trim())
      const sides = inputs.map(boundary)
      const dates = inputs.every(n=>/年|月|日期|时间|date|yyyy/i.test(attr(n,'placeholder')+' '+attr(n,'aria-label')))
      const shared = range || (separator && inputs.every(n=>n.readOnly) && dates)
      if (shared && ((sides[0]==='start' && sides[1]==='end') ||
          (range && dates && sides.every(s=>!s)))) return {box,inputs,side:inputs.indexOf(el)===0?'start':'end'}
      if (box.matches('[role=group],.form-item,[data-field]')) break
    }
    return null
  }

  // Only locally detected controls are eligible for recovery. Split merged independent dropdowns.
  function reconcile(reply, descriptors = []) {
    const catalog = new Map(descriptors.map(d => [d.id,d]))
    const used = new Set()
    const fields = []
    const append = (d, model) => {
      if (used.has(d.id)) return
      used.add(d.id)
      const label = d.boundary ? (d.boundary === 'start' ? '开始日期' : '结束日期') : model?.label || d.label || (d.date ? '未命名日期 ' : '未命名选择框 ') + d.id.slice(1)
      fields.push({...(model || {}), field_id:model?.field_id || 'local_' + d.id, label,
        section_title:model?.section_title || d.group || '', entry_index:model?.entry_index || d.index || 1,
        field_type:d.kind, required:!!(model?.required || d.required), control_node_ids:[d.id],
        needs_option_probe:d.probe, local:true, format_hint:d.format || model?.format_hint || null})
    }
    for (const f of reply.fields || []) {
      const ids = f.control_node_ids || []
      if (field(f)) { for (const id of ids) used.add(id); continue }
      const local = ids.filter(id => catalog.has(id))
      if (!local.length) { fields.push(f); continue }
      const others = ids.filter(id => !catalog.has(id))
      if (others.length) fields.push({...f, control_node_ids:others})
      for (const [i,id] of local.entries()) {
        const d = catalog.get(id)
        const group = d.boundary && !others.length ? {section_title:f.section_title,entry_index:f.entry_index} : null
        const wrongSide = d.boundary && (d.boundary === 'start' ? /_end$|graduation/ : /_start$/).test(f.semantic_key || '')
        append(d, !wrongSide && !others.length && i === 0 ? f : group)
      }
    }
    for (const d of descriptors) if (!used.has(d.id)) append(d, null)
    return {...reply, fields:fields.filter(f=>!field(f)).sort((a,b) =>
      Number(a.control_node_ids[0].slice(1)) - Number(b.control_node_ids[0].slice(1)))}
  }
  globalThis.applyMatePolicy = {sensitive,field,context,inspect,reconcile,rangeOf,boundary}
})()
