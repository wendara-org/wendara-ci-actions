#!/usr/bin/env bash
set -euo pipefail

case "${1:-}" in
  test|integrationTest) task="$1" ;;
  *) echo "Usage: $0 test|integrationTest" >&2; exit 2 ;;
esac

command -v python3 >/dev/null || { echo "::error::Python 3 is required." >&2; exit 1; }
python3 - "$task" <<'PY'
from pathlib import Path
import sys
import xml.etree.ElementTree as ET

task = sys.argv[1]
executed = 0
for report in Path(".").glob(f"**/build/test-results/{task}/TEST-*.xml"):
    suite = ET.parse(report).getroot()
    executed += sum(case.find("skipped") is None for case in suite.iter("testcase"))

if not executed:
    sys.exit(f"::error::{task} executed no tests. Check test discovery and JUnit reports.")
print(f"{task}: {executed} executed tests.")
PY
