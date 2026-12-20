import type { Context } from '@deepseek-ai/cordis'
import { hubOperation, hubRoutes } from './hub-operations.ts'

interface ExactRoute {path:string;methods:['POST'];requestBody:'buffered';fetch(request:Request):Promise<Response>}
/** rc.5's shared Fetch handler admits only owner peers to exact routes. */
export function registerHubRpc(ctx: Context, lifetime: AbortSignal) {
  const routes = ctx.get('connection').fetch as {register(route:ExactRoute):()=>Promise<void>}
  for (const operation of hubRoutes) {
    const method = `werden/${operation}`
    ctx.effect(() => routes.register({path:`/api/${method}`,methods:['POST'],requestBody:'buffered', async fetch(request) {
      if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') return new Response(null,{status:415})
      const text = await request.text()
      if (Buffer.byteLength(text) > 256 * 1024 + 1024) return new Response(null,{status:413})
      let envelope
      try { envelope = JSON.parse(text) } catch { return new Response(null,{status:400}) }
      if (envelope?.type !== 'client-request' || typeof envelope.rpcId !== 'string' || !envelope.rpcId || envelope.method !== method) return new Response(null,{status:400})
      const signal = AbortSignal.any([request.signal,lifetime])
      let result
      try {
        signal.throwIfAborted()
        const value = await hubOperation(ctx, operation, envelope.payload, signal)
        result = {ok:true,value:value ?? null}
      } catch (error) {
        signal.throwIfAborted()
        const cause = error as Error & {code?:string}
        result = {ok:false,error:{code:cause.code ?? 'BRIDGE_ERROR',message:cause.message,details:{}}}
      }
      return Response.json({type:'server-response',rpcId:envelope.rpcId,result},{headers:{'Cache-Control':'no-store'}})
    }}))
  }
}
