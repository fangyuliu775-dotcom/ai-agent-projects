/* Runs on demand in Chrome's isolated world. The final expression is the scripting API result. */
(function inspect(recheck = false) {
  /** @typedef {{steps: {kind: 'frame'|'shadow'|'element', selector: string}[]}} ElementLocator */
  /** @typedef {{label: string, locator?: ElementLocator}} FieldOption */
  /** @typedef {{field_key: string, label: ?string, type: string, required: boolean, placeholder: ?string,
   * name: ?string, id: ?string, options: FieldOption[], group: ?string, label_source: string,
   * confidence: number, locator: ElementLocator, native_type?: string, trigger_locator?: ElementLocator, accept?: string[]}} Field */
  /** @typedef {{page: {url: string, domain: string, title: string, company: ?string, job_title: ?string},
   * fields: Field[], summary: {total: number, required: number, optional: number, unidentified: number},
   * warnings: string[]}} ScanResult */
  const adapters = globalThis.applyMateAdapters || {};
  const ariaWidgets = '[role="combobox"], [role="listbox"], [role="radiogroup"], [role="radio"], [role="checkbox"], [role="switch"]';
  const campusChoice = '.send_list > li.send_box .el-radio, .send_list > li.send_box .el-checkbox';
  const widget = '.send_list > li.send_box .el-dropdown, ' + (adapters.selectWidgetSelector || '.ant-select, .ant-cascader, .el-select, .el-cascader, .arco-select, .semi-select, .ivu-select, .ant-cascader-picker') + ', [aria-haspopup="listbox"], [aria-haspopup="tree"]';
  const rangePicker = '.ant-picker-range,.el-date-editor--daterange,.el-date-editor--monthrange,.arco-picker-range,.semi-datepicker-range-input,[class*=date-range-picker i],[class*=dateRangePicker i]';
  const picker = `.ant-picker,.el-date-editor,.ant-calendar-picker,.arco-picker,.semi-datepicker,.semi-datepicker-input,${rangePicker}`;
  const editor = '[contenteditable=true],[contenteditable=""],[contenteditable=plaintext-only]';
  const optionSelector = '[role=option], [role=treeitem], .ant-cascader-menu-item, .el-cascader-node, ' + (adapters.selectOptionSelector || '.ant-select-item-option, .el-select-dropdown__item, .arco-select-option, .semi-select-option');
  const choiceWrapperSel = adapters.choiceWrapperSelector || '';
  const choiceGroupSel = adapters.choiceGroupSelector || '';
  const native = 'input, textarea, select';
  const kuaishouCareer = location.hostname === 'zhaopin.kuaishou.cn';
  const unsupported = '[contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="searchbox"], [role="spinbutton"], [role="slider"], [role="menu"], [aria-haspopup="listbox"], [aria-haspopup="menu"], [aria-autocomplete]';
  const groupSelector = 'fieldset, [role="group"], [role="radiogroup"]';
  const structuralSkip = '.send_list > li.send_box .el-dropdown, input, textarea, select, button, output, script, style, template, iframe, [contenteditable], [aria-live], [role="status"], [role="alert"], [role="textbox"], [role="searchbox"], [role="combobox"], [role="listbox"], .ant-select, .el-select, .el-cascader, .ant-cascader, [aria-haspopup=listbox], [hidden], [aria-hidden="true"]';
  const controlState = '[role="option"], option, [aria-selected], [aria-checked], [contenteditable], [aria-live], output';
  const valueHint = /(?:^|\b)(?:selected|chosen|current|input|combobox|field|file)[-_\s]+(?:value|answer|name)(?:\b|$)/i;
  const privateText = /(?:\b(?:password|passcode|passwd|otp|totp|hotp|cvv2?|cvc2?|cid|pin|iban|swift|cc\s*(?:name|number|num|exp|csc|type|given|additional|family|month|year|cvv|cvc)|(?:verification|security|auth(?:entication|orization)?|sms|mfa|2fa|two factor|confirmation|one time|challenge)\s*(?:code|pin|pass(?:code|word)?)|captcha|(?:bank|credit|debit|billing|payment|routing|cardholder|card number|card expiry|card expiration|sort code|account number|transaction amount|transaction currency|bban))\b|提取码|验证码|驗證碼|动态码|動態碼|校验码|校驗碼|口令|密[码碼]|银行卡|銀行卡|[银銀]行[账帳賬]号|[银銀]行[账帳賬][户戶]|信用卡|借记卡|借記卡|[卡账帳賬][号號]|持卡人|付款|支付|账单|帳單|收款|安全码|安全碼)/i;
  const warnings = new Set();
  const visibility = new WeakMap();
  const atoms = [];
  const metadata = (value) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, 300) || null : null;
  const attr = (el, key) => metadata(el?.getAttribute(key));
  const isPrivate = (...values) => values.some((value) => {
    if (!value) return false;
    const normalized = value.replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(/[^\p{L}\p{N}]+/gu, ' ');
    return privateText.test(normalized) || /\b(?:onetime(?:code|password)?|(?:verification|security|sms|auth|mfa|2fa)code|card(?:no|num|number|expiry|expiration)|cc(?:num|number|expiry|exp|csc))\b/i.test(normalized);
  });
  const localPathText = /(?:\bfile:\/{1,3}|\b[A-Z]:[\\/]|\\\\[\w.-]+\\|(?:^|[\s(])\/(?:Users|home|private|tmp|var|Volumes|mnt|media|root|Documents|Desktop)\/)/i;
  function cleanOptionText(value) {
    const s = metadata(value);
    if (!s || localPathText.test(s) || isPrivate(s)) return null;
    if (/[\u0000-\u001F\u007F-\u009F\uD800-\uDFFF]/.test(s)) return null;
    return s;
  }

  function text(el) {
    if (!el) return null;
    // Read only text nodes in structural labels/choices, never control state or editable content.
    let result = '';
    function visit(node) {
      if (result.length >= 600) return;
      if (node.nodeType === 3) { result += node.data; return; }
      if (node.nodeType !== 1 || node.matches(structuralSkip) || (node !== el && (node.matches('[aria-selected], .ant-select-selection-item, .el-select__selected-item') || valueHint.test(node.className)))) return;
      if (node.matches('br')) result += ' ';
      for (const child of node.childNodes) visit(child);
    }
    visit(el);
    return metadata(result);
  }

  function parent(el) {
    return el.parentElement || el.getRootNode().host || null;
  }

  function displayed(el) {
    if (visibility.has(el)) return visibility.get(el);
    const style = el.ownerDocument.defaultView.getComputedStyle(el);
    const ancestor = parent(el);
    const closedDetails = ancestor?.matches('details:not([open])') && el !== ancestor.querySelector(':scope > summary');
    const result = !closedDetails && !el.matches('[hidden], [inert], [aria-hidden="true"]') &&
      style.display !== 'none' && style.contentVisibility !== 'hidden' && Number(style.opacity) !== 0 &&
      (!ancestor || displayed(ancestor));
    visibility.set(el, result);
    return result;
  }

  function visible(el) {
    if (!displayed(el)) return false;
    const style = el.ownerDocument.defaultView.getComputedStyle(el);
    const clip = style.clip.match(/^rect\(([^)]+)\)$/)?.[1].split(/,\s*/).map(Number.parseFloat);
    if (clip?.length === 4 && (clip[0] >= clip[2] || clip[3] >= clip[1])) return false;
    if (style.visibility !== 'visible' || /^inset\(50%\)$/.test(style.clipPath)) return false;
    return Array.from(el.getClientRects()).some((rect) => rect.width > 0 && rect.height > 0);
  }

  function disabled(el) {
    for (let ancestor = el; ancestor; ancestor = parent(ancestor)) {
      if (ancestor.matches(':disabled, [aria-disabled="true"], [inert]')) return true;
    }
    return false;
  }

  function referenced(el, attribute) {
    return (attr(el, attribute)?.split(/\s+/) || []).map((id) => el.getRootNode().getElementById(id)).filter(Boolean);
  }

  function possibleAnswer(el) {
    const hints = [attr(el, 'id'), attr(el, 'class')].filter(Boolean).join(' ').replace(/([a-z\d])([A-Z])/g, '$1 $2');
    return !!el.closest(controlState) || valueHint.test(hints);
  }

  function referencedLabel(el, attribute = 'aria-labelledby') {
    return metadata(referenced(el, attribute).filter((item) => !possibleAnswer(item)).map(text).filter(Boolean).join(' '));
  }

  function ariaLabel(el) {
    return attr(el, 'aria-label') || referencedLabel(el);
  }

  function groupLabel(el) {
    return el && (text(el.querySelector(':scope > legend')) || ariaLabel(el));
  }

  function explicitLabel(el) {
    const labels = Array.from(el.labels || []);
    const id = attr(el, 'id');
    // Custom ARIA widgets have no HTMLLabelElement.labels collection.
    if (id && !el.labels) labels.push(...Array.from(el.getRootNode().querySelectorAll(`label[for="${CSS.escape(id)}"]`)));
    const direct = id && labels.find((label) => label.htmlFor === id && text(label));
    if (direct) return { label: text(direct), label_source: 'label', confidence: 0.98 };
    const wrapped = labels.find((label) => label.contains(el) && text(label)) || el.closest('label');
    const parentText = text(wrapped);
    if (parentText) return { label: parentText, label_source: 'parent_label', confidence: 0.95 };
    const aria = attr(el, 'aria-label');
    if (aria) return { label: aria, label_source: 'aria_label', confidence: 0.94 };
    const ref = referencedLabel(el);
    if (ref) return { label: ref, label_source: 'aria_labelledby', confidence: 0.92 };
    return null;
  }

  function nearby(el) {
    const before = el.previousElementSibling;
    if (!before?.matches('label:not([for]), span, p, div, strong, b, dt, h2, h3, h4') || !visible(before) || possibleAnswer(before) ||
      before.querySelector(`${native}, ${ariaWidgets}, ${unsupported}, ${controlState}, button`) || before.matches(structuralSkip)) return null;
    const candidate = caption(before);
    return candidate && candidate.length <= 80 ? candidate : null;
  }

  // Scanners must not use a surrounding form's textContent: it can include live answers.
  const generic = /^(?:请(?:输入|填写|选择|搜索|补充|输入或选择|选择或输入)|输入|选择|select|please (?:select|enter)|search|--+)[.。…\s]*$/i;
  const sectionName = /^(?:个人信息|基本信息|联系方式|(?:本科|硕士|博士|研究生)?教育(?:经历|背景|信息|情况)|本科阶段|硕士阶段|博士阶段|工作(?:经历|经验|信息)|实习(?:经历|经验|信息)|项目(?:经历|经验|信息|实践)|科研(?:经历|项目|成果)|研究(?:经历|项目|方向|领域)|论文(?:发表|成果)|学术论文|校园(?:经历|活动)|志愿(?:服务|经历)|专利(?:信息|经历|成果)?|培训(?:经历|课程)|获奖(?:经历|情况)|荣誉奖项|竞赛|比赛经历|竞赛经历|竞赛项目|赛事经历|学科竞赛|竞赛记录|参赛经历|竞赛信息|竞赛情况|competitions?|contests?|research(?: experience| projects?)?|publications?|papers?|campus activities?|volunteer(?: experience| work)?|patents?|training(?: experience| courses?)?|自我评价|技能特长|专业技能|语言能力|资格证书|求职意向|紧急联系人|家庭成员|推荐人|personal information|education|work experience|employment|projects?|internships?|awards?|skills|references?)(?:\s*\d+)?$/i;
  const fieldName = /^(?:姓名|中文名|英文名|性别|出生日期|证件类型|身份证号|证件号码|民族|政治面貌|籍贯|国籍|婚姻状况|户口所在地|家庭住址|通讯地址|所在城市|期望薪资|期望工作地点|意向城市|期望城市|到岗时间|可入职时间|应聘渠道|招聘渠道|内推人|紧急联系人姓名|手机号段|手机(?:号码|号)?|联系电话|电话|电子邮(?:件|箱)|邮箱(?:地址)?|个人网站|现居地|居住城市|学校(?:名称)?|毕业院校|院校(?:名称)?|专业(?:名称|类|分类|类别|大类|门类|类型)?|所学专业|学科(?:门类|类别|分类|大类)|一级学科|院系名称|学院名称|学历|学位|学院|院系|学历层次|学位类型|培养方式|学习形式|是否全日制|专业排名|绩点|主修课程|入学时间|毕业时间|开始(?:日期|时间|年月)|结束(?:日期|时间|年月)|起止时间|单位名称|公司(?:名称)?|职位(?:名称)?|岗位(?:名称)?|工作内容|工作职责|职责描述|工作业绩|项目(?:名称|职责|角色|描述|介绍|时间|全称)|(?:竞赛|比赛|赛事)(?:名称|级别|描述|项目名称)|获奖等级|参赛角色|描述|自我评价|个人简介|技能|证书名称|获奖名称|获奖时间|full name|phone|email|university|major|degree|company|position|project name|description)$/i;
  const clean = value => metadata(value?.replace(/^[*＊\s]+|[：:*＊\s]+$/g,'').replace(/[（(](?:必填|选填)[）)]$/,''));
  function caption(el) {
    if (!el || !visible(el) || possibleAnswer(el) || el.matches(structuralSkip) ||
        el.querySelector(`${native}, ${ariaWidgets}, ${controlState}, [contenteditable], [class*="selected" i], [class*="-value" i]`)) return null;
    const value = clean(text(el));
    return value && value.length <= 64 && !generic.test(value) ? value : null;
  }
  const timeRange = /^(?:在校|在职|任职|实习|工作|项目|起止|学习|就读|教育|经历|入离职|起止年月|在校起止|项目起止)(?:日期|时间|周期|年月)?$/;
  const rowSelector = '.ant-form-item,.el-form-item,.arco-form-item,.no-form-item,.form-item,.form-group,.form-row,[data-field]';
  function layoutLabel(el) {
    const cell = el.closest('td');
    const row = cell?.parentElement;
    const column = cell?.closest('table')?.tHead?.rows[0]?.cells[cell.cellIndex];
    if (row && column?.colSpan === 1 && caption(column)) return column;
    const isChoiceNode = el.matches('input[type="radio"],input[type="checkbox"]') ||
      (choiceGroupSel && el.matches(choiceGroupSel)) ||
      (choiceWrapperSel && el.matches(choiceWrapperSel)) ||
      el.matches('[role="radiogroup"],[role="group"]');
    // The control may sit inside many layers of a UI library, with the caption in a sibling column.
    for (let child = el, depth = 0; child?.parentElement && depth < 10; child = child.parentElement, depth++) {
      if (child.matches('form,section,fieldset,body,tr')) break;
      const rowBox = child.parentElement;
      if (rowBox.matches(rowSelector)) {
        const labels = [...rowBox.querySelectorAll('label,[class*="label" i],dt,[class*="field-title" i]')]
          .filter(n => n.closest(rowSelector) === rowBox && !n.contains(el) && !el.contains(n) &&
            (!choiceWrapperSel || !n.closest(choiceWrapperSel)) &&
            (!choiceGroupSel || !n.closest(choiceGroupSel)) &&
            (!n.htmlFor || n.htmlFor===el.id) && caption(n));
        if (new Set(labels.map(caption)).size === 1) return labels[0];
        const title = rowBox.firstElementChild;
        if (title && !title.contains(el) && !el.contains(title) && title.matches('span,div,dt,strong') && caption(title) &&
            !title.matches('[role],[aria-live],[class*=hint i],[class*=error i]') &&
            (isChoiceNode || rowBox.querySelectorAll(`${native},${editor},${ariaWidgets}`).length===1)) return title;
      }
      let previous = child.previousElementSibling;
      while (previous && (!visible(previous) || previous.matches('i,svg,.required,.asterisk') && !caption(previous))) previous = previous.previousElementSibling;
      if (previous) {
        const title = caption(previous);
        if (previous.matches('summary') && globalThis.applyMateModuleName?.(title)) break;
        const marked = previous.matches('label:not([for]),dt,th,[class*="label" i],[class*="caption" i],[class*="field-title" i]') || previous.querySelector('label:not([for]),[class*="label" i]');
        if (title && (!sectionName.test(title) || marked || el.matches('textarea')) && (marked || fieldName.test(title) || isPrivate(title))) return previous;
      }
      const siblings = child.parentElement.querySelectorAll('input:not([type=hidden]),textarea,select,[role="combobox"]');
      if (siblings.length > 1 && !child.closest('[role="combobox"]')) {
        if (isChoiceNode && [...siblings].every(s => s.matches('input[type="radio"],input[type="checkbox"]'))) continue;
        const rangeTitle=child.parentElement.previousElementSibling;
        if (siblings.length===2 && timeRange.test(caption(rangeTitle))) return rangeTitle;
        break;
      }
    }
    return null;
  }

  function layoutGroup(el) {
    // A single form can contain several sibling headings. Never take the first heading of the whole form.
    const headings = '.group-title,h2,h3,h4,h5,legend,[role="heading"],[class*="section-title" i],[class*="groupTitle" i],[class*="sectionTitle" i]';
    for (let child=el, depth=0; child?.parentElement && depth<24; child=child.parentElement, depth++) {
      if (child.matches('form,body')) break;
      const known = globalThis.applyMateSectionRoots?.get(child.parentElement);
      if (known) return known;
      for (let before=child.previousElementSibling; before; before=before.previousElementSibling) {
        const direct=before.matches(headings);
        const header=before.matches('header,[class*=header i],[class*=title i]');
        if (!direct && !header && before!==child.previousElementSibling) continue;
        const title=header || direct ? before.querySelector('h2,h3,h4,span,strong,[class*=title i]') : null;
        const name=caption(before) || caption(title);
        if (name && (before.matches('.group-title') || sectionName.test(name))) return name;
        if (direct && name) return null;
      }
    }
    return null;
  }

  const identifiers = new Map(Object.entries({
    name:'姓名', fullname:'姓名', realname:'姓名', candidatename:'姓名', applicantname:'姓名',
    phone:'联系电话', mobile:'手机号', mobilenumber:'手机号', cellphone:'手机号',tel:'联系电话',phonenumber:'联系电话',
    email:'邮箱',emailaddress:'邮箱',website:'个人网站',linkedin:'LinkedIn',currentcity:'现居城市',
    school:'学校',schoolname:'学校名称',university:'学校',universityname:'学校名称',major:'专业',majorcategory:'专业类别',majorclass:'专业类',disciplinecategory:'学科门类',firstleveldiscipline:'一级学科',faculty:'学院',majorname:'专业名称',degree:'学位',educationlevel:'学历',
    graduationdate:'毕业时间',enrollmentdate:'入学时间',startdate:'开始时间',enddate:'结束时间',gpa:'绩点',
    companyname:'公司名称',positionname:'职位名称',projectname:'项目名称',projectrole:'项目角色',projectdescription:'项目描述',
    responsibilitydescription:'职责描述',workdescription:'工作描述',selfevaluation:'自我评价',skills:'技能',awardname:'获奖名称'
  }));
  function fromAttribute(el) {
    const auto = attr(el,'autocomplete')?.split(' ').pop();
    const attribute = attr(el,'name') || attr(el,'id') || attr(el.closest('[name^="form-item-"]'),'name');
    const key = attribute?.replace(/^form-item-/,'').replace(/^(?:education|projects?|experience)(?:\[\d+\]|\.\d+)\./i,'').replace(/[-_]/g,'').toLowerCase();
    if (key === 'name' && layoutGroup(el) && !/基本|个人|personal/i.test(layoutGroup(el))) return null;
    return identifiers.get(key) || identifiers.get(auto) || (el.type==='email' ? '邮箱' : el.type==='tel' ? '联系电话':null);
  }
  function visibleHeading(el) {
    return el && visible(el) ? metadata(text(el)?.replace(/\s*[*＊]\s*$/, '')) : null;
  }

  const marked = n=>/^[*＊]|[*＊]$|[（(]必填[）)]/.test(text(n)?.trim() || '') || !!n?.querySelector('.required,.asterisk,[data-required=true]');

  function choiceShellFor(el) {
    if (!el.matches('input[type="radio"], input[type="checkbox"]')) return null;
    if (visible(el)) return null;
    const enclosingLabel = el.closest('label');
    if (enclosingLabel && visible(enclosingLabel) && !disabled(enclosingLabel) &&
        enclosingLabel.querySelectorAll('input:not([type="hidden"]),textarea,select').length === 1) {
      return enclosingLabel;
    }
    const id = attr(el, 'id');
    if (id) {
      const linked = el.getRootNode().querySelector(`label[for="${CSS.escape(id)}"]`);
      if (linked && visible(linked) && !disabled(linked)) return linked;
    }
    if (choiceWrapperSel) {
      const wrapper = el.closest(choiceWrapperSel);
      if (wrapper && visible(wrapper) && !disabled(wrapper) &&
          wrapper.querySelectorAll('input:not([type="hidden"]),textarea,select').length === 1) {
        return wrapper;
      }
    }
    return null;
  }

  function rowLabelFor(container, members = []) {
    if (!container) return null;
    const containsMember = n => container.contains(n) || members.some(m => n.contains(m.choiceShell || m.anchor) || n.contains(m.anchor));
    const row = container.matches(rowSelector) ? container : container.closest(rowSelector);
    if (row) {
      const labels = [...row.querySelectorAll('label,[class*="label" i],dt,[class*="field-title" i]')]
        .filter(n => n.closest(rowSelector) === row && !containsMember(n) &&
          (!choiceWrapperSel || !n.closest(choiceWrapperSel)) &&
          (!choiceGroupSel || !n.closest(choiceGroupSel)) &&
          !n.htmlFor && caption(n));
      if (new Set(labels.map(caption)).size === 1) return labels[0];
      const title = row.firstElementChild;
      if (title && !containsMember(title) && title.matches('span,div,dt,strong,label') && caption(title) &&
          !title.matches('[role],[aria-live],[class*=hint i],[class*=error i]')) return title;
    }
    return layoutLabel(container);
  }

  const pillActionText = /^(?:(?:提交|申请|删除|保存|添加|新增|增加|新建|补充|展开|收起|上传|下载|取消|确定|确认|登录|注册|下一步|上一步|返回|编辑|修改|搜索|重置|筛选|过滤|只看|全选|清空)(?:$|[\s\d（(])|(?:submit|delete|add|save|upload|download|cancel|confirm|filter|search|reset|edit|next|prev|back)\b)/i;
  function discoverPillGroups(root) {
    const map = new Map();
    const excludeRegion = 'nav,header,footer,aside,[role="toolbar"],[role="menubar"],[role="tablist"],[role="navigation"],[contenteditable]';
    const byParent = new Map();
    for (const btn of root.querySelectorAll('button[type="button"][aria-pressed], [role="button"][aria-pressed]')) {
      const pressed = btn.getAttribute('aria-pressed');
      if (pressed !== 'true' && pressed !== 'false') continue;
      if (!visible(btn) || disabled(btn) || btn.closest(excludeRegion)) continue;
      if (btn.matches('a[href],[role="tab"],[role="menuitem"],[aria-haspopup],[aria-controls]')) continue;
      if (btn.querySelector('input,textarea,select,button,a[href],[contenteditable]')) continue;
      const optionText = clean(btn.textContent) || clean(attr(btn, 'aria-label'));
      if (!optionText || optionText.length > 40 || isPrivate(optionText) || pillActionText.test(optionText)) continue;
      const container = (choiceGroupSel && btn.closest(choiceGroupSel)) || btn.closest('[role="group"]') || btn.parentElement;
      if (!container || container.matches('body,form,main,section')) continue;
      if (!container.closest(`form,[role="form"],fieldset,section,${rowSelector}`)) continue;
      if (container.querySelector('input:not([type="hidden"]),textarea,select,[role="combobox"],[contenteditable="true"]')) continue;
      if (!byParent.has(container)) byParent.set(container, []);
      byParent.get(container).push({ btn, optionText });
    }
    for (const [container, items] of byParent) {
      if (items.length < 2) continue;
      const explicit = explicitLabel(container);
      const heading = groupLabel(container);
      const visualNode = rowLabelFor(container, items.map(it => ({ anchor: it.btn })));
      const visualTitle = caption(visualNode);
      const near = nearby(container);
      const labelObj = explicit ? { ...explicit, label: clean(explicit.label) || explicit.label } :
        heading ? { label: heading, label_source: 'group', confidence: 0.91 } :
        visualTitle ? { label: visualTitle, label_source: 'visual_label', confidence: 0.90 } :
        near && !generic.test(near) && !sectionName.test(near) ? { label: near, label_source: 'adjacent_text', confidence: 0.62 } : null;
      if (!labelObj?.label || isPrivate(labelObj.label)) continue;
      const type = container.matches('[aria-multiselectable="true"],[data-multiple="true"]') ? 'checkbox' : 'radio';
      const required = container.matches('[aria-required="true"]') || !!visualNode?.matches('.required,.is-required,.ant-form-item-required') ||
        !!visualNode?.querySelector('.required,.ant-form-item-required') || !!container.closest('.ant-form-item-has-required,.el-form-item.is-required,[data-required="true"]') ||
        /^[*＊]|[*＊]$|[（(]必填[）)]/.test(text(visualNode) || '');
      const groupInfo = { container, type, labelObj, required };
      for (const { btn, optionText } of items) map.set(btn, { ...groupInfo, optionText });
    }
    return map;
  }

  function fileTrigger(el) {
    if (!el.matches('input[type="file"]')) return null;
    const replacement = el.closest('.send_list > li.send_box .resume_box')?.querySelector('label[for="resume-upload"]');
    if (el.id==='resume-upload' && replacement?.control===el && visible(replacement) && !disabled(replacement)) return replacement;
    const upload = el.closest('.send_list > li.send_box .el-upload');
    if (upload && visible(upload) && !disabled(upload) && upload.querySelectorAll('input[type=file]').length===1) return upload;
    const wrapper = el.closest('.ant-upload[role="button"],label,[role=button],[data-upload],.upload-trigger');
    if (!wrapper || wrapper.querySelectorAll('input[type=file]').length !== 1 || !visible(wrapper) || disabled(wrapper)) return null;
    const triggers = [...wrapper.querySelectorAll('button,[role="button"],a:not([href])')].filter(visible);
    if (triggers.length) return triggers.length===1 && !disabled(triggers[0]) ? triggers[0] : null;
    return wrapper.matches('label') && wrapper.control!==el ? null : wrapper;
  }

  function describe(el, group, fallback, visual, trigger) {
    const explicit = explicitLabel(el) || (fallback && explicitLabel(fallback));
    if (explicit && !generic.test(explicit.label) && !timeRange.test(clean(explicit.label)) && !(/^(?:请选择|请填写|请输入|搜索|search|select)/i.test(explicit.label) && visual)) return {...explicit, label:clean(explicit.label) || explicit.label};
    const visualText = caption(visual) || (explicit && timeRange.test(clean(explicit.label)) ? clean(explicit.label) : null);
    const range = el.closest(rangePicker);
    if (range && !visualText) {
      const pair = [...range.querySelectorAll('input:not([type=hidden])')].filter(visible);
      if (pair.length === 2 && pair.includes(el)) return {label:pair[0]===el ? '开始时间':'结束时间', label_source:'visual_label', confidence:0.84};
    }
    if (visualText && timeRange.test(visualText)) {
      const pair = (range || el.closest(picker) || visual?.nextElementSibling || el.closest(rowSelector))?.querySelectorAll('input:not([type=hidden])');
      if (pair?.length===2 && [...pair].includes(el)) {
        const label = pair[0]===el ? '开始时间':'结束时间';
        return {label, label_source:'visual_label',confidence:0.86};
      }
    }
    if (visualText && !timeRange.test(visualText)) return { label: visualText, label_source: 'visual_label', confidence: 0.90 };
    if (trigger) {
      const heading = el.closest('.upload-resume')?.querySelector(':scope > .upload-resume-title');
      const label = visibleHeading(heading) || layoutGroup(el);
      if (label) return { label, label_source: 'upload_label', confidence: 0.88 };
    }
    const ownLabel = el.matches('[role="checkbox"], [role="radio"]') && !el.matches(native) ? text(el) : null;
    if (ownLabel) return { label: ownLabel, label_source: 'control_text', confidence: 0.89 };
    const placeholder = attr(el, 'placeholder') || attr(el, 'aria-placeholder') || attr(fallback, 'placeholder');
    if (placeholder && !generic.test(placeholder)) return { label: placeholder, label_source: 'placeholder', confidence: 0.72 };
    // This compound telephone control omits a visual label. Its form item explicitly names the country code.
    if (el.matches('[role="combobox"]') && el.closest('.no-form-item')?.getAttribute('name') === 'form-item-phoneInternationalCode') {
      return { label: '电话区号', label_source: 'form_item_name', confidence: 0.87 };
    }
    const title=clean(attr(el,'title'));
    if (title && fieldName.test(title)) return {label:title,label_source:'visual_label',confidence:0.81};
    const alias = fromAttribute(el) || (fallback && fromAttribute(fallback));
    if (alias) return {label:alias, label_source:'form_item_name',confidence:0.82};
    const neighbor = nearby(el);
    if (neighbor && !generic.test(neighbor) && !sectionName.test(neighbor)) return { label: neighbor, label_source: 'adjacent_text', confidence: 0.52 };
    const legend = groupLabel(group);
    if (legend && !sectionName.test(legend)) return { label: legend, label_source: 'group', confidence: 0.68 };

    return { label: null, label_source: 'unidentified', confidence: 0 };
  }

  function fieldType(el, nativeType, label) {
    if (nativeType !== 'text' || !el.matches('input')) return nativeType;
    const auto = (attr(el, 'autocomplete') || '').split(' ').pop();
    const mode = attr(el, 'inputmode');
    if (auto === 'email' || mode === 'email' || /^(?:电子邮箱|邮箱地址|邮箱|电子邮件|邮件地址|e-?mail)$/i.test(label || '')) return 'email';
    if (auto === 'tel' || auto === 'tel-national' || mode === 'tel' || /^(?:联系电话|联系手机|电话(?:号码)?|手机(?:号码?)?|移动电话)$/.test(label || '')) return 'tel';
    return nativeType;
  }

  function selectorFor(el) {
    const segments = [];
    for (let item = el; item; item = item.parentElement) {
      let index = 1;
      for (let sibling = item.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
        if (sibling.localName === item.localName && sibling.namespaceURI === item.namespaceURI) index++;
      }
      segments.push(`${CSS.escape(item.localName)}:nth-of-type(${index})`);
    }
    return segments.reverse().join(' > ');
  }

  function locator(el, scope) {
    return { steps: [...scope, { kind: 'element', selector: selectorFor(el) }] };
  }

  function sensitive(el, group) {
    return isPrivate(attr(el, 'type'), attr(el, 'name'), attr(el, 'id'), attr(el, 'autocomplete'),
      attr(el, 'placeholder'), attr(el, 'aria-placeholder'), attr(el, 'aria-label'), attr(el, 'title'),
      referencedLabel(el), referencedLabel(el, 'aria-describedby'),
      ...Array.from(el.labels || [], text), explicitLabel(el)?.label, groupLabel(group), nearby(el)) ||
      /^(?:password|hidden)$/.test(el.type);
  }

  function optionLabel(el) {
    return attr(el, 'label') || ariaLabel(el) || text(el);
  }

  function dropdownOptions(el) {
    const dedupe = (labels) => {
      const seen = new Set(), out = [];
      for (const raw of labels) {
        const s = cleanOptionText(raw);
        if (s && !seen.has(s)) { seen.add(s); out.push({ label: s }); }
      }
      return out;
    };
    if (el.matches('select')) {
      return dedupe(Array.from(el.querySelectorAll('option')).filter((item) => !disabled(item) && !item.matches('[hidden], [aria-hidden="true"]'))
        .map(optionLabel).filter(Boolean));
    }
    const list = el.matches('input[list]') ? el.getRootNode().getElementById(attr(el, 'list')) : null;
    const anchors = [el,...el.querySelectorAll('[aria-controls],[aria-owns]')];
    const targets = new Set([el, ...anchors.flatMap(a=>[...referenced(a,'aria-controls'),...referenced(a,'aria-owns')]), ...(list ? [list] : [])]);
    const choices = new Set();
    for (const target of targets) {
      if (target !== el && el.matches('.ant-select')) {
        const st = target.ownerDocument.defaultView.getComputedStyle(target);
        if (st.height === '0px' && st.width === '0px' && st.overflow === 'hidden') continue;
      }
      for (const item of target.querySelectorAll(`${optionSelector}, option`)) {
        if (!disabled(item) && !item.matches('[hidden], [aria-hidden="true"]')) choices.add(item);
      }
    }
    return dedupe(Array.from(choices, optionLabel).filter(Boolean));
  }

  const scopes=[];
  const componentInfo = new Map();
  const moduleRoots = new Map();
  const campusNames = new Map(), manual = [], omitted = new WeakSet();
  function scanScope(root, scope = []) {
    const layout=globalThis.applyMateStructure?.(root,visible,caption);
    const campus=layout?.campus;
    campus?.names.forEach((raw,name)=>campusNames.set(name,raw));
    manual.push(...(campus?.manual || []).filter(m=>!isPrivate(m.label)));
    const start=atoms.length;
    scopes.push(root);
    scopePaths.set(root,scope);
    const known='[role=combobox],'+widget;
    const detector=globalThis.applyMateComponentDiscovery;
    const inferred=detector.discover(root,{visible,disabled,referenced,known,picker,layoutLabel,caption,explicitLabel});
    for (const [element,info] of inferred) componentInfo.set(element,info);
    const dropdowns = [...root.querySelectorAll(`[role=combobox], ${widget}`)].filter(el =>
      !el.matches('select') && !el.closest(picker) && !el.parentElement?.closest(`[role=combobox], ${widget}`));
    for (const [element,info] of inferred) {
      if (info.kind!=='date_picker' && !dropdowns.includes(element)) dropdowns.push(element);
    }
    const proxies = new Set(dropdowns);
    const dropdownContents = new Set();
    const customAnchors = new Set();
    for (const dropdown of dropdowns) {
      if (!visible(dropdown) || disabled(dropdown)) continue;
      // An ARIA combobox and its owned popup/input are one field.
      for (const list of [...referenced(dropdown, 'aria-controls'), ...referenced(dropdown, 'aria-owns'), ...dropdown.querySelectorAll('[role="listbox"]')]) dropdownContents.add(list);
      for (const child of dropdown.querySelectorAll(`input, ${widget}, [role=combobox]`)) {
        dropdownContents.add(child);
        for (const list of [...referenced(child, 'aria-controls'), ...referenced(child,'aria-owns')]) dropdownContents.add(list);
      }
    }
    const standard=[native,ariaWidgets,widget,editor,campusChoice].join(',');
    const pills=discoverPillGroups(root);
    const controls=new Set(root.querySelectorAll(standard));
    for (const el of inferred.keys()) controls.add(el);
    for (const el of pills.keys()) controls.add(el);
    const ordered=[...controls].sort((a,b)=>a===b ? 0 : a.compareDocumentPosition(b)&Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1);
    for (const el of ordered) {
      const info=inferred.get(el);
      const pill=pills.get(el);
      const shell=el.closest(campusChoice);
      const ignored=el.closest('.no_experience,.switch_box,.applicant-department,.dep_content,.hide_box > .send_content');
      if (campus?.ignored.has(el) || campus?.ignored.has(ignored) || (shell && shell!==el && campus?.groups.has(shell))) {
        omitted.add(el);
        continue;
      }
      // One option may expose an ARIA shell and a native control. Keep just one target.
      if (el.matches('input[type=radio],input[type=checkbox]')) {
        const ariaShell=el.parentElement?.closest(`[role=${el.type}]` + (el.type==='checkbox' ? ',[role=switch]' : ''));
        if (ariaShell && visible(ariaShell) && !disabled(ariaShell)) continue;
      }
      const combo = !pill && proxies.has(el);
      const editable = !pill && el.matches(editor);
      const part=layout?.labels.get(el);
      const calendar = info?.kind==='date_picker' || el.matches('input') && (el.closest(picker) || part?.date);
      if (el.matches(widget) && !combo && !el.matches(native) && !pill) continue;
      const trigger = visible(el) ? null : fileTrigger(el);
      const choiceShell = visible(el) || trigger || pill ? null : choiceShellFor(el);
      if (part?.campus && part.label==='简历附件' && el.matches('input[type=file]') &&
          atoms.some(a=>a.field.type==='file' && a.anchor.closest('.send_box')===el.closest('.send_box'))) continue;
      if (dropdownContents.has(el) || (!trigger && !choiceShell && !visible(el)) || (disabled(el) && !info?.locked)) continue;
      if (!combo && !calendar && !pill && el.matches('input:not([type="checkbox"]):not([type="radio"]):not([role="combobox"])[readonly], textarea[readonly], [aria-readonly="true"]')) continue;
      if (el.matches('input') && /^(hidden|password|button|submit|reset|image)$/.test(el.type)) continue;
      const isSwitch = !pill && attr(el, 'role') === 'switch';
      const role = pill ? pill.type : shell===el && part?.campus ? (el.matches('.el-radio')?'radio':'checkbox') : combo ? 'combobox' : editable ? 'textarea' : attr(el, 'role');
      const hostNode = choiceShell || el;
      const group = (role === 'radiogroup' ? el.parentElement : hostNode)?.closest(groupSelector) || null;
      const fieldset = hostNode.closest('fieldset');
      const inlineInput = role === 'combobox' && !el.matches('input') ? el.querySelector('input:not([type="hidden"])') : null;
      if (combo && !info?.locked && (el.matches('.is-disabled,.ant-select-disabled,.arco-select-disabled,.semi-select-disabled,.t-is-disabled,.n-select--disabled,[aria-readonly=true]') ||
          [...el.querySelectorAll('input:not([type=hidden])')].some(n=>disabled(n) || sensitive(n,group)))) continue;
      if (info && [...el.querySelectorAll('input:not([type=hidden])')].some(n=>sensitive(n,group))) continue;
      if (sensitive(el, group) || (fieldset && fieldset !== group && isPrivate(groupLabel(fieldset))) ||
        (inlineInput && sensitive(inlineInput, group))) continue;
      const nativeType = pill ? pill.type : isSwitch ? 'checkbox' : info?.kind==='date_picker' ? 'text' : role === 'combobox' ? 'combobox' : role === 'listbox' ? 'listbox' : role === 'radiogroup' ? 'radio' :
        el.matches(native) ? (el.matches('input') ? el.type : el.localName) : role;
      if (role === 'radiogroup') {
        if (!el.querySelector('input[type="radio"], [role="radio"]')) warnings.add('有单选组未提供可识别的选项。');
        continue;
      }
      let visual = part?.campus ? part.head : part?.head || layoutLabel(hostNode);
      if (!visual && info && el.parentElement?.childElementCount===2 &&
          el.previousElementSibling?.matches('span,label,dt,strong') && caption(el.previousElementSibling)) {
        visual=el.previousElementSibling;
      }
      let label = pill ? pill.labelObj : part?.campus ? {label:metadata(part.label),label_source:'visual_label',confidence:0.94} :
        describe(el, group, inlineInput, visual, trigger);
      if (isSwitch && label.label_source === 'control_text') {
        label = { label: null, label_source: 'unidentified', confidence: 0 };
      }
      if (!pill && !isSwitch && nativeType === 'checkbox' && visual && caption(visual) &&
          /^(?:是|开启|同意|接受|有|yes|true|on)$/i.test(label.label || '') && caption(visual) !== label.label) {
        label = { label: caption(visual), label_source: 'visual_label', confidence: 0.90 };
      }
      if (part && !part.campus && !isPrivate(label.label) && (!label.label || part.compound || ['adjacent_text','placeholder'].includes(label.label_source))) {
        label={label:part.label,label_source:'visual_label',confidence:0.91};
      }
      const section=layoutGroup(pill ? pill.container : hostNode);
      const groupName = / \d+$/.test(section) ? section : groupLabel(group) || section;
      if (editable && (!label.label || el.parentElement?.closest(editor) || (!el.closest('form,[role=form],section,fieldset') && !el.matches('[role=textbox],.ql-editor,[aria-label],[aria-labelledby]')))) continue;
      if (isPrivate(label.label, groupName, visibleHeading(visual))) continue;
      if (info?.kind==='date_picker' && el.matches('input')) {
        const siblings=[...el.parentElement.querySelectorAll('input')].filter(n=>inferred.get(n)?.kind==='date_picker');
        const hint=attr(el,'placeholder') || '';
        if (siblings.length===2 && (/开始|结束|start|end/i.test(hint) || timeRange.test(caption(visual)))) {
          label={label:/结束|end/i.test(hint)?'结束时间':/开始|start/i.test(hint)?'开始时间':
            siblings[0]===el?'开始时间':'结束时间', label_source:'visual_label',confidence:0.86};
        }
      }
      const type = fieldType(el, nativeType, label.label);
      const nativeGroup = !pill && !isSwitch && el.matches('input') && (type === 'radio' || type === 'checkbox');
      const name = attr(el, 'name') || attr(inlineInput, 'name');
      const required = (pill ? pill.required : false) || [...(el.labels || []),...referenced(el,'aria-labelledby').filter(n=>!possibleAnswer(n))].some(marked) ||
        !!part?.required || el.matches('[required], [aria-required="true"]') || !!inlineInput?.matches('[required], [aria-required="true"]') ||
        !!visual?.matches('.required, .is-required, .ant-form-item-required') || !!visual?.querySelector('.required,.ant-form-item-required') || !!hostNode.closest(rowSelector)?.querySelector('.ant-form-item-label .ant-form-item-required') || !!hostNode.closest('.ant-form-item-has-required, .el-form-item.is-required, [data-required="true"]') ||
        (!part?.campus && /^[*＊]|[*＊]$|[（(]必填[）)]/.test(text(visual) || label.label || '')) ||
        ((type === 'checkbox' || type === 'radio') && !!group?.matches('[aria-required="true"]'));
      let choices = /^(select|combobox|listbox)$/.test(type) || el.matches('input[list]') ? dropdownOptions(el) : [];
      if (choices.length > 250) {
        choices = [];
        warnings.add('部分选项超过 250 项，填写时在当前控件内核对。');
      }
      if ((type === 'combobox' || type === 'listbox') && !choices.length) warnings.add('部分下拉框按需加载，填写时会在对应控件中查找选项。');
      const location = locator(el, scope);
      if (type === 'radio' || type === 'checkbox') {
        const option = pill ? pill.optionText : isSwitch ? (label.label || '开启') :
          shell===el && part?.campus ? text(el.querySelector('.el-radio__label,.el-checkbox__label')) :
          explicitLabel(el)?.label || (choiceShell ? text(choiceShell) : null) || (!el.matches(native) ? text(el) : null);
        if (option) choices.push({ label: option, locator: location });
      }
      const choiceGroup = !pill && !isSwitch && (type === 'radio' || type === 'checkbox') && choiceGroupSel ? hostNode.closest(choiceGroupSel) : null;
      const rawRowBox = !pill && !isSwitch && (type === 'radio' || type === 'checkbox') && !group && !choiceGroup ? hostNode.closest(rowSelector) : null;
      const choiceBox = rawRowBox && !rawRowBox.querySelector(`input:not([type="hidden"]):not([type="${type}"]),textarea,select,[role="combobox"],[contenteditable="true"]`) ? rawRowBox : null;
      atoms.push({
        choiceRow: part?.choice, choiceShell, choiceGroup, choiceBox, pillGroup: pill?.container || null, pillInfo: pill || null, isSwitch,
        anchor: el, owner: el.form || el.closest('form') || root, group, nativeGroup, scope: root,
        field: {
          ...label, type, required, placeholder: attr(el, 'placeholder') || attr(el, 'aria-placeholder') || attr(inlineInput, 'placeholder'),
          name, id: attr(el, 'id') || attr(inlineInput, 'id'), options: choices, group: groupName, locator: location,
          ...(type !== nativeType ? { native_type: nativeType } : {}),
          ...(trigger ? { trigger_locator: locator(trigger, scope) } : {}),
          ...(type === 'file' ? { accept: (attr(el, 'accept') || '').split(',').map((token) => token.trim()).filter(Boolean) } : {}),
        },
      });
      customAnchors.add(el);
    }
    layout?.organize(atoms.slice(start));
    layout?.modules.forEach((name,box)=>moduleRoots.set(box,name));
    if (Array.from(root.querySelectorAll(unsupported)).some((el) => !customAnchors.has(el) && !dropdownContents.has(el) && !omitted.has(el) && !el.closest('.send_list > li.send_box .switch_box,.send_list > li.send_box .el-dropdown') && !el.closest(`${native}, ${ariaWidgets}`) && visible(el) && !disabled(el))) {
      warnings.add('页面包含富文本或非标准控件，部分字段可能无法识别。');
    }
    for (const el of root.querySelectorAll('*')) {
      if (el.shadowRoot && displayed(el)) scanScope(el.shadowRoot, [...scope, { kind: 'shadow', selector: selectorFor(el) }]);
      if (!el.matches('iframe, frame') || !visible(el)) continue;
      const frameDocument = el.contentDocument;
      if (frameDocument?.documentElement) scanScope(frameDocument, [...scope, { kind: 'frame', selector: selectorFor(el) }]);
      else warnings.add('有跨域或受沙箱限制的嵌入页面，无法识别其中的字段。');
    }
  }

  const anchors = [];
  const fieldAnchors = [];
  function mergeFields() {
    const fields = [];
    const consumed = new Set();
    for (const atom of atoms) {
      if (consumed.has(atom)) continue;
      anchors.push(atom.anchor);
      const { field, group, owner, scope, nativeGroup } = atom;
      const choice = !atom.isSwitch && (field.type === 'radio' || field.type === 'checkbox');
      const ariaGroup = choice && group?.matches(field.type === 'radio' ? '[role="radiogroup"]' : '[role="group"]');
      const boundary = 'section,fieldset,[data-repeat-row],[data-experience-row],[data-section],.experience_box,.info_list,[role=tabpanel]';
      const box=atom.anchor.closest(boundary);
      const sameChoice = (other) => !other.isSwitch && other.field.type === field.type && other.scope === scope && other.owner === owner &&
        other.anchor.closest(boundary)===box && !consumed.has(other);
      const compatibleName = (other) => (!other.field.name && !field.name) || (!!field.name && other.field.name === field.name);
      let members = [atom];
      if (choice && atom.pillGroup) {
        members = atoms.filter((other) => sameChoice(other) && other.pillGroup === atom.pillGroup);
      } else if (choice && atom.choiceRow) {
        members = atoms.filter(other=>sameChoice(other) && other.choiceRow===atom.choiceRow);
      } else if (choice && nativeGroup && field.name) {
        members = atoms.filter((other) => sameChoice(other) && other.nativeGroup && other.anchor.getAttribute('name') === atom.anchor.getAttribute('name') &&
          other.group === group && other.choiceGroup === atom.choiceGroup);
      } else if (ariaGroup) {
        members = atoms.filter((other) => sameChoice(other) && other.group === group && (!other.nativeGroup || (field.type === 'radio' && !other.field.name)));
      } else if (choice && atom.choiceGroup) {
        members = atoms.filter((other) => sameChoice(other) && other.choiceGroup === atom.choiceGroup && compatibleName(other));
      } else if (choice && atom.choiceBox) {
        members = atoms.filter((other) => sameChoice(other) && other.choiceBox === atom.choiceBox && compatibleName(other));
      }
      if (!members.includes(atom)) members = [atom];
      for (const member of members) consumed.add(member);
      const asQuestion = members.length > 1 || (field.type === 'radio' && !!(group || atom.choiceGroup));
      if (!asQuestion) { fields.push(field); fieldAnchors.push(atom.choiceShell || atom.anchor); continue; }
      const sharedGroup = group && members.every((member) => member.group === group) ? group : null;
      const sharedContainer = sharedGroup ||
        (atom.pillGroup && members.every((member) => member.pillGroup === atom.pillGroup) ? atom.pillGroup : null) ||
        (atom.choiceGroup && members.every((member) => member.choiceGroup === atom.choiceGroup) ? atom.choiceGroup : null) ||
        (atom.choiceBox && members.every((member) => member.choiceBox === atom.choiceBox) ? atom.choiceBox : null);
      const explicit = sharedContainer && explicitLabel(sharedContainer);
      const heading = groupLabel(sharedContainer);
      const visualNode = !atom.choiceRow && !atom.pillGroup && !explicit && !heading && sharedContainer ? rowLabelFor(sharedContainer, members) : null;
      const visualTitle = caption(visualNode);
      const resolvedLabel = atom.choiceRow || atom.pillGroup ? {} :
        explicit ? { ...explicit, label: clean(explicit.label) || explicit.label } :
        heading ? { label: heading, label_source: 'group', confidence: 0.91 } :
        visualTitle ? { label: visualTitle, label_source: 'visual_label', confidence: 0.91 } :
        { label: null, label_source: 'unidentified', confidence: 0 };
      const groupRequired = !!visualNode?.matches('.required,.is-required,.ant-form-item-required') ||
        !!visualNode?.querySelector('.required,.ant-form-item-required') ||
        !!sharedContainer?.matches('[aria-required="true"],.ant-form-item-has-required,.el-form-item.is-required,[data-required="true"]') ||
        (!atom.choiceRow && /^[*＊]|[*＊]$|[（(]必填[）)]/.test(text(visualNode) || ''));
      const mergedField = {
        ...field,
        ...resolvedLabel,
        group: atom.choiceRow ? field.group : (heading || field.group),
        required: groupRequired || members.some((member) => member.field.required),
        name: members.every((member) => member.field.name === field.name) ? field.name : null,
        id: members.length === 1 ? field.id : null, placeholder: null,
        locator: sharedContainer ? locator(sharedContainer, field.locator.steps.slice(0, -1)) : field.locator,
        options: members.flatMap((member) => member.field.options),
      };
      if (isPrivate(mergedField.label, mergedField.group)) {
        anchors.pop();
        continue;
      }
      fields.push(mergedField);
      fieldAnchors.push(sharedContainer || atom.choiceShell || atom.anchor);
      if (members.some((member) => !member.field.options.length)) warnings.add('有单选或多选选项缺少可识别的标签。');
    }
    return fields.map((field, index) => ({ field_key: `field_${String(index + 1).padStart(3, '0')}`, ...field }));
  }

  function pageInfo() {
    const jobs = new Set();
    const companies = new Set();
    const url = new URL(location.href);
    const collect = (target, value) => { if (metadata(value)) target.add(metadata(value)); };
    function jobPosting(value, depth = 0) {
      if (!value || typeof value !== 'object' || depth > 5) return;
      if (Array.isArray(value)) { for (const record of value) jobPosting(record, depth + 1); return; }
      if ([value['@type']].flat().some((type) => typeof type === 'string' && /(?:^|[/:])JobPosting$/.test(type))) {
        collect(jobs, value.title);
        for (const employer of [value.hiringOrganization].flat()) collect(companies, employer?.name);
      }
      jobPosting(value['@graph'], depth + 1);
      jobPosting(value.mainEntity, depth + 1);
    }
    for (const source of document.querySelectorAll('script[type="application/ld+json"]')) {
      if (source.textContent.length > 100_000) continue;
      try { jobPosting(JSON.parse(source.textContent)); } catch { /* Ignore malformed page metadata. */ }
    }
    const title = metadata(document.title) || '';
    const headings = Array.from(document.querySelectorAll('h1, h2, [role="heading"]')).filter(visible).slice(0, 20).map(text);
    for (const posting of document.querySelectorAll('[itemscope][itemtype$="/JobPosting"]')) {
      const position = posting.querySelector('[itemprop="title"]');
      const employer = posting.querySelector('[itemprop="hiringOrganization"]');
      const employerName = employer?.querySelector('[itemprop="name"]');
      collect(jobs, attr(position, 'content') || text(position));
      collect(companies, attr(employerName, 'content') || text(employerName) || attr(employer, 'content'));
    }
    for (const value of [title, attr(document.querySelector('meta[property="og:title"]'), 'content'), ...headings]) {
      if (!value) continue;
      const parts = value.split(/\s+(?:[|｜·]|[-–—])\s+|[|｜]/);
      for (const part of parts) {
        collect(jobs, part.match(/^(?:招聘岗位|职位名称|职位|岗位|job title|position)\s*[:：]\s*(.+)$/i)?.[1]);
        collect(companies, part.match(/^(?:招聘公司|公司名称|公司|雇主|company|employer)\s*[:：]\s*(.+)$/i)?.[1]);
      }
    }
    if (url.hostname==='join.qq.com' && url.pathname==='/resumeedit.html' && campusNames.size) collect(companies,'腾讯');
    const byteCampus=url.hostname==='jobs.bytedance.com' && /^\/campus\/resume\/\d+\/apply\/?$/.test(url.pathname);
    if (byteCampus && /加入字节跳动/.test(title)) collect(companies,'字节跳动');
    for (const el of document.querySelectorAll('main .job-title,main [class*="jobTitle" i],main [class*="position-title" i],main [class*="job-title" i]'+(byteCampus?',main [class*="title" i]':''))) {
      if (el.closest('form,nav,button,[role=option]')) continue;
      const name=caption(el);
      if (name && name.length<=60 && !/投递简历|申请信息|^校招$/.test(name) && (!byteCampus || /实习|经理|工程师|运营|产品|开发|设计|分析|研发|销售|专员|研究员/.test(name))) collect(jobs,name);
    }
    let publicRoute = '';
    if (kuaishouCareer) {
      for (const el of document.querySelectorAll('.job-and-action-btns .job-info')) {
        if (visible(el)) collect(jobs, text(el)?.match(/^投递职位\s*[:：]\s*(.+)$/)?.[1]);
      }
      collect(companies, attr(document.querySelector('meta[name="description"]'), 'content')?.match(/^([^，。]{1,30}?)招聘官方平台(?:[，。]|$)/)?.[1]);
      // Other fragments may carry tokens or answers; only keep the known public numeric job route.
      publicRoute = url.hash.match(/^#\/official\/[a-z-]+\/job-apply\/\d+(?=[?#]|$)/i)?.[0] || '';
    }
    if (document.querySelector('.job-apply-page')) {
      if (Array.from(document.querySelectorAll('[role="dialog"] .not-login-modal')).some(visible)) {
        warnings.add('页面显示登录提示；当前结果仅预览已显示的表单结构。登录后请重新识别。');
      }
      const unexpanded = [...new Set(Array.from(document.querySelectorAll('.resume-form-group .no-content-plus-btn')).filter(visible).map(layoutGroup).filter(Boolean))];
      if (unexpanded.length) warnings.add(`以下分组尚未添加条目：${unexpanded.join('、')}。展开后可重新识别。`);
    }
    if (jobs.size > 1 || companies.size > 1) warnings.add('页面上的岗位或公司信息不一致，无法确认冲突项。');
    return { url: `${url.origin}${url.pathname}${publicRoute}`, domain: url.hostname, title,
      company: companies.size === 1 ? [...companies][0] : null,
      job_title: jobs.size === 1 ? [...jobs][0] : null };
  }

  const scopePaths = new Map();
  scanScope(document);
  if(scopes.some(scope=>scope.querySelector('details:not([open]) input,[hidden] input:not([type=hidden]),[aria-hidden=true] textarea,[aria-hidden=true] select'))) warnings.add('仍有隐藏或条件字段，显示后请重新识别。');
  const merged = mergeFields();
  let exportedMenuBudget = 2500;
  for (const [i,field] of merged.entries()) {
    const proof = globalThis.applyMateAddedOwner?.(anchors[i]);
    if (proof && field.group?.replace(/ \d+$/, '') !== proof.group) field.group = proof.group;
    if (field.type === 'combobox' && !field.options.length) {
      const observed = globalThis.applyMateDropdownResults?.get(anchors[i]);
      if (observed && observed.complete && observed.type === field.type && observed.label === field.label &&
          observed.group === field.group && Array.isArray(observed.options) && observed.options.length) {
        const seen = new Set();
        const exported = [];
        for (const raw of observed.options) {
          const textVal = cleanOptionText(raw);
          if (textVal && !seen.has(textVal)) { seen.add(textVal); exported.push({ label: textVal }); }
        }
        if (exported.length && exported.length <= 250 && exportedMenuBudget >= exported.length) {
          field.options = exported;
          exportedMenuBudget -= exported.length;
        }
      }
    }
  }
  const fields = globalThis.applyMateUnderstandFields ? globalThis.applyMateUnderstandFields(merged) : merged;
  if (anchors.some(n=>componentInfo.has(n))) warnings.add('标有“仅查看”的组件可以定位，不会发送到桌面或自动填写。');
  const page = pageInfo();
  const required = fields.filter((field) => field.required).length;
  /** @type {ScanResult} */
  const result = { page, fields, summary: { total: fields.length, required, optional: fields.length - required,
    unidentified: fields.filter((field) => !field.label).length }, warnings: [...warnings] };
  // Keep node identity private to this extension's isolated world. No answers are read by the scanner.
  const readMap = capture => globalThis.applyMateBuildMap({capture,componentInfo,
    scopes, moduleRoots, campusNames, fields, anchors, fieldAnchors, visible, caption, isPrivate, possibleAnswer, disabled,
    locate: el => locator(el,scopePaths.get(el.getRootNode())),
  });
  if (recheck) return {result, atoms, scopes, moduleRoots, anchors, fieldAnchors, visible, text, isPrivate, omitted, campusNames, componentInfo, readMap};
  globalThis.applyMateReadMap = readMap;
  globalThis.applyMateReview={titles:Object.fromEntries(campusNames),manual};
  globalThis.applyMateModuleTitles=[...new Set(moduleRoots.values())];
  globalThis.applyMateInspect = () => inspect(true);
  globalThis.applyMateBindScan = () => inspect(false);
  globalThis.applyMateRelease?.();
  const edited = globalThis.applyMateCarryEdits || globalThis.applyMateEdits || new WeakSet();
  delete globalThis.applyMateCarryEdits;
  globalThis.applyMateEdits = edited;
  const abort = new AbortController();
  for (const atom of atoms) {
    const mark = event => { if (event.isTrusted && globalThis.applyMateOwnWrite !== atom.anchor) edited.add(atom.anchor); };
    for (const name of ['input','change']) atom.anchor.addEventListener(name, mark, {capture:true,signal:abort.signal});
  }
  globalThis.applyMateRelease = () => { abort.abort(); delete globalThis.applyMateUndo; };
  const url = location.href;
  const controls = nodes => new Map(nodes.map(a => [JSON.stringify(a.field.locator), a]));
  const original = controls(atoms);
  // A dependent dropdown can populate after a parent choice. Keep every other identity check.
  const stamp = field => JSON.stringify(field.type === 'combobox' || (field.type === 'select' &&
    /专业|学科|院校|学校|学院|学历|学位/.test(field.label)) ? {...field,options:[]} : field);
  const signatures = new Map(fields.map(f=>[f.field_key, stamp(f)]));
  globalThis.applyMateTargets = (partial=false) => {
    if (location.href !== url) return null;
    const fresh = inspect(true);
    if (JSON.stringify(fresh.result.page)!==JSON.stringify(page)) return null;
    const current = controls(fresh.atoms);
    // Newly inserted unrelated controls can shift field numbers during a fill. Never rebind by index.
    const keys = new Map(fields.map(f=>[JSON.stringify(f.locator),f.field_key]));
    const targets = new Map();
    for (const next of fresh.result.fields) {
      const field = partial ? {...next,field_key: keys.get(JSON.stringify(next.locator))} : next;
      if (signatures.get(field.field_key)!==stamp(field)) continue;
      const locations = ['radio','checkbox'].includes(field.type) ? field.options : [field];
      const elements = locations.map(item=>{
        const key = JSON.stringify(item.locator);
        const a = original.get(key), b = current.get(key);
        return a && a.anchor===b?.anchor && a.owner===b.owner ? a.anchor : null;
      });
      if(elements.every(Boolean)) targets.set(field.field_key,{field,elements,edited,reviewOnly:elements.some(el=>componentInfo.has(el) || fresh.componentInfo.has(el))});
    }
    if (!partial && (targets.size!==fields.length || fresh.result.fields.length!==fields.length)) return null;
    return targets;
  };
  return result;
})();
