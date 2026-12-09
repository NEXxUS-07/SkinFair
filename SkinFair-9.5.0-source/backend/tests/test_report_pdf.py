"""One-page A4 PDF report, downloaded directly."""
import io


def test_report_pdf_is_one_a4_page(client, auth, sample_image):
    with open(sample_image, "rb") as f:
        r = client.post("/api/predict", files={"file": ("x.jpg", f, "image/jpeg")}, data={"patient_ref": "P-77", "lesion_site": "back",
                                                                                         "force_dermoscopic": "true"}, headers=auth)
    assert r.status_code == 200, r.text
    pid = r.json()["id"]
    res = client.get(f"/api/history/{pid}/report.pdf", headers=auth)
    assert res.status_code == 200 and res.headers["content-type"] == "application/pdf"
    assert "attachment" in res.headers["content-disposition"] and res.content[:5] == b"%PDF-"
    from pypdf import PdfReader
    rd = PdfReader(io.BytesIO(res.content))
    assert len(rd.pages) == 1
    w, h = float(rd.pages[0].mediabox.width), float(rd.pages[0].mediabox.height)
    assert abs(w - 595.3) < 1 and abs(h - 841.9) < 1          # A4 in points
    text = rd.pages[0].extract_text()
    assert "P-77" in text and "CLASS PROBABILITIES" in text and "VERIFY THIS REPORT" in text


def test_report_pdf_needs_access(client, auth):
    import uuid
    assert client.get(f"/api/history/{uuid.uuid4()}/report.pdf", headers=auth).status_code == 404


def test_spot_finder_boxes(client, auth, sample_image):
    from services import lesion_detector
    if not lesion_detector.available():
        import pytest
        pytest.skip("detector model not installed")
    with open(sample_image, "rb") as f:
        pid = client.post("/api/predict", files={"file": ("x.jpg", f, "image/jpeg")}, data={"force_dermoscopic": "true"}, headers=auth).json()["id"]
    d = client.get(f"/api/history/{pid}/spots", headers=auth).json()
    assert d["available"] and "CC BY 4.0" in d["credit"]
    assert len(d["spots"]) >= 1
    s = d["spots"][0]
    assert 0 <= s["box"][0] < s["box"][2] <= 1 and 0 <= s["box"][1] < s["box"][3] <= 1
    assert s["label"] in ("acne", "bcc", "melanoma", "nevus") and 0 < s["score"] <= 1
    assert client.get(f"/api/history/{pid}/spots", headers=auth).json() == d      # cached


def test_clinic_poster_pdf(client):
    from tests.test_superadmin import super_browser
    from tests.test_auth import csrf
    sa = super_browser()
    r = sa.post("/api/care/poster.pdf", json={"clinic": "Sunrise Skin Clinic", "url": "https://clinic.example.org", "color": "blue"},
                headers=csrf(sa))
    assert r.status_code == 200 and r.content[:4] == b"%PDF"
    from pypdf import PdfReader
    import io
    pdf = PdfReader(io.BytesIO(r.content))
    assert len(pdf.pages) == 1 and "Sunrise Skin Clinic" in pdf.pages[0].extract_text()
    assert sa.post("/api/care/poster.pdf", json={"url": "javascript:alert(1)"}, headers=csrf(sa)).status_code == 422
