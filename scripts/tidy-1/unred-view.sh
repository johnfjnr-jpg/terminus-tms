#!/bin/zsh
# TIDY_1 view build helper: lift EVERY red marker from the two view test files,
# ONE edit.mjs call per test, so every lift is journalled (the hook refuses an
# unrouted edit). Node: ", RED," becomes ","; vitest: "test.fails(" becomes
# "test(". Usage: scripts/tidy-1/unred-view.sh
set -e
N=scripts/tests/tidy-1-view.test.mjs
R=frontend-react/src/__tests__/tidy-1-view.test.tsx
grep -F ', RED,' "$N" | while IFS= read -r line; do
  n=$(grep -cF -- "$line" "$N"); [ "$n" = 1 ] || { echo "line not unique: $line"; exit 1 }
  printf '%s\n@@REPLACE@@\n%s\n' "$line" "${line/, RED,/,}" | node scripts/edit.mjs "$N" >/dev/null
done
grep -F 'test.fails(' "$R" | while IFS= read -r line; do
  n=$(grep -cF -- "$line" "$R"); [ "$n" = 1 ] || { echo "line not unique: $line"; exit 1 }
  new=$(printf '%s' "$line" | sed 's/test\.fails(/test(/')
  printf '%s\n@@REPLACE@@\n%s\n' "$line" "$new" | node scripts/edit.mjs "$R" >/dev/null
done
echo "red left: node $(grep -cF ', RED,' "$N"), react $(grep -cF 'test.fails(' "$R")"
