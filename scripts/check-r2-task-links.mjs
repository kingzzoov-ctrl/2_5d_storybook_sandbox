// Static audit only. No game modules or network access.
import { readFileSync, readdirSync, statSync } from 'node:fs';

const docs = new URL('../docs/', import.meta.url);
const root = new URL('../', docs);
const read = name => readFileSync(new URL(name, docs), 'utf8');
const tasks = new Map();
const issues = [];
function requireLink(ok, where, message) {
  if (!ok) issues.push(where + ' · ' + message);
}

// Check the inline Markdown links used by the task manual, including references
// outside the task index. Source ranges can exist but still point at stale code.
const linesByFile = new Map();
let localLinks = 0;
function checkReferences(file, page) {
  for (const [i, line] of page.split('\n').entries()) {
    for (const [, link] of line.matchAll(/\[[^\]\n]*\]\(([^)]+)\)/g)) {
      if (/^https?:\/\//i.test(link)) continue;
      localLinks++;
      const where = file + ':' + (i + 1) + ' ' + link;
      try {
        const target = new URL(link, new URL(file, docs));
        const fragment = decodeURIComponent(target.hash.slice(1));
        target.hash = '';
        if (!target.href.startsWith(root.href)) {
          requireLink(false, where, '链接超出仓库');
          continue;
        }
        const st = statSync(target, { throwIfNoEntry: false });
        if (!st || (!st.isFile() && !(st.isDirectory() && !fragment))) {
          requireLink(false, where, '找不到链接目标');
          continue;
        }
        // Only the task IDs and source line ranges have a defined format here.
        // Leave free-form GitHub heading slugs to the manual review.
        if (!/^(?:r2-|end-\d|L\d)/i.test(fragment)) continue;
        if (!linesByFile.has(target.href)) {
          linesByFile.set(target.href, readFileSync(target, 'utf8').replace(/\n$/, '').split('\n'));
        }
        const lines = linesByFile.get(target.href);
        const range = /^L(\d+)(?:-L(\d+))?$/.exec(fragment);
        if (range) {
          const first = Number(range[1]), last = Number(range[2] ?? range[1]);
          requireLink(first > 0 && last >= first && last <= lines.length, where, '源码行号越界或倒序');
        } else if (/^(?:r2-|end-\d)/i.test(fragment)) {
          const found = lines.filter(s => s.trim().toLowerCase() === '## ' + fragment.toLowerCase() ||
            s.includes('name="' + fragment + '"'));
          requireLink(found.length === 1, where, '任务锚点缺失或重复');
        } else {
          requireLink(false, where, '请核对源码行号格式');
        }
      } catch (error) {
        requireLink(false, where, error.message);
      }
    }
  }
}

const board = read('R2-TASK-BOARD.md');
checkReferences('R2-TASK-BOARD.md', board);
checkReferences('R2-CURRENT-DELIVERY-PLAN.md', read('R2-CURRENT-DELIVERY-PLAN.md'));
for (const [, checked, id, line] of board.matchAll(/^- \[([ x])\] \*\*(R2-[A-Z]+-\d+)\b(.*)$/gm)) {
  requireLink(!tasks.has(id), id, '认领板重复');
  const anchor = id.toLowerCase();
  requireLink(board.split('name="' + anchor + '"').length === 2, id, '认领锚点缺失或重复');
  tasks.set(id, { line, done: checked === 'x', anchor });
}
requireLink(tasks.size > 0, 'R2-TASK-BOARD.md', '没有任务行');
// Only numbered cards are assignable. Count the shared submission checks separately.
const checklist = board.split(/^## 提交前[ \t]*$/m)[1]?.split(/^## /m)[0] ?? '';
const common = [...checklist.matchAll(/^- \[[ x]\] (?!\*\*R2-)/gm)].length;
const boxes = [...board.matchAll(/^- \[[ x]\] /gm)].length;
requireLink(common === 3, 'R2-TASK-BOARD.md', '请核对提交前的三项检查');
requireLink(boxes === tasks.size + common, 'R2-TASK-BOARD.md', '有勾选框未对应编号任务或提交前检查');
const doneCount = [...tasks.values()].filter(task => task.done).length;

// The closeout table uses status columns, not R2 checkboxes. Don't infer
// completion from its wording or add it to the R2 denominator.
const closeout = read('END-EXECUTION.md');
checkReferences('END-EXECUTION.md', closeout);
const owners = [...board.matchAll(/^\|\s*(END-\d+)\s*\|/gm)].map(m => m[1]);
const index = [...closeout.matchAll(/^\| \[(END-\d+)\]\(#(end-\d+)\)/gm)];
const pages = closeout.split(/^## /m).slice(1);
requireLink(owners.length > 0 && owners.length === new Set(owners).size, 'END', '收尾认领行缺失或重复');
requireLink(index.length === owners.length && pages.length === owners.length, 'END', '收尾认领、索引和分节数不一致');
for (const id of owners) {
  const page = pages.find(p => p.split('\n', 1)[0].trim() === id);
  requireLink(index.some(([, label, slug]) => label === id && slug === id.toLowerCase()), id, '收尾索引目标有误');
  requireLink(page, id, '收尾分节缺失');
  if (!page) continue;
  const steps = Array.from(page.matchAll(/^(\d+)\. /gm), m => Number(m[1]));
  requireLink(steps.length >= 3 && steps.every((n, i) => n === i + 1), id, '收尾步骤不足或序号不连续');
}

const cards = new Map();
for (const file of readdirSync(docs).filter(n => /^R2-STEPS-.*\.md$/.test(n))) {
  const page = read(file);
  checkReferences(file, page);
  for (const section of page.split(/^## /m).slice(1)) {
    const id = section.split('\n', 1)[0].trim();
    if (!id.startsWith('R2-')) continue;
    requireLink(tasks.has(id), file, '未登记 ' + id);
    requireLink(!cards.has(id), id, '执行卡重复');
    cards.set(id, { file, section });
  }
}
const rows = new Map();
const execution = read('R2-EXECUTION.md');
checkReferences('R2-EXECUTION.md', execution);
const manual = execution.split('## 逐项索引')[1]?.split(/^## /m)[0] ?? '';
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
console.log('另计 END 收尾认领行 %d，索引 %d，分节 %d', owners.length, index.length, pages.length);
console.log('编号任务已勾 %d，未勾 %d，另有提交前检查 %d，勾选框共 %d',
  doneCount, tasks.size - doneCount, common, boxes);
console.log('R2 认领行 %d，索引 %d，卡片 %d，本地链接 %d，发现 %d 处问题',
  tasks.size, rows.size, cards.size, localLinks, issues.length);
if (issues.length) {
  console.error(issues.join('\n'));
  process.exitCode = 1;
}
