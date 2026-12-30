"""Redraw the favicons from the orb.

The favicon cannot be a canvas, so it is a picture of the orb. The
picture is made by running the page's own drawing code (assets/orb.js)
in a browser, rendering the canvas at a larger size, scaling it down,
and packing the frames into an ICO.

    browser-harness < scripts/make_favicons.py

The agent must be running, because it serves the page the code comes
from. Two things make this work:

  * a hidden tab never fires requestAnimationFrame, so it is stubbed
    before the page loads and stepped by hand;
  * the orb is made bigger first, so the 16 and 32 pixel frames are
    scaled down from more pixels and stay sharp.

The ICO is written by hand: a header, a directory entry per frame, and
the PNG frames themselves. Browsers have read PNG inside an ICO since
Windows Vista.
"""
import base64
import json
import os
import struct
import time

# This runs with the script on standard input, so __file__ is not there.
# Run it from the agent's directory.
AGENT_DIR = os.environ.get("SERAPH_AGENT_DIR") or os.getcwd()
ASSETS = os.path.join(AGENT_DIR, "assets")
THEMES = ["light", "dark", "jarvis", "hal", "ember"]
SIZES = [16, 32, 64]
URL = "http://127.0.0.1:8790/"

STUB = """
window.__rafQ = [];
window.requestAnimationFrame = function (cb) { window.__rafQ.push(cb); return window.__rafQ.length; };
window.__step = function (n, t0) {
  for (var i = 0; i < n; i++) {
    var q = window.__rafQ.splice(0, window.__rafQ.length);
    for (var j = 0; j < q.length; j++) { try { q[j](t0 + i * 16); } catch (e) {} }
  }
  return window.__rafQ.length;
};
"""

RENDER = """(() => {
  var src = document.querySelector('.orb canvas');
  function at(px) {
    var c = document.createElement('canvas');
    c.width = px; c.height = px;
    var x = c.getContext('2d');
    x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
    x.drawImage(src, 0, 0, px, px);
    return c.toDataURL('image/png');
  }
  return JSON.stringify({p16: at(16), p32: at(32), p64: at(64)});
})()"""


def build_ico(frames):
    """An ICO holding PNG-compressed images."""
    header = struct.pack("<HHH", 0, 1, len(frames))
    offset = 6 + 16 * len(frames)
    entries, blobs = b"", b""
    for size, data in frames:
        entries += struct.pack("<BBBBHHII", size, size, 0, 0, 1, 32, len(data), offset)
        blobs += data
        offset += len(data)
    return header + entries + blobs


# The stub has to be in place before the page's own script runs.
cdp("Page.addScriptToEvaluateOnNewDocument", source=STUB)
cdp("Emulation.setDeviceMetricsOverride", width=1600, height=900,
    deviceScaleFactor=2, mobile=False)

goto_url(URL)
wait_for_load()
time.sleep(2)

# A bigger orb, so the small frames are scaled down from more pixels.
js("""(() => {
  var st = document.createElement('style');
  st.textContent = ".orb-pane{flex:0 0 256px;width:256px}.orb{max-width:256px}";
  document.head.appendChild(st);
  window.dispatchEvent(new Event('resize'));
})()""")
time.sleep(0.5)

for theme in THEMES:
    js(f"document.documentElement.setAttribute('data-theme', '{theme}')")
    time.sleep(0.3)
    js("window.__step(3, 1200)")
    time.sleep(0.2)

    data = json.loads(js(RENDER))
    frames = [(s, base64.b64decode(data[f"p{s}"].split(",", 1)[1])) for s in SIZES]
    for size, raw in frames:
        with open(os.path.join(ASSETS, f"favicon-{theme}-{size}.png"), "wb") as f:
            f.write(raw)
    ico = build_ico(frames)
    with open(os.path.join(ASSETS, f"favicon-{theme}.ico"), "wb") as f:
        f.write(ico)
    print(f"favicon-{theme}.ico: {len(ico)} bytes")

# The dark theme is the one a browser asks for by itself.
dark_frames = []
for size in SIZES:
    with open(os.path.join(ASSETS, f"favicon-dark-{size}.png"), "rb") as f:
        dark_frames.append((size, f.read()))
dark = build_ico(dark_frames)
with open(os.path.join(ASSETS, "favicon.ico"), "wb") as f:
    f.write(dark)
print(f"favicon.ico: {len(dark)} bytes")
