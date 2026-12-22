#!/usr/bin/env bash
# engram-project-check.test.sh — red de `scripts/setup/check-engram-project.sh`.
#
# Lo que importa probar no es que avise cuando difieren (eso es lo fácil) sino que se CALLE en
# los casos legítimos: repo sin engram, nombres iguales (aunque cambie mayúsculas), opt-out. Un
# aviso que salta de más en cada arranque se aprende a ignorar y se lleva puestos los reales.
# Ninguno de estos casos toca git ni la red: carpetas temporales sin .git (el script mira el
# directorio tal cual cuando no hay repo).
#
# Correr: bash scripts/tests/engram-project-check.test.sh
set -uo pipefail
SCRIPT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/setup/check-engram-project.sh"
# Niega la escritura de una carpeta también en Windows, donde chmod no la saca.
NO_ACCESS="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib/no-access.js"
fallos=0
check() { # check <nombre> <esperado> <obtenido>
  if [ "$2" = "$3" ]; then echo "✅ $1"; else echo "❌ $1 — esperaba [$2], obtuvo [$3]"; fallos=$((fallos+1)); fi
}
contiene() { # contiene <nombre> <aguja> <pajar>
  if printf '%s' "$3" | grep -F -- "$2" >/dev/null; then echo "✅ $1"; else echo "❌ $1 — no encontré [$2] en: $3"; fallos=$((fallos+1)); fi
}
nuevo_repo() { local d; d="$(mktemp -d)"; mkdir -p "$d/.engram"; echo "$d"; }
config() { printf '{ "project_name": "%s", "other": 1 }\n' "$2" > "$1/.engram/config.json"; }

# 1. Coinciden → silencio, exit 0 (también en --strict).
r="$(nuevo_repo)"; config "$r" totora; printf 'totora\n' > "$r/.engram-project"
out="$(bash "$SCRIPT" --strict "$r" 2>&1)"; rc=$?
check "coinciden: exit 0" 0 "$rc"; check "coinciden: sin aviso" "" "$out"

# 2. Coinciden salvo mayúsculas → silencio (engram normaliza a minúsculas).
r="$(nuevo_repo)"; config "$r" pluginforms; printf 'PluginForms\n' > "$r/.engram-project"
out="$(bash "$SCRIPT" --strict "$r" 2>&1)"; rc=$?
check "mayúsculas: exit 0" 0 "$rc"; check "mayúsculas: sin aviso" "" "$out"

# 3. Difieren → aviso con los DOS nombres; exit 1 en --strict, 0 sin --strict (advisory).
r="$(nuevo_repo)"; config "$r" totora; printf 'TotoraBackend\n' > "$r/.engram-project"
out="$(bash "$SCRIPT" --strict "$r" 2>&1)"; rc=$?
check "difieren: exit 1 en --strict" 1 "$rc"
contiene "difieren: nombra config.json" '"totora"' "$out"
contiene "difieren: nombra .engram-project" '"TotoraBackend"' "$out"
out="$(bash "$SCRIPT" "$r" 2>&1)"; rc=$?
check "difieren: exit 0 sin --strict (advisory)" 0 "$rc"
contiene "difieren: igual avisa sin --strict" "DOS nombres" "$out"

# 4. .engram/ sin ningún nombre → aviso.
r="$(nuevo_repo)"
out="$(bash "$SCRIPT" --strict "$r" 2>&1)"; rc=$?
check "sin nombre: exit 1 en --strict" 1 "$rc"; contiene "sin nombre: lo dice" "NINGÚN archivo" "$out"

# 5. Sólo uno de los dos archivos → silencio (un nombre es un nombre; no hay desacuerdo).
r="$(nuevo_repo)"; config "$r" totora
out="$(bash "$SCRIPT" --strict "$r" 2>&1)"; rc=$?
check "sólo config.json: exit 0" 0 "$rc"; check "sólo config.json: sin aviso" "" "$out"
r="$(mktemp -d)"; printf 'totora\n' > "$r/.engram-project"
out="$(bash "$SCRIPT" --strict "$r" 2>&1)"; rc=$?
check "sólo .engram-project: exit 0" 0 "$rc"; check "sólo .engram-project: sin aviso" "" "$out"

# 6. Repo sin engram → silencio.
r="$(mktemp -d)"
out="$(bash "$SCRIPT" --strict "$r" 2>&1)"; rc=$?
check "sin engram: exit 0" 0 "$rc"; check "sin engram: sin aviso" "" "$out"

# 7. Opt-out → silencio aunque difieran.
r="$(nuevo_repo)"; config "$r" a; printf 'b\n' > "$r/.engram-project"
out="$(TYCON_NO_ENGRAM_PROJECT_CHECK=1 bash "$SCRIPT" --strict "$r" 2>&1)"; rc=$?
check "opt-out: exit 0" 0 "$rc"; check "opt-out: sin aviso" "" "$out"

# 8. .engram-project vacío con config.json → aviso específico.
r="$(nuevo_repo)"; config "$r" totora; : > "$r/.engram-project"
out="$(bash "$SCRIPT" --strict "$r" 2>&1)"; rc=$?
check "archivo vacío: exit 1 en --strict" 1 "$rc"; contiene "archivo vacío: lo dice" "VACÍO" "$out"

# 9-13. Carpeta madre (no es un repo, agrupa varios): engram rechaza todo guardado ahí si no hay
# `.engram/config.json` en la madre. El chequeo lo fija con el nombre ya decidido.
madre() { local d; d="$(mktemp -d)"; mkdir -p "$d/RepoA/.git" "$d/RepoB/.git"; echo "$d"; }
proyecto_de() { sed -n 's/.*"project_name"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$1/.engram/config.json" 2>/dev/null; }

# 9. El CLAUDE.md de la madre lo declara → ése, aunque los repos digan otro.
r="$(madre)"; printf '# X\n\n## Engram: proyecto = "MadreDecl"\n' > "$r/CLAUDE.md"
mkdir -p "$r/RepoA/.engram"; config "$r/RepoA" otro
out="$(bash "$SCRIPT" --strict "$r" 2>&1)"; rc=$?
check "madre con CLAUDE.md: exit 0" 0 "$rc"; check "madre con CLAUDE.md: usa el declarado" MadreDecl "$(proyecto_de "$r")"
contiene "madre con CLAUDE.md: lo avisa" "MadreDecl" "$out"
r="$(madre)"; printf 'TODAS las llamadas MCP de engram DEBEN incluir `project: "acmeforms"`.\nengram sync --project Otro\n' > "$r/CLAUDE.md"
bash "$SCRIPT" "$r" >/dev/null 2>&1
check "madre con CLAUDE.md: forma project: \"x\"" acmeforms "$(proyecto_de "$r")"
r="$(madre)"; printf 'dotnet run --project Api/Api.csproj\n' > "$r/CLAUDE.md"
bash "$SCRIPT" "$r" >/dev/null 2>&1
check "madre: un --project que no es de engram no cuenta" "$(basename "$r")" "$(proyecto_de "$r")"

# 10. Sin CLAUDE.md, los repos de adentro coinciden → ése.
r="$(madre)"; mkdir -p "$r/RepoA/.engram" "$r/RepoB/.engram"; config "$r/RepoA" acme; config "$r/RepoB" Acme
bash "$SCRIPT" "$r" >/dev/null 2>&1
check "madre: repos que coinciden" acme "$(proyecto_de "$r")"

# 11. Los repos no coinciden y no hay CLAUDE.md → el nombre de la carpeta.
r="$(madre)"; mkdir -p "$r/RepoA/.engram" "$r/RepoB/.engram"; config "$r/RepoA" uno; config "$r/RepoB" dos
bash "$SCRIPT" "$r" >/dev/null 2>&1
check "madre: repos distintos → nombre de la carpeta" "$(basename "$r")" "$(proyecto_de "$r")"

# 12. La madre ya lo fija → no se toca y no avisa.
r="$(madre)"; mkdir -p "$r/.engram"; config "$r" fijado; printf 'engram project: "otro"\n' > "$r/CLAUDE.md"
out="$(bash "$SCRIPT" --strict "$r" 2>&1)"; rc=$?
check "madre ya fijada: exit 0" 0 "$rc"; check "madre ya fijada: sin aviso" "" "$out"; check "madre ya fijada: no la cambia" fijado "$(proyecto_de "$r")"

# 13. Un solo repo adentro → no es ambiguo para engram: no se escribe nada.
r="$(mktemp -d)"; mkdir -p "$r/RepoA/.git"
out="$(bash "$SCRIPT" --strict "$r" 2>&1)"; rc=$?
check "un solo repo: sin aviso" "" "$out"; check "un solo repo: no escribe" "" "$(ls -A "$r" | grep -F .engram)"

# 14. La carpeta personal agrupa repos, pero su .engram/ es la base de engram → no se toca.
r="$(madre)"
FAKE_HOME_LIB="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib/fake-home.sh"
out="$(source "$FAKE_HOME_LIB"; fake_home_create "$r" >/dev/null 2>&1; bash "$SCRIPT" --strict "$r" 2>&1)"; rc=$?
check "carpeta personal: sin aviso" "" "$out"; check "carpeta personal: no escribe" "" "$(ls -A "$r" | grep -F .engram)"

# 15. La madre tiene un config.json sin nombre legible → no se pisa.
r="$(madre)"; mkdir -p "$r/.engram"; printf '{ "otra": 1 }\n' > "$r/.engram/config.json"
bash "$SCRIPT" "$r" >/dev/null 2>&1
check "config.json sin nombre: no lo pisa" '{ "otra": 1 }' "$(cat "$r/.engram/config.json")"

# 16. Un solo repo de adentro lo fija → no se hereda: va el nombre de la carpeta.
r="$(madre)"; mkdir -p "$r/RepoA/.engram"; config "$r/RepoA" ajeno
bash "$SCRIPT" "$r" >/dev/null 2>&1
check "un solo repo lo fija: no lo hereda" "$(basename "$r")" "$(proyecto_de "$r")"

# 17. Dentro de un repo git de verdad que contiene otros → no es carpeta madre: no escribe.
r="$(madre)"; git -C "$r" init -q 2>/dev/null
out="$(bash "$SCRIPT" --strict "$r" 2>&1)"; rc=$?
check "dentro de un repo: sin aviso" "" "$out"; check "dentro de un repo: no escribe" "" "$(ls -A "$r" | grep -F .engram)"

# 18. La madre no deja escribir → avisa, --strict sale 1 y no queda ningún temporal. Negar escribir en una carpeta
# depende de los permisos: donde no frenan, el caso se saltea con ese motivo.
if node "$NO_ACCESS" frenan; then
  r="$(madre)"; node "$NO_ACCESS" sin-escritura "$r"
  out="$(bash "$SCRIPT" --strict "$r" 2>&1)"; rc=$?
  node "$NO_ACCESS" devolver "$r" 755
  check "sin permiso: exit 1 en --strict" 1 "$rc"; contiene "sin permiso: lo dice" "No pude escribir" "$out"
  check "sin permiso: sin temporales" "" "$(ls -A "$r" | grep -F .engram)"
else
  echo "⏭ sin permiso: se saltea — los permisos no frenan acá (root, o administrador con el privilegio de respaldo): node lee y escribe igual"
fi

# 19. El nombre de la carpeta no sirve como proyecto → lo dice así, sin escribir.
d="$(mktemp -d)"; r="$d/Mis Proyectos"; mkdir -p "$r/RepoA/.git" "$r/RepoB/.git"
out="$(bash "$SCRIPT" --strict "$r" 2>&1)"; rc=$?
check "nombre inválido: exit 1 en --strict" 1 "$rc"; contiene "nombre inválido: lo dice" "no sirve como proyecto" "$out"
check "nombre inválido: no escribe" "" "$(ls -A "$r" | grep -F .engram)"

# 20-24. Lo que encontró el pase adversarial: la prosa no es un nombre.
r="$(madre)"; printf 'Engram guarda por proyecto: cada repo tiene lo suyo.\nengram: proyecto: no mezclar\nengram subproject: foo\n' > "$r/CLAUDE.md"
bash "$SCRIPT" "$r" >/dev/null 2>&1
check "prosa sin comillas: no es un nombre" "$(basename "$r")" "$(proyecto_de "$r")"
r="$(madre)"; printf 'Usar engram con project: "primero", no el project: "segundo"\n' > "$r/CLAUDE.md"
bash "$SCRIPT" "$r" >/dev/null 2>&1
check "dos en el renglón: vale el primero" primero "$(proyecto_de "$r")"
r="$(madre)"; printf 'Antes de commitear: engram sync --project DeComando\n' > "$r/CLAUDE.md"
bash "$SCRIPT" "$r" >/dev/null 2>&1
check "comando engram --project: cuenta" DeComando "$(proyecto_de "$r")"
r="$(madre)"; out="$(cd "$r" && bash "$SCRIPT" . 2>&1)"
check "argumento «.»: usa el nombre real de la carpeta" "$(basename "$(cd "$r" && pwd -P)")" "$(proyecto_de "$r")"
r1="$(madre)"; mkdir -p "$r1/RepoA/.engram" "$r1/RepoB/.engram"; config "$r1/RepoA" Foo; config "$r1/RepoB" foo
r2="$(madre)"; mkdir -p "$r2/RepoA/.engram" "$r2/RepoB/.engram"; config "$r2/RepoA" Foo; config "$r2/RepoB" foo
LC_ALL=C bash "$SCRIPT" "$r1" >/dev/null 2>&1; LC_ALL=en_US.UTF-8 bash "$SCRIPT" "$r2" >/dev/null 2>&1
check "mayúsculas: el mismo nombre con cualquier idioma" "$(proyecto_de "$r1")" "$(proyecto_de "$r2")"

# 25-30. T-1248: el chequeo y los ganchos de commit leen los dos archivos con el mismo lector
# (scripts/lib/engram-project-name.sh); un archivo de varios renglones da el mismo nombre en los dos lados.
LECTOR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/lib/engram-project-name.sh"
r="$(nuevo_repo)"; printf '{\n  "project_name":\n    "totora"\n}\n' > "$r/.engram/config.json"; printf 'otro\n' > "$r/.engram-project"
out="$(bash "$SCRIPT" --strict "$r" 2>&1)"; rc=$?
check "config.json en varios renglones: ve el desacuerdo" 1 "$rc"; contiene "config.json en varios renglones: nombra el valor" '"totora"' "$out"
r="$(nuevo_repo)"; config "$r" foo; printf 'foo\n# nota\n' > "$r/.engram-project"
out="$(bash "$SCRIPT" --strict "$r" 2>&1)"; rc=$?
check "nota debajo del nombre: no es parte del nombre" 0 "$rc"; check "nota debajo del nombre: sin aviso" "" "$out"
r="$(nuevo_repo)"; config "$r" foo; printf '\n  foo  \n' > "$r/.engram-project"
out="$(bash "$SCRIPT" --strict "$r" 2>&1)"; rc=$?
check "renglón vacío al principio: no es VACÍO" 0 "$rc"; check "renglón vacío al principio: sin aviso" "" "$out"
f="$(mktemp)"; printf '\n\nfoo\n# nota\n' > "$f"
check "lector: primer renglón con texto" foo "$(. "$LECTOR"; engram_name_from_file "$f")"
check "lector: archivo que no existe da vacío" "" "$(. "$LECTOR"; engram_name_from_file "$f.no")"
printf '{\n "project_name": "a",\n "sub": { "project_name": "b" }\n}\n' > "$f"
check "lector: vale el primer project_name" a "$(. "$LECTOR"; engram_name_from_config "$f")"
printf 'ma\361ana\n' > "$f"
check "lector: el mismo nombre con cualquier idioma" "$(. "$LECTOR"; LC_ALL=C engram_name_from_file "$f")" "$(. "$LECTOR"; LC_ALL=en_US.UTF-8 engram_name_from_file "$f")"
check "lector: un byte fuera de UTF-8 no vacía el nombre" 7 "$(. "$LECTOR"; LC_ALL=en_US.UTF-8 engram_name_from_file "$f" | LC_ALL=C wc -c | tr -d ' ')"
# los dos ganchos que exportan la memoria al commitear: los *pre-commit*.sh de scripts/hooks
for gancho in "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"/hooks/*pre-commit*.sh; do
  g="$(basename "$gancho")"
  check "$g: lee el nombre con el lector compartido" 1 "$(grep -c 'engram_name_from_file' "$gancho")"
  check "$g: no lee .engram-project por su cuenta" 0 "$(grep -c "tr -d '\[:space:\]' <" "$gancho")"
  check "$g: sin el lector, el respaldo lee con la misma regla" 1 "$(grep -cF "$(grep -o "awk '{ gsub.*exit }'" "$LECTOR")" "$gancho")"
done

echo; if [ "$fallos" -eq 0 ]; then echo "engram-project-check: todo verde"; exit 0; else echo "engram-project-check: $fallos fallo(s)"; exit 1; fi
