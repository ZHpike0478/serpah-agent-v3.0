/* The orb: a particle network, turning.
 *
 * It is drawn rather than photographed. The picture this is based on is
 * a photograph of a terminal showing a particle nebula: points joined
 * by thin lines, with a white-hot core where they crowd together.
 * Drawing it means it is sharp at any size, it turns on its own axis,
 * and it takes the theme's colour.
 *
 * The points sit in a sphere: some crowd the middle, some float on the
 * outer shell with a few strays beyond. The links are fixed at the
 * start - each point is joined to its nearest neighbours - so the
 * network keeps its shape while it turns.
 */

(function () {
  'use strict';

  var COUNT = 460;
  var SPIN = 0.13;          // radians a second
  var TAU = Math.PI * 2;

  /* A small random number generator with a fixed seed, so the orb is
     the same shape every time it is opened. */
  function seeded(seed) {
    var s = seed >>> 0;
    return function () {
      s += 0x6d2b79f5;
      var t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function build() {
    var rnd = seeded(20261229);
    var pts = [];
    var i;

    for (i = 0; i < COUNT; i++) {
      var u = rnd() * 2 - 1;
      var a = rnd() * TAU;
      var r = Math.sqrt(Math.max(0, 1 - u * u));
      var dir = { x: Math.cos(a) * r, y: u, z: Math.sin(a) * r };

      var rad;
      if (i % 5 < 3) {
        /* The crowded middle. */
        rad = Math.pow(rnd(), 2.2) * 0.52;
      } else if (i % 5 < 4) {
        /* The shell. */
        rad = 0.56 + rnd() * 0.26;
      } else {
        /* The strays. */
        rad = 0.86 + rnd() * 0.20;
      }
      pts.push({
        x: dir.x * rad,
        y: dir.y * rad,
        z: dir.z * rad,
        w: rnd()
      });
    }

    /* Each point is joined to its nearest neighbours, once, and never
       again - so the links turn with the points. */
    var links = [];
    var seen = {};
    for (i = 0; i < pts.length; i++) {
      var order = [];
      for (var j = 0; j < pts.length; j++) {
        if (i === j) continue;
        var dx = pts[i].x - pts[j].x;
        var dy = pts[i].y - pts[j].y;
        var dz = pts[i].z - pts[j].z;
        order.push({ j: j, d: Math.sqrt(dx * dx + dy * dy + dz * dz) });
      }
      order.sort(function (a, b) { return a.d - b.d; });
      var want = pts[i].w < 0.25 ? 6 : 4;
      for (var k = 0; k < want; k++) {
        if (order[k].d > 0.21) break;
        var key = i < order[k].j ? i + ':' + order[k].j : order[k].j + ':' + i;
        if (seen[key]) continue;
        seen[key] = 1;
        links.push([i, order[k].j]);
      }
    }
    return { pts: pts, links: links };
  }

  function mix(a, b, t) {
    return [
      Math.round(a[0] + (b[0] - a[0]) * t),
      Math.round(a[1] + (b[1] - a[1]) * t),
      Math.round(a[2] + (b[2] - a[2]) * t)
    ];
  }

  function parseColour(value, fallback) {
    var v = (value || '').trim();
    var m = v.match(/^rgba?\(([^)]+)\)$/);
    if (!m) return fallback;
    var parts = m[1].split(',').map(function (n) { return parseFloat(n); });
    if (parts.length < 3 || parts.some(function (n) { return isNaN(n); })) return fallback;
    return [parts[0], parts[1], parts[2]];
  }

  function start(canvas) {
    var ctx = canvas.getContext('2d');
    if (!ctx) return;

    var net = build();
    var style = window.getComputedStyle(document.documentElement);
    var accent = parseColour(style.getPropertyValue('--accent'), [110, 168, 255]);
    var hot = [223, 250, 255];
    var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    var angle = 0;
    var tilt = 0;
    var last = 0;
    var running = true;

    function size() {
      var dpr = Math.min(2, window.devicePixelRatio || 1);
      var side = Math.max(80, Math.round(canvas.clientWidth || 202));
      canvas.width = Math.round(side * dpr);
      canvas.height = Math.round(side * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      return side;
    }

    var side = size();

    function draw(now) {
      var dt = last ? Math.min(0.05, (now - last) / 1000) : 0;
      last = now;
      if (running && !reduced) {
        angle += dt * SPIN;
        tilt = Math.sin(now / 5200) * 0.20;
      }

      var cx = side / 2;
      var cy = side / 2;
      var R = side * 0.47;
      var ca = Math.cos(angle);
      var sa = Math.sin(angle);
      var ct = Math.cos(tilt);
      var st = Math.sin(tilt);

      var p = net.pts;
      var sx = new Array(p.length);
      var sy = new Array(p.length);
      var sz = new Array(p.length);

      for (var i = 0; i < p.length; i++) {
        var x = p[i].x * ca - p[i].z * sa;
        var z = p[i].x * sa + p[i].z * ca;
        var y = p[i].y * ct - z * st;
        z = p[i].y * st + z * ct;
        var persp = 1 / (1 + z * 0.42);
        sx[i] = cx + x * R * persp;
        sy[i] = cy + y * R * persp;
        sz[i] = z;
      }

      ctx.clearRect(0, 0, side, side);
      ctx.globalCompositeOperation = 'lighter';

      /* The soft halo the cloud sits in. */
      var haze = ctx.createRadialGradient(cx, cy, R * 0.10, cx, cy, R * 1.02);
      haze.addColorStop(0, 'rgba(' + accent[0] + ',' + accent[1] + ',' + accent[2] + ',0.20)');
      haze.addColorStop(0.45, 'rgba(' + accent[0] + ',' + accent[1] + ',' + accent[2] + ',0.07)');
      haze.addColorStop(1, 'rgba(' + accent[0] + ',' + accent[1] + ',' + accent[2] + ',0)');
      ctx.fillStyle = haze;
      ctx.beginPath();
      ctx.arc(cx, cy, R * 1.02, 0, TAU);
      ctx.fill();

      /* The hot core. */
      var glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 0.78);
      glow.addColorStop(0, 'rgba(236,252,255,0.78)');
      glow.addColorStop(0.18, 'rgba(196,246,255,0.34)');
      glow.addColorStop(0.45, 'rgba(' + accent[0] + ',' + accent[1] + ',' + accent[2] + ',0.14)');
      glow.addColorStop(1, 'rgba(' + accent[0] + ',' + accent[1] + ',' + accent[2] + ',0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(cx, cy, R * 0.78, 0, TAU);
      ctx.fill();

      /* The links. */
      ctx.lineWidth = 0.85;
      for (var l = 0; l < net.links.length; l++) {
        var a = net.links[l][0];
        var b = net.links[l][1];
        var depth = (sz[a] + sz[b]) / 2;
        var near = Math.max(0, 1 - (depth + 0.7) / 1.4);
        var alpha = 0.08 + near * 0.34;
        ctx.strokeStyle = 'rgba(' + mix(accent, hot, near * 0.55).join(',') + ',' + alpha.toFixed(3) + ')';
        ctx.beginPath();
        ctx.moveTo(sx[a], sy[a]);
        ctx.lineTo(sx[b], sy[b]);
        ctx.stroke();
      }

      /* The points, white where they crowd together. */
      for (var q = 0; q < p.length; q++) {
        var dist = Math.sqrt(p[q].x * p[q].x + p[q].y * p[q].y + p[q].z * p[q].z);
        var heat = Math.max(0, Math.min(1, 1 - dist / 0.52));
        var col = mix(accent, hot, heat * heat);
        var depthA = Math.max(0, Math.min(1, (sz[q] + 0.75) / 1.5));
        var rad = (0.75 + (1 - depthA) * 1.7) * (0.7 + heat * 1.1);
        ctx.fillStyle = 'rgba(' + col[0] + ',' + col[1] + ',' + col[2] + ',' + (0.42 + (1 - depthA) * 0.58).toFixed(3) + ')';
        ctx.beginPath();
        ctx.arc(sx[q], sy[q], rad, 0, TAU);
        ctx.fill();
      }

      ctx.globalCompositeOperation = 'source-over';

      if (running && !reduced) requestAnimationFrame(draw);
    }

    requestAnimationFrame(draw);

    window.addEventListener('resize', function () {
      side = size();
      if (reduced) requestAnimationFrame(draw);
    });

    document.addEventListener('visibilitychange', function () {
      if (document.hidden) {
        running = false;
      } else if (!reduced) {
        running = true;
        last = 0;
        requestAnimationFrame(draw);
      }
    });

    /* A theme change repaints it in the new colour. */
    var themeButtons = document.getElementById('themes');
    if (themeButtons) {
      themeButtons.addEventListener('click', function () {
        window.setTimeout(function () {
          accent = parseColour(window.getComputedStyle(document.documentElement).getPropertyValue('--accent'), accent);
          if (reduced) requestAnimationFrame(draw);
        }, 30);
      });
    }
  }

  function boot() {
    var canvas = document.querySelector('.orb canvas');
    if (canvas) start(canvas);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
