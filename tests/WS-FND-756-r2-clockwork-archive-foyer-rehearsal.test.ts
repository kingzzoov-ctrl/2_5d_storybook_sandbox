import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { createClockworkArchivePreview, type ArchiveSeat, type ClockworkArchivePreviewOptions } from '../server/src/sim/r2_clockwork_archive_preview.ts';
import { ARCHIVE_CONTENT, ARCHIVE_MAP, ARCHIVE_NODES as n, ARCHIVE_ROADS as roads, ARCHIVE_SCREEN,
  ARCHIVE_SITES, buildClockworkArchiveScene, type ArchiveCell } from '../server/src/world/chapters/clockwork_archive_scene.ts';

const options: ClockworkArchivePreviewOptions = {
  mode: 'in-process-clockwork-archive', backend: 'memory', contentKey: ARCHIVE_CONTENT, mapVersion: ARCHIVE_MAP,
  entry: 'freight', worldSaveId: 'archive-study', saveEpoch: 'epoch-1', authorizedActors: ['solo'],
};
type Preview = ReturnType<typeof createClockworkArchivePreview>;
const deny = <R extends string>(reason: R): { status: 'denied'; reason: R } => ({ status: 'denied', reason });
function walk(p: Preview, seat: ArchiveSeat, ...path: ArchiveCell[]) {
  const view = p.view(seat);
  if (view.status !== 'view' || !view.position) throw new Error('No body at route start');
  let { x,y } = view.position;
  for (const [xx,yy] of path) {
    const tx=xx+0.5, ty=yy+0.5;
    let budget=220;
    while (x!==tx || y!==ty) {
      if (!budget--) throw new Error('Protected path exhausted movement budget');
      const dx=Math.sign(tx-x)*Math.min(0.25,Math.abs(tx-x));
      const dy=dx ? 0 : Math.sign(ty-y)*Math.min(0.25,Math.abs(ty-y));
      const step=p.move(seat,dx,dy);
      if (step.status!=='moved' || !step.position) throw new Error('Protected path obstructed at '+x+','+y);
      ({x,y}=step.position);
    }
  }
}
function checkout(p: Preview, seat: ArchiveSeat) {
  const result=p.checkout(seat);
  if (result.status!=='sample-folio-checked-out') throw new Error('No scoped sample folio');
  return result.kit;
}

test('FND756-1 both solo entries sort two local sample pages and return for only a private rehearsal', () => {
  for (const entry of ['freight','landing'] as const) {
    const p=createClockworkArchivePreview({...options,entry}), s=p.seats[0]!.seat;
    const kit=checkout(p,s);
    eq(p.signRehearsal(s,kit),deny('incomplete-practice'));
    eq(p.readSample(s,kit,'reading'),deny('out-of-reach'));
    walk(p,s,...roads[entry],...roads.outbound.slice(1,3));
    const a=p.readSample(s,kit,'roster');
    if (a.status!=='observed-public-teaching-page') throw new Error('Roster sample not present');
    eq([a.page.first,a.page.second],['square','ring']);
    walk(p,s,n.reading);
    const b=p.readSample(s,kit,'reading');
    if (b.status!=='observed-public-teaching-page') throw new Error('Public reading sample not present');
    eq([b.page.first,b.page.second],['ring','square']);
    walk(p,s,n.relay);
    eq(p.compareAtManualRelay(s,kit,'same-slot'),deny('mismatched-arrangement'));
    eq(p.compareAtManualRelay(s,kit,'offset-slot'),{status:'teaching-pattern-aligned',alignment:'offset-slot'});
    eq(p.checkReliefWalk(s,kit),deny('out-of-reach'));
    walk(p,s,n.relief);
    eq(p.checkReliefWalk(s,kit),{status:'relief-marker-checked'});
    eq(p.signRehearsal(s,kit),deny('out-of-reach'));
    walk(p,s,...roads.protectedReturn.slice(2),...roads[entry].slice(0,-1).reverse());
    const issued=p.signRehearsal(s,kit);
    if (issued.status!=='private-foyer-sorting-rehearsal') throw new Error('No rehearsal receipt');
    eq(issued.key,'clockwork-archive:foyer-sorting-rehearsal');
    eq(p.readRehearsal(s,issued.receipt),issued);
    const retry=p.signRehearsal(s,kit);
    ok(retry.status==='private-foyer-sorting-rehearsal' && retry.receipt===issued.receipt);
    eq(p.readRehearsal(s,{...issued.receipt}),deny('stale-receipt'));
    const other=createClockworkArchivePreview({...options,entry,saveEpoch:'other-epoch'});
    eq(other.readRehearsal(other.seats[0]!.seat,issued.receipt),deny('stale-receipt'));
    for (const name of ['clock','wire','inventory','npc','finale','unlock','submitAuthority']) ok(!Object.hasOwn(p,name));
  }
});

test('FND756-2 solid roster screen denies in-range visibility, then clear walk reads the same solid fixture', () => {
  const m=buildClockworkArchiveScene(), p=createClockworkArchivePreview(options), s=p.seats[0]!.seat;
  const at=([x,y]: ArchiveCell)=>m.tiles[y*m.engineSize+x]!.obj;
  eq(at(ARCHIVE_SCREEN),351);
  eq(at(ARCHIVE_SITES.roster.pos),516);
  eq(at(n.closedDial),351);
  const kit=checkout(p,s);
  walk(p,s,...roads.freight,...roads.outbound.slice(1,3),[23,14],[23,13]);
  const actual=p.view(s);
  if (actual.status!=='view' || !actual.position) throw new Error('No body behind roster screen');
  const [fx,fy]=ARCHIVE_SITES.roster.pos;
  ok(Math.hypot(actual.position.x-fx-0.5,actual.position.y-fy-0.5)<=2.35);
  eq(p.readSample(s,kit,'roster'),deny('out-of-reach'));
  walk(p,s,[23,14],n.roster);
  eq(p.readSample(s,kit,'roster').status,'observed-public-teaching-page');
});

test('FND756-3 a late seat cannot borrow an observation or finish at a desk out of order; incomplete return remains open', () => {
  const p=createClockworkArchivePreview({...options,authorizedActors:['first','late']}), a=p.seats[0]!.seat, b=p.seats[1]!.seat;
  const kit=checkout(p,a);
  eq(p.readSample(b,kit,'roster'),deny('stale-folio'));
  eq(p.readSample(a,{...kit},'roster'),deny('stale-folio'));
  walk(p,b,...roads.freight);
  walk(p,b,...roads.landing.slice(0,-1).reverse());
  walk(p,b,...roads.landing);
  walk(p,b,...roads.freight.slice(0,-1).reverse());
  const other=checkout(p,b);
  walk(p,a,...roads.freight,...roads.outbound.slice(1,3));
  eq(p.readSample(a,kit,'roster').status,'observed-public-teaching-page');
  walk(p,b,...roads.freight,[24,20],n.relief,n.relay);
  eq(p.compareAtManualRelay(b,other,'offset-slot'),deny('need-both-samples'));
  walk(p,b,n.relief);
  eq(p.checkReliefWalk(b,other),deny('need-manual-comparison'));
  walk(p,b,...roads.protectedReturn.slice(2),...roads.freight.slice(0,-1).reverse());
  eq(p.returnFolio(b,other),{status:'sample-folio-returned'});
  eq(p.signRehearsal(b,other),deny('stale-folio'));
  ok(checkout(p,b)!==other);
});

report('WS-FND-756');
