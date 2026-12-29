// Run with node. No browser profile, credentials or real applicant data.
import assert from 'node:assert/strict'
import vm from 'node:vm'
import fs from 'node:fs'
const src = name => fs.readFileSync(new URL('../' + name, import.meta.url), 'utf8')
globalThis.location = {href:'https://example.test/jobs'}
globalThis.document = {title:'模拟页面'}
globalThis.MutationObserver = class { observe() {} disconnect() {} takeRecords(){return []} }
globalThis.applyMateTask = {check:async()=>true, live:()=>true}
for (const file of ['rows.js','v3/verify.js','v2/runner.js']) vm.runInThisContext(src(file))
const verify = globalThis.applyMateVerify
const runner = globalThis.applyMateV2Runner
const interact = vm.runInThisContext(src('fill.js').split('const fillPanel =')[0] + '\ninteractWithForm')
class Control {
  constructor(type, options=[]) {
    this.type=type;this.isConnected=true;this._value='';this.multiple=false
    this.options=options.map((text,index)=>({getAttribute:()=>null, matches:()=>false,
      value:text,label:text,textContent:text,text,index,selected:false}))
  }
  matches(s) {
    return s.split(',').some(x=>x==='input' && ['month','date'].includes(this.type) ||
      x==='select' && this.type==='select' || x==='[role="combobox"]' && this.type==='combobox')
  }
  set value(t){this._value=t}
  get value(){return this._value}
  querySelector(){return null}
  querySelectorAll(){return []}
  getAttribute(){return null}
  getRootNode(){return document}
  addEventListener(){}
  closest(){return null}
  dispatchEvent(){}
}
const labels = n=>Array.from({length:n},(_,i)=>'学校'+(i+1))
assert.equal(verify.liveCandidates(labels(1800),['学校1799'])[0],'学校1799')
const elements = [new Control('select',labels(700)),new Control('month'),new Control('date'),
  new Control('date'),new Control('date'),new Control('date'),new Control('date'),...Array.from({length:12},()=>new Control('combobox'))]
elements[0].multiple=true
const fields=elements.map((el,i)=>({label: i===0?'学校':i<7?'结束日期':'院校',field_type:el.type,
  field_id:'c'+i,control_node_ids:['e'+i],options: i===0?labels(30):[]}))
const indexed = fields.map((f,i)=>['e'+i,{el:elements[i],locator:{steps:[{selector:'div:nth-of-type('+(i+1)+')',kind:'element'}]}}])
globalThis.applyMateV2State={nodeMap:new Map(indexed)}
const probes = Object.fromEntries(fields.slice(7).map((f,i)=>[f.field_id,{complete:i!==0,options:labels(i===0?70:280)}]))
const {result:lastResult,pageMap}=runner.bindV2Result({fields},probes)
const panel=src('panel.js')
const wire = vm.runInNewContext(panel.slice(panel.indexOf('function scanForDesktop'),panel.indexOf('function showResult'))+';scanForDesktop()',{pageMap,lastResult})
assert.equal(wire.fields[0].options.length,700)
assert.equal(wire.fields[0].multiple,true)
assert.equal(wire.fields[7].options.length,70)
assert.equal(wire.fields[7].collection_status,'partial')
assert.equal(wire.fields.at(-1).options.length,280)
assert.equal(wire.fields.at(-1).collection_status,'complete')
assert.equal(verify.parse('2023-02-29'),null)
assert.equal(verify.parse('2024-02-29').day,29)
assert.equal(verify.dateMatches('2028-06',verify.parse('2028-06-09')),false)
assert.equal(verify.dateMatches('2028-06',verify.parse('2028-06-09'),'month'),true)
assert.equal(verify.dateMatches('2028-06-01',verify.parse('2028-06')),false)
assert.equal(verify.equalSet(['中文','英语'],['英语','中文'],(a,b)=>a===b),true)
assert.equal(verify.equalSet(['中文'],['英语','中文'],(a,b)=>a===b),false)
assert.equal(verify.equalSet(['本科'],['硕士'],(a,b)=>a===b),false)
const extra = new Control('month')
applyMateV2State.nodeMap.set('extra',{el:extra,locator:{steps:[{selector:'input:nth-of-type(1)'}]}})
const extraPlan = runner.bindAIFillPlan([
  {node_ids:['e1'],lines:['1999-12'],label:'结束日期',kind:'month'},
  {node_ids:['extra'],lines:['2025-01'],label:'入学日期',kind:'month'},
],[])
assert.equal(extraPlan.items.length,1)
assert.deepEqual(extraPlan.items[0].lines,['2025-01'])
const allItems=[['学校699','学校700'],['2027-06-21'],['2024-02-29'],['2023-02-29'],['2027-08'],['至今'],['2027-04-31']]
  .map((lines,i)=>({lines,field_key:wire.fields[i].field_key,confirmed:true}))
const output=await interact([...allItems,...extraPlan.items],Date.now()+5000,location.href,'test',true,true)
assert.deepEqual(allItems.map(i=>output.results[i.field_key]),['filled','filled','filled','confirm','confirm','confirm','confirm'])
assert.equal(extra.value,'2025-01')
assert.equal(elements[1].value,'2027-06')
assert.equal(elements[2].value,'2024-02-29')
assert.equal(elements[4].value,'')
assert.equal(elements[5].value,'')
assert.deepEqual(elements[0].options.filter(o=>o.selected).map(o=>o.text),['学校699','学校700'])
elements[0].options[699].selected=false
elements[1].value='2027-05'
assert.deepEqual(applyMateAudit.run(['field_001','field_002','field_003']),{field_001:'partial',field_002:'mismatch',field_003:'verified'})
elements[2].isConnected=false
assert.equal(applyMateAudit.run(['field_003']).field_003,'changed')
console.log('PASS: partial + large lists, plan merge, multi-select, date precision, ongoing role and late resets')

// A recycling list starts halfway down. A second page appears 350 ms after reaching the bottom.
// Fake only browser primitives and the clock. Production scrolling and option aggregation run unmodified.
let now=0, opened=false, total=200, loadAt=Infinity
const doc={title:'Virtual', querySelectorAll:()=>[], addEventListener(){}, removeEventListener(){},
  defaultView:{getComputedStyle:()=>({overflowY:'auto'})}}
const el={contains:()=>false,isConnected:true,isContentEditable:false,querySelector:()=>null,
  querySelectorAll:()=>[], closest:()=>null, matches:()=>false,getRootNode:()=>doc,ownerDocument:doc,
  getClientRects:()=>[{width:100,height:50}],checkVisibility:()=>true, getAttribute:()=>null,dispatchEvent(){opened=false}}
const holder={...el,scrollTop:240,clientHeight:120,get scrollHeight(){return total*20},dispatchEvent(){
  if(this.scrollTop+this.clientHeight>=this.scrollHeight && total===200) loadAt=Math.min(loadAt,now+350)
}}
const ov={fireRealClick:()=>{opened=!opened},captureOverlayDiff:()=>({findNew:()=>opened?[holder]:[],stop(){}}),
  findScroller:()=>holder, extractOptions(){
    const start=Math.min(total-6,Math.floor(holder.scrollTop/20))
    return {options:Array.from({length:6},(_,i)=>({...el,textContent:'条目'+(i+start),parentElement:holder,
      getAttribute:name=>name==='aria-setsize'?String(total):null}))}
  }}
const scene=vm.createContext({location,document:doc,Event,KeyboardEvent:Event,applyMateOverlay:ov,Date:{now:()=>now},
  applyMateV2State:{nodeMap:new Map([['e1',{el}]])},setTimeout(fn,ms){now+=ms;if(now>=loadAt)total=320;fn()}})
vm.runInContext(src('v2/runner.js'),scene)
const {results} = await scene.applyMateV2Runner.probeDropdowns([{nodeId:'e1',fieldId:'v1',label:'学院'}],location.href)
assert.deepEqual(Array.from(results.v1.options), Array.from({length:320},(_,i)=>'条目'+i))
assert.equal(results.v1.complete,true)
assert.equal(holder.scrollTop,240)
assert.equal(opened,false)
console.log('PASS: 320 virtual options with a delayed second page, original scroll restored')

// The real extension port with deterministic acknowledgement. No partial message may be published.
const controls=new Map()
function ui(id) {
  if(!controls.has(id)) controls.set(id,{dataset:{},addEventListener(name,fn){this[name]=fn}})
  return controls.get(id)
}
let response
const frames=[]
const port={onDisconnect:{addListener(){}},onMessage:{addListener(fn){response=fn}},
 postMessage(msg){if(msg.type==='scan_chunk')frames.push(msg)}}
const largeScan=JSON.parse(JSON.stringify(wire))
largeScan.fields[0].options=labels(19500).map(label=>({label:label+'模拟很长的下拉框'}))
const ctx=vm.createContext({chrome:{runtime:{connectNative:()=>port}}, document:{getElementById:ui,addEventListener(){}},
 crypto,TextEncoder,btoa, clearTimeout, setTimeout(){},setInterval(){},clearInterval, $:ui,identityReady:()=>true,scanning:false,
 operation:{busy:()=>false,clear(){}},fillPanel:{reset(){}},scanForDesktop:()=>largeScan,window:{addEventListener(){}}})
vm.runInContext(src('bridge-client.js'),ctx)
response({type:'bridge_status',connected:true,backend_available:true})
ui('bridge-send').click()
assert.equal(frames.length,1)
const {count,request_id}=frames[0]
assert.ok(count>1)
for(let i=0;i<count-1;i++)response({type:'scan_chunk_ack',index:i,request_id})
assert.equal(frames.length,count)
assert.ok(frames.every(frame=>Buffer.byteLength(JSON.stringify(frame))<=524288))
assert.ok(JSON.stringify(JSON.parse(Buffer.concat(frames.map(f=>Buffer.from(f.data,'base64')))).payload)===JSON.stringify(largeScan))
console.log('PASS: sequential ACK flow, bounded packets and exact UTF-8 reassembly')

const memory=new Map()
const strategies=vm.runInNewContext(src('v3/experience.js')+'; widgetExperience', {
  localStorage:{getItem:k=>memory.get(k),setItem:(k,v)=>memory.set(k,v)}})
const example={type:'combobox',label:'不要存储的字段',multiple:true}
const widget={control_outline:['[e1] input 秘密学校'],overlay_outline:['[p1] scroll']}
const entry=strategies.begin(example, widget)
entry.record([{tool:'type',text:'秘密学校'},{tool:'click',node_id:'p1'},{tool:'invent'}])
entry.finish('mismatch')
assert.equal(memory.size,0)
entry.finish('verified')
assert.equal(memory.size,1)
assert.equal(JSON.stringify([...memory]).includes('秘密学校'),false)
assert.match(strategies.begin({...example,label:'另一个网站'},widget).hint,/type → click/)
assert.equal(strategies.begin({...example,multiple:false},widget).hint,'')
console.log('PASS: cross-site verified tool hints with no labels, values or node identifiers')
