/** The small starter errand shown on the normal touch HUD. It reads the same
 * terrain, NPCs, personal quest ledger and inventory as the rest of the game;
 * it never moves the player or awards items. Directions are joystick directions. */
import type { NpcWireDef } from '../../../shared/net/delta.ts';
import { BASE_MASK, CHUNK_SIZE, ELEV_MASK, FLOOR_MASK, OBJ_MASK, unpackTile } from '../../../shared/types/tile.ts';
import { RADIUS_PLAYER } from '../../../shared/types/physics.ts';
import { blockedAt, canEnter, isFluidBase, type CellReader, type CellView } from '../../../shared/world/passable.ts';
import type { ClientChunkStore, StoredChunk } from '../net/chunk_store.ts';
import { NPC_QUEST_ACCEPTED, NPC_QUEST_COMPLETED, type NpcQuestProgress } from '../stage/npc_quest_progress.ts';
import type { MainlineHudPlan } from './mainline_hud.ts';

type Point = { x: number; y: number };
type Town = { center: number; radius: number };
// The production region raster uses cell centres; a body's raw distance
// to the town centre can cross the circle without changing its region.
const townCell = (town:Town,x:number,y:number) =>
  Math.hypot(x+.5-town.center,y+.5-town.center)<=town.radius;
type Bag = readonly { id: number; count: number }[];
type TrailChunks = Pick<ClientChunkStore, 'get' | 'terrainRevision'>;
export type TrailInput = {
  live: boolean; playerId: string | null; me: Point | null; npcs: readonly NpcWireDef[];
  ledger: NpcQuestProgress | null; bag: Bag; chunks: TrailChunks;
  /** Current native welcome with its own fresh bag and NPC frame; never from the render cache alone. */
  ownNpcWelcome?: object | null;
  /** Only true for this welcome's still-pending mainline craft step. */
  craftTool?: boolean;
  /** Existing place button's current item and cell, for the actual third step only. */
  buildWall?: { held: number; front: Point } | null;
  /** Town circle from the ordinary map, on the server's travel step only. */
  town?: Town | null;
  /** The NPC that the existing talk prompt would really select. */
  talkTarget: string | null;
};
export type TrailStep = { hud: MainlineHudPlan; gather: Point | null };
const CARPENTER = 'npc_carpenter';
const WOOD = 101;
const PICK = 203;
/* 黄铜金属锭(黄铜矿石×2 + 暖松原木×1)。指引带到背包里出现第一块为止。 */
const INGOT = 155;
const WALL = 351; // 暖松原木圆墙，配方只要一根暖松。
const AXES = [201, 202];
const BRASS = 112; // The carpenter directs players to this real pick-only meadow vein.
/** Walkable NW meadow along the starter route, NOT the ornamental trees in town.
 * Bounds delimit a search, not a promise any particular tile still has a tree. */
const NW = { left: 200, top: 183, right: 260, bottom: 215 };
const WORLD = { left: 184, top: 168, right: 300, bottom: 302 };
const W = WORLD.right - WORLD.left + 1;
const H = WORLD.bottom - WORLD.top + 1;
const MOVES = [[-1,0,'←'],[1,0,'→'],[0,-1,'↑'],[0,1,'↓']] as const;
const TALK_STAND_REACH = 1.1;
const inside = (p: Point) => p.x >= WORLD.left && p.x < WORLD.right + 1 && p.y >= WORLD.top && p.y < WORLD.bottom + 1;
const index = (x: number, y: number) => (y - WORLD.top) * W + x - WORLD.left;
const count = (bag: Bag, id: number) => bag.find(row => row.id === id)?.count ?? 0;
const step = (text: string, gather: Point | null = null, done = false): TrailStep => ({hud:{text,done},gather});
const dist = (x: number, y: number, p: Point) => Math.hypot(x - p.x, y - p.y);
/* 键是地图格方向(←→ 为 x 轴,↑↓ 为 y 轴);值是玩家该往屏幕哪边推(镜头转了 45°)。 */
const directionWord: Record<string, string> = { '←': '向右上↗', '→': '向左下↙', '↑': '向左上↖', '↓': '向右下↘' };

/* 地图斜向一格在屏幕上是正上下左右。 */
const diagonalWord: Record<string, string> = { '-1,-1': '上↑', '1,1': '下↓', '1,-1': '左←', '-1,1': '右→' };

/** Show the real facing cell without choosing the item or dispatching a placement.
 * Other bodies, permissions and any changed tiles are still checked by the server. */
function wallHint(v: TrailInput, me: Point, build: NonNullable<TrailInput['buildWall']>): TrailStep {
  const lead='主线 3/6｜';
  if (build.held!==WALL) return step(lead+'在底栏选暖松原木圆墙，没看到可翻页');
  const {x,y}=build.front, dx=x-Math.floor(me.x), dy=y-Math.floor(me.y);
  if (!Number.isInteger(x) || !Number.isInteger(y) || Math.max(Math.abs(dx),Math.abs(dy))!==1)
    return step(lead+'轻推摇杆，面朝一格空地');
  const tile=trailCells(v.chunks)(x,y);
  if (!tile) return step(lead+'面前地形还没收到，稍等');
  const dir=dx!==0 && dy!==0 ? diagonalWord[`${dx},${dy}`]!
    : directionWord[dx<0?'←':dx>0?'→':dy<0?'↑':'↓']!.slice(1);
  if (tile.obj!==0 || isFluidBase(tile.base)) return step(lead+dir+' 不是空地，转向空地');
  const nx=Math.min(Math.max(me.x,x),x+1), ny=Math.min(Math.max(me.y,y),y+1);
  if (Math.hypot(me.x-nx,me.y-ny)<RADIUS_PLAYER) return step(lead+dir+' 离身体太近，挪到脚下格中央');
  return step(lead+'目标在'+dir+'，避开人和生物再点「放置」');
}

function trailReader(wordAt: (key: string, slot: number) => number | undefined): CellReader {
  return (x,y) => {
    const cx = Math.floor(x/CHUNK_SIZE), cy = Math.floor(y/CHUNK_SIZE);
    const tile = wordAt(`${cx},${cy}`, (y-cy*CHUNK_SIZE)*CHUNK_SIZE + x-cx*CHUNK_SIZE);
    return tile === undefined ? null : unpackTile(tile);
  };
}

/** Missing tiles are not routes. The motion predictor's permissive open-cell fallback
 * is suitable for prediction, but would invent directions on a not-yet-loaded map. */
export function trailCells(chunks: Pick<ClientChunkStore, 'get'>): CellReader {
  return trailReader((key, slot) => chunks.get(key)?.tiles[slot]);
}

type TalkGoal = { npc: NpcWireDef; stands: ReadonlySet<number> };

/** Same nearest + wire-order tie as the current talk prompt, sampled from the
 * latest received NPC table, not a claim that the server still sees this pose. */
function talkGoal(npc: NpcWireDef, npcs: readonly NpcWireDef[]): TalkGoal {
  const x0 = Math.floor(npc.x), y0 = Math.floor(npc.y);
  const stands = new Set<number>();
  // Only a neighbor within twice the stand reach can beat the carpenter at
  // one of these centers. Keep wire order; an equally close earlier NPC wins.
  const contenders = npcs.filter(n => Math.abs(n.x-npc.x) <= 2*TALK_STAND_REACH &&
    Math.abs(n.y-npc.y) <= 2*TALK_STAND_REACH);
  for (let y=Math.max(WORLD.top,y0-2);y<=Math.min(WORLD.bottom,y0+2);y++) {
    for (let x=Math.max(WORLD.left,x0-2);x<=Math.min(WORLD.right,x0+2);x++) {
      const cx=x+.5, cy=y+.5;
      // This stand is already within the prompt's wider range, so anyone
      // who wins against the carpenter is also within that wider range.
      if (dist(cx,cy,npc)>TALK_STAND_REACH) continue;
      let nearest: NpcWireDef | null=null, best=Infinity;
      for (const n of contenders) {
        const d=dist(cx,cy,n);
        if (d<best) {nearest=n;best=d;}
      }
      if (nearest===npc) stands.add(index(x,y));
    }
  }
  return {npc,stands};
}

type Path = { dir: string; run: number; target: Point };
/* 两侧都过不去的一格缝,身体(半径 .35)偏离中线超过 .15 就进不去;收手晚 125 毫秒就多走半格多,
 * 人会在缝口左右来回推。有别的路时宁可多走这么多格,只有这一条路时照走。 */
const SQUEEZE_COST = 12;
/** Search near-to-far on known cardinal floor cells. No jumps or diagonal
 * corner cuts. We route to the adjacent stand, not to the centre of a solid tree.
 * A step costs 1, plus SQUEEZE_COST into a cell blocked on both sides. */
function firstLeg(from: Point, cellAt: CellReader, talk: TalkGoal | null, ore: boolean, crossing: Town | null): Path | null {
  const x0 = Math.floor(from.x), y0 = Math.floor(from.y);
  if (!inside(from) || !cellAt(x0,y0)) return null;
  const seen = new Int32Array(W*H).fill(-1), cost = new Int32Array(W*H);
  const queue: number[][] = [];
  const cells: (CellView | null | undefined)[] = new Array(W*H);
  const cell = (x:number,y:number): CellView|null => {
    if (x<WORLD.left || y<WORLD.top || x>WORLD.right || y>WORLD.bottom) return null;
    const i=index(x,y);
    return cells[i] === undefined ? (cells[i]=cellAt(x,y)) : cells[i]!;
  };
  const start = index(x0,y0);
  queue[0]=[start]; seen[start]=start;
  /* 按代价分桶、桶内先进先出:没有窄缝时访问顺序与按步数的广搜一致。 */
  for (let total=0;total<queue.length;total++) for (const i of queue[total] ?? []) {
    if (cost[i]!==total) continue;
    const x=WORLD.left+i%W, y=WORLD.top+Math.floor(i/W);
    const here=cell(x,y);
    if (!here) continue;
    let target: Point | null=null;
    if (crossing) {
      if (!townCell(crossing,x,y)) target={x,y};
    } else if (talk) {
      if (talk.stands.has(i)) target=talk.npc;
    } else {
      for (const [dx,dy] of MOVES) {
        const ex=x+dx,ey=y+dy;
        if (ex<NW.left || ex>NW.right || ey<NW.top || ey>NW.bottom) continue;
        const obj=cell(ex,ey)?.obj;
        if (obj !== undefined && (ore ? obj===BRASS : obj===WOOD)) { target={x:ex,y:ey}; break; }
      }
    }
    if (target) {
      let cur=i, dir='', run=0;
      while (cur!==start) {
        const parent=seen[cur]!, delta=cur-parent;
        const d=delta===1?'→':delta===-1?'←':delta===W?'↓':'↑';
        run=d===dir?run+1:1; dir=d; cur=parent;
      }
      return {dir,run,target};
    }
    for (const [dx,dy] of MOVES) {
      const nx=x+dx,ny=y+dy,n=cell(nx,ny);
      if (!n) continue;
      const j=index(nx,ny);
      /* 一步至少花 1:已经不比这更贵的格子,不用再查通行和两侧。 */
      if (j===start || (seen[j]!==-1 && cost[j]!<=total+1)) continue;
      if (!canEnter(here,n,0) || !canEnter(n,here,0)) continue;
      const squeezed=[1,-1].every(sign => { const side=cell(nx+sign*dy,ny+sign*dx); return !side || !canEnter(n,side,0); });
      const next=total+1+(squeezed?SQUEEZE_COST:0);
      if (seen[j]===-1 || next<cost[j]!) {seen[j]=i;cost[j]=next;(queue[next]??=[]).push(j);}
    }
  }
  return null;
}

// These are the only fields the search reads: elevation, base and floor for
// passage, object for passage and goals. Wire/meta are not path evidence.
const TRAIL_TILE_MASK = ELEV_MASK | BASE_MASK | FLOOR_MASK | OBJ_MASK;
const trailBits = (word: number | undefined) => word === undefined ? -1 : word & TRAIL_TILE_MASK;
type ChunkReads = { chunk: StoredChunk | undefined; samples: number[] };
type TrailSearch = { path: Path | null; reads: Map<string, ChunkReads>; missingGround: boolean };

function traceFirstLeg(from: Point, chunks: TrailChunks, talk: TalkGoal | null, ore: boolean, crossing: Town | null): TrailSearch {
  const reads = new Map<string, ChunkReads>();
  let missingGround = false;
  const cellAt = trailReader((key, slot) => {
    let group = reads.get(key);
    if (!group) {
      group = { chunk: chunks.get(key), samples: [] };
      reads.set(key,group);
    }
    const word = group.chunk?.tiles[slot];
    if (word === undefined) missingGround = true;
    // Include unknown neighbors. If one becomes traversable or shows a new
    // resource, the search must be allowed beyond the old frontier.
    group.samples.push(slot,trailBits(word));
    return word;
  });
  const path = firstLeg(from,cellAt,talk,ore,crossing);
  return {path,reads,missingGround};
}

function sameTrailGround(chunks: TrailChunks, reads: TrailSearch['reads']): boolean {
  for (const [key, group] of reads) {
    const chunk = chunks.get(key);
    // The store replaces an entire snapshot even at equal wire versions.
    // Only replacement needs tile checks, and only against cells BFS read.
    if (chunk === group.chunk) continue;
    for (let i=0;i<group.samples.length;i+=2) {
      if (trailBits(chunk?.tiles[group.samples[i]!]) !== group.samples[i+1]) return false;
    }
    group.chunk=chunk;
  }
  return true;
}

export function createFirstPickTrail() {
  let openBag: Bag | null=null, openLedger: NpcQuestProgress | null=null, openNpcs: readonly NpcWireDef[] | null=null;
  // The post-reward pointer runs until the first brass ingot, for a player who actually
  // saw this delivery this session; returning players keep the general mainline.
  let sawAccepted=false, forged=false;
  let deliveredOn: object | null = null, acceptedOn: object | null = null;
  let cached: { key: string; chunks: TrailChunks; revision: number; search: TrailSearch } | null = null;
  const reset = (bag: Bag, ledger: NpcQuestProgress|null, npcs: readonly NpcWireDef[]): void => {
    openBag=bag; openLedger=ledger; openNpcs=npcs; sawAccepted=false; forged=false; cached=null;
    deliveredOn=null; acceptedOn=null;
  };
  return {
    reset,
    observeTurnIn(welcome: object | null, effect: Record<string, unknown> | undefined): void {
      // The accepted ledger frame and the completed one may arrive before one render.
      // Keep only the original receipt that actually exchanged wood for this pick.
      if (welcome !== null && effect?.npcId===CARPENTER && effect.questId==='quest_first_pick' &&
          effect.questKind===undefined && effect.questStatus==='accepted' && effect.questNow==='completed' &&
          effect.needItemId===WOOD && effect.needCount===6 && typeof effect.have==='number' &&
          Number.isSafeInteger(effect.have) && effect.have>=6 &&
          effect.turnedIn===true && effect.rewardItemId===PICK && effect.rewardCount===1 &&
          effect.accepted===undefined && effect.note===undefined && effect.ai===undefined) deliveredOn=welcome;
    },
    read(v:TrailInput): TrailStep|null {
      const {me}=v;
      if (!v.live) {cached=null; return null;}
      if (!v.playerId || !me || !inside(me) || !v.ledger || v.ledger===openLedger ||
        v.bag===openBag || v.npcs===openNpcs) return null;
      const npc=v.npcs.find(n=>n.id===CARPENTER && n.quest?.id==='quest_first_pick' &&
        n.quest.needItemId===WOOD && n.quest.needCount===6);
      if (!npc) return null;
      const status=v.ledger.get(CARPENTER), wood=count(v.bag,WOOD), hasAxe=AXES.some(id=>count(v.bag,id)>0);
      const done=status===NPC_QUEST_COMPLETED;
      if (status===NPC_QUEST_ACCEPTED) {
        sawAccepted=true;
        if (v.ownNpcWelcome) acceptedOn=v.ownNpcWelcome;
      }
      const ownDelivery=deliveredOn!==null && deliveredOn===v.ownNpcWelcome;
      /* 锁住:锭用掉以后,不能又从采矿那步重新带一遍。 */
      const hasIngot=done && count(v.bag,INGOT)>0;
      if (hasIngot) forged=true;
      // 第 2 步只认工具。首锭指引已经结束，仅在本次交付、仍有锭时
      // 用原来的采集路线补齐 #205 改地水渠木铲的两根暖松。
      const ownVisit=done && v.ownNpcWelcome!=null && (acceptedOn===v.ownNpcWelcome || ownDelivery);
      const shovel=hasIngot && v.craftTool===true && ownVisit;
      // 第 3 步仍由服务器推进。不要因为工具入包就切换，也不要自动放下手里的工具。
      const build=ownVisit && forged && !shovel ? v.buildWall : null;
      // WS-FND-871: when construction finished outside, actual movement
      // there counts. Never route back into town or declare local success.
      const crossing=ownVisit && forged && !shovel && !build ? v.town ?? null : null;
      if (crossing && !townCell(crossing,Math.floor(me.x),Math.floor(me.y)))
        return step('主线 4/6｜已到镇外，推摇杆在镇外走几步');
      const firstIngot=done && (sawAccepted || ownDelivery) && !forged && count(v.bag,PICK)>0;
      if (done && !firstIngot && !crossing && !shovel && !build) return null;
      if (shovel && wood>=2) return step('主线 2/6｜点「合成」，用黄铜锭和 2 根暖松做改地水渠木铲');
      if (build && count(v.bag,WALL)>0) return wallHint(v,me,build);
      if (build && wood>=1) return step('主线 3/6｜点「合成」，用 1 根暖松做暖松原木圆墙');
      const needPine=shovel || !!build;
      const ore=firstIngot ? count(v.bag,BRASS) : 0;
      if (ore>=2 && wood>=1) return step('黄铜料齐了｜点右侧「合成」钮，做黄铜金属锭');
      const seekNpc=!done && (status!==NPC_QUEST_ACCEPTED || wood>=6);
      const seekWood=needPine || (!seekNpc && (!done || ore>=2));
      const seekOre=firstIngot && ore<2;
      if (seekNpc && v.talkTarget===CARPENTER) return step(status===NPC_QUEST_ACCEPTED
        ? '暖松已够｜点说话提示，用 6 根暖松换石镐' : '第一把石镐｜点说话提示，接木匠的差事');
      if (seekWood && !hasAxe) return step('砍暖松需要斧｜找回石斧，或在「合成」制作');
      const label=crossing ? '主线 4/6 走出镇界' :
        build ? '主线 3/6 做圆墙，再砍 1 根暖松' :
        shovel ? `主线 2/6 做木铲，暖松 ${wood}/2` : seekNpc ? status===NPC_QUEST_ACCEPTED?'暖松已够，回西街找阿榫':'去西街找木匠阿榫' : !done ? `暖松 ${wood}/6，去西北松林` : ore>=2 ? '黄铜矿够了，再砍 1 根暖松' : ore>0 ? `黄铜矿 ${ore}/2，去西北高坡` : '石镐到手，去西北高坡';
      const talk=seekNpc ? talkGoal(npc,v.npcs) : null;
      // No usable talk route: leave the ordinary objective visible.
      if (talk?.stands.size===0) return null;
      // Only changed goals, not a nearby resident's every small movement,
      // invalidate the search. Insertion order is the fixed y/x sweep.
      const goal=crossing ? ['town',crossing.center,crossing.radius].join(':') :
        seekNpc?'npc':seekOre?'ore':'wood';
      const key=[v.playerId,Math.floor(me.x),Math.floor(me.y),goal,talk?[...talk.stands].join(','):''].join('/');
      const {chunks}=v, revision=chunks.terrainRevision;
      if (!cached || cached.key!==key || cached.chunks!==chunks ||
        (cached.revision!==revision && !sameTrailGround(chunks,cached.search.reads))) {
        cached={key,chunks,revision,search:traceFirstLeg(me,chunks,talk,seekOre,crossing)};
      } else {
        cached.revision=revision;
      }
      const path=cached.search.path;
      if (!path) {
        if (crossing) return step('主线 4/6｜已知地形里还没找到可走的镇界');
        if (seekNpc) return null;
        if (seekOre) return step(`${label}｜附近没有已探明可达的矿`);
        const why = cached.search.missingGround
          ? '附近地形尚未收齐，暂不能指路'
          : '已知地形里没找到可达的暖松';
        return step(`${done?label:`暖松 ${wood}/6`}｜${why}`);
      }
      const at=trailCells(chunks);
      if (!seekNpc && !crossing) {
        const p=path.target, obj=at(p.x,p.y)?.obj;
        if (obj!==undefined && (seekOre?obj===BRASS:obj===WOOD) && dist(p.x+.5,p.y+.5,me)<=2)
          return step(needPine ? `${label}｜点右侧「采集」挥斧` : seekOre?`${ore>0?`黄铜矿 ${ore}/2`:'试用石镐'}｜点右侧「采集」敲黄铜矿`
            :done?'黄铜矿够了｜点右侧「采集」砍 1 根暖松':`暖松 ${wood}/6｜点右侧「采集」挥斧`,p,seekOre);
      }
      if (path.run===0) return step(`${label}｜${seekNpc?'往脚下这格中央挪一点，等阿榫的说话提示':'稍靠近，找阿榫的说话提示'}`);
      // At a corner a whole human-sized body may still straddle the old cell.
      // Only ask the player to centre the stick lane when their next step would
      // otherwise clip the corner. Do not announce a decreasing count per tile.
      let dir = path.dir;
      const dx = dir === '←' ? -1 : dir === '→' ? 1 : 0;
      const dy = dir === '↑' ? -1 : dir === '↓' ? 1 : 0;
      const fx = Math.floor(me.x), fy = Math.floor(me.y);
      if (blockedAt(me.x + dx * .36, me.y + dy * .36, RADIUS_PLAYER, 0, at(fx, fy), at)) {
        const cross = dx ? fy + .5 - me.y : fx + .5 - me.x;
        if (Math.abs(cross) > .14) dir = dx ? (cross > 0 ? '↓' : '↑') : (cross > 0 ? '→' : '←');
      }
      return step(`${label}｜摇杆${directionWord[dir]}`);
    },
  };
}
