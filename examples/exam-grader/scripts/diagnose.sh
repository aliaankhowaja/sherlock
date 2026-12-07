#!/usr/bin/env bash
# Diagnose every planted bug offline from the recording, and compare with what each bug should blame.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
exec python scripts/lab.py diagnose
