// Exercise the ordinary HUD's directions on collision geometry from the default
// map. The individual ledger/receipts below are injected; this is not device or WS QA.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { overworld, REGION_DEFS, SPAWN_POINT, TOWN_RADIUS, WORLD_CENTER } from '../shared/world/overworld.ts';
import { slideMove } from '../shared/world/passable.ts';
import { RADIUS_PLAYER } from '../shared/types/physics.ts';
import { CHUNK_SIZE as S, withField } from '../shared/types/tile.ts';
import { ClientChunkStore } from '../client/src/net/chunk_store.ts';
import { createFirstPickTrail, trailCells, type TrailInput } from '../client/src/ui/first_pick_trail.ts';
import { screenToMap } from '../client/src/stage/assembly_math.ts';
import { craftRows, craftTap } from '../client/src/ui/craft_panel.ts';
import { placeTap } from '../client/src/ui/place_tap.ts';
import { cellInFront } from '../client/src/net/action_target.ts';
import { mainlineAccepts, onCraft, onEnterRegion, onPlace } from '../server/src/quests/mainline.ts';
import { panelViewOf, receiptFactsOf } from '../client/src/ui/npc_panel_shell.ts';
import { after as gateAfter, afterEach as gateAfterEach } from 'node:test';

/* 门禁按恰好一行「N/M 通过」核对断言数,认不出 `node:test` 自带的汇总。 */
let gateTotal = 0;
let gatePassed = 0;
gateAfterEach((t) => { gateTotal += 1; if ('passed' in t && t.passed === true) gatePassed += 1; });
gateAfter(() => console.log(`[phone-first-pick-trail] ${gatePassed}/${gateTotal} 通过`));

const npc = {id:'npc_carpenter',name:'木匠·阿榫',x:243,y:252,
  quest:{id:'quest_first_pick',title:'第一把镐',needItemId:101,needCount:6}};
function chunks() {
  const ow = overworld(), store = new ClientChunkStore();
  for (let cy=10;cy<=18;cy++) for(let cx=11;cx<=18;cx++) {
    const tiles = new Uint32Array(S*S);
    for(let y=0;y<S;y++) {
      const from = (cy*S+y)*ow.size+cx*S;
      tiles.set(ow.tiles.subarray(from,from+S),y*S);
    }
    store.applyFrame({wireVersion:1,bytesConsumed:0,chunks:[{cx,cy,version:1,tiles}]});
  }
  return store;
}
function removeObject(store: ClientChunkStore, x: number, y:number) {
  const cx=Math.floor(x/S),cy=Math.floor(y/S), old=store.get(`${cx},${cy}`)!;
  const tiles=old.tiles.slice(), index=(y-cy*S)*S+x-cx*S;
  tiles[index]=withField(tiles[index], 'obj', 0);
  store.applyFrame({wireVersion:1,bytesConsumed:0,chunks:[{cx,cy,version:old.version+1,tiles}]});
}
const bagOf=(wood:number,pick=false,ore=0,ingot=0)=>[{id:201,count:1},{id:101,count:wood},...(pick?[{id:203,count:1}]:[]),
  ...(ore?[{id:112,count:ore}]:[]),...(ingot?[{id:155,count:ingot}]:[])];
const base=(store:ClientChunkStore):TrailInput=>({live:true,playerId:'one',me:{x:256,y:260},npcs:[npc],ledger:new Map(),bag:bagOf(2),chunks:store,talkTarget:null});
// 指引给的是屏幕方向(摇杆往哪推,y 向下为正);走哪一格由游戏自己的换算决定。
const arrows:Record<string,[number,number]>={'↗':[1,-1],'↙':[-1,1],'↖':[-1,-1],'↘':[1,1]};
test('normal touch directions are walkable: town → four real pines → carpenter → first brass ingot',()=>{
  const store=chunks(), at=trailCells(store), route=createFirstPickTrail(), v=base(store);
  const cut=new Set<string>(); let wood=2,ore=0,talks=0,steps=0,crafted=false;
  for(let tick=0;tick<4500;tick++){
    const me=v.me!;
    v.talkTarget=Math.hypot(me.x-npc.x,me.y-npc.y)<=2.5?npc.id:null;
    const hint=route.read(v);
    // 首锭进背包之前,指引一步都不能丢。
    assert.ok(hint,`pointer gone early: talks=${talks} wood=${wood} ore=${ore}`);
    const {hud,gather}=hint;
    if(hud.text.includes('点说话提示')){
      assert.equal(v.talkTarget,npc.id);
      if(talks++===0) v.ledger=new Map([[npc.id,1]]);
      else {assert.equal(wood,6);assert.equal(cut.size,4);v.ledger=new Map([[npc.id,2]]);v.bag=bagOf(0,true);wood=0;}
      continue;
    }
    if(gather){
      assert.ok(Math.hypot(gather.x+.5-me.x,gather.y+.5-me.y)<=2);
      const obj=at(gather.x,gather.y)!.obj, key=`${gather.x},${gather.y}`;
      if(talks===1){
        assert.equal(obj,101);assert.ok(!cut.has(key));cut.add(key);
        v.bag=bagOf(++wood);
      }else{
        assert.equal(talks,2);
        // 服务端采一次就把矿脉拆掉,首锭要两处矿加一根暖松。
        if(obj===112){assert.ok(ore<2,'两块矿已够');if(ore===0)assert.deepEqual(gather,{x:222,y:206});ore++;}
        else{assert.equal(obj,101);assert.ok(wood<1,'一根暖松已够');wood++;}
        v.bag=bagOf(wood,true,ore);
      }
      removeObject(store,gather.x,gather.y);
      continue;
    }
    const arrow=hud.text.match(/[↗↙↖↘]/)?.[0];
    if(!arrow&&hud.text.includes('合成')){
      assert.equal(ore,2,hud.text);assert.equal(wood,1,hud.text);
      v.bag=bagOf(0,true,0,1);assert.equal(route.read(v),null,'首锭到手才收起');crafted=true;break;
    }
    assert.ok(arrow,hud.text);
    const {x:dx,y:dy}=screenToMap(...arrows[arrow]!), next=slideMove(me.x,me.y,me.x+dx*.125,me.y+dy*.125,RADIUS_PLAYER,0,at);
    assert.notDeepEqual([next.x,next.y],[me.x,me.y],`${hud.text} at ${me.x},${me.y}`);
    v.me={x:next.x,y:next.y};steps++;
  }
  assert.ok(crafted,`route stalled at ${JSON.stringify(v.me)}, talks=${talks} wood=${wood} ore=${ore}`);assert.ok(steps>400);
});
test('fresh personal frames, known targets and real tools are required',()=>{
  const store=chunks(), route=createFirstPickTrail(), v=base(store);
  route.reset(v.bag,v.ledger,v.npcs);assert.equal(route.read(v),null);
  v.ledger=new Map([[npc.id,1]]);v.bag=bagOf(2);assert.equal(route.read(v),null);
  v.npcs=[npc];v.me={x:243.5,y:212.5};assert.deepEqual(route.read(v)?.gather,{x:243,y:211});
  assert.equal(route.read({...v,live:false}),null);
  assert.equal(route.read({...v,npcs:[{...npc,id:'other'}]}),null);
  assert.equal(route.read({...v,bag:[]})?.gather,null);
  assert.equal(route.read({...v,chunks:new ClientChunkStore()})?.gather,null);
  route.reset(v.bag,v.ledger,v.npcs);
  assert.equal(route.read({...v,ledger:new Map([[npc.id,2]]),bag:bagOf(0,true),npcs:[npc]}),null);
});
test('walking in the same direction does not change the spoken HUD text each tile',()=>{
  const store=chunks(), route=createFirstPickTrail(), v=base(store);
  v.ledger=new Map([[npc.id,1]]);v.me={x:243.5,y:245.5};
  const one=route.read(v)?.hud.text;v.me.y--;assert.equal(one,route.read(v)?.hud.text);
});
test('the opened carpenter panel shows the next phone step without an impossible turn-in',()=>{
  const facts=receiptFactsOf({npcId:npc.id,npc:npc.name,questId:npc.quest.id,
    questTitle:npc.quest.title,questNow:'accepted',needItemId:101,needCount:6})!;
  const ctx={touch:true,have:()=>2,itemName:()=>undefined,rewards:new Map()};
  assert.match(panelViewOf(facts,ctx).hint,/关.*西北松林.*采集/);
  assert.doesNotMatch(panelViewOf({...facts,npcId:'other'},ctx).hint,/西北松林/);
  assert.doesNotMatch(panelViewOf(facts,{...ctx,touch:false}).hint,/西北松林/);
  assert.match(panelViewOf({...facts,quest:{...facts.quest!,status:'completed'}},ctx).hint,/关.*高坡.*黄铜矿/);
});
test('production coarse HUD uses GATHER, not keyboard dismantle; F pickup remains separate',()=>{
  const src=readFileSync(new URL('../client/src/main.ts',import.meta.url),'utf8');
  const start=src.indexOf("onAction: (key: 'e' | 'f') => {");assert.notEqual(start,-1);
  const end=src.indexOf('\n      },\n    } : {})',start);assert.notEqual(end,-1);
  const callback=src.slice(start+'onAction: '.length,end)+'\n}';
  const code=stripTypeScriptTypes('const fire = '+callback+';');
  const make=new Function('authoritativeCenter','session','firstPickNow','cellInFront','facing','actionEntry','window','KeyboardEvent',
    'let lastAction="";'+code+'return fire;');
  const gather:unknown[]=[],keys:string[]=[];
  const session={state:'live'};let target:{x:number;y:number}|null={x:243,y:211};
  const fire=make(()=>({x:242,y:211}),session,()=>({gather:target}),()=>({x:242,y:210}),0,
    {gather:(cell:unknown)=>{gather.push(cell);return {status:'sent'};}},
    {dispatchEvent:(e:{key:string})=>keys.push(e.key)},class {key:string;constructor(_name:string,v:{key:string}){this.key=v.key;}});
  fire('e');target=null;fire('e');session.state='closed';fire('e');fire('f');
  assert.deepEqual(gather,[{x:243,y:211},{x:242,y:210}]);assert.deepEqual(keys,['f']);
});

test('after the personal first ingot, two real pines lead to a craft that counts as a tool',()=>{
  const store=chunks(), at=trailCells(store), route=createFirstPickTrail(), v=base(store);
  const welcome={};
  v.ownNpcWelcome=welcome;
  v.ledger=new Map([[npc.id,1]]);
  v.me={x:243.5,y:212.5};
  route.read(v);
  v.ledger=new Map([[npc.id,2]]);
  v.bag=bagOf(0,true,0,1);
  assert.equal(route.read(v),null,'首锭本身的路线结束');
  v.craftTool=true;
  assert.equal(route.read({...v,ownNpcWelcome:{}}),null,'另一访次不接这条路线');
  assert.equal(route.read({...v,ownNpcWelcome:null}),null,'没收到本次个人数据');
  assert.equal(route.read({...v,live:false}),null);
  assert.equal(route.read({...v,bag:[{id:155,count:1}]})?.gather,null,'没斧不让砍');
  assert.equal(route.read({...v,chunks:new ClientChunkStore()})?.gather,null,'不猜树');
  const cut=new Set<string>();
  for(let frame=0;frame<1200 && cut.size<2;frame++){
    const me: NonNullable<TrailInput['me']>=v.me!, hint=route.read(v);
    assert.ok(hint);
    assert.match(hint.hud.text,/主线 2\/6.*木铲/);
    if(hint.gather){
      const {x,y}=hint.gather;
      assert.equal(at(x,y)?.obj,101);
      assert.ok(Math.hypot(x+.5-me.x,y+.5-me.y)<=2);
      assert.ok(!cut.has(`${x},${y}`));
      cut.add(`${x},${y}`);removeObject(store,x,y);
      v.bag=bagOf(cut.size,true,0,1);
      continue;
    }
    const arrow=hint.hud.text.match(/[↗↙↖↘]/)?.[0];
    assert.ok(arrow,hint.hud.text);
    const {x,y}=screenToMap(...arrows[arrow]!);
    const next=slideMove(me.x,me.y,me.x+x*.125,me.y+y*.125,RADIUS_PLAYER,0,at);
    v.me={x:next.x,y:next.y};
  }
  assert.equal(cut.size,2);
  const have={'101':2,'155':1}, row=craftRows(have).find(r=>r.itemId===205);
  assert.ok(row?.craftable);
  assert.equal(route.read(v)?.gather,null);
  assert.ok(route.read(v)?.hud.text.includes(row.name));
  assert.equal(craftTap(205,{'101':1,'155':1}).send,false);
  const tap=craftTap(205,have);
  assert.ok(tap.send);
  assert.equal(mainlineAccepts('craft',onCraft(155)),false);
  assert.equal(mainlineAccepts('craft',onCraft(tap.input.itemId)),true);
  assert.equal(route.read({...v,craftTool:false}),null,'换步就交还给主线');
  assert.equal(route.read({...v,bag:bagOf(0,true)}),null,'锭用完不重采黄铜矿');
});

test('the tool pointer waits for the same welcome as the touch craft button and a fresh craft step',()=>{
  const src=readFileSync(new URL('../client/src/main.ts',import.meta.url),'utf8');
  const begin=src.indexOf('const currentTouchCraftWelcome = '), end=src.indexOf('const jellyAltar = ',begin);
  assert.ok(begin>0 && end>begin);
  assert.ok(src.includes('touchActions.setTouchCraftWelcomeSource(currentTouchCraftWelcome)'));
  const make=new Function('session','desktopCraftWelcome','craftLabelLink','handle','stepsAtWelcome','mainlineView',
    'firstPick','authoritativeCenter','playerId','npcList','npcQuestProgress','bag','npcPromptWelcome',
    stripTypeScriptTypes(src.slice(begin,end))+';return firstPickNow;');
  const session={epoch:3,ordinaryActionViewReady:true,state:'live',connectionTerrain:{ready:true},mainlineFrames:5};
  const owner={session,epoch:3,actorId:'a'}, link={firstWelcome:owner};
  const view={step:2,stepId:'craft',done:false};
  const now=make(session,owner,link,{store:{localPlayerId:'a'}},4,view,{read:(v:TrailInput)=>v.craftTool},
    ()=>null,'a',[],new Map(),[],()=>owner);
  assert.equal(now(),true);
  session.mainlineFrames=4;assert.equal(now(),false);
  session.mainlineFrames=5;view.step=3;assert.equal(now(),false);
  view.step=2;session.ordinaryActionViewReady=false;assert.equal(now(),false);
  session.ordinaryActionViewReady=true;link.firstWelcome={...owner};assert.equal(now(),false);
});

test('a same-frame carpenter exchange needs its own valid receipt when acceptance was not painted',()=>{
  const route=createFirstPickTrail(), v=base(chunks()), welcome={};
  v.ownNpcWelcome=welcome;v.craftTool=true;v.ledger=new Map([[npc.id,2]]);v.bag=bagOf(2,true,0,1);
  const receipt={npcId:npc.id,questId:npc.quest.id,questStatus:'accepted',questNow:'completed',
    needItemId:101,needCount:6,have:6,turnedIn:true,rewardItemId:203,rewardCount:1};
  route.observeTurnIn(welcome,{...receipt,rewardItemId:201});
  assert.equal(route.read(v),null);
  route.observeTurnIn({},receipt);assert.equal(route.read(v),null);
  route.observeTurnIn(welcome,receipt);assert.match(route.read(v)!.hud.text,/改地水渠木铲/);
  route.reset(v.bag,v.ledger,v.npcs);
  assert.equal(route.read({...v,bag:bagOf(2,true,0,1),npcs:[npc],ledger:new Map([[npc.id,2]])}),null);
});

test('step three uses one more pine and the actual place button cell, without dropping the shovel',()=>{
  const store=chunks(), route=createFirstPickTrail(), v=base(store);
  const welcome={};
  v.ownNpcWelcome=welcome;v.ledger=new Map([[npc.id,1]]);v.me={x:243.5,y:212.5};
  route.read(v);
  v.ledger=new Map([[npc.id,2]]);v.bag=bagOf(2,true,0,1);v.craftTool=true;
  assert.match(route.read(v)!.hud.text,/木铲/);
  v.craftTool=false;
  const tools=[...bagOf(0,true),{id:205,count:1}];
  v.bag=tools;
  assert.equal(route.read(v),null,'还没有第 3 步');
  const front={x:243,y:211};
  v.buildWall={held:205,front};
  assert.deepEqual(route.read(v)?.gather,front);
  removeObject(store,front.x,front.y);
  v.bag=[...bagOf(1,true),{id:205,count:1}];
  assert.match(route.read(v)!.hud.text,/合成.*暖松原木圆墙/);
  const tap=craftTap(351,{'101':1});
  assert.ok(tap.send);
  v.bag=[...tools,{id:351,count:1}];
  const pick=route.read(v)!;
  assert.equal(pick.gather,null);assert.match(pick.hud.text,/底栏选/);
  assert.doesNotMatch(pick.hud.text,/「放置」/);
  assert.equal(route.read({...v,ownNpcWelcome:{}}),null);
  assert.equal(route.read({...v,buildWall:null}),null,'切换到出发步骤');
  const session={epoch:1,mainlineFrames:2,state:'live',connectionTerrain:store,ordinaryActionViewReady:true};
  const owner={session,epoch:1,actorId:'a'};
  const src=readFileSync(new URL('../client/src/main.ts',import.meta.url),'utf8');
  const begin=src.indexOf('const currentTouchCraftWelcome = '),end=src.indexOf('const jellyAltar = ',begin);
  const read=new Function('session','desktopCraftWelcome','craftLabelLink','handle','stepsAtWelcome','mainlineView',
    'firstPick','authoritativeCenter','playerId','npcList','npcQuestProgress','bag','npcPromptWelcome',
    'lastItemId','cellInFront','facing','nearbyNpc',
    stripTypeScriptTypes(src.slice(begin,end))+';return firstPickNow();');
  const me=v.me,facing={dx:0,dy:-1};
  const send=placeTap({me,facing,heldItemId:351,connected:true});
  assert.ok(send.send);assert.deepEqual(send.cell,front);
  assert.equal(mainlineAccepts('place',onPlace(send.request.itemId)),true);
  const build=read(session,owner,{firstWelcome:owner},{store:{localPlayerId:'a'}},1,
    {step:3,stepId:'place',done:false},{read:(v:TrailInput)=>v.buildWall},()=>me,'a',[],v.ledger,v.bag,
    ()=>welcome,351,cellInFront,facing,()=>null);
  assert.deepEqual(build,{held:351,front:send.cell});
  v.buildWall=build;
  assert.match(route.read(v)!.hud.text,/左上↖.*「放置」/);
  assert.match(route.read({...v,me:{x:243.5,y:212.1}})!.hud.text,/太近/);
  assert.match(route.read({...v,chunks:new ClientChunkStore()})!.hud.text,/还没收到/);
  assert.match(route.read({...v,chunks:chunks()})!.hud.text,/不是空地/);
  for(const [dx,dy,arrow] of [[-1,0,'↗'],[1,0,'↙'],[0,-1,'↖'],[0,1,'↘']] as const){
    const out=placeTap({me,facing:{dx,dy},heldItemId:351,connected:true,placementReady:true});
    assert.ok(out.send);
    const hint=route.read({...v,buildWall:{held:351,front:out.cell}});
    assert.ok(hint?.hud.text.includes(arrow),hint?.hud.text??'no hint');
  }
});

test('neither touch nor keyboard can place using the retained render pose and item before sync',()=>{
  const src=readFileSync(new URL('../client/src/main.ts',import.meta.url),'utf8');
  const start=src.indexOf('placeView: () => ({'),end=src.indexOf('sendAction: (req)',start);
  assert.ok(start>0 && end>start);
  const sent:unknown[]=[];
  const session={state:'live',ordinaryActionViewReady:false,sendAction:(req:unknown)=>sent.push(req)};
  const me={id:'a',x:13.5,y:15.5}, facing={dx:1,dy:0};
  const view=new Function('session','handle','lastItemId','facing','return ({'+src.slice(start,end)+'}).placeView;')(
    session,{store:{state:{players:[me]},localPlayerId:'a'}},351,facing);
  const first=src.indexOf("if (spec.action === 'PLACE_BLOCK' && !session.ordinaryActionViewReady)");
  const last=src.indexOf('const input = new InputSource()',first);
  assert.ok(first>0 && last>first);
  const q=new Function('session','spec','lastItemId','cell','ev','facingLabel','facing',
    'let lastAction;'+src.slice(first,src.lastIndexOf('\n  });',last)));
  const press=()=>q(session,{action:'PLACE_BLOCK',label:'放置'},351,cellInFront(me,facing),
    {key:'q',preventDefault(){}},()=>'',facing);
  const wait=placeTap(view());
  assert.ok(!wait.send && wait.reason.includes('同步'));
  press();assert.equal(sent.length,0);
  session.ordinaryActionViewReady=true;
  const fresh=placeTap(view());assert.ok(fresh.send);
  press();assert.deepEqual(sent,[fresh.request]);
});

test('step four routes out of town on known ground and never sends a meadow builder back',()=>{
  const map=overworld(), store=chunks(), at=trailCells(store);
  const region=(p:{x:number;y:number})=>REGION_DEFS[map.region[Math.floor(p.y)*map.size+Math.floor(p.x)]!]!.id;
  const src=readFileSync(new URL('../client/src/main.ts',import.meta.url),'utf8');
  const begin=src.indexOf('const currentTouchCraftWelcome = '), end=src.indexOf('const jellyAltar = ',begin);
  assert.ok(begin>0 && end>begin);
  const session={epoch:1,mainlineFrames:2,state:'live',connectionTerrain:store,ordinaryActionViewReady:true};
  const owner={session,epoch:1,actorId:'a'};
  const read=new Function('session','desktopCraftWelcome','craftLabelLink','handle','stepsAtWelcome','mainlineView',
    'firstPick','authoritativeCenter','playerId','npcList','npcQuestProgress','bag','npcPromptWelcome',
    'nearbyNpc','WORLD_CENTER','TOWN_RADIUS',stripTypeScriptTypes(src.slice(begin,end))+';return firstPickNow();');
  const town=read(session,owner,{firstWelcome:owner},{store:{localPlayerId:'a'}},1,
    {step:4,stepId:'travel',done:false},{read:(v:TrailInput)=>v.town},()=>SPAWN_POINT,'a',[npc],null,[],
    ()=>owner,()=>null,WORLD_CENTER,TOWN_RADIUS);
  assert.deepEqual(town,{center:WORLD_CENTER,radius:TOWN_RADIUS});
  for(const start of [SPAWN_POINT,{x:243.5,y:212.5}]){
    const v=base(store), route=createFirstPickTrail();
    v.me=start;v.ownNpcWelcome={};v.ledger=new Map([[npc.id,1]]);
    route.read(v);
    v.ledger=new Map([[npc.id,2]]);v.bag=bagOf(2,true,0,1);v.craftTool=true;
    assert.match(route.read(v)!.hud.text,/木铲/);
    v.bag=bagOf(0,true);v.craftTool=false;v.town=town;
    assert.equal(route.read({...v,ownNpcWelcome:{}}),null);
    assert.equal(route.read({...v,live:false}),null);
    assert.doesNotMatch(route.read({...v,chunks:new ClientChunkStore()})!.hud.text,/[↗↙↖↘]/);
    for(let tick=0;tick<1000 && region(v.me!)==='town';tick++){
      const me:NonNullable<TrailInput['me']>=v.me!,hint=route.read(v);
      assert.ok(hint);assert.equal(hint.gather,null);
      assert.match(hint.hud.text,/主线 4\/6/);
      assert.match(hint.hud.text,/走出镇界/);
      const arrow=hint.hud.text.match(/[↗↙↖↘]/)?.[0];
      assert.ok(arrow,hint.hud.text);
      const {x,y}=screenToMap(...arrows[arrow]!);
      const next=slideMove(me.x,me.y,me.x+x*.125,me.y+y*.125,RADIUS_PLAYER,0,at);
      assert.notDeepEqual([next.x,next.y],[me.x,me.y],hint.hud.text);
      v.me={x:next.x,y:next.y};
    }
    if(region(start)!=='town'){
      const moved=slideMove(start.x,start.y,start.x+.1,start.y,RADIUS_PLAYER,0,at);
      assert.ok(moved.x>start.x);
      assert.equal(region(moved),region(start),'已在镇外，原区真实走动即可');
      v.me=moved;
    }
    assert.ok(mainlineAccepts('travel',onEnterRegion(region(v.me!))));
    const crossing=route.read(v)!;
    assert.match(crossing.hud.text,/已到镇外.*走几步/);
    assert.doesNotMatch(crossing.hud.text,/[↗↙↖↘]|回镇/);
    assert.equal(crossing.gather,null);
    assert.equal(crossing.hud.done,false,'不会自行完成主线');
    assert.equal(route.read({...v,town:null}),null,'第 5 步交给狩猎提示');
  }
});
