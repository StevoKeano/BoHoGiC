from pathlib import Path

src = Path('tests/sim-engine.test.js').read_text().splitlines()
for i, l in enumerate(src[16:60], start=17):
    print(f'{i}: {l}')
