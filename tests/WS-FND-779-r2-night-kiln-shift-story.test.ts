import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { createNightKilnShiftStory, type NightKilnShiftSeat, type NightKilnShiftStoryOptions } from '../server/src/sim/r2_night_kiln_shift_story.ts';
import { buildNightKilnScene, KILN_ARCHIVE_RECORDS, KILN_NODES as n, KILN_ROADS as road, type KilnCell } from '../server/src/world/chapters/night_kiln_scene.ts';
import {
  buildNightKilnShiftStoryScene, KILN_SHIFT_CRATES, KILN_SHIFT_CRATE, KILN_SHIFT_RELAY, KILN_SHIFT_STORY_KEY,
} from '../server/src/world/chapters/night_kiln_shift_story_scene.ts';

const opts: NightKilnShiftStoryOptions = {
  mode: 'in-process-night-kiln-shift-story', backend: 'memory', contentKey: 'storybook-r2-preview@1',
  mapVersion: 'night-kiln-shift-story@1', worldSaveId: 'r2-night-shift-779', saveEpoch: 'e1',
  authorizedActors: ['ash','reed','visitor'], invitedPair: ['ash','reed'],
};
type Story = ReturnType<typeof createNightKilnShiftStory>;
type Seat = NightKilnShiftSeat;
const deny = <R extends string>(reason: R) => ({status:'denied' as const,reason});
const back = (p: readonly KilnCell[]) => [...p].reverse();
const originalPad = [68,23] as const, copyPad = [70,23] as const;
function room() {
  const p = createNightKilnShiftStory(opts), [a,b,c] = p.seats.map(v=>v.seat);
  return {p,a,b,c};
}
function view(p: Story, s: Seat) {
  const v = p.view(s);
  if (v.status !== 'view' || !v.position) throw new Error('No private physical body');
  return v;
}
function walk(p: Story, s: Seat, ...cells: KilnCell[]) {
  let { x,y } = view(p,s).position!;
  for (const [cx,cy] of cells) {
    const tx = cx+.5, ty=cy+.5;
    for (let budget=400;x!==tx||y!==ty;) {
      if (!budget--) throw new Error('Actual waypoint not reached');
      const dx=Math.sign(tx-x)*Math.min(.25,Math.abs(tx-x));
      const dy=dx===0?Math.sign(ty-y)*Math.min(.25,Math.abs(ty-y)):0;
      const r=p.move(s,dx,dy);
      if (r.status!=='moved') throw new Error('Physical path blocked at '+x+','+y);
      ({x,y}=r.position);
    }
  }
}
function toMarket(p: Story,s: Seat) { walk(p,s,...road.creek); }
function preparation(p: Story,s: Seat,route: 'rack'|'east') {
  toMarket(p,s);
  const a = p.accept(s,route);
  if (a.status!=='accepted') throw new Error('Could not personally accept the authored dispatch');
  ok(a.notice.by.includes('蘑宝') && a.next.length>1);
  walk(p,s,...road.fork);
  eq(p.inspect(s,'dark-socket').status,'saw-empty-socket');
  walk(p,s,...road.retreat);
  eq(p.inspect(s,'well-signs').status,'saw-return-markers');
  walk(p,s,...road.returnHigh);
}
function checkedWest(p: Story,s: Seat) {
  walk(p,s,...road.fork,...road.west);
  eq(p.markCrate(s),{status:'checked-empty-crate',mark:'西站过箱'});
}
function fromForkToEast(p: Story,s: Seat) { walk(p,s,n.fork,...road.protectedEast); }
function backToWell(p: Story,s: Seat) {
  walk(p,s,...back(road.protectedEast),...road.retreat);
}
function readPair(p: Story,s: Seat) {
  walk(p,s,...road.archive,originalPad);
  eq(p.readArchive(s,'manual').status,'read-physical-original');
  walk(p,s,copyPad);
  eq(p.readArchive(s,'handoff').status,'read-physical-original');
}
function file(p: Story,s: Seat) {
  const r=p.fileStory(s,'confirm-return-first');
  if (r.status!=='filed-own-shift-story') throw new Error('No actual personal signed story');
  eq(r.key,KILN_SHIFT_STORY_KEY);
  ok(r.note.line.includes('不是一起'));
  return r;
}

test('FND779-1 three actual off-road stock boxes on a distinct dry map; input positions and outsider seats cannot affect chapter',()=>{
  const old=buildNightKilnScene(), story=buildNightKilnShiftStoryScene();
  const changed=story.tiles.flatMap((t,i)=>t.obj!==old.tiles[i]!.obj?[[i%story.engineSize,Math.floor(i/story.engineSize),t.obj]]:[]);
  const stock=KILN_SHIFT_CRATES.stock.map(([x,y])=>[x,y,KILN_SHIFT_CRATE]).sort((a,b)=>a[1]!-b[1]!||a[0]!-b[0]!);
  eq(changed,stock);
  for (const point of [...KILN_SHIFT_CRATES.rack,...KILN_SHIFT_CRATES.east]) eq(story.tiles[point[1]*story.engineSize+point[0]]!.obj,0);
  const {p,a,b,c}=room();
  eq(p.notice(a),deny('out-of-reach'));
  eq(p.accept(a,'east'),deny('out-of-reach'));
  eq(p.move(a,4,0),deny('invalid-probe'));
  eq(p.accept({...a},'east'),deny('foreign-seat'));
  eq(createNightKilnShiftStory({...opts,saveEpoch:'e2'}).takeCrate(b,'solo'),deny('foreign-seat'));
  for (const patch of [{mode:'in-process-night-kiln'}, {mapVersion:'night-kiln-shift-manual@1'}, {backend:'file'},
    {invitedPair:['ash','ash']}, {invitedPair:['ash','unknown']}, {position:[25,28]}, {authorizedActors:['ash','ash']}]) {
    let threw=false;
    try { createNightKilnShiftStory({...opts,...patch} as NightKilnShiftStoryOptions); } catch { threw=true; }
    ok(threw,'Accepted wrong scope '+JSON.stringify(patch));
  }
  ok(view(p,c).story.stockPresent && view(p,c).story.stage==='notice');
  for (const k of ['award','world','clock','rail','lighting','advanceTick','publicRev','npc']) ok(!Object.hasOwn(p,k));
});

test('FND779-2 a solo rack shift makes real kit marks, changes crate custody on dry pads and reads both source originals',()=>{
  const {p,a,b}=room();
  toMarket(p,a);
  const notice=p.notice(a);
  if (notice.status!=='posted-story') throw new Error('Missing posted bulletin');
  eq(notice.by,'萤叔的值班簿');
  eq(p.accept(a,'rack').status,'accepted');
  eq(p.takeCrate(a,'solo'),deny('not-prepared'));
  eq(p.accept(a,'east'),deny('route-already-chosen'));
  walk(p,a,...road.fork);
  eq(p.inspect(a,'dark-socket').status,'saw-empty-socket');
  walk(p,a,...road.retreat);
  eq(p.inspect(a,'well-signs').status,'saw-return-markers');
  walk(p,a,...road.returnHigh);
  eq(p.takeCrate(a,'solo').status,'carrying-empty-crate');
  ok(view(p,a).story.carries && !view(p,a).story.stockPresent && view(p,b).story.stockPresent);
  eq(p.markCrate(a),deny('out-of-reach'));
  walk(p,a,...road.fork,...road.retreat);
  eq(p.deliver(a),deny('need-checked-route'));
  eq(p.confirmSafeReturn(a),deny('need-own-safe-work'));
  walk(p,a,...back(road.retreat));
  eq(p.markCrate(a),{status:'checked-empty-crate',mark:'右缺口'});
  walk(p,a,...road.retreat);
  eq(p.deliver(a),{status:'placed-real-crate',route:'rack'});
  ok(view(p,a).story.cratePlaced && !view(p,a).story.carries && !view(p,a).story.stockPresent);
  eq(p.confirmSafeReturn(a).status,'confirmed-own-return');
  walk(p,a,...road.archive,copyPad);
  eq(p.readArchive(a,'manual'),deny('out-of-reach'));
  eq(p.readArchive(a,'handoff'),deny('need-original'));
  walk(p,a,originalPad);
  const original=p.readArchive(a,'manual');
  if (original.status!=='read-physical-original') throw new Error('No author text');
  eq(original.record,KILN_ARCHIVE_RECORDS.manual);
  Object.assign(original.record,{version:'forged'});
  walk(p,a,copyPad);
  const other=p.readArchive(a,'handoff');
  if (other.status!=='read-physical-original') throw new Error('No local paired original');
  eq(other.record,KILN_ARCHIVE_RECORDS.handoff);
  eq(p.fileStory(a,'ring-together'),deny('read-the-previous-shift'));
  const r=file(p,a);
  eq(file(p,a).record,r.record);
  eq(p.readOwnStory(a,{...r.record}),deny('stale-story-record'));
  eq(p.readOwnStory(b,r.record),deny('stale-story-record'));
  walk(p,a,n.archive,...back(road.archive),...road.returnHigh,...back(road.creek));
  eq(p.readOwnStory(a,r.record),r);
  eq(view(p,b).story.stage,'notice');
});

test('FND779-3 real two-position opt-in and handoff; only workers can each read and file a distinct story',()=>{
  const {p,a,b,c}=room();
  preparation(p,a,'east');
  eq(p.optRelay(a,true).status,'relay-opted-in');
  eq(p.takeCrate(a,'pair'),deny('relay-not-ready'));
  preparation(p,b,'east');
  eq(p.optRelay(b,true).status,'relay-opted-in');
  eq(p.takeCrate(a,'pair').status,'carrying-empty-crate');
  ok(view(p,a).story.carries && !view(p,b).story.carries && view(p,b).story.stockPresent);
  eq(view(p,c).story.stage,'notice');
  eq(p.takeCrate(b,'solo'),deny('not-prepared'));
  checkedWest(p,a);
  walk(p,a,...back(road.west));
  walk(p,b,...road.fork,KILN_SHIFT_RELAY.to);
  eq(p.passCrate(a),deny('relay-not-ready'));
  eq(p.readyRelay(b).status,'ready-to-take-box');
  walk(p,b,[44,31],KILN_SHIFT_RELAY.to);
  eq(p.passCrate(a),deny('relay-not-ready'));
  eq(p.readyRelay(b).status,'ready-to-take-box');
  eq(p.passCrate(a),{status:'box-handed-to-relay'});
  ok(view(p,a).story.participated && !view(p,a).story.carries && view(p,b).story.carries);
  eq(p.passCrate(a),deny('relay-not-ready'));
  walk(p,a,...road.retreat);
  eq(p.confirmSafeReturn(a),deny('need-own-safe-work'));
  fromForkToEast(p,b);
  eq(p.deliver(b),{status:'placed-real-crate',route:'east'});
  eq(p.confirmSafeReturn(a).status,'confirmed-own-return');
  ok(view(p,b).story.participated);
  eq(p.confirmSafeReturn(b),deny('out-of-reach'));
  eq(p.fileStory(b,'confirm-return-first'),deny('need-own-archive-pair'));
  readPair(p,a);
  const noteA=file(p,a);
  backToWell(p,b);eq(p.confirmSafeReturn(b).status,'confirmed-own-return');
  readPair(p,b);
  const noteB=file(p,b);
  ok(noteA.record!==noteB.record);
  eq(p.readOwnStory(a,noteB.record),deny('stale-story-record'));
  toMarket(p,c); walk(p,c,...road.fork,...road.retreat,...road.archive,copyPad);
  eq(p.readArchive(c,'handoff'),deny('need-own-safe-return'));
  eq(p.fileStory(c,'confirm-return-first'),deny('need-own-archive-pair'));
  eq(view(p,c).story.stage,'notice');
  ok(view(p,c).story.stockPresent && !view(p,c).story.participated);
});

test('FND779-4 retreat with the actual crate, recover the same slot, and a solo east shift will not put a box under a bystander',()=>{
  const {p,a,b}=room();
  preparation(p,a,'east');
  eq(p.takeCrate(a,'solo').status,'carrying-empty-crate');
  checkedWest(p,a);
  eq(p.returnToStock(a),deny('out-of-reach'));
  walk(p,a,...back(road.west),...road.retreat,...road.returnHigh);
  eq(p.returnToStock(a).status,'returned-to-real-stock');
  ok(view(p,a).story.stockPresent && !view(p,a).story.carries && view(p,a).story.dark);
  eq(p.takeCrate(a,'solo').status,'carrying-empty-crate');
  eq(p.takeCrate(a,'solo'),deny('not-prepared'));
  checkedWest(p,a);
  walk(p,a,...back(road.west));
  fromForkToEast(p,a);
  walk(p,b,...road.creek,...road.fork,...road.protectedEast,[73,41],[73,40]);
  eq(p.deliver(a),deny('box-unavailable'));
  ok(view(p,a).story.carries && !view(p,b).story.participated);
  walk(p,b,[73,41],n.east);
  eq(p.deliver(a).status,'placed-real-crate');
  // The placed #513 is a real collision object, not a success flag.
  walk(p,b,[73,41]);
  for(let i=0;i<5;i++) p.move(b,0,-.25);
  ok(Math.floor(view(p,b).position!.y)!==40);
  backToWell(p,a);eq(p.confirmSafeReturn(a).status,'confirmed-own-return');
  readPair(p,a); file(p,a);
});

test('FND779-5 invited helper can leave at a safe position before handoff without undoing the carrier’s solo path',()=>{
  const {p,a,b}=room();
  preparation(p,a,'east'); preparation(p,b,'east');
  eq(p.optRelay(a,true).status,'relay-opted-in');
  eq(p.optRelay(b,true).status,'relay-opted-in');
  eq(p.takeCrate(a,'pair').status,'carrying-empty-crate');
  checkedWest(p,a);
  eq(p.leaveRelay(b).status,'relay-left-safely');
  eq(view(p,b).story.stage,'pick-up');
  ok(!view(p,b).story.consent && view(p,b).story.stockPresent);
  eq(view(p,a).story.job,'solo');
  walk(p,a,...back(road.west));fromForkToEast(p,a);
  eq(p.deliver(a).status,'placed-real-crate');
  eq(view(p,b).story.stage,'pick-up');
  eq(p.confirmSafeReturn(b),deny('need-own-safe-work'));
  backToWell(p,a);eq(p.confirmSafeReturn(a).status,'confirmed-own-return');
  readPair(p,a);file(p,a);
});

report('WS-FND-779');
