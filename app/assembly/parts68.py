"""Optional R27.068 extension: conservative material-only seam discovery.

This module deliberately leaves R27.057's compiler, 8-point seam and 8 mm gate
untouched. It only broadens the name check for supplementary primitives when
their vertex stream and skinning are identical to the main stream and their
weights prove an unambiguous head/body owner.
"""
import copy
import re

from extend import Extra
import extend as _e
import batch
import numpy as np


class Extra68(Extra):
    """Extra with a name-agnostic, but still geometry/weight-conservative split."""

    def partition(self, strip):
        if len(self.main)==1:
            pr=self.main[0]
            if pr.get('targets') or pr.get('mode',4)!=4:raise ValueError('unsupported combined surface')
            tri=self.get(pr['indices']).reshape(-1,3)
            if not np.isfinite(self.score).all():raise ValueError('invalid weight classification')
            pick=self.score[tri].min(axis=1)>=.99999
            if int(pick.sum())!=self.m['parts'][0]['head'] or not pick.any() or pick.all():
                raise ValueError('ambiguous combined surface')
            return [(tri[pick],tri[~pick])]
        try:
            return super().partition(strip)
        except ValueError as ex:
            if not str(ex).startswith(("other extra material ","mixed supplementary material")):
                raise

        base = {"face", "body", "eyebrow", "eyemouth", "hair"}
        proxy = copy.copy(self)
        proxy.g = dict(self.g)
        proxy.m = dict(self.m)
        proxy.m["parts"] = [dict(x) for x in self.m["parts"]]
        proxy.g["materials"] = [dict(x) for x in self.g["materials"]]
        seen = set()
        extra = []
        for i, (pr, p) in enumerate(zip(self.main, proxy.m["parts"], strict=True)):
            mat = proxy.g["materials"][pr["material"]]
            assert mat["name"] == p["name"]
            tag = p["name"].rsplit("_", 1)[-1].lower()
            if tag in base:
                if tag in seen:
                    raise ValueError("duplicate primary role")
                seen.add(tag)
            else:
                if len(self.main) == 1:
                    raise ValueError("combined single material")
                if pr["attributes"] != self.main[0]["attributes"] or pr.get("targets") or pr.get("mode", 4) != 4:
                    raise ValueError("different vertex stream or morph")
                vertices = np.unique(self.get(pr["indices"]))
                if not len(vertices):
                    raise ValueError("empty extra")
                v = self.score[vertices]
                if not np.isfinite(v).all():
                    raise ValueError("non-finite supplementary skin score")
                if v.min() >= 0.99999 and p["head"] == p["triangles"] and not p["mixed"] and not p["body"]:
                    tag = "eyebrow"
                elif v.max() <= 0.00001 and p["body"] == p["triangles"] and not p["mixed"] and not p["head"]:
                    tag = "body"
                elif not p['mixed'] and p['body'] and p['head'] and re.search('alpha',p['name'],re.I):
                    tri=self.get(pr['indices']).reshape(-1,3)
                    influence=self.score[tri]
                    top=influence.min(1)>=.99999
                    bottom=influence.max(1)<=.00001
                    if not np.all(top^bottom) or top.sum()!=p['head'] or bottom.sum()!=p['body']:
                        raise ValueError('mixed supplementary triangles')
                    tag='body'
                    extra.append(dict(index=i,name=p['name'],side='split',faces=p['triangles']))
                    mat["name"] = p["name"] = "role_" + tag
                    continue
                else:raise ValueError("mixed supplementary material")
                if tag == "body" and re.search("eye|hair|sunglass", p["name"], re.I):
                    raise ValueError("contradictory face material")
                extra.append({"index": i, "name": p["name"], "side": "body" if tag == "body" else "head", "faces": p["triangles"]})
            mat["name"] = p["name"] = "role_" + tag
        if not {"face", "body", "hair"} <= seen:
            raise ValueError("missing primary material")
        if not extra:
            raise ValueError("no conservative supplementary material")
        self.extra = extra
        return batch.r.Input.partition(proxy, strip)

    def ring(self, debug=False):
        if hasattr(self,'slots'):return
        if len(self.main)==1:
            raw=self.m
            self.m=dict(raw,parts=[dict(raw['parts'][0],name='combined_body')])
            try:batch.r.Input.ring(self,debug)
            finally:self.m=raw
            return
        batch.r.Input.ring(self,debug)
        used = {q for s in self.slots.values() for side in (0, 1) for q in s[side]}
        for item in getattr(self, "extra", []):
            i = item["index"]
            if item['side']=='split':
                up,down=self.parts[i]
                if set(up.ravel())&set(down.ravel()) or not used.isdisjoint(np.concatenate((up.ravel(),down.ravel()))) or len(up)+len(down)!=item['faces']:
                    raise ValueError('crossed split')
                continue
            side = int(item["side"] == "body")
            if len(self.parts[i][side]) != item["faces"] or len(self.parts[i][1-side]):
                raise ValueError("ambiguous supplementary assignment")
            if not used.isdisjoint(self.parts[i][side].ravel()):
                raise ValueError("supplementary material touches seam")


__all__ = ["Extra68"]
