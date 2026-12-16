import { DataTexture, Group, NearestFilter, Sprite, SpriteMaterial, SRGBColorSpace } from 'three';
import { createR2ActorSpriteStage } from '../../client/src/three/r2_actor_sprite_stage.ts';
import { createR2ActorPngRuntimeDecoder } from '../../client/src/three/r2_actor_png_runtime_decode.ts';
import manifest from '../../assets/r2/actor-atlas-v1/rects.json';
import humanUrl from '../../assets/r2/actor-atlas-v1/human-flat.png?url';
import creatureUrl from '../../assets/r2/actor-atlas-v1/creatures.png?url';

const THREE = { DataTexture, Group, NearestFilter, Sprite, SpriteMaterial, SRGBColorSpace };

function supported() {
  return globalThis.isSecureContext && typeof globalThis.crypto?.subtle?.digest === 'function'
    && typeof globalThis.createImageBitmap === 'function' && typeof globalThis.OffscreenCanvas === 'function';
}

async function exactPng(asset, size, signal) {
  const url = new URL(asset, document.baseURI);
  if (url.origin !== location.origin || !['http:', 'https:'].includes(url.protocol)) {
    throw new Error('Expected a supplied same-origin package asset');
  }
  const res = await fetch(url, { mode: 'same-origin', credentials: 'omit', redirect: 'error', signal });
  if (!res.ok || !res.body) throw new Error('Actor PNG is unavailable');
  const reader = res.body.getReader();
  const bytes = new Uint8Array(size);
  let read = 0, complete = false;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      if (!(part.value instanceof Uint8Array) || part.value.length > size - read) {
        throw new Error('Actor PNG exceeds its package byte bound');
      }
      bytes.set(part.value, read);
      read += part.value.length;
    }
    if (read !== size) throw new Error('Actor PNG differs from its package byte length');
    complete = true;
    return bytes;
  } finally {
    if (!complete) await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

async function verifyArt() {
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), 12000);
  let stage = null;
  try {
    const [human, creatures] = await Promise.all([
      exactPng(humanUrl, 95835, timeout.signal),
      exactPng(creatureUrl, 216843, timeout.signal),
    ]);
    stage = await createR2ActorSpriteStage(THREE, manifest, { human, creatures }, createR2ActorPngRuntimeDecoder());
    if (!stage) throw new Error('Atlas approval or decode failed');
    const foot = { x: 0, y: 0, z: 0 };
    const adult = stage.mount({ source: 'r2-reviewed-static-art', kind: 'human',
      look: { stage: 'ADULT', look: 'tide', direction: 'S', pose: 'idle', physicalHand: null } }, foot, 1);
    const creature = stage.mount({ source: 'r2-reviewed-static-art', kind: 'creature',
      look: { kind: 'jelly-king', pose: 'idle', sample: 1 } }, foot, 1);
    if (!adult || !creature) throw new Error('Approved static art projections did not mount');
  } finally {
    clearTimeout(timer);
    timeout.abort();
    stage?.dispose();
  }
}

const button = document.getElementById('verify-r2-art');
const status = document.getElementById('r2-art-status');
button.addEventListener('click', async () => {
  if (!supported()) {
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
