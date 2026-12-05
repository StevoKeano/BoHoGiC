from pathlib import Path
import re
import os

pat = re.compile(r'createParcel|parcelCount|stakeParcel|incubatorNodes')
for p in Path('.').rglob('*'):
    if p.is_dir() or '.git/' in str(p):
        continue
    if p.suffix not in {'.js', '.html', '.css', '.json', '.md', '.py'}:
        continue
    try:
        text = p.read_text()
    except Exception as exc:
        continue
    hits = [(i, l.strip()[:120]) for i, l in enumerate(text.splitlines(), 1) if pat.search(l)]
    if hits:
        print('===', p, os.path.getsize(p), 'bytes,', len(text.splitlines()), 'lines,', len(hits), 'hits')
        for i, l in hits[:8]:
            print(f'  {i}: {l}')
