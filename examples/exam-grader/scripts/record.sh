#!/usr/bin/env bash
# Record one session: a good run for each student and one failed run per planted bug (the cassette is wiped first).
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
exec python scripts/lab.py record
