/** Isolated touch-first growth panel. Original #711 movement/acquisition
 * and actual room snapshots are still driven by the same owned socket.
 * Growth ACT is never replayed on reconnect; only a trusted click may read
 * the same original number, with every authority recovered at the server. */
import { startSelectedOriginalOwn711Phone,type Own711PhoneAddon } from './v1_original_own_711_phone.ts';
import { MEADOW_BOBO_EDITION,exactGrowthObject,isBoboAction,isGrowthEpoch,isGrowthRef,
  type BoboOffer,type BoboProgress,type BoboAction,type BoboGearView } from '../../shared/types/v1_original_meadow_bobo.ts';
import { readPrivateBoboBattleState,paintPrivateBoboBattle,privateBoboIsActive,type PrivateBoboBattleState } from './original_ordinary_meadow_bobo_battle_view.ts';
type Pending=Readonly<{actorId:string;epoch:string;id:string;kind:BoboAction}>;
type View=Readonly<{epoch:string;progress:BoboProgress|null;gear:BoboGearView|null;
  state:PrivateBoboBattleState|null;offers:readonly BoboOffer[];blocked:boolean}>;
const finite=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>=0;
const whole=(v:unknown):v is number=>finite(v)&&Number.isSafeInteger(v);
const actor=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.exec(v)?.[0]===v;
function pending(v:unknown):Pending|null{
  return exactGrowthObject(v,['actorId','epoch','id','kind'])&&actor(v.actorId)&&isGrowthEpoch(v.epoch)&&
    isGrowthRef(v.id)&&isBoboAction(v.kind)?Object.freeze({actorId:v.actorId,epoch:v.epoch,id:v.id,kind:v.kind}):null;
}
function progress(v:unknown):BoboProgress|null{
  if(!exactGrowthObject(v,['level','exp','next','hp','maxHp','teaHalfSeconds','teaMoveMultiplier'])||
     !whole(v.level)||v.level<1||!whole(v.exp)||!whole(v.next)||
     !finite(v.hp)||!whole(v.maxHp)||v.hp>v.maxHp||!whole(v.teaHalfSeconds)||v.teaHalfSeconds>1200||!finite(v.teaMoveMultiplier)||v.teaMoveMultiplier<1||v.teaMoveMultiplier>10)return null;
  return Object.freeze({level:v.level,exp:v.exp,next:v.next,hp:v.hp,maxHp:v.maxHp,teaHalfSeconds:v.teaHalfSeconds,teaMoveMultiplier:v.teaMoveMultiplier});
}
function view(v:unknown):View|null{
  if(!exactGrowthObject(v,['t','edition','epoch','progress','gear','state','offers','blocked'])||
     v.t!=='growth-view'||v.edition!==MEADOW_BOBO_EDITION||!isGrowthEpoch(v.epoch)||typeof v.blocked!=='boolean'||
     !Array.isArray(v.offers)||v.offers.length>64)return null;
  const p=v.progress===null?null:progress(v.progress),g=v.gear;
  const gear=g===null?null:exactGrowthObject(g,['weapon','armor','hammerCount','armorCount'])&&
    (g.weapon===0||g.weapon===719)&&(g.armor===0||g.armor===727)&&whole(g.hammerCount)&&whole(g.armorCount)&&
    (g.weapon===0||g.hammerCount>=1)&&(g.armor===0||g.armorCount>=1)?
      Object.freeze({weapon:g.weapon,armor:g.armor,hammerCount:g.hammerCount,armorCount:g.armorCount}):null;
  const state=v.state===null?null:readPrivateBoboBattleState(v.state);
  if(v.progress!==null&&!p||g!==null&&!gear||v.blocked&&v.offers.length!==0||v.state!==null&&!state)return null;
  const seen=new Set<string>(),offers:BoboOffer[]=[];
  for(const o of v.offers){
    if(!exactGrowthObject(o,['key','kind','label'])||!isGrowthRef(o.key)||seen.has(o.key)||
       !isBoboAction(o.kind)||typeof o.label!=='string'||o.label.length<1||o.label.length>80)return null;
    seen.add(o.key);offers.push(Object.freeze({key:o.key,kind:o.kind,label:o.label}));
  }
  return Object.freeze({epoch:v.epoch,progress:p,gear,state,offers:Object.freeze(offers),blocked:v.blocked});
}
function mount():void{
  const d=document,viewWindow=d.defaultView,root=d.getElementById('own-meadow-bobo-root');
  if(!viewWindow||!(root instanceof viewWindow.HTMLElement))return;
  const win=viewWindow;
  const page=root.dataset.page;
  if(!page||/^\/v1\/meadow-bobo\/[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/.exec(page)?.[0]!==page||root.dataset.socket!==page+'/socket')return;
  const addon:Own711PhoneAddon=Object.freeze({rootId:'own-meadow-bobo-root',pagePath:page,assetPath:page+'/module',
    socketPath:page+'/socket',edition:MEADOW_BOBO_EDITION,title:'本人草甸首王与成长',
    connect(panel,link){
      const storageKey='original-meadow-bobo-original-ref:'+page;
      let held:Pending|null=null,storageUnknown=false,current:View|null=null,wait=false,timer:number|null=null;
      let notice='先真实取得木剑并装备。首王需原场采粮、蜂蜜和实拾莓；祭品以实际原工位和当前背包为准。';
      try{
        const saved=win.sessionStorage.getItem(storageKey);
        if(saved!==null&&(saved.length>1000||(held=pending(JSON.parse(saved)))===null))storageUnknown=true;
      }catch{storageUnknown=true;}
      const el=<K extends keyof HTMLElementTagNameMap>(tag:K,txt?:string)=>{
        const t=d.createElement(tag);if(txt!==undefined)t.textContent=txt;return t;
      };
      const status=el('p'),me=el('p'),boss=el('p'),gearLine=el('p'),choice=el('select'),act=el('button','执行选中原操作'),
        check=el('button','只核对原号，不重做');
      act.type='button';check.type='button';choice.setAttribute('aria-label','此刻原服务器确认的操作');
      status.setAttribute('role','status');status.setAttribute('aria-live','polite');
      const court=d.createElementNS('http://www.w3.org/2000/svg','svg');
      court.setAttribute('role','img');court.setAttribute('aria-label','本人当前波波战场与地面预警');
      court.style.width='100%';court.style.maxWidth='30rem';court.style.aspectRatio='4 / 3';
      const guide=el('details');
      guide.append(el('summary','原地图路标与祭品'),el('p',
        '泉南出生点（256，260）。草甸坛（212，312，高1）；镇菜地约（245，281），农庄原磨坊（155，259），甜点原烤炉（281，387）。原蜂蜜只认甜点区当前真格，不是到坐标就必有。每2麦磨1面粉；20枚本人实拾莓、5蜂蜜、5面粉可在原炉制1份祭品。远离首王至真出圈或实际倒地复活后，再确认离场；安全返镇后才可冷存。'));
      panel.append(el('h2','首猎、果茶与草甸波波'),me,gearLine,boss,court,choice,act,check,status,guide);
      const clear=()=>{if(timer!==null)win.clearTimeout(timer);timer=null;wait=false;};
      function arm(){
        clear();wait=true;
        timer=win.setTimeout(()=>{wait=false;timer=null;notice='原请求仍待核，只查原号，不能重做。';paint();},4000);
      }
      let offerWord='';
      function paint(){
        const l=link(),v=current?.epoch===l?.epoch?current:null;
        const entries=v?.offers??[],key=JSON.stringify(entries);
        if(key!==offerWord){
          offerWord=key;const prior=choice.value;
          choice.replaceChildren(...entries.map(x=>{const p=el('option',x.label);p.value=x.key;return p;}));
          if(entries.some(x=>x.key===prior))choice.value=prior;
        }
        const p=v?.progress;
        me.textContent=p?'原等级 '+p.level+' · 经验 '+p.exp+'/'+p.next+' · 血量 '+p.hp+'/'+p.maxHp+
          (p.teaHalfSeconds?' · 果茶余 '+p.teaHalfSeconds/2+' 模拟秒':''):'实际角色成长待核';
        gearLine.textContent=v?.gear?'战锤持有 '+v.gear.hammerCount+'（'+(v.gear.weapon?'佩戴占用1，仍计包容量':'未佩戴，原木剑槽生效')+
          '） · 铠甲持有 '+v.gear.armorCount+'（'+(v.gear.armor?'佩戴占用1，仍计包容量':'未佩戴')+'）':'原装备待核';
        paintPrivateBoboBattle(boss,court,v?.state??null);
        act.disabled=!l?.ready||held!==null||storageUnknown||wait||!v||v.blocked||entries.length===0;
        check.disabled=!l||!held||l.actorId!==held.actorId||wait||storageUnknown;
        status.textContent=storageUnknown?'原请求保存状态待核，不做新操作。':notice;
      }
      function begin(){
        const l=link(),v=current?.epoch===l?.epoch?current:null,o=v?.offers.find(x=>x.key===choice.value);
        if(!l?.ready||!v||v.blocked||!o||held||storageUnknown||wait)return;
        const id=win.crypto.randomUUID();
        if(!isGrowthRef(id))return;
        const saved=Object.freeze({actorId:l.actorId,epoch:l.epoch,id,kind:o.kind});
        try{
          const word=JSON.stringify(saved);win.sessionStorage.setItem(storageKey,word);
          if(win.sessionStorage.getItem(storageKey)!==word)throw Error('Original ref write unknown');
          held=saved;
        }catch{storageUnknown=true;paint();return;}
        if(l.send({t:'growth-act',edition:MEADOW_BOBO_EDITION,epoch:l.epoch,id,kind:o.kind,offer:o.key})){
          notice='正在核对实际原操作，不提前显示结果。';arm();
        }else notice='请求送达待核，只能查原编号。';
        paint();
      }
      function originalCheck(){
        const l=link(),saved=held;
        if(!l||!saved||l.actorId!==saved.actorId||storageUnknown||wait)return;
        if(l.send({t:'growth-check',edition:MEADOW_BOBO_EDITION,epoch:l.epoch,attemptEpoch:saved.epoch,
             id:saved.id,kind:saved.kind})){notice='正在只读原号。';arm();}
        else notice='原号核对未确认。';
        paint();
      }
      function accept(value:unknown){
        const l=link();if(!l)return;
        const v=view(value);
        if(v&&v.epoch===l.epoch){current=v;return;}
        if(!exactGrowthObject(value,['t','edition','epoch','attemptEpoch','id','kind','status','receipt'])||
           value.t!=='growth-result'||value.edition!==MEADOW_BOBO_EDITION||value.epoch!==l.epoch||
           !held||held.actorId!==l.actorId||value.attemptEpoch!==held.epoch||value.id!==held.id||value.kind!==held.kind)return;
        if(value.status==='unknown'&&value.receipt===null){clear();notice='这次操作仍待核，不自动重做。';return;}
        if(!((value.status==='committed'||value.status==='historical')&&value.receipt&&typeof value.receipt==='object'&&
             !Array.isArray(value.receipt)&&Object.getPrototypeOf(value.receipt)===Object.prototype||
             value.status==='not-run'&&value.receipt===null))return;
        const was=held;clear();
        try{
          if(win.sessionStorage.getItem(storageKey)!==JSON.stringify(was))throw Error('Original ref changed');
          win.sessionStorage.removeItem(storageKey);
          if(win.sessionStorage.getItem(storageKey)!==null)throw Error('Original ref cleanup unconfirmed');
          held=null;
        }catch{storageUnknown=true;return;}
        const tag=value.status==='not-run'?'原操作已确认未执行。':
          value.status==='historical'?'已只读核对同档原回执；没有重做。':
          was.kind==='hunt-strike'?'本次原攻击已确认；战果和经验以随后实读为准。':
          was.kind==='pickup'||was.kind==='bobo-pickup'?'本次原战利品拾取已确认。':
          was.kind==='bobo-summon'?'原祭品本次已付；首王状态以实读为准。':
          was.kind==='bobo-leave'?'原战场退回已确认；不会返还祭品。':'本次本人原操作已核，物资与状态以实读为准。';
        notice=tag;current=null;
      }
      act.addEventListener('click',e=>{if(e.isTrusted)begin();});
      check.addEventListener('click',e=>{if(e.isTrusted)originalCheck();});
      return Object.freeze({paint,accept,blocked:()=>storageUnknown||held!==null||current?.blocked===true,
        effectiveWeapon:(wood:0|711)=>current?.gear?current.gear.weapon||wood:null,
        allowsOwn711Tools:()=>!!current?.gear&&current.gear.weapon===0&&!privateBoboIsActive(current.state),
        moveScale:()=>current?.progress&&current.progress.teaHalfSeconds>=2?current.progress.teaMoveMultiplier:1,
        retire(){clear();current=null;if(held)notice='旧物理连接已关闭，重新连接后仍只查原号。';paint();}});
    },
  });
  startSelectedOriginalOwn711Phone(d,addon);
}
mount();
