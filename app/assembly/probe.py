"""Use unchanged 046 builder, but with role-aware verified catalog input and isolated output."""
from pathlib import Path
import hashlib, json, sys, re, traceback, time
import numpy as np
P=Path(__file__).resolve().parent
sha=lambda b:hashlib.sha256(b).hexdigest()
import rig46 as r
