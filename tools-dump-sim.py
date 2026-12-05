from pathlib import Path

src = Path('src/sim-engine.js').read_text().splitlines()
print('lines:', len(src))
for i, l in enumerate(src, 1):
    print(f'{i}: {l}')
