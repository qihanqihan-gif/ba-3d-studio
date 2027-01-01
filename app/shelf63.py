"""Only a successful, server-built base GLB may be pinned. No file paths from the browser."""
import hashlib, json, os, re, tempfile, threading, time
from pathlib import Path

valid = re.compile('[0-9a-f]{64}').fullmatch
MAX = 64 * 1024**2
VERSION = 'ba.assembled.v1'
FIELDS = ('head', 'body', 'name', 'sha256', 'bytes', 'native', 'joints')
from gateway95 import withdrawn98

class Shelf:
    def __init__(self, root):
        if not root.is_absolute(): raise ValueError('个人资料目录需绝对路径')
        self.root = root/'assembled'
        self.lock = threading.Lock()

    def checked(self, path):
        if path.resolve()!=path or not path.is_relative_to(self.root):
            raise ValueError('个人目录位置异常，已停止。')
        return path

    def metadata(self, key):
        if key in withdrawn98: return None
        if not valid(key): return None
        directory = self.checked(self.root/key)
        note = self.checked(directory/'actor.json')
        file = self.checked(directory/'actor.glb')
        if not note.is_file() or not file.is_file() or note.stat().st_size>16384: return None
        item=json.loads(note.read_bytes())
        if not isinstance(item,dict) or item.get('schema')!=VERSION or item.get('sha256')!=key: return None
        for field in ['head','body','name']:
            if not isinstance(item.get(field),str) or not 0<len(item[field])<201: return None
        for field in ['native','bytes','joints','savedAt']:
            if type(item.get(field))!=int or item[field]<0: return None
        if not 0<item['bytes']<=MAX or file.stat().st_size!=item['bytes']: return None
        return {k:item[k] for k in (*FIELDS,'savedAt')}

    def retrieve(self,key):
        try:
            item=self.metadata(key)
            if item:
                p=self.checked(self.root/key/'actor.glb')
                if hashlib.sha256(p.read_bytes()).hexdigest()==key:
                    return item,p
        except (TypeError,OSError,ValueError,RuntimeError): pass
        return None,None

    def listing(self):
        rows=[]; missing=0
        self.checked(self.root)
        if self.root.is_dir():
            for p in self.root.iterdir():
                if not valid(p.name): continue
                try: row=self.metadata(p.name)
                except (ValueError,OSError,RuntimeError): row=None
                if row: rows.append(row)
                else: missing+=1
        rows.sort(key=lambda r:(-r['savedAt'],r['name'],r['sha256']))
        return dict(items=rows,unavailable=missing)

    def save(self,key,engine):
        with self.lock:
            directory=self.checked(self.root/key)
            if directory.exists():
                row,_=self.retrieve(key)
                if row: return dict(item=row,existing=True)
                raise ValueError('个人目录里的这份底模不完整或已改变，未覆盖。')
            source=engine['recover'](key)
            file=engine['asset'](key) if source else None
            if not file or not 0<source['bytes']<=MAX: raise ValueError('组装结果已失效，请重新组装。')
            blob=file.read_bytes()
            if len(blob)!=source['bytes'] or hashlib.sha256(blob).hexdigest()!=key:
                raise ValueError('底模校验失败，请重新组装。')
            item={k:source[k] for k in FIELDS}
            item.update(schema=VERSION,savedAt=int(time.time()*1000))
            self.checked(self.root).mkdir(parents=True,exist_ok=True)
            draft=Path(tempfile.mkdtemp(dir=self.root,prefix='.saving-'))
            for name,data in [('actor.glb',blob),('actor.json',json.dumps(item,ensure_ascii=False,indent=2).encode())]:
                with self.checked(draft/name).open('xb') as f:
                    f.write(data); f.flush(); os.fsync(f.fileno())
            # Only complete pairs have a visible directory. Interrupted drafts remain hidden.
            if directory.exists(): raise ValueError('该文件夹已被占用，请刷新后重试。')
            draft.rename(directory)
            row,_=self.retrieve(key)
            if not row: raise ValueError('保存后校验失败，请检查个人目录。')
            return dict(item=row,existing=False)

    def request(self,h,engine,write=False):
        answer=h.cafe_json
        if not h.local_asset_access() or h.headers.get('X-Asset-Request')!='1' or (write and
           (not h.server.workbench_origin or h.headers.get('Origin')!=h.server.workbench_origin)):
            h.close_connection=True
            return answer(403,{'error':'请使用本机工作台。'})
        try:
            if not write: return answer(200,self.listing())
            length=int(h.headers.get('Content-Length','0'))
            if not 0<length<=256 or h.headers.get_content_type()!='application/json' or h.headers.get('Transfer-Encoding'):
                raise ValueError
            data=json.loads(h.rfile.read(length))
            if not isinstance(data,dict) or set(data)!={'sha256'} or not isinstance(data['sha256'],str) or not valid(data['sha256']):
                raise ValueError
        except (ValueError,TypeError,RuntimeError,OSError):
            h.close_connection=True
            return answer(400,{'error':'请检查本机个人目录或重新选择底模。'})
        try: result=self.save(data['sha256'],engine)
        except (OSError,RuntimeError,KeyError,TypeError,ValueError) as exc:
            return answer(409,{'error':str(exc) if type(exc)==ValueError and str(exc).endswith('。') else '保存失败，请检查个人目录与可用空间。'})
        return answer(200,result)
