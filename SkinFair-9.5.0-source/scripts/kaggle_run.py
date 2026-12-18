"""Submit only SkinFair's notebook and private metadata using local Kaggle CLI credentials."""
import argparse
import json
from pathlib import Path
import re
import shutil
import subprocess
import tempfile

SOURCE = Path(__file__).resolve().parents[1] / 'notebooks'


def stage(username, folder):
    if not re.fullmatch(r'[a-zA-Z0-9_-]{1,64}', username):
        raise ValueError('Supply a Kaggle username, never a credential.')
    config = json.loads((SOURCE / 'kernel-metadata.json').read_text())
    config.update(id=f'{username}/skinfair-98', is_private=True)
    notebook = 'SkinFair-9.8.ipynb'
    if config['code_file'] != notebook:
        raise ValueError('Unexpected notebook filename')
    shutil.copyfile(SOURCE / notebook, folder / notebook)
    (folder / 'kernel-metadata.json').write_text(json.dumps(config, indent=2))
    return config['id']


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('username')
    parser.add_argument('action', choices=['check','submit','status','download'])
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as tmp:
        name = stage(args.username, Path(tmp))
        if args.action == 'check':
            print('Private job prepared locally for', name, '— no upload')
            return
        if not shutil.which('kaggle'):
            parser.error('Install and sign in to the Kaggle CLI first.')
        commands = {'submit':['push','-p',tmp], 'status':['status',name],
                    'download':['output',name,'-p','kaggle-results']}
        subprocess.run(['kaggle','kernels',*commands[args.action]],check=True)


if __name__ == '__main__':
    main()
