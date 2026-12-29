import assert from 'node:assert/strict'

export async function verifyComponentProbes({navigate,web,ui,press,text,wait,pass}) {
  await navigate('/component-probes.html')
  await wait(async()=>await text('#status')==='等待识别' && await web('document.readyState==="complete" && !!document.getElementById("odd")'),'打开匿名组件页')
  assert.equal(await ui("document.querySelectorAll('#explore-empty').length"),0)
  const names=['学校类型','学校所在省','学校所在市','学位','专业方向','学校名称','学历','研究领域','培养方式','毕业院系','专业类别','院校性质']
  const dates=['工作开始日期','离职月份','开始时间','结束时间','报到日期','签约日期']
  for(let repeat=0;repeat<2;repeat++){
    const rev=await ui('revision')
    await ui('scan().then(()=>true)')
    await wait(()=>ui('revision>'+rev+' && !scanning'),'统一入口扫描')
    const map=await ui('pageMap')
    assert.ok(map,await text('#feedback'))
    assert.equal(map.mode,'read_only')
    const fields=map.field_catalog
    assert.deepEqual(fields.map(f=>f.field_label),[...names,...dates,'办公地点','参与形式','意向城市','研究方向类别','发证日期','开始时间','结束时间'])
    assert.ok(fields.slice(0,12).every(f=>f.section_id===map.sections[0].section_id && ['combobox','select'].includes(f.field_type)))
    assert.equal(fields[8].component,'search_select')
    assert.equal(fields[10].component,'cascader')
    assert.deepEqual(fields.slice(12,18).map(f=>f.component),[...Array(5).fill('date_picker'),'date'])
    assert.equal(fields[13].required,true)
    assert.deepEqual(fields.slice(14,16).map(f=>f.compound?.role),['start','end'])
    assert.equal(fields[18].component,'combobox')
    assert.equal(fields[19].component,'unknown')
    assert.ok([7,9,19].every(i=>fields[i].review_only))
    assert.deepEqual(fields.slice(-4).map(f=>f.component),['combobox','date_picker','date_picker','date_picker'])
    const payload=await ui('scanForDesktop()')
    assert.ok([7,9,19].every(i=>!payload.fields.some(f=>f.field_key===fields[i].field_id)))
    assert.deepEqual(payload.fields.map(f=>f.field_key),fields.filter(f=>!f.review_only).map(f=>f.field_id))
    assert.equal(payload.fields.length,payload.summary.total)
    assert.equal(payload.summary.required,payload.fields.filter(f=>f.required).length)
    assert.doesNotMatch(await ui('JSON.stringify({lastResult,pageMap})'),/PRIVATE_|验证码|密码/)
    assert.equal(await ui('document.querySelectorAll(".field-name").length'),25)
    assert.equal(await web('+hits.value'),0)
  }
  await press('.scan-group:nth-child(2) .module-toggle')
  await press('.scan-group:nth-child(2) details summary')
  await press('.scan-group:nth-child(2) details .field-body button')
  await wait(async()=>/已定位/.test(await text('.scan-group:nth-child(2) details .field-body button')),'只读日期控件可定位')
  assert.equal(await web('+hits.value'),0)
  await web(`document.querySelector('form').innerHTML=
    '<section><h2>实践成果</h2><div><span>成果分类</span><div><span>请选择</span><i class="arrow-down"></i></div></div><button type="button">添加</button></section>'+
    '<section><h2>外部培训</h2><div><label>结业时间</label><div><span>请选择</span><i class="calendar"></i></div></div><button type="button">新增</button></section>'`)
  const rev=await ui('revision')
  await press('#scan')
  await wait(()=>ui('revision>'+rev+' && !scanning'),'仅含推断组件的栏目')
  assert.equal(await ui('pageMap.mode'),'smart')
  assert.deepEqual(await ui('pageMap.sections.map(s=>[s.instances.length,s.actions.length])'),[[1,1],[1,1]])
  assert.equal(await web('+hits.value'),0)
  assert.equal(await ui('scanForDesktop().fields.length'),0)
  pass('已有自定义选择器的栏目不会重复添加，未确认的字段不发送到桌面')
  pass('25 个可见位置含 12 种下拉结构、日期区间与未知组件，内部静态识别与定位无误点')
}
