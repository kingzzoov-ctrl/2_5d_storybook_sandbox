/** The browser can construct the view only after its trusted embedding
 * host hands it the already-bound local controls port and proper scene roots.
 * This module doesn't discover, transport or manufacture that authority.
 */
import { DataTexture, Group, NearestFilter, Sprite, SpriteMaterial, SRGBColorSpace } from 'three';
import { bindDawnCreekLocalActor } from '../../client/src/three/r2_dawn_creek_local_actor.ts';
import { createR2ActorPngRuntimeDecoder } from '../../client/src/three/r2_actor_png_runtime_decode.ts';
import manifest from '../../assets/r2/actor-atlas-v1/rects.json';
import humanUrl from '../../assets/r2/actor-atlas-v1/human-flat.png?url';
import creatureUrl from '../../assets/r2/actor-atlas-v1/creatures.png?url';

const THREE = Object.freeze({ DataTexture, Group, NearestFilter, Sprite, SpriteMaterial, SRGBColorSpace });
const MODE = 'in-process-r2-browser-local-mount@1';

export function r2CandidateArtSupported() {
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

export async function readR2CandidateArt() {
  if (!r2CandidateArtSupported()) throw new Error('Native secure-context actor readback unavailable');
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), 12000);
  try {
    const [human, creatures] = await Promise.all([
      exactPng(humanUrl, 95835, timeout.signal),
      exactPng(creatureUrl, 216843, timeout.signal),
    ]);
    // #755/#744 hash the exact bytes and validate the corpus before they are
    // accepted. Reading the static assets is not authentication or a join.
    return { three: THREE, manifest, png: { human, creatures }, decode: createR2ActorPngRuntimeDecoder() };
  } finally {
    clearTimeout(timer);
    timeout.abort();
  }
}

export async function mountR2BrowserLocalActor(mode, { port, keyboard, roots } = {}) {
  if (mode !== MODE) throw new Error('Explicit R2 candidate mount required');
  if (typeof port?.read !== 'function' || typeof port.send !== 'function' || typeof port.close !== 'function' ||
      typeof keyboard?.addEventListener !== 'function' || typeof keyboard.removeEventListener !== 'function' ||
      !roots?.['dawn-town'] || !roots?.['creek-bay'] || roots['dawn-town'] === roots['creek-bay'] ||
      typeof roots['dawn-town'].add !== 'function' || typeof roots['creek-bay'].add !== 'function') {
    throw new Error('An installer-bound local port, controls and distinct scene roots are required');
  }
  // No art traffic for a closed or absent session. An actual trusted owner
  // supplied the capability; this browser entry has no authority to open one.
  if (port.read().status !== 'live') return null;
  const candidate = await readR2CandidateArt();
  return bindDawnCreekLocalActor('in-process-dawn-creek-actor@1', port, keyboard, { ...candidate, roots });
}
