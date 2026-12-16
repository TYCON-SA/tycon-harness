#!/usr/bin/env bash
# =============================================================================
# check-engram-project.sh — el nombre de proyecto de engram tiene que ser UNO por repo
# =============================================================================
# Por qué: la memoria persistente guarda todo por
# nombre de proyecto, y ese nombre vive en DOS archivos que nadie obliga a coincidir:
#   · .engram/config.json → project_name   (lo lee el MCP / la CLI en la sesión)
#   · .engram-project                       (lo lee engram-pre-commit.sh en cada commit)
# Cuando desacuerdan, la falla es SILENCIOSA: lo que se guarda cae en un cajón y lo que se
# busca mira otro, y "sin resultados" se lee igual que "todavía no hay historia". Ejemplo: si se
# renombra el proyecto en config.json y en el CLAUDE.md pero `.engram-project` conserva los nombres
# viejos, cada commit sincroniza bajo el cajón equivocado.
#
# Qué hace: para el repo dado (arg 1, default $PWD) AVISA —nunca bloquea— si
#   (a) hay `.engram/` pero ningún archivo declara el nombre, o
#   (b) los dos archivos declaran nombres distintos.
# Silencioso si coinciden o si el repo no usa engram. Sale 0 siempre (advisory), salvo
# `--strict`, que sale 1 cuando hay aviso (lo usan los tests y quien quiera un gate).
#
# Única escritura: en una carpeta madre (no es un repo y agrupa dos o más) sin `.engram/config.json`,
# lo crea con el nombre ya decidido, porque ahí engram rechaza todo guardado (ver «Carpeta madre»).
#
# Lo invoca install-tycon-hooks.sh en cada SessionStart (junto al chequeo de versión).
# Opt-out: TYCON_NO_ENGRAM_PROJECT_CHECK=1. Fail-open total: cualquier error interno → exit 0.
# Red: scripts/tests/engram-project-check.test.sh
# =============================================================================
set -uo pipefail
export LC_ALL=C  # el orden de las carpetas y las mayúsculas no dependen del idioma de la máquina
[[ "${TYCON_NO_ENGRAM_PROJECT_CHECK:-0}" == "1" ]] && exit 0

STRICT=0
REPO="$PWD"
for a in "$@"; do
  case "$a" in
    --strict) STRICT=1 ;;
    *) REPO="$a" ;;
  esac
done

# Sin git no hay "repo": mirar el directorio tal cual (los tests usan carpetas temporales).
if command -v git >/dev/null 2>&1; then
  top="$(git -C "$REPO" rev-parse --show-toplevel 2>/dev/null || true)"
  [[ -n "$top" ]] && REPO="$top"
fi

# Los dos archivos se leen con el mismo lector que los ganchos de commit: si el chequeo leyera a su modo, un archivo de
# varios renglones daría acá un nombre y en el commit otro.
_LECTOR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/../lib/engram-project-name.sh"
if ! { [[ -f "$_LECTOR" ]] && . "$_LECTOR" 2>/dev/null; }; then
  echo "⚠ engram: no encontré el lector del nombre de proyecto ($_LECTOR); no revisé $REPO. Reinstalá el arnés." >&2
  exit 0
fi
leer_config() { engram_name_from_config "${1:-$REPO}/.engram/config.json"; }
leer_archivo() { engram_name_from_file "$REPO/.engram-project"; }

# ── Carpeta madre: la sesión corre en una carpeta que no es un repo y agrupa varios ─────────────
# engram no sabe en qué proyecto anotar ("ambiguous project: multiple git repos found in cwd") y
# RECHAZA todo guardado, aunque la llamada nombre el proyecto: el resumen de la sesión se pierde
# entero. Lo único que engram acepta ahí es `.engram/config.json` en la carpeta madre. Si falta, se
# escribe con el nombre que ya está decidido, en este orden: el que declara el CLAUDE.md de la
# carpeta (un renglón que nombra engram con `project: "X"` o `proyecto = "X"`, el nombre entre comillas, o con un
# comando `engram … --project X`; vale el primero del renglón), el
# que comparten todos los repos de adentro que lo fijan (al menos dos), o el nombre de la carpeta (el mismo que
# engram usaría si hubiera un solo repo). Sólo crea ese archivo si no existe, en una carpeta que no es un repo;
# los repos de adentro no lo heredan (engram los resuelve por su propia raíz).
# Sin comillas no cuenta: «Engram guarda por proyecto: cada repo…» es prosa, no un nombre.
nombre_valido() { [[ "$1" =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ]]; }
nombre_de_claude_md() {
  local f linea n comilla='[`"'"'"']'
  local con_comillas="(^|[^A-Za-z])[Pp]ro(ject|yecto)(_name)?[\`*]*[[:space:]]*[:=][[:space:]]*${comilla}([A-Za-z0-9._-]+)${comilla}"
  local de_comando="(^|[^A-Za-z])engram[[:space:]]+[a-z-]+[[:space:]]+([^[:space:]]+[[:space:]]+)*--project[[:space:]]+${comilla}?([A-Za-z0-9._-]+)"
  for f in "$REPO/CLAUDE.md" "$REPO/.claude/CLAUDE.md"; do
    [[ -f "$f" ]] || continue
    while IFS= read -r linea; do
      # La captura se copia antes de validar: nombre_valido usa =~ y pisa BASH_REMATCH.
      n=""
      if [[ "$linea" =~ $con_comillas ]]; then n="${BASH_REMATCH[4]}"
      elif [[ "$linea" =~ $de_comando ]]; then n="${BASH_REMATCH[3]}"; fi
      if [[ -n "$n" ]] && nombre_valido "$n"; then printf '%s' "$n"; return 0; fi
    done < <(grep -iE 'engram' "$f" 2>/dev/null)
  done
}
nombre_de_los_repos() {
  local d n lc comun="" muestra="" cuantos=0
  for d in "$REPO"/*/; do
    [[ -e "${d}.git" ]] || continue
    n="$(leer_config "${d%/}" 2>/dev/null || true)"
    [[ -n "$n" ]] || continue
    lc="$(printf '%s' "$n" | tr '[:upper:]' '[:lower:]')"
    if [[ -z "$comun" ]]; then comun="$lc"; muestra="$n"; elif [[ "$comun" != "$lc" ]]; then return 0; fi
    cuantos=$((cuantos+1))
  done
  (( cuantos >= 2 )) && nombre_valido "$muestra" && printf '%s' "$muestra"
}
# La carpeta personal y la raíz quedan afuera: en la personal, `.engram/` es la base de datos de engram.
real_repo="$(cd "$REPO" 2>/dev/null && pwd -P || true)"
real_home="$(cd "${HOME:-/nonexistent}" 2>/dev/null && pwd -P || true)"
if [[ -z "${top:-}" && -n "$real_repo" && "$real_repo" != "/" && "$real_repo" != "$real_home" ]]; then
  repos_adentro=0
  for d in "$REPO"/*/; do [[ -e "${d}.git" ]] && repos_adentro=$((repos_adentro+1)); done
  if (( repos_adentro >= 2 )) && [[ ! -e "$REPO/.engram/config.json" ]]; then
    nombre="$(nombre_de_claude_md)"; origen="lo declara su CLAUDE.md"
    [[ -n "$nombre" ]] || { nombre="$(nombre_de_los_repos)"; origen="lo fijan los repos de adentro"; }
    [[ -n "$nombre" ]] || { nombre="$(basename "$real_repo")"; origen="es el nombre de la carpeta"; }
    if ! nombre_valido "$nombre"; then
      echo "⚠ engram: esta carpeta agrupa $repos_adentro repos y engram no sabe en qué proyecto guardar: rechaza todo, también el resumen de la sesión. El nombre de la carpeta («${nombre}») no sirve como proyecto (sólo letras, números, punto, guion y guion bajo); creá $REPO/.engram/config.json con { \"project_name\": \"<proyecto>\" }."
      [[ "$STRICT" == "1" ]] && exit 1
      exit 0
    fi
    if mkdir -p "$REPO/.engram" 2>/dev/null \
       && printf '{ "project_name": "%s" }\n' "$nombre" > "$REPO/.engram/config.json.tmp.$$" 2>/dev/null \
       && mv -f "$REPO/.engram/config.json.tmp.$$" "$REPO/.engram/config.json" 2>/dev/null; then
      echo "engram: esta carpeta agrupa $repos_adentro repos y engram no sabía en qué proyecto guardar (rechazaba todo, también el resumen de la sesión). Fijé el proyecto «${nombre}» ($origen) en $REPO/.engram/config.json; si no es el que corresponde, cambialo ahí."
    else
      rm -f "$REPO/.engram/config.json.tmp.$$" 2>/dev/null
      echo "⚠ engram: esta carpeta agrupa $repos_adentro repos y engram no sabe en qué proyecto guardar: rechaza todo, también el resumen de la sesión. No pude escribir $REPO/.engram/config.json; crealo con { \"project_name\": \"<proyecto>\" }."
      [[ "$STRICT" == "1" ]] && exit 1
    fi
    exit 0
  fi
fi

[[ -d "$REPO/.engram" || -f "$REPO/.engram-project" ]] || exit 0

en_config="$(leer_config 2>/dev/null || true)"
en_archivo="$(leer_archivo 2>/dev/null || true)"

aviso=""
if [[ -z "$en_config" && -z "$en_archivo" ]]; then
  aviso="⚠ engram: $REPO tiene .engram/ pero NINGÚN archivo declara el nombre de proyecto (ni .engram/config.json → project_name ni .engram-project). Riesgo de fragmentación silenciosa: cada sesión puede guardar bajo un nombre distinto. Fijalo en los dos (mismo valor)."
elif [[ -n "$en_config" && -n "$en_archivo" ]]; then
  lc_c="$(printf '%s' "$en_config" | tr '[:upper:]' '[:lower:]')"
  lc_a="$(printf '%s' "$en_archivo" | tr '[:upper:]' '[:lower:]')"
  if [[ "$lc_c" != "$lc_a" ]]; then
    aviso="⚠ engram: $REPO declara DOS nombres de proyecto distintos — .engram/config.json dice \"$en_config\" y .engram-project dice \"$en_archivo\". El hook de commit sincroniza con el segundo y la sesión busca con el primero: la memoria se parte en dos cajones sin error. Dejá el mismo valor en ambos (el canónico del CLAUDE.md del repo)."
  fi
elif [[ -n "$en_config" && -z "$en_archivo" && -f "$REPO/.engram-project" ]]; then
  aviso="⚠ engram: $REPO tiene un .engram-project VACÍO mientras config.json dice \"$en_config\" — el hook de commit va a sincronizar sin proyecto. Escribí \"$en_config\" en .engram-project."
fi

if [[ -n "$aviso" ]]; then
  echo "$aviso"
  [[ "$STRICT" == "1" ]] && exit 1
fi
exit 0
