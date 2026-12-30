/**
 * 登录 / 注册面板(G106)。服务端回 `AUTH_REQUIRED` 时弹出,盖住整屏。
 *
 * 用脚本建 DOM,不进 `index.html`。面板里的按键和触点不往外冒:
 * 游戏在外层听键盘和触摸,打用户名时不能让角色跟着走。
 */
import type { AccountReply, AccountRoute, StoredAccount } from '../net/account.ts';

export type AccountSubmit = (
  route: AccountRoute, name: string, password: string, invite: string, email: string,
) => Promise<AccountReply>;

const REFUSALS: Readonly<Record<string, string>> = {
  BAD_NAME: '用户名不合要求(2~16 个字)',
  BAD_PASSWORD: '密码长度不合要求',
  NAME_TAKEN: '这个名字已经有人用了',
  BAD_EMAIL: '邮箱格式不对(也可以留空)',
  EMAIL_TAKEN: '这个邮箱已经注册过了',
  WRONG_CREDENTIALS: '用户名或密码不对',
  BUSY: '服务器忙,过一会儿再试',
  INVITE_REQUIRED: '邀请码无效或已用完',
  BANNED: '这个账号已被封禁',
  NETWORK: '连不上服务器',
  NO_SERVER: '没有可登录的服务器',
  NO_STORAGE: '浏览器不让保存登录状态(无痕模式?),进不了游戏',
};

export const accountErrorText = (code: string): string => REFUSALS[code] ?? `没成功(${code})`;

const PANEL_ID = 'account_panel';
/* 输入框字号不小于 16px:再小,iOS 聚焦时会放大整页。 */
const FIELD_CSS = 'box-sizing:border-box;width:100%;padding:8px 10px;border:1px solid #b9a582;'
  + 'border-radius:8px;background:#fffdf7;color:#3b2f22;font-size:16px';
const BUTTON_CSS = 'flex:1;padding:10px;border:0;border-radius:8px;background:#7a5a36;color:#fff;font-size:16px';

function field(type: string, placeholder: string, autocomplete: string): HTMLInputElement {
  const el = document.createElement('input');
  el.type = type;
  el.placeholder = placeholder;
  el.setAttribute('autocomplete', autocomplete);
  el.setAttribute('autocapitalize', 'off');
  el.style.cssText = FIELD_CSS;
  return el;
}

function button(label: string): HTMLButtonElement {
  const el = document.createElement('button');
  el.type = 'button';
  el.textContent = label;
  el.style.cssText = BUTTON_CSS;
  return el;
}

/** 已经开着就什么都不做:重连时服务端会一再回同一个拒收码。 */
export function openAccountPanel(submit: AccountSubmit, onSignedIn: (account: StoredAccount) => void): void {
  if (document.getElementById(PANEL_ID) !== null) return;

  const root = document.createElement('div');
  root.id = PANEL_ID;
  root.style.cssText = 'position:fixed;inset:0;z-index:2147483647;display:flex;overflow:auto;'
    + 'box-sizing:border-box;padding:12px;background:rgba(40,32,24,.72);touch-action:pan-y;user-select:text';
  const card = document.createElement('div');
  /* margin:auto 而不是居中对齐:横屏矮屏装不下时能滚到顶,不会被裁掉。 */
  card.style.cssText = 'margin:auto;box-sizing:border-box;width:100%;max-width:300px;display:flex;'
    + 'flex-direction:column;gap:8px;padding:14px;border-radius:14px;background:#fbf4e4;color:#3b2f22;'
    + 'font:15px/1.4 system-ui,sans-serif';

  const title = document.createElement('strong');
  title.textContent = '登录后进入游戏';
  const name = field('text', '用户名', 'username');
  name.maxLength = 16;
  const password = field('password', '密码', 'current-password');
  const invite = field('text', '邀请码(只有注册要填)', 'off');
  const email = field('email', '邮箱(选填,只有注册用)', 'email');
  const row = document.createElement('div');
  row.style.cssText = 'display:flex;gap:8px';
  const login = button('登录');
  const register = button('注册');
  row.append(login, register);
  const note = document.createElement('div');
  note.setAttribute('role', 'status');
  note.style.cssText = 'min-height:1.4em';

  let busy = false;
  const lock = (on: boolean): void => {
    busy = on;
    login.disabled = on;
    register.disabled = on;
  };
  const run = async (route: AccountRoute): Promise<void> => {
    if (busy) return;
    lock(true);
    note.textContent = '稍等…';
    const reply = await submit(
      route, name.value.trim(), password.value, invite.value.trim(), email.value.trim(),
    );
    if (reply.ok) {
      onSignedIn(reply.account);
      return;
    }
    note.textContent = accountErrorText(reply.error);
    lock(false);
  };

  login.addEventListener('click', () => { void run('login'); });
  register.addEventListener('click', () => { void run('register'); });
  root.addEventListener('keydown', (e) => {
    /* 输入法选词时的回车不算提交。 */
    if (e.key !== 'Enter' || e.isComposing || !(e.target instanceof HTMLInputElement)) return;
    /* 邀请码和邮箱只有注册用,在这两格按回车就是要注册。 */
    void run(e.target === invite || e.target === email ? 'register' : 'login');
  });
  for (const type of ['keydown', 'keyup', 'pointerdown', 'pointerup', 'touchstart', 'touchend', 'click', 'wheel']) {
    root.addEventListener(type, (e) => { e.stopPropagation(); });
  }

  card.append(title, name, password, invite, email, row, note);
  root.append(card);
  document.body.append(root);
  name.focus();
}
