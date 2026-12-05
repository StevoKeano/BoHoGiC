from pathlib import Path
import re

pat = re.compile(r'stakeParcel|storageNodes|stakedAt|capitalCommitted|energyStored', re.I)
for p in sorted(list(Path('src').glob('*.js')) + list(Path('tests').glob('*.js')) + [Path('index.html'), Path('styles.css')]):
    hits = [(i, l.rstrip()) for i, l in enumerate(p.read_text().splitlines(), 1) if pat.search(l)]
    if hits:
        print('===', p, len(hits), 'hits')
        for i, l in hits[:60]:
            print(f'  {i}: {l.strip()[:140]}')
