import { hidden } from './turn-projector.ts'

type Row = Record<string, unknown>
const row = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {}
const focus = /(?:研究|课题|项目|论文|实验|我们|我的|本次|主要|核心|当前|长期|最终|这个)?(?:的)?(?:研究目标|课题目标|研究背景|项目背景|研究方向|核心问题|研究问题|研究内容|目标|背景)(?:是|为|在于|包括|[:：])|(?:本课题|本研究|我们|我想|我们想|我在|正在|我的课题|这个项目)(?:旨在|要研究|研究的是|主要研究|希望解决|致力于|拟研究|研究|想研究)|\b(?:our|my|the) (?:research |project )?(?:goal|objective|background|research question) (?:is|was)\b/i
const change = /决定(?:改|把|将|用|选|采用|不再|停止|放弃|暂停|转|继续|保留|取消|先|：|了|要|从)|(?:改为|改成|转向|换成|不再采用|放弃|搁置|暂停|停止投入|先别在|暂时不做|推翻)(?=.{0,40}(?:方案|方法|方向|实验|研究|课题|猜想|假设|基线|算力|模型|算法|路线|数据|验证|标准|项目))|(?:证伪|否定了|验证了|锁定标准|里程碑|关键转折|新猜想|新假设|我猜想|我们猜想|实验失败|复现失败|实验发现|实验表明|观察到|结果显示|结果表明|证据不足|意外发现|需要复核)|\b(?:we decided|i decided|switch to|abandon|milestone|new hypothesis|results show|observed|disproved|failed to reproduce)\b/i
const unsafe = /(?:password|passwd|credential|authorization|api[_-]?key|token|secret|bearer\s|cookie|private.key|密钥|凭据|口令|密码|令牌|https?:\/\/|[a-z]:[\\/]|[\w.-]+@[\w.-]+\.|[\w-]{30,}|<[^>]+>|```|\[MNEMON\])/i

export interface TurnSignals { background?: string; candidate?: string }

function humanText(data: Row): string {
  const message = row(data.message)
  // rc.5 also commits runtime context as user/message. Never infer authorship from the event name.
  for (const layer of [data, message]) {
    if (hidden(layer) || layer.injected || layer.origin || layer.form === 'recall' ||
        (layer.role !== undefined && layer.role !== 'user')) return ''
    if (layer.source !== undefined) {
      const source = row(layer.source)
      if (source.kind !== 'user' || hidden(source) || source.injected || source.form === 'recall') return ''
    }
  }
  // Do not let a nested source vouch for unrelated top-level content, or vice versa.
  const author = data.content !== undefined ? data : message
  if (row(author.source).kind !== 'user') return ''
  const content = author.content
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.map(value => {
    const block = row(value)
    return !hidden(block) && block.type === 'text' && typeof block.text === 'string' ? block.text : '\n'
  }).join('')
}

/** Only human sentences within the exact, completed turn are eligible. Never read model prose. */
export function detectTurn(records: readonly unknown[], throughSeq: number): TurnSignals | undefined {
  const events = records.map(value => {
    const record = row(value)
    const event = row(record.event ?? record)
    const data = row(event.data)
    return { seq: event.seq, type: event.type, data, private: hidden(record) || hidden(event) || hidden(data) }
  })
  const end = events.findIndex(e => e.seq === throughSeq && e.type === 'turn/end')
  const last = events[end]
  if (!last || last.private) return undefined
  if (row(last.data.reason).kind !== 'completed') return {}
  let start = end - 1
  while (start >= 0 && events[start]?.type !== 'turn/start') {
    if (['turn/end', 'session/end-seed'].includes(String(events[start]?.type))) return undefined
    start--
  }
  const first = events[start]
  if (!first || first.private || (first.data.turn !== undefined && last.data.turn !== undefined && first.data.turn !== last.data.turn)) return undefined
  const proposals = new Set<string>()
  let registered = false
  const signals: TurnSignals = {}
  let prev = first.seq
  for (const event of events.slice(start + 1, end)) {
    if (typeof prev !== 'number' || typeof event.seq !== 'number' || event.seq <= prev || event.seq >= throughSeq) return undefined
    prev = event.seq
    if (event.private) continue
    const d = event.data
    if (event.type === 'tool/call' && d.name === 'werden_continuity_propose') {
      const key = d.callId ?? d.id
      if (typeof key === 'string' && key) proposals.add(key)
    }
    if (event.type === 'tool/result') {
      const message = row(d.message)
      const key = message.toolCallId ?? d.callId ?? d.toolCallId
      if (typeof key === 'string' && proposals.has(key) && !d.error && !d.isError && !message.isError) registered = true
    }
    if (event.type !== 'user/message') continue
    const text = humanText(d)
    if (!text || unsafe.test(text)) continue
    for (const sentence of text.split(/(?<=[。？！!?\n；;])/u)) {
      if (/[?？]|(?:吗|如何|是否|要不要)|(?:标题|字体|颜色|字号|背景色|白色|蓝色|排版|样式|界面|按钮|图标)/.test(sentence)) continue
      const part = sentence.trim().replace(/[。！!；;]$/u, '').trim()
      if (!part || part.length > 320 || /^(?:请解释|举例|假如|假设你|比如|是否|请问|如果)/.test(part)) continue
      if (focus.test(part)) signals.background = part
      if (change.test(part)) signals.candidate = part
    }
  }
  if (registered) delete signals.candidate
  return signals
}
