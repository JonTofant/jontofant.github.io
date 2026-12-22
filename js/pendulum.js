/* ============================================================
   The balancing robot: physics, controller and controls.

   Pitch/position: inverted pendulum on a cart, semi-implicit Euler
   at 240 Hz, full-state feedback u = k1*x + k2*x' + k3*th + k4*th'.
   Vertical: body and wheels as two masses joined by a spring-damper
   leg, so the robot can leave the ground and land again.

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
  var stats = { time: 0, shoves: 0, falls: 0, drops: 0 };

  function control() {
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
    var f = LEG_W2 * (LEG + G / LEG_W2 - leg) - LEG_C * (vb - vw);
    vb += (f - G) * H;
    vw += (-f / WHEEL_RATIO - G) * H;
    yb += vb * H;
    yw += vw * H;
    if (yw <= 0) { yw = 0; if (vw < 0) vw = 0; }
    leg = yb - yw;
    if (leg < LEG_MIN) { yb = yw + LEG_MIN; if (vb < vw) vb = vw; }
    if (leg > LEG_MAX) { yb = yw + LEG_MAX; if (vb > vw) vb = vw; }
  }

  function step() {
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
    var airborne = yw > 0.002;
    u = phase === "balancing" ? control() : 0;

    /* In the air there is nothing to push against: the command only
       spins the wheels. */
    var F = airborne ? 0 : u - B_CART * s.v;
    var g = airborne ? 0 : G;
    var sin = Math.sin(s.th), cos = Math.cos(s.th);
    var Mtot = M_CART + M_POLE;

    var temp = (F + M_POLE * L_HALF * s.w * s.w * sin) / Mtot;
    var thAcc = (g * sin - cos * temp) /
                (L_HALF * (4 / 3 - M_POLE * cos * cos / Mtot));
    thAcc -= B_POLE * s.w / (M_POLE * L_HALF * L_HALF);
    var xAcc = temp - M_POLE * L_HALF * thAcc * cos / Mtot;
    if (airborne) { thAcc = 0; xAcc = 0; }

    s.v += xAcc * H;
    s.x += s.v * H;
    s.w += thAcc * H;
    s.th += s.w * H;

    if (airborne) phiV = Math.max(-40, Math.min(40, phiV + u * 6 * H));
    else phiV = s.v / WHEEL_R;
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
        home += s.x; s.x = 0; s.v = 0;              // home is wherever it landed
      }
    }
  }

  /* ---------------- disturbances ---------------- */
  function shove(dir) {
    if (phase !== "balancing") return false;
    stats.shoves++;
    s.w += dir * 1.6;
    s.v += dir * 0.5;
    vb -= 0.5;                                      // the legs feel it too
    return true;
  }
  function drop() {
    if (phase !== "balancing" || yw > 0.002 || lift > 0) return;
    stats.drops++;
    lift = 0.7;
  }
  function reset() {
    s.x = 0; s.v = 0; s.th = (Math.random() - 0.5) * 0.06; s.w = 0;
    u = 0; yw = vw = vb = 0; yb = LEG; lift = 0; phase = "balancing"; timer = 0;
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
    return yw > 0.002 ? "airborne" : "balancing";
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
    put("s-shoves", String(stats.shoves));
    put("s-falls", String(stats.falls));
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
      return { x: home + s.x, home: home, th: s.th, phi: phi, axle: yw, leg: yb - yw, u: u, phase: phase };
    },
    state: function () { return { x: s.x, v: s.v, th: s.th, w: s.w, u: u, phase: phase, yw: yw, stats: stats }; },
    step: function (n) { for (var i = 0; i < n; i++) step(); },
    shove: shove, drop: drop, reset: reset
  };
})();
