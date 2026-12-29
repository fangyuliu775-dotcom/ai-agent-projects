// Declarative component-library & recruiting-site structural catalog (read-only metadata, no click actions).
;(() => {
  // Common SPA/ATS section card containers that may omit <form> or <section> tags when empty.
  const sectionCardSelectors = [
    '.resume-form-group',
    '.send_list > li.send_box',
    '[class*="form-group" i]',
    '[class*="module-card" i]',
    '[class*="resume-section" i]',
    '[class*="applyFormModule" i]',
  ];

  // Common SPA/component-library non-native add-button wrappers (including :hover-only cursor:pointer divs).
  const addButtonSelectors = [
    '.no-content-plus-btn',
    '[class*="add-btn" i]',
    '[class*="addBtn" i]',
    '[class*="plus-btn" i]',
    '[class*="plusBtn" i]',
    '[class*="add-item" i]',
    '[class*="addItem" i]',
    '[class*="add-more" i]',
    '[class*="add-entry" i]',
    '[class*="add-experience" i]',
    '[class*="add-record" i]',
    '[class*="add-row" i]',
    '[class*="add-block" i]',
  ];

  // Standard UI-library plus icon elements (Ant Design, Element, Arco, Semi, generic iconfonts).
  const plusIconSelectors = [
    '.anticon-plus',
    '.anticon-plus-circle',
    '.el-icon-plus',
    '.el-icon-circle-plus',
    '.el-icon-circle-plus-outline',
    '.arco-icon-plus',
    '.semi-icon-plus',
    '[data-icon="plus"]',
    '[data-icon="plus-circle"]',
    '.icon-plus',
    '.icon-add',
  ];

  // Standard UI-library select widgets, triggers, popups, options, and choice controls (generic, cross-site).
  const selectWidgetSelectors = [
    '.ant-select',
    '.ant-cascader',
    '.ant-cascader-picker',
    '.el-select',
    '.el-select-v2',
    '.el-cascader',
    '.arco-select',
    '.arco-cascader',
    '.semi-select',
    '.semi-cascader',
    '.ivu-select',
    '.t-select',
    '.t-cascader',
    '.n-select',
    '.n-cascader',
    '.ud__select',
    '.atsx-select',
  ];

  const selectTriggerSelectors = [
    '.ant-select-selector',
    '.el-select__wrapper',
    '.el-select-v2__wrapper',
    '.el-input__inner',
    '.arco-select-view',
    '.arco-select-view-single',
    '.arco-select-view-multiple',
    '.semi-select-selection',
    '.t-input',
    '.t-select-input',
    '.n-base-selection',
    '.ivu-select-selection',
    '.ud__select__selector',
    '.atsx-select-selector',
  ];

  const selectPopupSelectors = [
    '.ant-select-dropdown',
    '.ant-cascader-dropdown',
    '.ant-cascader-menus',
    '.el-select-dropdown',
    '.el-select-v2__dropdown',
    '.el-cascader-panel',
    '.arco-select-popup',
    '.arco-select-dropdown',
    '.semi-select-option-list',
    '.ivu-select-dropdown',
    '.t-select__dropdown',
    '.n-base-select-menu',
    '.ud__select__popup',
    '.atsx-select-dropdown',
  ];

  const selectOptionSelectors = [
    '.ant-select-item-option',
    '.el-select-dropdown__item',
    '.el-select-v2__dropdown-item',
    '.arco-select-option',
    '.semi-select-option',
    '.ivu-select-item',
    '.t-select-option',
    '.n-base-select-option',
    '.ud__select__option',
    '.atsx-select-item-option',
  ];

  const choiceWrapperSelectors = [
    '.ant-radio-wrapper',
    '.ant-radio-button-wrapper',
    '.ant-checkbox-wrapper',
    '.el-radio',
    '.el-radio-button',
    '.el-checkbox',
    '.el-checkbox-button',
    '.arco-radio',
    '.arco-radio-button',
    '.arco-checkbox',
    '.semi-radio',
    '.semi-checkbox',
    '.t-radio',
    '.t-radio-button',
    '.t-checkbox',
    '.n-radio',
    '.n-radio-button',
    '.n-checkbox',
    '[class*="radio-item" i]',
    '[class*="checkbox-item" i]',
    '[class*="radio-wrapper" i]',
    '[class*="checkbox-wrapper" i]',
  ];

  const choiceGroupSelectors = [
    '.ant-radio-group',
    '.ant-checkbox-group',
    '.el-radio-group',
    '.el-checkbox-group',
    '.arco-radio-group',
    '.arco-checkbox-group',
    '.semi-radioGroup',
    '.semi-checkboxGroup',
    '.t-radio-group',
    '.t-checkbox-group',
    '.n-radio-group',
    '.n-checkbox-group',
    '[class*="radio-group" i]',
    '[class*="checkbox-group" i]',
    '[class*="radioGroup" i]',
    '[class*="checkboxGroup" i]',
  ];

  const cascaderSelector = '.ant-cascader,.ant-cascader-picker,.el-cascader,.arco-cascader,.semi-cascader,.t-cascader,.n-cascader,[aria-haspopup="tree"]';
  const multiSelectSelector = 'select[multiple],.ant-select-multiple,.el-select--multiple,.arco-select-multiple,.semi-select-multiple,.t-select-input--multiple,.n-select--multiple,[aria-multiselectable="true"]';
  const selectWidgetSelector = selectWidgetSelectors.join(',');
  const selectTriggerSelector = selectTriggerSelectors.join(',');
  const selectPopupSelector = selectPopupSelectors.join(',');
  const selectOptionSelector = selectOptionSelectors.join(',');
  const choiceWrapperSelector = choiceWrapperSelectors.join(',');
  const choiceGroupSelector = choiceGroupSelectors.join(',');

  const sectionCardSelector = sectionCardSelectors.join(',');
  const addButtonSelector = addButtonSelectors.join(',');
  const plusIconSelector = plusIconSelectors.join(',');
  const headingTags = 'h1,h2,h3,h4,h5,h6,[role=heading],legend,summary,caption,.group-title,.send_title,.module-title,.section-title';
  const forbiddenInside = 'input,textarea,select,button,a[href],[role=button],[contenteditable]';

  function compactBox(el) {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.width <= 260 && r.height <= 64;
  }

  // Decide whether a non-native wrapper (div/span/a:not([href])) acts as an add trigger
  // even when resting cursor is "auto" (e.g., cursor:pointer declared only on :hover).
  function isLikelyAddContainer(el, hasPlus, shortAddText) {
    if (!el || !el.matches('div,span,i,a:not([href])')) return false;
    if (el.matches(headingTags) || el.closest('label,p')) return false;
    if (el.childElementCount > 4 || el.querySelector(forbiddenInside)) return false;
    const text = el.textContent.trim().replace(/\s+/g, ' ');
    if (text.length > 28) return false;
    if (el.matches(addButtonSelector) && (hasPlus || shortAddText || !text)) return compactBox(el);
    if (hasPlus && (shortAddText || !text)) return compactBox(el);
    return false;
  }

  // Deduplicate nested candidate elements: if an outer compact wrapper is already a candidate,
  // fold descendant icon/svg flags into the outer wrapper and drop the nested child.
  function dedupeNested(map, isLarge) {
    const nodes = [...map.keys()];
    for (const child of nodes) {
      if (!map.has(child)) continue;
      for (let p = child.parentElement; p; p = p.parentElement) {
        if (!map.has(p)) continue;
        if (isLarge && isLarge(p)) break;
        const parentVal = map.get(p);
        const childVal = map.get(child);
        if (typeof parentVal === 'boolean' && typeof childVal === 'boolean') {
          map.set(p, parentVal || childVal);
        } else if (parentVal && typeof parentVal === 'object' && childVal && typeof childVal === 'object') {
          if (childVal.plus) parentVal.plus = true;
          if (childVal.has_graphic) parentVal.has_graphic = true;
        }
        map.delete(child);
        break;
      }
    }
    return map;
  }

  globalThis.applyMateAdapters = {
    sectionCardSelector,
    addButtonSelector,
    plusIconSelector,
    selectWidgetSelector,
    selectTriggerSelector,
    selectPopupSelector,
    selectOptionSelector,
    choiceWrapperSelector,
    choiceGroupSelector,
    cascaderSelector,
    multiSelectSelector,
    isLikelyAddContainer,
    dedupeNested,
  };
})();
