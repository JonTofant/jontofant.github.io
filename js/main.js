/* small site plumbing: header, mobile nav, footer year, lazy clips */
(function () {
  "use strict";

  var toggle = document.querySelector(".nav-toggle");
  var links = document.getElementById("nav-links");
  if (toggle && links) {
    toggle.addEventListener("click", function () {
      var open = links.classList.toggle("is-open");
      toggle.setAttribute("aria-expanded", String(open));
    });
    links.addEventListener("click", function (ev) {
      if (ev.target.tagName === "A") {
        links.classList.remove("is-open");
        toggle.setAttribute("aria-expanded", "false");
      }
    });
  }

  var year = document.getElementById("year");
  if (year) year.textContent = String(new Date().getFullYear());

  /* The header stays out of the opening shot, then follows along and
     marks the section being read. */
  var header = document.querySelector(".site-header");
  var marks = [].slice.call(document.querySelectorAll(".nav-links a")).map(function (a) {
    return { a: a, el: document.querySelector(a.getAttribute("href")) };
  });
  function onScroll() {
    header.classList.toggle("is-shown", window.scrollY > window.innerHeight * 0.4);
    var current = null;
    marks.forEach(function (m) {
      if (m.el.getBoundingClientRect().top < window.innerHeight * 0.4) current = m;
    });
    marks.forEach(function (m) {
      if (m === current) m.a.setAttribute("aria-current", "true");
      else m.a.removeAttribute("aria-current");
    });
  }
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  /* The little robot on the bar: position is reading progress. It leans into
     the acceleration and settles like the real one (a damped spring). */
  var rider = document.querySelector(".rider"), nav = document.querySelector(".nav");
  var lean = rider.querySelector(".rider-lean"), wheel = rider.querySelector(".rider-wheel");
  var still = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var rx = 0, rv = 0, tilt = 0, tiltV = 0, before = performance.now();
  function ride(now) {
    requestAnimationFrame(ride);
    var dt = Math.min((now - before) / 1000, 0.04); before = now;
    if (!header.classList.contains("is-shown") || !dt) return;
    var room = nav.clientWidth - rider.clientWidth - 48;
    var goal = 24 + room * Math.min(1, window.scrollY / (document.documentElement.scrollHeight - window.innerHeight));
    var acc = 60 * (goal - rx) - 15 * rv;
    if (still) { rx = goal; rv = acc = 0; }
    rv += acc * dt; rx += rv * dt;
    var want = Math.max(-28, Math.min(28, acc * 0.02));
    tiltV += (160 * (want - tilt) - 14 * tiltV) * dt; tilt += tiltV * dt;
    rider.style.transform = "translateX(" + rx.toFixed(2) + "px)";
    lean.setAttribute("transform", "rotate(" + tilt.toFixed(2) + ")");
    /* 26 of the 200 units across are one wheel radius */
    wheel.setAttribute("transform", "rotate(" + (rx / (rider.clientWidth * 0.13) * 57.3 % 360).toFixed(1) + ")");
  }
  requestAnimationFrame(ride);

  /* ---------------------------------------------------------------
     Lazy clips.

     There are 13 mp4s on this page, ~28 MB in total. Loading them all
     up front would be absurd, so each <video> ships with data-src and
     no src at all: the file is only fetched once the clip is close to
     the viewport, and it plays only while it is actually on screen.

     Falls back to loading everything eagerly where IntersectionObserver
     is missing, which is the correct failure direction — slow, not broken.
     --------------------------------------------------------------- */

  var clips = [].slice.call(document.querySelectorAll("video[data-src]"));
  if (!clips.length) return;

  function load(v) {
    if (v.dataset.src) {
      v.src = v.dataset.src;
      delete v.dataset.src;
    }
  }

  function play(v) {
    var p = v.play();
    if (p && p.catch) p.catch(function () { /* autoplay refused; harmless */ });
  }

  if (!("IntersectionObserver" in window)) {
    clips.forEach(function (v) { load(v); play(v); });
    return;
  }

  /* Fetch a little before the clip is visible so it is ready on arrival. */
  var preloader = new IntersectionObserver(function (entries) {
    entries.forEach(function (e) {
      if (!e.isIntersecting) return;
      load(e.target);
      preloader.unobserve(e.target);
    });
  }, { rootMargin: "300px 0px" });

  /* Play only what is on screen; pause the rest so we decode one or two
     clips at a time instead of thirteen. */
  var player = new IntersectionObserver(function (entries) {
    entries.forEach(function (e) {
      var v = e.target;
      if (e.isIntersecting) { load(v); play(v); }
      else if (!v.paused) v.pause();
    });
  }, { threshold: 0.25 });

  clips.forEach(function (v) {
    preloader.observe(v);
    player.observe(v);
  });

  /* Respect a reduced-motion preference: load the clips but leave them
     paused and give the viewer controls instead of looping them. */
  var calm = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)");
  if (calm && calm.matches) {
    player.disconnect();
    clips.forEach(function (v) { v.controls = true; v.loop = false; });
  }
})();
