import { HarnessError } from '@deepseek-ai/dsh-error'

export type CalcCode =
  | 'CALC_SYNTAX'
  | 'CALC_DIVISION_BY_ZERO'
  | 'CALC_LIMIT_EXCEEDED'
  | 'CALC_NON_INTEGER_POWER'
  | 'CALC_UNDEFINED'
  | 'CALC_UNKNOWN_UNIT'
  | 'CALC_UNIT_MISMATCH'
  | 'CALC_UNKNOWN_TIME_ZONE'
  | 'CALC_INVALID_DATE'

export class CalcError extends HarnessError {
  constructor(message: string, code: CalcCode, options?: ErrorOptions) {
    super(message, code, options)
    this.name = 'CalcError'
  }
}
