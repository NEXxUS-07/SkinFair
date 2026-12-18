# SkinFair 9.8 • Linux web build

Keep this bundle private. It contains your trained weights. Use a fresh folder and a local Linux x86-64 machine with Python 3.12, venv, Bash, and several GB of free space. The first launch needs internet access for Python packages. The web interface is already built.

1. Extract the entire ZIP and open a terminal in the SkinFair-9.8 folder.
2. Run `bash scripts/start-local.sh --verify` to check file integrity.
3. Run `bash scripts/start-local.sh` and visit http://127.0.0.1:8000 on the same computer.
4. Create the first administrator account. Use a unique password. Stop the server with Ctrl+C.

## Compare the trained models

Restart with `bash scripts/start-local.sh --research`. Sign in as a super administrator and open a saved dermoscopic report. Copy its prediction UUID from the report URL. In the same signed-in browser open the following address after replacing the placeholder.

    http://127.0.0.1:8000/api/research/ensemble/PREDICTION_UUID

The JSON includes the existing class, candidate class, individual model choices, scores and warnings. The melanoma threshold is an experimental decision rule. It produced 11 missed melanomas and 224 false alerts in the supplied test report. Do not use the result to diagnose or exclude disease. Normal predictions and saved records remain unchanged. Restart without the flag to disable comparison.

This build is for local evaluation. Use the included backend/tests/assets/mel_sample.jpg for a functional test. Keep the folder private and use encrypted storage. Local accounts, records and photos can persist under backend after shutdown. Never share a used installation or expose it to a network. Keep the original ZIP separate. See docs/analysis-safeguards.md for limitations.
