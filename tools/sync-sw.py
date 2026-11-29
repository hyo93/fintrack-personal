#!/usr/bin/env python3
"""Regenerate the SHELL list in service-worker.js from src/ and icons/, and set VERSION from package.json.
Usage: python3 tools/sync-sw.py"""
import json, os, re
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
version = json.load(open(os.path.join(root, 'package.json')))['version']
files = []
for d in ['icons', 'src']:
    for dp, _, fs in os.walk(os.path.join(root, d)):
        files += [os.path.relpath(os.path.join(dp, f), root) for f in fs if f != '.DS_Store']
files.sort(key=lambda x: (not x.startswith('icons'), x))
p = os.path.join(root, 'service-worker.js')
s = open(p).read()
body = "const SHELL = [\n  './',\n  'index.html',\n  'manifest.json',\n" + ",\n".join(f"  '{f}'" for f in files) + "\n];"
s = re.sub(r"const SHELL = \[.*?\];", body, s, flags=re.S)
s = re.sub(r"const VERSION = '[0-9.]+';", f"const VERSION = '{version}';", s)
open(p, 'w').write(s)
print(f'service-worker.js: {len(files)} files, version {version}')
