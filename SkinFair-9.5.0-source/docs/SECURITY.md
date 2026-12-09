# Security checklist (version 5.1)

What protects the app and its data, and what to check before putting a server on the internet.

## Checked in 5.1

| Area | State |
|---|---|
| Known vulnerable packages | `pip-audit` and `npm audit` find **0** issues in the packages that ship (CI checks this on every push). `python-jose` (unfixed issues in its `ecdsa` dependency) was replaced by `PyJWT`; React Router was updated to 7.18. Existing sign-ins stay valid. |
| Passwords | bcrypt (cost 12), breached-password check, lockout after repeated failures, rate-limited sign-in, constant-time checks. |
| Sign-in | HttpOnly + SameSite cookies with CSRF tokens (web), bearer tokens (phone app), optional authenticator-app or e-mail codes, passkeys, idle lock, session list with sign-out everywhere. |
| Secrets | Mail passwords, Google tokens and the Firebase key are stored **encrypted**. Nothing secret is in the code: you enter them in the app. `SECRET_KEY` is generated on first start. |
| Headers | Strict Content-Security-Policy, `X-Frame-Options`, `nosniff`, `Referrer-Policy`, `Permissions-Policy` (camera only for this app), `Cross-Origin-*-Policy`; HTTPS redirect and HSTS when `FORCE_HTTPS=true`. |
| Access | Every analysis is visible only to its owner, the doctor it is assigned to, and admins. Case chat and appointments follow the same rule; chat photos are kept outside the public folder and are served only to people on the case. |
| Uploads | Size limits, images decoded and re-saved (this removes hidden content and location data), JPEG-only live-camera frames. |
| Audit | Sign-ins, views, changes, reviews, chat messages and admin actions are written to the audit log. |
| Notifications | E-mails and push messages never contain diagnoses or chat text, only "something is waiting". |
| Backups | Encrypted with a key derived from `SECRET_KEY`; a safety backup is taken before restores and data wipes. |

## Before exposing a server to the internet

1. Use HTTPS (Caddy in `deploy/install-server.sh` does this) and set `FORCE_HTTPS=true`, `PUBLIC_URL`, `TRUSTED_HOSTS`, `CORS_ORIGINS`.
2. Turn on two-step sign-in for admins (Admin panel → Policies).
3. Keep automatic backups on and copy them to another disk (Admin panel → Backups).
4. Update when the app tells you a new version is out (desktop: Help → Check for updates).

## Known limits

* Analysis photos are served from `/static/uploads/` under long random names (not guessable, but not behind sign-in). Chat photos are behind sign-in.
* The AI result is decision support, not a diagnosis.
