"""Validate the two Git LFS assets without importing ML dependencies."""
from pathlib import Path
import hashlib
import sys

ROOT = Path(__file__).resolve().parents[1]
EXPECTED = {
    'clip-vision/model.safetensors': 'c4b4116d13401fc475b88c2081e3c0229b704cab9a7f6341ce8db11c2a028a3c',
    'detector/best.onnx': '0ba0bc9974e917733b81cc92739134ec519b7929519911096d2fdbc4c3d96366',
}


def verify(root):
    failures = []
    for name, expected in EXPECTED.items():
        path = root / 'models' / name
        if not path.is_file():
            failures.append(f'{name} missing')
            continue
        digest = hashlib.sha256()
        with path.open('rb') as f:
            for block in iter(lambda: f.read(1024 * 1024), b''):
                digest.update(block)
        if digest.hexdigest() != expected:
            failures.append(f'{name} invalid or unresolved Git LFS pointer')
    return failures


if __name__ == '__main__':
    errors = verify(ROOT)
    if errors:
        sys.exit('\n'.join(errors) + '\nRun git lfs pull from the repository root.')
    print('Both model weights verified.')
