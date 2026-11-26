#!/bin/zsh
# TIDY_1 build helper: remove the RED marker from the named tests in
# scripts/tests/tidy-1.test.mjs, ONE edit.mjs call per test, so every edit is
# journalled. Usage: scripts/tidy-1/unred.sh 'GP: an unset' 'GP: a usable' ...
set -e
F=scripts/tests/tidy-1.test.mjs
for name in "$@"; do
  line=$(grep -F "test('$name" "$F" | grep -F ', RED,' | head -1)
  [ -n "$line" ] || { echo "no red test starting: $name"; exit 1 }
  n=$(grep -cF -- "$line" "$F"); [ "$n" = 1 ] || { echo "line not unique: $name"; exit 1 }
  new=${line/, RED,/,}
  printf '%s\n@@REPLACE@@\n%s\n' "$line" "$new" | node scripts/edit.mjs "$F"
done
