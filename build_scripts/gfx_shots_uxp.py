#!/usr/bin/env python3
"""Picture check for the desktop OpenGL backend, through the UXP app.

The desktop OpenGL backend (src/sysdep) shares the drawing code and the
shaders with the tritium app, but nothing draws with it in the automated
checks. This starts the built UXP app with a script (the app runs a .js file
given on its command line), which reads a scene, makes a few renderers,
exports a PNG for each case below and quits. With --baseline the pictures
are then compared with those of an earlier run.

The pictures come from the image exporter (an off-screen view), at a fixed
size, so they do not depend on the window or the display. That also means
what only the on-screen frame does is not covered: FXAA / SMAA, temporal
jitter, hover and picking.

Like the tritium picture check, a baseline belongs to one machine (GPU and
driver) and is not stored: record before a change, compare after it.

Usage: gfx_shots_uxp.py --app <cuemol2 binary> --data <tests/test_data> --out <dir> [--baseline <dir>]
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

# name -> what the case is for, and the scene properties it sets on top of the base scene
CASES = [
    ('plain', 'the scene pass and the composite alone', {'aoEnabled': False}),
    ('gtao', 'GTAO and its denoise', {'aoEnabled': True, 'aoMethod': 'gtao'}),
    ('fastgi', 'Fast GI: probe bake, bitmask AO, material composite', {'aoEnabled': True, 'aoMethod': 'fastgi'}),
    ('veil', 'a half transparent renderer composited as a veil', {'aoEnabled': False, '_veil': True}),
]

SCRIPT = r'''
var OUT = %(out)s;
function wlog(msg) {
  var f = Components.classes["@mozilla.org/file/local;1"].createInstance(Components.interfaces.nsIFile);
  f.initWithPath(OUT + "/script.log");
  var st = Components.classes["@mozilla.org/network/file-output-stream;1"].createInstance(Components.interfaces.nsIFileOutputStream);
  st.init(f, 0x02 | 0x08 | 0x10, 420, 0);
  var line = msg + "\n";
  st.write(line, line.length);
  st.close();
}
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
  wlog("done");
} catch (e) {
  wlog("ERROR " + e + " " + (e.stack || ""));
}
Components.classes["@mozilla.org/toolkit/app-startup;1"].getService(Components.interfaces.nsIAppStartup)
  .quit(Components.interfaces.nsIAppStartup.eForceQuit);
'''


def read_png(path):
    """(width, height, bytes per pixel, rows) of an 8 bit RGB / RGBA PNG."""
    d = open(path, 'rb').read()
    i = 8
    idat = b''
    while i < len(d):
        n, t = struct.unpack('>I4s', d[i:i + 8])
        c = d[i + 8:i + 8 + n]
        if t == b'IHDR':
            w, h, depth, ctype = struct.unpack('>IIBB', c[:10])
        elif t == b'IDAT':
            idat += c
        i += 12 + n
    if depth != 8 or ctype not in (2, 6):
        raise ValueError(f'{path}: not an 8 bit RGB(A) PNG')
    bpp = 3 if ctype == 2 else 4
    raw = zlib.decompress(idat)
    stride = w * bpp
    rows = []
    prev = bytearray(stride)
    pos = 0
    for _ in range(h):
        f = raw[pos]
        line = bytearray(raw[pos + 1:pos + 1 + stride])
        pos += 1 + stride
        if f == 1:
            for x in range(bpp, stride):
                line[x] = (line[x] + line[x - bpp]) & 255
        elif f == 2:
            for x in range(stride):
                line[x] = (line[x] + prev[x]) & 255
        elif f == 3:
            for x in range(stride):
                a = line[x - bpp] if x >= bpp else 0
                line[x] = (line[x] + ((a + prev[x]) >> 1)) & 255
        elif f == 4:
            for x in range(stride):
                a = line[x - bpp] if x >= bpp else 0
                b = prev[x]
                c = prev[x - bpp] if x >= bpp else 0
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                line[x] = (line[x] + (a if pa <= pb and pa <= pc else b if pb <= pc else c)) & 255
        rows.append(line)
        prev = line
    return w, h, bpp, rows


def compare(a, b, tolerance):
    wa, ha, ba, ra = read_png(a)
    wb, hb, bb, rb = read_png(b)
    if (wa, ha, ba) != (wb, hb, bb):
        return None
    over = 0
    worst = 0
    nonblack = 0
    for la, lb in zip(ra, rb):
        if la == lb:
            nonblack += sum(1 for x in range(0, len(la), ba) if la[x] | la[x + 1] | la[x + 2])
            continue
        for x in range(0, len(la), ba):
            d = max(abs(la[x] - lb[x]), abs(la[x + 1] - lb[x + 1]), abs(la[x + 2] - lb[x + 2]))
            worst = max(worst, d)
            over += d > tolerance
            nonblack += 1 if (la[x] | la[x + 1] | la[x + 2]) else 0
    return over, worst, wa * ha, nonblack


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--app', required=True)
    ap.add_argument('--data', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--baseline')
    ap.add_argument('--tolerance', type=int, default=2)
    ap.add_argument('--max-ratio', type=float, default=0.0005)
    ap.add_argument('--timeout', type=int, default=120)
    a = ap.parse_args()

    out = os.path.abspath(a.out)
    os.makedirs(out, exist_ok=True)
    for name in ['script.log'] + [c[0] + '.png' for c in CASES]:
        if os.path.exists(os.path.join(out, name)):
            os.remove(os.path.join(out, name))
    script = os.path.join(out, 'shots.js')
    open(script, 'w').write(SCRIPT % {
        'out': json.dumps(out),
        'scene': json.dumps(os.path.join(os.path.abspath(a.data), '1crn_test1.qsc')),
        'cases': json.dumps([{'name': n, 'props': p} for n, _, p in CASES]),
    })
    # The app does not start properly from a path with '..' in it.
    a.app = os.path.realpath(a.app)
    if not os.path.exists(a.app):
        print(f'[uxp] {a.app} is missing; build the UXP app first (task build_uxpgui)')
        return 2
    print(f'[uxp] launching {a.app}')
    with open(os.path.join(out, 'app.log'), 'w') as log:
        proc = subprocess.Popen([a.app, script], stdout=log, stderr=subprocess.STDOUT)
        t0 = time.time()
        while proc.poll() is None and time.time() - t0 < a.timeout:
            time.sleep(0.5)
        if proc.poll() is None:
            proc.kill()
            print(f'[uxp] FAILED: the app did not quit in {a.timeout} s (see {out}/script.log, {out}/app.log)')
            return 2
    slog = os.path.join(out, 'script.log')
    text = open(slog).read() if os.path.exists(slog) else ''
    if 'done' not in text.split('\n'):
        print(f'[uxp] FAILED: the script did not finish:\n{text or "(no script.log: the script was not run)"}')
        return 2

    code = 0
    for name, what, _ in CASES:
        png = os.path.join(out, name + '.png')
        if not os.path.exists(png):
            print(f'[uxp] {name}: FAILED, no picture')
            code = 2
            continue
        if not a.baseline:
            print(f'[uxp] {name}: ok  ({what})')
            continue
        was = os.path.join(os.path.abspath(a.baseline), name + '.png')
        if not os.path.exists(was):
            print(f'[uxp] {name}: no baseline')
            code = max(code, 1)
            continue
        r = compare(png, was, a.tolerance)
        if r is None:
            print(f'[uxp] {name}: DIFFERS (size)')
            code = max(code, 1)
            continue
        over, worst, total, _ = r
        same = over / total <= a.max_ratio
        print(f'[uxp] {name}: {"same" if same else "DIFFERS"}  over={over} ({over / total * 100:.4f}%) max={worst}')
        if not same:
            code = max(code, 1)
    return code


if __name__ == '__main__':
    sys.exit(main())
