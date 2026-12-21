import type { DispatchRequest } from '@werden-science/dsh-contracts'
import type { Orchestrator } from '../orchestrator.ts'
export * from './adapters.ts'
export * from './protocol.ts'

/** Admission is a durable dispatch receipt. Session completion is observed by the host. */
export class DshNativeAdapter {
  readonly id='dsh-native'
  constructor(private engine:Pick<Orchestrator,'dispatch'|'stopSession'>) {}
  async probe(signal?:AbortSignal){signal?.throwIfAborted();return {available:true,degraded:false}}
  dispatch(parent:string,request:DispatchRequest,signal?:AbortSignal){return this.engine.dispatch(parent,request,signal)}
  cancel(parent:string,sessionId:string){return this.engine.stopSession(parent,sessionId)}
}
