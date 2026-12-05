from pathlib import Path

src = Path('index.html').read_text().splitlines()
print('index.html lines:', len(src))
for i, l in enumerate(src, 1):
    print(f'{i}: {l}')
