/* ============================================================
   The obstacle course at the end of the page: layout and collision
   geometry. No drawing (js/scene.js) and no robot physics
   (js/pendulum.js) in here.

   Coordinates are metres from where the robot stands when you arrive:
   x is straight ahead, z is to its right, a turns a piece around the
   vertical axis. Move, add or delete lines freely.
   ============================================================ */
(function () {
  "use strict";

  /* boxes: l along local x, w across, h tall.  ramps rise from 0 to h along local x */
  var solids = [
    { kind: "beam", x: 10.5, z: 0,    a: 0, l: 0.14, w: 2.4, h: 0.12 },
    { kind: "beam", x: 14,   z: 0,    a: 0, l: 0.14, w: 2.4, h: 0.20 },
    /* up the ramp, over the table, off the end */
    { kind: "ramp", x: 19,   z: 0,    a: 0, l: 3.0,  w: 1.8, h: 0.75 },
    { kind: "box",  x: 22.1, z: 0,    a: 0, l: 3.2,  w: 1.8, h: 0.75 },
    /* two steps to hop up */
    { kind: "box",  x: 21.1, z: -7,   a: 0, l: 4.6,  w: 2.4, h: 0.18 },
    { kind: "box",  x: 17.6, z: -7,   a: 0, l: 2.4,  w: 2.4, h: 0.34 },
    /* a kicker with a beam to clear */
    { kind: "ramp", x: 11.5, z: -7,   a: Math.PI, l: 1.8, w: 1.6, h: 0.42 },
    { kind: "beam", x: 9.2,  z: -7,   a: 0, l: 0.14, w: 2.4, h: 0.30 },
    /* crates to steer around */
    { kind: "box",  x: 4.6,  z: -6.0, a: 0.3,  l: 0.6, w: 0.6, h: 0.6 },
    { kind: "box",  x: 3.0,  z: -8.1, a: -0.2, l: 0.6, w: 0.6, h: 0.6 },
    { kind: "box",  x: 1.2,  z: -6.3, a: 0.7,  l: 0.6, w: 0.6, h: 0.6 }
  ];
  /* the rooftop: parapets all round, a stairhouse and plant along the far side.
     Drawn by js/scene.js; anything of kind "wall" stops the robot like a crate. */
  var deck = { x0: -30, x1: 40, z0: -24, z1: 16, wall: 0.95 };
  [[(deck.x0 + deck.x1) / 2, deck.z0, deck.x1 - deck.x0, 0.3], [(deck.x0 + deck.x1) / 2, deck.z1, deck.x1 - deck.x0, 0.3],
   [deck.x0, (deck.z0 + deck.z1) / 2, 0.3, deck.z1 - deck.z0], [deck.x1, (deck.z0 + deck.z1) / 2, 0.3, deck.z1 - deck.z0]]
    .forEach(function (p) { solids.push({ kind: "wall", part: "parapet", x: p[0], z: p[1], a: 0, l: p[2], w: p[3], h: deck.wall }); });
  solids.push({ kind: "wall", part: "stairs", x: 5, z: -21, a: 0, l: 5, w: 3.6, h: 2.9 },
              { kind: "wall", part: "plant", x: -6.5, z: -22, a: 0, l: 3.2, w: 1.7, h: 1.7 },
              { kind: "wall", part: "plant", x: -11, z: -22, a: 0, l: 3.2, w: 1.7, h: 1.7 },
              { kind: "wall", part: "plant", x: 33, z: -21.6, a: 0, l: 4.4, w: 2, h: 2.1 });
  /* lamp posts */
  var lamps = [[-21, -19], [12.5, -11], [30.8, -11], [14, 6], [33, 6]];
  lamps.forEach(function (p) { solids.push({ kind: "wall", part: "lamp", x: p[0], z: p[1], a: 0, l: 0.3, w: 0.3, h: 4.4 }); });

  /* loose cable spools, like the ones on the lab floor: they slide when hit */
  var spools = [[3.4, 0.55], [5.2, -0.55], [7, 0.55], [26.5, -2.2], [27.1, -3.1], [26.2, -3.9], [6.6, -7.4]]
    .map(function (p) { return { x0: p[0], z0: p[1], x: p[0], z: p[1], vx: 0, vz: 0, a: 0, r: 0.17 }; });
  /* pulleys to collect; y is the height of the disc */
  var pulleys = [[4.3, 0, 0.5], [8.6, 0, 0.5], [14, 0, 1.05], [22.6, 0, 1.25], [27.4, -3.2, 0.5], [17.6, -7, 0.9], [9.2, -7, 1.15], [2.6, -6.9, 0.5]]
    .map(function (p) { return { x: p[0], z: p[1], y: p[2], got: false }; });

  var origin = { x: 0, z: 0 };
  solids.forEach(function (s) { s.c = Math.cos(s.a); s.s = Math.sin(s.a); });

  function local(s, x, z) {
    var dx = x - origin.x - s.x, dz = z - origin.z - s.z;
    return { u: dx * s.c - dz * s.s, v: dx * s.s + dz * s.c };
  }
  function top(s, u) {
    return s.kind === "ramp" ? s.h * Math.max(0, Math.min(1, u / s.l + 0.5)) : s.h;
  }

  /* Highest surface under a point that something at height y stands on,
     and its gradient. Surfaces more than a small step above y are walls. */
  function support(x, z, y) {
    var out = { h: 0, gx: 0, gz: 0 };
    for (var i = 0; i < solids.length; i++) {
      var s = solids[i], p = local(s, x, z);
      if (Math.abs(p.u) > s.l / 2 || Math.abs(p.v) > s.w / 2) continue;
      var h = top(s, p.u);
      if (h > y + 0.05 || h <= out.h) continue;
      var g = s.kind === "ramp" ? s.h / s.l : 0;
      out = { h: h, gx: g * s.c, gz: -g * s.s };
    }
    return out;
  }

  /* Deepest wall contact of a circle whose underside is at height y. */
  function wall(x, z, r, y) {
    var best = null;
    for (var i = 0; i < solids.length; i++) {
      var s = solids[i], p = local(s, x, z), L = s.l / 2, W = s.w / 2;
      var qu = Math.max(-L, Math.min(L, p.u)), qv = Math.max(-W, Math.min(W, p.v));
      if (top(s, qu) <= y + 0.05) continue;
      var du = p.u - qu, dv = p.v - qv, d = Math.hypot(du, dv), nu, nv, depth;
      if (d >= r) continue;
      if (d > 1e-6) { nu = du / d; nv = dv / d; depth = r - d; }
      else if (L - Math.abs(p.u) < W - Math.abs(p.v)) { nu = p.u < 0 ? -1 : 1; nv = 0; depth = L - Math.abs(p.u) + r; }
      else { nu = 0; nv = p.v < 0 ? -1 : 1; depth = W - Math.abs(p.v) + r; }
      if (!best || depth > best.depth) best = { depth: depth, x: nu * s.c + nv * s.s, z: -nu * s.s + nv * s.c };
    }
    return best;
  }

  function stepSpools(dt) {
    spools.forEach(function (p, i) {
      var v = Math.hypot(p.vx, p.vz);
      if (!v) return;
      var k = Math.max(0, v - 2.6 * dt) / v;                    // sliding friction
      p.vx *= k; p.vz *= k;
      p.x += p.vx * dt; p.z += p.vz * dt; p.a += v * dt * 3;
      var hit = wall(origin.x + p.x, origin.z + p.z, p.r, 0);
      if (hit) {
        p.x += hit.x * hit.depth; p.z += hit.z * hit.depth;
        var n = p.vx * hit.x + p.vz * hit.z;
        if (n < 0) { p.vx -= 1.5 * n * hit.x; p.vz -= 1.5 * n * hit.z; }
      }
      spools.forEach(function (q, j) {
        if (i === j) return;
        var dx = q.x - p.x, dz = q.z - p.z, d = Math.hypot(dx, dz) || 1e-6;
        if (d >= p.r + q.r) return;
        dx /= d; dz /= d;
        var rel = (p.vx - q.vx) * dx + (p.vz - q.vz) * dz;
        q.x += dx * (p.r + q.r - d); q.z += dz * (p.r + q.r - d);
        if (rel > 0) { p.vx -= rel * dx; p.vz -= rel * dz; q.vx += rel * dx; q.vz += rel * dz; }
      });
    });
  }

  function reset() {
    spools.forEach(function (p) { p.x = p.x0; p.z = p.z0; p.vx = p.vz = p.a = 0; });
    pulleys.forEach(function (p) { p.got = false; });
  }

  window.course = { deck: deck, lamps: lamps, solids: solids, spools: spools, pulleys: pulleys, origin: origin,
                    support: support, wall: wall, stepSpools: stepSpools, reset: reset };
})();
