@echo off
REM One-command local start for Windows
cd /d %~dp0
if not exist .venv (
  python -m venv .venv
  call .venv\Scripts\activate
  python -m pip install --upgrade pip
  pip install torch torchvision --index-url https://download.pytorch.org/whl/cpu
  pip install -r backend\requirements.txt
) else (
  call .venv\Scripts\activate
)
if not exist models\clip-vision\config.json python scripts\export_clip.py
if not exist .env copy .env.example .env
if not exist frontend\dist (
  cd frontend
  call npm install
  call npm run build
  cd ..
)
cd backend
echo Open http://localhost:8000  (login: admin@skinfair.ai / Admin@123)
echo E-mails go to Settings ^> E-mail outbox until SMTP is set in .env
uvicorn main:app --host 0.0.0.0 --port 8000
