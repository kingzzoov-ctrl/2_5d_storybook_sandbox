/**
 * WS-FND-908:试玩房间里原地的一次移动不能抛错。
 *
 * `world_sim.ts#applyPlayerMove` 在人一步没挪时要判这是不是一次「没走路」的移动,判断里用到
 * `RADIUS_PLAYER`。带入这段判断的提交漏了导入,走到就抛 `ReferenceError`。
 * 内存存档走不到这一支(实测不抛),所以这里和试玩服一样接一个文件存档。
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, report, test } from '../shared/testing/harness.ts';
import { SPAWN_POINT } from '../shared/world/overworld.ts';
import { assemble } from '../server/src/index.ts';

const dir = mkdtempSync(join(tmpdir(), 'fnd908-'));
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));

const room = assemble({
  roomId: 'play', ownerId: 'u_host', overworld: true, mobs: false, dbPath: join(dir, 'room.db'),
});
room.host.addPlayer!('p908', SPAWN_POINT.x, SPAWN_POINT.y);

test('FND908-1 ★ 原地移动照常收下,不抛错', () => {
  eq(room.host.applyPlayerMove!('p908', SPAWN_POINT.x, SPAWN_POINT.y), true, '原地移动');
});

report('WS-FND-908');
