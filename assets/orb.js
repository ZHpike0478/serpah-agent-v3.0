/* The orb: a plasma sphere, breathing.
 *
 * It is drawn rather than photographed. The picture it is based on is a
 * violet ball of plasma: a dense purple body with pale veins swirling
 * through it, a white-hot core, a bright rim, and a bloom of light
 * around the outside. Drawing it means it is sharp at any size and the
 * veins actually flow.
 *
 * How it is made:
 *
 *   - a low resolution buffer is filled pixel by pixel. Each pixel is
 *     displaced by a field of noise that is itself displaced by
 *     another field, so the veins swirl rather than merely wobble;
 *   - the veins are where a sine crosses zero, which makes them thin
 *     and bright rather than broad and soft;
 *   - the core is a gaussian, so it is brightest at the middle and
 *     falls away quickly;
 *   - the buffer is then scaled up, and the smoothing does the rest.
 *
 * The rim and the outer bloom are drawn at full size on top, because
 * they are the sharp edges and scaling would blur them.
 */

(function () {
  'use strict';

  var TAU = Math.PI * 2;

  /* The palette, taken from the picture it is based on: a deep violet
     body, pale magenta veins, and a white core. */
  var DEEP = [44, 2, 150];
  var MID = [104, 12, 220];
  var BRIGHT = [214, 92, 255];
  var HOT = [255, 240, 255];
  var RIM = [158, 58, 250];
  var BLOOM = [120, 34, 250];

  function clamp(v) {
    return v < 0 ? 0 : (v > 1 ? 1 : v);
  }

  function smooth(edge0, edge1, x) {
    var t = clamp((x - edge0) / (edge1 - edge0));
    return t * t * (3 - 2 * t);
  }

  function mix(a, b, t) {
    return [
      Math.round(a[0] + (b[0] - a[0]) * t),
      Math.round(a[1] + (b[1] - a[1]) * t),
      Math.round(a[2] + (b[2] - a[2]) * t)
    ];
  }

  /* A number that looks random but always is the same for the same
     inputs, so the plasma does not crawl between frames. */
  function hash(x, y, seed) {
    var h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seed | 0, 362437);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }

  /* Value noise: a grid of random numbers, smoothed. */
  function noise(x, y, seed) {
    var xi = Math.floor(x);
    var yi = Math.floor(y);
    var xf = x - xi;
    var yf = y - yi;
    var u = xf * xf * (3 - 2 * xf);
    var v = yf * yf * (3 - 2 * yf);
    var a = hash(xi, yi, seed);
    var b = hash(xi + 1, yi, seed);
    var c = hash(xi, yi + 1, seed);
    var d = hash(xi + 1, yi + 1, seed);
    return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
  }

  /* Several layers of noise, each finer than the last. */
  function fbm(x, y, seed) {
    var sum = 0;
    var amp = 0.5;
    var freq = 1;
    for (var i = 0; i < 4; i++) {
      sum += amp * noise(x * freq, y * freq, seed + i * 17);
      freq *= 2.03;
      amp *= 0.5;
    }
    return sum;
  }

  function start(canvas) {
    var ctx = canvas.getContext('2d');
    if (!ctx) return;

    var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var buffer = document.createElement('canvas');
    var bctx = buffer.getContext('2d');
    var image = null;
    var res = 0;

    function size() {
      var dpr = Math.min(2, window.devicePixelRatio || 1);
      var side = Math.max(80, Math.round(canvas.clientWidth || 212));
      canvas.width = Math.round(side * dpr);
      canvas.height = Math.round(side * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      /* The plasma is soft, so it can be made small and scaled up. */
      res = Math.min(190, canvas.width);
      buffer.width = res;
      buffer.height = res;
      image = bctx.createImageData(res, res);
      return side;
    }

    var side = size();

    function plasma(t) {
      var data = image.data;
      var half = res / 2;
      var i = 0;
      for (var y = 0; y < res; y++) {
        var v = (y - half) / half;
        for (var x = 0; x < res; x++) {
          var u = (x - half) / half;
          var r = Math.sqrt(u * u + v * v);

          if (r >= 1.0) {
            data[i + 3] = 0;
            i += 4;
            continue;
          }

          /* The swirl: one noise field displaces another, and the
             result is looked at twice more, so the veins fold back
             on themselves. */
          var wx = fbm(u * 1.7 + t * 0.06, v * 1.7, 11) - 0.5;
          var wy = fbm(u * 1.7 + 5.2, v * 1.7 - t * 0.05, 23) - 0.5;
          var q = fbm(u * 2.5 + wx * 2.4 + t * 0.04, v * 2.5 + wy * 2.4, 37);
          var q2 = fbm(u * 2.5 + wy * 2.4 - t * 0.035, v * 2.5 + wx * 2.4, 53);

          /* The veins: thin where a sine crosses zero. */
          var s = Math.abs(Math.sin((q * 1.0 + q2 * 0.6) * 9.0 - t * 0.42));
          var ridge = Math.pow(1 - s, 5.0);

          /* The body, and the core. */
          var body = clamp(0.14 + 0.58 * (q * 0.65 + q2 * 0.45));
          var core = Math.exp(-r * r * 42.0);

          var col = mix(DEEP, MID, body);
          col = mix(col, BRIGHT, ridge * 0.92);
          col = mix(col, HOT, core * 0.94);

          data[i] = col[0];
          data[i + 1] = col[1];
          data[i + 2] = col[2];
          data[i + 3] = Math.round(255 * smooth(1.0, 0.93, r));
          i += 4;
        }
      }
      bctx.putImageData(image, 0, 0);
    }

    function draw(now) {
      var t = now / 1000;

      plasma(t);

      var R = side * 0.40;
      var cx = side / 2;
      var cy = side / 2;

      ctx.clearRect(0, 0, side, side);

      /* The bloom around the outside. */
      var bloom = ctx.createRadialGradient(cx, cy, R * 0.86, cx, cy, side * 0.52);
      bloom.addColorStop(0, 'rgba(' + BLOOM[0] + ',' + BLOOM[1] + ',' + BLOOM[2] + ',0.42)');
      bloom.addColorStop(0.45, 'rgba(' + BLOOM[0] + ',' + BLOOM[1] + ',' + BLOOM[2] + ',0.10)');
      bloom.addColorStop(1, 'rgba(' + BLOOM[0] + ',' + BLOOM[1] + ',' + BLOOM[2] + ',0)');
      ctx.fillStyle = bloom;
      ctx.fillRect(0, 0, side, side);

      /* The sphere itself, scaled up from the small buffer. */
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(buffer, cx - R, cy - R, R * 2, R * 2);

      /* The rim: a bright edge, and the glow it throws. */
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.shadowColor = 'rgba(' + RIM[0] + ',' + RIM[1] + ',' + RIM[2] + ',0.95)';
      ctx.shadowBlur = side * 0.055;
      ctx.strokeStyle = 'rgba(' + RIM[0] + ',' + RIM[1] + ',' + RIM[2] + ',0.75)';
      ctx.lineWidth = Math.max(1, side * 0.008);
      ctx.beginPath();
      ctx.arc(cx, cy, R * 0.985, 0, TAU);
      ctx.stroke();

      ctx.shadowBlur = side * 0.10;
      ctx.strokeStyle = 'rgba(' + RIM[0] + ',' + RIM[1] + ',' + RIM[2] + ',0.26)';
      ctx.lineWidth = Math.max(1, side * 0.016);
      ctx.beginPath();
      ctx.arc(cx, cy, R * 0.975, 0, TAU);
      ctx.stroke();
      ctx.restore();

      if (!reduced) requestAnimationFrame(draw);
    }

    requestAnimationFrame(draw);

    window.addEventListener('resize', function () {
      side = size();
      if (reduced) requestAnimationFrame(draw);
    });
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
