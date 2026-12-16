import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const put = (name, content) => writeFileSync(path.join(here, name), content, 'utf8');
const N = 'http://www.w3.org/2000/svg';
const outline = 'stroke="#49352e" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"';
const line = 'fill="none" stroke-linecap="round" stroke-linejoin="round"';
const C = (x,y) => [x,y];
const profiles = {
  ADULT: {
    body: 'body-adult-01', headScale: 1, clothScale: 1, gripScale: 1,
    anchors: { 'foot.center': C(64,109), 'foot.left': C(53,108), 'foot.right': C(75,108),
      neck: C(64,43), 'head.center': C(64,28), hairline: C(64,19),
      'eye.left': C(58.5,28.5), 'eye.right': C(69.5,28.5), mouth: C(64,34),
      'shoulder.left': C(52,47), 'shoulder.right': C(76,47), 'wardrobe.chest': C(64,53),
      'wardrobe.waist': C(64,69), 'grip.left': C(39,74), 'grip.right': C(89,74), 'back.attach': C(64,53) }
  },
  CHILD: {
    body: 'body-child-01', headScale: .91, clothScale: .78, gripScale: .80,
    anchors: { 'foot.center': C(64,109), 'foot.left': C(56,108), 'foot.right': C(72,108),
      neck: C(64,59), 'head.center': C(64,45.35), hairline: C(64,37.16),
      'eye.left': C(58.995,45.805), 'eye.right': C(69.005,45.805), mouth: C(64,50.81),
      'shoulder.left': C(54,64), 'shoulder.right': C(74,64), 'wardrobe.chest': C(64,68),
      'wardrobe.waist': C(64,80.5), 'grip.left': C(45,84), 'grip.right': C(83,84), 'back.attach': C(64,68) }
  }
};
const P = (role, anchor, svg) => ({role,anchor,svg});
const art = {
 'body-adult-01':P('body','canvas',`<path d="M53 62Q64 68 75 62L78 81 78 100 70 101 65 82 61 82 58 102 49 100 51 80Z" fill="#907861" ${outline}/>
 <path d="M63 76 61 82M65 82 67 85M51 95 57 96M71 94 77 92" stroke="#6c513d" ${line}/>
 <path d="M51 44Q47 44 44 50L39 62 35 70Q32 75 37 77L43 77 46 72 50 60 55 50Z" fill="currentColor" ${outline}/>
 <path d="M51 44Q47 44 44 50L39 62 35 70Q32 75 37 77L43 77 46 72 50 60 55 50Z" transform="translate(128 0) scale(-1 1)" fill="currentColor" ${outline}/>
 <path d="M57 38H71L72 47 63 50 56 46Z" fill="currentColor" ${outline}/>
 <path d="M55 44 62 47 72 44Q81 44 84 52L78 59 75 57 76 68Q63 71 51 67L52 57 49 61 43 55Q45 46 55 44Z" fill="#f0ddae" ${outline}/>
 <path d="M54 64Q64 67 73 64" stroke="#ac895e" ${line}/>
 <path d="M49 99 58 100 59 106Q59 108 55 109H47Q43 109 44 106Z M70 100 79 99 84 106Q85 109 81 109H73Q69 109 69 106Z" fill="#77543d" ${outline}/>
 <path d="m49 103 8 .5m15 0 8-1" stroke="#dfb984" ${line}/>`),
 'body-child-01':P('body','canvas',`<path d="M54 75Q64 79 74 75L76 92 74 101 68 101 64 87 61 98 60 102 53 101 52 89Z" fill="#927d66" ${outline}/>
 <path d="M63 87 61 96M53 97 59 97M70 96 75 96" stroke="#6e5841" ${line}/>
 <path d="M54 61Q50 60 47 65L44 77 41 82Q41 87 45 87 49 88 51 82L55 70Z" fill="currentColor" ${outline}/>
 <path d="M54 61Q50 60 47 65L44 77 41 82Q41 87 45 87 49 88 51 82L55 70Z" transform="translate(128 0) scale(-1 1)" fill="currentColor" ${outline}/>
 <path d="M58 56H70L70 63 63 66 58 63Z" fill="currentColor" ${outline}/>
 <path d="M55 62 62 65 70 62Q78 61 79 68L76 73 73 72 74 81Q63 84 53 81L54 72 51 74 48 71Q48 65 55 62Z" fill="#f4e4c0" ${outline}/>
 <path d="M55 78Q64 80 72 77" stroke="#c7a478" ${line}/>
 <path d="M53 99 61 101 62 106Q62 109 57 109H51Q48 109 49 106Z M67 101 75 99 79 106Q80 109 76 109H70Q66 109 66 106Z" fill="#77543d" ${outline}/>
 <path d="m54 104 5 1m9 0 7-1" stroke="#dfb984" ${line}/>`),
 'head-oval-01':P('head','neck',`<path d="M-12-16Q-19-20-18-13Q-18-8-12-8 M12-16Q19-20 18-13Q18-8 12-8" fill="currentColor" ${outline}/>
 <path d="M-13-25Q-9-32 0-31 9-31 13-25 16-19 13-11 12-4 5-1 0 1-5-1-12-4-14-12-16-20-13-25Z" fill="currentColor" ${outline}/>
 <path d="M-12-9Q-9-3-4-2L0-2Q-7-6-8-11Z" fill="#64360c" opacity=".12"/>`),
 'head-round-01':P('head','neck',`<path d="M-13-16Q-20-19-19-12Q-18-7-12-9 M13-16Q20-19 19-12Q18-7 12-9" fill="currentColor" ${outline}/>
 <path d="M-14-24Q-10-32 0-31 10-32 14-24 17-20 15-12 14-5 8-2 1 1-7-1-14-4-15-12-17-20-14-24Z" fill="currentColor" ${outline}/>
 <path d="M-13-10Q-11-4-4-2Q-7-7-8-10Z" fill="#64360c" opacity=".12"/>`),
 'face-calm-01':P('face','neck',`<path d="M-9-19Q-6-21-3.2-19.5M3.4-19.5Q6-21 9.2-19" stroke="#5a392d" stroke-width="1.8" ${line}/>
 <ellipse cx="-5.5" cy="-14.5" rx="1.5" ry="2.2" fill="#473331"/><ellipse cx="5.5" cy="-14.5" rx="1.5" ry="2.2" fill="#473331"/>
 <path d="M-2.4-9Q0-7.4 2.3-9" stroke="#694135" stroke-width="1.25" ${line}/>
 <path d="M-10-10.5h2.1m16 0h2.1" stroke="#c87965" stroke-width="1.4" opacity=".8" ${line}/>`),
 'face-smile-01':P('face','neck',`<path d="M-9.2-19Q-6-21.7-3.2-19.7M3.4-19.7Q6-21.7 9.2-19" stroke="#5a392d" stroke-width="1.8" ${line}/>
 <path d="M-7.2-14Q-5.5-17-3.5-14M3.5-14Q5.5-17 7.4-14" stroke="#473331" stroke-width="1.55" ${line}/>
 <path d="M-3.5-9.5Q0-8.4 3.5-9.5Q2.7-5.6 0-5.8Q-2.5-5.8-3.5-9.5Z" fill="#793f36" stroke="#54372e" stroke-width=".75"/>
 <path d="M-10-10h2.1m16 0h2.1" stroke="#cc775e" stroke-width="1.55" opacity=".8" ${line}/>`),
 'hair-pinesweep-01':P('hair','neck',`<path d="M-14-18Q-18-20-17-25L-20-25Q-14-31-7-31L-10-35Q-4-35 1-32Q7-34 11-30L17-28 14-25Q18-20 14-17 13-22 10-23L7-20Q6-24 2-25L-3-21-3-25Q-9-25-14-18Z" fill="#76523c" ${outline}/>
 <path d="M-14-26Q-8-31-2-28 M2-30 Q7-30 10-28" stroke="#ce9760" stroke-width="1.2" ${line}/>`),
 'hair-sidecap-01':P('hair','neck',`<path d="M-14-17Q-18-18-17-27-16-32-9-33 2-36 12-31 17-27 17-21L14-18Q13-24 9-24L-10-22Z" fill="#5c4035" ${outline}/>
 <path d="M-17-25Q-15-32-9-35 3-38 13-32L17-25Q9-29 1-28-10-28-17-25Z" fill="#708a7f" ${outline}/>
 <path d="M-17-25Q-7-30 2-28 12-29 17-25 14-22 7-24Q-3-27-13-22Z" fill="#4e716c" ${outline}/>
 <path d="M-10-32Q-5-34 1-34M9-31l4 3" stroke="#b6c1a3" stroke-width="1.3" ${line}/>`),
 'outer-tide-jacket-01':P('outer','wardrobe.chest',`<path d="M-6-10-14-6-18 0-14 7-11 6-12 18Q0 21 12 18L11 6 14 7 18 0 14-6 6-10 0-4Z" fill="#527e77" ${outline}/>
 <path d="M0-3-5 9 0 17 4 8Z" fill="#eee1bf"/>
 <path d="M-6-10-9-2-3 1 0-3 4 1 10-2 6-10M-13 6-16 2M13 6 16 2" stroke="#304b44" stroke-width="1.2" ${line}/>
 <path d="M-10 4-4 4-4 10-10 10ZM4 4 10 4 10 10 4 10Z" fill="#83a294" stroke="#42635a" stroke-width=".8"/>
 <path d="M-8 14-4 14 M5 14 9 14" stroke="#c2c2a1" stroke-width="1.35" ${line}/>`),
 'outer-gold-apron-01':P('outer','wardrobe.chest',`<path d="M-7-9-5-9-3-4 3-4 5-9 7-9 7 4 12 17Q0 22-12 17L-7 4Z" fill="#c89a56" ${outline}/>
 <path d="M-6-9-11-8-10-1-5 0ZM6-9 11-8 10-1 5 0Z" fill="#8f6a47" stroke="#49352e"/>
 <path d="M-10 8Q0 6 10 8L9 11Q0 10-9 11Z" fill="#9c5748"/>
 <path d="M-4 11Q0 12 5 10L5 15Q-1 17-4 14Z" fill="#e0b273" stroke="#8e6241"/>
 <circle cx="-5" cy="-1" r="1.25" fill="#f4dfa8"/><circle cx="5" cy="-1" r="1.25" fill="#f4dfa8"/>`),
 'gear-field-satchel-01':P('gear','back.attach',`<path d="M-12-7-9-9 12 15 9 18Z" fill="#b97846" ${outline}/>
 <path d="M4 12Q10 11 18 14L17 24Q11 28 4 24Z" fill="#bd8550" ${outline}/>
 <path d="M5 13Q12 14 18 14L17 19Q11 21 4 18Z" fill="#d09d60" stroke="#6a4732" stroke-width="1"/>
 <rect x="10" y="17" width="3" height="4" rx=".6" fill="#ead59c" stroke="#76523b" stroke-width=".75"/>`),
 'gear-workshop-square-01':P('gear','grip.right',`<path d="M-2-3 17-3 18 2 4 2 4 14-2 14Z" fill="#e0b179" ${outline}/>
 <path d="M6-2 6 0M9-2 9 0M12-2 12 0M1 5 3 5M1 8 3 8" stroke="#886641" stroke-width=".9" ${line}/>`)
};

/* R2 v2 directional extensions; canonical part IDs remain the v1 values. */
const D=['S','E','N','W'];
const P0=['idle','measure'];
const variants = {};
const putVariant=(id,dir,body)=>{ (variants[id]??={})[dir]=body; };
for(const id of Object.keys(art)) putVariant(id,'S',art[id].svg);

putVariant('body-adult-01','N',`<path d="M53 64Q64 69 75 64L78 81 78 101 70 102 65 83H61L58 102 49 101 51 81Z" fill="#85715c" ${outline}/>
 <path d="M55 75h5m8 0h5m-10 1v5" stroke="#6d5543" ${line}/>
 <path d="M51 44Q47 44 44 50L38 66Q33 75 38 77H43L47 71 51 59 55 49Z M77 44Q81 44 84 50L90 66Q95 75 90 77H85L81 71 77 59 73 49Z" fill="currentColor" ${outline}/>
 <path d="M57 38H71L71 47 64 50 57 46Z" fill="currentColor" ${outline}/>
 <path d="M55 44Q63 46 72 44Q82 45 84 55L77 59 75 56 77 67Q64 70 51 67L53 56 49 60 43 55Q46 46 55 44Z" fill="#e7d4af" ${outline}/>
 <path d="M54 63Q64 65 75 64M64 49v11" stroke="#b39a78" ${line}/>
 <path d="M49 100 58 100 59 105Q60 109 55 109H47Q44 109 45 105Z M70 100 79 100 83 105Q84 109 80 109H73Q69 109 69 106Z" fill="#6f513c" ${outline}/>
 <path d="M48 106h9m14 0h9" stroke="#d4ab7f" ${line}/>`);
putVariant('body-child-01','N',`<path d="M54 75Q64 78 74 75L76 92 74 102 68 102 64 88 61 99 60 102 53 101 52 89Z" fill="#8e7a63" ${outline}/>
 <path d="M55 86h4m9 0h4" stroke="#6d5543" ${line}/>
 <path d="M54 61Q50 61 47 65L43 78Q41 83 44 87H48L52 81 55 70Z M74 61Q78 61 81 65L85 78Q87 83 84 87H80L76 81 73 70Z" fill="currentColor" ${outline}/>
 <path d="M58 56H70L70 63 64 65 58 63Z" fill="currentColor" ${outline}/>
 <path d="M55 62Q64 64 72 62Q79 62 80 71L75 74 73 72 74 81Q64 84 53 81L54 72 51 74 48 71Q48 66 55 62Z" fill="#eedebc" ${outline}/>
 <path d="M55 77q8 2 16 0" stroke="#bea47d" ${line}/>
 <path d="M53 100 61 101 62 106Q62 109 57 109H51Q48 109 49 106Z M67 101 75 100 79 106Q80 109 76 109H70Q66 109 66 106Z" fill="#70543f" ${outline}/>
 <path d="M52 106h8m8 0h8" stroke="#d4ab7f" ${line}/>`);
putVariant('body-adult-01','E',`<path d="M56 49Q54 47 51 53L51 64 54 72Q57 76 62 73L61 68 60 57 62 52Z" fill="currentColor" ${outline}/>
 <path d="M56 64 69 64 71 78 68 94 68 103 59 103 59 88 57 78Z" fill="#77634f" ${outline}/>
 <path d="M61 65 74 64 77 76 76 85 72 101 62 102 64 85 61 78Z" fill="#957b61" ${outline}/>
 <path d="M68 80 65 88m6 7 4-10" stroke="#6d5240" ${line}/>
 <path d="M59 99 68 101 68 103 72 105Q73 109 68 109H58Q55 109 55 106Z" fill="#624a3a" ${outline}/>
 <path d="M64 99 73 100 74 103 79 105Q81 109 77 109H63Q60 109 60 105Z" fill="#795844" ${outline}/>
 <path d="M66 105h10" stroke="#d9b184" ${line}/>
 <path d="M60 39H70L71 45 65 51 60 47Z" fill="currentColor" ${outline}/>
 <path d="M61 44Q69 44 73 48L77 55 74 61 73 67Q64 71 56 67L57 59 54 56 55 49Z" fill="#ead9b7" ${outline}/>
 <path d="M72 50Q76 54 75 60L77 72Q79 76 76 79L72 78 69 72 67 61 67 54Z" fill="currentColor" ${outline}/>
 <path d="M68 50q6 0 8 5l-1 7-8-1Z" fill="#e4d2a6" ${outline}/>`);
putVariant('body-child-01','E',`<path d="M57 65Q53 63 52 68L52 76 54 83Q55 86 60 84L61 81 59 70 63 66Z" fill="currentColor" ${outline}/>
 <path d="M57 79 67 79 68 92 66 101 57 103 59 92Z" fill="#77624e" ${outline}/>
 <path d="M63 80 73 79 74 91 70 102 62 103 63 93Z" fill="#917960" ${outline}/>
 <path d="M57 101 66 100 68 103 71 105Q72 109 68 109H55Q52 109 54 105Z" fill="#624b3b" ${outline}/>
 <path d="M63 101 71 100 74 104 78 105Q80 109 75 109H62Q59 109 60 106Z" fill="#795944" ${outline}/>
 <path d="m66 105 9 1" stroke="#dcb688" ${line}/>
 <path d="M60 56H70L70 63 65 67 60 63Z" fill="currentColor" ${outline}/>
 <path d="M60 62Q69 62 73 66L76 72 72 75 73 81Q63 85 56 80L57 74 54 71Z" fill="#f0dfba" ${outline}/>
 <path d="M72 68Q76 71 75 76L77 83Q77 87 73 87L70 85 67 78 67 71Z" fill="currentColor" ${outline}/>
 <path d="M68 67q6 0 8 5l-1 5-8-1Z" fill="#e4d1a6" ${outline}/>`);

putVariant('head-oval-01','N',`<path d="M-13-16Q-19-18-18-12-17-6-12-8M13-16Q19-18 18-12 17-6 12-8" fill="currentColor" ${outline}/>
 <path d="M-12-26Q-8-32 1-31 10-30 14-23 16-16 12-9L7-3 0 0-7-3-13-9Q-17-19-12-26Z" fill="currentColor" ${outline}/>`);
putVariant('head-round-01','N',`<path d="M-14-16Q-21-18-19-12-18-7-13-8M14-16Q21-18 19-12 18-7 13-8" fill="currentColor" ${outline}/>
 <path d="M-14-25Q-10-32 1-31 13-30 15-21 17-14 13-8 9-2 3-1Q-1 1-7-2-14-5-15-13-17-20-14-25Z" fill="currentColor" ${outline}/>`);
putVariant('head-oval-01','E',`<path d="M-10-25Q-6-31 2-31 9-31 12-25L13-19 16-16 12-14 12-8Q9-3 4-2L0 0-6-3-11-8-13-16Q-14-21-10-25Z" fill="currentColor" ${outline}/>
 <path d="M-2-16Q-6-20-8-14-8-10-4-9L-2-11" fill="currentColor" ${outline}/>
 <path d="M-6-14q2-1 2 1" stroke="#885d44" stroke-width="1" ${line}/>`);
putVariant('head-round-01','E',`<path d="M-13-24Q-9-32 2-31 11-31 13-22L13-19 16-16 13-14 13-9Q11-3 5-2L1 0-6-2-12-8Q-16-15-13-24Z" fill="currentColor" ${outline}/>
 <path d="M-2-16Q-7-20-8-14-8-10-3-9L-2-11" fill="currentColor" ${outline}/>`);
putVariant('face-calm-01','E',`<path d="M5-19q3-2 6-1" stroke="#5b3b2e" stroke-width="1.7" ${line}/><ellipse cx="8.4" cy="-15.3" rx="1.2" ry="1.9" fill="#503831"/>
 <path d="M8.4-9q1.5 1.3 3.6-.3" stroke="#6e443a" stroke-width="1.25" ${line}/>`);
putVariant('face-smile-01','E',`<path d="M5-19q3-2 6-1.4 M6.5-15q1.5-2.2 3.4-.3" stroke="#5b3b2e" stroke-width="1.65" ${line}/>
 <path d="M7.6-9.1q2.4 1.2 4.8-.7-1.1 3.3-3.8 3Z" fill="#754037" stroke="#55352d" stroke-width=".6"/>`);
putVariant('hair-pinesweep-01','N',`<path d="M-15-13-16-20-18-22Q-17-30-7-31L-9-35Q-3-35 1-32Q8-35 13-29 17-28 16-21L15-13 11-7 7-8 4-5 0-7-4-5-8-8-11-7Z" fill="#76533f" ${outline}/>
 <path d="M-12-16q2-8 7-12m2 20q3-9 5-19m5 19q4-8 3-18" stroke="#aa7b54" stroke-width="1.05" ${line}/>`);
putVariant('hair-sidecap-01','N',`<path d="M-15-12-16-24Q-15-34-4-34 8-36 15-28L16-16 12-8 8-8 4-5 0-8-5-6-9-8-12-8Z" fill="#65483b" ${outline}/>
 <path d="M-17-25Q-16-33-9-36 1-38 12-33L17-25Q6-22-2-24-10-23-17-25Z" fill="#6f8a7a" ${outline}/>
 <path d="M-15-25Q4-22 15-25" stroke="#344e44" stroke-width="1.4" ${line}/>
 <path d="M-3-34Q6-36 11-31" stroke="#b4bfa0" stroke-width="1.2" ${line}/>`);
putVariant('hair-pinesweep-01','E',`<path d="M-13-11-16-18-15-24-18-23Q-16-30-10-31L-12-34Q-6-35-3-32Q3-35 8-31L15-27 12-24 7-23 3-21 2-25-4-22-5-17-10-14-10-9Z" fill="#77543d" ${outline}/>
 <path d="M-12-26Q-6-31 0-28M-12-15l6-8" stroke="#b88656" stroke-width="1.1" ${line}/>`);
putVariant('hair-sidecap-01','E',`<path d="M-14-11-16-21Q-15-30-7-31 6-34 12-25L13-20 8-22 1-22-3-17-8-13-9-9Z" fill="#604438" ${outline}/>
 <path d="M-16-23Q-15-34-4-36 5-38 13-30L14-25 19-24 18-22 14-21 5-24-7-23Z" fill="#72917f" ${outline}/>
 <path d="M-11-29Q-6-34 3-33" stroke="#b3bda0" stroke-width="1.2" ${line}/>`);
putVariant('outer-tide-jacket-01','N',`<path d="M-6-9-14-6-18 0-14 7-11 6-12 18Q0 20 12 18L11 6 14 7 18 0 14-6 6-9 0-7Z" fill="#527d76" ${outline}/>
 <path d="M-12-5Q0 2 12-5M0-5V16M-10 14q9 2 20 0" stroke="#3c6259" stroke-width="1.3" ${line}/>
 <path d="M-6-9q6 2 12 0l-1 3q-6 2-11 0Z" fill="#a9ad8d"/>`);
putVariant('outer-gold-apron-01','N',`<path d="M-12 8Q0 7 12 8L12 17Q0 21-12 17Z" fill="#c19257" ${outline}/>
 <path d="M-7-9 8 11M7-9-8 11" stroke="#7e5940" stroke-width="3.5" ${line}/>
 <path d="M-11 10Q0 10 11 9L11 13Q0 12-11 13Z" fill="#a0614b" ${outline}/>
 <path d="M-2 11Q0 7 4 11L3 14-1 15Z" fill="#d08958" stroke="#5c4131" stroke-width="1"/>`);
putVariant('outer-tide-jacket-01','E',`<path d="M-5-9Q4-11 9-6L12 1 10 5 8 4 10 16Q0 20-9 16L-8 5-11 3-10-4Z" fill="#587f73" ${outline}/>
 <path d="M3-5q7 0 9 6l-2 6-8-2Z" fill="#6c9486" ${outline}/>
 <path d="M-6-6 0-3 2 2M-7 14q7 2 15 0" stroke="#385b50" stroke-width="1.35" ${line}/>`);
putVariant('outer-gold-apron-01','E',`<path d="M0-9 3-10 6-2 9 0 10 9 12 16Q4 20-5 16L-3 10 1 10 3 2Z" fill="#c89a56" ${outline}/>
 <path d="M-7 7q8 2 16-1l1 3q-9 3-16 1Z" fill="#a56554" stroke="#624334" stroke-width="1.1"/>
 <path d="M2 12 9 11 9 15 2 17Z" fill="#dfb27a" stroke="#8a6243" stroke-width=".85"/>`);

putVariant('gear-field-satchel-01','N',`<path d="M12-7 9-9-12 15-9 18Z" fill="#b17d51" ${outline}/>
 <path d="M-4 12Q-10 11-18 14L-17 24Q-11 28-4 24Z" fill="#b88251" ${outline}/>
 <path d="M-5 13Q-12 14-18 14L-17 19Q-11 21-4 18Z" fill="#d09d60" stroke="#744f39" stroke-width="1"/>
 <rect x="-13" y="17" width="3" height="4" rx=".6" fill="#ead59c" stroke="#76523b" stroke-width=".75"/>`);
putVariant('gear-field-satchel-01','E',`<path d="M3-7-1-8-8 13-5 15Z" fill="#ad754d" ${outline}/>
 <path d="M-5 10Q-10 9-16 12L-14 22Q-10 24-4 22Z" fill="#bc8d5a" ${outline}/>
 <path d="M-4 12-15 12-14 17-5 16Z" fill="#d9a972" stroke="#754d34" stroke-width="1"/>
 <path d="M-10 15h2v3h-2Z" fill="#e5ce9c" stroke="#765640" stroke-width=".8"/>`);

const raisePath = {
 ADULT:'M54 45Q49 43 46 47L42 55 41 57 37 56Q33 56 33 60Q33 64 38 64L45 63 50 61 54 54Z',
 CHILD:'M55 62Q51 60 48 64L46 70 43 72 39 72Q36 72 37 75Q37 79 41 79L48 77 53 74 57 68Z',
};
const oldArm = {
 ADULT:'M51 44Q47 44 44 50L39 62 35 70Q32 75 37 77L43 77 46 72 50 60 55 50Z',
 CHILD:'M54 61Q50 60 47 65L44 77 41 82Q41 87 45 87 49 88 51 82L55 70Z',
};
const stages=['ADULT','CHILD'];
const movedBody=Object.fromEntries(stages.map(s=>{
 const src=art[profiles[s].body].svg;
 if(!src.includes(oldArm[s])) throw Error('source arm missing '+s);
 return [profiles[s].body,src.replace(oldArm[s],raisePath[s])];
}));
const palettes = {'skin-sand-a':'#d79b71','skin-clay-b':'#9c664d'};
const styles = {
 tide: {head:'head-oval-01',hair:'hair-pinesweep-01',face:'face-calm-01',outer:'outer-tide-jacket-01',gear:'gear-field-satchel-01',palette:'skin-sand-a'},
 kiln: {head:'head-round-01',hair:'hair-sidecap-01',face:'face-smile-01',outer:'outer-gold-apron-01',gear:'gear-workshop-square-01',palette:'skin-clay-b'}
};
const slots=['head','hair','face','outer','gear'];
const ids=Object.keys(art);
const esc = s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const placements = { ADULT: {
 S:[64,43,64,53,39,74,89,74], N:[64,43,64,53,89,74,39,74], E:[65,43,65,53,76,76,59,71], W:[63,43,63,53,69,71,52,76]
}, CHILD:{
 S:[64,59,64,68,45,84,83,84], N:[64,59,64,68,83,84,45,84], E:[65,59,65,68,74,84,58,82], W:[63,59,63,68,70,82,54,84]
}};
const handDepth = {S:{left:'near',right:'near'},N:{left:'near',right:'near'},E:{left:'far',right:'near'},W:{left:'near',right:'far'}};
function anchors(stage,dir,pose='idle'){
 const [nx,ny,cx,cy,rx,ry,lx,ly]=placements[stage][dir];
 const p=profiles[stage],a=p.anchors,headScale=p.headScale;
 const footLeftRight={
   ADULT:{S:[75,53],N:[53,75],E:[62,71],W:[57,66]},
   CHILD:{S:[72,56],N:[56,72],E:[61,69],W:[59,67]}
 };
 const [fl,fr]=footLeftRight[stage][dir];
 const eye=(localX,localY)=>[+(nx+localX*headScale).toFixed(3),+(ny+localY*headScale).toFixed(3)];
 return {
   'foot.center':[64,109], 'foot.left':[fl,108], 'foot.right':[fr,108], neck:[nx,ny],
   'head.center':eye(0,-15), hairline:eye(0,-24),
   'eye.left':dir==='S'?eye(5.5,-14.5):dir==='W'?eye(-8.4,-15.3):null,
   'eye.right':dir==='S'?eye(-5.5,-14.5):dir==='E'?eye(8.4,-15.3):null,
   mouth:dir==='N'?null:eye(dir==='E'?9:dir==='W'?-9:0,-9),
   'wardrobe.chest':[cx,cy], 'wardrobe.waist':[cx,a['wardrobe.waist'][1]],
   'shoulder.left':dir==='S'?a['shoulder.right']:dir==='N'?a['shoulder.left']:[cx+(dir==='W'?-4:-6),cy-5],
   'shoulder.right':dir==='S'?a['shoulder.left']:dir==='N'?a['shoulder.right']:[cx+(dir==='E'?4:6),cy-5],
   'grip.left':[lx,ly], 'grip.right':pose==='measure'?(stage==='ADULT'?[37,60]:[41,75]):[rx,ry],
   'back.attach':[cx,cy],
 };
}
const handFlip=(dir,hand)=>dir==='E'?1:dir==='W'?-1:dir==='N'?(hand==='right'?1:-1):(hand==='right'?-1:1);
const glyph = (id,dir,pose='idle')=> id+'--'+dir+(pose==='measure'?'--measure':'');
function variant(id,dir,pose='idle'){
 const role=art[id].role;
 if(pose==='measure'&&role==='body') return movedBody[id];
 if(role==='gear'&&id==='gear-workshop-square-01') return dir==='S'?variants[id].S:null;
 if(role==='face'&&dir==='N') return null;
 if(dir==='W'){
   const pre=role==='body'?'translate(128 0) scale(-1 1)':'scale(-1 1)';
   return variants[id].E===undefined?null:'<g transform="'+pre+'">'+variants[id].E+'</g>';
 }
 return variants[id][dir]??null;
}
const partDefs = [];
const mParts={};
mkdirSync(path.join(here,'parts'),{recursive:true});
for(const id of ids){
 const artDef=art[id], body=artDef.role==='body';
 const age=body?[id.includes('adult')?'ADULT':'CHILD']:stages;
 const partsArePhysicalHand = id==='gear-workshop-square-01';
 const all={};
 for(const dir of D){
  const data=variant(id,dir);
  if(data===null){
    all[dir]=partsArePhysicalHand?{reuse:'S',flag:'canonical-sided-gear; transform by explicit physical hand'}:{hidden:true,reason:'rear-facing face occluded'};
    continue;
  }
  const symbol=glyph(id,dir), file='parts/'+symbol+'.svg', at=body?'0 0':'64 64';
  partDefs.push('<g id="'+symbol+'">'+data+'</g>');
  put(file,svg(128,128,'<g id="'+symbol+'" transform="translate('+at+')" style="color:#d79b71">'+data+'</g>'));
  all[dir]={file,symbol,origin:body?[0,0]:[64,64],bake:dir==='W'?'explicit-side-reflection':'authored'};
 }
 if(body){
  const symbol=glyph(id,'S','measure'),data=variant(id,'S','measure'),file='parts/'+symbol+'.svg';
  partDefs.push('<g id="'+symbol+'">'+data+'</g>');
  put(file,svg(128,128,'<g id="'+symbol+'" style="color:#d79b71">'+data+'</g>'));
  all.S.measure={file,symbol,origin:[0,0],bake:'authored-right-arm-raised'};
 }
 mParts[id]={slot:artDef.role,compatibleStages:age,variants:all};
}
const defs='<defs>'+partDefs.join('\n')+'</defs>';
const manifests=Object.fromEntries(stages.map(stage=>[stage,{
 idleDirections:Object.fromEntries(D.map(dir=>[dir,{anchors:anchors(stage,dir),handDepth:handDepth[dir],
   carryOrientation:{left:handFlip(dir,'left'),right:handFlip(dir,'right')},
   drawOrder:['contact-shadow','far-equipment','body','head','face-if-visible','hair','outer','near-equipment'],
   equipmentVisibility:{satchelHip:'anatomical-left',satchelDepth:dir==='E'?'far':'near'},
   body:profiles[stage].body,headScale:profiles[stage].headScale,outerScale:profiles[stage].clothScale,handScale:profiles[stage].gripScale
 }])),
 authoredTestPoses:{measure:{direction:'S',anchors:anchors(stage,'S','measure'),hand:'right',
   compatibleGear:'gear-workshop-square-01',bodySymbol:glyph(profiles[stage].body,'S','measure'),
   inGame:false,durationMs:null,meaning:'right hand lifts a workshop square to compare a dry gauge, no assertion of real interaction or progress'}}
}]));
const manifest={
 artRigVersion:'r2.art.proof.directional.v2', lifecycleIntegration:'none',
 stagePolicy:'ADULT and CHILD authored. Unsupported TEEN unavailable; never auto-fit to an adult silhouette.',
 directions:'S faces camera, N away, E screen-right, W screen-left. Physical equipment hand never changes when a variant is reflected.',
 cell:[128,128], pivot:[64,109], paletteIds:palettes, stablePartIds:ids, roles:manifests, parts:mParts, presets:styles,
 limitations:['Editable offline proof, no moving clips, production atlas or registry IDs.',
 'Pose measure is authored for South/right square only. No server transitions or age changes.',
 'A split human face layer, expanded equipment palettes, author identity art and actual camera integration need art and versioned adapter review.']
};
put('r2-directional-layer-manifest-v2.json',JSON.stringify(manifest,null,2)+'\n');

function svg(w,h,body){
 return '<svg xmlns="'+N+'" xmlns:xlink="http://www.w3.org/1999/xlink" width="'+w+'" height="'+h+'" viewBox="0 0 '+w+' '+h+'">'+body+'</svg>\n';
}
function use(id,at,scale=1,fx=1,rot=0){
 return '<use href="#'+id+'" xlink:href="#'+id+'" transform="translate('+at.join(' ')+') rotate('+rot+') scale('+(scale*fx)+' '+scale+')"/>';
}
function compose(stage,dir,pose,style,physicalHand,shadow=true) {
 if(!stages.includes(stage)||!D.includes(dir)||!P0.includes(pose)||!['left','right'].includes(physicalHand)
    ||!Object.hasOwn(palettes,style.palette)
    ||!slots.every(k=>Object.hasOwn(mParts,style[k])&&mParts[style[k]].slot===k&&mParts[style[k]].compatibleStages.includes(stage))) throw Error('unreviewed style');
 if(pose==='measure'&&(dir!=='S'||physicalHand!=='right'||style.gear!=='gear-workshop-square-01')) throw Error('unreviewed pose');
 const r=profiles[stage], a=anchors(stage,dir,pose);
 const depth=handDepth[dir][physicalHand], held=style.gear==='gear-workshop-square-01';
 const gear=held
  ? use(glyph(style.gear,'S'),a['grip.'+physicalHand],r.gripScale,handFlip(dir,physicalHand),pose==='measure'?12:0)
  : use(glyph(style.gear,dir),a['back.attach'],r.clothScale);
 const far=held?depth==='far':dir==='E';
 const face=dir==='N'?'':use(glyph(style.face,dir),a.neck,r.headScale);
 const shadowNode=shadow?'<ellipse cx="64" cy="110" rx="'+(dir==='E'||dir==='W'?16:stage==='CHILD'?18:23)+'" ry="3" fill="#574035" opacity=".18"/>':'';
 return '<g style="color:'+palettes[style.palette]+'">'+shadowNode+(far?gear:'')+use(glyph(r.body,dir,pose),[0,0])
  +use(glyph(style.head,dir),a.neck,r.headScale)+face+use(glyph(style.hair,dir),a.neck,r.headScale)
  +use(glyph(style.outer,dir),a['wardrobe.chest'],r.clothScale)+(far?'':gear)+'</g>';
}
function placed(x,y,size,g) {return '<g transform="translate('+x+' '+y+') scale('+(size/128)+')">'+g+'</g>';}
const label=(x,y,text,cls='small')=>'<text x="'+x+'" y="'+y+'" class="'+cls+'">'+esc(text)+'</text>';
const css='<style>text{font-family:Noto Sans,sans-serif;fill:#503c32} .title{font-size:29px;font-weight:700}.sub{font-size:14px}.label{font-size:15px;font-weight:700}.small{font-size:12px}.pin{fill:#91554a;font-size:11px;font-weight:700}</style>';

// Clean 1x proof: 60, 90 and 120 CSS px scale, not rendered by or loaded into a game.
let board='<rect width="926" height="886" rx="14" fill="#f7ebd6"/><path d="M28 83H898" stroke="#bca68c"/>';
board+=label(32,44,'R2  /  DIRECTIONAL HUMAN KIT v2','title')
 +label(32,67,'Four rest views · authored back, explicit side reflection · adult and child · 1× CSS-size study','sub');
for(const [row,stage] of stages.entries()){
 const y=row*378+105, outfit=row===0?styles.tide:styles.kiln;
 board+=label(21,y+24,stage,'label');
 for(const [k,sz] of [120,90,60].entries()) board+=label(28,y+[109,236,329][k],sz+' px','small');
 for(const [col,dir] of D.entries()){
  const x=110+col*192;
  board+='<rect x="'+x+'" y="'+y+'" width="174" height="345" rx="10" fill="'+(col%2?'#ebd9b7':'#eee6cd')+'" stroke="#c8ad8a"/>';
  board+=label(x+12,y+23,({'S':'S · front','E':'E · near-right','N':'N · back','W':'W · far-right'})[dir],'label');
  for(const [k,sz] of [120,90,60].entries()){
   const py=y+[35,175,270][k],line=(py+sz*109/128).toFixed(2);
   board+='<path d="M'+(x+10)+' '+line+'H'+(x+164)+'" stroke="#ad9476" stroke-dasharray="3 4" opacity=".68"/>';
   board+=placed(x+(174-sz)/2,py,sz,compose(stage,dir,'idle',outfit,'right'));
  }
 }
}
board+=label(32,858,'S / E / N / W · 128×128 cell · feet (64,109) · plain static art proof, not an integrated atlas','sub');
put('r2-v2-direction-scale-proof.svg',svg(926,886,defs+css+board));

let motion='<rect width="926" height="397" rx="14" fill="#f4e8d3"/><path d="M28 76H898" stroke="#bca68c"/>';
motion+=label(32,40,'R2  /  PHYSICAL HAND & MEASURE POSE','title')
 +label(32,62,'Anatomical right stays right when facing away or when the asset turns; S test pose only.','sub');
const handCards=[
 ['ADULT','E','idle','right','East · R near'],['ADULT','W','idle','right','West · R far'],
 ['ADULT','S','idle','right','Adult · rest'],['ADULT','S','measure','right','Adult · measure'],
 ['CHILD','S','idle','right','Child · rest'],['CHILD','S','measure','right','Child · measure'],
 ['ADULT','W','idle','left','West · L near']
];
for(const [i,[s,d,p,h,title]] of handCards.entries()){
 const x=18+i*128,y=102,sz=120,py=152;
 motion+='<rect x="'+x+'" y="'+y+'" width="123" height="247" rx="9" fill="'+(p==='measure'?'#e4d6b3':'#efe3c7')+'" stroke="#c2a785"/>';
 motion+=label(x+8,y+21,title,'small');
 motion+=placed(x+1,py,sz,compose(s,d,p,styles.kiln,h));
 const a=anchors(s,d,p)['grip.'+h], ax=x+1+a[0]*sz/128,ay=py+a[1]*sz/128, fy=py+109*sz/128;
 motion+='<path d="M'+(x+9)+' '+fy+'H'+(x+114)+'" stroke="#9f8367" stroke-dasharray="3 4"/>';
 motion+='<circle cx="'+ax+'" cy="'+ay+'" r="3.7" fill="none" stroke="#a44b42" stroke-width="1.45"/>';
 motion+=label(x+9,291,h==='right'?'R grip':'L grip','pin');
 motion+=label(x+9,317,p==='measure'?'raised on dry station':'foot line held','small');
}
motion+=label(32,377,'Circle = verified artwork grip annotation only · no live hydraulic, authority, animation or frame event','sub');
put('r2-v2-hand-and-pose-proof.svg',svg(926,397,defs+css+motion));

const cells=[];
for(const [row,s] of ['ADULT','CHILD','ADULT','CHILD'].entries()) {
 const profile=row<2?styles.tide:styles.kiln;
 for(const [col,d] of D.entries()) for(const [j,h] of ['right','left'].entries()){
  cells.push(placed((col*2+j)*128,row*128,128,compose(s,d,'idle',profile,h)));
 }
}
const pairs=[['ADULT','idle'],['ADULT','measure'],['CHILD','idle'],['CHILD','measure']];
for(const [col,[s,p]] of pairs.entries()) cells.push(placed(col*128,512,128,compose(s,'S',p,styles.kiln,'right')));
put('r2-v2-qa-grid.svg',svg(1024,640,defs+cells.join('\n')));

const map={dirs:D,stages,roles:manifests,partIds:ids,palettes,presets:styles,parts:mParts,opts:Object.fromEntries(slots.map(k=>[k,ids.filter(id=>art[id].role===k)]))};
const idempotentInit=compose('ADULT','S','idle',styles.tide,'right');
const script=`
const M=${JSON.stringify(map)};
const F=['stage','dir','pose','hand','palette','head','hair','face','outer','gear'];
const I=Object.fromEntries(F.map(k=>[k,document.getElementById(k)]));
const values={stage:M.stages,dir:M.dirs,pose:['idle','measure'],hand:['right','left'],palette:Object.keys(M.palettes),...M.opts};
for(const [k,vs] of Object.entries(values)) for(const v of vs) I[k].add(new Option(v,v));
const badge=document.getElementById('reason');
const status=document.getElementById('facts');
const n=(tag,attrs)=>{const v=document.createElementNS('http://www.w3.org/2000/svg',tag); Object.entries(attrs).forEach(([k,p])=>v.setAttribute(k,p));return v;};
const gu=(id,at,scale=1,fx=1,rot=0)=>n('use',{href:'#'+id,transform:'translate('+at.join(' ')+') rotate('+rot+') scale('+(scale*fx)+' '+scale+')'});
const s=(id,dir,p='idle')=>id+'--'+dir+(p==='measure'?'--measure':'');
function draw(){
 const t=Object.fromEntries(F.map(k=>[k,I[k].value]));
 if(!Object.entries(values).every(([k,list])=>list.includes(t[k]))) return;
 const profile=M.roles[t.stage], r=profile.idleDirections[t.dir];
 const test=profile.authoredTestPoses.measure, pose=t.pose==='measure';
 if(pose && (t.dir!==test.direction || t.hand!==test.hand || t.gear!==test.compatibleGear)){
  badge.textContent='这组没有校尺姿势。先选南向、右手、木角尺；下图保留上一次经验证的组合。'; return;
 }
 badge.textContent='独立美术原型 · 不改变道具、背包和角色。';
 const a=(pose?test:r).anchors, held=t.gear==='gear-workshop-square-01';
 const gear=held?gu(s(t.gear,'S'),a['grip.'+t.hand],r.handScale,r.carryOrientation[t.hand],pose?12:0)
   :gu(s(t.gear,t.dir),a['back.attach'],r.outerScale);
 const far=held?r.handDepth[t.hand]==='far':r.equipmentVisibility.satchelDepth==='far';
 const sprite=n('g',{color:M.palettes[t.palette]});
 sprite.append(n('ellipse',{cx:64,cy:110,rx:t.dir==='E'||t.dir==='W'?16:t.stage==='CHILD'?18:23,ry:3,fill:'#574035',opacity:.18}));
 if(far) sprite.append(gear);
 sprite.append(gu(pose?test.bodySymbol:s(r.body,t.dir),[0,0]),gu(s(t.head,t.dir),a.neck,r.headScale));
 if(t.dir!=='N') sprite.append(gu(s(t.face,t.dir),a.neck,r.headScale));
 sprite.append(gu(s(t.hair,t.dir),a.neck,r.headScale),gu(s(t.outer,t.dir),a['wardrobe.chest'],r.outerScale));
 if(!far) sprite.append(gear);
 document.querySelectorAll('.visible').forEach(el=>el.replaceChildren(sprite.cloneNode(true)));
 status.textContent=JSON.stringify({stage:t.stage,direction:t.dir,pose:t.pose,feet:a['foot.center'],head:t.head,hair:t.hair,face:t.dir==='N'?null:t.face,
   outer:t.outer,gear:t.gear,hand:held?t.hand:null,grip:held?a['grip.'+t.hand]:null,depth:far?'far':'near'},null,2);
}
function preset(name){Object.entries(M.presets[name]).forEach(([k,v])=>I[k].value=v);}
F.forEach(k=>I[k].addEventListener('change',draw));
document.getElementById('work').addEventListener('click',()=>{preset('kiln');I.pose.value='measure';I.dir.value='S';I.hand.value='right';draw()});
document.getElementById('rest').addEventListener('click',()=>{I.pose.value='idle';draw()});
preset('tide');draw();`;
const html=`<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>R2 四向人形试装 v2</title><style>body{font:16px/1.5 system-ui,sans-serif;background:#fbefd9;color:#2a211e;max-width:780px;margin:20px auto;padding:0 12px}
fieldset{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;border:1px solid #957c57;background:#fff6e4;border-radius:12px}
label{display:grid} select,button{font:inherit;min-height:44px} button{margin:.3em 0}
.views{display:flex;gap:12px;flex-wrap:wrap} figure{margin:0;padding:10px;background:#eadaae;border-radius:12px}
figure:nth-child(even){color:#fff4d8;background:#333a49} svg{display:block} pre{white-space:pre-wrap;overflow-wrap:anywhere}</style>
<h1>R2 人形四向试装与校尺姿势</h1><p>原创可编辑源件，成人与儿童。离线，无法呼叫游戏或模型。</p>
<fieldset><legend>选择朝向、身体和衣饰</legend>${[['stage','年龄'],['dir','朝向'],['pose','姿势'],['hand','物理手'],['palette','肤色'],['head','头型'],['hair','发帽'],['face','面容'],['outer','外衣'],['gear','装备']].map(([k,v])=>'<label for="'+k+'">'+v+'<select id="'+k+'"></select></label>').join('')}</fieldset>
<button id="work">南向右手校尺</button> <button id="rest">回待机</button><p id="reason" aria-live="polite"></p>
<div class="views">${[60,90,120].map(sz=>'<figure><svg aria-label="组合人形" width="'+sz+'" height="'+sz+'" viewBox="0 0 128 128" xmlns:xlink="http://www.w3.org/1999/xlink"><g class="visible">'+idempotentInit+'</g></svg><figcaption>'+sz+' CSS 像素</figcaption></figure>').join('')}</div>
<svg width="0" height="0" aria-hidden="true" xmlns:xlink="http://www.w3.org/1999/xlink">${defs}</svg>
<h2>已验证的局部锚</h2><pre id="facts" aria-live="polite"></pre><script>${script}</script></html>`;
put('r2-v2-offline-direction-demo.html',html);
console.log('Original directional vector files:',partDefs.length,'| IDs unchanged:',ids.length,'| raster test cells:',cells.length);
