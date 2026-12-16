import {bindDawnCreekJournalAsyncControls,type DawnCreekJournalAction} from '../net/r2_dawn_creek_async_controls.ts';
import {mountR2CreekCourierTravellerStage} from './r2_creek_courier_traveller_stage.ts';

const MODE='r2-creek-private-journal-traveller@1';
type Controls=ReturnType<typeof bindDawnCreekJournalAsyncControls>;
type Stage=NonNullable<Awaited<ReturnType<typeof mountR2CreekCourierTravellerStage>>>;
type Result=Awaited<ReturnType<Controls['sample']>>;
type Art=Omit<Parameters<typeof mountR2CreekCourierTravellerStage>[1],'viewport'>;
type Options=Readonly<{
  initial:unknown;host:Parameters<typeof bindDawnCreekJournalAsyncControls>[2];
  keyboard:Parameters<typeof bindDawnCreekJournalAsyncControls>[3];
  panel:HTMLElement;scene:{add(group:Stage['group']):unknown};art:Art;
}>;
const ownedPanels=new WeakSet<HTMLElement>(),ownedHosts=new WeakSet<object>();
const closed=Object.freeze({status:'denied' as const,reason:'closed'});
const busy=Object.freeze({status:'denied' as const,reason:'busy'});
const clean=(f:()=>unknown)=>{try {f();}catch { /* release other owned resources */ }};
const journalButtons:readonly [DawnCreekJournalAction,string][]=[
  ['record-courier-work','记录送件工作'],['witness-minimum','见证最低供水'],
];
type Crossing='prepare-crossing'|'cross'|'cancel-crossing';
const crossings:readonly [Crossing,string][]=[
  ['prepare-crossing','准备过门'],['cross','过门'],['cancel-crossing','取消过门'],
];

/** Captive opt-in mount. All visuals follow one confirmed channel. No renderer,
 * clock, browser bootstrap, address, token or network is selected here. */
export async function mountR2CreekJournalTravellerControls(mode:typeof MODE,o:Options) {
  if(mode!==MODE||!o.panel?.ownerDocument||typeof o.scene?.add!=='function'||
    typeof o.host?.send!=='function'||typeof o.host?.close!=='function')throw new Error('Explicit local journal traveller mount required');
  if(ownedPanels.has(o.panel)||ownedHosts.has(o.host))return null;
  ownedPanels.add(o.panel);ownedHosts.add(o.host);
  const initialDocument=o.panel.ownerDocument,wasConnected=o.panel.isConnected;
  type Key=Parameters<typeof o.keyboard.addEventListener>[0];
  type Handler=Parameters<typeof o.keyboard.addEventListener>[1];
  const keyboardHandlers:{type:Key;handler:Handler;owned:Handler;live:boolean}[]=[];
  function dropKey(entry:typeof keyboardHandlers[number]) {
    entry.live=false;
    clean(()=>o.keyboard.removeEventListener(entry.type,entry.owned));
  }
  const keyboard:typeof o.keyboard={
    addEventListener(type,handler) {
      const entry={type,handler,live:true,owned:(event:{key:string})=>{if(entry.live)handler(event);}};
      keyboardHandlers.push(entry);
      o.keyboard.addEventListener(type,entry.owned);
    },
    removeEventListener(type,handler) {
      const entry=keyboardHandlers.find(e=>e.type===type&&e.handler===handler&&e.live);
      if(entry)dropKey(entry);
    },
  };
  let controls:Controls|null=null,stage:Stage|null=null,section:HTMLElement|null=null;
  let stopped=false,waiting=false;
  let status:HTMLElement|null=null,area:HTMLElement|null=null;
  const buttons:HTMLButtonElement[]=[];
  const clickers:{button:HTMLButtonElement;listen:()=>void}[]=[];
  function dispose() {
    if(stopped)return;
    stopped=true;waiting=false;
    for(const {button,listen} of clickers){
      clean(()=>button.removeEventListener('click',listen));clean(()=>button.remove());
    }
    for(const key of keyboardHandlers)if(key.live)dropKey(key);
    if(controls)clean(()=>controls?.dispose());
    else clean(()=>{void Promise.resolve(o.host.close()).catch(()=>{});});
    clean(()=>stage?.dispose());clean(()=>area?.remove());clean(()=>status?.remove());clean(()=>section?.remove());
    ownedPanels.delete(o.panel); // an accepted and closed host stays spent
  }
  function attached(trigger?:HTMLButtonElement) {
    return section!==null&&section.parentNode===o.panel&&section.ownerDocument===initialDocument&&
      (!wasConnected||o.panel.isConnected)&&(!trigger||trigger.parentNode===section);
  }
  function repaint(label:string) {
    if(!stage||stopped||!area||!status)return;
    const view=stage.refresh();
    if(view.status==='closed'){dispose();return;}
    area.textContent=view.status==='unavailable'?'位置暂不可用':view.area==='dawn-town'?'晨曦镇':'双叉溪湾';
    status.textContent=label;
    for(const button of buttons)button.disabled=waiting||view.status==='unavailable';
  }
  async function run(next:()=>Promise<Result>, trigger?:HTMLButtonElement):Promise<Result> {
    if(stopped)return closed;
    if(!attached(trigger)){dispose();return closed;}
    if(waiting)return busy;
    waiting=true;
    try {
      repaint('等待确认');
      if(stopped)return closed;
      const result=await next();
      if(stopped)return closed;
      if(!attached(trigger)){dispose();return closed;}
      waiting=false;
      const label=result.status!=='ack'||result.result==='denied'?'操作未获确认':
        result.result==='saved'?'本人记录已确认':result.result==='ready'?'过门准备已确认':
        result.result==='crossed'?'已确认到达':'已确认';
      repaint(label);
      return stopped?closed:result;
    } catch {
      dispose();return closed;
    } finally {waiting=false;}
  }
  try {
    const c=bindDawnCreekJournalAsyncControls('r2-dawn-creek-journal-async@1',o.initial,o.host,keyboard);
    controls=c;
    const draw=await mountR2CreekCourierTravellerStage('r2-creek-courier-detached-traveller@1',
      {...o.art,viewport:{read:c.view}});
    if(!draw){dispose();return null;}
    stage=draw;
    const doc=o.panel.ownerDocument;
    section=doc.createElement('section');section.setAttribute('aria-label','溪湾差事（本地）');
    area=doc.createElement('p');status=doc.createElement('p');status.setAttribute('role','status');
    section.appendChild(area);section.appendChild(status);
    function button(label:string,next:()=>Promise<Result>) {
      const b=doc.createElement('button');b.type='button';b.textContent=label;
      const listen=()=>{void run(next,b);};
      clickers.push({button:b,listen});buttons.push(b);
      b.addEventListener('click',listen);section?.appendChild(b);
    }
    for(const [op,label] of crossings)button(label,()=>c.action(op));
    for(const [op,label] of journalButtons)button(label,()=>c.journalAction(op));
    o.scene.add(draw.group);o.panel.appendChild(section);
    repaint('已确认位置');
    return Object.freeze({
      view:draw.view, sample:()=>run(c.sample),action:(op:Parameters<Controls['action']>[0])=>run(()=>c.action(op)),
      startStick:c.startStick,moveStick:c.moveStick,release:c.release,dispose,
    });
  } catch(error) {dispose();throw error;}
}
