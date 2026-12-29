// No remote form or live resume. Exercise the real scanning, binding, range executor and audit.
import assert from 'node:assert/strict'
import { el, interact, policy, verify, ov, runner, captureOverlayDiff } from './v41-offline.mjs'
globalThis.KeyboardEvent=class extends Event {
  constructor(type,options){super(type,options);this.key=options.key}
}
const start=el('input',{readonly:'',placeholder:'开始日期'})
const end=el('input',{readonly:'',placeholder:'结束日期'})
const box=el('div',{},'',[start,el('span',{},'~'),end])
document.body=el('body',{},'',[el('form',{},'',[el('label',{},'起止时间'),box])])
const outline=globalThis.applyMateV2Distill(true)
assert.deepEqual(outline.controls.map(c=>c.boundary),['start','end'])
assert.equal(outline.outline.filter(l=>l.includes('range=')).length,2)
const joined=policy.reconcile({fields:[{label:'起止时间',field_id:'r1',field_type:'text',
  entry_index:3,section_title:'项目经历',control_node_ids:outline.controls.map(c=>c.id)}]},outline.controls)
assert.deepEqual(joined.fields.map(f=>[f.label,f.entry_index]),[['开始日期',3],['结束日期',3]])
const [a,b]=runner.bindV2Result(joined,{}).result.fields.map(f=>f.field_key)
assert.ok(a && b && a!==b)
console.log('PASS: two date nodes, one shared picker and retained record index')
let popup=null,events=[],fail=false,editMode=false,stage=0
// Simulate only browser mutation delivery. Use the real popup detector:
// a single root can be reported by an insertion, child restyling and the floating-layer walk.
const watchers=new Set()
globalThis.MutationObserver=class {
  constructor(fn){this.notify=fn}
  observe(){watchers.add(this)}
  disconnect(){watchers.delete(this)}
  takeRecords(){return []}
}
ov.captureOverlayDiff=captureOverlayDiff
const attach=n=>{
  document.body.children.splice(1,1,n)
  n.parentElement=document.body
  for (const w of watchers)w.notify([{type:'childList',addedNodes:[n]},{type:'attributes',target:n.children[0]}])
}
const testDiff=captureOverlayDiff(start)
const one=el('div',{role:'dialog'},'2028年二月',[el('table',{},'28')])
attach(one)
assert.equal(testDiff.findAnyOpen(true).length,1)
const second=el('div',{role:'dialog'},'2028年三月',[el('table',{},'28')])
document.body.children.push(second)
assert.equal(testDiff.findAnyOpen(true).length,2)
document.body.children.splice(1)
testDiff.stop()
console.log('PASS: one popup observed three times counts once; two real popups remain ambiguous')
const close=()=>{if(popup)popup.isConnected=false;popup=null}
const commit=(x,y)=>{start.value=x;end.value=fail?'':y;close()}
const pick=day=>{
  events.push(day)
  if(!stage){stage=day;return}
  commit(stage,day)
}
const grid=(y,m,monthControl)=>{
  const days=new Date(Date.UTC(y,m,0)).getUTCDate()
  const cells=Array.from({length:42},(_,i)=>{
    const actual=new Date(Date.UTC(y,m-1,i-3))
    const label=actual.getUTCFullYear()+'年'+(actual.getUTCMonth()+1)+'月'+actual.getUTCDate()+'日'
    const td=el('td',{title:label},String(actual.getUTCDate()))
    td.onclick=()=>pick(actual.toISOString().slice(0,10))
    return td
  })
  assert.ok(days>=28)
  const arrow=el('button',{title:'下月',type:'button'})
  arrow.onclick=()=>{events.push('next'); render(m+1)}
  return el('div',{},'',[el('span',{},y+'年'+m+'月'),...(monthControl?[arrow]:[]),el('table',{},'',cells)])
}
const render=(m=2)=>{
  close()
  const left=el('input',{placeholder:'开始日期'}),right=el('input',{placeholder:'结束日期'})
  for(const input of [left,right])input.dispatchEvent=e=>{
    if(e.type==='input'){
      events.push(input.value)
      if(left.value && right.value)commit(left.value,right.value)
    }
    if(e.key==='Escape')close()
  }
  popup=el('div',{role:'dialog'},'',[...(editMode?[left,right]:[]),grid(2028,m,true),grid(2030,1,false)])
  attach(popup)
}
start.onclick=()=>{events.push('open');stage=0;render()}
start.dispatchEvent=e=>{if(e.key==='Escape')close()}
end.onclick=()=>assert.fail('end trigger must never be clicked independently')
let seq=0
const run=async (x='2028.2.29', y='2028年03月01日', {path='projects[2]',overwrite=true,existing=''}={})=>{
  close()
  events=[];start.value=existing;end.value=''
  const items=[{field_key:a,lines:[x],record_path:'projects[2]'}]
  if(y)items.unshift({field_key:b,lines:[y],record_path:path})
  const out=await interact(items,Date.now()+10000,location.href,'range'+ ++seq,overwrite,true)
  assert.equal(out.unresolvedCalendars.length,0)
  return out.results
}
const expectBoth=(out,st)=>assert.deepEqual(out,{[a]:st,[b]:st})
editMode=true
expectBoth(await run(),'filled')
assert.deepEqual(events,['open','2028-02-29','2028-03-01'])
expectBoth(applyMateAudit.run([a,b]),'verified')
assert.deepEqual(verify.rangeCoverage(applyMateAudit.run([a,b])),{total:1,passed:1,missing:0})
assert.deepEqual(verify.rangeCoverage({[a]:'verified'}),{total:1,passed:0,missing:1})
end.value=''
expectBoth(applyMateAudit.run([a,b]),'mismatch')
console.log('PASS: popup editors, reverse plan, full-day readback and one-sided reset')
editMode=false
expectBoth(await run(),'filled')
assert.deepEqual(events,['open','2028-02-29','next','2028-03-01'])
expectBoth(await run('2028-02-01','2028-02-29'),'filled')
assert.deepEqual(events,['open','2028-02-01','2028-02-29'])
expectBoth(await run('2028-02-29','2030-01-01'),'filled')
assert.deepEqual(events,['open','2028-02-29','2030-01-01'])
console.log('PASS: nonconsecutive panels, exact days including leap day, same-month period')
fail=true
expectBoth(await run(),'range_unverified')
fail=false
expectBoth(await run(undefined,'至今'),'range_present')
assert.deepEqual(events,['open'])
assert.ok(!popup)
expectBoth(await run('2028-02'),'range_day')
assert.deepEqual(events,['open'])
expectBoth(await run('2028-03-02'),'range_order')
assert.deepEqual(events,[])
expectBoth(await run('2028-02-30'),'range_incomplete')
assert.deepEqual(events,[])
expectBoth(await run(undefined,undefined,{path:'projects[1]'}),'conflict')
expectBoth(await run(undefined,undefined,{overwrite:false,existing:'2025-01-01'}),'preserved')
assert.deepEqual(events,[])
assert.equal((await run(undefined,''))[a],'range_incomplete')
assert.deepEqual(events,[])
console.log('PASS: no fabricated end date, wrong record, missing day, invalid date, protected values and partial commit')

// Same shape as a 3-row scan expanded into 6 rows, without using any live dates or page identifiers.
const field=(ph)=>el('input',{readonly:'',placeholder:ph})
const rows=Array.from({length:6},()=>[field('开始日期'),field('结束日期')])
const groups=rows.map(([x,y])=>el('div',{class:'date-range'},'',[x,el('span',{},'~'),y]))
const form=el('form',{},'',groups.slice(0,3))
document.body=el('body',{},'',[form])
const firstScan=globalThis.applyMateV2Distill(true)
const firstThree=runner.bindV2Result(policy.reconcile({fields:[]},firstScan.controls),{}).result.fields
assert.equal(firstThree.length,6)
for(const extra of groups.slice(3)){form.children.push(extra);extra.parentElement=form}
const all=globalThis.applyMateV2Distill(true)
assert.equal(all.controls.length,12)
const wanted=rows.flatMap((_,i)=>['2028-02-0'+(i+1),i===0||i===2?'至今':'2028-02-2'+i])
const mapped=runner.bindAIFillPlan(all.controls.map((d,i)=>({
  node_ids:[d.id],label:i%2?'结束日期':'开始日期',kind:'text',lines:[wanted[i]],
})),[])
assert.equal(mapped.items.length,6)
for (const [x,y] of rows) {
  x.dispatchEvent=e=>{if(e.key==='Escape')close()}
  x.onclick=()=>{
    const left=el('input',{placeholder:'开始日期'}),right=el('input',{placeholder:'结束日期'})
    right.dispatchEvent=e=>{
      if (e.type==='input'){x.value=left.value;y.value=right.value;close()}
    }
    popup=el('div',{role:'dialog'},'',[left,right,grid(2028,2,false),grid(2028,3,false)])
    attach(popup)
  }
}
const combined=firstThree.map((f,i)=>({field_key:f.field_key,record_path:'projects['+Math.floor(i/2)+']',lines:[wanted[i]]})).concat(mapped.items)
const data=await interact(combined,Date.now()+20000,location.href,'six',true,true)
assert.equal(data.rangeKeys.length,12)
assert.equal(Object.values(data.results).filter(v=>v==='filled').length,8)
assert.equal(Object.values(data.results).filter(v=>v==='range_present').length,4)
const summary=verify.rangeCoverage(applyMateAudit.run(combined.map(it=>it.field_key)))
assert.deepEqual(summary,{total:6,passed:4,missing:0})
for (let i=0;i<rows.length;i++) {
  assert.deepEqual(rows[i].map(n=>n.value), i===0||i===2 ? ['',''] : wanted.slice(i*2,i*2+2))
}
console.log('PASS: six rows including three dynamically added, four verified pairs and two unsupported ongoing periods')
const confirmed=combined.map((it,i)=>wanted[i]==='至今' ? {...it,confirmed:true,lines:['2028-02-28']} : it)
const accepted=await interact(confirmed,Date.now()+20000,location.href,'confirmed-six',true,true)
assert.deepEqual(verify.rangeCoverage(applyMateAudit.run(confirmed.map(it=>it.field_key))),{total:6,passed:6,missing:0})
assert.equal(Object.values(accepted.results).filter(v=>v==='same').length,8)
assert.equal(Object.values(accepted.results).filter(v=>v==='filled').length,4)
console.log('PASS: supplying two explicit end dates verifies six pairs while keeping four correct pairs unchanged')
const secret=el('div',{},'',[field('开始日期'),el('span',{},'~'),field('结束日期')])
document.body=el('body',{},'',[el('form',{},'',[el('label',{},'出生日期'),secret])])
const hidden=globalThis.applyMateV2Distill(true)
assert.equal(hidden.controls.length,0)
assert.ok(!JSON.stringify(hidden).includes('出生日期'))
console.log('PASS: a shared private label blocks both date controls before transmission')
