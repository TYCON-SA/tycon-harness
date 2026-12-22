#!/usr/bin/env bash
# Una parte de scripts/tests/harness-parity.test.sh: corre el archivo entero dejando pasar sólo su bloque
# (scripts/tests/lib/suite-parts.sh). Para correr todo: bash scripts/tests/harness-parity.test.sh
SUITE_PART=2/3 exec bash "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/harness-parity.test.sh"
