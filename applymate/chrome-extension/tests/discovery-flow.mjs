import assert from 'node:assert/strict'
import {setTimeout as delay} from 'node:timers/promises'
export async function verifyDiscovery({navigate,web,ui,press,text,wait,copiedResult,pass}) {
  const ready=async()=>await text('#status')==='等待识别'
  const done=async()=>{const state=await text('#status');if(state==='识别失败')throw Error(await text('#feedback'));return /识别完成/.test(state)}
  async function run(button='#scan') {
    await press(button)
    await wait(done,'栏目探索结束')
    return copiedResult()
  }
  await navigate('/action-signals.html')
  await wait(ready,'打开添加与申请对照页')
  const signalCounts=()=>web('[opened,bad].map(el=>Number(el.value))')
  assert.equal((await run('#scan-only')).summary.total,1)
  assert.deepEqual(await signalCounts(),[0,0])
  const signals=await run()
  assert.deepEqual(await signalCounts(),[10,0])
  assert.deepEqual(await web(`[...document.querySelectorAll('[data-field-label]')].map(
    button=>button.previousElementSibling?.querySelectorAll('input').length)`), Array(10).fill(1))
  // The independent privacy filter can suppress a field under 社交账号.
  // Verify that its control was created even if it isn't in the returned list.
  const social=signals.discovery.modules.find(m=>m.title==='社交账号')
  assert.ok(social && (social.reason || social.field_labels.includes('个人主页')))
  assert.deepEqual(signals.fields.filter(f=>f.label!=='个人主页').map(f=>[f.group.replace(/ \d+$/,''),f.label]),[
    ['基本信息','姓名'],
    ['工作经历','公司名称'],['项目经历','项目名称'],['作品','作品链接'],['竞赛','竞赛名称'],
    ['资格证书','证书名称'],['语言能力','语种'],['自我评价','个人简介'],
    ['志愿服务','服务组织'],['专利信息','专利名称'],
  ])
  assert.deepEqual((await run()).fields,signals.fields)
  assert.deepEqual(await signalCounts(),[10,0])
  pass(`申请表样式：八个空栏和两种跨站变体各新增一次，十个危险反例未点击，重扫不重复。社交账号：${social.state}`)
  await navigate('/tencent-campus.html')
  await wait(ready,'打开模拟腾讯校招')
  await wait(()=>web('document.querySelectorAll(".send_box").length===14'),'加载校招栏目')
  await web(`document.querySelectorAll('.education_more').forEach(el=>el.previousElementSibling.querySelector('button').click());document.querySelectorAll('#add_btn').forEach(b=>{if(b.textContent==='添加获奖信息')b.click()})`)
  await wait(()=>web('document.querySelectorAll(".education_more")[1].offsetHeight && document.body.innerText.includes("奖项说明")'),'手动展开全部')
  const manualQQ=await run('#scan-only')
  console.log('腾讯全展开',manualQQ.summary,manualQQ.fields.filter(f=>f.group).length)
  await navigate('/tencent-campus.html?reset')
  await wait(ready,'重新打开腾讯校招')
  const qqCounts=()=>web('[opened,added,bad].map(n=>Number(n.value))')
  const staticQQ=await run('#scan-only')
  assert.deepEqual(await qqCounts(),[0,0,0])
  assert.equal(staticQQ.summary.total,55)
  const qq=await run()
  assert.deepEqual(await qqCounts(),[2,1,0])
  assert.deepEqual(qq.summary,{total:65,required:22,optional:43,unidentified:0})
  assert.deepEqual(qq.fields,manualQQ.fields,'自动探索和用户事先展开后扫描应完全一致')
  const education=['学历','学校名称','开始时间','结束时间','专业','GPA-BASE','导师','研究方向','论文']
  const project=['项目名称','在项目中担任的角色','开始时间','结束时间','至今','描述']
  const expected={
    内推串码:['内推串码'],简历附件:['简历附件'],
    基本信息:['个人照片','姓名','性别','证件类型','证件号码','电话区号','手机号码','当前所处地'],
    申请信息:['期望工作城市','除上述选择外，是否还接受其他城市分配'],
    '教育经历 1':education,'教育经历 2':education,
    '实习经历 1':['公司','职位','开始时间','结束时间','至今','描述'],
    '项目经历 1':project,'项目经历 2':project,'游戏经历 1':['游戏名称','游戏时长'],
    '获奖经历 1':['获奖类型','奖项名称','获奖时间','奖项说明'],
    AI应用技能:['请列出你常用的 AI 工具&模型','相关项目或作品链接'],
    语言能力:['外语考试/等级','外语考试分数','开发语言'],作品:['作品名称','个人主页链接'],
    证明人:['以上资料证明人','证明人身份','联系电话'],其他信息:['补充信息'],
  }
  assert.deepEqual(qq.fields.map(f=>[f.group,f.label]),Object.entries(expected).flatMap(([g,fields])=>fields.map(label=>[g,label])))
  assert.deepEqual(qq.fields.filter(f=>f.type==='radio').map(f=>f.options.map(o=>o.label)),[['男','女'],['是','否']])
  assert.deepEqual(qq.fields.filter(f=>f.type==='file').map(f=>f.label),['简历附件','个人照片'])
  assert.ok(qq.fields.filter(f=>['至今','导师'].includes(f.label)).every(f=>!f.required))
  assert.equal(qq.discovery.modules.length,14)
  assert.equal(qq.discovery.modules.find(m=>m.section_title==='获奖信息').section_type,'award')
  assert.equal(qq.discovery.modules.find(m=>m.section_type==='project').current_instance_count,2)
  assert.equal(qq.discovery.modules.find(m=>m.section_type==='education').current_instance_count,2)
  assert.equal(qq.discovery.snapshots.length,0)
  const headings=await ui('[...document.querySelectorAll(".scan-group strong")].map(el=>el.textContent)')
  assert.deepEqual(headings,await web('[...document.querySelectorAll(".send_title > span")].map(el=>el.textContent)'))
  const qqText=await text('#fields')
  for(const label of ['无项目经历','邮箱 · 官网已锁定','感兴趣的部门','愿意接收腾讯子公司的校招信息推送']) assert.ok(qqText.includes(label),label)
  assert.doesNotMatch(qqText,/PRIVATE_|未填写|密码或提取码/)
  assert.equal(await ui('review.manual.length'),7)
  assert.equal(await ui('lastResult.fields.length'),65)
  assert.deepEqual((await run()).fields,qq.fields)
  assert.deepEqual(await qqCounts(),[2,1,0])
  pass('腾讯模拟页：静态 55 → 动态 65，手动展开与自动探索逐项一致，14 栏、22 必填、7 项仅查看、重扫无重复')
  await web(`document.querySelectorAll('.send_box').forEach(box=>{
    if(box.querySelector('.send_title span').textContent==='获奖信息'){
      box.querySelector('.info_list').remove();box.classList.add('hide_box')
    }
  })`)
  const noAwards=await run()
  assert.equal(noAwards.discovery.modules.find(m=>m.section_type==='award').state,'待处理')
  assert.deepEqual(await qqCounts(),[2,1,0])
  pass('腾讯模拟页：无经历栏不自动创建，部门弹窗、推送开关、上传和删除均未点击')
  await navigate('/first-scan.html')
  await wait(ready,'首次识别校招页面')
  await wait(()=>web('document.readyState==="complete"'),'测试页加载')
  const tally=()=>web('[contestCount,opened,bad].map(el=>Number(el.textContent))')
  assert.deepEqual(await tally(),[0,0,0])
  const first=await run()
  console.log('首次探索',await tally(),first.discovery.modules,first.summary)
  assert.deepEqual(await tally(),[1,9,0])
  assert.equal(first.summary.total,13)
  assert.equal(first.discovery.snapshots.length,0)
  const competitionModule=first.discovery.modules.find(module=>module.title==='竞赛')
  assert.equal(competitionModule.section_type,'competition')
  assert.equal(competitionModule.repeatable,true)
  assert.equal(competitionModule.current_instance_count,1)
  assert.deepEqual(competitionModule.field_labels,['竞赛名称','参赛角色','竞赛描述'])
  assert.equal(competitionModule.fields[0].section_instance_index,1)
  assert.equal(competitionModule.fields[0].visibility,'visible')
  assert.equal(competitionModule.fields[0].enabled,true)
  for(const [group,labels] of Object.entries({竞赛:['竞赛名称','参赛角色','竞赛描述'],自我评价:['个人简介'],志愿服务:['服务组织','服务时长'],学术论文:['论文题目'],科研成果:['成果标题'],海外交流:['交流院校'],校园活动:['活动名称'],专利信息:['专利名称'],培训经历:['课程名称']})) {
    assert.deepEqual(first.fields.filter(f=>f.group?.replace(/ \d+$/,'')===group).map(f=>f.label),labels,group)
  }
  assert.equal((await run()).summary.total,13)
  assert.deepEqual(await tally(),[1,9,0])
  pass('04：不做静态预扫，直接展开九个栏目，图标竞赛只建一条，未触发保存、删除、重复新增或提交')
  await web(`(()=>{
    document.body.innerHTML='<form><section><h3>竞赛经历</h3><button type="button" id="plus">＋</button><div hidden id="panel"><label>竞赛名称<input></label></div></section>'+
      '<section><h3>相关课程</h3><div class="collapse-header" style="cursor:pointer">相关课程</div><div style="display:none"><label>课程名称<input></label></div></section>'+
      '<section><h3>论文发表</h3><button type="button" aria-expanded="false" aria-label="展开论文发表"></button><div hidden><label>论文标题<input></label></div></section>'+
      '<section><h3>作品</h3><label>类型<select><option>其他</option></select></label><div hidden><input aria-label="其他类型"></div><button type="button">＋</button></section></form>'+
      '<section><h3>购物车</h3><button type="button">＋</button></section>'
    window.changes=0;window.traps=0
    document.querySelectorAll('button,.collapse-header').forEach(el=>el.onclick=()=>{
      const content=el.nextElementSibling
      if(!content || !content.querySelector('input') || (content.style.display!=='none' && !content.hidden)){window.traps++;return}
      window.changes++;content.hidden=false;content.style.display='block';el.setAttribute('aria-expanded','true')
    })
  })()`)
  const mounted=await run()
  assert.deepEqual(mounted.fields.map(f=>f.label),['竞赛名称','课程名称','论文标题','类型'])
  assert.equal((await run()).summary.total,4)
  assert.deepEqual(await web('[window.changes,window.traps]'),[3,0])
  pass('已挂载的隐藏字段：无 aria-controls 加号、折叠标题、无文字展开按钮；条件字段与非表单加号不点击')
  await navigate('/discovery.html')
  await wait(ready,'打开第一阶段测试页')
  await wait(()=>web('document.readyState==="complete"'),'加载嵌入表单')
  const counters=()=>web('[contestN,projectN,unsafe].map(el=>Number(el.textContent))')
  const baseline=await run('#scan-only')
  assert.equal(baseline.fields.length,4)
  assert.deepEqual(await counters(),[0,0,0])
  const result=await run()
  const names=result.fields.map(f=>f.label)
  console.log('栏目识别',result.summary,result.discovery.modules.map(m=>[m.title,m.state]),names,result.warnings)
  assert.equal(await text('#status'),'部分识别完成')
  assert.deepEqual(await counters(),[1,1,0])
  assert.deepEqual(result.summary,{total:18,required:4,optional:14,unidentified:0})
  assert.equal(result.discovery.live,17)
  assert.equal(result.discovery.snapshots.length,1)
  assert.equal(result.discovery.modules.length,16)
  const snapshot=result.fields.find(f=>f.field_key.startsWith('snapshot_'))
  assert.equal(snapshot.label,'奖项名称');assert.ok(!snapshot.locator)
  assert.equal(await ui('lastResult.fields.length'),17)
  assert.equal(await ui('document.querySelectorAll("#fields details").length'),18)
  for(const [title,labels] of Object.entries({竞赛:['竞赛名称','参赛角色','竞赛描述'],研究方向:['研究课题'],作品:['作品链接'],社交账号:['个人主页'],语言能力:['语种'],实习经历:['实习单位'],工作经历:['公司名称'],项目经历:['项目名称','项目角色']})) {
    assert.deepEqual(result.fields.filter(f=>f.group?.replace(/ \d+$/,'')===title).map(f=>f.label),labels)
  }
  assert.match(await text('#fields'),/自动保存/)
  assert.match(await text('#warnings'),/跨域/)
  assert.equal(await web('document.querySelector("#choice").selectedIndex'),0)
  pass('静态 4 → 累计 18；嵌套折叠、同名按钮、异步首栏、滚动、同源子页、开放组件、互斥标签快照；不传快照至填写')
  await press('#pending-only')
  assert.equal(await ui('document.querySelectorAll(".scan-group:not([hidden])").length'),4)
  await press('#pending-only')
  const again=await run()
  assert.equal(again.summary.total,18)
  assert.deepEqual(await counters(),[1,1,0])
  await web('choice.selectedIndex=1;choice.dispatchEvent(new Event("change"))')
  const group='[...document.querySelectorAll(".scan-group")].find(node=>node.querySelector("strong").textContent==="志愿服务")'
  await ui(`${group}.querySelector('.module-toggle').click()`)
  await ui(`${group}.querySelector('.module-actions button').click()`)
  await wait(async()=>/已定位栏目/.test(await text('#fields')),'栏目定位')
  await ui(`${group}.querySelector('.module-actions button:last-child').click()`)
  await wait(async()=>await text('#total')==='19','单栏复扫')
  const extra=await copiedResult()
  assert.ok(extra.fields.some(f=>f.label==='补充说明'))
  assert.equal(extra.discovery.snapshots.length,1)
  assert.deepEqual(await counters(),[1,1,0])
  pass('待处理筛选、幂等重扫、定位栏目、条件由用户选择、单栏重扫 19 项、未触发危险动作')
  await web('failure.click()')
  await run()
  assert.equal(await web('Number(tries.textContent)'),2)
  assert.match(await text('#fields'),/未确认出现新字段/)
  await web('popup.click()')
  await run()
  assert.equal(await web('document.querySelector("dialog").open'),true)
  assert.deepEqual(await counters(),[1,1,0])
  assert.match(await text('#warnings'),/弹窗/)
  pass('无响应展开只试两次，弹窗停下，不确认、不保存、不提交')
  await navigate('/competitions.html')
  await wait(ready,'独立竞赛页')
  const contest=await run()
  assert.equal(contest.summary.total,2)
  assert.equal(await web('window.added'),1)
  assert.equal(await text('#status'),'识别完成')
  assert.equal(await web('window.unsafe'),0)
  pass('没有主简历也能识别纯文字竞赛入口，创建一条空记录')
  await web(`(()=>{
    document.body.innerHTML='<form><div><div><div>竞赛</div><div>请填写竞赛记录</div></div><span style="cursor:pointer">＋</span></div>'+
      '<details name="resume" open><summary>教育经历</summary><label>学校名称<input></label></details>'+
      '<details name="resume"><summary>校园经历</summary><label>社团名称<input></label></details>'+
      '<section><h2>项目经历</h2><button type="button">＋</button><button type="button">添加项目经历</button></section>'+
      '<section><h2>获奖经历</h2><button type="button" title="删除记录">＋</button></section></form>'
    document.querySelector('span').onclick=e=>{e.target.insertAdjacentHTML('beforebegin','<label>竞赛名称<input></label>')}
    document.querySelectorAll('button').forEach(b=>b.onclick=()=>window.unsafe++)
  })()`)
  const accordion=await run()
  assert.equal(accordion.summary.total,3)
  assert.deepEqual(accordion.fields.map(f=>f.label).sort(),['学校名称','社团名称','竞赛名称'].sort())
  assert.equal(accordion.discovery.snapshots.length,1)
  assert.match(await text('#fields'),/多个添加入口/)
  assert.equal(await web('window.unsafe'),0)
  pass('无标准按钮的纯加号，互斥折叠切换，歧义入口和伪装删除控件不点击')
  await navigate('/dynamic.html')
  await wait(ready,'切换到动态招聘表单')
  assert.equal((await run('#scan-only')).summary.total,11)
  const dynamic=await run()
  console.log('多栏重绘结果',dynamic.summary,dynamic.discovery.modules)
  assert.equal(dynamic.summary.total,28)
  assert.deepEqual(await web(`['education','projects','work','awards','certs','skills','languages'].map(id=>document.getElementById(id).querySelectorAll('[data-repeat-row]').length)`),[1,1,1,1,1,1,1])
  assert.equal(await web('window.changes'),6)
  assert.equal(await web('window.unsafe'),0)
  pass('重绘表单 11 → 28，六个空栏目各建一条，原项目保留一条')
  await navigate('/discovery.html')
  await wait(ready,'复位')
  await press('#scan')
  await wait(()=>ui('!document.querySelector("#task").hidden'),'探索进度')
  await press('#pause');await delay(420)
  const paused=await counters();await delay(430);assert.deepEqual(await counters(),paused)
  await press('#cancel');await wait(async()=>await text('#status')==='已停止','取消探索')
  assert.deepEqual(await counters(),[0,0,0])
  pass('探索暂停与取消，不继续建栏')
}
