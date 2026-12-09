"""HL7 v2 result messages and one-click sending to a hospital system (here: a fake MLLP interface engine)."""
import socket
import threading

from tests.test_auth import csrf
from tests.test_review_share_passkeys import _prediction
from tests.test_superadmin import super_browser


def _fake_mllp_server(received: list) -> int:
    srv = socket.socket()
    srv.bind(("127.0.0.1", 0))
    srv.listen(1)

    def serve():
        conn, _ = srv.accept()
        buf = b""
        while not buf.endswith(b"\x1c\x0d"):
            buf += conn.recv(65536)
        msg = buf.strip(b"\x0b\x1c\x0d").decode()
        received.append(msg)
        ctl = msg.split("\r")[0].split("|")[9]
        conn.sendall(b"\x0b" + f"MSH|^~\\&|HIS|H|SkinFairAI|SKINFAIR|20260101||ACK|1|P|2.5.1\rMSA|AA|{ctl}\r".encode() + b"\x1c\x0d")
        conn.close()
        srv.close()
    threading.Thread(target=serve, daemon=True).start()
    return srv.getsockname()[1]


def test_hl7_and_send(client, sample_image):
    sa = super_browser()
    p = _prediction(sa, sample_image)
    seg = sa.get(f"/api/history/{p['id']}/hl7").text.strip("\r").split("\r")
    assert seg[0].startswith("MSH|^~\\&|SkinFairAI|") and "ORU^R01" in seg[0] and "|2.5.1|" in seg[0]
    assert seg[1].startswith("PID|1||PT-9^^^SKINFAIR^PI")
    assert any(s.startswith("OBX|1|CWE|SKINLESION-DX") and "^SCT" in s for s in seg)
    assert sum(s.startswith("OBX") and "SKINLESION-P-" in s for s in seg) == 7

    assert sa.post(f"/api/history/{p['id']}/send-to-hospital", headers=csrf(sa)).status_code == 409
    got: list = []
    port = _fake_mllp_server(got)
    r = sa.put("/api/admin/hospital-link", json={"mode": "hl7_mllp", "host": "127.0.0.1", "port": port,
                                                 "receiving_facility": "CITY|HOSP", "token": "secret-token"}, headers=csrf(sa))
    assert r.status_code == 200, r.text
    assert r.json()["token_set"] is True and "token_enc" not in r.json() and r.json()["receiving_facility"] == "CITYHOSP"
    assert sa.post(f"/api/history/{p['id']}/send-to-hospital", headers=csrf(sa)).json() == {"ok": True, "mode": "hl7_mllp", "detail": "ACK AA"}
    assert got and "CITYHOSP" in got[0].split("\r")[0]
    assert sa.put("/api/admin/hospital-link", json={"mode": "fhir", "url": "not a url"}, headers=csrf(sa)).status_code == 422
    assert sa.put("/api/admin/hospital-link", json={"mode": "off", "token": "-"}, headers=csrf(sa)).json()["token_set"] is False
