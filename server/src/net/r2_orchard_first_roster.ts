/** Explicit content choice for a fresh Orchard. These are the R2 founders,
 * never aliases for a V1 save or evidence of a shift. Keep visitor feet free. */
import { defineOrchardRoster } from './r2_orchard_residents.ts';

export const ORCHARD_FIRST_ROSTER=defineOrchardRoster('orchard-roster@1',[
  {
    id:'r2-orchard-hezi',name:'禾子',origin:'new-adult',home:{x:18,y:12},
    lines:[
      '给明早留的那一粒，我用蓝线缝在袋角。摸着线头，就不会送错。',
      '麦穗干没干，听它们在掌心里碰一碰就知道了。',
      '我在晒场留了一小块空地。等雨停了，先把最湿的那袋摊开。',
    ],
  },
  {
    id:'r2-orchard-laojiang',name:'老浆',origin:'new-adult',home:{x:10,y:10},
    lines:[
      '听，两座磨的声音隔了半拍。我喜欢站在这儿听它们一问一答。',
      '河边那根歪木桩是我的水尺。最底下一道刻痕，得等枯水才看得着。',
      '两只轮子各吃各的水。西边水花再大，东边也得亲自瞧一眼。',
    ],
  },
  {
    id:'r2-orchard-ferryman',name:'渡工',origin:'new-adult',home:{x:34,y:12},
    lines:[
      '水太深，就从三角缺口指的上堤走。回头看，还能望见两座磨。',
      '我把秤单夹在干木板里，河风卷不走，湿气也不容易钻进去。',
      '夜里看不清袋口的结。你先把粮带好，天亮再来找我。',
    ],
  },
]);
