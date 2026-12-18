"""Build a private Linux/web research bundle from a clean distribution and tracked sources."""
import argparse
import hashlib
import os
from pathlib import Path
import subprocess
import sys
from zipfile import ZipFile, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
os.chdir(ROOT)
sys.path.insert(0, str(ROOT / 'backend'))
from services.research_ensemble import manifest
from check_weights import verify


def build(target, pin):
    private = Path('backend/research-ensemble')
    spec = manifest(private, pin)
    failures = verify(ROOT)
    if failures:
        raise ValueError(failures)
    names = subprocess.check_output(['git','ls-files','-z','--','backend','models','ml','results',
                                     'scripts/start-local.sh','docs/analysis-safeguards.md'], text=True)
    paths = {Path(x) for x in names.split('\0') if x}
    allowed = {'alembic','alembic.ini','gallery','email_art','schema.sql','models','routers','schemas','services','similar','tools','requirements.txt'}
    paths = {p for p in paths if p.parts[0] != 'backend' or p.parts[1] in allowed
             or (len(p.parts) == 2 and p.suffix == '.py')}
    paths.update(private/(key+'.pth') for key in spec['weights'])
    paths.add(private/'ensemble-report.json')
    paths.add(Path('backend/tests/assets/mel_sample.jpg'))
    dist = Path('frontend/dist')
    if not (dist/'index.html').is_file() or not (dist/'sw.js').is_file():
        raise ValueError('Build the frontend first')
    paths.update(p for p in dist.rglob('*') if p.is_file())
    sums = []
    with ZipFile(target, 'x', compression=ZIP_DEFLATED, compresslevel=1) as bundle:
        def write(name, data):
            bundle.writestr('SkinFair-9.8/'+name, data)
            sums.append(f'{hashlib.sha256(data).hexdigest()}  {name}\n')
        for p in sorted(paths):
            if p.is_symlink() or p.suffix in {'.db','.sqlite','.pem','.key','.env'} or p.name.startswith('.env'):
                raise ValueError(p)
            write(str(p), p.read_bytes())
        write('research-report.sha256', f'{pin}  {private}/ensemble-report.json\n'.encode())
        write('START-HERE.md', Path('docs/local-build.md').read_bytes())
        bundle.writestr('SkinFair-9.8/SHA256SUMS',''.join(sums))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output',type=Path)
    parser.add_argument('report_sha256')
    args = parser.parse_args()
    os.umask(0o077)
    build(args.output,args.report_sha256)
