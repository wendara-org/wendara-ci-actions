#!/usr/bin/env bash
set -euo pipefail

gradle_properties=()
while IFS= read -r property; do
  [[ -z "$property" ]] && continue
  if [[ ! "$property" =~ ^[a-zA-Z][a-zA-Z0-9_.-]*=[a-zA-Z0-9_.:/,+-]*$ ]]; then
    echo "Invalid integration Gradle property. Use one name=value per line." >&2
    exit 2
  fi
  gradle_properties+=("-P$property")
done <<< "${JAVA_INTEGRATION_GRADLE_PROPERTIES:-}"

echo "▶ Running Java integration tests..."

# Check if there are any *TestIT.java files
if ! find . -type f -name "*TestIT.java" -print -quit | grep -q .; then
  echo "⚠️ No integration tests found. Skipping."
  exit 0
fi

if ! "${GRADLEW:-./gradlew}" \
  integrationTest \
  --tests '*TestIT' \
  --build-cache \
  --parallel \
  --stacktrace \
    --configuration-cache \
    "${gradle_properties[@]}"; then
  echo "❌ Integration tests failed. Printing a short failure summary:"
  "$(dirname "$0")/summarize-java-test-failures.sh" integrationTest
  exit 1
fi

echo "✅ Integration tests completed."
