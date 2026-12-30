/* The orb: a plasma sphere, breathing, in the theme's colour.
 *
 * It is drawn rather than photographed. The picture it is based on is a
 * violet ball of plasma: a dense purple body with pale veins swirling
 * through it, a hot white core, a bright rim, and a bloom of light
 * around the outside. Drawing it means it is sharp at any size and the
 * veins actually flow.
 *
 * The colour comes from the theme. Every theme defines an --accent
 * colour, and the plasma is built from that: the same violet recipe,
 * run in the theme's hue. So the orb is blue in the dark theme, cyan
 * under Jarvis, red under HAL 9000, orange under Ember, and it repaints
 * itself when the theme changes.
 *
 * How the plasma is made:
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

  /* --- colour ------------------------------------------------------- */

  function parseColour(value, fallback) {
    var v = (value || '').trim();
    if (v.charAt(0) === '#') {
      var hex = v.slice(1);
      if (hex.length === 3) {
        hex = hex.charAt(0) + hex.charAt(0) + hex.charAt(1) + hex.charAt(1) + hex.charAt(2) + hex.charAt(2);
      }
      if (hex.length >= 6) {
        return [
          parseInt(hex.slice(0, 2), 16),
          parseInt(hex.slice(2, 4), 16),
          parseInt(hex.slice(4, 6), 16)
        ];
      }
      return fallback;
    }
    var m = v.match(/^rgba?\(([^)]+)\)$/);
    if (m) {
      var parts = m[1].split(',').map(function (n) { return parseFloat(n); });
      if (parts.length >= 3 && parts.slice(0, 3).every(function (n) { return !isNaN(n); })) {
        return [parts[0], parts[1], parts[2]];
      }
    }
    return fallback;
  }

  function rgbToHsl(c) {
    var r = c[0] / 255;
    var g = c[1] / 255;
    var b = c[2] / 255;
    var max = Math.max(r, g, b);
    var min = Math.min(r, g, b);
    var h = 0;
    var s = 0;
    var l = (max + min) / 2;
    var d = max - min;
    if (d > 0.0001) {
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h = h / 6;
    }
    return [h, s, l];
  }

  function hsl(h, s, l) {
    h = ((h % 1) + 1) % 1;
    s = clamp(s);
    l = clamp(l);
    if (s === 0) {
      var v = Math.round(l * 255);
      return [v, v, v];
    }
    var q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    var p = 2 * l - q;
    function hue(t) {
      if (t < 0) t += 1;
      if (t > 1) t -= 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
      return p;
    }
    return [
      Math.round(hue(h + 1 / 3) * 255),
      Math.round(hue(h) * 255),
      Math.round(hue(h - 1 / 3) * 255)
    ];
  }

  /* The plasma recipe, run in the theme's hue.
   *
   * The proportions are the ones the violet original was tuned to: a
   * deep body, pale veins, a near-white core, a bright rim and a
   * bloom. Only the hue changes.
   */
  function palette(accent) {
    var hslc = rgbToHsl(accent);
    var h = hslc[0];
    var s = hslc[1];
    /* A grey accent would give a grey orb, which reads as dead. Give
       it some colour of its own. */
    if (s < 0.25) s = 0.72;
    return {
      deep: hsl(h, Math.min(1, s * 1.05), 0.13),
      mid: hsl(h, Math.min(1, s * 1.05), 0.37),
      bright: hsl(h, Math.min(1, s * 0.95), 0.68),
      hot: hsl(h, Math.min(1, s * 0.45), 0.97),
      rim: hsl(h, Math.min(1, s * 1.05), 0.62),
      bloom: hsl(h, Math.min(1, s * 0.95), 0.50)
    };
  }

  function start(canvas) {
    var ctx = canvas.getContext('2d');
    if (!ctx) return;

    var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var buffer = document.createElement('canvas');
    var bctx = buffer.getContext('2d');
    var image = null;
    var res = 0;
    var pal = palette([110, 168, 255]);

    function readTheme() {
      var style = window.getComputedStyle(document.documentElement);
      var accent = parseColour(style.getPropertyValue('--accent'), [110, 168, 255]);
      pal = palette(accent);
    }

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
    readTheme();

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

          var col = mix(pal.deep, pal.mid, body);
          col = mix(col, pal.bright, ridge * 0.92);
          col = mix(col, pal.hot, core * 0.94);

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
      bloom.addColorStop(0, 'rgba(' + pal.bloom[0] + ',' + pal.bloom[1] + ',' + pal.bloom[2] + ',0.42)');
      bloom.addColorStop(0.45, 'rgba(' + pal.bloom[0] + ',' + pal.bloom[1] + ',' + pal.bloom[2] + ',0.10)');
      bloom.addColorStop(1, 'rgba(' + pal.bloom[0] + ',' + pal.bloom[1] + ',' + pal.bloom[2] + ',0)');
      ctx.fillStyle = bloom;
      ctx.fillRect(0, 0, side, side);

      /* The sphere itself, scaled up from the small buffer. */
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(buffer, cx - R, cy - R, R * 2, R * 2);

      /* The rim: a bright edge, and the glow it throws. */
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.shadowColor = 'rgba(' + pal.rim[0] + ',' + pal.rim[1] + ',' + pal.rim[2] + ',0.95)';
      ctx.shadowBlur = side * 0.055;
      ctx.strokeStyle = 'rgba(' + pal.rim[0] + ',' + pal.rim[1] + ',' + pal.rim[2] + ',0.75)';
      ctx.lineWidth = Math.max(1, side * 0.008);
      ctx.beginPath();
      ctx.arc(cx, cy, R * 0.985, 0, TAU);
      ctx.stroke();

      ctx.shadowBlur = side * 0.10;
      ctx.strokeStyle = 'rgba(' + pal.rim[0] + ',' + pal.rim[1] + ',' + pal.rim[2] + ',0.26)';
      ctx.lineWidth = Math.max(1, side * 0.016);
      ctx.beginPath();
      ctx.arc(cx, cy, R * 0.975, 0, TAU);
      ctx.stroke();
      ctx.restore();

      if (!reduced) requestAnimationFrame(draw);
    }

    requestAnimationFrame(draw);

    /* A theme change repaints the orb in the new colour. */
    function watchTheme() {
      if (window.MutationObserver) {
        new MutationObserver(function () {
          readTheme();
          if (reduced) requestAnimationFrame(draw);
        }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
      }
      var box = document.getElementById('themes');
      if (box) {
        box.addEventListener('click', function () {
          window.setTimeout(readTheme, 20);
        });
      }
    }

    watchTheme();

    window.addEventListener('resize', function () {
      side = size();
      readTheme();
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
