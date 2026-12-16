import { createR2ActorSpriteStage } from '../../client/src/three/r2_actor_sprite_stage.ts';
import { readR2CandidateArt, r2CandidateArtSupported } from './local-mount.mjs';

async function verifyArt() {
  let stage = null;
  try {
    const art = await readR2CandidateArt();
    stage = await createR2ActorSpriteStage(art.three, art.manifest, art.png, art.decode);
    if (!stage) throw new Error('Atlas approval or decode failed');
    const foot = { x: 0, y: 0, z: 0 };
    const adult = stage.mount({ source: 'r2-reviewed-static-art', kind: 'human',
      look: { stage: 'ADULT', look: 'tide', direction: 'S', pose: 'idle', physicalHand: null } }, foot, 1);
    const creature = stage.mount({ source: 'r2-reviewed-static-art', kind: 'creature',
      look: { kind: 'jelly-king', pose: 'idle', sample: 1 } }, foot, 1);
    if (!adult || !creature) throw new Error('Approved static art projections did not mount');
  } finally {
    stage?.dispose();
  }
}

const button = document.getElementById('verify-r2-art');
const status = document.getElementById('r2-art-status');
button.addEventListener('click', async () => {
  if (!r2CandidateArtSupported()) {
    status.textContent = '当前安全上下文或浏览器缺少素材核验能力。房间未连接。';
    return;
  }
  button.disabled = true;
  status.textContent = '正在核验素材。房间未连接。';
  try {
    await verifyArt();
    status.textContent = '两张审核图集已核验；仅创建并释放脱离场景的美术对象。房间未连接。';
  } catch {
    status.textContent = '素材未通过核验，请检查候选包或网络后重试。房间未连接。';
  } finally {
    button.disabled = false;
  }
});
