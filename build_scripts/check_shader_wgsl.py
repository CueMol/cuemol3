#!/usr/bin/env python3
"""Check that the project's GLSL can still be converted to WGSL.

The shaders are written once, in GLSL, for the desktop OpenGL and the WebGL2
backends. A WebGPU backend is to get its WGSL from the same sources by
conversion, so the sources have to stay convertible. This runs every
preprocessed shader of a libcuemol2 build (share/data/shaders) through

    glslang (GLSL -> SPIR-V) -> spirv-opt (split combined samplers) -> naga (SPIR-V -> WGSL)

after the edits a converter makes anyway (a #version line, explicit bindings
for the uniform blocks and samplers, 0 / 1 for gl_DepthRange, the Vulkan
names of gl_VertexID / gl_InstanceID), and fails if a shader does not come
through.

What keeps a shader convertible:
  - every uniform that is not a sampler is in a uniform block;
  - no matrix is passed between the vertex and the fragment stage.

Usage: check_shader_wgsl.py <shader dir> [--sources <src dir>] [--keep <dir>]
  --sources   skip an installed shader that has no source of that name any
              more (an install directory keeps the files of earlier builds)
Needs glslang, spirv-opt (spirv-tools) and naga (naga-cli) on PATH; without
them it says so and exits 0, so that it can be run where they are missing.
Exit code: 0 all converted (or tools missing), 1 a shader failed.
"""
import collections
import glob
import os
import re
import shutil
import subprocess
import sys
import tempfile

# Shaders known not to convert, with the reason. Remove an entry when it is fixed.
KNOWN = {
    'mapmesh2_vert.glsl': 'two lookup tables are uniforms outside a block (gpu_mapmesh, a hidden renderer)',
    'mapmesh_vertex.glsl': 'uniforms outside a block (the older GLSLMapMeshRenderer, compiled but not registered)',
}
BLOCK_BINDING = {'MatricesBlock': 0, 'FogBlock': 1, 'DrawParamsBlock': 2}


def prepare(body):
    extra = [len(BLOCK_BINDING)]

    def block(m):
        name = m.group(1)
        if name not in BLOCK_BINDING:
            BLOCK_BINDING[name] = extra[0]
            extra[0] += 1
        return f'layout(std140, set = 0, binding = {BLOCK_BINDING[name]}) uniform {name}'
    body = re.sub(r'layout\s*\(\s*std140\s*\)\s*uniform\s+(\w+)', block, body)
    n = [0]

    def sampler(m):
        n[0] += 1
        return f'{m.group(1)}layout(set = 1, binding = {2 * (n[0] - 1)}) uniform {m.group(2) or ""}{m.group(3)};'
    body = re.sub(r'^([ \t]*)uniform\s+((?:highp|mediump|lowp)\s+)?(u?sampler\w+\s+\w+)\s*;', sampler, body, flags=re.M)
    for a, b in (('gl_DepthRange.near', '0.0'), ('gl_DepthRange.far', '1.0'), ('gl_DepthRange.diff', '1.0')):
        body = body.replace(a, b)
    body = re.sub(r'\bgl_VertexID\b', 'gl_VertexIndex', body)
    body = re.sub(r'\bgl_InstanceID\b', 'gl_InstanceIndex', body)
    return '#version 450\n' + body


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    src = sys.argv[1]
    keep = sys.argv[sys.argv.index('--keep') + 1] if '--keep' in sys.argv else None
    missing = [t for t in ('glslang', 'spirv-opt', 'naga') if shutil.which(t) is None]
    if missing:
        print(f'check_shader_wgsl: skipped, not on PATH: {", ".join(missing)}')
        return 0
    files = sorted(glob.glob(os.path.join(src, '*.glsl')))
    if '--sources' in sys.argv:
        root = sys.argv[sys.argv.index('--sources') + 1]
        current = {os.path.basename(p) for p in glob.glob(os.path.join(root, '**', '*.glsl'), recursive=True)}
        files = [f for f in files if os.path.basename(f) in current]
    if not files:
        sys.exit(f'check_shader_wgsl: no shaders in {src} (build libcuemol2 first)')
    out = keep or tempfile.mkdtemp(prefix='cuemol-wgsl-')
    os.makedirs(out, exist_ok=True)
    failed = collections.OrderedDict()
    fixed = []
    for f in files:
        name = os.path.basename(f)
        stage = 'vert' if 'vert' in name else 'frag'
        base = os.path.join(out, name)
        open(f'{base}.{stage}', 'w').write(prepare(open(f).read()))
        err = None
        for args in (['glslang', '-V', '-S', stage, '-o', base + '.spv', '--auto-map-locations', f'{base}.{stage}'],
                     ['spirv-opt', '--split-combined-image-sampler', '--resolve-binding-conflicts', base + '.spv', '-o', base + '.spv'],
                     ['naga', '--keep-coordinate-space', base + '.spv', base + '.wgsl']):
            r = subprocess.run(args, capture_output=True, text=True)
            if r.returncode != 0:
                lines = [re.sub(r'\x1b\[[0-9;]*m', '', l).strip() for l in (r.stdout + r.stderr).split('\n')]
                err = f'{args[0]}: ' + ' | '.join(l for l in lines if l and 'ERROR' in l or l.startswith('error') or 'invalid' in l)[:200]
                break
        if err and name not in KNOWN:
            failed[name] = err
        elif not err and name in KNOWN:
            fixed.append(name)
    ok = len(files) - len(failed) - sum(1 for f in files if os.path.basename(f) in KNOWN and os.path.basename(f) not in fixed)
    print(f'check_shader_wgsl: {ok} of {len(files)} shaders convert to WGSL'
          f' ({len(KNOWN) - len(fixed)} known not to)')
    for name in fixed:
        print(f'  {name} converts now: remove it from KNOWN')
    for name, err in failed.items():
        print(f'  FAILED {name}: {err}')
    return 1 if failed else 0


if __name__ == '__main__':
    sys.exit(main())
