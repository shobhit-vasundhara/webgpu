// Drives the player's car in a browser test by pressing real keys, since the game never drives for the player.
// Reads the road through window.__app, so the page must come from the dev server.
// Usage: const stop = driveKeys(page); ... await stop();
export function driveKeys(p) {
  let on = true; const held = new Set();
  const key = async (k, down) => { if (down === held.has(k)) return; down ? held.add(k) : held.delete(k); await (down ? p.keyboard.down(k) : p.keyboard.up(k)); };
  const loop = (async () => {
    let k = 0, slow = 0, back = 0;
    while (on) {
      try {
        const s = await p.evaluate(() => {
          const R = window.__app?.race; if (!R) return null;
          const c = R.view.local.car, t = R.session.sim.track, n = t.count, i = Math.max(0, c.state.hint), v = Math.max(0, c.tel.speed), P = c.body.translation(), q = c.body.rotation();
          const fx = 2 * (q.x * q.z + q.w * q.y), fz = 1 - 2 * (q.x * q.x + q.y * q.y), j = (i + Math.round((8 + v * 0.5) / t.step)) % n, x = t.px[j] - P.x, z = t.pz[j] - P.z;
          let far = 0; for (let d = 0; d < 20 + v * 2.4; d += t.step) far = Math.max(far, Math.abs(t.curvature[(i + Math.round(d / t.step)) % n]));
          return { ang: Math.atan2(x * fz - z * fx, x * fx + z * fz), v, far, go: R.session.sim.tick > R.session.sim.startTick + 90 };
        });
        if (s) {
          k = k === 0 ? (Math.abs(s.ang) > 0.05 ? Math.sign(s.ang) : 0) : s.ang * k < 0.02 ? 0 : k;
          slow = s.go && s.v < 1.5 ? slow + 1 : 0; if (slow > 40) { back = 30; slow = 0; }
          const over = s.v - Math.sqrt(22 / Math.max(s.far, 1e-4)), rev = back-- > 0;
          await key('KeyA', rev ? k < 0 : k > 0); await key('KeyD', rev ? k > 0 : k < 0); await key('KeyW', !rev && over < 1); await key('KeyS', rev || over > 3);
        }
      } catch { /* the page reloaded or closed */ }
      await new Promise((r) => setTimeout(r, 25));
    }
    for (const k of [...held]) await key(k, false).catch(() => undefined);
  })();
  return () => { on = false; return loop; };
}
