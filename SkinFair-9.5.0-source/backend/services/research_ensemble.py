"""Opt-in, isolated inference for SkinFair-Ensemble-v1. Never writes clinical records."""
from __future__ import annotations

import hashlib
import json
import math
from pathlib import Path
from threading import Lock

import numpy as np

from services.analysis_checks import assess

CLASSES = ['akiec','bcc','bkl','df','mel','nv','vasc']
ARCH = {'dino':'vit_small_patch14_dinov2.lvd142m',
        'effv2':'tf_efficientnetv2_s.in21k_ft_in1k',
        'convnext':'convnext_tiny.fb_in22k_ft_in1k',
        'prior':'efficientnet_b0.ra_in1k'}
RUN = 'e6e3e0d79c5d588a8d393f46c8af2a306f45d5743b0e680fa7f6ce09b07b7352-research'


def digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def manifest(root, expected):
    report = root/'ensemble-report.json'
    if report.is_symlink() or report.stat().st_size > 1_000_000:
        raise ValueError('Invalid report file')
    raw = report.read_bytes()
    if hashlib.sha256(raw).hexdigest() != expected:
        raise ValueError('Untrusted report digest')
    spec = json.loads(raw)
    if spec['run'] != RUN or spec['classes'] != CLASSES:
        raise ValueError('Unexpected split or label order')
    weights = spec['weights']
    if not weights or not set(weights).issubset(ARCH) or any(
            type(w) not in (float, int) or not 0 < w <= 1 for w in weights.values()):
        raise ValueError('Invalid ensemble weights')
    if not math.isclose(sum(weights.values()), 1) or not 0 < spec['threshold'] <= 1:
        raise ValueError('Invalid decision parameters')
    for key in weights:
        file = root/(key+'.pth')
        if (spec['backbones'][key] != ARCH[key] or file.is_symlink() or not file.is_file()
                or file.stat().st_size > 200_000_000 or digest(file) != spec['checkpoint_sha256'][key]):
            raise ValueError('Invalid model or checksum for ' + key)
    return spec


class ResearchEnsemble:
    """Serialize runs, cache one CPU member, and use mapped, weights-only checkpoints."""
    def __init__(self, root, expected):
        self.root = Path(root)
        self.spec = manifest(self.root, expected)
        self.lock = Lock()
        self.key = self.model = None

    def load(self, key):
        import timm
        import torch
        if key == self.key:
            return self.model
        self.key = self.model = None
        path = self.root/(key+'.pth')
        if path.is_symlink() or digest(path) != self.spec['checkpoint_sha256'][key]:
            raise ValueError('Checkpoint changed')
        ck = torch.load(path, weights_only=True, map_location='cpu', mmap=True)
        if (ck['backbone'] != ARCH[key] or ck['classes'] != CLASSES or ck['img_size'] != 224
                or (key != 'prior' and ck['signature'] != RUN)):
            raise ValueError('Incompatible checkpoint')
        options = {'img_size':224} if key == 'dino' else {}
        model = timm.create_model(ARCH[key], pretrained=False, num_classes=7, drop_rate=.2, **options)
        model.load_state_dict(ck['state_dict'], strict=True, assign=True)
        self.model = model.eval()
        self.key = key
        return self.model

    def predict(self, photo):
        import torch
        from torchvision.transforms.functional import normalize, resize, to_tensor
        from services.ml_service import decision_order
        pixels = to_tensor(resize(photo.convert('RGB'), [224,224]))
        opinions = {}
        with self.lock, torch.inference_mode():
            # Start with the cached member, so consecutive runs reuse it.
            for key in sorted(self.spec['weights'], key=lambda k: k != self.key):
                model = self.load(key)
                cfg = model.pretrained_cfg
                x = normalize(pixels, cfg['mean'], cfg['std'])
                views = torch.stack([x, x.flip(-1), x.flip(-2), x.flip((-1,-2))])
                p = model(views).float().softmax(-1).mean(0).numpy()
                if not np.isfinite(p).all() or p.shape != (7,):
                    raise ValueError('Invalid output')
                opinions[key] = p
                del model
        combined = sum(opinions[k]*w for k,w in self.spec['weights'].items())
        i = decision_order(combined, CLASSES, self.spec['threshold'])[0]
        checks = assess(None, combined, opinions.values(), i)
        return {'research_only':True, 'status':'unvalidated', 'review_required':True,
                'scores':dict(zip(CLASSES,combined.tolist())), 'candidate_class':CLASSES[i],
                'member_choices':{k:CLASSES[int(p.argmax())] for k,p in opinions.items()},
                'threshold':self.spec['threshold'], 'reasons':checks['reasons']}
