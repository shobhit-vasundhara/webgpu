import type * as THREE from 'three/webgpu';

/** three.js sends each changed value of a uniform buffer to WebGL on its own, about five uploads per draw. Every one crosses
 *  into the browser's GPU process and, on Windows, through its Direct3D layer. Sending the span that covers them all in
 *  one go is a few hundred bytes more and far fewer calls. */
export function oneUpload(renderer: THREE.WebGPURenderer) {
  const b = renderer.backend as any, send = b.updateBinding;
  b.updateBinding = function (binding: { updateRanges?: { start: number; count: number }[] }) {
    const r = binding.updateRanges;
    if (r && r.length > 1) {
      let from = Infinity, to = 0;
      for (const { start, count } of r) { if (start < from) from = start; if (start + count > to) to = start + count; }
      // three.js keeps and reuses its range objects, so this one is new.
      r.length = 1; r[0] = { start: from, count: to - from };
    }
    return send.call(this, binding);
  };
}
