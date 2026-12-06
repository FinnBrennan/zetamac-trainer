#!/usr/bin/env bash
# Run on the Oracle VM to pull latest code and restart.
set -euo pipefail
cd ~/mental-math-trainer
git pull origin main
cd pipeline
uv sync
sudo systemctl restart mentalmath-pipeline
sudo systemctl status mentalmath-pipeline --no-pager
