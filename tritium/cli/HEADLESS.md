# tritium_cli (headless) for Linux

CueMol3's console with no window: load structures, run native / PyMOL /
ChimeraX commands or scripts, ray-trace and save, on a machine with no
display, no GPU and no root. Unpack and run; nothing else is needed.

```sh
bin/tritium_cli 1crn.pdb -c 'render out.png, 1920, 1080; save_scene out.qsc'
bin/tritium_cli scene.qsc script.pml     # a scene made in the GUI, then a script
bin/tritium_cli script.pml               # .pml, .cxc, .qax, or .txt (native commands)
bin/tritium_cli                          # an interactive prompt
bin/tritium_cli --help
```

- Nothing is drawn, so pictures are ray-traced: use `render` (PyMOL: `ray`
  then `png`). An image export that needs a display (`png` without `ray`,
  `export_scene x.png`) is refused.
- Scenes are gone when the command exits: save with `save_scene`, which
  comes last on its line.
- `--size WxH` sets the size of the view (default 1280x720), which gives
  zoom, fit and render their aspect ratio.
- Command output goes to stdout, the engine's log to stderr.
- The startup scripts (`~/.cuemol/startup.txt`, `.qax`, `.pml`, `.cxc`) run
  first, as they do in the app; what they print goes to stderr, marked
  `[startup]`. `--no-rc` leaves them out.
- Ctrl-C ends a batch run at once. At the prompt it stops a run only while
  the run is waiting (a render, a download), or once it has returned.

Requirements: Linux x86_64, glibc 2.28 or later (RHEL 8 and later, Ubuntu
20.04 and later), a CPU with x86-64-v3 (AVX2).

To render finished scenes or movie frames across many cluster jobs, use
`cuetty` (its own tarball): it is smaller and splits a movie into shards.
