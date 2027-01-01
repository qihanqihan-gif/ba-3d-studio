"""Audit attribute preservation for the extra 8-point source families, including material & texture identity."""
from pathlib import Path
import sys,os,collections,datetime as dd,shutil,argparse,itertools
sys.path.insert(0,str(Path(__file__).resolve().parent))
from base91 import *
import surface91 as m
import numpy as np
def token(src,i):
    item=__import__('copy').deepcopy(src.g['materials'][i])
    ref=item.get('pbrMetallicRoughness',{}).get('baseColorTexture')
    if ref:
        texture=dict(src.g['textures'][ref['index']]); img=dict(src.g['images'][texture['source']])
        img['bufferView']=digest(src.view(img['bufferView']))
        texture['source']=img
        if 'sampler'in texture:texture['sampler']=src.g['samplers'][texture['sampler']]
        ref['index']=texture
    return digest(packed(item))
def make_rows(gl,p,tri):
    attr=p['attributes'];idx=np.asarray(tri,dtype=np.int64).reshape(-1,3)
    uv=np.asarray(gl.get(attr['TEXCOORD_0'])[idx],dtype='<f4')
    need(np.isfinite(uv).all(),'uv')
    norm=gl.get(attr['NORMAL'])[idx]
    need(np.isfinite(norm).all(),'normal')
    lengths=np.linalg.norm(norm,axis=2)
    need(lengths.min()>.90 and lengths.max()<1.10,'normal length')
    # Compare UV for every triangle corner. Allow only permutation of complete triangles.
    return uv.reshape(-1,6).copy().view('V24').reshape(-1)
def hashrows(rows):
    return digest(np.sort(np.concatenate(rows)).tobytes())
def audit(blob,h,b):
    audit=m.rg.deepread(blob)
    gl=m.g.r.GLB(blob);main=gl.g['asset']['extras']['assembly46']['mainNode']
    need(len(gl.g['asset']['extras']['assembly46']['seam'])==8,'not eight-point')
    sources=[(m.prepare(k,tag),side)for k,side,tag in ((h,0,'H'),(b,1,'B')) if k not in m.e.catalog]
    allProof={}
    for src,side in sources:
        k=src.m['id']
        for i,(p,pair)in enumerate(zip(src.main,src.parts,strict=True)):
            tri=pair[side]
            if not len(tri):continue
            mid=p['material'];key=token(src,mid)
            record=allProof.setdefault(key,dict(name=src.g['materials'][mid]['name'],alpha=src.g['materials'][mid].get('alphaMode','OPAQUE'),want=[],seen=[]))
            record['want'].append(make_rows(src,p,tri))
    for node in gl.ns:
        if 'mesh' not in node:continue
        for p in gl.g['meshes'][node['mesh']]['primitives']:
            if 'material' not in p:continue
            key=token(gl,p['material'])
            if key in allProof:
                need(not p.get('targets'),'unexpected morph')
                allProof[key]['seen'].append(make_rows(gl,p,gl.get(p['indices'])))
    for key,q in allProof.items():
        need(q['seen'] and hashrows(q['seen'])==hashrows(q['want']),'material/UV mismatch '+q['name'])
        q['faces']=sum(map(len,q['seen']));q['uv']=hashrows(q['seen']);del q['seen'],q['want']
    m.g.r.GLB.world.cache_clear()
    return dict(materials=allProof,rigid=audit['rigid'],clips=audit['clips'],maxWeightError=audit['maxWeightError'],ibm=audit['maxIBError'])
