import { HarnessError } from '@deepseek-ai/dsh-error'

export class FigureStudioError extends HarnessError {
  constructor(message: string, code: string, options?: { cause?: unknown }) {
    super(message, code, options)
    this.name = 'FigureStudioError'
  }
}
