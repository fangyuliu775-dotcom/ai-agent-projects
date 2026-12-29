// Detect structural affordances independently of a site's resume taxonomy. Never read input state.
;(() => {
  const iconNames = /(?:^|[-_:#\s])(?:plus(?:-circle|-square|-outlined?)?|add(?:ition|-circle|-square|-item|-btn|-icon)?|circle-plus|square-plus|tianjia|xinzeng)(?:$|[-_:\s])/i
  const interactive = 'button,[role=button],summary,[aria-expanded],[aria-controls],[tabindex="0"],[data-action],[onclick],a:not([href])'
  const fieldWrap = '.form-item,.form-row,.ant-form-item,.el-form-item,.arco-form-item'
  const fieldControl = 'input:not([type=hidden]),textarea,select,[role=combobox],[contenteditable=true]'
  const outside = 'a[href],nav,aside,footer,script,style,template,label,[contenteditable],[role=dialog],[role=menu],[role=option],[role=combobox],[role=listbox],[role=tablist],[data-field]'
  const actionName = /^(?:[+＋]|[+＋]?\s*(?:(?:立即|去|点击|点此|再|继续)?(?:添加|新增|增加|新建|补充|补录)|(?:去)?填写|展开|显示|查看更多|add\b|create new\b|expand\b|show more\b).{0,24})$/i
  const addVerb = /^[+＋]?\s*(?:(?:立即|去|点击|点此|再|继续)?(?:添加|新增|增加|新建|补充|补录)|add\b|create new\b)\s*(?:一段|另一段|一条|另一条|一项|一个|更多|新的|another\b|new\b)?\s*(.*)$/i
  const benignSecondary = /^(?:[+＋]|(?:立即|去|点击|点此)?(?:创建|新建|添加|新增|增加|补充|补录)|add|create|new)$/i
  const marker = el=>['class','data-icon','data-action','data-testid','data-name'].map(k=>el.getAttribute(k)||'').join(' ').replace(/([a-z])([A-Z])/g,'$1-$2')
  const pointer = el=>el.ownerDocument.defaultView.getComputedStyle(el).cursor==='pointer'
  const directText = el=>[...el.childNodes].filter(n=>n.nodeType===3).map(n=>n.data).join(' ').replace(/\s+/g,' ').trim()
  function inFieldRow(el) {
    for (let row=el.closest(fieldWrap); row; row=row.parentElement?.closest(fieldWrap)) {
      if (row.querySelector(fieldControl)) return true
    }
    return false
  }
  function rotatedTransform(el) {
    const raw=el.getAttribute('transform')
    if (!raw) return false
    if (/(?:rotate|skew[xy]?)\s*\(/i.test(raw)) return true
    const m=raw.match(/matrix\s*\(([^)]+)\)/i)
    if (m) {
      const nums=m[1].trim().split(/[\s,]+/).map(Number)
      if (nums.length>=4 && (Math.abs(nums[1])>0.01 || Math.abs(nums[2])>0.01)) return true
    }
    return false
  }
  function parseSubpaths(d) {
    if (!d || d.length>1200) return null
    const tokens=d.match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?/g)
    if (!tokens) return null
    const subs=[]
    let cur=null, i=0, cmd='', x=0, y=0, sx=0, sy=0
    const next=()=>Number(tokens[i++])
    const isNum=()=>i<tokens.length && !/^[a-zA-Z]$/.test(tokens[i])
    const start=()=>({pts:[], segs:[], curves:[], closed:false})
    const pushPt=(s,px,py)=>s.pts.push([px,py])
    while (i<tokens.length) {
      if (/^[a-zA-Z]$/.test(tokens[i])) cmd=tokens[i++]
      else if (!cmd) return null
      const rel=cmd===cmd.toLowerCase(), op=cmd.toUpperCase()
      if (op==='Z') {
        if (cur) {
          if (Math.hypot(x-sx,y-sy)>1e-3) cur.segs.push([x,y,sx,sy])
          cur.closed=true; x=sx; y=sy
        }
        cmd=''; continue
      }
      if (!isNum()) return null
      if (op==='M') {
        const nx=next()+(rel?x:0), ny=next()+(rel?y:0)
        cur=start(); subs.push(cur); x=sx=nx; y=sy=ny; pushPt(cur,x,y)
        cmd=rel?'l':'L'
      } else if (op==='L') {
        if (!cur) return null
        const nx=next()+(rel?x:0), ny=next()+(rel?y:0)
        cur.segs.push([x,y,nx,ny]); x=nx; y=ny; pushPt(cur,x,y)
      } else if (op==='H') {
        if (!cur) return null
        const nx=next()+(rel?x:0)
        cur.segs.push([x,y,nx,y]); x=nx; pushPt(cur,x,y)
      } else if (op==='V') {
        if (!cur) return null
        const ny=next()+(rel?y:0)
        cur.segs.push([x,y,x,ny]); y=ny; pushPt(cur,x,y)
      } else if (op==='Q' || op==='S') {
        if (!cur) return null
        const c1x=next()+(rel?x:0), c1y=next()+(rel?y:0), nx=next()+(rel?x:0), ny=next()+(rel?y:0)
        cur.curves.push([x,y,nx,ny]); pushPt(cur,c1x,c1y); x=nx; y=ny; pushPt(cur,x,y)
      } else if (op==='C') {
        if (!cur) return null
        const c1x=next()+(rel?x:0), c1y=next()+(rel?y:0), c2x=next()+(rel?x:0), c2y=next()+(rel?y:0), nx=next()+(rel?x:0), ny=next()+(rel?y:0)
        cur.curves.push([x,y,nx,ny]); pushPt(cur,c1x,c1y); pushPt(cur,c2x,c2y); x=nx; y=ny; pushPt(cur,x,y)
      } else if (op==='T') {
        if (!cur) return null
        const nx=next()+(rel?x:0), ny=next()+(rel?y:0)
        cur.curves.push([x,y,nx,ny]); x=nx; y=ny; pushPt(cur,x,y)
      } else if (op==='A') {
        if (!cur) return null
        next(); next(); next(); next(); next()
        const nx=next()+(rel?x:0), ny=next()+(rel?y:0)
        cur.curves.push([x,y,nx,ny]); x=nx; y=ny; pushPt(cur,x,y)
      } else return null
    }
    return subs
  }
  function boxOf(pts) {
    let minX=Infinity, minY=Infinity, maxX=-Infinity, maxY=-Infinity
    for (const [px,py] of pts) {
      if (px<minX) minX=px; if (px>maxX) maxX=px
      if (py<minY) minY=py; if (py>maxY) maxY=py
    }
    return {minX, minY, maxX, maxY, w:maxX-minX, h:maxY-minY, cx:(minX+maxX)/2, cy:(minY+maxY)/2}
  }
  function isAxisAligned(sub, maxCurveRatio=0.3) {
    if (!sub.pts.length) return null
    const b=boxOf(sub.pts), span=Math.max(b.w, b.h)
    if (!(span>0)) return null
    const tol=Math.max(1e-3, span*0.04)
    const hSegs=[], vSegs=[]
    for (const [x1,y1,x2,y2] of sub.segs) {
      const dx=Math.abs(x2-x1), dy=Math.abs(y2-y1)
      if (dx<=tol && dy<=tol) continue
      if (dy<=tol) hSegs.push([Math.min(x1,x2), Math.max(x1,x2), (y1+y2)/2])
      else if (dx<=tol) vSegs.push([Math.min(y1,y2), Math.max(y1,y2), (x1+x2)/2])
      else return null
    }
    for (const [x1,y1,x2,y2] of sub.curves) {
      if (Math.hypot(x2-x1, y2-y1)>span*maxCurveRatio) return null
    }
    return {b, tol, hSegs, vSegs}
  }
  function isTwoBarCross(bars) {
    if (bars.length!==2) return false
    const v=bars.find(b=>b.h>b.w*2.1 && b.w>0)
    const h=bars.find(b=>b.w>b.h*2.1 && b.h>0)
    if (!v || !h || v===h) return false
    const ratio=v.h/h.w
    return ratio>=0.65 && ratio<=1.55 &&
      Math.abs(v.cx-h.cx)<=h.w*0.18 && Math.abs(v.cy-h.cy)<=v.h*0.18 &&
      v.minX>h.minX && v.maxX<h.maxX && h.minY>v.minY && h.maxY<v.maxY
  }
  function isSingleContourPlus(sub) {
    if (!sub.closed) return false
    const info=isAxisAligned(sub, 0.22)
    if (!info) return false
    const {b, tol, hSegs, vSegs}=info
    if (!(b.w>0 && b.h>0) || b.w/b.h<0.65 || b.w/b.h>1.55) return false
    if (hSegs.length<4 || vSegs.length<4) return false
    const edgeTol=Math.max(tol, Math.max(b.w,b.h)*0.08)
    const spanOn=(segs, target)=>{
      const hits=segs.filter(s=>Math.abs(s[2]-target)<=edgeTol)
      if (!hits.length) return null
      const lo=Math.min(...hits.map(s=>s[0])), hi=Math.max(...hits.map(s=>s[1]))
      return {len:hi-lo, mid:(lo+hi)/2}
    }
    const left=spanOn(vSegs, b.minX), right=spanOn(vSegs, b.maxX)
    const top=spanOn(hSegs, b.minY), bottom=spanOn(hSegs, b.maxY)
    if (!left || !right || !top || !bottom) return false
    return left.len<=b.h*0.45 && right.len<=b.h*0.45 && top.len<=b.w*0.45 && bottom.len<=b.w*0.45 &&
      Math.abs(left.mid-b.cy)<=b.h*0.18 && Math.abs(right.mid-b.cy)<=b.h*0.18 &&
      Math.abs(top.mid-b.cx)<=b.w*0.18 && Math.abs(bottom.mid-b.cx)<=b.w*0.18
  }
  function svgPlus(svg) {
    if (rotatedTransform(svg) || [...svg.querySelectorAll('[transform]')].some(rotatedTransform)) return false
    const caption=(svg.getAttribute('aria-label') || svg.querySelector('title')?.textContent || '').trim()
    if (caption && !danger.test(caption) && (/^[+＋]$/.test(caption) || /^(?:add|plus|添加|新增)$/i.test(caption))) return true
    const parts=[...svg.querySelectorAll('line,path,rect')]
    if (!parts.length || parts.length>4) return false
    const strokes=[], bars=[], closedSubs=[]
    for (const n of parts) {
      if (n.localName==='line') {
        const s=['x1','y1','x2','y2'].map(k=>Number(n.getAttribute(k)))
        if (s.some(Number.isNaN)) return false
        strokes.push(s)
      } else if (n.localName==='rect') {
        const x=Number(n.getAttribute('x')||0), y=Number(n.getAttribute('y')||0)
        const w=Number(n.getAttribute('width')), h=Number(n.getAttribute('height'))
        if (!(w>0 && h>0)) continue
        // Ignore outer square border frame; collect thin bar rects.
        if (Math.max(w/h, h/w)>2.1) bars.push({minX:x, minY:y, maxX:x+w, maxY:y+h, w, h, cx:x+w/2, cy:y+h/2})
      } else {
        const subs=parseSubpaths(n.getAttribute('d')||'')
        if (!subs || !subs.length) return false
        for (const sub of subs) {
          const info=isAxisAligned(sub)
          if (!info) return false
          if (sub.closed) {
            closedSubs.push(sub)
            if (Math.max(info.b.w/Math.max(info.b.h,1e-6), info.b.h/Math.max(info.b.w,1e-6))>2.1) bars.push(info.b)
          } else if (sub.segs.length===1 && !sub.curves.length) {
            strokes.push(sub.segs[0])
          } else {
            return false
          }
        }
      }
    }
    if (strokes.length===2 && !closedSubs.length) {
      const flat=(a,b,s)=>Math.abs(a-b)<=Math.max(1e-3, Math.hypot(s[2]-s[0], s[3]-s[1])*0.04)
      const h=strokes.find(s=>flat(s[1],s[3],s)), v=strokes.find(s=>flat(s[0],s[2],s))
      return !!(h && v && h!==v && (h[0]-v[0])*(h[2]-v[0])<0 && (v[1]-h[1])*(v[3]-h[1])<0)
    }
    if (isTwoBarCross(bars)) return true
    if (closedSubs.length===1 && !strokes.length && isSingleContourPlus(closedSubs[0])) return true
    return false
  }
  function plusGraphic(el) {
    const info=marker(el)
    if (iconNames.test(info) && !danger.test(info) && (el.matches('i,svg,use,img,[data-icon]') ||
        /(?:^|[-_\s])(?:plus|add|icon|tianjia|xinzeng)(?:[-_\s]|$)/i.test(info))) return true
    if (el.matches('use')) return iconNames.test(el.getAttribute('href')||el.getAttribute('xlink:href')||'')
    if (el.matches('img')) {
      const alt=(el.getAttribute('alt') || el.getAttribute('title') || el.getAttribute('aria-label') || '').trim()
      const src=el.getAttribute('src') || ''
      if (!danger.test(alt) && !danger.test(src) && (/^[+＋]$|^(?:添加|新增|add|plus)$/i.test(alt) || iconNames.test(src))) return true
      return false
    }
    if (!el.matches('svg')) return false
    return svgPlus(el)
  }
  function evidence(scope,visible) {
    const found = new Map()
    const adapters = globalThis.applyMateAdapters
    for(const el of scope.querySelectorAll('button,span,div,i,svg,use,img,a:not([href]),[role=button]')) {
      if(el.closest(outside) || inFieldRow(el)) continue
      const label=el.getAttribute('aria-label') || el.getAttribute('title') || ''
      const text=el.localName==='use' ? '' : !el.childElementCount ? el.textContent.trim() : directText(el)
      const graphic=plusGraphic(el)
      let plus=graphic || /^[+＋]$/.test(text)
      if (!plus && !actionName.test(text) && !actionName.test(label)) {
        if(el.childElementCount || text || !pointer(el)) continue
        plus=['::before','::after'].some(p=>/^["'][+＋]["']$/.test(el.ownerDocument.defaultView.getComputedStyle(el,p).content))
        if(!plus) continue
      }
      let target=el.closest(interactive)
      if (!target || !target.contains(el) || target.querySelector('input,textarea,select,button,[role=button]')) {
        // First check explicit SPA/component-library add wrappers (e.g. :hover-only .no-content-plus-btn).
        const known=adapters?.addButtonSelector ? el.closest(adapters.addButtonSelector) : null
        if (known && !known.matches('input,textarea,select') && !known.querySelector('input,textarea,select,button,a[href],[role=button]') &&
            adapters.isLikelyAddContainer(known, plus || !!known.querySelector(adapters.plusIconSelector), actionName.test(known.textContent.trim()))) {
          target=known
        } else {
          target=el.closest('span,i,div,a:not([href])')
          const canBeNonPointer=node=>adapters?.isLikelyAddContainer(
            node,
            plus || plusGraphic(node) || !!(adapters.plusIconSelector && node.querySelector(adapters.plusIconSelector)),
            actionName.test(node.textContent.trim())
          )
          if (!target) continue
          if (!pointer(target)) {
            // Walk up to a compact icon+text wrapper even when cursor:pointer is only set on :hover.
            let candidate=canBeNonPointer(target) ? target : null
            let cur=target
            for (let i=0; i<5; i++) {
              const up=cur.parentElement
              if (!up?.matches('div,span,a:not([href])') || up.childElementCount>4 ||
                  up.querySelector('button,a[href],input,textarea,select,[role=button]')) break
              if (pointer(up) && (!up.textContent.trim() || actionName.test(up.textContent.trim()))) {
                candidate=up; cur=up; continue
              }
              if (canBeNonPointer(up)) { candidate=up; cur=up; continue }
              break
            }
            if (!candidate) continue
            target=candidate
          } else {
            // Prefer the interactive wrapper, not separate glyph and text clicks.
            for(let i=0;i<5;i++) {
              const up=target.parentElement
              if(!up?.matches('div,span,a:not([href])') || !pointer(up) || up.childElementCount>4 ||
                 up.querySelector('button,a[href],input,textarea,select,[role=button]') ||
                 (up.textContent.trim() && !actionName.test(up.textContent.trim()))) break
              target=up
            }
          }
        }
      }
      if (!target || !visible(target) || target.closest(outside) || inFieldRow(target) || target.matches('input,textarea,select')) continue
      if (plus && [el,target].some(node=>{
        const style=node.ownerDocument.defaultView.getComputedStyle(node)
        return style.rotate!=='none' || (style.transform!=='none' && Math.abs(new DOMMatrix(style.transform).b)>0.01)
      })) continue
      found.set(target,plus || !!found.get(target))
    }
    if (adapters?.dedupeNested) {
      adapters.dedupeNested(found, p => p.matches('section,form,main,fieldset,article,ul,ol,table') || p.textContent.trim().length > 48)
    }
    return found
  }
  const stem = s=>s.replace(/(?:经历|经验|信息|情况|记录|背景|列表|成果|模块|奖项)$/, '')
  function addLabel(name,title,normalize,rawTitle='') {
    if (/^[+＋]$/.test(name)) return true
    const m=name.match(addVerb)
    if (!m) return false
    const target=m[1]?.trim() || ''
    if (!target || /^(?:经历|记录|条目|内容|信息|项)$/.test(target)) return true
    const normTarget=normalize(target)
    if (normTarget===title) return true
    const canonicalTarget=globalThis.applyMateModuleName?.(target)
    if (canonicalTarget && normalize(canonicalTarget)!==title) return false
    const targetStem=stem(target.toLowerCase())
    if (targetStem.length<2) return false
    const raw=rawTitle.trim().toLowerCase()
    return targetStem===stem(title) || (!!raw && (targetStem===stem(raw) || raw.startsWith(targetStem)))
  }
  function benignLabel(name,title,normalize,rawTitle='') {
    return addLabel(name,title,normalize,rawTitle) || benignSecondary.test(name) || normalize(name)===title
  }
  // Both executors use this veto. Candidate detection alone never authorizes a click.
  const restricted=/提交|投递|支付|提现|保存|申请表提交|授权|添加好友|上传|附件|照片|头像|文件|绑定|银行卡|协议|声明|承诺|条款|授权|隐私|验证|签名|推荐码|解析|导入|登录|账户|申请信息|基本信息|upload|attachment|consent|signature|payment|password|privacy|photo|\bfiles?\b|submit|checkout/i
  const danger=/删除|撤回|移除|保存|提交|下一步|申请|上传|下载|授权|签署|同意|支付|确认|取消|清空|投递|登录|注册|发送|发布|绑定|delete|save|remove|submit|apply|upload|agree|sign[-_]?in|send|reset|checkout|withdraw|next|cancel|pay(?:ment)?|confirm|import|download/i
  const blocked='.input_box,.urlBox,.applicant-department,.hide_box,a:not([role=button]),nav,aside,footer,label,[role=link],[role=menu],[role=dialog],dialog,[role=option],[contenteditable],[role=combobox],[role=listbox],[role=switch],[role=checkbox],[role=radio],:disabled,[aria-disabled=true],[inert],[formaction],[formtarget],[href],[data-href],[download],.is-disabled,[class*=upload i],[class*=delete i],[class*=remove i],[class*=attach i],[data-autosave]:not([data-autosave=false]),[data-auto-save]:not([data-auto-save=false])'
  function dangerous(node,wrapper=false) {
    if (['data-action','data-command','data-testid','data-icon','aria-label','title','id','href','xlink:href','onclick'].some(k=>danger.test(node.getAttribute(k)||''))) return true
    return [...node.classList].some(name=>{
      // Ignore layout prefixes only. Retain suffixes such as row-submit or apply-now.
      const tokens=name.replace(/([a-z\d])([A-Z])/g,'$1-$2').replace(/_/g,'-')
      const style=wrapper
        ? tokens.replace(/^(?:job-)?apply-(?=page|form|resume|card|module|group|block|panel|item|field|body|main|box|content|list|container|wrapper|section|area|row|col|wrap)/i,'')
            .replace(/^send-(?=box|content|list|container|wrapper|section|resume|card|item|module)/i,'')
        : tokens
      return danger.test(style.replace(/^apply-form(?=-|$)/i,''))
    })
  }
  const addText=el=>/^[＋+]?\s*(?:(?:立即|去|点击|点此|再|继续)?(?:添加|新增|增加|新建|补充|补录)|add\b|create new\b)/i.test(
    (el.getAttribute('aria-label') || el.title || el.textContent).trim())
  function safe(el,allowDisclosure=false,allowDialogPopup=false) {
    if (el.ownerDocument.defaultView.getComputedStyle(el).pointerEvents==='none' ||
        el.closest('[aria-hidden=true],[hidden],[aria-busy=true],[data-disabled=true],.is-loading,.disabled')) return false
    if (el.matches('a:not([role=button]),a[href],a[target],a[ping],a[download]') || typeof el.click!=='function' || el.closest(blocked) || inFieldRow(el) || el.matches('summary,input,select,textarea') ||
        (el.closest('[aria-haspopup]') && !(allowDialogPopup && el.getAttribute('aria-haspopup')==='dialog' && !el.parentElement?.closest('[aria-haspopup]'))) ||
        (el.hasAttribute('aria-expanded') && !(allowDisclosure && el.matches('[aria-expanded=false][aria-controls]') && addText(el))) ||
        el.parentElement?.closest('button,[role=button],summary') ||
        el.querySelector('input,textarea,select,a,button,[role=button],[contenteditable]') ||
        (el.matches('button') && el.type!=='button' && (el.form || el.hasAttribute('type') || el.hasAttribute('form')))) return false
    if (danger.test(el.textContent) || dangerous(el) || [...el.querySelectorAll('*')].some(dangerous)) return false
    for (let p=el.parentElement;p && !p.matches('form,body,section,fieldset,[data-section]');p=p.parentElement)
      if (dangerous(p,true)) return false
    return true
  }
  globalThis.applyMateEntrances={plusGraphic,evidence,addLabel,benignLabel,addText,safe,restricted,danger,inFieldRow,directText}
})()
