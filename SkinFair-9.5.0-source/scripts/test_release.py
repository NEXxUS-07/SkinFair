"""Offline checks for the Kaggle staging area and release model validation."""
import json
import tempfile
import unittest
from pathlib import Path

from check_weights import verify
from kaggle_run import stage


class ReleaseTest(unittest.TestCase):
    def test_missing_and_unresolved(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            clip = root / 'models/clip-vision/model.safetensors'
            clip.parent.mkdir(parents=True)
            clip.write_text('version https://git-lfs.github.com/spec/v1\n')
            errors = verify(root)
            self.assertEqual(len(errors), 2)
            self.assertIn('unresolved', errors[0])
            self.assertIn('missing', errors[1])

    def test_private_notebook_only(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            self.assertEqual(stage('demo',folder), 'demo/skinfair-98')
            metadata = json.loads((folder/'kernel-metadata.json').read_text())
            self.assertTrue(metadata['is_private'])
            self.assertTrue(metadata['enable_gpu'])
            self.assertEqual(set(p.name for p in folder.iterdir()),
                             {'kernel-metadata.json', 'SkinFair-9.8.ipynb'})
            notebook = json.loads((folder/metadata['code_file']).read_text())
            self.assertTrue(all(not cell.get('outputs') for cell in notebook['cells']))
            training = (Path(__file__).resolve().parents[1]/'ml/kaggle_train.py').read_text()
            self.assertIn(training, [''.join(c['source']) for c in notebook['cells']])


if __name__ == '__main__':
    unittest.main()
