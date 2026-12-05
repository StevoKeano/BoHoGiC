from pathlib import Path
import re

for name in ['tests/ui-smoke.test.js', 'tests/smoke.test.js', 'tests/sim-engine.test.js']:
    src = Path(name).read_text().splitlines()
    print('====', name, len(src), 'lines')
    for i, l in enumerate(src, 1):
        if re.match(r'\s*(test|describe|it)\(', l):
            print(i, l.strip()[:160])
