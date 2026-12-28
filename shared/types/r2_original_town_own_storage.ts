/** One selected original town #513 own drawer. This is only wire shape,
 * never a player, file, terrain, writer or authorization proof. */
export const ORIGINAL_TOWN_OWN_STORAGE = Object.freeze({
  version:'original-native-town-513@1',
  kind:'original-native-town-own-storage@1',
  siteId:513,x:250,y:265,reach:5,slots:24,maxItems:480,
} as const);

const spec=ORIGINAL_TOWN_OWN_STORAGE;
type Rec=Record<string,unknown>;
const record=(value:unknown):Rec|null=>{
  if(value===null||typeof value!=='object'||Array.isArray(value))return null;
  const proto=Object.getPrototypeOf(value);
  return proto===Object.prototype||proto===null?value as Rec:null;
};
const exact=(r:Rec,keys:readonly string[]):boolean=>Object.keys(r).length===keys.length&&keys.every(k=>Object.hasOwn(r,k));
const whole=(x:unknown,min:number,max=Number.MAX_SAFE_INTEGER):x is number=>
  typeof x==='number'&&Number.isSafeInteger(x)&&x>=min&&x<=max;
export const originalTownStorageRef=(value:unknown):value is string=>
  typeof value==='string'&&value.length===32&&/^[0-9a-f]{32}$/.test(value);

export type OriginalTownStorageRevision=Readonly<{storageId:string;rev:number}>;
export function originalTownStorageRevision(value:unknown):OriginalTownStorageRevision|null{
  if(typeof value!=='string')return null;
  const match=/^([0-9a-f]{32}):(0|[1-9][0-9]{0,15})$/.exec(value);
  if(!match||match[0]!==value)return null;
  const storageId=match[1],rev=Number(match[2]);
  return storageId!==undefined&&whole(rev,0)&&String(rev)===match[2]?Object.freeze({storageId,rev}):null;
}
export function advancedOriginalTownStorageRevision(before:unknown,after:unknown):boolean{
  const a=originalTownStorageRevision(before),b=originalTownStorageRevision(after);
  return a!==null&&b!==null&&a.storageId===b.storageId&&a.rev<Number.MAX_SAFE_INTEGER&&b.rev===a.rev+1;
}

export type OriginalTownStorageInventoryProof=Readonly<{version:typeof spec.version;owner:string;ref:string;revision:string}>;
/** Optional actual selected full INV companion, emitted only after the
 * positively correlated native result. Shape alone is not a bag proof. */
export function readOriginalTownStorageInventoryProof(raw:unknown):OriginalTownStorageInventoryProof|null{
  try{
    const v=record(raw);
    return v&&exact(v,['version','owner','ref','revision'])&&v.version===spec.version&&
      typeof v.owner==='string'&&v.owner.length>0&&originalTownStorageRef(v.ref)&&
      typeof v.revision==='string'&&originalTownStorageRevision(v.revision)!==null?
      Object.freeze({version:spec.version,owner:v.owner,ref:v.ref,revision:v.revision}):null;
  }catch{return null;}
}

export type OriginalTownOwnStorageRequest=
  |Readonly<{op:'LIST';ref:string}>
  |Readonly<{op:'STORE'|'TAKE';ref:string;revision:string;itemId:number;count:number}>
  |Readonly<{op:'READBACK';ref:string;revision:string;priorRef:string}>;

/** Old USE_OWN_CHEST action only; omitted old envelope is the old contract.
 * The native selected caller still has to independently prove everything.
 * The raw WS includes t/action; an in-process old payload may omit them. */
export function readOriginalTownOwnStorageRequest(raw:unknown):OriginalTownOwnStorageRequest|null{
  try{
    const p=record(raw);
    if(!p||p.x!==spec.x||p.y!==spec.y||
        (Object.hasOwn(p,'t')&&p.t!=='action')||
        (Object.hasOwn(p,'action')&&p.action!=='USE_OWN_CHEST'))return null;
    const q=record(p.ownStorage);
    if(!q||q.version!==spec.version||!originalTownStorageRef(q.ref))return null;
    const outer=['x','y','ownStorage',...(Object.hasOwn(p,'t')?['t']:[]),
      ...(Object.hasOwn(p,'action')?['action']:[])];
    const inner=['version','ref','op'];
    if(q.op==='LIST'&&exact(q,inner)&&exact(p,outer))
      return Object.freeze({op:q.op,ref:q.ref});
    if(typeof q.revision!=='string'||originalTownStorageRevision(q.revision)===null)return null;
    if(q.op==='READBACK'&&exact(q,[...inner,'revision','priorRef'])&&exact(p,outer)&&
        originalTownStorageRef(q.priorRef)&&q.priorRef!==q.ref)
      return Object.freeze({op:q.op,ref:q.ref,revision:q.revision,priorRef:q.priorRef});
    if((q.op==='STORE'||q.op==='TAKE')&&exact(q,[...inner,'revision'])&&
        exact(p,[...outer,'itemId','count'])&&whole(p.itemId,1)&&
        whole(p.count,-spec.maxItems,spec.maxItems)&&(q.op==='STORE'?p.count>0:p.count<0))
      return Object.freeze({op:q.op,ref:q.ref,revision:q.revision,itemId:p.itemId,count:p.count});
    return null;
  }catch{return null;}
}

export function originalTownOwnStorageIntent(input:OriginalTownOwnStorageRequest){
  const head={version:spec.version,ref:input.ref,op:input.op};
  const ownStorage=input.op==='LIST'?head:input.op==='READBACK'?
    {...head,revision:input.revision,priorRef:input.priorRef}:{...head,revision:input.revision};
  const intent={action:'USE_OWN_CHEST' as const,x:spec.x,y:spec.y,ownStorage:Object.freeze(ownStorage),
    ...(input.op==='STORE'||input.op==='TAKE'?{itemId:input.itemId,count:input.count}:{})};
  return readOriginalTownOwnStorageRequest(intent)===null?null:Object.freeze(intent);
}

export type OriginalTownOwnStorageRow=Readonly<{itemId:number;count:number}>;
type ReplyBase=Readonly<{kind:typeof spec.kind;ref:string;owner:string;room:'play';siteId:513;x:250;y:265}>;
type Complete=Readonly<{revision:string;rows:readonly OriginalTownOwnStorageRow[]}>;
type Mutation=Readonly<{itemId:number;delta:number}>;
export type OriginalTownOwnStorageReply=
  |(ReplyBase&Complete&Readonly<{op:'LIST';state:'listed'}>)
  |(ReplyBase&Complete&Mutation&Readonly<{op:'STORE'|'TAKE';state:'committed'}>)
  |(ReplyBase&Complete&Mutation&Readonly<{op:'READBACK';state:'readback';priorRef:string;resolution:'committed'}>)
  |(ReplyBase&Complete&Readonly<{op:'READBACK';state:'readback';priorRef:string;resolution:'not-written'}>)
  |(ReplyBase&Readonly<{op:OriginalTownOwnStorageRequest['op'];state:'refused';revision?:string;rows?:readonly OriginalTownOwnStorageRow[]}>)
  |(ReplyBase&Readonly<{op:OriginalTownOwnStorageRequest['op'];state:'unknown';priorRef?:string;revision?:string}>);

function readRows(raw:unknown):readonly OriginalTownOwnStorageRow[]|null{
  if(!Array.isArray(raw)||raw.length>spec.slots)return null;
  const rows:OriginalTownOwnStorageRow[]=[];
  let last=0,total=0;
  for(const value of raw){
    const r=record(value);
    if(!r||!exact(r,['itemId','count'])||!whole(r.itemId,last+1)||!whole(r.count,1,spec.maxItems))return null;
    total+=r.count;if(total>spec.maxItems)return null;
    last=r.itemId;rows.push(Object.freeze({itemId:r.itemId,count:r.count}));
  }
  return Object.freeze(rows);
}
const isOp=(x:unknown):x is OriginalTownOwnStorageRequest['op']=>
  x==='LIST'||x==='STORE'||x==='TAKE'||x==='READBACK';

/** Consume the selected response discriminant even if the rest is malformed.
 * It must never fall through as an old unrelated successful chest action. */
export function isOriginalTownOwnStorageResult(frame:unknown):boolean{
  try{
    const f=record(frame),e=f?record(f.effect):null;
    return f?.action==='USE_OWN_CHEST'&&e?.kind===spec.kind;
  }catch{return false;}
}

/** Strict output decoder. Matching a reply is still the current actor/epoch,
 * locally sent ref, painted revision and original physical panel's job. */
export function readOriginalTownOwnStorageReply(frame:unknown):OriginalTownOwnStorageReply|null{
  try{
    const f=record(frame),e=f?record(f.effect):null;
    if(!f||f.action!=='USE_OWN_CHEST'||!e||e.kind!==spec.kind||!isOp(e.op)||
        !originalTownStorageRef(e.ref)||typeof e.owner!=='string'||e.owner.length===0||
        e.room!=='play'||e.siteId!==spec.siteId||e.x!==spec.x||e.y!==spec.y)return null;
    const op=e.op,base=Object.freeze({kind:spec.kind,ref:e.ref,owner:e.owner,room:'play' as const,
      siteId:spec.siteId,x:spec.x,y:spec.y});
    const keys=['kind','ref','owner','room','siteId','x','y','op','state'];
    if(f.ok===false&&f.kind==='INVALID'){
      if(e.state==='unknown'){
        if(exact(e,keys))return Object.freeze({...base,op,state:e.state} as const);
        if(exact(e,[...keys,'priorRef','revision'])&&originalTownStorageRef(e.priorRef)&&
            ((op==='STORE'||op==='TAKE')||e.priorRef!==e.ref)&&typeof e.revision==='string'&&originalTownStorageRevision(e.revision)!==null)
          return Object.freeze({...base,op,state:e.state,priorRef:e.priorRef,revision:e.revision} as const);
      }
      if(e.state==='refused'){
        if(exact(e,keys))return Object.freeze({...base,op,state:e.state} as const);
        const rows=readRows(e.rows);
        if(exact(e,[...keys,'revision','rows'])&&typeof e.revision==='string'&&
            originalTownStorageRevision(e.revision)!==null&&rows!==null)
          return Object.freeze({...base,op,state:e.state,revision:e.revision,rows} as const);
      }
      return null;
    }
    if(f.ok!==true||f.kind!=='OK'||typeof e.revision!=='string'||
        originalTownStorageRevision(e.revision)===null)return null;
    const rows=readRows(e.rows);
    if(rows===null)return null;
    const known={...base,revision:e.revision,rows};
    const complete=[...keys,'revision','rows'];
    if(op==='LIST'&&e.state==='listed'&&exact(e,complete))
      return Object.freeze({...known,op,state:e.state} as const);
    const itemId=e.itemId,delta=e.delta;
    const hasDelta=whole(itemId,1)&&whole(delta,-spec.maxItems,spec.maxItems)&&delta!==0;
    if((op==='STORE'||op==='TAKE')&&e.state==='committed'&&exact(e,[...complete,'itemId','delta'])&&
        hasDelta&&whole(itemId,1)&&whole(delta,-spec.maxItems,spec.maxItems)&&(op==='STORE'?delta>0:delta<0))
      return Object.freeze({...known,op,state:e.state,itemId,delta} as const);
    if(op==='READBACK'&&e.state==='readback'&&originalTownStorageRef(e.priorRef)&&e.priorRef!==e.ref){
      const readback={...known,op:'READBACK' as const,state:'readback' as const,priorRef:e.priorRef};
      if(e.resolution==='not-written'&&exact(e,[...complete,'priorRef','resolution']))
        return Object.freeze({...readback,resolution:e.resolution} as const);
      if(e.resolution==='committed'&&exact(e,[...complete,'priorRef','resolution','itemId','delta'])&&
          hasDelta&&whole(itemId,1)&&whole(delta,-spec.maxItems,spec.maxItems))
        return Object.freeze({...readback,resolution:e.resolution,itemId,delta} as const);
    }
    return null;
  }catch{return null;}
}
