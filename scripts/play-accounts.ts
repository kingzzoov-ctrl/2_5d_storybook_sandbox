/**
 * 试玩服账号的管理命令(G106):发邀请码、按用户名封号或解封、重置忘掉的口令。
 *
 *   node scripts/play-accounts.ts --db <世界存档> invite [可用次数]
 *   node scripts/play-accounts.ts --db <世界存档> ban <用户名>
 *   node scripts/play-accounts.ts --db <世界存档> unban <用户名>
 *   node scripts/play-accounts.ts --db <世界存档> reset <用户名>   (打印随机新口令,旧会话失效)
 *
 * 账号库跟着世界存档走(`accountsPathOf`),开服时创建。这里找不到就报错、不新建:
 * 路径写错时若新建一个空库,发出来的邀请码服务器认不到。开着服也能跑。
 * 会话只在握手时核对,所以封号拦的是下一次进房,已经连着的连接不会被踢。
 */
import { existsSync } from 'node:fs';
import { accountsPathOf, openPlayAccounts } from '../server/src/auth/play_accounts.ts';

const USAGE = '用法:node scripts/play-accounts.ts --db <世界存档> invite [可用次数] | ban <用户名> | unban <用户名> | reset <用户名>';

async function main(args: readonly string[]): Promise<number> {
  const [flag, savePath, command, value] = args;
  if (flag !== '--db' || savePath === undefined || command === undefined) {
    console.error(USAGE);
    return 2;
  }
  const path = accountsPathOf(savePath);
  if (!existsSync(path)) {
    console.error(`没有账号库 ${path}:先用这个存档开一次服`);
    return 1;
  }
  const accounts = await openPlayAccounts(path);
  try {
    if (command === 'invite') {
      const uses = value === undefined ? 1 : Number(value);
      if (!Number.isSafeInteger(uses) || uses < 1) {
        console.error(USAGE);
        return 2;
      }
      console.log(accounts.createInvite(uses));
      return 0;
    }
    if ((command === 'ban' || command === 'unban') && value !== undefined) {
      if (!accounts.setBanned(value, command === 'ban')) {
        console.error(`没有这个用户名:${value}`);
        return 1;
      }
      console.log(command === 'ban' ? `已封号:${value}` : `已解封:${value}`);
      return 0;
    }
    if (command === 'reset' && value !== undefined) {
      const password = await accounts.resetPassword(value);
      if (password === null) {
        console.error(`没有这个用户名:${value}`);
        return 1;
      }
      console.log(`已重置 ${value} 的口令,旧会话已失效。新口令只显示这一次,发给本人:${password}`);
      return 0;
    }
    console.error(USAGE);
    return 2;
  } finally {
    accounts.close();
  }
}

process.exitCode = await main(process.argv.slice(2));
