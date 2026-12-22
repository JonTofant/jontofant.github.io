/* ============================================================
   The balancing robot: physics, controller and controls.

   Pitch/position: inverted pendulum on a cart, semi-implicit Euler
   at 240 Hz, full-state feedback u = k1*x + k2*x' + k3*th + k4*th'.
   Vertical: body and wheels as two masses joined by a spring-damper
   leg, so the robot can leave the ground and land again.
   Driving: the same controller tracks a moving reference, the wheels
   steer differentially, and js/course.js supplies ground and walls.

   No drawing happens here except the small trace plot. The 3D scene
   (js/scene.js) reads window.robot every frame.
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
  var DROP_H = 0.85;     // height of the "drop" button [m]

  var TH_CRASH = 0.95;   // past this the controller gives up [rad]
  var TH_FLOOR = 1.00;   // front or rear knee touches the ground [rad]

  var I_BODY = 4 / 3 * M_POLE * L_HALF * L_HALF;    // body about the axle [kg·m²]
  var I_WHEEL = 0.006;   // both wheels [kg·m²]
  var SPIN_MAX = 45;     // wheel speed limit in the air [rad/s]

  var TRACK = 0.42;      // half the distance between the wheels [m]
  var V_MAX = 3.4;       // top driving speed [m/s]
  var A_MAX = 3.6;       // driving acceleration [m/s²]
  var YAW_MAX = 2.6;     // turning rate [rad/s]
  var CROUCH = 0.33, PUSH = 0.62, TUCK = 0.38;      // leg set-points of a jump [m]
  var DRIVE_GAINS = { k1: 3.0, k2: 6.0, k3: 55, k4: 12 };

  /* ---------------- state ---------------- */
  var s = { x: 0, v: 0, th: 0.03, w: 0 };
  var home = 0;                                     // world position of x = 0
  var phi = 0, phiV = 0;                            // wheel angle, rate
  var yw = 0, vw = 0, yb = LEG, vb = 0;             // axle and hip heights
  var lift = 0;                                     // > 0 while being hoisted
  var gains = { k1: 3.0, k2: 6.0, k3: 55, k4: 12 };
  var mode = "linear";
  var u = 0;
  var phase = "balancing";                          // balancing | down | rising
  var timer = 0, riseFrom = 0;
  var paused = false;
  /* driving: s.x becomes the position error, pos the place in the world */
  var driving = false;
  var keys = { fwd: 0, turn: 0, jump: false };
  var pos = { x: 0, z: 0, yaw: 0 }, yawV = 0, vRef = 0, aRef = 0, roll = 0;
  var ground = 0, slope = 0;                        // under the axle
  var legRef = LEG, legK = 1, jump = "", jumpT = 0, airT = 0;
  var run = { got: 0, time: 0, air: 0, done: false };
  var stats = { time: 0, shoves: 0, falls: 0, drops: 0 };

  function control(airborne) {
    if (driving) {
      var k = DRIVE_GAINS;
      /* in the air only the attitude terms make sense */
      if (airborne) return Math.max(-U_MAX, Math.min(U_MAX, k.k3 * s.th + k.k4 * s.w));
      var a = aRef, grade = (M_CART + M_POLE) * G * slope;   // lean into it, carry the hill
      return Math.max(-U_MAX, Math.min(U_MAX,
        k.k1 * s.x + k.k2 * (s.v - vRef) + k.k3 * (s.th - a / G) + k.k4 * s.w +
        (M_CART + M_POLE) * a + grade + B_CART * s.v));
    }
    var raw = gains.k1 * s.x + gains.k2 * s.v + gains.k3 * s.th + gains.k4 * s.w;
    if (mode === "rl") {
      // saturating stand-in for a trained policy: same states, tanh squashing
      return U_MAX * Math.tanh(2.5 * raw / U_MAX);
    }
    return Math.max(-U_MAX, Math.min(U_MAX, raw));
  }

  function stepVertical() {
    if (lift > 0) {                                 // hoisted by an invisible hand
      lift = Math.max(0, lift - H);
      var k = 1 - lift / 0.7;
      yw = DROP_H * k * k * (3 - 2 * k);
      yb += (yw + LEG + 0.03 - yb) * 0.05;
      vw = vb = 0;
      s.th *= 0.985; s.w *= 0.97;
      return;
    }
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

  function stepDrive() {
    var C = window.course, up = phase === "balancing";
    var cmd = up ? keys.fwd * V_MAX : 0, air = yw > ground + 0.002;
    var want = Math.max(-A_MAX, Math.min(A_MAX, (cmd - vRef) * 5));
    aRef += ((air ? 0 : want) - aRef) * 0.05;
    vRef = up ? vRef + aRef * H : 0;
    yawV += ((up ? keys.turn * YAW_MAX : 0) - yawV) * (air ? 0.004 : 0.035);
    pos.yaw += yawV * H;

    var fx = Math.cos(pos.yaw), fz = -Math.sin(pos.yaw);
    pos.x += fx * s.v * H; pos.z += fz * s.v * H;

    /* walls: one circle per wheel, one for the chassis */
    [[1, 0.13, yw], [-1, 0.13, yw], [0, 0.3, yw + 0.34]].forEach(function (c) {
      var hit = C.wall(pos.x - fz * c[0] * TRACK, pos.z + fx * c[0] * TRACK, c[1], c[2]);
      if (!hit) return;
      pos.x += hit.x * hit.depth; pos.z += hit.z * hit.depth;
      var n = hit.x * fx + hit.z * fz, into = -n * s.v;
      if (into > 0) {                               // wheels stop, the body does not
        s.w += (s.v > 0 ? 1 : -1) * Math.min(2.6, into * Math.abs(n) * 0.9);
        s.v += n * into * 1.15;
        yawV -= c[0] * into * (s.v > 0 ? -1 : 1) * -1.2;
      }
      vRef = s.v; s.x = 0; aRef *= 0.9;             // no leaning into a wall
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
    var R = C.support(pos.x - fz * TRACK, pos.z + fx * TRACK, yw), L = C.support(pos.x + fz * TRACK, pos.z - fx * TRACK, yw);
    ground = (R.h + L.h) / 2;
    slope = ((R.gx + L.gx) * fx + (R.gz + L.gz) * fz) / 2;
    var bank = yw > ground + 0.002 ? 0 : Math.atan2(L.h - R.h, 2 * TRACK);
    roll += (bank - roll) * 0.05;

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
    s.x += (s.v - (driving ? vRef : 0)) * H;
    if (driving) s.x = airborne ? 0 : Math.max(-0.4, Math.min(0.4, s.x));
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
        phase = "rising"; timer = 0; riseFrom = s.th;
        if (!driving) home += s.x;
        s.x = 0; s.v = 0;              // home is wherever it landed
      }
    }
  }

  /* ---------------- disturbances ---------------- */
  function shove(dir) {
    if (phase !== "balancing" || driving) return false;
    stats.shoves++;
    s.w += dir * 1.6;
    s.v += dir * 0.5;
    vb -= 0.5;                                      // the legs feel it too
    return true;
  }
  function drop() {
    if (driving || phase !== "balancing" || yw > 0.002 || lift > 0) return;
    stats.drops++;
    lift = 0.7;
  }
  function reset() {
    s.x = 0; s.v = 0; s.th = (Math.random() - 0.5) * 0.06; s.w = 0;
    u = 0; yw = vw = vb = 0; yb = LEG; lift = 0; phase = "balancing"; timer = 0;
    ground = slope = roll = yawV = vRef = aRef = 0; legRef = LEG; legK = 1; jump = ""; airT = 0;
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
  var fmt1 = function (v) { return v.toFixed(1); };
  var fmt0 = function (v) { return v.toFixed(0); };
  var sliders = { k1: fmt1, k2: fmt1, k3: fmt0, k4: fmt1 };

  function setGain(key, value) {
    gains[key] = value;
    $(key).value = value;
    $(key + "-out").textContent = sliders[key](value);
  }
  Object.keys(sliders).forEach(function (key) {
    setGain(key, gains[key]);
    $(key).addEventListener("input", function () {
      setGain(key, parseFloat(this.value));
      $("preset").value = "custom";
    });
  });

  var presets = {
    tuned:   [3.0, 6.0, 55, 12],
    floppy:  [0.5, 1.5, 22, 3.5],
    nervous: [3.0, 6.0, 110, 4],
    doomed:  [3.0, 6.0, 0, 0]
  };
  $("preset").addEventListener("change", function () {
    var p = presets[this.value];
    if (p) ["k1", "k2", "k3", "k4"].forEach(function (k, i) { setGain(k, p[i]); });
  });

  $("shove-left").addEventListener("click", function () { shove(-1); });
  $("shove-right").addEventListener("click", function () { shove(1); });
  $("drop").addEventListener("click", drop);
  $("pendulum-reset").addEventListener("click", reset);
  $("pendulum-pause").addEventListener("click", function () {
    paused = !paused;
    this.textContent = paused ? "Run" : "Pause";
    this.setAttribute("aria-pressed", String(paused));
  });

  function setMode(m) {
    mode = m;
    $("mode-linear").setAttribute("aria-pressed", String(m === "linear"));
    $("mode-rl").setAttribute("aria-pressed", String(m === "rl"));
  }
  $("mode-linear").addEventListener("click", function () { setMode("linear"); });
  $("mode-rl").addEventListener("click", function () { setMode("rl"); });

  /* ---------------- trace plot and readouts ---------------- */
  var N = 360, trTh = new Array(N).fill(0), trU = new Array(N).fill(0), trI = 0;
  var canvas = $("trace"), ctx = canvas.getContext("2d");
  var W = 0, Hp = 0, seen = true;
  function size() {
    var d = Math.min(window.devicePixelRatio || 1, 2), r = canvas.getBoundingClientRect();
    W = r.width; Hp = r.height;
    canvas.width = Math.round(W * d); canvas.height = Math.round(Hp * d);
    ctx.setTransform(d, 0, 0, d, 0, 0);
  }
  if ("ResizeObserver" in window) new ResizeObserver(size).observe(canvas);
  size();
  if ("IntersectionObserver" in window) {
    new IntersectionObserver(function (e) { seen = e[0].isIntersecting; }).observe(canvas);
  }

  function plot(buf, range, color) {
    ctx.strokeStyle = color; ctx.lineWidth = 1.75; ctx.lineJoin = "round";
    ctx.beginPath();
    for (var i = 0; i < N; i++) {
      var y = Hp / 2 - Math.max(-1, Math.min(1, buf[(trI + i) % N] / range)) * Hp * 0.44;
      if (i) ctx.lineTo(i / (N - 1) * W, y); else ctx.moveTo(0, y);
    }
    ctx.stroke();
  }
  function status() {
    if (paused) return "paused";
    if (phase === "down") return "fell over";
    if (phase === "rising") return "getting back up";
    if (lift > 0) return "being lifted";
    return yw > ground + 0.002 ? "airborne" : "balancing";
  }
  function clock(t) {
    var m = Math.floor(t / 60), sec = Math.floor(t % 60);
    return m ? m + " min " + sec + " s" : sec + " s";
  }
  function put(id, text) { var el = $(id); if (el && el.textContent !== text) el.textContent = text; }

  function report() {
    if (seen) {
      ctx.clearRect(0, 0, W, Hp);
      ctx.fillStyle = "rgba(255,255,255,0.16)";
      ctx.fillRect(0, Math.round(Hp / 2), W, 1);
      plot(trU, U_MAX, "#7fc4d6");
      plot(trTh, 60, "#dfe14a");
      put("r-th", (s.th * 180 / Math.PI).toFixed(1) + "°");
      put("r-x", s.x.toFixed(2) + " m");
      put("r-u", u.toFixed(1) + " N");
      put("r-state", status());
      put("r-falls", String(stats.falls));
    }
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
      trTh[trI] = s.th * 180 / Math.PI;
      trU[trI] = u;
      trI = (trI + 1) % N;
    }
    report();
  }
  requestAnimationFrame(frame);

  /* read by js/scene.js; also handy from the console */
  window.robot = {
    pose: function () {
      return { x: driving ? pos.x : home + s.x, z: pos.z, yaw: pos.yaw, roll: roll, home: home, driving: driving,
               th: s.th, phi: phi, turn: pos.yaw * TRACK / WHEEL_R, axle: yw, leg: yb - yw, u: u, phase: phase };
    },
    state: function () { return { x: s.x, v: s.v, th: s.th, w: s.w, u: u, phase: phase, yw: yw, stats: stats }; },
    step: function (n) { for (var i = 0; i < n; i++) step(); },
    shove: shove, drop: drop, reset: reset,
    drive: drive, restart: restart, keys: keys, run: run
  };
})();
