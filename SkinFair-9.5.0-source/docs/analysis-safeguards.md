# SkinFair research comparison

The existing classifier remains active. This comparison is disabled by default. It does not edit a saved prediction. Only use authorized dermoscopic images in a private research environment.

## Reported Colab test results

These values came from the project owner's summary. The full report and checkpoints have yet to be independently verified.

| Metric | Highest score | Melanoma threshold |
|---|---:|---:|
| Accuracy | 88.29% | 80.44% |
| Balanced accuracy | 78.58% | 78.16% |
| Macro F1 | 0.809 | 0.785 |
| Melanoma recall | 63.25% | 93.37% |
| Melanoma precision | 69.54% | 40.90% |
| Missed melanomas | 61 | 11 |
| False melanoma alerts | 46 | 224 |

The threshold caught 50 additional melanomas and added 178 false alerts. Neither setting rules out melanoma. Keep model selection and threshold tuning on validation data. Use independent external data for confirmation before considering clinical use. These results do not establish performance across skin tones or on ordinary phone images.

## Load a trusted run

In the completed Colab notebook, list the selected files and record the report digest separately.

```python
import hashlib, json
from pathlib import Path
root = Path('/content/drive/MyDrive/SkinFair-Ensemble-v1')
report = root / 'ensemble-report.json'
raw = report.read_bytes()
spec = json.loads(raw)
print(hashlib.sha256(raw).hexdigest())
print(report.name, *[key + '.pth' for key in spec['weights']])
print(spec['weights'], spec['threshold'])
```

1. Copy only the listed files into a private, read-only directory at DATA_DIR/research-ensemble on the backend. DATA_DIR defaults to the backend directory. Keep weights, resume files, credentials and patient data out of Git and public storage.
2. Set RESEARCH_ENSEMBLE_SHA256 to the trusted digest and restart the backend. Use the backend ML dependencies including PyTorch and timm. Integrity checks run on first comparison. Use a separate directory when rotating files and restart before use.
3. As a super administrator, request GET /api/research/ensemble/{prediction_uuid} for an accessible saved dermoscopic image. The response includes research scores, the threshold decision, individual choices and the existing class. All results require review. A screening rejection returns 422, a busy worker returns 429 and model failure returns 503.
4. Clear RESEARCH_ENSEMBLE_SHA256 and restart to disable. One model is cached per worker. Measure memory and latency with the actual selected models before increasing concurrency.

## Camera and privacy

Alignment uses a recent frame sent to the configured server. Manual capture remains available. The automatic outline estimates a central dark region with image processing. Faint, multiple or off-center spots, hair and shadows can mislead it. Check the outline before interpreting measurements. Score gaps and disagreement are warning heuristics.

Route uploads and explanations through the backend. Never mount these directories directly on a web server or CDN. Purge old proxy caches and exclude query strings and share tokens from proxy logs. Share and mobile image tickets expire after ten minutes. Refresh the record for fresh links. Revocation cannot recall downloaded copies.

History and last-result browser caches now use tab session storage. This shortens offline retention and does not encrypt device storage. Clear site data on shared devices. Protect database files, backups and existing logs separately. This review does not certify compliance.

## Repeat the private checkpoint test

In an isolated development checkout, place the selected files in backend/research-ensemble. From backend, use the trusted SHA-256 value recorded in Colab.

```sh
SKINFAIR_TEST_REPORT_SHA256="$TRUSTED_REPORT_HASH" python -m pytest -q tests/test_trained_comparison.py
```

The test runs a repository sample through the authenticated research endpoint twice, checks score consistency and confirms the saved class is unchanged. It skips when the test hash is unset. It does not enable the ensemble in the running application or reproduce population-level accuracy.

### View the same case side by side

With research mode enabled, a signed-in super administrator can open
`/report/PREDICTION_UUID?compare=1` for a saved dermoscopy result. The ordinary report stays unchanged.
The comparison requests an authenticated research prediction on the saved JPEG.
The current column uses the original stored decision. The original model may have processed the upload
before JPEG re-encoding. Each model uses its own melanoma decision threshold, so the selected class
can differ from the highest score. A score is not accuracy. Review against independent labels.
