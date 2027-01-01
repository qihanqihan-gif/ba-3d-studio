"""One-ring extension: move only skin gradients, never resting positions.
A vertex can participate only if every coincident copy lives in the same local
fan on the same side. Other primitives, shape keys, variable external joints
and the second ring stay fixed. Write sites are independently re-derived.
"""
from pathlib import Path
import sys,struct,json,collections
sys.path.insert(0,str(Path(__file__).resolve().parent))
import core97 as a
import stock97 as s,skin97 as sw
from socket97 import check,need,norm
import numpy as np

def address(p):return tuple(np.rint(np.asarray(p,dtype=float)*1.e6).astype(int))
def nearby(g):
    p,j,w,tri,sl,sk,pal,seam,W,other=sw.table(g)
    tag=g.g['asset']['extras']['assembly46']
    primes=g.g['meshes'][g.ns[tag['mainNode']]['mesh']]['primitives']
    roles={};data={};rim={}
    for k,row in enumerate(tag['seam']):
        for sign,key in ((-1,'B'),(1,'H')):
            for i,v in row[key]:
                need(roles.setdefault(i,sign)==sign,'mixed primitive')
                rim.setdefault(i,{})[v]=k
    refs=[];inFan={};faces={}
    for i,pr in enumerate(primes):
        attrs=pr['attributes']
        xyz=g.get(attrs['POSITION'])
        js=g.get(attrs['JOINTS_0']);weights=g.get(attrs['WEIGHTS_0'])
        data[i]=(xyz,js,weights)
        q=faces[i]=g.get(pr['indices']).reshape(-1,3)
        if i in roles:
            incident=inFan[i]=np.isin(q,list(rim[i])).any(1)
            vs=np.unique(q[incident])
            refs.extend((i,int(v))for v in vs)
        else:inFan[i]=np.zeros(len(q),dtype=bool)
    need(len(refs)==len(p),'fan indexing')
    addr={row:k for k,row in enumerate(refs)}
    nface=len(tri);n=len(p)
    side=[roles[i]for i,v in refs]
    dis=np.full(n,np.inf);weldby=np.full(n,-1,dtype=int)
    for face in tri:
        for u in face:
            if sl[u]>=0:continue
            for v in face:
                if sl[v]<0:continue
                r=norm(p[u]-p[v])
                if r<dis[u]:
                    dis[u]=r;weldby[u]=sl[v]
    fields=np.stack([((j==k)*w).sum(1)for k in pal],1)
    aux=(~np.isin(j,pal))&(w>0)
    names=[g.name(i)for i in sk['joints']]
    allowed={'Bip001 Head','Bip001 Neck','Bip001 Spine1','Bip001 Spine','Bip001 L Clavicle','Bip001 R Clavicle'}
    active=(dis<.026)&(dis>.000001)&(fields.sum(1)>=.72)&(aux.sum(1)<=1)
    active&=np.all((w==0)|np.isin(j,[k for k,z in enumerate(names)if z in allowed]),axis=1)
    cand=np.flatnonzero(active)
    check(len(cand),'band: no eligible neighbour')
    # A single border can have several UV/normal records, or separate material surfaces.
    # One and only one group owns all coincident, identically bound occurrences.
    focus=p[cand];lo=focus.min(0)-2.e-6;hi=focus.max(0)+2.e-6
    pointkeys={address(x)for x in focus}
    sites=collections.defaultdict(list)
    for i,(xyz,_,_) in data.items():
        for v in np.flatnonzero(((xyz>=lo)&(xyz<=hi)).all(1)):
            code=address(xyz[v])
            if code in pointkeys:sites[code].append((i,int(v)))
    groups=[];picks=collections.defaultdict(list);auxiliary={};locked=set()
    def signature(vs,ws):return sorted((int(k),float(v))for k,v in zip(vs,ws) if v>0)
    def extend(i,v,sign):
        key=(i,int(v))
        if key not in addr:
            addr[key]=len(refs);refs.append(key);side.append(sign)
        return addr[key]
    for code,copies in sites.items():
        vv=[addr[q] for q in copies if q in addr]
        if not vv or not all(active[v] for v in vv):continue
        u=min(vv,key=lambda v:dis[v])
        if any(side[v]!=side[u] for v in vv):continue
        sig=signature(j[u],w[u])
        if any(primes[i].get('targets') or primes[i].get('extensions') or
            signature(data[i][1][v],data[i][2][v])!=sig or
            norm(data[i][0][v]-p[u])>1e-7 for i,v in copies):continue
        group=[]
        for i,v in copies:
            vertex=extend(i,v,side[u]);group.append(vertex)
            picks[i].append(v);auxiliary[vertex]=(dis[u],weldby[u])
        groups.append(group)
    check(groups,'band: copies locked')
    border=[]
    for i,vids in picks.items():
        q=faces[i]
        for face in q[(~inFan[i])&np.isin(q,vids).any(1)]:
            border.append([extend(i,v,roles.get(i,0))for v in face])
    if len(border):tri=np.vstack((tri,np.asarray(border,dtype=int)))
    p1,j1,w1=[np.asarray([data[i][k][v]for i,v in refs],dtype=d) for k,d in enumerate((float,int,float))]
    need(np.array_equal(p1[:n],p)and np.array_equal(j1[:n],j)and np.array_equal(w1[:n],w),'fan layout')
    slots=np.full(len(p1),-1,dtype=int);slots[:n]=sl
    mass=np.stack([((j1==k)*w1).sum(1)for k in pal],1)
    aux=(~np.isin(j1,pal))&(w1>0)
    dist=np.full(len(refs),np.inf);joint=np.full(len(refs),-1,dtype=int)
    for q,(r,k)in auxiliary.items():dist[q]=r;joint[q]=k
    movable=np.asarray(sorted(auxiliary))
    return dict(p=p1,j=j1,w=w1,tri=tri,slots=slots,sk=sk,pal=pal,seam=seam,orig=W,extra=other,refs=refs,mass=mass,
        roles=np.asarray(side),aux=aux,dis=dist,weldby=joint,groups=groups,movable=movable,near=n,nface=nface)

def rows_for(z,V):
    mass=z['mass'];iv=z['movable'];ref=z['refs']
    need(V.shape==mass.shape and np.allclose(mass.sum(1),V.sum(1),rtol=0,atol=1e-7) and np.isfinite(V).all()
        and np.all(V>=0) and np.max(abs(V-mass))<=.60,'band: weights')
    res=[]
    for v in iv:
        if max(abs(mass[v]-V[v]))<=1.e-7:continue
        i,u=ref[v]
        res.append([i,u,V[v].tolist()])
    return res
def update(g,z,edits):
    m=g.g;tag=m['asset']['extras']['assembly46'];pr=m['meshes'][g.ns[tag['mainNode']]['mesh']]['primitives']
    need('band97'not in tag,'band: already applied')
    # Mask is recomputed from source geometry. No indices outside the band are accepted.
    lookup={z['refs'][v]:v for v in z['movable']}
    values=z['mass'].copy();used=set()
    for i,v,wt in edits:
        key=(i,v);need(key in lookup and key not in used,'band: unexpected vertex')
        used.add(key);values[lookup[key]]=wt
    need(edits and rows_for(z,values)==edits and all(np.all(values[q]==values[q[0]])for q in z['groups']),'band: diverging UV copies')
    blob=bytearray(g.bin);accs={};addresses=set()
    for i,v,wt in edits:
        point=lookup[(i,v)]
        own=z['aux'][point];j=z['j'][point];w=z['w'][point]
        channels=[(int(k),float(r))for k,r in zip(z['pal'],wt)if r>0]+[(int(k),float(r))for k,r in zip(j[own],w[own])]
        need(0<len(channels)<=4 and len(set(k for k,r in channels))==len(channels),'band: palette')
        pair=sorted(channels,key=lambda e:(-e[1],e[0]))+[(0,0.)]*(4-len(channels))
        for ch,(key,dtype,code) in enumerate([('JOINTS_0','<u2',5123),('WEIGHTS_0','<f4',5126)]):
            tok=pr[i]['attributes'][key];acc=m['accessors'][tok];buf=m['bufferViews'][acc['bufferView']]
            row=np.array([q[ch] for q in pair],dtype=dtype)
            n=row.nbytes;offset=acc.get('byteOffset',0)+v*n;start=buf.get('byteOffset',0)+offset
            need(acc['componentType']==code and acc['type']=='VEC4'and not acc.get('normalized') and 'sparse'not in acc and
              buf.get('byteStride',n)==n and buf.get('buffer',0)==0 and 0<=v<acc['count']and 0<=offset<=buf['byteLength']-n,'band: accessor')
            need(not addresses.intersection(range(start,start+n))and blob[start:start+n]==g.get(tok)[v].tobytes(),'band: overlapping write')
            addresses.update(range(start,start+n));blob[start:start+n]=row.tobytes()
            accs.setdefault(tok,{})[v]=row
    for token,ed in accs.items():
        vals=g.get(token).copy()
        for k,val in ed.items():vals[k]=val
        m['accessors'][token].update(min=vals.min(0).tolist(),max=vals.max(0).tolist())
    tag['band97']=dict(neighbours=len(edits),schema=1,policy='incident-only',digest=a.digest(a.pack(edits)))
    header=json.dumps(m,ensure_ascii=False,separators=(',',':'),allow_nan=False).encode('utf8')
    header+=b' '*(-len(header)%4)
    raw=struct.pack('<4sIII4s',b'glTF',2,28+len(header)+len(blob),len(header),b'JSON')+header+struct.pack('<I4s',len(blob),b'BIN\0')+blob
    out=s.glb(raw)
    for token,ed in accs.items():
        val=out.get(token)
        for k,q in ed.items():need(np.array_equal(q,val[k]),'band: damaged encoding')
    need(out.bin==blob and out.g['animations']==g.g['animations']and out.g['skins']==g.g['skins'],'band: pose changed')
    return raw

def apply(data,edits):
    g=s.glb(data)
    return update(g,nearby(g),edits)
