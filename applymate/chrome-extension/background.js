// The built-in side-panel toggle skips the activeTab grant. Handle the toolbar
// action instead, then open the panel synchronously with that user gesture.
chrome.action.onClicked.addListener((tab) => {
  if (!Number.isInteger(tab.windowId)) return;
  chrome.sidePanel.open({ windowId: tab.windowId }).then(() => {
    // Refresh an already-open panel after granting access to a new tab.
    chrome.runtime.sendMessage({ type: 'refresh-active-tab', windowId: tab.windowId }).catch(() => {});
  }).catch(console.error);
});
