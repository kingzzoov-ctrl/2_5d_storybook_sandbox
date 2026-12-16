/** Genuine privately assembled Dawn/Creek, with engineering DOM doubles only. */
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { nodeSqliteConnection } from '../server/src/db/driver.sqlite.ts';
import { createR2CreekBayStore } from '../server/src/db/r2_creek_bay_store.ts';
import { installDawnCreekBrowserHosts } from '../server/src/sim/r2_dawn_creek_browser_host.ts';
import { buildDawnCreekSceneArtData } from '../server/src/sim/r2_dawn_creek_scene_art_data.ts';
import { mountDawnCreekLayeredScene, type R2DawnCreekLayeredSceneOptions } from '../client/src/three/r2_dawn_creek_layered_scene.ts';
import { type R2AtlasDecoded } from '../client/src/three/r2_actor_atlas.ts';
import { type R2LayeredArtFiles } from '../client/src/three/r2_layered_actor_art.ts';
import { type KeyboardEventTarget } from '../client/src/net/input.ts';
import { type DawnCreekControlAction, type DawnCreekControlPort } from '../client/src/net/r2_dawn_creek_local_controls.ts';
import { eq, ok, report, test } from '../shared/testing/harness.ts';

const assets=new URL('../art/r2/source/humanoids/',import.meta.url);
const files:R2LayeredArtFiles={
  back:{manifest:readFileSync(new URL('composition/v1/neutral-backing-front-v1.json',assets)),
    png:readFileSync(new URL('composition/v1/neutral-backing-front-v1.png',assets))},
  face:{manifest:readFileSync(new URL('face-components/v1/r2-face-components-v1.json',assets)),
    png:readFileSync(new URL('face-components/v1/r2-face-components-alpha-v1.png',assets))},
};
// Test-only decoder for the real approved straight RGBA8 pages, not a
// substitute for browser bitmap/readback or a new supported PNG profile.
function decode(png:Uint8Array):R2AtlasDecoded {
  const b=Buffer.from(png), w=b.readUInt32BE(16), h=b.readUInt32BE(20);
  if (w!==512 || (h!==512 && h!==256) || b[24]!==8 || b[25]!==6 || b[28]!==0) throw new Error('Wrong fixture PNG');
  const idat:Uint8Array[]=[];
  for (let i=8;i+12<=b.length;) {
    const n=b.readUInt32BE(i), tag=b.toString('ascii',i+4,i+8);
    if (i+12+n>b.length) throw new Error('Truncated fixture PNG');
    if (tag==='IDAT') idat.push(b.subarray(i+8,i+8+n));
    i+=12+n;
    if (tag==='IEND') break;
  }
  const stride=w*4, size=(stride+1)*h, data=inflateSync(Buffer.concat(idat),{maxOutputLength:size});
  if (data.length!==size) throw new Error('Wrong PNG inflate size');
  const rgba=new Uint8Array(stride*h);
  for (let y=0;y<h;y++) {
    const line=y*stride, k=line+y, mode=data[k]!;
    if (mode>4) throw new Error('Unknown PNG row filter');
    for (let x=0;x<stride;x++) {
      const l=x<4?0:rgba[line+x-4]!, u=y===0?0:rgba[line+x-stride]!,
        c=y===0 || x<4?0:rgba[line+x-stride-4]!;
      const dl=Math.abs(u-c), du=Math.abs(l-c), dc=Math.abs(l+u-2*c);
      const paeth=dl<=du && dl<=dc?l:du<=dc?u:c;
      rgba[line+x]=data[k+1+x]!+(mode===0?0:mode===1?l:mode===2?u:mode===3?(l+u)>>1:paeth);
    }
  }
  return {width:w,height:h,rgba};
}
type Root=R2DawnCreekLayeredSceneOptions['roots']['dawn-town'];
type Sprite={readonly isSprite:true;readonly position:{x:number;y:number;z:number};readonly center:{x:number;y:number};
  readonly material:{map:{image:{data:Uint8Array;width:number;height:number}}}};
type Node={name:string;readonly children:readonly unknown[]};
type Tree=Root & Node;
const pkg:string='three';
const three=await import(pkg) as {Group:new()=>Tree};
function roots() {
  return {'dawn-town':new three.Group(),'creek-bay':new three.Group()};
}
function isNode(n:unknown):n is Node {
  return n!==null&&typeof n==='object'&&'name' in n&&typeof n.name==='string'&&'children' in n&&Array.isArray(n.children);
}
function isSprite(n:unknown):n is Sprite {
  return n!==null&&typeof n==='object'&&'isSprite' in n&&n.isSprite===true;
}
const mode='in-process-r2-dawn-creek-layered-scene@1';
const scope={contentKey:'storybook-r2-preview@1',worldSaveId:'touch-pad-796',saveEpoch:'fixture-one'} as const;
const actors=['reed','birch'] as const;
const terrain=buildDawnCreekSceneArtData();
type Native=Parameters<typeof nodeSqliteConnection>[0];
const sqlite=process.getBuiltinModule('node:sqlite') as unknown as {DatabaseSync:new(path:string)=>Native};
function host() {
  const db=nodeSqliteConnection(new sqlite.DatabaseSync(':memory:'));
  createR2CreekBayStore(db,{mode:'create-fresh',storage:{kind:'memory'},actors,readyClaims:[],
    scope:{...scope,chapter:'creek-bay',mapVersion:'creek-bay-graybox@2'}});
  const install=installDawnCreekBrowserHosts('in-process-r2-dawn-creek-browser-host@1',{
    profile:'in-process-r2-dawn-creek-room-binding@1',rooms:{'dawn-town':'layered-town','creek-bay':'layered-creek'},
    passage:{...scope,mode:'in-process-dawn-creek@1',backend:'memory',townVersion:'dawn-town-first-shift@1',
      creekVersion:'creek-bay-graybox@2',authorizedActors:actors,hydraulicOperators:['reed']},
  },db);
  const opened=install.map(own=>own.open());
  const [a,b]=opened;
  if(a?.status!=='connected'||b?.status!=='connected') throw Error('Need true captive host actors');
  return {a:a.port,b:b.port,close:()=>{for(const member of install)member.revoke();db.close();}};
}
type Key=Parameters<KeyboardEventTarget['addEventListener']>[0];
type Handler=Parameters<KeyboardEventTarget['addEventListener']>[1];
class Keyboard implements KeyboardEventTarget {
  readonly listeners=new Map<Key,Set<Handler>>();
  addEventListener(type:Key,h:Handler) {const s=this.listeners.get(type)??new Set<Handler>();s.add(h);this.listeners.set(type,s);}
  removeEventListener(type:Key,h:Handler) {this.listeners.get(type)?.delete(h);}
  emit(type:Key,key='') {this.listeners.get(type)?.forEach(h=>h({key}));}
  count(){return [...this.listeners.values()].reduce((n,s)=>n+s.size,0);}
}
type View=NonNullable<Awaited<ReturnType<typeof mountDawnCreekLayeredScene>>>;
const made=(port:DawnCreekControlPort,keyboard:Keyboard,r:ReturnType<typeof roots>)=>({port,keyboard,roots:r,three,terrain,files,decode});
function body(port:DawnCreekControlPort) {
  const f=port.read();
  if(f.status!=='live'||!f.position)throw Error('No actual owned body');
  return {...f,position:f.position};
}
function walk(v:View,k:Keyboard,port:DawnCreekControlPort,...tiles:(readonly [number,number])[]) {
  for(const [cx,cy] of tiles) {
    for(let i=0;i<250;i++) {
      const {x,y}=body(port).position;
      const dx=Math.sign(cx+.5-x),dy=dx?0:Math.sign(cy+.5-y);
      if(!dx&&!dy)break;
      k.emit('keydown',dx>0?'d':dx<0?'a':dy>0?'s':'w');
      const r=v.sample(); k.emit('blur');
      if(r.status!=='ack'||r.result.status!=='moved') throw Error('Real body was blocked at '+x+','+y);
    }
    eq(body(port).position,{x:cx+.5,y:cy+.5,z:0});
  }
}
function act(v:View,op:DawnCreekControlAction,status:string) {
  const r=v.action(op);
  if(r.status!=='ack')throw Error('Actual host did not acknowledge '+op);
  eq(r.result.status,status);
}
function sprite(root:Tree) {
  const s=root.children.filter(isSprite);
  if(s.length!==1||!s[0])throw Error('Expected exactly one CPU layered actor');
  return s[0];
}
/** EventTarget follows the listener/AbortSignal contract; capture and
 * PointerEvent fields here are engineering doubles, not handheld evidence. */
class PointerSample extends Event {
  readonly pointerId: number;
  readonly pointerType: string;
  readonly clientX: number;
  readonly clientY: number;
  readonly button: number;
  constructor(type: string, id: number, x: number, y: number, kind = 'touch', button = 0) {
    super(type, { bubbles: true, cancelable: true });
    this.pointerId = id; this.pointerType = kind; this.clientX = x; this.clientY = y; this.button = button;
  }
}
class SurfaceDocument extends EventTarget {
  readonly defaultView = new EventTarget();
  hidden = false;
  supportsCapture = true;
  createElement(tag: string) {
    const child = new SurfaceNode(tag, this);
    if (tag === 'div' && !this.supportsCapture) Object.defineProperty(child, 'setPointerCapture', { value: undefined });
    return child;
  }
}
class SurfaceNode extends EventTarget {
  readonly tag: string;
  readonly ownerDocument: SurfaceDocument;
  readonly kids: SurfaceNode[] = [];
  readonly attrs = new Map<string, string>();
  readonly style = { cssText: '', transform: '', opacity: '' };
  readonly captured = new Set<number>();
  textContent = '';
  parent: SurfaceNode | null = null;
  brokenCapture = false;
  constructor(tag: string, doc: SurfaceDocument) { super(); this.tag = tag; this.ownerDocument = doc; }
  setAttribute(name: string, value: string) { this.attrs.set(name, value); }
  append(...nodes: SurfaceNode[]) {
    for (const n of nodes) { n.remove(); this.kids.push(n); n.parent = this; }
  }
  remove() {
    if (this.parent !== null) this.parent.kids.splice(this.parent.kids.indexOf(this), 1);
    this.parent = null;
  }
  setPointerCapture(id: number) {
    this.captured.add(id);
    if (this.brokenCapture) throw Error('fixture capture interrupted after registration');
  }
  hasPointerCapture(id: number): boolean { return this.captured.has(id); }
  releasePointerCapture(id: number) {
    if (!this.captured.delete(id)) return;
    this.dispatchEvent(new PointerSample('lostpointercapture', id, 0, 0));
  }
  pointer(type: string, id: number, x = 80, y = 80, kind = 'touch', button = 0) {
    const ev = new PointerSample(type, id, x, y, kind, button);
    this.dispatchEvent(ev);
    return ev;
  }
}
function surface() {
  const doc = new SurfaceDocument();
  const element = new SurfaceNode('aside', doc);
  const kept = doc.createElement('p');
  kept.textContent = 'caller-owned';
  element.append(kept);
  return { doc, element, kept, asHost: element as unknown as HTMLElement };
}
function padNodes(el: SurfaceNode) {
  const [label, pad] = el.kids[1]?.kids ?? [];
  const knob = pad?.kids[0];
  if (!label || !pad || !knob) throw Error('Opt-in pointer target and visible control need to mount');
  return { label, pad, knob };
}
async function setup() {
  const own = host(), keyboard = new Keyboard(), groundRoots = roots(), html = surface();
  const draw = await mountDawnCreekLayeredScene(mode, { ...made(own.a, keyboard, groundRoots), touchHost: html.asHost });
  if (!draw) throw Error('Genuine layered local scene failed to mount with optional touch');
  return { own, keyboard, groundRoots, html, draw, ...padNodes(html.element) };
}
type TouchFixture = Awaited<ReturnType<typeof setup>>;
function sample(f: TouchFixture, expected: string) {
  const prev = body(f.own.a);
  const out = f.draw.sample();
  if (out.status !== 'ack') throw Error('Expected actual authoritative movement receipt');
  eq([out.seq, out.replayed, out.result.status], [prev.ack + 1, false, expected]);
  const next = body(f.own.a);
  eq([next.ack, next.visit], [out.seq, prev.visit]);
  return next.position;
}
const down = (p: SurfaceNode, id: number) => p.pointer('pointerdown', id);
const east = (p: SurfaceNode, id: number) => p.pointer('pointermove', id, 160, 80);

const first = await setup();
test('FND796-1 one captured finger drives physical movement and wins over keyboard; a different finger cannot move or release it', () => {
  const f = first;
  try {
    const old = body(f.own.a), other = f.own.b.read();
    eq(old.position, { x: 4.5, y: 12.5, z: 0 });
    ok(f.pad.style.cssText.includes('160px'));
    ok(f.pad.style.cssText.includes('touch-action:none'));
    eq(f.label.textContent, '拖动摇杆移动；键盘可用 WASD 或方向键。');
    eq(f.pad.attrs.get('aria-hidden'), 'true');
    ok(!f.pad.pointer('pointerdown', 9, 80, 80, 'mouse').defaultPrevented);
    ok(down(f.pad, 1).defaultPrevented);
    eq([...f.pad.captured], [1]);
    eq(sample(f, 'idle'), old.position); // press alone does not move.
    const checkpoint = body(f.own.a);
    ok(!down(f.pad, 2).defaultPrevented);
    f.pad.pointer('pointermove', 2, 80, 0);
    f.pad.pointer('pointerup', 2);
    eq([...f.pad.captured], [1]);
    east(f.pad, 1);
    f.keyboard.emit('keydown', 'ArrowLeft');
    eq(body(f.own.a), checkpoint, 'pointer/keyboard events never advance the authority themselves');
    eq(f.knob.style.transform, 'translate(64px, 0px)');
    eq(sample(f, 'moved'), { x: 4.75, y: 12.5, z: 0 });
    eq(sprite(f.groundRoots['dawn-town']).position.x, 4.75);
    f.pad.pointer('pointercancel', 1);
    eq([f.pad.captured.size, f.knob.style.transform], [0, 'translate(0px, 0px)']);
    east(f.pad, 1); // retired pointer cannot resume.
    eq(sample(f, 'moved'), old.position); // same existing keyboard, now takes over.
    f.keyboard.emit('keyup', 'ArrowLeft');
    eq(sample(f, 'idle'), old.position);
    eq(f.own.b.read(), other);
  } finally { f.draw.dispose(); f.own.close(); }
});

const exits = await setup();
test('FND796-2 capture loss, UP, blur, pagehide, hidden document, and disposal release only owned input; refused capture never moves', () => {
  const f = exits;
  try {
    const position = body(f.own.a).position;
    f.pad.brokenCapture = true;
    ok(!down(f.pad, 17).defaultPrevented);
    east(f.pad, 17);
    eq(f.pad.captured.size, 0);
    eq(sample(f, 'idle'), position);
    f.pad.brokenCapture = false;
    const endings: Array<(id: number) => void> = [
      id => { f.pad.pointer('pointerup', id); },
      id => { f.pad.releasePointerCapture(id); },
      () => { f.html.doc.defaultView.dispatchEvent(new Event('blur')); },
      () => { f.html.doc.defaultView.dispatchEvent(new Event('pagehide')); },
      () => { f.html.doc.hidden = true; f.html.doc.dispatchEvent(new Event('visibilitychange')); },
    ];
    for (const [i, end] of endings.entries()) {
      const id = 20 + i;
      ok(down(f.pad, id).defaultPrevented);
      east(f.pad, id);
      end(id);
      eq([f.pad.captured.size, f.knob.style.transform], [0, 'translate(0px, 0px)']);
      east(f.pad, id);
      eq(sample(f, 'idle'), position);
    }
    ok(!down(f.pad, 98).defaultPrevented);
    f.html.doc.hidden = false;
    ok(down(f.pad, 99).defaultPrevented);
    east(f.pad, 99);
    const late = f.own.b.read();
    f.draw.dispose();
    eq([f.pad.captured.size, f.html.element.kids.length], [0, 1]);
    ok(f.html.element.kids[0] === f.html.kept);
    ok(!down(f.pad, 100).defaultPrevented, 'detached pointer element has no active listener');
    eq(f.draw.sample(), { status: 'denied', reason: 'closed' });
    eq(f.own.b.read(), late);
  } finally { f.draw.dispose(); f.own.close(); }
});

const passage = await setup();
test('FND796-3 actual local visit/crossing clears a held finger before arrival; new finger uses the same visit sequence', () => {
  const f = passage;
  try {
    const other = f.own.b.read();
    walk(f.draw,f.keyboard,f.own.a,[10,12],[9,11]);act(f.draw,'bucket','observed-empty-fountain');
    walk(f.draw,f.keyboard,f.own.a,[10,12]);act(f.draw,'choose-workshop','chosen');
    walk(f.draw,f.keyboard,f.own.a,[10,5]);act(f.draw,'take-shift','checked-out');
    act(f.draw,'set-stop','practice-jig');act(f.draw,'press','practice-jig');act(f.draw,'finish-shift','first-shift-complete');
    walk(f.draw,f.keyboard,f.own.a,[25,5],[25,16]);act(f.draw,'lamp','observed-return-lamp');
    walk(f.draw,f.keyboard,f.own.a,[10,16],[10,12],[4,12]);act(f.draw,'sign','personal-bookmark');
    walk(f.draw,f.keyboard,f.own.a,[2,12]);
    ok(down(f.pad, 31).defaultPrevented);
    east(f.pad, 31);
    act(f.draw,'prepare-crossing','ready');
    eq(f.pad.captured.size, 0);
    eq(f.label.textContent, '换区中，移动暂不可用。');
    ok(!down(f.pad, 32).defaultPrevented);
    act(f.draw,'cross','crossed');
    const arrived = body(f.own.a);
    eq([arrived.area, arrived.visit, arrived.position.y, arrived.position.z], ['creek-bay', 1, 34.5, 0]);
    ok(arrived.position.x >= 0 && arrived.position.x < 1, 'actual west landing, not the old body');
    eq(sprite(f.groundRoots['creek-bay']).position.x, arrived.position.x);
    ok(f.label.textContent.includes('拖动摇杆'));
    east(f.pad, 31);
    eq(sample(f, 'idle'), arrived.position, 'old captured pointer cannot move the destination body');
    ok(down(f.pad, 33).defaultPrevented);
    east(f.pad, 33);
    eq(sample(f, 'moved'), { ...arrived.position, x: arrived.position.x + 0.25 }, 'new captured pointer moves the actual arrival body');
    f.pad.pointer('pointermove', 33, 0, 80);
    let blocked = false;
    for (let i = 0; i < 12; i++) {
      const old = body(f.own.a);
      const r = f.draw.sample();
      if (r.status !== 'ack') throw Error('Bad movement receipt in the actual Creek terrain');
      eq(r.seq, old.ack + 1);
      if (r.result.status === 'blocked') {
        blocked = true;
        // Native collision may clamp the first blocked step partway to the
        // edge. Once clamped, continued pressure cannot leave the map.
        const boundary = body(f.own.a).position;
        ok(boundary.x >= 0 && boundary.x <= old.position.x && old.position.x - boundary.x <= 0.25);
        eq([boundary.y, boundary.z], [old.position.y, old.position.z]);
        eq(sample(f, 'blocked'), boundary, 'repeated motion cannot cross the real bank edge');
        break;
      }
      eq(r.result.status, 'moved');
    }
    ok(blocked, 'actual creek outer edge prevents walking out of the scene');
    f.pad.pointer('pointerup', 33);
    eq(f.own.b.read(), other);
  } finally { f.draw.dispose(); f.own.close(); }
});

const unsupported = host(), unsupportedRoots = roots(), noCapture = surface(), keys = new Keyboard();
noCapture.doc.supportsCapture = false;
let refused = false;
try { await mountDawnCreekLayeredScene(mode, { ...made(unsupported.a, keys, unsupportedRoots), touchHost: noCapture.asHost }); }
catch (e) { refused = e instanceof Error && e.message.includes('Pointer capture unavailable'); }
const afterFailure = { hosts: noCapture.element.kids.length, keys: keys.count(),
  town: unsupportedRoots['dawn-town'].children.length, creek: unsupportedRoots['creek-bay'].children.length,
  a: unsupported.a.read().status, b: unsupported.b.read().status };
const withoutOption = await mountDawnCreekLayeredScene(mode, made(unsupported.a, keys, unsupportedRoots));
test('FND796-4 unsupported pointer target rolls back and does not consume the port; absent option keeps original keyboard path', () => {
  try {
    ok(refused);
    eq(afterFailure, { hosts: 1, keys: 0, town: 0, creek: 0, a: 'live', b: 'live' });
    ok(noCapture.element.kids[0] === noCapture.kept);
    if (!withoutOption) throw Error('Keyboard-only mount must still work on the same port');
    keys.emit('keydown','d');
    const r = withoutOption.sample();
    if (r.status !== 'ack') throw Error('Missing original keyboard receipt');
    eq(r.result.status, 'moved');
    eq(body(unsupported.a).position, { x: 4.75, y: 12.5, z: 0 });
  } finally { withoutOption?.dispose(); unsupported.close(); }
});
report('WS-FND-796');
