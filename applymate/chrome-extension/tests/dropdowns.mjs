import assert from 'node:assert/strict'
export async function verifyMenus({navigate,ui,web,press,wait,text,pass}){
  async function open(name){
    await navigate('/'+name+'.html')
    await wait(async()=>await text('#status')==='等待识别' && await web("location.pathname==='/"+name+".html' && document.readyState==='complete'"),name)
  }
  async function run(){
    const revision=await ui('revision')
    await press('#scan')
    await wait(()=>ui('revision>'+revision+' && !scanning'),'自动扫描')
    const map=await ui('pageMap')
    assert.ok(map,await text('#feedback'))
    return map
  }
  await open('dropdowns')
  for(let i=1;i<=2;i++){
    const map=await run()
    const log=await web('eventsSeen')
    const field=label=>map.field_catalog.find(f=>f.field_label===label)
    for(const id of ['icon','again','defer','mixed','late']) assert.equal(log.filter(x=>x===id).length,1,JSON.stringify({id,log,sections:map.sections.map(s=>[s.original_title,s.exploration])}))
    for(const id of ['fresh','one','two','stale']) assert.equal(log.filter(x=>x===id).length,i,JSON.stringify(log))
    assert.equal(field('项目成果').section_id,map.sections.find(s=>s.original_title==='公开项目').section_id)
    assert.deepEqual(field('活动类型').options,['科研','志愿'])
    assert.deepEqual(field('方向').options,['开发','测试'])
    assert.deepEqual(field('城市').options,['上海','北京'])
    assert.deepEqual(field('原生选择').options,['甲','乙'])
    assert.deepEqual(field('成长方向').options,[])
    assert.match(field('成长方向').option_status,/归属/)
    assert.match(await text('#fields'),/科研志愿/)
    assert.match(await text('#fields'),/入口不唯一/)
    assert.doesNotMatch(await ui('JSON.stringify([pageMap,lastResult])'),/PRIVATE_|混淆一|混淆二|无关推荐/)
    assert.deepEqual(await web('[forbidden,active===null,get("native").selectedIndex,get("two").value,get("one").textContent,document.querySelectorAll(".probe").length]'),[0,true,1,'PRIVATE_CURRENT','PRIVATE_CURRENT',0])
  }
  pass('单按钮自动加行、延迟关联区、新入口、动态下拉分批加载、外部浮层、同名冲突及原选择保护')
  await web(`document.querySelector('form').innerHTML='<section><h2>培训记录</h2><label><input type="checkbox">无培训记录</label><button type="button" id="training">添加</button></section>'+
    '<section><h2>交流情况</h2><label><input type="checkbox" checked disabled>无交流情况</label><button type="button" data-bad>添加</button></section>'+
    '<section><h2>学术会议</h2><button type="button" aria-expanded="false" aria-controls="entry" id="addMeeting">添加学术会议</button><div hidden id="entry"><label>会议名称<input></label></div></section>'
    get('training').onclick=()=>{eventsSeen.push('training');get('training').insertAdjacentHTML('beforebegin','<label>培训地点<input></label>')}
    get('addMeeting').onclick=()=>{eventsSeen.push('meeting');get('entry').hidden=false;get('addMeeting').setAttribute('aria-expanded','true')}
    true`)
  const more=await run()
  assert.deepEqual(await web('[eventsSeen.slice(-2),forbidden,...Array.from(document.querySelectorAll("input[type=checkbox]"),n=>n.checked)]'),[['training','meeting'],0,false,true],JSON.stringify(more.sections.map(s=>[s.original_title,s.exploration])))
  for(const name of ['培训地点','会议名称'])assert.ok(more.field_catalog.find(f=>f.field_label===name)?.section_id)
  pass('未勾选项允许添加，禁用的已勾选项保持不变，明确的添加按钮可展开隐藏模板')
  await web(`document.querySelector('form').innerHTML='<section><h2>实习经历</h2><div><button type="button" role="combobox" id="kind" aria-label="性质" aria-expanded="false">请选择</button></div><button type="button" role="combobox" aria-label="共享甲" aria-controls="shared" data-bad>请选择</button><button type="button" role="combobox" aria-label="共享乙" aria-controls="shared" data-bad>请选择</button><div role="listbox" hidden id="shared"><div role="option">错误关联</div></div></section>'
    get('kind').onclick=e=>{e.stopPropagation();get('kind').setAttribute('aria-expanded','true');const items=show('partial',['短期','长期']);items.firstChild.setAttribute('aria-setsize','12');active=get('kind')}
    true`)
  const partial=await run()
  assert.match(partial.field_catalog[0].option_status,/当前可见/)
  assert.ok(partial.field_catalog.slice(1,3).every(f=>!f.option_count && /归属/.test(f.option_status)))
  assert.deepEqual(await web('[forbidden,active===null]'),[0,true])
  await press('#scan')
  await wait(()=>web("!!document.getElementById('partial')"),'下拉已展开')
  await press('#cancel')
  await wait(()=>ui('!scanning'),'取消完成')
  assert.equal(await text('#status'),'已停止')
  assert.deepEqual(await web('[active===null,forbidden]'),[true,0])
  pass('共享弹层拒绝错误归属，虚拟列表标明部分，取消时收起本次弹层')
  await open('smart-scan')
  await web(`(()=>{
    document.body.innerHTML='<form><section><h2>实习经历</h2><label><input type="checkbox" checked id="none">无实习经历</label><button type="button" id="appear" hidden>添加实习经历</button></section>'+
      '<section><h2>项目经历</h2><div role="checkbox" aria-checked="true" id="switch">暂无项目经历</div><button type="button" id="redundant">添加</button></section>'+
      '<section><h2>志愿服务</h2><label><input type="checkbox" checked>接收通知</label></section>'+
      '<section><h2>实训经历</h2><label><input type="checkbox" checked>无其他经历</label></section>'+
      '<section><h2>研修经历</h2><button type="button" aria-label="创建" id="masked">添加</button></section>'+
      '<section><h2>比赛经历</h2><button type="button" aria-haspopup="dialog" id="popupOnly">添加比赛经历</button></section>'+
      '<section><h2>学术经历</h2></section><button type="button" id="academic">添加学术经历</button></form>'
    const el=id=>document.getElementById(id)
    window.calls=[]
    document.querySelector('form').onclick=e=>calls.push(e.target.id||'unexpected')
    el('none').onchange=()=>setTimeout(()=>el('appear').hidden=false,150)
    el('appear').onclick=()=>el('appear').insertAdjacentHTML('beforebegin','<label>公司名称<input></label>')
    el('masked').onclick=()=>el('masked').insertAdjacentHTML('beforebegin','<label>研修主题<input></label>')
    el('academic').onclick=()=>el('academic').insertAdjacentHTML('beforebegin','<label>学术成果<input></label>')
    el('switch').onclick=()=>{
      el('switch').replaceWith(el('switch').cloneNode(true))
      el('switch').setAttribute('aria-checked','false')
      setTimeout(()=>el('switch').insertAdjacentHTML('afterend','<label>项目名称<input></label>'),300)
    }
  })()`)
  for(let round=0;round<2;round++){
    const map=await run()
    assert.deepEqual(await web('calls'),['none','appear','switch','masked','academic'])
    assert.deepEqual(await web('[...document.querySelectorAll("input[type=checkbox]")].map(n=>n.checked)'),[false,true,true])
    for (const [name,title] of [['公司名称','实习经历'],['项目名称','项目经历'],['研修主题','研修经历'],['学术成果','学术经历']]) {
      assert.equal(map.field_catalog.find(f=>f.field_label===name)?.section_id,map.sections.find(s=>s.original_title===title).section_id)
    }
    assert.equal(map.sections.find(s=>s.original_title==='比赛经历')?.exploration,'未找到明确添加入口')
  }
  pass('解除明确无经历后复查；本地修复标签覆盖与跨容器显式添加入口，弹层入口保持交由 Qwen 核对')
  // Layer 1 real-world SPA patterns: filled SVG plus, mixed icon+text div, card-list wrappers,
  // empty .ant-form-item, cross-container same-row pure icon plus, and "无相关XX" checkbox.
  await open('empty')
  await web(`(()=>{
    document.body.innerHTML=\`
    <style>.ptr{cursor:pointer;display:inline-flex;align-items:center;gap:4px;padding:4px 8px}.row{display:flex;align-items:center;gap:24px;height:44px}</style>
    <form>
      <section><h2>获奖经历</h2><button type="button" id="antdSvg"><svg viewBox="64 64 896 896" width="16" height="16"><path d="M482 152h60q8 0 8 8v704q0 8-8 8h-60q-8 0-8-8V160q0-8 8-8z"></path><path d="M176 474h672q8 0 8 8v60q0 8-8 8H176q-8 0-8-8v-60q0-8 8-8z"></path></svg></button></section>
      <section><h2>资格证书</h2><button type="button" id="matSvg"><svg viewBox="0 0 24 24" width="16" height="16"><path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z"/></svg></button></section>
      <section><h2>开源贡献</h2><div class="ptr" id="mixedDiv"><svg viewBox="0 0 16 16" width="14" height="14"><circle cx="8" cy="8" r="6"/></svg> 添加</div></section>
      <div class="row"><div class="module-box"><div><span>科研项目</span></div></div><button type="button" id="rowPlus"><svg viewBox="0 0 24 24" width="16" height="16"><path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z"/></svg></button></div>
      <section><div class="apply-resume-module"><h2>实践活动</h2><div class="ant-form-item"><button type="button" id="wrappedBtn">立即添加</button></div></div></section>
      <div class="card-list">
        <div class="card"><div class="hd"><h3>荣誉奖项</h3></div><div class="bd"><button type="button" id="cardA">添加荣誉</button></div></div>
        <div class="card"><div class="hd"><h3>社团经历</h3></div><div class="bd"><button type="button" id="cardB">补充社团</button></div></div>
      </div>
      <section><h2>实习经历</h2><label><input type="checkbox" checked id="relNone">无相关实习经历</label><button type="button" id="relAdd" hidden>添加实习</button></section>
      <section><h2>反例图标</h2>
        <button type="button" data-trap><svg viewBox="0 0 24 24" width="16" height="16" transform="rotate(45)"><path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z"/></svg></button>
        <button type="button" data-trap><svg viewBox="0 0 24 24" width="16" height="16"><path d="M4 12l5 5L20 6"/></svg></button>
        <button type="button" data-trap><svg viewBox="0 0 24 24" width="16" height="16"><path d="M4 4h16v16H4z"/></svg></button>
      </section>
      <section><h2>字段内加号</h2><div class="ant-form-item"><label>手机号<input></label><button type="button" data-trap>＋</button></div></section>
    </form>\`
    const by=id=>document.getElementById(id)
    window.spaHits=[]; window.spaBad=0
    document.querySelector('form').addEventListener('click',e=>{
      if (e.target.closest('[data-trap]')) { spaBad++; return }
      const el=e.target.closest('button,.ptr,input[type=checkbox]')
      if (!el?.id) return
      spaHits.push(el.id)
      const fields={antdSvg:'奖项名称',matSvg:'证书名称',mixedDiv:'仓库地址',rowPlus:'课题名称',wrappedBtn:'活动名称',cardA:'荣誉名称',cardB:'社团名称',relAdd:'公司名称'}
      if (el.id==='relNone') { setTimeout(()=>by('relAdd').hidden=false,80); return }
      if (fields[el.id]) el.insertAdjacentHTML('beforebegin','<label>'+fields[el.id]+'<input></label>')
    })
  })()`)
  for (let round=0;round<2;round++){
    const map=await run()
    assert.equal(await web('spaBad'),0)
    assert.deepEqual(new Set(await web('spaHits')),new Set(['antdSvg','matSvg','mixedDiv','rowPlus','wrappedBtn','cardA','cardB','relNone','relAdd']))
    assert.equal(await web('spaHits.length'),9)
    for (const [label,title] of [['奖项名称','获奖经历'],['证书名称','资格证书'],['仓库地址','开源贡献'],['课题名称','科研项目'],['活动名称','实践活动'],['荣誉名称','荣誉奖项'],['社团名称','社团经历'],['公司名称','实习经历']]) {
      assert.equal(map.field_catalog.find(f=>f.field_label===label)?.section_id,map.sections.find(s=>s.original_title===title)?.section_id,label)
    }
  }
  pass('真实招聘站模式：单双路径填充 SVG 加号、图文混排 div、同行跨容器纯加号、空 ant-form-item、多卡片容器与简称文案均自动展开且零误触')
  // Authentic 1:1 Kuaishou real-DOM fixture: plain div .no-content-plus-btn with :hover-only cursor:pointer,
  // no <form>, no <section> on cards, no tabindex, and nested div > i > svg deduplication.
  await open('kuaishou-real')
  for (let round=0;round<2;round++) {
    const map=await run()
    assert.equal(await web('ksBad'),0)
    assert.deepEqual(await web('ksOpened'),['workExperience','projects','educations','works'])
    for (const [label,title] of [['公司名称','工作经历'],['职位名称','工作经历'],['项目名称','项目经历'],['学校名称','教育经历'],['作品链接','作品']]) {
      assert.equal(map.field_catalog.find(f=>f.field_label===label)?.section_id,map.sections.find(s=>s.original_title===title)?.section_id,label)
    }
    if (round===0) {
      const workId=await ui('pageSnapshots.before.sections.find(s=>s.title==="工作经历")?.section_id')
      const workCands=await ui(`pageSnapshots.before.interactive_elements.filter(e=>e.dom_owner===${JSON.stringify(workId)}).length`)
      assert.equal(workCands,1,'工作经历 div>i>svg 应合并为单一候选')
    }
  }
  pass('真实快手脱敏骨架（无 form、纯 div、悬停才变小手）：工作经历等 4 个空栏全部本地自动展开并读到字段，父子嵌套不分裂，零误触，重扫不重复')
  await open('first-scan')
  const first=await run()
  assert.deepEqual(await web('[+contestCount.textContent,+opened.textContent,+bad.textContent]'),[1,6,0],JSON.stringify(first.sections.map(s=>[s.original_title,s.exploration,s.instances.length])))
  await run()
  assert.deepEqual(await web('[+contestCount.textContent,+opened.textContent,+bad.textContent]'),[1,6,0])
  pass('SVG 加号、纯图标和文字添加均首次生效，重扫不重复，未触发自动保存、提交和上传')

  // Generic choice fields (styled hidden radio/checkbox, switch, pill groups) + AntD/Element/virtual/over-250/multi-select dropdowns + autofill
  await open('choices-and-dropdowns')
  const genericMap=await run()
  const genericResult=await ui('lastResult')
  assert.equal(await web('forbidden'),0,'禁止触发工具栏或反例按钮')
  assert.doesNotMatch(await ui('JSON.stringify([pageMap,lastResult])'),/PRIVATE_|隐藏选项|隐藏甲|银行卡|储蓄卡|信用卡|加粗|斜体|展开高级选项/)
  const byLabel=(list,name)=>list.find(f=>(f.field_label||f.label)===name)
  const expectedLabels=['性别','意向城市','是否接受调剂','是否需要实习转正','是否服从岗位分配','期望工作性质','熟悉方向','最高学历','毕业专业类','毕业院校','掌握语言','血型','婚姻状况']
  assert.deepEqual(genericResult.fields.map(f=>f.label),expectedLabels)
  // Choice groups & options
  assert.equal(byLabel(genericResult.fields,'性别').type,'radio')
  assert.equal(byLabel(genericResult.fields,'性别').required,true)
  assert.deepEqual(byLabel(genericResult.fields,'性别').options.map(o=>o.label),['男','女'])
  assert.equal(byLabel(genericMap.field_catalog,'性别').visibility,'visible')
  assert.equal(byLabel(genericResult.fields,'意向城市').type,'checkbox')
  assert.deepEqual(byLabel(genericResult.fields,'意向城市').options.map(o=>o.label),['北京','上海','深圳'])
  assert.equal(byLabel(genericResult.fields,'是否接受调剂').type,'checkbox')
  assert.deepEqual(byLabel(genericResult.fields,'是否接受调剂').options.map(o=>o.label),['是'])
  assert.equal(byLabel(genericResult.fields,'是否需要实习转正').type,'checkbox')
  assert.equal(byLabel(genericResult.fields,'是否服从岗位分配').type,'checkbox')
  assert.equal(byLabel(genericResult.fields,'期望工作性质').type,'radio')
  assert.equal(byLabel(genericResult.fields,'期望工作性质').required,true)
  assert.deepEqual(byLabel(genericResult.fields,'期望工作性质').options.map(o=>o.label),['全职','实习','兼职'])
  assert.equal(byLabel(genericResult.fields,'熟悉方向').type,'checkbox')
  assert.deepEqual(byLabel(genericResult.fields,'熟悉方向').options.map(o=>o.label),['前端','后端','算法'])
  // Dropdown option extraction, virtual scroll, >250 cap, multi-select, and stubborn isolation
  assert.deepEqual(byLabel(genericResult.fields,'最高学历').options.map(o=>o.label),['高中','大专','本科','硕士','博士','MBA','EMBA','其他'])
  const expectedMajors=Array.from({length:40},(_,i)=>`专业${String(i+1).padStart(2,'0')}`)
  assert.deepEqual(byLabel(genericResult.fields,'毕业专业类').options.map(o=>o.label),expectedMajors)
  assert.equal(byLabel(genericMap.field_catalog,'毕业院校').option_count,250)
  assert.match(byLabel(genericMap.field_catalog,'毕业院校').option_status,/超过 250/)
  assert.deepEqual(byLabel(genericResult.fields,'毕业院校').options,[],'超过 250 项的下拉框不在 lastResult 中发送截断列表')
  assert.equal(byLabel(genericMap.field_catalog,'掌握语言').component,'multi_select')
  assert.deepEqual(byLabel(genericResult.fields,'掌握语言').options.map(o=>o.label),['中文','英语','日语','法语'])
  assert.match(genericResult.warnings.join(' '),/未能安全收起/)
  assert.deepEqual(byLabel(genericResult.fields,'血型').options.map(o=>o.label),['A型','B型','O型','AB型'])
  assert.deepEqual(byLabel(genericResult.fields,'婚姻状况').options.map(o=>o.label),['未婚','已婚'])
  // Verify autofill across all new choice types & dropdowns (hidden radio/checkbox, switches, pills, AntD select, virtual scroll select, multi-select)
  const keyOf=name=>byLabel(genericResult.fields,name).field_key
  const fillPlan=[
    {field_key:keyOf('性别'),lines:['女'],source:'测试'},
    {field_key:keyOf('意向城市'),lines:['北京','深圳'],source:'测试'},
    {field_key:keyOf('是否接受调剂'),lines:['是'],source:'测试'},
    {field_key:keyOf('是否需要实习转正'),lines:['是'],source:'测试'},
    {field_key:keyOf('是否服从岗位分配'),lines:['是'],source:'测试'},
    {field_key:keyOf('期望工作性质'),lines:['实习'],source:'测试'},
    {field_key:keyOf('熟悉方向'),lines:['前端','算法'],source:'测试'},
    {field_key:keyOf('最高学历'),lines:['硕士'],source:'测试'},
    {field_key:keyOf('毕业专业类'),lines:['专业34'],source:'测试'},
    {field_key:keyOf('掌握语言'),lines:['中文','英语'],source:'测试'},
  ]
  await ui(`fillPanel.apply({items:${JSON.stringify(fillPlan)},expires_at:Date.now()/1000+60}).then(()=>true)`)
  assert.deepEqual(await web(`({
    gender: [...document.querySelectorAll('#gender-group input')].map(n=>n.checked),
    cities: [...document.querySelectorAll('#city-group input')].map(n=>n.checked),
    reloc: document.getElementById('reloc-chk').checked,
    swIntern: document.getElementById('sw-intern').getAttribute('aria-checked'),
    swAssign: document.getElementById('sw-assign').getAttribute('aria-checked'),
    pillSingle: [...document.querySelectorAll('#pill-single button')].map(b=>b.getAttribute('aria-pressed')),
    pillMulti: [...document.querySelectorAll('#pill-multi button')].map(b=>b.getAttribute('aria-pressed')),
    degree: document.querySelector('#antd-degree .ant-select-selection-item')?.textContent,
    major: document.querySelector('#el-major .el-input__inner').value,
    langs: [...document.querySelectorAll('#antd-lang .ant-select-selection-item')].map(n=>n.textContent),
    forbidden,
  })`),{
    gender:[false,true],
    cities:[true,false,true],
    reloc:true,
    swIntern:'true',
    swAssign:'true',
    pillSingle:['false','true','false'],
    pillMulti:['true','false','true'],
    degree:'硕士',
    major:'专业34',
    langs:['中文','英语'],
    forbidden:0,
  })
  assert.match(await text('#fill-status'),/已填写 10 项/,await ui('document.getElementById("fields").textContent'))
  pass('通用框选与下拉边界：隐藏原生单/多选、开关、胶囊按钮组、AntD/Element/虚拟滚动/多选/超250上限与难收起隔离及自动填写全部通过')
}
