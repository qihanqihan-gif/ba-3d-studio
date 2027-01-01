"""One projection for all three entry points. Pool ≠ tested direction ≠ watched motion."""
from pathlib import Path
import sys
sys.path.insert(0,str(Path(__file__).resolve().parent))
from base91 import *
def block(text):
    t=str(text).lower()
    if 'moving-collar' in t:return '领口动作待核'
    if 'ibm drift' in t or 'strict readback'in t:return '绑定待核'
    if 'collar' in t or 'narrow rest-pose' in t:return '领口未合'
    if 'external-weight' in t or 'dominant external' in t:return '部件归属冲突'
    if 'anchor-offset' in t or 'anchor distance' in t:return '挂点相距过远'
    if 'anchor-unweighted' in t or 'unweighted' in t:return '挂点缺权重'
    if 'limb-frame' in t or 'limb frame' in t or 'support frame' in t or 'local-helper' in t:return '关节姿势差异'
    if 'in dedup' in t or 'duplicate channel' in t:return '动作轨道冲突'
    if 'joint' in t or 'jnames' in t:return '骨骼对应冲突'
    if 'extensions' in t or 'material' in t:return '材质待核'
    return '结构待核'
