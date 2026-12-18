"""Run from source directory with python -m pytest ml/test_lesion_ensemble.py."""
import numpy as np
from ml.lesion_ensemble import MEL, select, scores


def test_blend_excludes_bad_model_and_keeps_sensitivity():
    labels = np.tile(np.arange(7),10)
    correct = np.eye(7)[labels]
    bad = np.roll(correct, 1, axis=1)
    chosen = select(labels, {'bad':bad, 'good':correct})
    assert chosen['weights'] == {'good':1}
    assert chosen['validation']['balanced_accuracy'] == 1


def test_threshold_tradeoff():
    labels = np.arange(7)
    p = np.eye(7)
    p[MEL,[MEL,5]] = [.2,.8]
    p[5,[MEL,5]] = [.3,.7]
    assert scores(labels,p)['mel_missed'] == 1
    chosen = select(labels, {'model':p})
    assert chosen['validation']['mel_missed'] == 0
    assert chosen['validation']['mel_false_positives'] == 1
    assert chosen['validation']['mel_precision'] == .5
