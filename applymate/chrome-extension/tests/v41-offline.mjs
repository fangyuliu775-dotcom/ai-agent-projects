// Synthetic DOM only. Run the actual distiller, binder, calendar parser, fill loop and final verifier.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
const source=file=>fs.readFileSync(new URL('../'+file,import.meta.url),'utf8')
for(const file of ['rows.js','v3/field-policy.js','v3/verify.js','v2/overlay.js','v2/distiller.js','v2/runner.js'])
  vm.runInThisContext(source(file),{filename:file})
const interact=vm.runInThisContext(source('fill.js').split('const fillPanel =')[0]+';interactWithForm')
const policy=globalThis.applyMatePolicy, verify=globalThis.applyMateVerify, ov=globalThis.applyMateOverlay
const runner=globalThis.applyMateV2Runner
globalThis.CSS={escape:s=>s}
globalThis.location=new URL('https://example.test/form')
globalThis.MutationObserver=class {observe(){} disconnect(){} takeRecords(){return []}}
globalThis.MouseEvent=globalThis.KeyboardEvent=class extends Event {}
globalThis.NodeFilter={SHOW_ELEMENT:1}
globalThis.applyMateTask={check:async()=>true,live:()=>true}
const style={display:'block',visibility:'visible',opacity:1,clip:'auto',content:'',cursor:'auto',transform:''}
globalThis.document={defaultView:{getComputedStyle:()=>style},title:'测试岗位',documentElement:{outerHTML:''},
  querySelectorAll:s=>document.body.querySelectorAll(s),getElementById:id=>document.body.nodes.find(n=>n.id===id),
  createTreeWalker:parent=>{const nodes=parent.nodes;return {nextNode:()=>nodes.shift()}}}
class Element {
  constructor(tag,attrs={},txt='',children=[]){
    Object.assign(this,{attrs,localName:tag,nodeType:1,children,text:txt,isConnected:true,
      type:attrs.type || (tag==='input'?'text':tag),readOnly:'readonly' in attrs,_value:attrs.value||'',
      id:attrs.id,name:attrs.name,className:attrs.class||'',ownerDocument:document,labels:[],options:[],childElementCount:children.length})
    children.forEach((n,i)=>{n.parentElement=this;n.previousElementSibling=children[i-1]})
  }
  get nodes(){return this.children.flatMap(n=>[n,...n.nodes])}
  get childNodes(){return this.text ? [{nodeType:3,data:this.text},...this.children] : this.children}
  get textContent(){return this.text+this.children.map(c=>c.textContent).join('')}
  get value(){return this._value}
  set value(v){this._value=v}
  getAttribute(k){return this.attrs[k]??null}
  hasAttribute(k){return k in this.attrs}
  getRootNode(){return document}
  querySelectorAll(s){return this.nodes.filter(n=>n.matches(s))}
  querySelector(s){return this.querySelectorAll(s)[0] || null}
  matches(s){
    return s.split(',').some(t=>{
      t=t.trim().replace(/^:scope > /,'')
      if(t==='*'||t===this.localName||t===':disabled'&&this.disabled)return true
      if(t.startsWith('input:not('))return this.localName==='input'
      const m=t.match(/^([a-z]+)?\[([a-z-]+)(?:="?([a-z-]+)"?)?\]$/)
      return m&&(!m[1]||m[1]===this.localName)&&this.hasAttribute(m[2])&&(!m[3]||this.attrs[m[2]]===m[3])
    })
  }
  closest(s){return this.matches(s)?this:this.parentElement?.closest(s)||null}
  contains(el){return this===el || this.nodes.includes(el)}
  cloneNode(){return new Element(this.localName,{...this.attrs},this.text)}
  getBoundingClientRect(){return {width:80,height:30,left:0,top:this.localName==='table'?60:5}}
  getClientRects(){return [this.getBoundingClientRect()]}
  checkVisibility(){return this.isConnected}
  addEventListener(){} dispatchEvent(){} focus(){} scrollIntoView(){} click(){this.onclick?.()}
}
const el=(...args)=>new Element(...args)
const hidden=['出生日期','健康状况','政治面貌','身份证号码','期望薪资','民族','宗教信仰','婚育情况','残障情况','紧急联系人','详细住址','签名','授权声明','验证码','家庭成员','银行卡号','emergencyContact','dateOfBirth','address-line1']
for(const label of hidden)assert.ok(policy.sensitive(label),label)
const wrap=(label,input)=>el('div',{},'',[el('label',{},label),input])
const combo=el('input',{role:'combobox',placeholder:'请选择',readonly:'',value:'LOCAL_ONLY'})
const native=el('select',{'aria-label':'工作模式'})
native.options=['A','B','中央民族大学'].map(v=>el('option',{value:v},v))
const list=el('input',{list:'courses','aria-label':'课程'})
list.list={options:[{value:'数学'},{value:'英语'}]}
const action=el('button',{type:'button'},'请选择岗位方向')
const date=el('input',{type:'text',readonly:'',placeholder:'YYYY年MM月DD日'})
document.body=el('body',{},'',[el('form',{},'',[
  wrap('学历',combo),wrap('岗位方向',action),native,list,wrap('毕业日期',date),
  ...hidden.map((key,i)=>wrap(key,el('select',{name:'private'+i},'SECRET_'+i))),
  el('input',{name:'birthDate',value:'LOCAL_DOB'}),el('input',{placeholder:'邮箱'})
])])
const distill=globalThis.applyMateV2Distill(true)
assert.ok(!JSON.stringify(distill).includes('LOCAL_'))
assert.ok(!JSON.stringify(distill).includes('SECRET_'))
assert.ok(distill.outline.some(l=>l.includes('中央民族大学')))
const outbound=JSON.stringify(distill).replaceAll('中央民族大学','')
assert.ok(hidden.every(l=>!outbound.includes(l)))
assert.ok(distill.privateCount>=hidden.length)
assert.equal(distill.controls.length,5,JSON.stringify(distill.controls))
const ids=distill.controls.map(d=>d.id)
const merged=policy.reconcile({fields:[
  {label:'学历',field_id:'f1',control_node_ids:ids.slice(0,2),field_type:'text'},
  {label:'出生年月',field_id:'f2',control_node_ids:['e999'],field_type:'text'}]},distill.controls)
assert.equal(merged.fields.length,5)
assert.equal(merged.fields[1].label,'岗位方向')
const scanned=runner.bindV2Result(merged,{f1:{options:['本科','硕士'],complete:true}})
assert.deepEqual(scanned.result.fields.map(f=>f.type),['combobox','combobox','select','combobox','text'])
assert.deepEqual(scanned.result.fields.map(f=>f.options.length),[2,0,3,2,0])
assert.equal(scanned.result.fields[2].options[2].label,'中央民族大学')
assert.equal(scanned.result.fields[4].label,'毕业日期')
assert.equal(scanned.result.fields[3].options[0].label,'数学')
assert.ok(!JSON.stringify(scanned.result).includes('SECRET_'))
console.log('PASS: pre-model privacy, merged and missing dropdowns, native, datalist and empty fields')
const june={options:Array.from({length:12},(_,index)=>({value:String(index),index,text:(index+1)+'月'}))}
assert.equal(ov.monthOption(june,6).index,5)
for (const hint of ['YYYY年MM月DD日','YYYY-MM-DD','YYYY/MM/DD','MM/DD/YYYY','DD.MM.YYYY','YYYYMMDD']) {
  const wanted=verify.parse('2028-02-09')
  assert.ok(verify.dateMatches(verify.format(wanted,hint),wanted,'date',hint),hint)
}
assert.equal(verify.parse('2027年2月29号'),null)
const calendar=(labelled=true)=>{
  const days=[28,29,30,31,...Array.from({length:29},(_,i)=>i+1),1,2,3,4,5,6,7,8,9]
  const cells=days.map((day,i)=>{
    const button=el('button',labelled?{'data-date':'2028-'+(i<4?'01':i<33?'02':'03')+'-'+String(day).padStart(2,'0')}:{},String(day).padStart(2,'0'))
    return el('td',{},'',[button])
  })
  return el('div',{},'',[el('span',{},'2028年二月'),el('table',{},'',cells)])
}
for (const labelled of [true,false]) {
  const p=ov.distillCalendar(calendar(labelled)).panels[0]
  assert.equal(p.year,2028)
  assert.equal(p.month,2)
  assert.deepEqual(p.dayCells.map(d=>d.day),Array.from({length:29},(_,i)=>i+1))
  assert.equal(p.dayCells.filter(d=>d.day===9).length,1)
}
console.log('PASS: zero-based month menus, labelled/unlabelled leap grids, leading zeros and adjacent months')
const onlyDate=scanned
const popup=calendar()
let open=false,clicks=0
date.onclick=()=>{open=true}
popup.children[1].children[12].children[0].onclick=()=>{clicks++;date.value='2028年02月09日';open=false}
const captureOverlayDiff=ov.captureOverlayDiff
ov.captureOverlayDiff=()=>({findAnyOpen:()=>open?[popup]:[],findNew:()=>open?[popup]:[],stop(){}})
const key=onlyDate.result.fields[4].field_key
const outcome=await interact([{field_key:key,confirmed:true,lines:['2028-02-09']}],Date.now()+5000,location.href,'day',true,true)
assert.equal(outcome.results[key],'filled',JSON.stringify(outcome.results))
assert.equal(clicks,1)
assert.equal(applyMateAudit.run([key])[key],'verified')
date.value='2028年02月08日'
assert.equal(applyMateAudit.run([key])[key],'mismatch')
console.log('PASS: production fill clicks only February 9, verifies day, detects reset to February 8')


export { el, interact, policy, verify, ov, runner, captureOverlayDiff }
