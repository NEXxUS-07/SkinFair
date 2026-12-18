"""CPU feasibility benchmark only. Usage: python ml/thumbnail_baseline.py RGB.zip output_dir"""
import base64
import hashlib
import io
import json
from pathlib import Path
import re
import sys
import zlib

import numpy as np
import pandas as pd
from sklearn.ensemble import ExtraTreesClassifier
from sklearn.metrics import classification_report, balanced_accuracy_score
import joblib


def run(source, output):
    notebook = Path(__file__).resolve().parents[1] / 'notebooks/SkinFair-9.8.ipynb'
    cell = ''.join(json.loads(notebook.read_text())['cells'][3]['source'])
    packed = re.search(r"b64decode\('([^']+)'\)", cell).group(1)
    manifest = zlib.decompress(base64.b64decode(packed))
    meta = pd.read_csv(io.BytesIO(manifest))
    data = pd.read_csv(source, compression='zip' if source.read_bytes()[:2] == b'PK' else None, dtype=np.uint8)
    labels = np.array(['akiec','bcc','bkl','df','nv','vasc','mel'])[data.pop('label')]
    if not np.array_equal(labels,meta.dx) or meta.groupby('lesion_id').split.nunique().max()!=1:
        raise ValueError('Unexpected order or lesion overlap')
    images = data.to_numpy().reshape(-1,28,28,3).astype(np.float32)/255
    patches = [images,images[:,7:21,7:21],images[:,10:18,10:18]]
    x = np.hstack([fn(p,axis=(1,2)) for p in patches for fn in (np.mean,np.std)] +
                  [images.reshape(-1,7,4,7,4,3).mean((2,4)).reshape(len(images),-1)])
    train = meta.split.eq('train')
    model = ExtraTreesClassifier(n_estimators=120,min_samples_leaf=3,class_weight='balanced',random_state=42,n_jobs=1)
    model.fit(x[train],labels[train])
    output.mkdir(exist_ok=True)
    report = {'split_sha256':hashlib.sha256(manifest).hexdigest(),
              'limitations':'28px research baseline. Row order assumed within each label. No clinical or fairness validation.'}
    for name in ('val','test'):
        mask = meta.split.eq(name)
        pred = model.predict(x[mask])
        report[name] = classification_report(labels[mask],pred,output_dict=True,zero_division=0)
        report[name]['balanced_accuracy'] = float(balanced_accuracy_score(labels[mask],pred))
        print(name,report[name]['accuracy'],report[name]['balanced_accuracy'])
    (output/'baseline.json').write_text(json.dumps(report,indent=2))
    joblib.dump(model,output/'thumbnail.joblib',compress=3)


if __name__ == '__main__':
    run(Path(sys.argv[1]),Path(sys.argv[2]))
