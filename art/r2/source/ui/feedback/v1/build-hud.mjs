// Original, static art direction sheets. No session, player or game state is read.
import { readFileSync, writeFileSync, readdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join, isAbsolute } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';

const source = readFileSync(new URL('./stamps.svg', import.meta.url), 'utf8');
const ink = '#121a2b', paper = '#ffedc4', mint = '#77e1cc', gold = '#ffcb69', coral = '#ff9079';
const labels = ['可接', '进行中', '可交', '采集', '工位', '建造', '危险', '目标', '连接中断', '错误', '成功', '处理中'];
const keys = ['quest-available', 'quest-active', 'quest-ready', 'harvest', 'workbench', 'build',
  'danger', 'target', 'connection', 'error', 'success', 'pending'];
const frames = keys.map((key, i) => {
  const x = i % 4 * 64, y = Math.floor(i / 4) * 64;
  assert.ok(source.includes(`id="${key}" transform="translate(${x} ${y})"`));
  return {key, label:labels[i], x, y, w:64, h:64};
});
const symbols = source.slice(source.indexOf('  <g '), source.indexOf('</svg>'))
  .replaceAll(/ transform="translate\(\d+ \d+\)"/g, '');
const at = (x,y,body,k=1) => `<g transform="translate(${x} ${y}) scale(${k})">${body}</g>`;
const icon = (id,x,y,w) => at(x,y,`<use xlink:href="#${id}" stroke="#121a2b" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" fill="#ffedc4"/>`, w/64);
const box = (x,y,w,h,r,bg=ink,line='none',sw=2) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${bg}" stroke="${line}" stroke-width="${sw}"/>`;
const text = (x,y,label,px=15,fill=paper,anchor='start') =>
  `<text x="${x}" y="${y}" font-size="${px}" font-family="Noto Sans CJK SC" font-weight="bold" text-anchor="${anchor}" fill="${fill}">${label}</text>`;
const chip = (x,y,w,h,id,label,px=15,accent=paper,action=false) =>
  box(x,y,w,h,Math.min(h/2,16),ink,action?gold:'none',action?3:0)
  +icon(id,x+9,y+h/2-13,26)+text(x+40,y+h/2+px*.36,label,px,accent);
const defs = `<defs>${symbols}
  <pattern id="hatch" width="14" height="14" patternUnits="userSpaceOnUse" patternTransform="rotate(35)">
    <rect width="14" height="14" fill="#74313a"/><rect width="6" height="14" fill="#ffb58b"/>
  </pattern>
  <g id="pine" stroke="#544740" stroke-width="3" stroke-linejoin="round">
    <ellipse cx="0" cy="0" rx="30" ry="9" fill="#506e5b" opacity=".45" stroke="none"/>
    <path d="M-6 0L-4 -55H6L9 0Z" fill="#98674a"/>
    <path d="M-35 -18L-15 -46L-24 -44L0 -94L22 -51L14 -52L36 -20L20 -22L24 -12L-11 -16L-23 -10L-21 -22Z" fill="#548268"/>
    <path d="M-30 -23L-10 -47L-20 -46L0 -89L9 -53L-4 -59L-12 -38L0 -41L-14 -25Z" fill="#9ab770" stroke="none"/>
  </g>
  <g id="berry" stroke="#523b40" stroke-width="3" stroke-linejoin="round">
    <path d="M-25 -5Q-29 -19 -10 -34L0 -49L12 -34Q34 -17 24 -4Q0 6 -25 -5Z" fill="#bd5269"/>
    <path d="M-20 -10Q-26 -16 -7 -34L0 -44L14 -28Q26 -9 14 -8Z" fill="#fa97a1" stroke="none"/>
    <path d="M-9 -18V-13M8 -18V-13M-10 -27L-5 -32" fill="none" stroke-linecap="round" stroke-width="4"/>
  </g>
</defs>`;

// The paper marker reserves space for the traveller. Layout art never asserts a route or an attack.
function field(w,h,battle,large) {
  const x=w/2,y=h*.51;
  let out=box(0,0,w,h,0,'#b3c58c');
  out+=at(x,y,`<path d="M-174 -460Q-242 -185 -38 -104Q170 -39 -22 91Q-136 134 38 263L197 472"
    stroke="#dec492" stroke-width="110" fill="none"/>
    <path d="M-174 -460Q-242 -185 -38 -104Q170 -39 -22 91Q-136 134 38 263L197 472"
    stroke="#eed6a2" stroke-width="95" fill="none"/>`);
  for(let i=0;i<66;i++){
    const u=(i*91+34)%w,v=(i*71+47)%h;
    out+=at(u,v,'<path d="M0 0L-4 -4M3 0L6 -6" fill="none" stroke="#8a9c66" opacity=".58" stroke-width="2"/>');
  }
  for(const [dx,dy,k] of [[-147,-54,1.1],[-112,-93,.72],[146,-34,.84],[177,17,1.1],
    [-165,141,.8],[120,166,.66],[141,-170,.9],[-230,4,1.4],[254,76,1.15],[-55,299,1.2],[29,-258,1.36]]) {
    out+=at(x+dx,y+dy,'<use xlink:href="#pine"/>',k);
  }
  if(battle){
    out+=at(x+48,y+12,`<ellipse rx="65" ry="33" fill="url(#hatch)" stroke="${ink}" stroke-width="4"/>
      <use xlink:href="#berry" y="-3"/>`);
    out+=chip(x-18,y-91,143,34,'danger','蓄力  1.2 秒',large?18:15,gold);
  } else {
    out+=at(x+54,y+20,'<use xlink:href="#pine"/>',1.1);
    out+=chip(x-3,y-116,115,34,'target','暖松树',large?18:15);
  }
  out+=at(x-53,y+31,`<ellipse rx="23" ry="7" fill="#594641" opacity=".4"/>
    <path d="M0 0Q-44 -50 0 -53Q44 -50 0 0Z" fill="${ink}" stroke="${paper}" stroke-width="3"/>${text(0,-23,'你',17,paper,'middle')}`);
  return out;
}

function screen(w,h,battle,large=false) {
  const wide=w>h, left=wide?30:14, top=wide?14:34, bottom=wide?20:32;
  const px=large?18:15, cx=w/2;
  const right=w-left, barY=h-bottom-48;
  let s=field(w,h,battle,large);
  s+=box(left,top,125,44,15)+text(left+13,top+28,'旅人',px)
    +box(left+60,top+17,53,10,5,'#69717e')+box(left+60,top+17,40,10,5,coral);
  s+=battle ? chip(right-149,top,149,44,'target','甜莓果冻',px,mint)
    :box(right-149,top,149,44,15)+text(right-132,top+28,'↖  回喷泉',px,mint);
  const qx=wide?cx-105:left, qy=wide?top:top+53;
  s+=chip(qx,qy,wide?210:Math.min(245,w-2*left),44,battle?'danger':'quest-active',
    battle?'离开斜纹区':'工坊 · 采集暖松',px,battle?gold:paper);
  const sy=wide?barY-8:barY-80;
  s+=at(left+53,sy,`<circle r="48" fill="${ink}" stroke="${paper}" stroke-width="3"/>
    <circle r="24" fill="${mint}"/><path d="M-6 -31L0 -39L6 -31M-6 31L0 39L6 31M31 -6L39 0L31 6M-31 -6L-39 0L-31 6"
    fill="${paper}"/>`);
  s+=battle ? box(right-111,sy-27,111,54,16,ink,gold,3)+text(right-55,sy+px*.36,'普攻',px,gold,'middle')
    :chip(right-111,sy-27,111,54,'harvest','采集',px,gold,true);
  const sx=cx-(large?143:134);
  for(const [i,label] of (battle?['剑 ×1','木 ×3','背包','工具']:['斧 ×1','木 ×3','背包','工具']).entries()){
    const slot=large?74:69;
    s+=box(sx+i*slot,barY,slot-9,46,11,ink,i===0?gold:'none',2)
      +text(sx+i*slot+(slot-9)/2,barY+29,label,px,paper,'middle');
  }
  const clip='frame-'+w+'-'+h+'-'+battle;
  return `<clipPath id="${clip}"><rect width="${w}" height="${h}" rx="20"/></clipPath>
    <g clip-path="url(#${clip})">${s}</g>`;
}

function sheet(small) {
  const w=small?320:390,h=small?568:844, gap=20;
  const x2=gap*2+w,x3=x2+w+gap,W=x3+667+gap,H=small?666:942;
  const title=(x,msg)=>text(x,36,msg,19,ink);
  let body=box(0,0,W,H,0,'#f5e7c9')
    +title(gap,small?'01    探索    320 × 568   ·   大字':'01    探索    390 × 844')
    +title(x2,small?'02    战斗    320 × 568   ·   低动效':'02    战斗    390 × 844')
    +at(gap,54,screen(w,h,false,small))+at(x2,54,screen(w,h,true,small));
  if(small){
    body+=title(x3,'03    反馈与恢复    /    静音 · 固定短句 · 无 AI 文案');
    for(const [i,[id,msg]] of [
      ['connection','连接中断，重连后核对记录'],['pending','制作结果待确认，请查看制作记录'],
      ['error','还缺暖松木料 ×2'],['success','已制作暖松石刃斧'],
    ].entries())body+=chip(x3,54+i*61,667,50,id,msg,18);
    for(const [i,f] of frames.entries()){
      const x=x3+i%4*168,y=310+Math.floor(i/4)*99;
      body+=box(x,y,159,90,12)+icon(f.key,x+52,y+4,54)+text(x+80,y+76,f.label,16,paper,'middle');
    }
  } else {
    body+=title(x3,'03    探索    667 × 375')+at(x3,54,screen(667,375,false))
      +text(x3,472,'04    战斗    667 × 375',19,ink)+at(x3,489,screen(667,375,true));
  }
  body+=text(gap,H-14,'晨曦群岛    /    界面设计稿     ·     数量、位置、读秒与场景均为排版示意',14,ink);
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${defs}${body}</svg>`;
}

const [out] = process.argv.slice(2);
assert.ok(out && isAbsolute(out) && readdirSync(out).length===0, 'pass an absolute, empty output directory');
const temp=mkdtempSync(join(tmpdir(),'r2-stamps-'));
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
function emit(name,contents) { writeFileSync(join(out,name),contents,{flag:'wx'}); }
try {
  const run=args=>execFileSync('inkscape',args,{encoding:'utf8',stdio:'pipe',timeout:30000,
    env:{...process.env,XDG_CONFIG_HOME:join(temp,'config'),XDG_CACHE_HOME:join(temp,'cache')}});
  const engine=run(['--version']).trim();
  assert.equal(engine,'Inkscape 1.4 (e7c3feb100, 2024-10-09)');
  for (const [name,svg] of [['stamps',source],['layouts',sheet(false)],['access',sheet(true)]]) {
    const file=join(temp,name+'.svg'),dest=join(out,name+'.png');
    writeFileSync(file,svg);
    run([file,'--export-area-page','--export-background-opacity=0','--export-filename='+dest]);
    const png=readFileSync(dest);
    console.log(name,png.length,hash(png));
    if(name==='stamps'){
      assert.equal(png.readUInt32BE(16),256);
      assert.equal(png.readUInt32BE(20),192);
      assert.deepEqual([...png.subarray(24,26)],[8,6]);
      const meta={schema:'r2.hud.stamps.candidate@1',engine,source:'stamps.svg',sourceSha256:hash(source),
        page:'stamps.png',sha256:hash(png),size:[256,192],origin:'top-left-pixels',background:ink,
        use:'Original icons only. Keep text and actual control semantics. No game authority.',frames};
      emit('stamps.json',JSON.stringify(meta,null,2)+'\n');
    }
  }
} finally {
  rmSync(temp,{recursive:true,force:true});
}
