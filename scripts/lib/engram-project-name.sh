#!/usr/bin/env bash
# engram-project-name.sh — cómo se lee el nombre de proyecto de engram de un repo, en un solo lugar.
#
# Lo leen el chequeo (scripts/setup/check-engram-project.sh) y los dos ganchos de commit
# (scripts/hooks/engram-pre-commit.sh y scripts/hooks/git-pre-commit-global.sh). Si cada uno lo lee a su modo, un
# archivo de varios renglones da un nombre en el chequeo y otro en el commit, y el chequeo calla un desacuerdo real.
#
# Se carga con `.` y deja dos funciones; no exporta nada:
#   . "<árbol>/scripts/lib/engram-project-name.sh"
#   engram_name_from_file   <ruta de .engram-project>       # el primer renglón con texto, sin blancos
#   engram_name_from_config <ruta de .engram/config.json>   # el valor del primer project_name, aunque esté en otro renglón
# Las dos imprimen el nombre (o nada) y salen 0 aunque el archivo no exista. Leen byte a byte (LC_ALL=C): el chequeo y
# los ganchos corren con idiomas distintos y tienen que dar el mismo nombre.

# .engram-project: el primer renglón que tiene algo, sin ningún blanco. Los renglones vacíos del principio no cuentan
# y lo que viene después del primero (una nota) no se pega al nombre.
engram_name_from_file() {
  [ -f "$1" ] || return 0
  LC_ALL=C awk '{ gsub(/[[:space:]]/, "") } $0 != "" { print; exit }' "$1" 2>/dev/null
  return 0
}

# .engram/config.json: el string del primer project_name. Sin node ni jq: se juntan los renglones antes de buscarlo,
# para que `"project_name":` y su valor en renglones distintos se lean igual que en uno.
engram_name_from_config() {
  [ -f "$1" ] || return 0
  LC_ALL=C tr '\r\n' '  ' < "$1" 2>/dev/null \
    | LC_ALL=C grep -o '"project_name"[[:space:]]*:[[:space:]]*"[^"]*"' | head -1 \
    | LC_ALL=C sed 's/.*:[[:space:]]*"\([^"]*\)"$/\1/'
  return 0
}
