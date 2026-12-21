import { HarnessError } from '@deepseek-ai/dsh-error'

export type ExternalRuntime = 'claude-code' | 'codex'
export interface RuntimeEvent { stream: 'stdout' | 'stderr'; kind: string; text: string; toolName?: string }
export interface RuntimeResult { summary: string; tokensIn?: number; tokensOut?: number }
function count(n: unknown) { return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : undefined }

/** Both CLIs can exit after emitting partial assistant text. Only protocol completion counts. */
export class RunProtocol {
  private summary = ''
  private result?: RuntimeResult
  private failed = false
  constructor(private id: ExternalRuntime) {}
  accept(line: string): RuntimeEvent {
    let event
    try { event = JSON.parse(line) } catch (cause) { throw new HarnessError('无效的 CLI JSONL 事件', 'RUNTIME_PROTOCOL', { cause }) }
    if (!event || typeof event.type !== 'string') throw new HarnessError('CLI 事件缺少类型', 'RUNTIME_PROTOCOL')
    const item = event.item
    let toolName: string | undefined
    if (this.id === 'claude-code') {
      if (event.type === 'assistant') {
        const block = Array.isArray(event.message?.content) && event.message.content.find((b: {type?:string}) => b?.type === 'tool_use')
        if (block && typeof block.name === 'string') toolName = block.name
      }
      if (event.type === 'result') {
        if (event.is_error || event.subtype !== 'success') this.failed = true
        else if (typeof event.result === 'string') this.result = this.finish(event.result, event.usage)
      }
    } else {
      if (event.type === 'item.completed' && item?.type === 'agent_message' && typeof item.text === 'string') this.summary = item.text
      if (item && ['command_execution','file_change','mcp_tool_call'].includes(item.type)) toolName = item.type
      if (event.type === 'turn.failed' || event.type === 'error') this.failed = true
      if (event.type === 'turn.completed') this.result = this.finish(this.summary, event.usage)
    }
    return { stream: 'stdout', kind: event.type.slice(0,80), text: line, ...(toolName ? {toolName} : {}) }
  }
  private finish(summary:string, usage?:{input_tokens?:unknown;output_tokens?:unknown}) {
    const tokensIn=count(usage?.input_tokens), tokensOut=count(usage?.output_tokens)
    return {summary:summary.slice(0,16000),...(tokensIn!==undefined?{tokensIn}:{}),...(tokensOut!==undefined?{tokensOut}:{})}
  }
  completed() {
    if (this.failed || !this.result?.summary.trim()) throw new HarnessError('CLI 未提交成功的任务结果', 'RUNTIME_INCOMPLETE')
    return this.result
  }
}
