import { createDawnTownPreview, type DawnTownBookmark, type DawnTownShift } from './r2_dawn_town_preview.ts';
import { createR2CreekBayCourierPreview, type R2CreekBayPreviewSeat, type R2CreekBayValveTrial } from './r2_creek_bay_preview.ts';
import { startR2CreekStoryJournal } from './r2_creek_bay_story_journal.ts';
import type { R2CreekBayCourierBacking, R2CreekBayCourierTrip } from './r2_creek_bay_courier.ts';
import { DAWN_TOWN_CONTENT, DAWN_TOWN_NODES, DAWN_TOWN_VERSION } from '../world/chapters/dawn_town_scene.ts';
import { CREEK_BAY_GRAYBOX } from '../world/chapters/creek_bay_graybox.ts';
import { CREEK_BAY_HYDRAULIC_MAP_VERSION } from '../world/chapters/creek_bay_hydraulics.ts';

export interface DawnCreekPassageOptions {
  readonly mode: 'in-process-dawn-creek@1';
  readonly backend: 'memory';
  readonly contentKey: typeof DAWN_TOWN_CONTENT;
  readonly townVersion: typeof DAWN_TOWN_VERSION;
  readonly creekVersion: typeof CREEK_BAY_HYDRAULIC_MAP_VERSION;
  readonly worldSaveId: string;
  readonly saveEpoch: string;
  readonly authorizedActors: readonly string[];
  /** Required by the underlying @2 installer. No valve controls on this port. */
  readonly hydraulicOperators: readonly string[];
}
const fields: readonly (keyof DawnCreekPassageOptions)[] = [
  'mode', 'backend', 'contentKey', 'townVersion', 'creekVersion',
  'worldSaveId', 'saveEpoch', 'authorizedActors', 'hydraulicOperators',
];
const deny = <R extends string>(reason: R) => ({ status: 'denied' as const, reason });
type Area = 'dawn-town' | 'creek-bay';
type Pending = Readonly<{
  status: 'ready';
  destination: Area;
  cancel(): { status: 'cancelled' } | ReturnType<typeof deny<'already-crossed'>>;
  cross(): { status: 'crossed'; destination: Area } | ReturnType<typeof deny<'cancelled' | 'gate-unavailable'>>;
}>;
type Body = { x: number; y: number; z: number };
function onPad(p: Body | null, x: number, y: number) {
  return p !== null && p.z === 0 && Math.abs(p.x - x - 0.5) <= 0.25 && Math.abs(p.y - y - 0.5) <= 0.25;
}

type CreekBase = Pick<ReturnType<typeof createR2CreekBayCourierPreview>, 'scope' | 'seats' | 'view' | 'move'>;
type Guard = <T>(run: () => T) => T | ReturnType<typeof deny<'stale-visit' | 'passage-pending'>>;
type ScopeForCreek = Omit<Parameters<typeof createR2CreekBayCourierPreview>[0], 'mode'>;
type Connection = R2CreekBayCourierBacking['connection'];
type Exit = () => Pending | ReturnType<typeof deny<'stale-visit' | 'bookmark-required' | 'gate-unavailable'>>;
const ownReturnBoard = Object.freeze({status:'at-own-return-board' as const});
const ownReturnConfirmed = Object.freeze({status:'return-confirmed' as const});
type ReturnBoardCheck = typeof ownReturnBoard |
  ReturnType<typeof deny<'physical-return-required' | 'return-board-out-of-reach'>>;
type InstallAway<A extends object,H extends object> = (scope:ScopeForCreek) => {
  creek:CreekBase;
  bind(actorId:string, seat:R2CreekBayPreviewSeat): {
    inCreek(guard:Guard, exit:Exit): A;
    inTown(guard:Guard, board:()=>ReturnBoardCheck): H;
  };
};

/**
 * Trusted installer only. Two captive, non-ticking rooms; per actor just one
 * current action port. This is NOT transferring a network session or a save.
 * The caller owns a dedicated, already staged #738 :memory: connection.
 */
export function createDawnCreekPassage(options:DawnCreekPassageOptions, memoryConnection:Connection) {
  return assembleDawnCreek(options, scope => {
    const creek = createR2CreekBayCourierPreview({ ...scope, mode:'in-process-courier-preview' },
      { connection:memoryConnection, storage:{ kind:'memory' } });
    return { creek, bind(_actorId, seat) {
      let trip:R2CreekBayCourierTrip|null = null;
      return { inTown: () => ({}), inCreek: own => ({
        acceptCourier: () => own(() => creek.acceptFixedCh01(seat,'courier')),
        collect: () => own(() => {
          const r = creek.beginCourierTrip(seat);
          if (r.status === 'denied') return r;
          trip = r.trip;
          return { status:r.status, next:r.next };
        }),
        check: () => own(() => trip ? creek.checkCourierTrip(seat,trip) : deny('missing-trip')),
        receive: () => own(() => trip ? creek.receiveCourierTrip(seat,trip) : deny('missing-trip')),
        cancelTrip: () => own(() => trip ? creek.cancelCourierTrip(seat,trip) : deny('missing-trip')),
        receipts: () => own(() => creek.readCourierReceipts(seat)),
      }) };
    } };
  });
}

function assembleDawnCreek<A extends object,H extends object>(options:DawnCreekPassageOptions, install:InstallAway<A,H>) {
  if (!options || typeof options !== 'object' || Reflect.ownKeys(options).length !== fields.length ||
      fields.some(k => !Object.hasOwn(options, k))) throw new Error('Explicit Dawn/Creek scope required');
  const { mode, backend, contentKey, townVersion, creekVersion, worldSaveId, saveEpoch, authorizedActors, hydraulicOperators } = options;
  if (mode !== 'in-process-dawn-creek@1' || backend !== 'memory' ||
      contentKey !== DAWN_TOWN_CONTENT || contentKey !== CREEK_BAY_GRAYBOX.contentKey ||
      townVersion !== DAWN_TOWN_VERSION || creekVersion !== CREEK_BAY_HYDRAULIC_MAP_VERSION ||
      !Array.isArray(authorizedActors) || !Array.isArray(hydraulicOperators)) {
    throw new Error('Incompatible Dawn/Creek passage');
  }
  const actors: string[] = Array.from(authorizedActors);
  const shared = { backend, contentKey, worldSaveId, saveEpoch, authorizedActors: actors };
  const town = createDawnTownPreview({ ...shared, mode: 'in-process-dawn-town', mapVersion: townVersion });
  const { creek, bind:bindAway } = install({
    ...shared, mapVersion:creekVersion, hydraulicOperators:Array.from(hydraulicOperators),
  });

  // The outer edge of A's dry apron, not the board itself. R00 joins
  // W0 (the external threshold) to W (the safe interior arrival landmark).
  const [ax, ay] = DAWN_TOWN_NODES.gate;
  const w0 = CREEK_BAY_GRAYBOX.nodes.find(n => n.domain === 'public' && n.id === 'west-boundary');
  const w = CREEK_BAY_GRAYBOX.nodes.find(n => n.domain === 'public' && n.id === 'west-entry');
  if (!w0 || !w || w0.at[0] !== 0 || w0.at[1] !== 34 || w.at[0] !== 6 || w.at[1] !== 34 ||
      CREEK_BAY_GRAYBOX.entry !== w.id || !CREEK_BAY_GRAYBOX.edges.some(e => e.id === 'R00' &&
        e.kind === 'road' && !e.closable && e.from === w0.id && e.to === w.id && e.steps === 6 && !e.via.length)) {
    throw new Error('Missing authored west entrance');
  }
  const [wx, wy] = w0.at;
  function bind(actorId: string) {
    const home = town.seats.find(row => row.actor === actorId);
    const away = creek.seats.find(row => row.actorId === actorId);
    if (!home || !away) throw new Error('Unpaired passage member');
    const a = home.seat, b = away.seat;

    // @2 spawns at W (or one cell east). Park the dormant body at W0 using
    // collision, before issuing any port. No acceptance, route or credit.
    const spawn = creek.view(b);
    if (spawn.status !== 'view' || spawn.actorId !== actorId || spawn.position.z !== 0 ||
        spawn.position.y !== wy + 0.5 || ![6.5, 7.5].includes(spawn.position.x)) {
      throw new Error('Unexpected west arrival position');
    }
    const steps = (spawn.position.x - wx - 0.5) * 4;
    for (let i = 0; i < steps; i++) {
      const r = creek.move(b, -0.25, 0);
      if (r.status !== 'moved' || r.position.x !== spawn.position.x - (i + 1) / 4 ||
          r.position.y !== wy + 0.5 || r.position.z !== 0) throw new Error('West road obstructed');
    }

    let bookmark: DawnTownBookmark | null = null;
    let shift: DawnTownShift | null = null;
    const chapters = bindAway(actorId,b);
    let returnedFromCreek = false;
    let pending: Pending | null = null;
    let revision = 0;
    function gatesReady() {
      const t = town.view(a), c = creek.view(b);
      return !!bookmark && town.readPersonalBookmark(a, bookmark).status === 'personal-bookmark' &&
        t.status === 'view' && onPad(t.position, ax - 2, ay) &&
        c.status === 'view' && c.actorId === actorId && onPad(c.position, wx, wy);
    }
    function prepare(visit: number, destination: Area) {
      if (revision !== visit) return deny('stale-visit');
      if (pending) return pending;
      if (!bookmark) return deny('bookmark-required');
      if (!gatesReady()) return deny('gate-unavailable');
      let state: 'ready' | 'cancelled' | 'crossed' = 'ready';
      const receipt = Object.freeze({ status: 'crossed' as const, destination });
      const ticket: Pending = Object.freeze({
        status: 'ready' as const, destination,
        cancel() {
          if (state === 'crossed') return deny('already-crossed');
          if (state === 'ready') {
            state = 'cancelled';
            pending = null;
          }
          return { status: 'cancelled' as const };
        },
        cross() {
          // Replaying an old success only reads its result. It cannot
          // flip a later visit back, release a later lock or grant a port.
          if (state === 'crossed') return receipt;
          if (state === 'cancelled') return deny('cancelled');
          if (!gatesReady()) return deny('gate-unavailable');
          state = 'crossed';
          pending = null;
          revision++;
          if (destination === 'dawn-town') returnedFromCreek = true;
          current = destination === 'creek-bay' ? creekVisit(revision) : townVisit(revision);
          return receipt;
        },
      });
      pending = ticket;
      return ticket;
    }
    function guard<T>(visit: number, action: () => T) {
      if (revision !== visit) return deny('stale-visit');
      if (pending) return deny('passage-pending');
      return action();
    }
    function checkReturnBoard():ReturnBoardCheck {
      if (!returnedFromCreek || !bookmark) return deny('physical-return-required');
      const current = town.view(a);
      // The arrival pad is two cells west. Standing there after crossing
      // is not the same as visiting the physical board at the A approach.
      if (current.status !== 'view' || !onPad(current.position, ax, ay)) return deny('return-board-out-of-reach');
      const board = town.signPersonalBookmark(a);
      return board.status === 'personal-bookmark' && board.bookmark === bookmark
        ? ownReturnBoard : deny('return-board-out-of-reach');
    }
    function townVisit(visit: number) {
      return Object.freeze({
        area: 'dawn-town' as const,
        view: () => guard(visit, () => town.view(a)),
        move: (dx: number, dy: number) => guard(visit, () => town.move(a, dx, dy)),
        readBucket: () => guard(visit, () => town.readEmptyFountain(a)),
        chooseShift: (route: 'workshop' | 'postal') => guard(visit, () => town.chooseFirstShift(a, route)),
        takeShift: () => guard(visit, () => {
          const r = town.takeShift(a);
          if (r.status === 'denied') return r;
          shift = r.shift;
          return { status: r.status, route: r.route };
        }),
        operateLever: (op: 'set-stop' | 'press') => guard(visit, () =>
          shift ? town.operateWorkshopLever(a, shift, op) : deny('missing-shift')),
        finishShift: () => guard(visit, () => shift ? town.finishShift(a, shift) : deny('missing-shift')),
        returnShift: () => guard(visit, () => shift ? town.returnUncheckedShift(a, shift) : deny('missing-shift')),
        verifyLamp: () => guard(visit, () => town.verifyReturnLamp(a)),
        sign: () => guard(visit, () => {
          const r = town.signPersonalBookmark(a);
          if (r.status === 'denied') return r;
          bookmark = r.bookmark;
          return { status: r.status };
        }),
        prepare: () => prepare(visit, 'creek-bay'),
        ...chapters.inTown(run => guard(visit, run), checkReturnBoard),
      });
    }
    function creekVisit(visit: number) {
      const exit = () => prepare(visit, 'dawn-town');
      return Object.freeze({
        area: 'creek-bay' as const,
        view: () => guard(visit, () => creek.view(b)),
        move: (dx: number, dy: number) => guard(visit, () => creek.move(b, dx, dy)),
        prepare: exit,
        ...chapters.inCreek(run => guard(visit, run), exit),
      });
    }
    let current: ReturnType<typeof townVisit> | ReturnType<typeof creekVisit> = townVisit(revision);
    return Object.freeze({ actorId, current: () => current });
  }
  // Installer roster only. Dispatch exactly one bound current() per member;
  // never forward the roster, connection or either room to a client.
  return Object.freeze(actors.map(bind));
}


export interface DawnCreekJournalPassageOptions {
  readonly mode:'in-process-dawn-creek-journal-passage@1';
  readonly passage:DawnCreekPassageOptions;
  readonly exactDisposablePath:string;
  readonly waterPublishers:readonly string[];
}
type JournalHost = Parameters<Parameters<typeof startR2CreekStoryJournal>[3]>[0];
type JournalPort = ReturnType<typeof startR2CreekStoryJournal>[number]['port'];
type StoryResult = ReturnType<JournalPort['accept' | 'pickup' | 'recordWork' | 'witness']>;
function ownStage(r:StoryResult) {
  if(r.status==='denied')return r;
  return Object.freeze({ status:r.status, stage:r.receipt.stage, workMode:r.receipt.workMode });
}

type HeldWater = { trial:R2CreekBayValveTrial|null };
function ownWater(host:JournalHost, seat:R2CreekBayPreviewSeat, guard:Guard, held:HeldWater) {
  function use<T extends {status:string;reason?:string}>(work:(trial:R2CreekBayValveTrial)=>T) {
    return guard(() => {
      if(!held.trial)return deny('missing-own-valve-trial');
      const outcome=work(held.trial);
      // Only the genuine #752 port can say this held trial no longer
      // exists. Do not persist a valve rehearsal or clear it on speculation.
      if(outcome.status==='denied'&&outcome.reason==='STALE_VALVE_TRIAL')held.trial=null;
      return outcome;
    });
  }
  return Object.freeze({
    begin() {
      return guard(() => {
        const r=host.preview.beginValveTrial(seat,'courier');
        if(r.status!=='started')return r;
        held.trial=r.handle;
        return Object.freeze({status:'started' as const});
      });
    },
    step() {
      return use(held => {
        const r=host.preview.stepValveTrial(seat,held);
        return r.status==='trial' ? Object.freeze({status:r.status}) : r;
      });
    },
    openTail() {
      return use(held => {
        const r=host.preview.openValveTail(seat,held);
        return r.status==='trial' ? Object.freeze({status:r.status}) : r;
      });
    },
    installMinimum() {
      return use(held => {
        const standing=host.preview.view(seat);
        if(standing.status!=='view')return standing;
        const rev=standing.public.publicRev;
        const r=host.commissioner.issue(seat,held,rev);
        if(r.status!=='hydraulic-ready')return r;
        const water=host.commissioner.commission(seat,r.handoff,rev);
        if(water.status!=='commissioned' && water.status!=='replayed')return water;
        return Object.freeze({status:water.status,publicRev:water.currentPublicRev,
          observedFrames:Object.freeze(r.stableSamples.map(s=>s.frame))});
      });
    },
  });
}

type OperatorControls=ReturnType<typeof ownWater>;
type Operator = Readonly<{ actorId:string; port:{
  readonly [K in keyof OperatorControls]: (...extra:never[]) => ReturnType<OperatorControls[keyof OperatorControls]> |
    ReturnType<typeof deny<'unexpected-journal-passage-input' | 'operator-not-in-creek'>>;
} }>;
const badInput = Object.freeze(deny('unexpected-journal-passage-input'));

/** Actual Dawn visit followed by the very same #752 Creek actor whose work is
 * recorded by #760/#804. Only the trusted installer callback receives
 * operator ports. The ordinary return carries seats, not valve authorities.
 * Volatile water, memory custody and archive do not share one transaction.
 * Reopening the archive does not recreate a visit, body or water. */
export function createDawnCreekJournalPassage(o:DawnCreekJournalPassageOptions, memory:Connection, archive:Connection,
  installOperators:(ops:readonly Operator[])=>void) {
  const keys=['mode','passage','exactDisposablePath','waterPublishers'];
  if(!o||typeof o!=='object'||Reflect.ownKeys(o).length!==keys.length||!keys.every(k=>Object.hasOwn(o,k))||
    o.mode!=='in-process-dawn-creek-journal-passage@1'||!Array.isArray(o.waterPublishers)||typeof installOperators!=='function')
    throw new Error('Explicit Dawn Creek journal passage required');
  const publishers=Object.freeze([...o.waterPublishers]);
  const controls=new Map<string,ReturnType<typeof ownWater>>();
  const seats=assembleDawnCreek(o.passage, scope => {
    const capture:{host?:JournalHost}={};
    const journal=startR2CreekStoryJournal({
      mode:'in-process-creek-story-journal@1', exactDisposablePath:o.exactDisposablePath,
      story:{ ...scope, mode:'in-process-courier-story-preview', waterPublishers:publishers },
    },archive,memory,h=>{capture.host=h;});
    const host=capture.host;
    if(!host||host.preview.scope.worldSaveId!==scope.worldSaveId||host.preview.scope.saveEpoch!==scope.saveEpoch||
      host.preview.scope.contentKey!==scope.contentKey||host.preview.scope.mapVersion!==scope.mapVersion||
      journal.length!==scope.authorizedActors.length)throw new Error('Unpaired Creek journal and crossing scope');
    return { creek:host.preview, bind(actorId,seat) {
      const kept=journal.find(r=>r.actorId===actorId);
      const bound=host.preview.seats.find(r=>r.seat===seat);
      if(!kept || bound?.actorId!==actorId)throw new Error('Expected own authored Creek custody and journal seat');
      const p=kept.port, water:HeldWater={trial:null};
      return {
        inTown:(own,board)=>({
          reportCourierReturn(...extra:never[]) {
            return own(()=>{
              if (extra.length) return badInput;
              const visited = board();
              if (visited.status === 'denied') return visited;
              // Read only the already paired member's durable evidence after
              // qualifying the real current Dawn body. No new receipt, reward,
              // public transition, branch unlock or persistence of the return.
              const history = p.readOwn();
              if (history.status === 'denied') return history;
              return history.milestones.at(-1)?.stage === 'witnessed'
                ? ownReturnConfirmed : deny('own-witness-required');
            });
          },
        }),
        inCreek:(own,exit) => {
          if(publishers.includes(actorId))controls.set(actorId,ownWater(host,seat,own,water));
          const action=<R>(run:()=>R) => (...extra:never[])=>own(()=>extra.length ? badInput : run());
          return {
            view:action(()=>{
              const r=host.preview.view(seat);
              if(r.status!=='view')return r;
              return Object.freeze({status:r.status,position:Object.freeze({...r.position}),
                minimumSupply:r.public.minimumSupply,publicRev:r.public.publicRev});
            }),
            move(dx:number,dy:number,...extra:never[]) {
              return own(()=>extra.length ? badInput : host.preview.move(seat,dx,dy));
            },
            prepare(...extra:never[]) { return extra.length ? badInput : exit(); },
            acceptCourier:action(()=>ownStage(p.accept())),
            collect:action(()=>ownStage(p.pickup())),
            check:action(p.check), receive:action(p.receive), cancelTrip:action(p.cancel),
            recordWork:action(()=>ownStage(p.recordWork())),
            witness:action(()=>ownStage(p.witness())),
            readOwnMilestones:action(()=>{
              const known=p.readOwn();
              if(known.status!=='owned-milestones')return known;
              return Object.freeze({ status:'own-milestones' as const, milestones:Object.freeze(known.milestones.map(
                ({stage,route,workMode})=>Object.freeze({stage,route,workMode}))) });
            }),
          };
        },
      };
    } };
  });
  const operators=Object.freeze(publishers.map(actorId=>{
    const invoke=(op:keyof ReturnType<typeof ownWater>) => (...extra:never[]) =>
      extra.length ? badInput : (controls.get(actorId)?.[op]()??deny('operator-not-in-creek'));
    return Object.freeze({actorId,port:Object.freeze({
      begin:invoke('begin'), step:invoke('step'),openTail:invoke('openTail'),installMinimum:invoke('installMinimum'),
    })});
  }));
  installOperators(operators);
  return Object.freeze({seats});
}
