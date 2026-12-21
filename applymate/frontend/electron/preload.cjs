const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('applymateDesktop', Object.freeze({
  getAppInfo: () => ipcRenderer.invoke('applymate:get-app-info'),
  exportCareer: (id, extension) => ipcRenderer.invoke('applymate:export-career', id, extension),
  saveResumeCopy: (format, content) => ipcRenderer.invoke('applymate:save-resume-copy', format, content),
  getChromeStatus: () => ipcRenderer.invoke('applymate:chrome-status'),
  getChromeLatest: () => ipcRenderer.invoke('applymate:chrome-latest'),
  getChromeJobs: () => ipcRenderer.invoke('applymate:chrome-jobs'),
  getChromeJob: (jobId) => ipcRenderer.invoke('applymate:chrome-job', jobId),
  prepareChromeFill: (jobId, requestId, sessionId) => ipcRenderer.invoke('applymate:chrome-fill', jobId, requestId, sessionId),
  editChromeJob: (jobId, company, jobTitle) => ipcRenderer.invoke('applymate:chrome-job-edit', jobId, company, jobTitle),
  deleteChromeJob: (jobId) => ipcRenderer.invoke('applymate:chrome-job-delete', jobId),
  clearChromeLatest: () => ipcRenderer.invoke('applymate:chrome-clear'),
}))
