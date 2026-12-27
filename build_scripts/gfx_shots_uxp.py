#!/usr/bin/env python3
"""Picture check for the desktop OpenGL backend, through the UXP app.

The desktop OpenGL backend (src/sysdep) shares the drawing code and the
shaders with the tritium app, but nothing draws with it in the automated
checks. This starts the built UXP app with a script (the app runs a .js file
given on its command line), which reads a scene, makes a few renderers and
sets up one case after another. With --baseline the pictures are then
compared with those of an earlier run.

- The view on screen: for each case the app's window is captured with
  `screencapture` and cropped to the 3D view. This is what the user sees, and
  it goes through the frame's last stages (FXAA / SMAA, the jitter
  accumulation, the overlays). macOS; the terminal needs the Screen Recording
  permission. The pictures depend on the window's size and the display.
- One exported picture: the image export is a feature with a path of its own
  (an off-screen view, its own supersampling), so one case holds it. An
  export is not what the view shows.

Like the tritium picture check, a baseline belongs to one machine (GPU,
driver, display) and is not stored: record before a change, compare after it.

Usage: gfx_shots_uxp.py --app <cuemol2 binary> --data <tests/test_data> --out <dir> [--baseline <dir>] [--no-screen]
Exit code: 0 pictures taken (and equal to the baseline, when given),
           1 a picture differs, 2 the run failed.
"""
import argparse
import json
import os
import struct
import subprocess
import sys
import time
import zlib

# name, what the case is for, and the scene properties it sets on top of the base scene

# Exported with the image exporter.
CASES = [
    ('export', 'the image export (off-screen view, its own supersampling), with Fast GI',
     {'aoEnabled': True, 'aoMethod': 'fastgi'}),
]

# The view on screen: these go through the frame's last stages.
SCREEN_CASES = [
    ('screen_fxaa', 'the on-screen frame with FXAA', {'aoEnabled': False, 'aa_method': 'fxaa', 'aaJitterLevel': 0}),
    ('screen_gtao_smaa', 'GTAO and the three SMAA passes', {'aoEnabled': True, 'aoMethod': 'gtao', 'aa_method': 'smaa', 'aaJitterLevel': 0}),
    ('screen_fastgi_jitter', 'Fast GI under the temporal jitter accumulation', {'aoEnabled': True, 'aoMethod': 'fastgi', 'aa_method': 'fxaa', 'aaJitterLevel': 3}),
    ('screen_veil', 'a veil on screen', {'aoEnabled': False, 'aa_method': 'fxaa', 'aaJitterLevel': 0, '_veil': True}),
]

SCRIPT = r'''
var OUT = %(out)s;
function wfile(name, text) {
  var f = Components.classes["@mozilla.org/file/local;1"].createInstance(Components.interfaces.nsIFile);
  f.initWithPath(OUT + "/" + name);
  var st = Components.classes["@mozilla.org/network/file-output-stream;1"].createInstance(Components.interfaces.nsIFileOutputStream);
  st.init(f, 0x02 | 0x08 | 0x10, 420, 0);
  st.write(text, text.length);
  st.close();
}
function wlog(msg) { wfile("script.log", msg + "\n"); }
try {
  var cm = require("cuemol");
  var qsc = require("qsc-io");
  var err = qsc.readSceneFile(scene, %(scene)s, view.uid, "qsc_xml");
  if (err) throw new Error("scene: " + err);
  var mol = scene.getObjectByName("1crn.cif");
  // One renderer of each kind of primitive: spheres, sticks, a mesh, lines.
  var mk = function (type, name, sel) {
    var r = mol.createRenderer(type);
    r.name = name;
    if (sel) r.sel = cm.makeSel(sel, scene.uid);
    return r;
  };
  mk("cpk", "c1", "resi 1:12");
  mk("ballstick", "b1", "resi 13:30");
  mk("tube", "t1", "resi 31:46");
  var veil = mk("cpk", "v1", "resi 40:46");
  var strMgr = cm.getService("StreamManager");
  var cases = %(cases)s;
  for (var i = 0; i < cases.length; ++i) {
    var c = cases[i];
    veil.alpha = 1.0;
    for (var k in c.props) {
      if (k == "_veil") veil.alpha = 0.5;
      else scene[k] = c.props[k];
    }
    scene.saveViewToCam(view.uid, "__current");
    var ex = strMgr.createHandler("png", 2);
    ex.width = 640;
    ex.height = 480;
    ex.camera = "__current";
    ex.attach(scene);
    ex.setPath(OUT + "/" + c.name + ".png");
    ex.write();
    ex.detach();
    wlog("shot " + c.name);
  }
  // The view on screen: set a case up, say so, and wait until the driver has
  // captured the window (it leaves a file) before going on to the next.
  var quit = function () {
    Components.classes["@mozilla.org/toolkit/app-startup;1"].getService(Components.interfaces.nsIAppStartup)
      .quit(Components.interfaces.nsIAppStartup.eForceQuit);
  };
  var screens = %(screens)s;
  var si = -1;
  var acked = function (name) {
    var f = Components.classes["@mozilla.org/file/local;1"].createInstance(Components.interfaces.nsIFile);
    f.initWithPath(OUT + "/ack_" + name);
    return f.exists();
  };
  var step = function () {
    try {
      if (si >= 0 && !acked(screens[si].name)) { window.setTimeout(step, 200); return; }
      si++;
      if (si >= screens.length) {
        // The hit test (pick) at a grid of points of the view: what is under
        // each, as the view answers it. One line a point.
        var w = view.width, h = view.height, lines = [];
        // (the middle half of the view, where the molecule is)
        for (var gy = 1; gy <= 9; ++gy) {
          for (var gx = 1; gx <= 9; ++gx) {
            var hx = Math.floor(w * (0.25 + 0.05 * gx)), hy = Math.floor(h * (0.25 + 0.05 * gy));
            lines.push(gx + "," + gy + " " + view.hitTest(hx, hy));
          }
        }
        wfile("hits.txt", lines.join("\n") + "\n");
        wlog("done"); quit(); return;
      }
      var c = screens[si];
      veil.alpha = 1.0;
      for (var k in c.props) {
        if (k == "_veil") veil.alpha = 0.5;
        else if (k == "_bg") scene.bgcolor = cm.makeColor(c.props[k], scene.uid);
        else scene[k] = c.props[k];
      }
      wlog("ready " + c.name);
      window.setTimeout(step, 200);
    } catch (e) { wlog("ERROR " + e + " " + (e.stack || "")); quit(); }
  };
  step();
} catch (e) {
  wlog("ERROR " + e + " " + (e.stack || ""));
  Components.classes["@mozilla.org/toolkit/app-startup;1"].getService(Components.interfaces.nsIAppStartup)
    .quit(Components.interfaces.nsIAppStartup.eForceQuit);
}
'''

# Lists the windows of a process: `swift - <pid>` prints "id width height" a window.
WINDOWS_SWIFT = '''
import CoreGraphics
import Foundation
let target = Int(CommandLine.arguments[1]) ?? 0
let list = CGWindowListCopyWindowInfo([.optionAll], kCGNullWindowID) as! [[String: Any]]
for w in list where (w[kCGWindowOwnerPID as String] as? Int ?? -1) == target {
    let b = w[kCGWindowBounds as String] as? [String: Any] ?? [:]
    print(w[kCGWindowNumber as String] ?? 0, b["Width"] ?? 0, b["Height"] ?? 0)
}
'''


def main_window(pid):
    """The id of the largest window of the process, or None."""
    r = subprocess.run(['swift', '-', str(pid)], input=WINDOWS_SWIFT, capture_output=True, text=True)
    best = None
    for line in r.stdout.split('\n'):
        f = line.split()
        if len(f) == 3 and float(f[1]) * float(f[2]) > 0:
            if best is None or float(f[1]) * float(f[2]) > best[1]:
                best = (int(f[0]), float(f[1]) * float(f[2]))
    return best[0] if best else None


def capture(wid, path):
    # screencapture now and then fails to take a window (exit 1) and works
    # the next time.
    for attempt in range(8):
        r = subprocess.run(['screencapture', '-x', '-o', '-l', str(wid), path], capture_output=True)
        if r.returncode == 0:
            return
        time.sleep(0.3)
    raise RuntimeError('screencapture could not take the window: ' + r.stderr.decode(errors='replace').strip())


def settled_capture(wid, path, tries=30):
    """Capture until two in a row are the same bytes (the frame keeps refining for a while)."""
    last = None
    for _ in range(tries):
        time.sleep(0.4)
        capture(wid, path)
        cur = open(path, 'rb').read()
        if cur == last:
            return True
        last = cur
    return False


def read_bmp(path):
    """(width, height, bytes per pixel, rows top to bottom) of an uncompressed BMP."""
    d = open(path, 'rb').read()
    off, = struct.unpack('<I', d[10:14])
    w, h, _, bpp = struct.unpack('<iiHH', d[18:30])
    n = bpp // 8
    stride = (w * n + 3) & ~3
    rows = [d[off + y * stride: off + y * stride + w * n] for y in range(abs(h))]
    if h > 0:
        rows.reverse()
    return w, abs(h), n, rows


def to_bmp(png):
    bmp = png[:-4] + '.bmp'
    subprocess.run(['sips', '-s', 'format', 'bmp', png, '--out', bmp], check=True, capture_output=True)
    return bmp


def view_rect(black_png, white_png):
    """Where the 3D view is in the window: the pixels its background colour changes."""
    wa, ha, n, A = read_bmp(to_bmp(black_png))
    wb, hb, _, B = read_bmp(to_bmp(white_png))
    if (wa, ha) != (wb, hb):
        return None
    ys = [y for y in range(ha) if A[y] != B[y]]
    if not ys:
        return None
    x0, x1 = wa, 0
    for y in ys[::max(1, len(ys) // 40)]:
        a, b = A[y], B[y]
        first = next(i for i in range(len(a)) if a[i] != b[i]) // n
        last = (len(a) - 1 - next(i for i in range(len(a)) if a[-1 - i] != b[-1 - i])) // n
        x0, x1 = min(x0, first), max(x1, last)
    return x0, ys[0], x1 - x0 + 1, ys[-1] - ys[0] + 1


def crop(png, rect, out):
    x, y, w, h = rect
    subprocess.run(['sips', '-c', str(h), str(w), '--cropOffset', str(y), str(x), png, '--out', out],
                   check=True, capture_output=True)



def compare(a, b, tolerance):
    """(pixels over the tolerance, largest difference, pixels) of two pictures, or None if their sizes differ."""
    if open(a, 'rb').read() == open(b, 'rb').read():
        return 0, 0, 1
    wa, ha, na, ra = read_bmp(to_bmp(a))
    wb, hb, nb, rb = read_bmp(to_bmp(b))
    if (wa, ha, na) != (wb, hb, nb):
        return None
    over = 0
    worst = 0
    for la, lb in zip(ra, rb):
        if la == lb:
            continue
        for x in range(0, len(la), na):
            d = max(abs(la[x] - lb[x]), abs(la[x + 1] - lb[x + 1]), abs(la[x + 2] - lb[x + 2]))
            if d > worst:
                worst = d
            if d > tolerance:
                over += 1
    return over, worst, wa * ha


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--app', required=True)
    ap.add_argument('--data', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--baseline')
    ap.add_argument('--tolerance', type=int, default=2)
    ap.add_argument('--max-ratio', type=float, default=0.0005)
    ap.add_argument('--timeout', type=int, default=240)
    ap.add_argument('--no-screen', action='store_true',
                    help='skip the pictures of the view on screen (they cannot be taken while the screen is locked); '
                         'the exported picture and the hit test are still checked')
    a = ap.parse_args()

    out = os.path.abspath(a.out)
    os.makedirs(out, exist_ok=True)
    for name in os.listdir(out):
        if name.endswith(('.png', '.bmp', '.log', '.json', '.txt')) or name.startswith('ack_'):
            os.remove(os.path.join(out, name))
    # The two captures that locate the view come first: its background black, then white.
    keys = [('_key_black', '', {'aoEnabled': False, 'aa_method': 'none', 'aaJitterLevel': 0, '_bg': '#000000'}),
            ('_key_white', '', {'_bg': '#FFFFFF'})]
    screen_cases = [] if a.no_screen else SCREEN_CASES
    screens = [] if a.no_screen else keys + [(n, w, dict(p, _bg='#000000')) for n, w, p in screen_cases]
    script = os.path.join(out, 'shots.js')
    open(script, 'w').write(SCRIPT % {
        'out': json.dumps(out),
        'scene': json.dumps(os.path.join(os.path.abspath(a.data), '1crn_test1.qsc')),
        'cases': json.dumps([{'name': n, 'props': p} for n, _, p in CASES]),
        'screens': json.dumps([{'name': n, 'props': p} for n, _, p in screens]),
    })
    # The app does not start properly from a path with '..' in it.
    a.app = os.path.realpath(a.app)
    if not os.path.exists(a.app):
        print(f'[uxp] {a.app} is missing; build the UXP app first (task build_uxpgui)')
        return 2
    print(f'[uxp] launching {a.app}')
    slog = os.path.join(out, 'script.log')
    rect = None
    unsettled = []
    with open(os.path.join(out, 'app.log'), 'w') as log:
        proc = subprocess.Popen([a.app, script], stdout=log, stderr=subprocess.STDOUT)
        t0 = time.time()
        wid = None
        seen = set()
        try:
            while proc.poll() is None and time.time() - t0 < a.timeout:
                time.sleep(0.3)
                lines = open(slog).read().split('\n') if os.path.exists(slog) else []
                for line in lines:
                    if not line.startswith('ready ') or line in seen:
                        continue
                    seen.add(line)
                    name = line[6:]
                    if wid is None:
                        wid = main_window(proc.pid)
                        if wid is None:
                            raise RuntimeError('the app has no window to capture')
                    raw = os.path.join(out, name + '_window.png')
                    if not settled_capture(wid, raw):
                        unsettled.append(name)
                    if name == '_key_white':
                        rect = view_rect(os.path.join(out, '_key_black_window.png'), raw)
                        if rect is None:
                            raise RuntimeError('the 3D view was not found in the window '
                                               '(is Screen Recording allowed for this terminal?)')
                        json.dump({'rect': rect}, open(os.path.join(out, 'view.json'), 'w'))
                    elif not name.startswith('_key'):
                        crop(raw, rect, os.path.join(out, name + '.png'))
                    open(os.path.join(out, 'ack_' + name), 'w').close()
        except (RuntimeError, OSError, subprocess.CalledProcessError) as e:
            # Whatever went wrong, do not leave the app running: the next
            # start would hand its arguments to that instance and exit.
            proc.kill()
            detail = getattr(e, 'stderr', None)
            print(f'[uxp] FAILED: {e}' + (f'\n{detail.decode(errors="replace").strip()}' if detail else ''))
            return 2
        except BaseException:
            proc.kill()
            raise
        if proc.poll() is None:
            proc.kill()
            print(f'[uxp] FAILED: the app did not quit in {a.timeout} s (see {slog}, {out}/app.log)')
            return 2
    text = open(slog).read() if os.path.exists(slog) else ''
    if 'done' not in text.split('\n'):
        print(f'[uxp] FAILED: the script did not finish:\n{text or "(no script.log: the script was not run)"}')
        return 2
    for name in os.listdir(out):
        if name.endswith(('.bmp', '_window.png')) or name.startswith('ack_'):
            os.remove(os.path.join(out, name))

    code = 0
    base = os.path.abspath(a.baseline) if a.baseline else None
    if base:
        was = os.path.join(base, 'view.json')
        if rect is not None and os.path.exists(was) and json.load(open(was))['rect'][2:] != list(rect[2:]):
            print('[uxp] the view has another size than in the baseline: the on-screen pictures cannot be compared')
    for name, what, _ in screen_cases + CASES:
        png = os.path.join(out, name + '.png')
        note = ' (did not settle)' if name in unsettled else ''
        if not os.path.exists(png):
            print(f'[uxp] {name}: FAILED, no picture')
            code = 2
            continue
        if not base:
            print(f'[uxp] {name}: ok{note}  ({what})')
            continue
        was = os.path.join(base, name + '.png')
        if not os.path.exists(was):
            print(f'[uxp] {name}: no baseline')
            code = max(code, 1)
            continue
        r = compare(png, was, a.tolerance)
        if r is None:
            print(f'[uxp] {name}: DIFFERS (size)')
            code = max(code, 1)
            continue
        over, worst, total = r
        same = over / total <= a.max_ratio
        print(f'[uxp] {name}: {"same" if same else "DIFFERS"}{note}  over={over} ({over / total * 100:.4f}%) max={worst}')
        if not same:
            code = max(code, 1)
    # The hit test at a grid of points of the view (the pick is not in a picture).
    hits = os.path.join(out, 'hits.txt')
    got = open(hits).read().split('\n') if os.path.exists(hits) else []
    nhit = sum(1 for line in got if '{' in line)
    if nhit == 0:
        print('[uxp] hit test: FAILED, nothing was hit at any of the points')
        code = 2
    elif not base:
        print(f'[uxp] hit test: ok  ({nhit} of 81 points hit something)')
    elif not os.path.exists(os.path.join(base, 'hits.txt')):
        print('[uxp] hit test: no baseline')
        code = max(code, 1)
    else:
        was = open(os.path.join(base, 'hits.txt')).read().split('\n')
        diff = [g.split(' ')[0] for g, w in zip(got, was) if g != w]
        if diff or len(got) != len(was):
            print(f'[uxp] hit test: DIFFERS at points {" ".join(diff)}')
            code = max(code, 1)
        else:
            print(f'[uxp] hit test: same  ({nhit} of 81 points hit something)')
    for name in os.listdir(out):
        if name.endswith('.bmp'):
            os.remove(os.path.join(out, name))
    return code


if __name__ == '__main__':
    sys.exit(main())
