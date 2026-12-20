import { HarnessError } from '@deepseek-ai/dsh-error'

export type ResumeCode =
  | 'SESSION_NOT_FOUND'
  | 'PATH_OUTSIDE_ROOT'
  | 'TRANSCRIPT_TOO_LARGE'
  | 'TRANSCRIPT_UNREADABLE'
  | 'NODE_ZSTD_UNAVAILABLE'

export class ResumeError extends HarnessError {
  constructor(message: string, code: ResumeCode, options?: ErrorOptions) {
    super(message, code, options)
    this.name = 'ResumeError'
  }
}
