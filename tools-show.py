from pathlib import Path
import sys

path = sys.argv[1]
lo = int(sys.argv[2])
hi = int(sys.argv[3])
src = Path(path).read_text().splitlines()
print(f'# {path} total lines: {len(src)}; showing {lo}-{hi}')
for i, l in enumerate(src[lo - 1:hi], start=lo):
    print(f'{i}: {l}')
