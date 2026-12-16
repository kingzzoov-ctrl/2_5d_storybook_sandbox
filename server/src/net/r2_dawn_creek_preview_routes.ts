/** Explicit request adapter for captive local fixtures. This is not HTTP login
 * or a listener: the trusted caller supplies a non-serialized object handle. */
import type {createDawnCreekPreviewEndpoint} from './r2_dawn_creek_preview_endpoint.ts';

type Endpoint<P>=ReturnType<typeof createDawnCreekPreviewEndpoint<P>>;
type Connected<P>=Extract<ReturnType<Endpoint<P>['open']>,{status:'connected'}>['endpoint'];
export const previewFixtureOrigin='https://r2-preview-fixture.invalid';
const prefix=previewFixtureOrigin+'/__r2_fixture/';
function json(value:unknown,status=200) {
  return new Response(JSON.stringify(value),{status,headers:{
    'content-type':'application/json','cache-control':'no-store',
  }});
}
const deny=(status:number)=>json({status:'denied'},status);

async function body(request:Request):Promise<string|null> {
  if(request.headers.get('content-type')!=='application/json'||!request.body||request.bodyUsed)return null;
  let reader:ReadableStreamDefaultReader<Uint8Array>|undefined;
  const bytes=new Uint8Array(256);
  let size=0,done=false;
  try {
    reader=request.body.getReader();
    for(;;) {
      const p=await reader.read();
      if(p.done){done=true;break;}
      if(!(p.value instanceof Uint8Array)||p.value.length>bytes.length-size)return null;
      bytes.set(p.value,size);size+=p.value.length;
    }
    if(!size)return null;
    return new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,size));
  } catch {return null;}
  finally {
    if(reader) {
      if(!done)void reader.cancel().catch(()=>{});
      reader.releaseLock();
    }
  }
}

export function createDawnCreekPreviewFixtureRoutes<P>(mode:'r2-captive-fixture-routes@1',
  service:Endpoint<P>, authorities:readonly {capability:object;principal:P}[]) {
  if(mode!=='r2-captive-fixture-routes@1')throw new Error('Explicit R2 fixture handler required');
  if(authorities.some(({capability})=>capability===null||typeof capability!=='object'))
    throw new Error('R2 fixture capabilities must be object identities');
  const configured=new Map(authorities.map(({capability,principal})=>[capability,{principal}]));
  if(configured.size!==authorities.length)throw new Error('Duplicated R2 fixture capability');
  const sessions=new Map<object,Connected<P>>();
  return async function handle(request:Request,capability:object):Promise<Response> {
    const authority=configured.get(capability);
    if(!authority)return deny(403);
    if(request.headers.get('origin')!==previewFixtureOrigin||!request.url.startsWith(prefix))return deny(403);
    const route=request.url.slice(prefix.length);
    if(route!=='open'&&route!=='state'&&route!=='command'&&route!=='close')return deny(404);
    if(request.method!==(route==='state'?'GET':'POST'))return deny(405);
    if(route!=='command'&&request.body!==null)return deny(400);
    if(route==='open') {
      if(sessions.has(capability))return deny(403);
      const bound=service.open(authority.principal);
      if(bound.status!=='connected')return deny(403);
      sessions.set(capability,bound.endpoint);
      return json({status:'connected'});
    }
    const current=sessions.get(capability);
    if(!current)return deny(403);
    if(route==='close') {
      sessions.delete(capability);
      current.close();
      return json({status:'closed'});
    }
    if(route==='state')return json(current.read());
    const raw=await body(request);
    if(raw===null)return deny(400);
    // A close while the body stream was pending must not dispatch into a retired lease.
    if(sessions.get(capability)!==current)return deny(403);
    return json(current.dispatch(raw));
  };
}
