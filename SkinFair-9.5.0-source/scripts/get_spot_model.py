"""Download the spot finder model (RF-DETR-Base skin-lesion detection, ONNX, 114 MB) into models/detector/.

Model: huggingface.co/Kauhsik/rfdetr-base-skin-lesion-detection-tr (CC BY 4.0). The desktop app build bundles it;
run this once in a source checkout:  python scripts/get_spot_model.py
"""
import pathlib
import urllib.request

URL = "https://huggingface.co/Kauhsik/rfdetr-base-skin-lesion-detection-tr/resolve/main/best.onnx"
dest = pathlib.Path(__file__).resolve().parent.parent / "models" / "detector" / "best.onnx"
dest.parent.mkdir(parents=True, exist_ok=True)
if dest.exists() and dest.stat().st_size > 100_000_000:
    print("already there:", dest)
else:
    print("downloading", URL)
    urllib.request.urlretrieve(URL, dest)
    print("saved", dest, dest.stat().st_size // 1_000_000, "MB")
