/** Real file-backed original postal participant. Controlled seat, map and
 * physical body, not an end-to-end visit or proof of the U revocation policy. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { BodyState, RADIUS_PLAYER } from '../shared/types/physics.ts';
import { BaseFluid, Elevation } from '../shared/types/tile.ts';
import { openNodeSqlite } from '../server/src/db/driver.sqlite.ts';
import { mountFormalCreekPost, type CreekPostAuthority } from '../server/src/sim/r2_creek_formal_post.ts';
import { CREEK_BAY_HYDRAULIC_MAP_VERSION } from '../server/src/world/chapters/creek_bay_hydraulics.ts';
import { CREEK_POST_STATIONS } from '../server/src/world/chapters/creek_bay_post_stations.ts';

const actor = 'courier922';
const scope = { worldNamespace: 'storybook-r2', contentRevision: 'r2-region-content-set@1',
  worldSaveId: 'post922', saveEpoch: 'winter', mapVersion: CREEK_BAY_HYDRAULIC_MAP_VERSION } as const;
type World = NonNullable<ReturnType<CreekPostAuthority<string>['opened']>>['world'];
const [px, py] = CREEK_POST_STATIONS.intake.foot;

function desk(path: string) {
  const file = openNodeSqlite(path);
  try {
    const db = file.connection();
    const body = { id: actor, x: px + .5, y: py + .5, z: 0, vz: 0, radius: RADIUS_PLAYER,
      state: BodyState.NORMAL as BodyState, carriedBy: null, carrying: null as string | null };
    const bodies = new Map([[actor, body], ['other', { ...body, id: 'other' }]]);
    const flags = { work: true, wet: false, down: false, loseAck: false, jumpOnWrite: false };
    const markers = new Map<string, number>();
    const world = {
      roomId: 'r2:creek:post922', worldSeed: 0x7258, frame: 1, sizeCells: 96, terrainCollision: true,
      playerPosition: (a: string) => bodies.get(a) ?? null, bodyStateOf: (a: string) => bodies.get(a)?.state,
      isPlayerAfk: (a: string) => bodies.get(a)?.state === BodyState.AFK_SHIELD, vitalsOf: () => ({ hp: 4, downed: flags.down }),
      physics: { bodies, isBlockedAt: () => false, groundZAt: () => 0 },
      grid: { fieldsAt: (x: number, y: number) => ({ elev: Elevation.GROUND, floor: 2, base: BaseFluid.GRASS,
        obj: markers.get(x + ',' + y) ?? 0, wire: 0, meta: 0 }), isSolidAt: () => false },
      setCell: (x: number, y: number, t: { obj: number }) => markers.set(x + ',' + y, t.obj),
      fluid: { width: 96, height: 96, index: (x: number, y: number) => x + 96 * y,
        elev: new Uint8Array(96 * 96).fill(Elevation.GROUND), base: new Uint8Array(96 * 96).fill(BaseFluid.GRASS),
        solid: new Uint8Array(96 * 96), amountAt: (x: number, y: number) => flags.wet && x === px + 1 && y === py ? 5 : 0 },
    } as unknown as World;
    const phase = (seq: number) => db.get('SELECT phase FROM main.r2_creek_post_consignment WHERE seq=?', [seq])?.phase;
    const changes = () => db.get('SELECT total_changes() AS n', [])?.n;
    const post = mountFormalCreekPost<string>(db, scope, world, {
      opened: () => ({ db, scope, world }),
      seatOf: s => bodies.has(s) ? { actorId: s, scope } : null,
      installationApproved: () => flags.work, ownCourierAccepted: () => flags.work,
      authorizeOriginalSluiceReclaim: () => false,
      pinOriginalIntakeReturn: () => inside => {
        if (inside && flags.jumpOnWrite && phase(1) === 'returned') body.vz = 1;
        if (!inside && flags.loseAck && phase(1) === 'returned') return false;
        return db.isTransactionActive?.() === inside;
      },
    });
    if (!post) throw Error('Missing original P desk');
    const pickup = () => {
      const p = post.actions.pickup(actor);
      if (p.status !== 'own-registered-post' || p.consignmentSeq === null) throw Error('No sealed parcel');
      return p.consignmentSeq;
    };
    return { db, body, flags, changes, phase, pickup, actions: post.actions, close: () => file.close() };
  } catch (error) { file.close(); throw error; }
}

function withDesk(check: (at: ReturnType<typeof desk>, reopen: () => ReturnType<typeof desk>) => void) {
  const dir = mkdtempSync(join(tmpdir(), 'creek-922-'));
  const path = join(dir, 'original.sqlite');
  let current: ReturnType<typeof desk> | undefined;
  try {
    const reopen = () => {
      current?.close();
      current = undefined;
      current = desk(path);
      return current;
    };
    check(reopen(), reopen);
  } finally {
    current?.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

test('FND922-1 丢回执后重开同档，空手本身不是退件凭据，按原号只读', () => {
  withDesk((p, reopen) => {
    eq(p.actions.return(actor, 1).status, 'denied', '没有原单');
    const seq = p.pickup();
    eq(seq, 1);
    p.flags.work = false;
    p.flags.down = true; // 退回托管件不要求能工作。
    p.body.state = BodyState.GHOST_BUBBLE;
    p.flags.loseAck = true;
    eq(p.actions.return(actor, seq), { status: 'denied', reason: 'post-return-commit-unconfirmed' });
    eq(p.phase(seq), 'returned', '原权限已撤仍能归还，提交后失去本人核验');
    const next = reopen();
    next.flags.work = false;
    next.body.state = BodyState.AFK_SHIELD;
    const start = next.changes();
    eq(next.actions.read('other').status, 'own-registered-post', '另一人也有本房席位');
    eq(next.actions.return('other', seq).status, 'denied', '同处原台的另一人不能查本人的单');
    eq(next.actions.return('absent', seq).status, 'denied');
    eq(next.actions.return(actor, seq + 1).status, 'denied');
    eq(next.db.transaction(() => next.actions.return(actor, seq)).status, 'denied');
    const history = { status: 'already-returned-original-post', returnedSeq: seq } as const;
    eq(next.actions.return(actor, seq), history);
    eq(next.actions.return(actor, seq), history);
    eq(next.changes(), start, '复查不补发或改写');
  });
});

test('FND922-2 退件时复核身体与整圈干脚，写后起跳则回滚', () => {
  withDesk(p => {
    const seq = p.pickup();
    p.body.vz = 1;
    eq(p.actions.return(actor, seq).status, 'denied', '起跳当帧仍在地面高度');
    p.body.vz = 0;
    p.body.carrying = 'crate';
    eq(p.actions.return(actor, seq).status, 'denied');
    p.body.carrying = null;
    p.body.x = px + .9;
    p.flags.wet = true;
    eq(p.actions.return(actor, seq).status, 'denied', '中心仍干但脚圈已压到水');
    p.body.x = px + .5;
    p.flags.wet = false;
    p.flags.jumpOnWrite = true;
    eq(p.actions.return(actor, seq).status, 'denied');
    eq(p.body.vz, 1, '确实走到写后核脚');
    eq(p.phase(seq), 'sealed', '回滚后仍是同一件');
    p.flags.jumpOnWrite = false;
    p.body.vz = 0;
    const receipt = p.actions.return(actor, seq);
    ok(receipt.status === 'own-registered-post' && 'returnedSeq' in receipt && receipt.returnedSeq === seq);
    p.body.vz = 1;
    eq(p.actions.return(actor, seq).status, 'denied', '重读也要在原台落定');
  });
});

test('FND922-3 已追回的原号保留标记，下一件在手或已退均不回前号', () => {
  withDesk(p => {
    p.flags.down = true;
    eq(p.actions.pickup(actor).status, 'denied', '新作业仍核生命状态');
    p.flags.down = false;
    const first = p.pickup();
    // 只构造 U 已取回的邮站后像，不验证 C1 或模拟撤权服务。
    p.db.transaction(() => {
      p.db.run("UPDATE r2_creek_post_consignment SET phase='stamped' WHERE seq=?", [first]);
      p.db.run('INSERT INTO r2_creek_post_reclaim(seq) VALUES(?)', [first]);
    });
    eq(p.actions.return(actor, first).status, 'own-registered-post');
    eq(p.actions.return(actor, first).status, 'already-returned-original-post');
    eq(p.db.get('SELECT seq FROM main.r2_creek_post_reclaim', [])?.seq, first);
    const second = p.pickup();
    ok(second > first);
    eq(p.actions.return(actor, first).status, 'denied');
    eq(p.phase(second), 'sealed');
    eq(p.actions.return(actor, second).status, 'own-registered-post');
    eq(p.actions.return(actor, first).status, 'denied');
    eq(p.actions.return(actor, second), { status: 'already-returned-original-post', returnedSeq: second });
  });
});

report('WS-FND-922');
