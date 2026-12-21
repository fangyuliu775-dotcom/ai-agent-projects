import assert from 'node:assert/strict'

// Independent gold labels, not inferred from the fixture DOM or production dictionary.
export async function verifySectionMap({navigate,web,ui,press,text,wait,pass}) {
  const labels = ['招聘信息来源','简历附件','基本信息','教育经历','实习经历','校园经历','项目经历','荣誉奖励','论文/期刊','发明成果专利','语言/证书/技能','其他信息']
  async function open(path) {
    await navigate('/'+path)
    await wait(async()=>await text('#status')==='等待识别' && await web(`location.pathname==='/${path}' && document.readyState==='complete'`),path)
  }
  async function scan() {
    const rev=await ui('revision')
    await press('#scan-only')
    await wait(()=>ui(`revision>${rev} && !scanning`),'只读扫描结束')
    assert.notEqual(await text('#status'),'识别失败')
    const result=await ui('surveyResult(lastResult)')
    assert.ok(result)
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE_|银行卡/)
    assert.equal(await ui('"page_map" in lastResult'),false,'桌面协议不包含只读结构')
    const map=result.page_map
    if(!map) console.log('旧版分组：',await ui('[...document.querySelectorAll(".module-toggle strong")].map(el=>el.textContent)'))
    assert.ok(map,'缺少只读栏目地图')
    assert.equal(map.version,1)
    const ids=map.sections.map(s=>s.section_id)
    assert.equal(new Set(ids).size,ids.length)
    assert.deepEqual([...map.sections.flatMap(s=>s.instances.flatMap(i=>i.field_keys)),...map.unassigned_field_keys].sort(),result.fields.map(f=>f.field_key).sort())
    assert.equal(await ui('document.querySelectorAll("#fields details").length'),result.fields.length)
    return map
  }
  const titles=map=>map.sections.map(s=>s.original_title)
  await open('section-map.html')
  const first=await scan()
  assert.deepEqual(titles(first),labels)
  assert.equal(first.field_catalog.length,4)
  const attachments=first.field_catalog.filter(f=>f.section_id===first.sections[1].section_id)
  assert.deepEqual(attachments.map(f=>f.compound?.kind),['attachment'])
  assert.match(await text('#coverage'),/12 个栏目 · 8 个添加候选/)
  assert.ok(first.sections.flatMap(s=>s.actions).every(a=>!a.executed && a.authorization==='not_evaluated'))
  assert.deepEqual(first.sections.map(s=>s.actions.length),[0,0,0,1,1,1,1,1,1,1,1,0])
  assert.deepEqual(first.sections[10].section_types,['language','certificate','skills'])
  assert.equal(first.unassigned_field_keys.length,0)
  assert.deepEqual(await ui('[...document.querySelectorAll(".module-toggle strong")].map(el=>el.textContent)'),labels)
  assert.deepEqual(await scan(),first)
  await web(`document.querySelectorAll('[class]').forEach((el,i)=>el.className='random'+i)`)
  assert.deepEqual(await scan(),first)
  assert.equal(await web('document.querySelector("output").value'),'0')
  pass('01-01/06/08/10：京东结构 12 栏、8 个只读添加候选；复合分类、随机样式、三次扫描零操作')
  await open('section-tree.html')
  const tree=await scan()
  assert.deepEqual(titles(tree),['教育背景','研究方向','科研经历','研究方向','竞赛经历','海外交流及跨文化经历','Academic History','社会调研','作品集','公益创新','语言/证书/技能','项目经历'])
  const s=tree.sections
  assert.equal(s[1].parent_id,s[0].section_id);assert.equal(s[3].parent_id,s[2].section_id)
  const byName=await ui('Object.fromEntries(lastResult.fields.map(f=>[f.label,f.field_key]))')
  assert.deepEqual(s[1].instances[0].field_keys,[byName['研究课题']]);assert.deepEqual(s[3].instances[0].field_keys,[byName['实验方法']])
  assert.deepEqual([s[4].state,s[7].state,s[8].state],['collapsed','collapsed','collapsed'])
  assert.equal(s[5].section_type,'other');assert.equal(s[6].section_type,'education')
  assert.equal(await web('window.changes'),0)
  pass('01-02/03/04/05/07/09：同名子栏目不合并、折叠和空栏保留、未知和英文标题、排除导航广告与隐私')
  // A SPA without form tags, semantic headings or usable navigation links.
  await web(`(()=>{
    document.querySelector('form').outerHTML='<main><div>'+['基本信息','海外交流及跨文化经历','项目经历','荣誉奖励'].map((name,i)=>
      '<div><div><span>'+name+'</span></div><div>'+(i===0?'<label>学校<input></label>':i===2?'<a role="button">+ 添加</a>':'')+'</div></div>').join('')+'</div></main>'
  })()`)
  assert.deepEqual(titles(await scan()),['基本信息','海外交流及跨文化经历','项目经历','荣誉奖励'])
  await web(`document.querySelector('main').innerHTML='<form><h3>Work Experience</h3><label>Employer<input></label><h3>Projects</h3><label>Title<input></label></form>'`)
  const flat=await scan()
  assert.deepEqual(titles(flat),['Work Experience','Projects'])
  assert.deepEqual(flat.sections.map(s=>s.instances.flatMap(i=>i.field_keys).length),[1,1])
  await web(`document.querySelector('main').innerHTML='<form><section><div><h3>项目经历</h3></div><label>项目名称<input></label></section><section><h2><button aria-expanded="false" type="button">创新与设计</button></h2></section></form>'`)
  const wrapped=await scan()
  assert.deepEqual(titles(wrapped),['项目经历','创新与设计'])
  assert.equal(wrapped.sections[0].instances.length,1)
  assert.equal(wrapped.sections[1].state,'collapsed')
  // Generic career sites may use labels that are not in the small identity
  // dictionary. Once the section title itself is verified, those fields must
  // still remain under that section after the full "重新识别" pass.
  await open('generic-fields.html')
  await press('#scan')
  await wait(()=>ui('!scanning'),'通用栏目重新识别')
  assert.match(await text('#status'),/识别完成/)
  assert.equal(await ui('lastResult.fields.length'),2)
  assert.deepEqual(await ui('lastResult.fields.map(f=>[f.label,f.group])'),[
    ['成果标题','项目经历'],['职责概述','项目经历'],
  ])
  assert.deepEqual(await ui('lastResult.fields.map(f=>f.semantic_key)'),[
    'project_name','project_role',
  ])
  pass('通用栏目：字段标签未命中词典时，仍按已确认栏目根节点归栏')
  await open('first-scan.html')
  const icon=await scan()
  assert.equal(icon.sections.filter(s=>s.section_type==='competition').length,1)
  assert.equal(await web('Number(opened.textContent)+Number(bad.textContent)'),0)
  await open('discovery.html')
  const cross=await scan()
  for (const title of ['实习经历','工作经历','教育经历','语言能力','社交账号','技能']) {
    const section=cross.sections.find(s=>s.original_title===title)
    assert.equal(section?.state,'collapsed',title)
  }
  assert.equal(cross.sections.find(s=>s.original_title==='语言能力').locator.steps[0].kind,'frame')
  assert.equal(cross.sections.find(s=>s.original_title==='社交账号').locator.steps[0].kind,'shadow')
  pass('无表单标签的重复卡片、平铺标题、折叠与互斥标签、同源子页和开放组件')
  await open('tencent-campus.html')
  const qq=await scan()
  assert.equal(qq.sections.length,14);assert.equal(qq.unassigned_field_keys.length,0)
  assert.equal(qq.sections.find(s=>s.section_type==='education').instances.length,2)
  assert.equal(qq.sections.find(s=>s.section_type==='project').instances.length,2)
  assert.equal(await text('#total'),'55')
  await open('competitions.html')
  assert.deepEqual(titles(await scan()),['竞赛']);assert.equal(await web('added+unsafe'),0)
  pass('腾讯结构 14 栏 55 项、两段教育和两段项目；纯空竞赛页 1 栏 0 项，未新增')
}
