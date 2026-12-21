import type { BridgeJob, BridgeLatest, BridgeResponse, BridgeStatus } from './ChromeBridge'

declare global {
  interface Window {
    applymateDesktop?: {
      exportCareer(id: string, extension: string): Promise<'saved' | 'cancelled' | 'exists' | 'error'>
      saveResumeCopy(format: 'pdf' | 'docx', content: string): Promise<'saved' | 'cancelled' | 'exists' | 'error'>
      getChromeStatus(): Promise<BridgeResponse<BridgeStatus>>
      getChromeLatest(): Promise<BridgeResponse<BridgeLatest | null>>
      getChromeJobs(): Promise<BridgeResponse<BridgeJob[]>>
      getChromeJob(jobId: string): Promise<BridgeResponse<BridgeLatest | null>>
      prepareChromeFill(jobId: string, requestId: string, sessionId: string): Promise<BridgeResponse<{count: number; expires_at: number}>>
      editChromeJob(jobId: string, company: string | null, jobTitle: string | null): Promise<BridgeResponse<null>>
      deleteChromeJob(jobId: string): Promise<BridgeResponse<null>>
      clearChromeLatest(): Promise<BridgeResponse<null>>
      getAppInfo(): Promise<{ name: string; version: string }>
    }
  }
}
