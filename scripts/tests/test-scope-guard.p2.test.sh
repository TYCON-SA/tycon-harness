#!/usr/bin/env bash
# Una parte de scripts/tests/test-scope-guard.test.sh: corre el archivo entero dejando pasar sólo su bloque
# (scripts/tests/lib/suite-parts.sh). Para correr todo: bash scripts/tests/test-scope-guard.test.sh
SUITE_PART=2/4 exec bash "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/test-scope-guard.test.sh"
