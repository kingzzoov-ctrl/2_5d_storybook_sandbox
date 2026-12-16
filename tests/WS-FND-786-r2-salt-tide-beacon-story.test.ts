import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { createSaltBeaconStory, type SaltBeaconStorySeat, type SaltBeaconStoryOptions } from '../server/src/sim/r2_salt_tide_beacon_story.ts';
import {
  buildSaltTideStraitScene, SALT_TIDE_NODES as n, SALT_TIDE_ROADS as road, type SaltTideCell,
} from '../server/src/world/chapters/salt_tide_strait_scene.ts';
import {
  buildSaltTideBeaconStoryScene, SALT_BEACON_STORY_EVIDENCE, SALT_BEACON_STORY_ORIGINALS,
  SALT_BEACON_STORY_SITES as sites, SALT_STORY_DIAL, SALT_STORY_WATER,
} from '../server/src/world/chapters/salt_tide_beacon_story_scene.ts';

const opts:SaltBeaconStoryOptions={
  mode:'in-process-salt-beacon-story',backend:'memory',contentKey:'storybook-r2-preview@1',mapVersion:'salt-tide-strait-beacon-story@1',
  worldSaveId:'r2-salt-beacon-786',saveEpoch:'e1',entry:'riverBank',authorizedActors:['net','bell','late'],invitedPair:['net','bell'],
};
type Story=ReturnType<typeof createSaltBeaconStory>;
type Seat=SaltBeaconStorySeat;
const deny=<R extends string>(reason:R)=>({status:'denied' as const,reason});
const back=(a:readonly SaltTideCell[])=>[...a].reverse();
function room(entry:SaltBeaconStoryOptions['entry']='riverBank'){
  const p=createSaltBeaconStory({...opts,entry}),[a,b,c]=p.seats.map(x=>x.seat);
  return {p,a,b,c};
}
function view(p:Story,s:Seat){
  const v=p.view(s);
  if(v.status!=='view'||!v.position)throw new Error('Need actual seat body');
  return v;
}
function walk(p:Story,s:Seat,...cells:SaltTideCell[]){
  let {x,y}=view(p,s).position!;
  for(const [cx,cy] of cells){
    const xx=cx+.5,yy=cy+.5;
    for(let max=440;x!==xx||y!==yy;){
      if(!max--)throw Error('Physically failed to reach safe point');
      const dx=Math.sign(xx-x)*Math.min(.25,Math.abs(xx-x));
      const dy=dx?0:Math.sign(yy-y)*Math.min(.25,Math.abs(yy-y));
      const r=p.move(s,dx,dy);
      if(r.status!=='moved')throw Error('Stopped on dry path at '+x+','+y);
      ({x,y}=r.position);
    }
  }
}
function prepare(p:Story,s:Seat,route:'dials'|'pouch'){
  walk(p,s,...road[p.scope.entry]);
  eq(p.accept(s,route).status,'accepted');
  eq(p.start(s,'solo'),deny('need-own-shore-readings'));
  walk(p,s,...road.gauge);
  eq(p.readShore(s,'closed-basin'),{status:'read-standing-water',amount:SALT_STORY_WATER.amount});
  walk(p,s,...road.gaugeRetreat);
  eq(p.readShore(s,'dry-high-bank').status,'read-dry-high-bank');
  walk(p,s,...back(road.highBank));
}
const head=(p:Story,s:Seat)=>walk(p,s,...road.highBank,...road.headland);
const toIsland=(p:Story,s:Seat)=>walk(p,s,...road.harbor,...road.stoneInspection);
const toHead=(p:Story,s:Seat)=>walk(p,s,...back(road.stoneInspection),...back(road.harbor));
const post=(p:Story,s:Seat)=>walk(p,s,...back(road.headland),...back(road.highBank));
function log(p:Story,s:Seat){
  const r=p.fileLog(s,'reply-window-denied');
  if(r.status!=='filed-own-beacon-log')throw Error('No justifiable authored personal chapter record');
  eq(r.key,SALT_BEACON_STORY_EVIDENCE);
  ok(r.notice.line.includes('同一天'));
  return r;
}

test('FND786-1 real new fixtures on the existing dry graph, strict mode, no foreign seat or remote reading',()=>{
  const before=buildSaltTideStraitScene(), after=buildSaltTideBeaconStoryScene();
  const differences=after.tiles.filter((t,i)=>t.obj!==before.tiles[i]!.obj);
  eq(differences.filter(x=>x.obj===SALT_STORY_DIAL).length,6);
  eq(differences.filter(x=>x.obj===516).length,3);
  const tile=([x,y]:SaltTideCell)=>after.tiles[y*after.engineSize+x]!;
  for(const q of [n.arenaClosed,n.archiveClosed,n.cloudClosed])eq(tile(q).obj,351);
  for(const p of [sites.outboundArchive,sites.islandArchive,sites.harborStamp])eq(tile(p).obj,516);
  const {p,a,b,c}=room();
  eq(p.accept(a,'pouch'),deny('out-of-reach'));
  eq(p.notice(a),deny('out-of-reach'));
  eq(p.readShore(a,'closed-basin'),deny('accept-first'));
  eq(p.move(a,9,0),deny('invalid-probe'));
  Object.assign(view(p,b).position!,{x:25.5,y:27.5});
  eq(p.accept(b,'dials'),deny('out-of-reach'));
  eq(p.accept({...a},'pouch'),deny('foreign-seat'));
  eq(createSaltBeaconStory({...opts,saveEpoch:'e2'}).start(c,'solo'),deny('foreign-seat'));
  for(const patch of [{mode:'in-process-salt-tide-strait'},{mapVersion:'salt-tide-strait-beacon-rehearsal@1'},
    {backend:'sqlite'},{entry:'remote'},{invitedPair:['net','net']},{authorizedActors:['net','net']},{source:'voltage'}]){
    let threw=false;
    try{createSaltBeaconStory({...opts,...patch} as SaltBeaconStoryOptions);}catch{threw=true;}
    ok(threw,'Improperly installed '+JSON.stringify(patch));
  }
  for(const k of ['clock','tide','fault-record','reward','npc','world','award','unlock','store'])ok(!Object.hasOwn(p,k));
});

test('FND786-2 both harbor stamps and the two strictly distinct old originals; no deep shortcut, no automatic reward',()=>{
  const {p,a,b}=room();
  prepare(p,a,'pouch');
  const headline=p.notice(a);
  ok(headline.status==='posted-story'&&headline.notice.by==='沙沙的岸务便签');
  eq(p.start(a,'pair'),deny('pair-not-ready'));
  eq(p.start(a,'solo').status,'own-work-ready');
  eq(p.send(a,'ring-out'),deny('out-of-reach'));
  head(p,a);
  eq(p.send(a,'triangle-back'),deny('wrong-shape'));
  eq(p.send(a,'ring-out').status,'headland-ring-indexed');
  eq(view(p,a).story.ownDials,{head:1,island:0});
  eq(p.readOriginal(a,'outbound'),deny('need-own-modern-work'));
  walk(p,a,...road.harbor);
  // The gauge's "no low crossing" is also a real body/blocking result.
  for(let i=0;i<22;i++)p.move(a,.25,0);
  ok(view(p,a).position!.x<76);
  walk(p,a,n.harbor,...road.stoneInspection);
  eq(p.receiveAtIsland(a),deny('need-harbor-stamp'));
  walk(p,a,...back(road.stoneInspection));
  eq(p.stampPouch(a),{status:'harbor-stamped-own-pouch',leg:1});
  eq(p.stampPouch(a),deny('wrong-leg'));
  walk(p,a,...road.stoneInspection);
  eq(p.receiveAtIsland(a).status,'island-read-actual-ring-index');
  eq(p.replyAtIsland(a,'ring-out'),deny('wrong-shape'));
  eq(p.replyAtIsland(a,'triangle-back').status,'island-triangle-indexed');
  eq(view(p,a).story.ownDials,{head:1,island:2});
  toHead(p,a);
  eq(p.readReplyAtHeadland(a),deny('need-harbor-return-stamp'));
  walk(p,a,...road.harbor);eq(p.stampPouch(a),{status:'harbor-stamped-own-pouch',leg:2});
  walk(p,a,...back(road.harbor));eq(p.readReplyAtHeadland(a).status,'checked-own-modern-reply');
  eq(view(p,a).story.ownDials,{head:3,island:2});
  eq(p.readOriginal(a,'island'),deny('out-of-reach'));
  const first=p.readOriginal(a,'outbound');
  if(first.status!=='read-authored-original')throw Error('No genuine headland ledger');
  eq(first.record,SALT_BEACON_STORY_ORIGINALS.outbound);
  Object.assign(first.record,{day:'malformed copy'});
  eq(p.fileLog(a,'reply-window-denied'),deny('need-both-own-originals'));
  toIsland(p,a);
  const second=p.readOriginal(a,'island');
  if(second.status!=='read-authored-original')throw Error('No independent counterfoil');
  eq(second.record,SALT_BEACON_STORY_ORIGINALS.island);
  eq(p.readOriginal(a,'outbound'),deny('out-of-reach'));
  toHead(p,a);post(p,a);
  eq(p.fileLog(a,'message-stolen'),deny('read-the-two-stations-again'));
  const out=log(p,a);
  eq(log(p,a).record,out.record);
  eq(p.readOwnLog(b,out.record),deny('stale-beacon-log'));
  eq(p.readOwnLog(a,{...out.record}),deny('stale-beacon-log'));
  walk(p,a,...back(road.riverBank));
  eq(p.readOwnLog(a,out.record),out);
  eq(view(p,b).story.ownDials,null);
});

test('FND786-3 cliff-path pair only proves assigned physical acts, and both meet their own two originals',()=>{
  const {p,a,b,c}=room('cliffPath');
  prepare(p,a,'dials'); eq(p.optIn(a,true).status,'opted-in');
  eq(p.start(a,'pair'),deny('pair-not-ready'));
  prepare(p,b,'dials'); eq(p.optIn(b,true).status,'opted-in');
  eq(p.start(a,'pair').status,'own-work-ready');
  ok(!view(p,b).story.contributed && !view(p,c).story.contributed);
  eq(p.start(b,'solo'),deny('need-own-shore-readings'));
  head(p,a);eq(p.send(a,'ring-out').status,'headland-ring-indexed');
  head(p,b);eq(p.send(b,'ring-out'),deny('not-current-sender'));
  eq(p.receiveAtIsland(b),deny('out-of-reach'));
  toIsland(p,b);
  eq(p.replyAtIsland(b,'triangle-back'),deny('not-current-island-reader'));
  eq(p.readReplyAtHeadland(a),deny('not-current-sender'));
  eq(p.receiveAtIsland(b).status,'island-read-actual-ring-index');
  eq(p.readOriginal(b,'island'),deny('need-own-modern-work')); // personal receipt alone is not a completed role
  eq(p.replyAtIsland(b,'triangle-back').status,'island-triangle-indexed');
  eq(view(p,b).story.ownWork,'island-reply');
  eq(p.readReplyAtHeadland(a).status,'checked-own-modern-reply');
  ok(view(p,a).story.contributed && view(p,b).story.contributed);
  eq(p.readOriginal(a,'outbound').status,'read-authored-original');
  toIsland(p,a);
  eq(p.readOriginal(a,'island').status,'read-authored-original');
  eq(p.readOriginal(b,'outbound'),deny('out-of-reach'));
  eq(p.readOriginal(b,'island').status,'read-authored-original');
  toHead(p,a);post(p,a);const aProof=log(p,a);
  toHead(p,b);post(p,b);
  eq(p.fileLog(b,'reply-window-denied'),deny('need-both-own-originals'));
  head(p,b);eq(p.readOriginal(b,'outbound').status,'read-authored-original');
  post(p,b);const bProof=log(p,b);
  ok(aProof.record!==bProof.record);
  eq(p.readOwnLog(a,bProof.record),deny('stale-beacon-log'));
  prepare(p,c,'pouch');
  head(p,c);
  eq(p.readOriginal(c,'outbound'),deny('need-own-modern-work'));
  eq(view(p,c).story.ownDials,null);
  ok(!view(p,c).story.contributed);
});

test('FND786-4 actual dry desk abort resets only local dials and offers a solo fallback without borrowing a partner',()=>{
  const {p,a,b,c}=room();
  prepare(p,a,'dials');prepare(p,b,'dials');
  eq(p.optIn(a,true).status,'opted-in');eq(p.optIn(b,true).status,'opted-in');
  eq(p.start(a,'pair').status,'own-work-ready');
  head(p,a);eq(p.send(a,'ring-out').status,'headland-ring-indexed');
  eq(p.cancelAtPost(a),deny('out-of-reach'));
  eq(p.cancelAtPost(c),deny('no-unconfirmed-work'));
  eq(p.cancelAtPost(b).status,'returned-to-safe-post');
  eq(view(p,a).story.ownDials,null);ok(view(p,a).story.contributed && !view(p,b).story.opted);
  eq(view(p,a).story.ownWork,null);
  post(p,a);eq(p.start(a,'solo').status,'own-work-ready');
  eq(view(p,a).story.ownDials,{head:0,island:0});
  // Both return reads are still physically required; no fabricated external reply.
  head(p,a);eq(p.send(a,'ring-out').status,'headland-ring-indexed');
  toIsland(p,a);eq(p.receiveAtIsland(a).status,'island-read-actual-ring-index');
  eq(p.replyAtIsland(a,'triangle-back').status,'island-triangle-indexed');
  toHead(p,a);eq(p.readReplyAtHeadland(a).status,'checked-own-modern-reply');
  post(p,a);
  eq(p.cancelAtPost(a),deny('no-unconfirmed-work'));
  eq(p.fileLog(a,'reply-window-denied'),deny('need-both-own-originals'));
  ok(!view(p,b).story.contributed);
  eq(p.accept(b,'pouch').status,'accepted');
  eq(p.start(b,'solo').status,'own-work-ready');
  eq(view(p,b).story.ownDials,{head:0,island:0});
  eq(view(p,a).story.ownDials,{head:3,island:2});
  const freshPersonal=room().p;
  eq(freshPersonal.readOriginal(a,'outbound'),deny('foreign-seat'));
});


test('FND786-5 the helper’s real own reply, read original and filed log survive sender abort and personal redo',()=>{
  const {p,a,b,c}=room();
  prepare(p,a,'dials');prepare(p,b,'dials');
  eq(p.optIn(a,true).status,'opted-in');eq(p.optIn(b,true).status,'opted-in');
  eq(p.start(a,'pair').status,'own-work-ready');
  head(p,a);eq(p.send(a,'ring-out').status,'headland-ring-indexed');
  head(p,b);toIsland(p,b);
  eq(p.receiveAtIsland(b).status,'island-read-actual-ring-index');
  eq(p.readOriginal(b,'island'),deny('need-own-modern-work'));
  eq(p.replyAtIsland(b,'triangle-back').status,'island-triangle-indexed');
  eq(p.readOriginal(b,'island').status,'read-authored-original');
  eq(view(p,b).story.ownWork,'island-reply');
  eq(view(p,a).story.ownWork,null);
  post(p,a);
  eq(p.cancelAtPost(a).status,'returned-to-safe-post');
  const before=view(p,b).story;
  ok(before.contributed&&before.islandRead&&before.ownWork==='island-reply'&&before.ownDials===null);
  eq(p.start(a,'solo').status,'own-work-ready');
  eq(view(p,a).story.ownDials,{head:0,island:0});
  eq(view(p,b).story,before);
  toHead(p,b);eq(p.readOriginal(b,'outbound').status,'read-authored-original');
  post(p,b);const doneB=log(p,b);
  eq(p.start(b,'solo'),deny('own-work-already-earned'));
  eq(p.optIn(b,true),deny('no-fresh-invitation'));
  // The sender can cancel or redo their own attempt without any write to B.
  eq(p.cancelAtPost(a).status,'returned-to-safe-post');
  eq(p.readOwnLog(b,doneB.record),doneB);
  eq(p.start(a,'solo').status,'own-work-ready');
  head(p,a);eq(p.send(a,'ring-out').status,'headland-ring-indexed');
  toIsland(p,a);eq(p.receiveAtIsland(a).status,'island-read-actual-ring-index');
  eq(p.replyAtIsland(a,'triangle-back').status,'island-triangle-indexed');
  eq(p.readOriginal(a,'island'),deny('need-own-modern-work'));
  toHead(p,a);eq(p.readReplyAtHeadland(a).status,'checked-own-modern-reply');
  eq(view(p,a).story.ownWork,'headland-return');
  eq(p.readOriginal(a,'outbound').status,'read-authored-original');
  toIsland(p,a);eq(p.readOriginal(a,'island').status,'read-authored-original');
  toHead(p,a);post(p,a);const doneA=log(p,a);
  ok(doneA.record!==doneB.record);
  eq(p.readOwnLog(b,doneB.record),doneB);
  eq(p.readOwnLog(a,doneB.record),deny('stale-beacon-log'));
  eq(p.readOwnLog(c,doneB.record),deny('stale-beacon-log'));
  const next=room(); // Exact same scope is not a recreated session or file.
  eq(next.p.readOwnLog(b,doneB.record),deny('foreign-seat'));
  eq(next.p.readOwnLog(next.b,doneB.record),deny('stale-beacon-log'));
  eq(view(next.p,next.b).story.ownWork,null);
});

report('WS-FND-786');
