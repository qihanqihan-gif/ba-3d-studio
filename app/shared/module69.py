"""Optional offline entries, validated against the catalog shipped with this application."""
from pathlib import Path
import hashlib
import json
import os
import zipfile
import zlib

# One zip store can back multiple registered packs with distinct catalog pins.
def safe(path, cap):
    if path.resolve() != path or not path.is_file() or path.stat().st_size > cap:
        raise ValueError('文件缺失或大小异常')
    return path

def unpack(z, row):
    info = z.getinfo('models/' + row['id'] + '.glb')
    if (info.file_size != row['bytes'] or info.file_size > 64*1024**2
            or info.compress_type != zipfile.ZIP_DEFLATED or info.flag_bits & 1):
        raise ValueError('条目格式或大小有误')
    raw = z.read(info)
    if len(raw) != row['bytes'] or hashlib.sha256(raw).hexdigest() != row['jp42']['revision']:
        raise ValueError('内容版本不符')
    return raw

def load(existing, config, registry):
    state = dict(mode='absent', issues=[], expected=config['expected'])
    active = {}
    path = registry['locate'](config)
    catalog, data = path/config['catalog'], path/'离线数据.zip'
    def model(ident):
        row = active[ident]
        with zipfile.ZipFile(safe(data, 512*1024**2)) as z:
            return unpack(z, row)
    if os.environ.get('ANI002_SKIP66') == '1' or 'ANI002_TEST_GROUPS' in os.environ:
        state['mode'] = 'disabled'
    elif path.exists():
        try:
            if registry['manifest'](config)=='invalid': raise ValueError('分包清单不匹配')
            raw = safe(catalog, 4*1024**2).read_bytes()
            if hashlib.sha256(raw).hexdigest() != config['catalogSha256']:
                raise ValueError('目录版本不匹配')
            records = json.loads(raw)
            if len(records) != state['expected'] or not existing.keys().isdisjoint(records) or set(config['members'])!=set(records):
                raise ValueError('目录冲突')
            with zipfile.ZipFile(safe(data, 512*1024**2)) as z:
                names = z.namelist()
                if len(names) != len(set(names)) or set(names) - {'models/'+i+'.glb' for i in records}:
                    raise ValueError('目录包含重复或未知文件')
                for ident, row in records.items():
                    try:
                        unpack(z, row)
                        active[ident] = row
                    except (KeyError, OSError, EOFError, ValueError, RuntimeError, zipfile.BadZipFile, zlib.error):
                        state['issues'].append(row['label'])
            state['mode'] = 'partial' if state['issues'] else 'full'
        except (OSError, ValueError, RuntimeError, EOFError, zipfile.BadZipFile, zlib.error):
            active.clear()
            state.update(mode='invalid', issues=['目录或数据文件不完整'])
    state.update(count=len(active), clips=sum(len(x['jp42']['clips']) for x in active.values()))
    return active, model, state
