"""SPIKE (not for merge): make the WGSL the WebGPU spike peer draws with.

For each program below, converts its vertex and fragment GLSL (the
preprocessed files of a libcuemol2 build) to WGSL with glslang, spirv-opt
and naga, and writes ../../src/renderer/worker/server/gfx/spike/wgslGenerated.ts
with the WGSL and what the peer needs to feed it:

- `loose`: the uniforms that are not in a block, gathered into one block a
  stage (binding 3 for the vertex stage, 4 for the fragment stage) with their
  std140 offsets, so the peer can take setUniform calls by name;
- `textures`: the texture / sampler variables naga made of each sampler, with
  their bindings in group 1;
- `outputs`: how many colour outputs the fragment stage has.

Usage: python3 genWgsl.py   (needs glslang, spirv-tools, naga-cli)
"""
import json, os, re, subprocess, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, '../../../../.build_out/cuemol2/share/data/shaders')
OUT = os.path.join(HERE, '../../src/renderer/worker/server/gfx/spike/wgslGenerated.ts')
TMP = tempfile.mkdtemp(prefix='cuemol-wgsl-')

PROGRAMS = {
    'gpu_trig': ('trig_vert', 'trig_frag'),
    'gpu_sphere2': ('sphere2_vertex', 'sphere_frag'),
    'gpu_sphere2idx': ('sphere2idx_vertex', 'sphere_frag'),
    'gpu_line': ('linew2_vert', 'linew_frag'),
    'ao_composite': ('postproc_vert', 'ao_composite_frag'),
    'fxaa': ('postproc_vert', 'fxaa_frag'),
}
BLOCK_BINDING = {'MatricesBlock': 0, 'FogBlock': 1, 'DrawParamsBlock': 2}
LOOSE_BINDING = {'vert': 3, 'frag': 4}
# The bind group of a stage's textures: stages number their bindings apart.
TEX_GROUP = {'vert': 2, 'frag': 1}

# std140: (alignment, size) of a type
STD140 = {'float': (4, 4), 'int': (4, 4), 'uint': (4, 4), 'bool': (4, 4), 'vec2': (8, 8), 'ivec2': (8, 8),
          'vec3': (16, 12), 'ivec3': (16, 12), 'vec4': (16, 16), 'ivec4': (16, 16), 'mat3': (16, 48), 'mat4': (16, 64)}


def layout_loose(decls):
    """Offsets of `type name[n]` declarations in one std140 block."""
    off = 0
    table = {}
    for typ, name, count in decls:
        align, size = STD140[typ]
        if count:
            align = 16
            size = ((size + 15) // 16) * 16
        off = (off + align - 1) // align * align
        table[name] = {'offset': off, 'type': typ, 'count': count or 1, 'stride': size}
        off += size * (count or 1)
    return table, (off + 15) // 16 * 16


FULLSCREEN = False


def prepare(body, stage, varyings, flip_uv):
    """The scripted edits that make the project's GLSL acceptable to the tools."""
    def block(m):
        return f'layout(std140, set = 0, binding = {BLOCK_BINDING[m.group(1)]}) uniform {m.group(1)}'
    body = re.sub(r'layout\s*\(\s*std140\s*\)\s*uniform\s+(\w+)', block, body)

    # samplers: explicit bindings in group 1 (spirv-opt splits each in two)
    n = [0]
    def sampler(m):
        n[0] += 1
        return f'{m.group(1)}layout(set = {TEX_GROUP[stage]}, binding = {2 * (n[0] - 1)}) uniform {m.group(2) or ""}{m.group(3)};'
    body = re.sub(r'^([ \t]*)uniform\s+((?:highp|mediump|lowp)\s+)?(u?sampler\w+\s+\w+)\s*;', sampler, body, flags=re.M)

    # uniforms outside a block: into one block of this stage
    pat = re.compile(r'^[ \t]*uniform\s+(?:(?:highp|mediump|lowp)\s+)?(\w+)\s+(\w+)\s*(?:\[\s*(\d+)\s*\])?\s*;[^\n]*\n', flags=re.M)
    decls = [(m.group(1), m.group(2), int(m.group(3)) if m.group(3) else 0) for m in pat.finditer(body)]
    table, size = layout_loose(decls)
    if decls:
        first = pat.search(body).start()
        body = pat.sub('', body)
        lines = ''.join(f'    {t} {nm}{f"[{c}]" if c else ""};\n' for t, nm, c in decls)
        body = body[:first] + f'layout(std140, set = 0, binding = {LOOSE_BINDING[stage]}) uniform Loose{stage.title()} {{\n{lines}}};\n' + body[first:]

    # varyings: the same explicit location in both stages
    vpat = re.compile(r'^([ \t]*)((?:flat\s+|smooth\s+)?)(out|in)\s+(\w+)\s+(\w+)\s*;', flags=re.M)
    nout = [0]
    def varying(m):
        if stage == 'frag' and m.group(3) == 'out':
            # a fragment output that names no location
            nout[0] += 1
            return f'{m.group(1)}layout(location = {nout[0] - 1}) out {m.group(4)} {m.group(5)};'
        if stage == 'vert' and m.group(3) == 'in':
            return m.group(0)       # a vertex attribute: has its own location
        name = m.group(5)
        if name not in varyings:
            varyings[name] = len(varyings)
        return f'{m.group(1)}layout(location = {varyings[name]}) {m.group(2)}{m.group(3)} {m.group(4)} {name};'
    body = vpat.sub(varying, body)

    for a, b in (('gl_DepthRange.near', '0.0'), ('gl_DepthRange.far', '1.0'), ('gl_DepthRange.diff', '1.0')):
        body = body.replace(a, b)
    body = re.sub(r'\bgl_VertexID\b', 'gl_VertexIndex', body)
    body = re.sub(r'\bgl_InstanceID\b', 'gl_InstanceIndex', body)

    if stage == 'frag' and flip_uv is not None and FULLSCREEN:
        # WGSL allows an implicit-derivative sample only in uniform control
        # flow; these passes read level 0 anyway.
        out = []
        pos = 0
        for m in re.finditer(r'\btexture(?:Offset)?\(', body):
            i = m.end()
            depth = 1
            while depth:
                depth += {'(': 1, ')': -1}.get(body[i], 0)
                i += 1
            call = body[m.end():i - 1]
            if m.group(0) == 'textureOffset(':
                # textureOffset(s, uv, off) -> textureLodOffset(s, uv, 0.0, off)
                j = call.rfind(', ivec2')
                out.append(body[pos:m.start()] + 'textureLodOffset(' + call[:j] + ', 0.0' + call[j:] + ')')
            else:
                out.append(body[pos:m.start()] + 'textureLod(' + call + ', 0.0)')
            pos = i
        body = ''.join(out) + body[pos:]

    if stage == 'vert':
        tail = '    gl_Position.z = (gl_Position.z + gl_Position.w) * 0.5;\n'
        if flip_uv:
            # A texture's first row is its top in WebGPU, its bottom in GL.
            tail += '    v_uv.y = 1.0 - v_uv.y;\n'
        i = body.rstrip().rfind('}')
        body = body[:i] + tail + '}\n'
    return '#version 450\n' + body, table, size


def convert(name, stage, varyings, flip_uv):
    src, loose, loose_size = prepare(open(os.path.join(SRC, name + '.glsl')).read(), stage, varyings, flip_uv)
    base = os.path.join(TMP, f'{name}.{stage}')
    open(base, 'w').write(src)

    def run(args):
        r = subprocess.run(args, capture_output=True, text=True)
        if r.returncode != 0:
            raise SystemExit(f'{name}: {" ".join(args[:2])} failed\n{r.stdout}{r.stderr}')
    run(['glslang', '-V', '-S', stage, '-o', base + '.spv', base])
    run(['spirv-opt', '--split-combined-image-sampler', '--resolve-binding-conflicts', base + '.spv', '-o', base + '.spv'])
    run(['naga', '--keep-coordinate-space', base + '.spv', base + '.wgsl'])
    wgsl = open(base + '.wgsl').read()
    textures = [{'binding': int(b), 'name': n, 'kind': k, 'type': t}
                for b, n, k, t in re.findall(r'@group\(\d\) @binding\((\d+)\)\s*\nvar (\w+?)_(image|sampler): ([\w<>]+);', wgsl)]
    outputs = max(1, len(set(re.findall(r'@location\((\d+)\) member', wgsl)))) if stage == 'frag' else 0
    return {'code': wgsl, 'loose': loose, 'looseSize': loose_size, 'textures': textures, 'outputs': outputs}


result = {}
for prog, (vs, fs) in PROGRAMS.items():
    varyings = {}
    flip = vs == 'postproc_vert' and os.environ.get('SPIKE_NO_UV_FLIP') != '1'
    FULLSCREEN = vs == 'postproc_vert'
    v = convert(vs, 'vert', varyings, flip)
    f = convert(fs, 'frag', varyings, False)
    result[prog] = {'vs': v, 'fs': f}
    print(f'{prog}: {len(v["code"].splitlines())} + {len(f["code"].splitlines())} lines of WGSL, '
          f'loose {len(v["loose"])} + {len(f["loose"])}, textures {[t["name"] for t in v["textures"] + f["textures"] if t["kind"] == "image"]}, outputs {f["outputs"]}')

header = '''/**
 * @file worker/server/gfx/spike/wgslGenerated.ts
 * @description SPIKE (not for merge). Made by e2e/spike/genWgsl.py from the
 * project's GLSL: do not edit.
 */
/* eslint-disable */
'''
open(OUT, 'w').write(header + 'export const GENERATED: Record<string, any> = ' + json.dumps(result, indent=1) + '\n')
