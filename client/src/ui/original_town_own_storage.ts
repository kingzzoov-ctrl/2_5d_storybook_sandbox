/** Only the selected original town #513 personal drawer. The current native
 * welcome and actual complete own bag are supplied by main. The panel never
 * supplies identity, placement or authority, and never retries a mutation. */
import { ITEM_BY_ID } from '../../../shared/constants/items.ts';
import {
  ORIGINAL_TOWN_OWN_STORAGE as SPEC,advancedOriginalTownStorageRevision,
  isOriginalTownOwnStorageResult,readOriginalTownOwnStorageReply,
  type OriginalTownOwnStorageRequest,type OriginalTownOwnStorageRow,type OriginalTownStorageInventoryProof,
} from '../../../shared/types/r2_original_town_own_storage.ts';
import type { OwnInventorySnapshot } from './inventory.ts';

export type OriginalTownStorageOwner=Readonly<{session:object;epoch:number;roomId:string;actorId:string}>;
export type OriginalTownStorageView=Readonly<{
  owner:OriginalTownStorageOwner;atSite:boolean;bag:OwnInventorySnapshot|null;bagProof:OriginalTownStorageInventoryProof|null;
}>;
export interface OriginalTownStoragePorts{
  current():OriginalTownStorageView|null;
  send(owner:OriginalTownStorageOwner,request:OriginalTownOwnStorageRequest):boolean;
  otherOpen():boolean;
  onOpen():void;
  notice(text:string):void;
}
export interface OriginalTownStoragePanel{
  mount(root:HTMLElement,placeEntry:(button:HTMLButtonElement)=>()=>void):void;
  update():void;
  onActionResult(frame:unknown):boolean;
  close():void;
  isOpen():boolean;
  hitAt(x:number,y:number):boolean;
  ownsKey(target:EventTarget|null):boolean;
  dispose():void;
}
type Book=Readonly<{owner:OriginalTownStorageOwner;ref:string;revision:string;rows:readonly OriginalTownOwnStorageRow[]}>;
type Change=Readonly<{op:'STORE'|'TAKE';itemId:number;count:number;
  rows:readonly OriginalTownOwnStorageRow[];bag:OwnInventorySnapshot}>;
type Pending={owner:OriginalTownStorageOwner;ref:string;revision:string;
  change:Change|null;unknown:boolean;lateRefusalAllowed:boolean};
type ReadFlight=Readonly<{owner:OriginalTownStorageOwner;request:Extract<OriginalTownOwnStorageRequest,{op:'LIST'|'READBACK'}>;
  pending:Pending|null}>;
type Selection=Readonly<{mode:'STORE'|'TAKE';itemId:number;available:number;book:Book;bag:OwnInventorySnapshot}>;
const WAIT_MS=10_000;
const UNCONFIRMED='这次存取结果待核，不要重做。只核对原操作，不再发送存取。';
const NO_VIEW='当前本人仓储尚未确认。可以手动查看，不会存取。';
const sameOwner=(a:OriginalTownStorageOwner,b:OriginalTownStorageOwner|undefined):boolean=>
  a===b;
const countBag=(bag:OwnInventorySnapshot,id:number):number=>bag.items.find(row=>row.id===id)?.count??0;
const nameOf=(id:number):string=>ITEM_BY_ID.get(id)?.name??'物品 '+String(id);
const sameRows=(a:readonly OriginalTownOwnStorageRow[],b:readonly OriginalTownOwnStorageRow[]):boolean=>
  a.length===b.length&&a.every((row,i)=>row.itemId===b[i]?.itemId&&row.count===b[i]?.count);
function expectedRows(rows:readonly OriginalTownOwnStorageRow[],itemId:number,delta:number):readonly OriginalTownOwnStorageRow[]|null{
  const before=rows.find(r=>r.itemId===itemId)?.count??0,count=before+delta;
  if(!Number.isSafeInteger(count)||count<0)return null;
  const next=rows.filter(r=>r.itemId!==itemId).map(r=>({...r}));
  if(count>0)next.push({itemId,count});
  next.sort((a,b)=>a.itemId-b.itemId);
  return next.length<=SPEC.slots&&next.reduce((n,r)=>n+r.count,0)<=SPEC.maxItems?next:null;
}
function newRef():string|null{
  try{return Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('');}
  catch{return null;}
}

export function createOriginalTownOwnStorage(ports:OriginalTownStoragePorts):OriginalTownStoragePanel{
  let root:HTMLElement|null=null,position:((button:HTMLButtonElement)=>()=>void)|null=null;
  let layer:HTMLElement|null=null,card:HTMLElement|null=null;
  let status:HTMLElement|null=null,summary:HTMLElement|null=null,list:HTMLElement|null=null;
  let storeTab:HTMLButtonElement|null=null,takeTab:HTMLButtonElement|null=null;
  let quantity:HTMLInputElement|null=null,submit:HTMLButtonElement|null=null,submitBox:HTMLElement|null=null,refresh:HTMLButtonElement|null=null;
  let entry:{button:HTMLButtonElement;owner:OriginalTownStorageOwner;stop:()=>void}|null=null;
  let opened:OriginalTownStorageOwner|null=null,book:Book|null=null,paintBag:OwnInventorySnapshot|null=null;
  let selection:Selection|null=null,mode:'STORE'|'TAKE'='STORE',message='';
  let reading:ReadFlight|null=null,readTimer:ReturnType<typeof setTimeout>|null=null;
  let pendingTimer:ReturnType<typeof setTimeout>|null=null;
  // Retain every unresolved actual actor in this page; never lend one
  // actor's expected revision, rows or pending request to another actor.
  const pending=new Map<string,Pending>();
  type BagWait=Readonly<{owner:OriginalTownStorageOwner;ref:string;revision:string;
    id:number|null;count:number|null;confirmedText:string}>;
  const bagWaits=new Map<string,BagWait>();
  const waiting=(owner:OriginalTownStorageOwner|null):BagWait|null=>
    owner===null?null:bagWaits.get(owner.actorId)??null;

  const activePending=(owner:OriginalTownStorageOwner|null):Pending|null=>
    owner===null?null:pending.get(owner.actorId)??null;
  function stopReading(){
    if(readTimer!==null)clearTimeout(readTimer);
    readTimer=null;reading=null;
  }
  function stopMutationTimer(){
    if(pendingTimer!==null)clearTimeout(pendingTimer);
    pendingTimer=null;
  }
  function removeEntry(){entry?.stop();entry?.button.remove();entry=null;}
  function hide(){
    opened=null;book=null;paintBag=null;selection=null;message='';
    stopReading();if(card)card.hidden=true; // issued mutations remain retained
  }
  function markUnknown(p:Pending,onlyLocalTimeout=false){
    if(pending.get(p.owner.actorId)!==p)return;
    // Only a real queued original request whose response merely timed out
    // on this exact still-current physical owner may accept its own late
    // positive no-write refusal. Any actual unknown, conflicting envelope
    // or lost identity permanently retires that narrow display recovery.
    if(p.unknown){if(!onlyLocalTimeout)p.lateRefusalAllowed=false;return;}
    let same=false;
    if(onlyLocalTimeout)try{same=sameOwner(p.owner,ports.current()?.owner);}catch{/* Keep unknown. */}
    p.unknown=true;p.lateRefusalAllowed=same;stopMutationTimer();
    if(opened?.actorId===p.owner.actorId){book=null;selection=null;message=UNCONFIRMED;}
    const current=ports.current();
    if(current===null||current.owner.actorId===p.owner.actorId)ports.notice(UNCONFIRMED);
  }
  function synchronize():OriginalTownStorageView|null{
    const now=ports.current();
    if(reading!==null&&!sameOwner(reading.owner,now?.owner))stopReading();
    for(const p of pending.values()){
      if(!sameOwner(p.owner,now?.owner))markUnknown(p);
    }
    if(now!==null&&now.bag!==null){
      const w=waiting(now.owner),proof=now.bagProof;
      if(w!==null&&w.owner===now.owner&&proof!==null&&proof.owner===now.owner.actorId&&
          proof.ref===w.ref&&proof.revision===w.revision&&
          (w.id===null||countBag(now.bag,w.id)===w.count)){
        bagWaits.delete(now.owner.actorId);
        if(opened===now.owner)message=w.confirmedText;
        ports.notice(w.confirmedText);
      }
    }
    if(opened!==null&&(!sameOwner(opened,now?.owner)||!now?.atSite||ports.otherOpen()))hide();
    if(opened!==null&&sameOwner(opened,now?.owner)){
      const bag=now?.bag??null;
      if(paintBag!==bag){paintBag=bag;selection=null;}
    }
    return now;
  }
  function button(doc:Document,text:string,act:(e:MouseEvent)=>void):HTMLButtonElement{
    const b=doc.createElement('button');b.type='button';b.textContent=text;
    b.style.cssText='min-height:48px;min-width:48px;padding:6px 10px;font:inherit;border:0;border-radius:8px;'
      +'background:#f6d9a8;color:#3e2723;touch-action:pan-y;overflow-wrap:anywhere';
    const stop=(ev:KeyboardEvent)=>{if(ev.key===' '||ev.key==='Enter'||ev.code==='Space')ev.stopPropagation();};
    b.addEventListener('keydown',stop);b.addEventListener('keyup',stop);
    b.addEventListener('click',ev=>{ev.stopPropagation();if(ev.isTrusted)act(ev);});
    return b;
  }
  function paint(){
    if(!card||!status||!summary||!list||!storeTab||!takeTab||!quantity||!submitBox||!refresh)return;
    card.hidden=opened===null;if(opened===null)return;
    const owner=opened,shownBook=book,bag=paintBag,p=activePending(owner),shownMode=mode;
    const locked=p!==null||reading!==null||waiting(opened)!==null;
    status.textContent=p!==null?(p.unknown?UNCONFIRMED:'等待本次存取的真实回执…'):
      reading!==null?'正在核对本人仓储…':waiting(opened)!==null?'仓储回执已确认，等待本次本人背包更新；可手动查看。':message;
    summary.textContent=shownBook===null?'未取得当前本人仓储明细':
      '仓储 '+shownBook.rows.length+'/'+SPEC.slots+' 档，'+shownBook.rows.reduce((n,r)=>n+r.count,0)+'/'+SPEC.maxItems+' 件';
    storeTab.disabled=locked||shownBook===null||bag===null;takeTab.disabled=storeTab.disabled;
    storeTab.setAttribute('aria-pressed',String(mode==='STORE'));takeTab.setAttribute('aria-pressed',String(mode==='TAKE'));
    const shownRows:readonly OriginalTownOwnStorageRow[]=shownBook===null||bag===null?[]:
      shownMode==='STORE'?bag.items.filter(r=>ITEM_BY_ID.has(r.id)).map(r=>({itemId:r.id,count:r.count})):shownBook.rows;
    list.replaceChildren(...shownRows.map(row=>{
      const b=button(card!.ownerDocument,nameOf(row.itemId)+' ×'+row.count,()=>{
        const now=synchronize();
        if(!b.isConnected||!list?.contains(b)||mode!==shownMode||opened!==owner||book!==shownBook||paintBag!==bag||
            !now?.atSite||activePending(owner)!==null||reading!==null||waiting(opened)!==null||shownBook===null||bag===null)return;
        const available=shownMode==='STORE'?countBag(bag,row.itemId):shownBook.rows.find(r=>r.itemId===row.itemId)?.count??0;
        if(available!==row.count||available<=0)return;
        selection=Object.freeze({mode:shownMode,itemId:row.itemId,available,book:shownBook,bag});
        quantity!.value='1';paint();
      });
      b.style.cssText+=';display:block;width:100%;text-align:left;';
      b.disabled=locked||bag===null;
      b.setAttribute('aria-pressed',String(selection?.itemId===row.itemId));return b;
    }));
    quantity.disabled=locked||selection===null;
    quantity.max=String(Math.min(SPEC.maxItems,selection?.available??1));
    const qty=Number(quantity.value),s=selection;
    const label=s===null?'先选择物品':(s.mode==='STORE'?'存入 ':'取出 ')+nameOf(s.itemId)+' ×'+
      (Number.isSafeInteger(qty)&&qty>0?qty:'?');
    const commit=button(card.ownerDocument,label,()=>{
      // A detached old button cannot send a newly painted selection/quantity.
      if(submit===commit&&commit.isConnected&&s!==null&&selection===s&&Number(quantity?.value)===qty)sendMutation(s,qty);
    });
    commit.disabled=locked||s===null||!Number.isSafeInteger(qty)||qty<1||qty>Math.min(SPEC.maxItems,s.available);
    submit=commit;submitBox.replaceChildren(commit);
    refresh.disabled=reading!==null||(p!==null&&!p.unknown);
    refresh.textContent=p?.unknown?'核对原操作':'查看本人仓储';
  }
  function sendRead(){
    const now=synchronize();if(!now?.atSite||!now.bag||opened!==now.owner||reading!==null)return;
    const owner=now.owner,p=activePending(owner),ref=newRef();
    if(p!==null&&!p.unknown)return;
    if(ref===null){message='无法生成查看编号，未送出。';paint();return;}
    const request:ReadFlight['request']=p===null?{op:'LIST',ref}:
      {op:'READBACK',ref,priorRef:p.ref,revision:p.revision};
    const next:ReadFlight=Object.freeze({owner,request,pending:p});
    reading=next;book=null;selection=null;message='';paint();
    let sent=false;try{sent=ports.send(owner,request);}catch{/* never mutate here */}
    if(reading!==next)return;
    if(!sent){stopReading();message=p===null?NO_VIEW:UNCONFIRMED;paint();return;}
    readTimer=setTimeout(()=>{
      if(reading!==next)return;stopReading();message=p===null?NO_VIEW:UNCONFIRMED;paint();
    },WAIT_MS);
  }
  function sendMutation(s:Selection,qty:number){
    const now=synchronize(),b=book,owner=opened;
    if(!now?.atSite||owner===null||b===null||now.owner!==owner||now.bag!==s.bag||b!==s.book||
        selection!==s||reading!==null||waiting(opened)!==null||activePending(owner)!==null||
        !ITEM_BY_ID.has(s.itemId)||!Number.isSafeInteger(qty)||qty<1||qty>Math.min(s.available,SPEC.maxItems))return;
    const signed=s.mode==='STORE'?qty:-qty;
    if(expectedRows(b.rows,s.itemId,signed)===null){
      message='仓储的原容量或件数不足，未送出。';paint();return;
    }
    if(s.mode==='TAKE'&&s.bag.total+qty>s.bag.capacity){
      message='本次本人背包空间不足，未送出。';paint();return;
    }
    const ref=newRef();if(ref===null){message='无法生成存取编号，未送出。';paint();return;}
    const change:Change=Object.freeze({op:s.mode,itemId:s.itemId,count:signed,rows:b.rows,bag:s.bag});
    const p:Pending={owner,ref,revision:b.revision,change,unknown:false,lateRefusalAllowed:false};
    pending.set(owner.actorId,p);selection=null;message='';paint(); // before any port call
    try{
      const sent=ports.send(owner,{op:change.op,ref,revision:p.revision,itemId:change.itemId,count:signed});
      if(pending.get(owner.actorId)!==p)return;
      if(!sent){pending.delete(owner.actorId);message='本次存取没有送出。';paint();return;}
    }catch{markUnknown(p);paint();return;}
    pendingTimer=setTimeout(()=>{
      if(pending.get(owner.actorId)!==p)return;
      pendingTimer=null;markUnknown(p,true);paint();
    },WAIT_MS);
  }
  function matchedBook(owner:OriginalTownStorageOwner,ref:string,revision:string,rows:readonly OriginalTownOwnStorageRow[]):Book|null{
    return rows.every(r=>ITEM_BY_ID.has(r.itemId))?Object.freeze({owner,ref,revision,rows}):null;
  }
  function waitForNativeBag(next:Book,id:number|null,count:number|null,confirmedText:string){
    bagWaits.set(next.owner.actorId,Object.freeze({owner:next.owner,ref:next.ref,revision:next.revision,id,count,confirmedText}));
  }
  function finishKnown(owner:OriginalTownStorageOwner,p:Pending,next:Book,
      itemId:number|null,delta:number|null){
    if(pending.get(owner.actorId)!==p)return;
    pending.delete(owner.actorId);
    if(p.owner===owner)stopMutationTimer();
    if(reading?.pending===p)stopReading();
    const change=p.change,current=ports.current();
    const known=itemId===null||delta===null?'原操作已确认为未存取。':
      (delta>0?'已确认存入 ':'已确认取出 ')+nameOf(itemId)+' ×'+Math.abs(delta)+'。';
    // A positive receipt never arms another mutation by itself. Require the
    // complete native tagged INV after that exact current ref/revision, even
    // on readback from another physical owner or when old change is unknown.
    const expected=change&&itemId!==null&&delta!==null?countBag(change.bag,itemId)-delta:null;
    waitForNativeBag(next,expected===null?null:itemId,expected,known);
    if(opened===owner&&current?.owner===owner&&current.atSite){
      book=next;selection=null;message='仓储收条已收到，等待本次本人背包。';paintBag=current.bag;
    }
    ports.notice('仓储收条已收到，等待本次本人背包。');
  }
  function onResult(frame:unknown):boolean{
    if(!isOriginalTownOwnStorageResult(frame)){
      // No generic result can settle the selected flight or announce old
      // chest success at this site. Positively another old site stays old.
      const f=frame!==null&&typeof frame==='object'?frame as Record<string,unknown>:null;
      if(f?.action!=='USE_OWN_CHEST')return false;
      const now=synchronize(),p=now===null?null:activePending(now.owner);
      if(now===null||p===null&&reading?.owner!==now.owner)return false;
      const e=f.effect!==null&&typeof f.effect==='object'?f.effect as Record<string,unknown>:null;
      const fixed=e?.x===SPEC.x&&e.y===SPEC.y;
      if(e&&Number.isSafeInteger(e.x)&&Number.isSafeInteger(e.y)&&!fixed)return false;
      if(!fixed&&reading?.owner!==now.owner&&(p===null||p.owner!==now.owner||p.unknown))return false;
      if(p!==null)markUnknown(p);
      if(reading?.owner===now.owner){stopReading();book=null;selection=null;message=p===null?NO_VIEW:UNCONFIRMED;}
      paint();return true;
    }
    const now=synchronize(),r=readOriginalTownOwnStorageReply(frame);
    if(!r){
      // A malformed envelope for this exact original mutation is never a
      // definite no-write proof, even if it arrives before the local timer.
      // The same applies to a malformed reply to its actual pending pure
      // readback. Neither can later become a timeout-only late refusal.
      const p=activePending(now?.owner??null),e=(frame as {effect?:Record<string,unknown>}).effect,read=reading;
      if(p!==null&&now!==null&&e!==undefined&&e.owner===now.owner.actorId){
        if(p.change!==null&&p.owner===now.owner&&e.ref===p.ref&&e.op===p.change.op){
          markUnknown(p);paint();
        }else if(read!==null&&read.owner===now.owner&&read.pending===p&&read.request.op==='READBACK'&&
            e.ref===read.request.ref&&e.op==='READBACK'){
          markUnknown(p);stopReading();message=UNCONFIRMED;paint();
        }
      }
      return true;
    }
    if(now===null||r.owner!==now.owner.actorId)return true; // no stale fallthrough
    const owner=now.owner,p=activePending(owner),read=reading;
    if(p!==null&&p.owner===owner&&p.ref===r.ref&&p.change!==null&&r.op===p.change.op){
      const c=p.change;
      if(r.state==='committed'){
        const expected=expectedRows(c.rows,c.itemId,c.count),next=matchedBook(owner,r.ref,r.revision,r.rows);
        if(r.itemId===c.itemId&&r.delta===c.count&&advancedOriginalTownStorageRevision(p.revision,r.revision)&&
            expected!==null&&sameRows(expected,r.rows)&&next!==null)finishKnown(owner,p,next,r.itemId,r.delta);
        else markUnknown(p);
      }else if(r.state==='refused'){
        // The actual original Room sends this finite refusal only when
        // this invocation did not store/take. A merely late, exact native
        // original refusal on this same C can end the local timeout,
        // including a truly first drawer with no persisted revision yet.
        // Never use this for an earlier actual unknown/hold, a new C, an
        // unrelated result, or inference merely from an absent drawer.
        const late=p.unknown;
        const reason=(frame as {reason?:unknown}).reason;
        if(late&&(!p.lateRefusalAllowed||r.revision!==undefined||r.rows!==undefined||
            typeof reason!=='string'||reason.trim()==='')){
          markUnknown(p);paint();return true;
        }
        pending.delete(owner.actorId);stopMutationTimer();
        if(reading?.pending===p)stopReading(); // only the pure old-ref read
        const text=late?'已收到同一原操作明确未存取的回执；请查看当前仓储。':'本次原存取明确被拒；请查看当前仓储。';
        if(opened===owner){book=null;selection=null;message=text;}
        // No old row or bag is armed by a refusal. A new actual LIST and
        // its matching native inventory remain required for another act.
        if(late)ports.notice(text);
      }else markUnknown(p);
      paint();return true;
    }
    if(read===null||read.owner!==owner||r.ref!==read.request.ref||r.op!==read.request.op)return true;
    if(p!==null&&read.pending===p)p.lateRefusalAllowed=false;
    stopReading();
    if(read.request.op==='LIST'){
      if(r.state==='listed'&&p===null&&opened===owner&&now.atSite){
        const next=matchedBook(owner,r.ref,r.revision,r.rows);
        book=next;selection=null;paintBag=now.bag;message=next===null?NO_VIEW:'仓储收条已收到，等待本次本人背包。';
        // Fresh LIST may replace a known-commit wait only with its own
        // exact authoritative correlated INV, never the old bag object.
        if(next!==null)waitForNativeBag(next,null,null,'本人仓储已核对。');
      }else if(r.state==='unknown'&&r.priorRef!==undefined&&r.revision!==undefined&&p===null){
        pending.set(owner.actorId,{owner,ref:r.priorRef,revision:r.revision,change:null,unknown:true,lateRefusalAllowed:false});
        book=null;selection=null;message=UNCONFIRMED;
      }else{book=null;selection=null;message=p===null?NO_VIEW:UNCONFIRMED;}
    }else if(p!==null&&read.pending===p&&r.state==='readback'&&r.priorRef===p.ref&&
        read.request.priorRef===p.ref&&read.request.revision===p.revision){
      const next=matchedBook(owner,r.ref,r.revision,r.rows),c=p.change;
      const expected=c===null?null:expectedRows(c.rows,c.itemId,c.count);
      if(next!==null&&r.resolution==='committed'&&advancedOriginalTownStorageRevision(p.revision,r.revision)&&
          (c===null||(r.itemId===c.itemId&&r.delta===c.count&&expected!==null&&sameRows(expected,r.rows)))){
        finishKnown(owner,p,next,r.itemId,r.delta);
      }else if(next!==null&&r.resolution==='not-written'&&r.revision===p.revision&&
          (c===null||sameRows(c.rows,r.rows)))finishKnown(owner,p,next,null,null);
      else message=UNCONFIRMED;
    }else message=UNCONFIRMED;
    paint();return true;
  }
  function mount(host:HTMLElement,placeEntry:(button:HTMLButtonElement)=>()=>void){
    if(root!==null)return;root=host;position=placeEntry;const doc=host.ownerDocument;
    layer=doc.createElement('div');layer.style.cssText='position:fixed;inset:0;pointer-events:none;z-index:22;color:#fff8ec;';
    card=doc.createElement('section');card.setAttribute('aria-label','原镇本人仓储');
    card.style.cssText='position:absolute;left:calc(8px + env(safe-area-inset-left,0px));top:calc(56px + env(safe-area-inset-top,0px));'
      +'width:min(340px,calc(100vw - 16px - env(safe-area-inset-left,0px) - env(safe-area-inset-right,0px)));max-height:calc(100vh - 112px);max-height:calc(100dvh - 112px - env(safe-area-inset-top,0px) - env(safe-area-inset-bottom,0px));overflow:auto;pointer-events:auto;touch-action:pan-y;'
      +'overscroll-behavior:contain;box-sizing:border-box;border:2px solid #f6d9a8;border-radius:12px;padding:8px;'
      +'background:rgba(62,39,35,.96);font:15px system-ui,sans-serif;';
    card.addEventListener('pointerdown',ev=>ev.stopPropagation());
    card.addEventListener('keydown',ev=>ev.stopPropagation());
    card.addEventListener('keyup',ev=>ev.stopPropagation());
    const title=doc.createElement('strong');title.textContent='本人仓储 · 原镇';
    const exit=button(doc,'关闭',()=>hide());status=doc.createElement('p');status.setAttribute('role','status');
    summary=doc.createElement('p');
    storeTab=button(doc,'存入',()=>{if(!storeTab?.disabled){mode='STORE';selection=null;paint();}});
    takeTab=button(doc,'取出',()=>{if(!takeTab?.disabled){mode='TAKE';selection=null;paint();}});
    list=doc.createElement('div');list.style.cssText='max-height:36vh;overflow:auto;display:grid;gap:4px;touch-action:pan-y;';
    quantity=doc.createElement('input');quantity.type='number';quantity.inputMode='numeric';
    quantity.min='1';quantity.step='1';quantity.value='1';quantity.setAttribute('aria-label','存取件数');
    quantity.style.cssText='min-height:48px;width:80px;box-sizing:border-box;';
    quantity.addEventListener('input',paint);quantity.addEventListener('keydown',ev=>ev.stopPropagation());
    quantity.addEventListener('keyup',ev=>ev.stopPropagation());
    submitBox=doc.createElement('div');
    refresh=button(doc,'查看本人仓储',()=>sendRead());
    card.append(title,exit,status,summary,storeTab,takeTab,list,quantity,submitBox,refresh);
    layer.appendChild(card);host.appendChild(layer);card.hidden=true;
  }
  function update(){
    const oldOwner=opened,oldBag=paintBag,oldWait=waiting(opened);
    const now=synchronize();
    if(opened!==null&&(opened!==oldOwner||paintBag!==oldBag||waiting(opened)!==oldWait))paint();
    if(root===null||position===null||opened!==null||ports.otherOpen()||!now?.atSite||!now.bag){
      removeEntry();return;
    }
    if(entry?.owner===now.owner)return;
    removeEntry();
    const owner=now.owner,b=button(root.ownerDocument,'本人仓储',()=>{
      const current=synchronize();
      if(entry?.button!==b||b.hidden||!b.isConnected||ports.otherOpen()||
          current?.owner!==owner||!current.atSite||!current.bag)return;
      removeEntry();opened=owner;paintBag=current.bag;mode='STORE';ports.onOpen();
      const after=synchronize();
      if(opened!==owner||after?.owner!==owner||!after.atSite)return;
      paint();if(activePending(owner)===null)sendRead();
    });
    b.style.cssText='position:fixed;z-index:21;box-sizing:border-box;min-width:48px;height:48px;'
      +'padding:4px;border:2px solid #f6d9a8;border-radius:12px;color:#fff8ec;'
      +'background:#3e2723;font:700 15px/16px system-ui,sans-serif;cursor:pointer;touch-action:manipulation;';
    b.addEventListener('pointerdown',ev=>ev.stopPropagation());root.appendChild(b);
    entry={button:b,owner,stop:position(b)};
  }
  const contains=(el:HTMLElement|null,x:number,y:number)=>{
    if(!el||el.hidden||!el.isConnected)return false;const r=el.getBoundingClientRect();
    return x>=r.left&&x<r.right&&y>=r.top&&y<r.bottom;
  };
  return {
    mount,update,onActionResult:onResult,close:hide,isOpen:()=>opened!==null,
    hitAt:(x,y)=>contains(entry?.button??null,x,y)||contains(card,x,y),
    ownsKey(target){
      return target instanceof Node&&((card!==null&&!card.hidden&&card.contains(target))||
        (entry!==null&&!entry.button.hidden&&entry.button.contains(target)));
    },
    dispose(){
      hide();stopMutationTimer();pending.clear();bagWaits.clear();removeEntry();layer?.remove();
      root=null;position=null;layer=null;card=null;status=null;summary=null;list=null;
      storeTab=null;takeTab=null;quantity=null;submit=null;submitBox=null;refresh=null;
    },
  };
}
