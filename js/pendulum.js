/* ============================================================
   The balancing robot: physics, controller and buttons.

   Pitch/position: inverted pendulum on a cart, semi-implicit Euler
   at 240 Hz, full-state feedback u = k1*x + k2*x' + k3*th + k4*th'.
   Vertical: body and wheels as two masses joined by a spring-damper
   leg, so the robot can leave the ground and land again.
   Driving: velocity control. The keys set a speed; plan() turns it into
   a lean, a wheel speed and a force that belong together, and feedback
   only cleans up what is left. The wheels steer differentially, and
   js/course.js supplies ground and walls.

   No drawing happens here: the 3D scene (js/scene.js) reads
   window.robot every frame.
   ============================================================ */
(function () {
  "use strict";

  /* ---------------- parameters ---------------- */
  var G = 9.81;
  var M_CART = 1.0;      // cart + wheels [kg]
  var M_POLE = 0.35;     // body [kg]
  var L_HALF = 0.45;     // pole half-length [m]
  var U_MAX = 25;        // actuator saturation [N]
  var B_CART = 0.6;      // viscous friction on cart [N·s/m]
  var B_POLE = 0.012;    // pivot friction [N·m·s]
  var H = 1 / 240;       // physics step [s]
  var WHEEL_R = 0.14;    // wheel radius [m]

  var LEG = 0.50;        // standing leg length, axle to hip [m]
  var LEG_W2 = 380;      // leg stiffness / body mass [1/s²]
  var LEG_C = 13;        // leg damping / body mass [1/s]
  var LEG_MIN = 0.30, LEG_MAX = 0.62;
  var WHEEL_RATIO = 0.35;   // wheel mass / body mass
  var DROP_H = 0.6;     // how high the crane lifts it [m]
  var HANG = 0.60;       // leg length while hanging [m]
  var T_HOOK = 0.8, T_HOIST = 1.5, T_HOLD = 0.6;    // crane timing [s]

  var TH_CRASH = 0.95;   // past this the controller gives up [rad]
  var TH_FLOOR = 1.00;   // front or rear knee touches the ground [rad]

  var I_BODY = 4 / 3 * M_POLE * L_HALF * L_HALF;    // body about the axle [kg·m²]
  var I_WHEEL = 0.006;   // both wheels [kg·m²]
  var SPIN_MAX = 45;     // wheel speed limit in the air [rad/s]

  var TRACK = 0.42;      // half the distance between the wheels [m]
  var V_MAX = 3.4;       // top driving speed [m/s]
  var A_MAX = 4.0;       // driving acceleration [m/s²]
  var SNAP = 10;         // how quickly it takes up a lean [rad/s]
  var ELL = 4 / 3 * L_HALF;                         // axle to centre of percussion [m]
  var YAW_MAX = 2.6;     // turning rate [rad/s]
  var CROUCH = 0.33, PUSH = 0.62, TUCK = 0.38;      // leg set-points of a jump [m]

  /* ---------------- state ---------------- */
  var s = { x: 0, v: 0, th: 0.03, w: 0 };
  var home = 0;                                     // world position of x = 0
  var phi = 0, phiV = 0;                            // wheel angle, rate
  var yw = 0, vw = 0, yb = LEG, vb = 0;             // axle and hip heights
  var lift = 0, hookFrom = LEG;                     // crane clock [s], 0 = not in use
  var crane = 0;                                    // hook position: 0 out of sight, 1 on the robot
  var k = { k1: 3.0, k2: 6.0, k3: 55, k4: 12 };
  var kd = { v: 11.5, th: 105, w: 24.7 };            // driving: LQR on speed, pitch, pitch rate
  var cut = false;                                  // controller switched off
  var u = 0;
  var phase = "balancing";                          // balancing | down | rising
  var timer = 0, riseFrom = 0;
  var paused = false;
  /* driving: s.x becomes the position error, pos the place in the world */
  var driving = false;
  var keys = { fwd: 0, turn: 0, jump: false };
  var pos = { x: 0, z: 0, yaw: 0 }, yawV = 0, roll = 0;
  var split = 0, flex = 0;                          // left wheel above right; how much of it the legs take up
  var ref = { y: 0, a: 0, j: 0, v: 0, th: 0, w: 0, f: 0 };   // the plan, see plan()
  var ground = 0, slope = 0;                        // under the axle
  var legRef = LEG, legK = 1, jump = "", jumpT = 0, airT = 0;
  var run = { got: 0, time: 0, air: 0, done: false };
  var stats = { time: 0, shoves: 0, falls: 0, drops: 0 };

  function control(airborne) {
    if (driving) {
      var eth = s.th - ref.th, ew = s.w - ref.w, att = kd.th * eth + kd.w * ew;
      /* in the air only the attitude terms make sense */
      var f = airborne ? att : att + kd.v * (s.v - ref.v) + ref.f + B_CART * s.v + (M_CART + M_POLE) * G * slope;
      return Math.max(-U_MAX, Math.min(U_MAX, f));
    }
    if (cut) return 0;
    return Math.max(-U_MAX, Math.min(U_MAX, k.k1 * s.x + k.k2 * s.v + k.k3 * s.th + k.k4 * s.w));
  }

  function stepVertical() {
    if (lift > 0) {
      lift += H;
      crane = Math.min(1, lift / T_HOOK);
      if (lift > T_HOOK) {                          // on the hook: body first, then the wheels
        var q = Math.min(1, (lift - T_HOOK) / T_HOIST);
        yb = hookFrom + (DROP_H + HANG - hookFrom) * q * q * (3 - 2 * q);
        yw = Math.max(0, yb - HANG);
        vw = vb = 0;
        s.th *= 0.985; s.w *= 0.97; s.v *= 0.985;
        if (lift > T_HOOK + T_HOIST + T_HOLD) lift = 0;
        return;
      }
      hookFrom = yb;
    } else if (crane > 0) crane = Math.max(0, crane - H / 0.9);
    var leg = yb - yw;
    var f = LEG_W2 * legK * (legRef + G / (LEG_W2 * legK) - leg) - LEG_C * (vb - vw);
    vb += (f - G) * H;
    vw += (-f / WHEEL_RATIO - G) * H;
    yb += vb * H;
    yw += vw * H;
    if (yw <= ground) { yw = ground; if (vw < slope * s.v) vw = slope * s.v; }
    leg = yb - yw;
    if (leg < LEG_MIN) { yb = yw + LEG_MIN; if (vb < vw) vb = vw; }
    if (leg > LEG_MAX) { yb = yw + LEG_MAX; if (vb > vw) vb = vw = (vb + WHEEL_RATIO * vw) / (1 + WHEEL_RATIO); }
  }

  /* hold to crouch, release to push off, tuck in the air, reach for the ground */
  function stepJump() {
    var air = yw > ground + 0.002;
    jumpT += H;
    if (!jump) {
      if (keys.jump && !air && phase === "balancing") { jump = "crouch"; jumpT = 0; }
    } else if (jump === "crouch") {
      legRef += (CROUCH - legRef) * 0.05;
      if (!keys.jump && jumpT > 0.13) { jump = "push"; jumpT = 0; }
    } else if (jump === "push") {
      legRef = PUSH; legK = 1.35;
      if (air && yb - yw > 0.59) { jump = "air"; jumpT = 0; }   // not on a wheel bounce
      else if (jumpT > 0.3) jump = "";
    } else {
      legK = 1;
      legRef += ((vb > -0.6 ? TUCK : LEG + 0.03) - legRef) * 0.04;
      if (!air && jumpT > 0.05) jump = "";
    }
    if (!jump) { legK = 1; legRef += (LEG - legRef) * 0.06; }
    if (air) { airT += H; } else { if (airT > 0.15) run.air = airT; airT = 0; }
  }

  /* The point ELL above the axle obeys y'' = g·tan(th) whatever the wheels do
     (the pendulum's flat output). So plan the speed of that point smoothly and
     read everything else off it: the lean is y''/g and never starts out the
     wrong way, and the wheels roll back just as far as that lean needs. */
  function plan(cmd, air) {
    var want = air ? 0 : Math.max(-A_MAX, Math.min(A_MAX, (cmd - ref.y - ref.a * 2 / SNAP) * 3.2));
    var snap = SNAP * SNAP * (want - ref.a) - 2 * SNAP * ref.j;
    ref.j += snap * H; ref.a += ref.j * H; ref.y += ref.a * H;
    var c2 = 1 / (1 + ref.a * ref.a / G / G), thA = snap / G * c2;
    ref.th = Math.atan(ref.a / G);
    ref.w = ref.j / G * c2;
    ref.v = ref.y - ELL * ref.w;
    ref.f = (M_CART + M_POLE) * (ref.a - ELL * thA) + M_POLE * L_HALF * thA;
  }
  function clearPlan(v) { ref.y = v; ref.a = ref.j = ref.th = ref.w = ref.f = 0; ref.v = v; }

  function stepDrive() {
    var C = window.course, up = phase === "balancing";
    var air = yw > ground + 0.002;
    if (up) plan(keys.fwd * V_MAX, air); else clearPlan(0);
    yawV += ((up ? keys.turn * YAW_MAX : 0) - yawV) * (air ? 0.004 : 0.035);
    pos.yaw += yawV * H;

    var fx = Math.cos(pos.yaw), fz = -Math.sin(pos.yaw);
    pos.x += fx * s.v * H; pos.z += fz * s.v * H;

    /* walls: one circle per wheel, one for the chassis */
    [[1, 0.13, yw - split / 2], [-1, 0.13, yw + split / 2], [0, 0.3, yb - 0.05]].forEach(function (c) {
      var hit = C.wall(pos.x - fz * c[0] * TRACK, pos.z + fx * c[0] * TRACK, c[1], c[2]);
      if (!hit) return;
      pos.x += hit.x * hit.depth; pos.z += hit.z * hit.depth;
      var n = hit.x * fx + hit.z * fz, into = -n * s.v;
      if (into > 0) {                               // wheels stop, the body does not
        s.w += (s.v > 0 ? 1 : -1) * Math.min(2.6, into * Math.abs(n) * 0.9);
        s.v += n * into * 1.15;
        yawV -= c[0] * into * (s.v > 0 ? -1 : 1) * -1.2;
      }
      if (into > 0) clearPlan(s.v);                 // no leaning into a wall
    });

    /* loose spools */
    C.spools.forEach(function (p) {
      if (yw > 0.09) return;
      [1, 0, -1].forEach(function (side) {
        var dx = C.origin.x + p.x - (pos.x - fz * side * TRACK), dz = C.origin.z + p.z - (pos.z + fx * side * TRACK);
        if (side === 0) return;
        var d = Math.hypot(dx, dz) || 1e-6, gap = p.r + 0.13 - d;
        if (gap <= 0) return;
        dx /= d; dz /= d;
        p.x += dx * gap; p.z += dz * gap;
        var push = Math.max(0, (fx * dx + fz * dz) * s.v) * 1.35 + 0.1;
        p.vx = dx * push; p.vz = dz * push; s.v *= 0.96;
      });
    });
    C.stepSpools(H);

    /* what each wheel stands on */
    var R = C.support(pos.x - fz * TRACK, pos.z + fx * TRACK, yw - split / 2), L = C.support(pos.x + fz * TRACK, pos.z - fx * TRACK, yw + split / 2);
    ground = (R.h + L.h) / 2;
    slope = ((R.gx + L.gx) * fx + (R.gz + L.gz) * fz) / 2;
    /* one wheel higher: that leg shortens and the other reaches, which keeps
       the body level; it tilts by whatever is beyond their travel */
    split += air ? -split * 0.02 : (L.h - R.h - split) * 0.2;
    var leg = yb - yw, room = 2 * Math.max(0, Math.min(LEG_MAX - leg, leg - LEG_MIN));
    flex += (Math.max(-room, Math.min(room, split)) - flex) * 0.2;
    roll = Math.atan2(split - flex, 2 * TRACK);

    C.pulleys.forEach(function (p) {
      if (p.got || !up) return;
      if (Math.hypot(C.origin.x + p.x - pos.x, C.origin.z + p.z - pos.z) < 0.55 && p.y - yw - 0.5 < 0.42 && p.y - yw - 0.5 > -0.7) {
        p.got = true; run.got++;
        if (run.got === C.pulleys.length) run.done = true;
      }
    });
    if (run.got && !run.done) run.time += H;
    stepJump();
  }

  function step() {
    if (driving) stepDrive();
    if (phase === "rising") {
      timer += H;
      var k = Math.min(1, timer / 1.0);
      s.th = riseFrom * (1 - k * k * (3 - 2 * k));
      s.w = 0; s.v = 0; u = 0;
      stepVertical();
      if (k === 1) phase = "balancing";
      return;
    }

    stepVertical();
    var airborne = yw > ground + 0.002;
    u = phase === "balancing" ? control(airborne) : 0;

    /* In the air there is nothing to push against. The motors only spin the
       wheels up, and the reaction turns the body the other way. */
    var F = airborne ? 0 : u - B_CART * s.v - (M_CART + M_POLE) * G * slope;
    var g = airborne ? 0 : G;
    var sin = Math.sin(s.th), cos = Math.cos(s.th);
    var Mtot = M_CART + M_POLE;

    var temp = (F + M_POLE * L_HALF * s.w * s.w * sin) / Mtot;
    var thAcc = (g * sin - cos * temp) /
                (L_HALF * (4 / 3 - M_POLE * cos * cos / Mtot));
    thAcc -= B_POLE * s.w / (M_POLE * L_HALF * L_HALF);
    var xAcc = temp - M_POLE * L_HALF * thAcc * cos / Mtot;
    if (airborne) {
      var spin = Math.max(-SPIN_MAX, Math.min(SPIN_MAX, phiV + u * WHEEL_R / I_WHEEL * H)) - phiV;
      phiV += spin;
      thAcc = -I_WHEEL * spin / H / I_BODY;
      xAcc = 0;
    }

    s.v += xAcc * H;
    if (!driving) s.x += s.v * H;                   // driving: pos keeps the place instead
    s.w += thAcc * H;
    s.th += s.w * H;

    if (!airborne) phiV = s.v / WHEEL_R;
    phi += phiV * H;

    if (phase === "balancing") {
      stats.time += H;
      if (Math.abs(s.th) > TH_CRASH || Math.abs(s.x) > 60) {
        phase = "down"; timer = 0; stats.falls++;
      }
    } else {
      if (Math.abs(s.th) > TH_FLOOR) {              // chassis hits the ground
        s.th = Math.sign(s.th) * TH_FLOOR;
        s.w *= -0.25;
        s.v *= 0.9;
      }
      s.v *= 0.985;
      timer += H;
      if (timer > 1.3) {
        phase = "rising"; timer = 0; riseFrom = s.th; cut = false;
        if (!driving) home += s.x;
        s.x = 0; s.v = 0;              // home is wherever it landed
      }
    }
  }

  /* ---------------- disturbances ---------------- */
  function shove(dir) {
    if (phase !== "balancing" || driving || lift > T_HOOK) return false;
    stats.shoves++;
    s.w += dir * 1.6;
    s.v += dir * 0.5;
    vb -= 0.5;                                      // the legs feel it too
    return true;
  }
  function drop() {
    if (driving || phase !== "balancing" || yw > 0.002 || lift > 0) return;
    stats.drops++;
    lift = H;
  }
  function reset() {
    s.x = 0; s.v = 0; s.th = (Math.random() - 0.5) * 0.06; s.w = 0;
    u = 0; yw = vw = vb = 0; yb = LEG; lift = crane = 0; phase = "balancing"; timer = 0;
    ground = slope = roll = split = flex = yawV = 0; clearPlan(0); legRef = LEG; legK = 1; jump = ""; airT = 0; cut = false;
  }

  /* ---------------- driving ---------------- */
  function drive(on) {
    reset();
    driving = on;
    keys.fwd = keys.turn = 0; keys.jump = false;
    if (paused) $("pendulum-pause").click();
    restart();
  }
  function restart() {                              // back to the start of the course
    if (driving) reset();
    window.course.reset();
    pos.x = home; pos.z = 0; pos.yaw = 0;
    run.got = 0; run.time = 0; run.air = 0; run.done = false;
  }

  /* ---------------- controls ---------------- */
  function $(id) { return document.getElementById(id); }
  $("shove-left").addEventListener("click", function () { shove(-1); });
  $("shove-right").addEventListener("click", function () { shove(1); });
  $("drop").addEventListener("click", drop);
  $("cut").addEventListener("click", function () {  // gravity does the rest
    if (phase !== "balancing" || lift > 0) return;
    cut = true;
    if (Math.abs(s.w) < 0.3) s.w = s.th < 0 ? -0.3 : 0.3;
  });
  $("pendulum-pause").addEventListener("click", function () {
    paused = !paused;
    this.textContent = paused ? "Run" : "Pause";
    this.setAttribute("aria-pressed", String(paused));
  });

  /* ---------------- readouts ---------------- */
  function status() {
    if (paused) return "paused";
    if (phase === "down") return "fell over";
    if (phase === "rising") return "getting back up";
    if (cut) return "on its own";
    if (lift > T_HOOK + T_HOIST) return "hanging from the crane";
    if (lift > T_HOOK) return "being lifted";
    if (lift > 0) return "about to be lifted";
    return yw > ground + 0.002 ? (driving ? "airborne" : "falling") : "balancing";
  }
  function clock(t) {
    var m = Math.floor(t / 60), sec = Math.floor(t % 60);
    return m ? m + " min " + sec + " s" : sec + " s";
  }
  function put(id, text) { var el = $(id); if (el && el.textContent !== text) el.textContent = text; }

  function report() {
    put("r-state", status());
    put("r-falls", String(stats.falls));
    put("s-time", clock(stats.time));
    put("s-shoves", stats.shoves + (stats.shoves === 1 ? " shove" : " shoves"));
    put("s-falls", stats.falls === 1 ? "once" : stats.falls + " times");
    if (driving) {
      put("d-got", run.got + " / " + window.course.pulleys.length);
      put("d-time", run.time.toFixed(1) + " s");
      put("d-speed", Math.abs(s.v).toFixed(1) + " m/s");
      put("d-air", run.air.toFixed(2) + " s");
      put("d-state", run.done ? "course cleared" : status());
    }
  }

  /* ---------------- main loop ---------------- */
  var last = performance.now(), acc = 0;
  function frame(now) {
    requestAnimationFrame(frame);
    var dt = Math.min((now - last) / 1000, 0.05);
    last = now;
    if (!paused) {
      acc += dt;
      while (acc >= H) { step(); acc -= H; }
    }
    report();
  }
  requestAnimationFrame(frame);

  /* read by js/scene.js; also handy from the console */
  window.robot = {
    pose: function () {
      return { x: driving ? pos.x : home + s.x, z: pos.z, yaw: pos.yaw, roll: roll, flex: flex, home: home, driving: driving,
               th: s.th, phi: phi, turn: pos.yaw * TRACK / WHEEL_R, crane: crane, axle: yw, leg: yb - yw, u: u, phase: phase };
    },
    state: function () { return { x: s.x, v: s.v, th: s.th, w: s.w, u: u, phase: phase, yw: yw, stats: stats }; },
    step: function (n) { for (var i = 0; i < n; i++) step(); },
    shove: shove, drop: drop, reset: reset,
    drive: drive, restart: restart, keys: keys, run: run
  };
})();
