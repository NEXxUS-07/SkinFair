"""E-mails carry the sender's ID card (photo inline) and the patient's medical identity card."""
from services import email_cards, email_service


def test_cards_render_with_inline_photo_and_details():
    sender = email_cards.Card("sender", "Dr. Asha Rao", "Doctor", "SF-ABC123", "Main clinic", [("E-mail", "a@x.org")],
                              b"\xff\xd8fakejpeg", "jpeg")
    patient = email_cards.Card("patient", "Ravi Kumar", "Patient", "PT-1F2E3D", "", [("Patient ID", "PT-1F2E3D"),
                                                                                   ("Condition", "Melanoma (high risk)")])
    s, p, images = email_cards.render(sender, patient)
    assert "DR. ASHA RAO" in s.upper() and "ID No: SF-ABC123" in s and "Sent by" in s
    assert "MEDICAL IDENTITY CARD" in p and "Melanoma (high risk)" in p and "Ravi Kumar" in p
    assert len(images) == 1 and f"cid:{images[0][0]}" in s          # the photo travels inside the e-mail
    assert ">RK<" in p                                               # no photo: initials
    page = email_service._layout("New message", "Hi", ("Open", "https://clinic.example.org/messages"),
                                 cards=(s, p + email_cards.details_html([("Sent by", "Dr. Asha Rao"), ("Sent to", "r@x.org")])))
    e = email_service.Email("r@x.org", "New message", page, "text", None, "care", images)
    m = email_service._build(e, {"from": "clinic@example.org"})
    types = [x.get_content_type() for x in m.walk()]
    assert "multipart/related" in types and "image/jpeg" in types
    assert "About this e-mail" in page and "data:image/jpeg;base64" in email_cards.inline_for_outbox(page, images)


def test_every_email_has_the_new_theme_and_a_sender():
    e = email_service.welcome_email("n@x.org", "Nita")
    assert "Care Team" in e.html and "Sent by" in e.html and e.images == []


def test_a_patient_who_sends_is_shown_with_their_medical_identity_card():
    me = email_cards.Card("patient", "Ravi Kumar", "Patient", "PT-1F2E3D", "", [("Patient ID", "PT-1F2E3D"),
                          ("Condition", "Nevus (low risk)"), ("Allergies", "Penicillin"), ("Emergency contact", "Asha · +91 98765 43210")],
                          b"\xff\xd8fakejpeg", "jpeg")
    s, p, images = email_cards.render(me, None)
    assert "MEDICAL IDENTITY CARD" in s and "SENT BY THE PATIENT" in s and "Sent by &nbsp;" not in s
    assert "Penicillin" in s and "Emergency contact" in s and p == ""
    assert len(images) == 1 and f"cid:{images[0][0]}" in s


def test_profile_keeps_allergies_and_emergency_contact(client, auth):
    r = client.patch("/api/auth/me", headers=auth, json={"allergies": "Penicillin", "emergency_contact": "Asha +91 98765 43210"})
    assert r.status_code == 200 and r.json()["allergies"] == "Penicillin" and r.json()["emergency_contact"].startswith("Asha")
    r = client.patch("/api/auth/me", headers=auth, json={"allergies": "", "emergency_contact": ""})
    assert r.json()["allergies"] is None and r.json()["emergency_contact"] is None   # an empty field clears it
