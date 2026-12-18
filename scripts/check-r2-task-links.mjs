// Static audit only. No game modules or network access.
import { readFileSync, readdirSync } from 'node:fs';

const docs = new URL('../docs/', import.meta.url);
const read = name => readFileSync(new URL(name, docs), 'utf8');
const tasks = new Map();
const issues = [];
function requireLink(ok, where, message) {
  if (!ok) issues.push(where + ' · ' + message);
}

const board = read('R2-TASK-BOARD.md');
for (const [, checked, id, line] of board.matchAll(/^- \[([ x])\] \*\*(R2-[A-Z]+-\d+)\b(.*)$/gm)) {
  requireLink(!tasks.has(id), id, '认领板重复');
  const anchor = id.toLowerCase();
  requireLink(board.split('name="' + anchor + '"').length === 2, id, '认领锚点缺失或重复');
  tasks.set(id, { line, done: checked === 'x', anchor });
}
requireLink(tasks.size > 0, 'R2-TASK-BOARD.md', '没有任务行');

const cards = new Map();
for (const file of readdirSync(docs).filter(n => /^R2-STEPS-.*\.md$/.test(n))) {
  const page = read(file);
  for (const section of page.split(/^## /m).slice(1)) {
    const id = section.split('\n', 1)[0].trim();
    if (!id.startsWith('R2-')) continue;
    requireLink(tasks.has(id), file, '未登记 ' + id);
    requireLink(!cards.has(id), id, '执行卡重复');
    cards.set(id, { file, section });
  }
}
const rows = new Map();
const manual = read('R2-EXECUTION.md').split('## 逐项索引')[1]?.split(/^## /m)[0] ?? '';
for (const [row, id] of manual.matchAll(/^\| \[(R2-[A-Z]+-\d+)\].*$/gm)) {
  requireLink(tasks.has(id), id, '索引缺认领行');
  requireLink(!rows.has(id), id, '索引重复');
  rows.set(id, row);
}
for (const [id, { line, done, anchor }] of tasks) {
  const card = cards.get(id);
  requireLink(rows.has(id), id, '缺逐项索引');
  requireLink(card, id, '缺执行卡');
  if (!card) continue;
  const { file, section } = card;
  const target = '(' + file + '#' + anchor + ')';
  requireLink(line.includes((done ? '[复核卡]' : '[执行卡]') + target), id, '认领板卡片类型或目标有误');
  requireLink(rows.get(id)?.includes('[' + id + ']' + target), id, '索引目标有误');
  for (const token of ['(R2-TASK-BOARD.md#' + anchor + ')', '(R2-EXECUTION.md)', '**先读**',
    done ? '**复核边界**' : '**前置与停点**', '**正例**', '**反例**', done ? '**保留证据**' : '**交件**']) {
    requireLink(section.includes(token), id, '缺 ' + token);
  }
  const steps = Array.from(section.matchAll(/^(\d+)\. /gm), m => Number(m[1]));
  requireLink(steps.length >= 3 && steps.every((n, i) => n === i + 1), id, '步骤不足或序号不连续');
}
console.log('R2 认领行 %d，索引 %d，卡片 %d，发现 %d 处问题', tasks.size, rows.size, cards.size, issues.length);
if (issues.length) {
  console.error(issues.join('\n'));
  process.exitCode = 1;
}
