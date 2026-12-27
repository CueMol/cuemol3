"""SPIKE (not for merge): can the project's GLSL become WGSL without rewriting it by hand?

Runs every preprocessed shader (share/data/shaders of a libcuemol2 build)
through glslang (GLSL -> SPIR-V), spirv-opt (split the combined image
samplers) and naga (SPIR-V -> WGSL), after a few scripted edits to the
source, and counts what comes out. Needs glslang, spirv-tools and naga-cli
(Homebrew: glslang, naga-cli).

Usage: python3 glslToWgsl.py [wrap]
  wrap   also gather the uniforms that are not in a block into one block
         (what stage R3 of the plan does in the source)
Writes into ./e of the current directory.
"""
import subprocess,glob,os,sys,re,collections
SRC=os.path.join(os.path.dirname(os.path.abspath(__file__)),'../../../../.build_out/cuemol2/share/data/shaders')
STALE={'linew_vert.glsl','mapmesh_geom.glsl','vol_ao_frag.glsl','depth_blur_frag.glsl','mapmesh_vertex.glsl'}
WRAP=len(sys.argv)>1
res=collections.OrderedDict(); ok_lines=0; all_lines=0
os.makedirs('e',exist_ok=True)
def prep(body):
    b=[0]
    def blk(m):
        b[0]+=1; return f'layout(std140, set = 0, binding = {b[0]-1}) uniform {m.group(1)}'
    body=re.sub(r'layout\s*\(\s*std140\s*\)\s*uniform\s+(\w+)',blk,body)
    t=[0]
    def smp(m):
        t[0]+=1; return f'layout(set = 1, binding = {t[0]-1}) uniform {m.group(1)}{m.group(2)} {m.group(3)};'
    body=re.sub(r'^(\s*)uniform\s+((?:highp|mediump|lowp)\s+)?(u?sampler\w+\s+\w+)\s*;',lambda m:(t.__setitem__(0,t[0]+1) or f'{m.group(1)}layout(set = 1, binding = {t[0]-1}) uniform {m.group(2) or ""}{m.group(3)};'),body,flags=re.M)
    pat=re.compile(r'^[ \t]*uniform\s+(?!.*sampler)(\w+[^;{]*;)[^\n]*\n',flags=re.M)
    decls=pat.findall(body)
    loose=len(decls)
    if decls and WRAP:
        first=pat.search(body).start()
        body=pat.sub('',body)
        body=body[:first]+'layout(std140, set = 0, binding = 7) uniform LooseBlock {\n'+''.join('    '+d+'\n' for d in decls)+'};\n'+body[first:]
    body=body.replace('gl_DepthRange.near','0.0').replace('gl_DepthRange.far','1.0').replace('gl_DepthRange.diff','1.0')
    body=re.sub(r'\bgl_VertexID\b','gl_VertexIndex',body); body=re.sub(r'\bgl_InstanceID\b','gl_InstanceIndex',body)
    return body,loose
for f in sorted(glob.glob(SRC+'/*.glsl')):
    n=os.path.basename(f)
    if n in STALE: continue
    stage='vert' if re.search(r'vert', n) else 'frag'
    raw=open(f).read(); nl=len(raw.split('\n')); all_lines+=nl
    body,loose=prep(raw)
    tmp=f'e/{n}.{stage}'; open(tmp,'w').write('#version 450\n'+body)
    spv=f'e/{n}.spv'
    r=subprocess.run(['glslang','-V','-S',stage,'-o',spv,'--auto-map-locations',tmp],capture_output=True,text=True)
    if r.returncode!=0:
        msg=[l for l in (r.stdout+r.stderr).split('\n') if 'ERROR' in l][:1]
        res[n]=('glslang',msg,loose); continue
    subprocess.run(['spirv-opt','--split-combined-image-sampler','--resolve-binding-conflicts',spv,'-o',spv],capture_output=True,text=True)
    r=subprocess.run(['naga','--keep-coordinate-space',spv,f'e/{n}.wgsl'],capture_output=True,text=True)
    if r.returncode!=0:
        msg=[re.sub(r'\x1b\[[0-9;]*m','',l).strip() for l in (r.stdout+r.stderr).split('\n') if l.strip()][:2]
        res[n]=('naga',msg,loose); continue
    res[n]=('ok',[],loose); ok_lines+=nl
c=collections.Counter(v[0] for v in res.values())
print(dict(c),'of',len(res),'| lines ok',ok_lines,'of',all_lines)
k=collections.defaultdict(list)
for n,(st,msg,loose) in res.items():
    if st!='ok': k[st+': '+re.sub(r'e/\S+','',' | '.join(msg))[:120]].append(n.replace('.glsl',''))
for m,ns in sorted(k.items(),key=lambda x:-len(x[1])): print(' ',len(ns),m,'\n      ',' '.join(ns)[:200])
print('loose uniforms (need a block in WebGPU):',{n.replace('.glsl',''):v[2] for n,v in res.items() if v[2]})
