#!/usr/bin/env bash
# Una parte de scripts/tests/nightly-dependencies.test.sh: corre el archivo entero dejando pasar sólo su bloque
# (scripts/tests/lib/suite-parts.sh). Para correr todo: bash scripts/tests/nightly-dependencies.test.sh
SUITE_PART=3/4 exec bash "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/nightly-dependencies.test.sh"
