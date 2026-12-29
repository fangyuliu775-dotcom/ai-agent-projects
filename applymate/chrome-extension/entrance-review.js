'use strict'
// Separate native port and side-panel state. Never exposes DOM nodes or locators to the model.
const entranceReview = (() => {
  const box=$('qwen-review'), status=$('qwen-summary'), list=$('qwen-decisions')
  const maxButtons=48, batchSize=16
  const errors={
    offline:'未连接到本地服务，请确认 FastAPI 和 Native Host 已更新。',
    invalid:'判断未通过校验，该批不显示。',
    unconfigured:'本地服务缺少模型配置。', unavailable:'Qwen 服务暂时不可用。',
    timeout:'Qwen 判断超时。', busy:'模型正在处理其他任务。',
    protocol:'请更新 Native Host 并重启 FastAPI。'
  }
  let current=null

  function settlePending(job, fallbackStatus='cancelled') {
    if (!job?.waiters?.length) return
    const waiters=job.waiters.splice(0)
    for (const w of waiters) {
      w.resolve({status:job.error || fallbackStatus, snapshot_id:w.snapshotId, decisions:w.decisions})
    }
  }

  function clear(){
    const prior=current
    current=null
    prior?.abort?.()
    settlePending(prior,'cancelled')
    box.hidden=true
    list.replaceChildren()
    status.textContent=''
  }
  function shortLabel(raw) {
    if (!raw || raw.length>48 || !/^[\p{L}\p{N} +＋()（）·&、_-]+$/u.test(raw) ||
        /\d[\s-]*\d[\s-]*\d[\s-]*\d|验证码|密码|口令|银行卡|身份证|手机号|邮箱|电话|住址|姓名|密钥|令牌|token|secret|cookie|password|payment|private|captcha|银行账户|安全码/i.test(raw)) return null
    return raw
  }
  function prepare(snapshot,items){
    // Only IDs and a small, explicit subset of metadata leave the side panel.
    const roots=new Set(items.map(e=>e.scope_id))
    const relevant=new Set(items.flatMap(e=>[e.dom_owner,e.target_section,e.nearest_heading,...e.relations.map(r=>r.section_id)]))
    const chosen=snapshot.sections.filter(s=>roots.has(s.scope_id))
      .sort((a,b)=>Number(relevant.has(b.section_id))-Number(relevant.has(a.section_id))).slice(0,96)
    const scopes=new Map(chosen.map(s=>[s.section_id,s.scope_id]))
    const ref=(id,scope)=>scopes.get(id)===scope?id:null
    const sections=chosen.map(s=>({id:s.section_id,scope:s.scope_id,title:shortLabel(s.title),
      fields:s.field_count,parent:ref(s.parent_id,s.scope_id)}))
    const buttons=items.map(e=>({
      id:e.element_id,scope:e.scope_id,text:shortLabel(e.text),title:shortLabel(e.title),aria:shortLabel(e.aria_label),
      plus:e.plus,graphic:e.has_graphic,pointer:e.pointer,visible:e.visible,disabled:e.disabled,
      signals:e.signals,dom:ref(e.dom_owner,e.scope_id),target:ref(e.target_section,e.scope_id),
      nearest:ref(e.nearest_heading,e.scope_id),
      nearby:e.relations.filter(r=>ref(r.section_id,e.scope_id)).map(r=>({
        section:r.section_id,dx:r.dx,dy:r.dy,gap:r.gap,row:r.same_row,column:r.same_column,inside:r.inside
      }))
    }))
    return {type:'entrance_request',request_id:crypto.randomUUID(),snapshot_id:snapshot.snapshot_id,sections,buttons}
  }
  function query(job,data){
    return new Promise(resolve=>{
      let sent=false, done=false, port
      const timeout=setTimeout(()=>finish({status:'timeout'}),36000)
      function finish(value){
        if(done) return
        done=true
        clearTimeout(timeout)
        job.abort=null
        try { port?.disconnect() } catch {}
        resolve(value)
      }
      job.abort=()=>finish({status:'cancelled'})
      try {
        port=chrome.runtime.connectNative('com.applymate.bridge')
        port.onDisconnect.addListener(()=>{void chrome.runtime.lastError;finish({status:'offline'})})
        port.onMessage.addListener(msg=>{
          if (done || job!==current) return
          if(msg.type==='bridge_status' && !sent){
            if (!msg.backend_available) return finish({status:'offline'})
            sent=true
            try { port.postMessage(data) } catch { finish({status:'offline'}) }
          } else if(msg.type==='entrance_reply' && sent && msg.request_id===data.request_id && msg.snapshot_id===data.snapshot_id){
            finish(msg)
          } else finish({status:'protocol'})
        })
        port.postMessage({type:'hello',protocol_version:1})
      } catch {finish({status:'offline'})}
    })
  }
  function explain(key,b,d){
    const r=b.nearby.find(r=>r.section===d.section)
    const wording=[...new Set([b.text,b.aria,b.title].filter(Boolean))].join(' / ')
    return {
      wording:'文案「'+wording+'」',plus:'有加号',dom:'与结构归属一致',target:'明确关联目标区域',
      row:'与标题同行，中心纵差 '+Math.abs(r?.dy)+' px',column:'与标题同列',inside:'位于栏目内',
      nearest:'最近标题'+(r?'，间隔 '+r.gap+' px':''),popup:'弹层标记',link:'链接',submit:'提交标记',
      insufficient:'现有证据不足'
    }[key]
  }
  function show(job,snapshot,items,data,reply,stage){
    const decisions=new Map(reply.decisions.map(d=>[d.id,d]))
    if (decisions.size!==items.length || !items.every(e=>decisions.has(e.element_id))) throw Error()
    const names=new Map(snapshot.sections.map((s,i)=>[s.section_id,(s.title || '栏目')+' #'+(i+1)]))
    for(const [i,e] of items.entries()){
      const d=decisions.get(e.element_id)
      const add=d.kind==='add'
      const rule=e.rule_action==='add'
      const different=add!==rule || (add && d.section!==e.dom_owner)
      const label=e.text || e.aria_label || e.title || (e.plus?'加号图标':'图标按钮')
      const verdict=add?'添加 → '+(names.get(d.section) || '归属待确认'):d.kind==='other'?'其他操作':'用途待确认'
      const item=node('div','','snapshot-line')
      item.dataset.kind=d.kind
      item.dataset.element=e.element_id
      item.append(node('b',label+' · '+verdict))
      const baseline=rule?'添加 → '+(names.get(e.dom_owner)||'未归栏'):
        e.rule_action==='expand'?'展开':e.rule_action==='tab'?'标签切换':'未识别为添加'
      item.append(node('p',stage+' · '+e.element_id+(!e.visible?' · 隐藏':'')+(e.disabled?' · 禁用':'')))
      item.append(node('p','判断依据：'+d.evidence.map(k=>explain(k,data.buttons[i],d)).join('、')))
      item.append(node('p','原规则：'+baseline,different?'qwen-diff':''))
      if (different) job.diff++
      if (add) job.add++
      if (d.kind==='unknown' || add && !d.section) job.uncertain++
      job.done++
      job.items.set(e.element_id,item)
      list.append(item)
    }
  }
  function markExecuted(executed){
    const job=current
    if (!job || !executed) return
    for (const [elementId,info] of Object.entries(executed)) {
      const card=job.items.get(elementId)
      if (!card || card.dataset.executed) continue
      card.dataset.executed='1'
      job.executed++
      const text=info.modal ? '执行结果：通过本地校验触发，出现弹窗已停止'
        : info.confirmed ? `执行结果：通过本地安全校验并展开，新增 ${info.confirmed} 项`
        : '执行结果：通过本地安全校验并尝试展开，未确认新增字段'
      card.append(node('p',text))
    }
    render(job)
  }
  function render(job){
    if (job!==current) return
    const notes=['已判断 '+job.done+'/'+job.count,'添加 '+job.add,'与规则不同 '+job.diff,'待确认 '+job.uncertain]
    if (job.executed) notes.push('协助展开 '+job.executed)
    if (job.error) notes.push(errors[job.error] || errors.invalid,'本地扫描不受影响')
    else if (job.busy) notes.push('分析中…')
    else if (!job.count) notes.push('暂无可分析入口')
    if (job.skipped) notes.push(job.skipped+' 个超出本轮上限')
    status.textContent=notes.join(' · ')
  }
  async function run(job){
    if(job.busy || job.error || current!==job) return
    job.busy=true
    try {
      while (job.queue.length && current===job) {
        render(job)
        const {snapshot,items,stage,waiter}=job.queue.shift()
        const data=prepare(snapshot,items)
        const reply=await query(job,data)
        if (current!==job) return
        if (reply.status!=='ok') { job.error=reply.status;break }
        show(job,snapshot,items,data,reply,stage)
        waiter.decisions.push(...reply.decisions)
        waiter.remaining--
        if (!waiter.remaining) {
          const idx=job.waiters.indexOf(waiter)
          if (idx>=0) job.waiters.splice(idx,1)
          waiter.resolve({status:'ok', snapshot_id:waiter.snapshotId, decisions:waiter.decisions})
        }
      }
    } catch {job.error='invalid'}
    finally {
      job.busy=false
      if (job.error) {
        job.queue.length=0
        settlePending(job,job.error)
      }
      render(job)
    }
  }
  function sample(snapshot,rev,after=false){
    if (rev!==revision) return Promise.resolve({status:'cancelled',snapshot_id:null,decisions:[]})
    if (!after) {
      clear()
      current={rev,seen:new Map(),queue:[],waiters:[],items:new Map(),count:0,done:0,diff:0,add:0,uncertain:0,skipped:0,executed:0}
      box.hidden=false
      $('qwen-details').open=false
    }
    const job=current
    if (!job || job.rev!==rev) return Promise.resolve({status:'cancelled',snapshot_id:null,decisions:[]})
    if (!snapshot) {
      if(!job.count) status.textContent='快照不可用，未分析入口。'
      return Promise.resolve({status:'invalid',snapshot_id:null,decisions:[]})
    }
    if (job.error) return Promise.resolve({status:job.error,snapshot_id:snapshot.snapshot_id,decisions:[]})
    const emptySections=new Set(snapshot.sections.filter(s=>!s.field_count).map(s=>s.section_id))
    const nearEmpty=e=>emptySections.has(e.dom_owner) || emptySections.has(e.nearest_heading) ||
      e.same_row_as?.some(id=>emptySections.has(id))
    const score=e=>Number(e.visible)*2 + Number(!!(e.plus || e.text || e.aria_label || e.title))*4 + Number(nearEmpty(e))*3
    const eligible=snapshot.interactive_elements.filter(e=>{
      if (!(e.text || e.aria_label || e.title || e.plus || e.has_graphic)) return false
      const sig=JSON.stringify([e.visible,e.disabled,e.text,e.aria_label,e.title,e.plus])
      if(job.seen.get(e.element_id)===sig) return false
      job.seen.set(e.element_id,sig)
      return true
    }).sort((a,b)=>score(b)-score(a))
    const selected=eligible.slice(0,maxButtons-job.count)
    job.skipped+=eligible.length-selected.length
    job.count+=selected.length
    if (!selected.length) {
      render(job)
      return Promise.resolve({status:'ok',snapshot_id:snapshot.snapshot_id,decisions:[]})
    }
    return new Promise(resolve=>{
      const batches=[]
      for(let i=0;i<selected.length;i+=batchSize) batches.push(selected.slice(i,i+batchSize))
      const waiter={snapshotId:snapshot.snapshot_id, remaining:batches.length, decisions:[], resolve}
      job.waiters.push(waiter)
      for (const items of batches) {
        job.queue.push({snapshot,items,stage:after?'探索后新增或变化':'探索前',waiter})
      }
      render(job)
      void run(job)
    })
  }
  $('cancel').addEventListener('click',clear)
  window.addEventListener('pagehide',clear)
  return {sample,clear,markExecuted}
})()
