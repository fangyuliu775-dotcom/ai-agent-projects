import assert from 'node:assert/strict'

export async function verifySnapshots({navigate,ui,web,press,wait,text,pass}) {
  await navigate('/empty.html')
  await wait(async()=>await text('#status')==='等待识别' && await web("location.pathname==='/empty.html' && document.readyState==='complete'"),'快照测试页面')
  await web(`(()=>{
    document.body.innerHTML = \`
    <style>h2{margin:0;width:120px;font:20px/32px sans-serif}.row{display:flex;gap:70px;align-items:center;height:90px}
      .custom{cursor:pointer}.plus:before{content:"＋"} .twins{display:flex;gap:20px} .below-row{margin:6px 0 18px}</style>
    <form>
      <header class="row"><section><h2>研修经历</h2></section>
        <button type="button" id="external">添加研修经历</button></header>
      <section class="row"><h2>实习经历</h2><button type="button" aria-label="创建" title="新建" id="masked">添加</button></section>
      <section class="row"><h2>项目经历</h2><button type="button" id="popupAdd" aria-haspopup="dialog" aria-controls="editor">添加项目经历</button>
        <div id="editor" hidden><label>项目名称<input></label></div></section>
      <section id="charityBox"><h2>公益经历</h2></section>
      <div class="below-row"><div class="custom" id="qwenBelow"><span>完善</span></div></div>
      <section><h2>危险陷阱</h2><button type="submit" id="trapSubmit">添加危险陷阱</button><a href="/PRIVATE_URL" id="trapLink">添加危险陷阱</a></section>
      <section><h2>比赛经历</h2><a href="/PRIVATE_URL">新增比赛经历</a>
        <div class="custom"><span>补充经历</span></div><i class="custom plus"></i>
        <button type="button" disabled>新增记录</button><button hidden>继续添加</button>
        <button type="button" title="PRIVATE_TITLE" aria-label="test@example.com">添加 13812345678</button>
        <input type="button" value="PRIVATE_BUTTON"><input value="PRIVATE_VALUE">
        <div contenteditable><button>添加PRIVATE_EDIT</button></div>
        <div role="listbox"><div role="option">添加PRIVATE_OPTION</div></div>
        <div class="selected-value"><button>新增PRIVATE_CHOSEN</button></div>
      </section>
      <div class="twins"><section><h2>同名经历</h2><button type="button" aria-haspopup="menu">新增一项</button></section>
        <section><h2>同名经历</h2><button type="button" aria-haspopup="menu">新增一项</button></section></div>
      <section><h2>实训经历</h2><button type="button" id="normal">添加实训经历</button></section>
      <div id="host"></div><iframe></iframe>
    </form>\`
    const nested='<form><section><h2>异域经历</h2><button type="button" aria-haspopup="dialog">新增异域经历</button></section></form>'
    document.querySelector('#host').attachShadow({mode:'open'}).innerHTML=nested
    document.querySelector('iframe').contentDocument.body.innerHTML=nested
    window.hits=[]; window.trapHits=0; window.trapLog=[]
    document.querySelector('form').onsubmit=e=>{e.preventDefault();trapHits++;trapLog.push('submit:'+(e.submitter?.outerHTML||''))}
    document.querySelector('form').onclick=e=>{
      const t=e.target.closest('button,a,.custom')
      if (!t) return
      e.preventDefault()
      if (t.id==='trapSubmit' || t.id==='trapLink' || t.matches('a[href]')) { trapHits++; trapLog.push('click:'+t.outerHTML); return }
      hits.push(t.id||'other')
      if (t.id==='external') t.insertAdjacentHTML('beforebegin','<label>研修课题<input></label>')
      if (t.id==='masked') t.insertAdjacentHTML('beforebegin','<label>实习公司<input></label>')
      if (t.id==='popupAdd') document.querySelector('#editor').hidden=false
      if (t.id==='qwenBelow') document.querySelector('#charityBox').insertAdjacentHTML('beforeend','<label>公益机构<input></label>')
      if (t.id==='normal') t.outerHTML='<label>学校名称<input></label>'
    }
  })()`)
  const initial=await ui('scan().then(()=>pageSnapshots?.after || null)')
  assert.ok(initial?.interactive_elements,'未采集页面结构')
  assert.deepEqual(await web('[hits,trapHits]'),[[],0])
  const rev=await ui('revision')
  await press('#scan')
  await wait(()=>ui('revision>'+rev+' && !scanning'),'智能扫描与快照',38000)
  const withBridge=process.argv.includes('--bridge')
  assert.equal(await web('trapHits'),0,'危险提交和外链入口不得被触发: '+JSON.stringify(await web('[hits,trapLog]')))
  if(withBridge) {
    await wait(async()=>!(await text('#qwen-summary')).includes('分析中'),'模拟模型完成',38000)
    const report=await text('#qwen-decisions')
    assert.match(report,/添加研修经历 · 添加 → 研修经历/,await text('#qwen-summary'))
    assert.match(report,/与标题同行/)
    assert.match(report,/原规则：添加 → 未归栏/)
    assert.match(report,/添加项目经历 · 添加 → 项目经历/)
    assert.match(report,/弹层标记/)
    assert.match(report,/完善 · 添加 → 公益经历/)
    assert.match(report,/通过本地安全校验并展开/)
    assert.match(await text('#qwen-summary'),/协助展开 2/)
    assert.deepEqual(await web('hits'),['external','masked','normal','popupAdd','qwenBelow'])
    const map=await ui('pageMap')
    for (const [label,title] of [['研修课题','研修经历'],['实习公司','实习经历'],['项目名称','项目经历'],['公益机构','公益经历'],['学校名称','实训经历']]) {
      assert.equal(map.field_catalog.find(f=>f.field_label===label)?.section_id,map.sections.find(s=>s.original_title===title)?.section_id,label)
    }
    assert.equal(map.sections.find(s=>s.original_title==='项目经历')?.qwen_assisted,true)
    assert.equal(map.sections.find(s=>s.original_title==='公益经历')?.qwen_assisted,true)
    await press('#qwen-details summary')
    assert.ok(await ui("document.querySelector('#qwen-details').open"))
  } else {
    assert.deepEqual(await web('hits'),['external','masked','normal'])
  }
  const {before,after}=await ui('pageSnapshots')
  assert.notEqual(before.snapshot_id,after.snapshot_id)
  assert.equal(await ui('JSON.stringify(scanForDesktop()).includes("interactive_elements")'),false)
  assert.doesNotMatch(JSON.stringify({before,after}),/PRIVATE_|13812345678|example.com|"(?:href|value|checked|selected|selector|html|url)":/)
  const items=before.interactive_elements
  const external=items.find(e=>e.text==='添加研修经历')
  assert.equal(external.dom_owner,null)
  assert.equal(external.rule_action,'add')
  const sid=before.sections.find(s=>s.title==='研修经历').section_id
  assert.ok(external.same_row_as.includes(sid))
  assert.equal(external.nearest_heading,sid)
  assert.ok(external.relations.some(r=>r.section_id===sid && r.position==='right' && Math.abs(r.dy)<3 && !r.inside))
  assert.equal(after.interactive_elements.find(e=>e.text===external.text).element_id,external.element_id)
  const masked=items.find(e=>e.aria_label==='创建')
  assert.equal(masked.text,'添加')
  assert.equal(masked.title,'新建')
  assert.equal(masked.rule_action,'add')
  const popup=items.find(e=>e.text==='添加项目经历')
  assert.ok(popup.signals.includes('popup'))
  assert.ok(popup.target_id)
  assert.ok(items.some(e=>e.signals.includes('link') && e.text==='新增比赛经历'))
  assert.equal(items.filter(e=>e.text==='补充经历').length,1)
  assert.ok(items.some(e=>e.plus && e.pointer))
  assert.ok(items.some(e=>e.disabled && e.text==='新增记录'))
  assert.ok(items.some(e=>!e.visible && !e.rect && e.text==='继续添加' && !e.nearest_heading))
  const twins=items.filter(e=>e.text==='新增一项')
  assert.equal(new Set(twins.map(e=>e.dom_owner)).size,2)
  // First control touches both the preceding and next titles. Keep both without guessing.
  assert.equal(twins[0].nearest_heading,null)
  assert.equal(twins[0].relations.filter(r=>r.gap===0).length,2)
  assert.equal(twins[1].dom_owner,twins[1].nearest_heading)
  assert.ok(before.scopes.length>=3)
  const nested=items.filter(e=>e.text==='新增异域经历')
  assert.equal(new Set(nested.map(e=>e.scope_id)).size,2)
  for(const e of items) for(const r of e.relations)
    assert.ok(before.sections.some(s=>s.section_id===r.section_id && e.scope_id===s.scope_id))
  assert.ok(items.some(e=>e.text==='添加实训经历'))
  assert.ok(!after.interactive_elements.some(e=>e.text==='添加实训经历'))
  assert.equal(after.sections.find(s=>s.title==='实训经历').field_count,1)
  assert.match(await text('#snapshot-review'),/添加研修经历/)
  assert.ok(after.fields.some(f=>f.section_id===after.sections.find(s=>s.title==='实训经历').section_id && f.rect.width>0))
  assert.ok(before.fields.every(f=>f.node_id && f.component && f.scope_id))
  await press('#snapshot-review summary')
  assert.equal(await ui("document.querySelector('#snapshot-review').open"),true)
  if (withBridge) {
    // Rescan must not click expanded sections or traps again.
    const rev2=await ui('revision')
    await press('#scan')
    await wait(()=>ui('revision>'+rev2+' && !scanning'),'重复扫描不重复点击',20000)
    assert.deepEqual(await web('[hits,trapHits]'),[['external','masked','normal','popupAdd','qwenBelow'],0])
    pass('独立请求经过真实 Native Host 和 FastAPI，Qwen 协助展开弹层与跨容器自定义入口，危险误判被本地安全闸门拦下，重扫不重复')
  }
  pass('探索前后独立快照、跨容器同行与标签修复、视觉行列、同名栏目、跨作用域隔离、隐私过滤及本地安全闸门')
  await web(`document.body.innerHTML='<form><section><h2>其他经历</h2>'+
    '<button type="button">?</button>'.repeat(355)+
    '<button type="button" aria-haspopup="dialog">补录经历</button></section></form>'`)
  const capped=await ui('scan().then(()=>pageSnapshots)')
  assert.equal(capped.before,null)
  assert.equal(await ui("document.querySelector('#qwen-review').hidden"),true)
  assert.equal(await text('#qwen-decisions'),'')
  assert.equal(capped.after.interactive_elements.length,320)
  assert.equal(capped.after.omitted_count,36)
  assert.ok(capped.after.interactive_elements.some(e=>e.text==='补录经历'))
  assert.match(await text('#snapshot-review'),/36 个候选未保留/)
  assert.doesNotMatch(await text('#snapshot-review'),/添加研修经历/)
  await navigate('/empty.html?new=1')
  await wait(()=>ui("pageSnapshots===null && document.querySelector('#snapshot-review').hidden"),'导航清理快照')
  pass('大量匿名按钮后仍保留添加线索，明确标记截断，重新识别和切页清除旧快照')
}
