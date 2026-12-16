import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { createClockworkRelayGallery, RELAY_MAP, RELAY_PADS as p, type ClockworkRelayOptions, type RelayGallerySeat } from '../server/src/sim/r2_clockwork_archive_relay_gallery.ts';
import { ARCHIVE_CONTENT, ARCHIVE_ROADS as roads, ARCHIVE_NODES as n, buildClockworkArchiveScene, type ArchiveCell } from '../server/src/world/chapters/clockwork_archive_scene.ts';

const options:ClockworkRelayOptions={mode:'in-process-clockwork-relay-gallery@1',backend:'memory',contentKey:ARCHIVE_CONTENT,
  mapVersion:RELAY_MAP,entry:'freight',authorizedActors:['solo','late']};
type Trial=ReturnType<typeof createClockworkRelayGallery>;
const deny=<R extends string>(reason:R)=>({status:'denied' as const,reason});
const back=(v:readonly ArchiveCell[])=>[...v].reverse();
function view(t:Trial,s:RelayGallerySeat) {
  const result=t.view(s);
  if(result.status!=='view'||!result.position)throw Error('Missing actual relay visitor body');
  return {...result,position:result.position};
}
function walk(t:Trial,s:RelayGallerySeat,...cells:ArchiveCell[]) {
  for(const [cx,cy] of cells) {
    const tx=cx+.5,ty=cy+.5;
    for(let i=0;i<220;i++) {
      const {x,y}=view(t,s).position;
      if(x===tx&&y===ty)break;
      const dx=Math.sign(tx-x)*Math.min(.5,Math.abs(tx-x));
      const dy=dx ? 0 : Math.sign(ty-y)*Math.min(.5,Math.abs(ty-y));
      if(t.step(s,dx,dy).status!=='moved')throw Error('Authored relay path blocked at '+x+','+y);
    }
    eq(view(t,s).position,{x:tx,y:ty,z:0});
  }
}
function approach(t:Trial,s:RelayGallerySeat,entry:ClockworkRelayOptions['entry']) {
  walk(t,s,...roads[entry],...roads.outbound.slice(1),p.throat,p.source);
}
function read(t:Trial,s:RelayGallerySeat,terminal:'north'|'south',expected:boolean) {
  walk(t,s,[56,26],p[terminal]);
  const r=t.readTerminal(s,terminal);
  if(r.status!=='local-observed-terminal')throw Error('No real signal reading: '+r.reason);
  eq(r.live,expected);
  eq(r.label,terminal==='north'?'方记端':'环记端');
  walk(t,s,[56,26]);
}
function goBack(t:Trial,s:RelayGallerySeat,at:ClockworkRelayOptions['entry']) {
  walk(t,s,p.source,p.throat,...roads.protectedReturn,...back(roads[at]));
}

test('FND791-1 real coupled rail bleeds to other endpoint, exact physical breaker splits two actual sequential outputs',()=>{
  for(const entry of ['freight','landing'] as const){
    const t=createClockworkRelayGallery({...options,entry}),s=t.seats[0]!.seat,b=t.seats[1]!.seat;
    const untouched=view(t,b);
    eq(t.start(s),deny('out-of-reach'));
    approach(t,s,entry);
    eq(t.start(s).status,'coupled-source-driven');
    eq(t.readTerminal(s,'north'),deny('out-of-reach'));
    eq(t.isolate(s),deny('wrong-stage'));
    read(t,s,'north',true);
    read(t,s,'south',true); // driven north only; bridge crosses to south
    eq(t.isolate(s),deny('out-of-reach'));
    walk(t,s,p.breaker);
    eq(t.isolate(s).status,'local-bridge-opened');
    eq(t.selectSouth(s),deny('wrong-stage'));
    read(t,s,'north',true);
    read(t,s,'south',false);
    walk(t,s,p.source);
    eq(t.selectSouth(s).status,'local-south-driven');
    read(t,s,'north',false);
    read(t,s,'south',true);
    eq(t.end(s),deny('out-of-reach'));
    walk(t,s,p.source);
    eq(t.end(s).status,'local-study-off');
    eq(t.sign(s),deny('out-of-reach'));
    goBack(t,s,entry);
    const issued=t.sign(s);
    if(issued.status!=='private-relay-rehearsal')throw Error('No private authored relay receipt');
    eq(issued.key,'clockwork-archive:isolated-relay-rehearsal');
    eq(t.read(b,issued.receipt),deny('stale-receipt'));
    eq(t.read(s,{...issued.receipt}),deny('stale-receipt'));
    const replay=t.sign(s);
    ok(replay.status==='private-relay-rehearsal'&&replay.receipt===issued.receipt);
    eq(view(t,b),untouched);
    for(const key of ['clock','reward','inventory','finale','power','commission'])ok(!Object.hasOwn(t,key));
  }
});

test('FND791-2 foyer static original remains immutable; independent retreat can abort and reset while own other visitor continues',()=>{
  const m=buildClockworkArchiveScene();
  eq(m.tiles[26*m.engineSize+46]?.obj,351);
  eq(m.tiles[n.closedDial[1]*m.engineSize+n.closedDial[0]]?.obj,351);
  const t=createClockworkRelayGallery(options),a=t.seats[0]!.seat,b=t.seats[1]!.seat;
  approach(t,a,'freight');
  approach(t,b,'freight');
  eq(t.start(a).status,'coupled-source-driven');
  eq(t.start(b).status,'coupled-source-driven');
  read(t,a,'north',true);
  read(t,a,'south',true);
  walk(t,a,p.breaker);eq(t.isolate(a).status,'local-bridge-opened');
  walk(t,a,p.throat,n.relay,p.relief);
  eq(t.abort(a).status,'local-study-aborted');
  eq(view(t,a).phase,null);
  eq(view(t,b).phase,'coupled');
  eq(t.isolate(b),deny('wrong-stage'));
  eq(t.start({...a}),deny('foreign-seat'));
  walk(t,a,n.relay,p.throat,p.source);
  eq(t.start(a).status,'coupled-source-driven');
  read(t,a,'south',true);
  eq(t.sign(a),deny('wrong-stage'));
});
report('WS-FND-791');
