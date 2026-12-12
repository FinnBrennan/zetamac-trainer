#!/usr/bin/env bash
# Run this once on the Oracle Cloud ARM VM as ubuntu user.
set -euo pipefail

# System deps
sudo apt-get update -y
sudo apt-get install -y git curl build-essential

# Install uv
curl -LsSf https://astral.sh/uv/install.sh | sh
source "$HOME/.local/bin/env"

# Clone repo
git clone https://github.com/FinnBrennan/mental-math-trainer.git ~/mental-math-trainer
cd ~/mental-math-trainer/pipeline

# Create data dir
mkdir -p data

# Write env file (fill in DATABASE_URL from your Supabase project settings)
if [ -z "${DATABASE_URL:-}" ]; then
    echo "Enter your Supabase DATABASE_URL (from project settings > database):"
    read -r DATABASE_URL
fi
cat > .env << ENVEOF
DATABASE_URL="${DATABASE_URL}"
DUCKDB_PATH="/home/ubuntu/mental-math-trainer/pipeline/data/mental_math.duckdb"
ENVEOF

# Install deps
uv sync

# Write systemd service
sudo tee /etc/systemd/system/mentalmath-pipeline.service > /dev/null << 'SVCEOF'
[Unit]
Description=Mental Math Pipeline
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=ubuntu
WorkingDirectory=/home/ubuntu/mental-math-trainer/pipeline
EnvironmentFile=/home/ubuntu/mental-math-trainer/pipeline/.env
ExecStart=/home/ubuntu/.local/bin/uv run python -m mental_math.ingest.listener
Restart=always
RestartSec=10
StandardOutput=journal
StandardError=journal

[Install]
WantedBy=multi-user.target
SVCEOF

# Enable and start
sudo systemctl daemon-reload
sudo systemctl enable mentalmath-pipeline
sudo systemctl start mentalmath-pipeline

echo ""
echo "Done. Check status with:"
echo "  sudo systemctl status mentalmath-pipeline"
echo "  sudo journalctl -u mentalmath-pipeline -f"
