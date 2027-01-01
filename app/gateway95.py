"""Offline, versioned assembly service. Only registered inputs are accepted.
A fresh interpreter isolates the rig compiler. Persistent previews are separate
from saved characters, which are managed exclusively by the shelf.
"""
import copy, gzip, hashlib, json, os, re, runpy, secrets, subprocess, sys
import tempfile, threading, time
from functools import lru_cache
from pathlib import Path

APP = Path(__file__).resolve().parent
RULES = APP / 'assembly'
STATE = runpy.run_path(str(APP/'paths.py'))['user_root']()
CACHE = STATE / '.assembly' / 'models'
PROOF = STATE / '.assembly' / 'v042'
REV = '0.4.2'
VALID = re.compile('[0-9a-f]{64}').fullmatch
buildLock = threading.Lock()
catalogLock = threading.Lock()

def need(ok, why):
    if not ok:
        raise ValueError(why)

def packed(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(',', ':'), sort_keys=True).encode()

def digest(b):
    return hashlib.sha256(b).hexdigest()

def sha(p):
    need(p.stat().st_size <= 64*1024**2, 'file too large')
    return digest(p.read_bytes())

def read(p):
    need(p.stat().st_size <= 2*1024**2, 'invalid metadata')
    return json.loads(p.read_bytes())

def table(name):
    return json.loads(gzip.decompress((RULES/name).read_bytes()))

def checked(p):
    need(p.is_absolute() and p.resolve()==p and p.parent in (CACHE,PROOF), 'invalid cache path')
    return p

def save(p,b):
    with checked(p).open('xb') as f:
        f.write(b)

pool = table('pairs.json.gz')
catalog = {r['id']:i for i,r in enumerate(pool)}
gold = table('digests.json.gz')

@lru_cache(maxsize=1)
def recipes():
    data = table('recipes.json.gz')
    need(all(k==r['key'] and r['sha']==gold[k] for k,r in data.items()), 'recipe index mismatch')
    return data

@lru_cache(maxsize=1)
def library():
    return runpy.run_path(str(APP/'shared/increment42.py'))

def available(uid):
    lib=library()
    digest0=pool[catalog[uid]]['source69']
    base=lib['_state']['base'].get(uid)
    if base and base['sha256']==digest0:
        p=lib['LIB']/base['relativePath']
        return p.is_relative_to(lib['LIB']) and p.resolve()==p and p.is_file()
    if uid in lib['entries']:
        spec=lib['_state']['recipes'].get(uid)
        return (spec['sha'] if spec else lib['entries'][uid]['jp42']['revision'])==digest0
    return False

def source(uid):
    lib=library()
    key=pool[catalog[uid]]['source69']
    base=lib['_state']['base'].get(uid)
    if base and base['sha256']==key:
        raw=lib['checked'](lib['LIB']/base['relativePath'],key,base['bytes'])
    else:
        with lib['gate']:
            raw=lib['model'](uid)
    need(digest(raw)==key, 'model version mismatch')
    return key,raw

@lru_cache(maxsize=1)
def installed():
    return tuple(i for i,r in enumerate(pool) if available(r['id']))

def live():
    # Project both axes in the same order. The UI matches motion evidence by ID.
    with catalogLock:
        axes=installed()
        rows=[]
        for i in axes:
            row=copy.deepcopy(pool[i])
            for field in ('marks','route91'):
                row[field]=''.join(row[field][j] for j in axes)
            row['native91']=[row['native91'][j] for j in axes]
            row['mutual91']=sum(row['marks'][n]=='3' and pool[j]['marks'][i]=='3' for n,j in enumerate(axes))
            rows.append(row)
        return rows

withdrawn98=frozenset(['1a8eb4aac65337c2d3ff4383c585436f103cdd5cd2702ba2c6239481de5d449e', '37ef0a9a64ca5e7badf2417fe0afd16a8dac73f9bc4edac18206c6e574780494', '4e2bdd5d46ce4353073e4f914301f5e5965bd41cba8a12d4b0d6e8d5ac0d5407', '5c19511bfb67df98cdc973041516e5b64a2913f2732fbf9ab306aeda53c565d1', '5f804d9d4c9d93e988df4e6d41d0895661578339500ed291e9a911f52a7b3f9e', '95954b9cfd4b3bf6b52ea11ab2e7acdf9ee1eb57c4db5de3c3ff078b43389b19', '99de9f639e155f0db7e0dffa739da3513ef76e97c0fc46acf9eec90b73fb598c', 'a34a8b488cff13ef46e4b8cf3726bf24b02ed6ae1b0813dd58ba62c32d5e718d', 'a5141e0c4260a80facdc9bb1b3cb35ed5fb0d053f2a8c6d7e9c5e19a7d012b4c', 'ab5cb7360ca00dee477dbc439efe733a26774b486d4b40ebb0ceb06af562c7b1', 'c2917956c8c5b7235ac976b6043d744bc02c32806356193f65ca7c894ffa68e9', 'ca67c4723cdd8ef3b4ad12899e786e4847cbdce73039c6e734e60ea7312d661b', 'd2916913c00ffe47a0b48db2b6ff4f6276480cb37aaac1cefb9cc5106e154207', 'd3986484e70a6b8c81d9191123416a01ac8ba4d3b294784cb8fc2fa88fd2384a', 'eb5fcc5cded2b752289d229aafbf0ec4444f2175e5a26ab1784e8a76824f1e79'])
def asset(key):
    if key in withdrawn98:return None
    if not VALID(key):return None
    p=checked(CACHE/(key+'.glb'))
    return p if p.is_file() and sha(p)==key else None
def update(h,b,item=None,failure=''):
    if h==b:return
    with catalogLock:
        hi,bi=catalog[h],catalog[b]
        row=pool[hi];body=pool[bi]
        def at(name,value):row[name]=row[name][:bi]+value+row[name][bi+1:]
        prev=row['marks'][bi]
        if prev=='3' and not item:return
        if item:
            at('marks','3')
            row['native91'][bi]=item['native']
            at('route91',{'075':'1','088':'2','neck':'3','neck+088':'3','new':'4','track':'5','ring':'7','arc':'8','loop':'9','ordered':'9','sweep':'s','mouth':'m','split':'t','project97':'p'}.get(item['route91'],'6'))
            if prev!='3':
                if b not in row['new68']:row['new68'].append(b)
                if body['marks'][hi]=='3':row['mutual91']+=1;body['mutual91']+=1
            row['why91'].pop(b,None)
            if b in row['failed69']:row['failed69'].remove(b)
        elif failure:
            at('marks','4');row['why91'][b]=failure
            if b not in row['failed69']:row['failed69'].append(b)
def recipe(h,b):
    return digest(packed([REV,h,b,pool[catalog[h]]['source69'],pool[catalog[b]]['source69']]))
held97=frozenset(['0ban6og2EHBy-7KO|JZfWvRwMKS6AG0DQ', '7QP7bC2V4ywZIggw|LQBHDQ5wJFKt3alr', '_Ew3SDgF_rvpn5Er|5uKTYCepc6KJkLsG', 'a8CnlP5apnV0vHqf|xzizy7G4wD2xm7xS', 'fRecepKB9PG2YJEk~fa7582f240|n78Eri40hhvudSnt', 'g85SWqBPjk8NzICm|LQBHDQ5wJFKt3alr', 'js8i3Urp4F2wxQPL|a5hgpJ5ibdJS6bcf', 'kaXEoN7aDYsuDY-c|LQBHDQ5wJFKt3alr', 'kmR2_LDMK6shiiWW|DKFu15Q995IUksPL', 'kmR2_LDMK6shiiWW|JZfWvRwMKS6AG0DQ', 'r70gpD5z9eTWVwJN|a5hgpJ5ibdJS6bcf', 'tPTYB8fu0Ve3aCfK|LQBHDQ5wJFKt3alr', 'tQa7fZfkLHFwWYt1|LQBHDQ5wJFKt3alr', 'wLGqf-TzDqI1pM49|a5hgpJ5ibdJS6bcf', 'wvgjN5wNnAtaphne|LQBHDQ5wJFKt3alr'])
need(not set(gold).intersection(held97),'withdrawal collision')
def lookup(h,b):
    if h+'|'+b in held97:return None
    q=checked(PROOF/(recipe(h,b)+'.json'))
    if not q.is_file():return None
    v=read(q);r=v.get('item') or {}
    need(v.get('rev')==REV and (v['head'],v['body'])==(h,b),'catalog conflict')
    if v.get('failure'):return None
    expected=gold.get(h+'|'+b)
    if r.get('body')==b and r.get('head')==h and (not expected or r['sha256']==expected) and asset(r['sha256']):
        return r
    return None
def recover(key):
    if key in withdrawn98:return None
    if not VALID(key):return
    ref=checked(PROOF/(key+'.ref'))
    if not ref.is_file():return
    ref=read(ref)
    if ref.get('head') in catalog and ref.get('body') in catalog:
        r=lookup(ref['head'],ref['body'])
        if r and r['sha256']==key:return r
def record(p,b):
    checked(p)
    if p.exists():
        need(sha(p)==digest(b),'conflicting file');return
    tmp=checked(p.with_suffix('.'+secrets.token_hex(7)+'.tmp'))
    save(tmp,b)
    tmp.rename(p)
def cached(h,b):
    if h+'|'+b in held97:
        return {'error':'这套搭配在动作中可能出现变形。已保留当前人物和动作，请换一个搭档。','reason91':'动作检查未通过','held97':True}

    if not all(catalog[u] in installed() for u in (h,b)):
        return {'error':'缺少匹配的素材包。请检查素材库并重启工作台。'}
    for folder in (CACHE,PROOF):
        need(folder.resolve()==folder,'invalid storage')
        folder.mkdir(parents=True,exist_ok=True)
    item=lookup(h,b)
    if item:
        update(h,b,item)
        return dict(item,cached=True)
    start=time.perf_counter()
    a,back=pool[catalog[h]],pool[catalog[b]]
    hint=a['route91'][catalog[b]]
    task97=recipes().get(h+'|'+b)
    if task97:
        need(hint=='p' and a['marks'][catalog[b]]=='3','invalid route')
    elif a.get('source97')or back.get('source97'):
        return {'error':'暂不支持这个组合。已保留当前人物和动作。','reason91':a.get('why91',{}).get(b,'此方向仍待验证')}
    if hint=='0' and (a.get('loop91') or back.get('loop91')):hint='9'
    if hint=='0' and (a.get('mouth91') or back.get('mouth91')):hint='m'
    if b in a.get('pendant91',[]):hint+='^'
    elif b in a.get('static91',[]):hint+='!'
    elif b in a.get('decorated91',[]):hint+='+'
    if a.get('seamN',8)!=back.get('seamN',8) and not(hint.startswith(('t','p')) and a['marks'][catalog[b]]=='3'):
        return {'error':'领口结构不同。请点「此头可互换」查看可用搭配。','reason91':'跨结构待验证'}

    entry='worker97.py' if task97 else 'worker95.py' if b=='E8CPnDXL-67hlLVw' else 'player91.py'
    argv=[sys.executable,'-E','-P','-B','-X','utf8',str(RULES/entry),h,b,'candidate','p' if task97 else hint]
    with tempfile.TemporaryDirectory(prefix='job-',dir=PROOF) as scratch:
        target=Path(scratch)/'inputs'
        target.mkdir()
        for uid in (h,b):
            key,raw=source(uid)
            (target/(key+'.glb')).write_bytes(raw)
        env={**os.environ,'STUDIO_ASSEMBLY_INPUT':scratch}
        for name in ('OPENBLAS_NUM_THREADS','OMP_NUM_THREADS','MKL_NUM_THREADS','NUMEXPR_NUM_THREADS','BLIS_NUM_THREADS'):
            env[name]='1'
        cp=subprocess.run(argv,cwd=RULES,env=env,input=packed(task97) if task97 else b'',
                          stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=55,
                          creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
    if cp.returncode and b"No module named 'numpy'" in cp.stderr:
        return {'error':'换头换身需要 NumPy。请运行程序目录的 install-assembly.cmd 后重启。'}
    if cp.returncode:
        print('build error',h,b,cp.stderr.decode('utf8','replace')[-1800:],flush=True)
        raise ValueError('build failure')
    summary,sep,blob=cp.stdout.partition(b'\n')
    need(sep and len(summary)<512000,'invalid response')
    v=json.loads(summary);item=v.get('item')
    log=dict(head=h,body=b,rev=REV)
    path=checked(PROOF/(recipe(h,b)+'.json'))
    if not item:
        need(not blob and h+'|'+b not in gold,'cannot reproduce tested direction')
        note=v['failure']
        update(h,b,failure=note)
        return {'error':note+'。保留当前人物和动作，试试「双向搭配」。','reason91':note}
    need((h,b)==(item['head'],item['body']) and 0<len(blob)==item['bytes']<=64*1024*1024 and
         digest(blob)==item['sha256'] and blob[:4]==b'glTF' and int.from_bytes(blob[8:12],'little')==len(blob),'bad GLB')
    key=item['sha256']
    need(key==gold.get(h+'|'+b,key),'regression')
    item['ms']=round((time.perf_counter()-start)*1000)
    record(checked(CACHE/(key+'.glb')),blob)
    record(path,packed(dict(log,item=item)))
    record(checked(PROOF/(key+'.ref')),packed(dict(head=h,body=b)))
    need(recover(key)==item,'cannot reopen saved result')
    update(h,b,item)
    print('assembled',h,b,key,item['route91'],item['ms'],flush=True)
    return dict(item,cached=False)
def post(handler):
    reply=handler.cafe_json
    if not handler.local_asset_access() or handler.headers.get('Origin')!=handler.server.workbench_origin or handler.headers.get('Transfer-Encoding'):
        handler.close_connection=True
        return reply(403,{'error':'请从本机工作台操作。'})
    try:
        n=int(handler.headers.get('Content-Length','0'))
        if not 0<n<=512 or handler.headers.get_content_type()!='application/json':raise ValueError
        data=json.loads(handler.rfile.read(n))
        if not isinstance(data,dict) or set(data)!={'head','body'}:raise ValueError
        h,b=data['head'],data['body']
        if not all(isinstance(x,str) and x in catalog for x in (h,b)) or h==b:raise ValueError
    except (TypeError,ValueError):
        handler.close_connection=True
        return reply(400,{'error':'请从图鉴选择两套不同造型。'})
    if not buildLock.acquire(blocking=False):return reply(429,{'error':'另一套正在组装。当前人物保留，稍后再试。'})
    try:
        try:result=cached(h,b)
        except Exception as exc:
            print('assembly',h,b,repr(exc),flush=True)
            return reply(200,{'error':'未能核对组装结果，请检查本地文件或重启工作台。已保留当前人物。'})
        return reply(200,result)
    finally:buildLock.release()
