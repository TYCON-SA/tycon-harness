# windows-env.sh — lo que Windows necesita para que una prueba mida con el ambiente vacío (`env -i`). Se carga con `source`.
# En Mac y Linux no agrega ni cambia nada.
#
#   windows_env <carpeta temporal>   deja en WIN_ENV las variables del sistema que `env -i` se lleva. Va primero:
#                                    env -i ${WIN_ENV[@]+"${WIN_ENV[@]}"} HOME=… pwsh …
#                                    Sin PATHEXT, PowerShell no encuentra ni lanza ningún `.exe` (tampoco por su ruta
#                                    entera), y un guion que calla ante una falla sale vacío. Sin TEMP usa la carpeta de
#                                    la persona. Los nombres se buscan sin mirar mayúsculas: el bash de Git cambia algunos.
#   windows_exes <guion>…            el `.exe` de cada programa de mentira (fake-tool.js): Windows no lanza un guion sin
#                                    extensión. Sale distinto de 0 si no pudo.
#   live_pid                         el número de proceso de esta prueba, como lo ven node y pwsh: el `$$` del bash de Git
#                                    es otro. Sale distinto de 0 si no lo pudo leer.

on_windows() { case "$(uname -s 2>/dev/null)" in MINGW*|MSYS*|CYGWIN*) return 0 ;; esac; return 1; }

WIN_ENV=()
windows_env() {
  WIN_ENV=()
  on_windows || return 0
  local v
  while IFS= read -r v; do WIN_ENV+=("$v"); done < <(env | grep -iE '^(SystemRoot|SystemDrive|windir|ComSpec|PATHEXT)=')
  mkdir -p "$1" && WIN_ENV+=("TEMP=$1" "TMP=$1")
}

windows_exes() {
  on_windows || return 0
  node "$(dirname "${BASH_SOURCE[0]}")/fake-tool.js" shim "$@"
}

live_pid() {
  if on_windows; then cat "/proc/$$/winpid" 2>/dev/null; else printf '%s\n' "$$"; fi
}

# ── lo que en Windows sale o se niega de otra forma. En Mac y Linux, cada una hace lo de siempre ──
#
#   plain_out <comando…>             el comando, con su salida sin el `\r` de cada fin de renglón: PowerShell los termina en
#                                    `\r\n`, y ahí `grep -x`, un `$` o un `=` no encuentran nada. Sale con el código del
#                                    comando. Pasa por un archivo y no por un tubo: un proceso de fondo que el comando deje
#                                    corriendo tendría el tubo abierto, y la prueba lo esperaría.
#   unreadable_dir <carpeta>         la carpeta sigue estando y listarla falla. En Windows los permisos no frenan a un
#                                    administrador con el privilegio de respaldo (no-access.js): ahí pasa a ser una unión a
#                                    una carpeta que ya no está. Pide make_link. readable_dir la deja como estaba.
#   no_new_files <carpeta>           nadie crea nada en la carpeta; en lo que ya tiene adentro, sí. new_files_again lo deshace.

plain_out() {
  on_windows || { "$@"; return; }
  local out rc
  out="$(mktemp "${TMPDIR:-/tmp}/plain-out.XXXXXX")" || { echo "windows-env: no pude crear el archivo de la salida" >&2; return 125; }
  if [ /dev/fd/1 -ef /dev/fd/2 ]; then "$@" > "$out" 2>&1; rc=$?
  else "$@" > "$out" 2> "$out.err"; rc=$?; tr -d '\r' < "$out.err" >&2; fi
  tr -d '\r' < "$out"
  rm -f "$out" "$out.err" 2>/dev/null
  return "$rc"
}

unreadable_dir() {
  on_windows || { chmod 000 "$1"; return; }
  mv "$1" "$1.aside" && mkdir "$1.gone" && make_link "$1.gone" "$1" && rmdir "$1.gone"
}
readable_dir() {
  on_windows || { chmod 755 "$1"; return; }
  rm -f "$1" && mv "$1.aside" "$1"
}

no_new_files() {
  on_windows || { chmod 555 "$1"; return; }
  MSYS2_ARG_CONV_EXCL='*' icacls "$(cygpath -w "$1")" /deny '*S-1-1-0:(WD,AD)' > /dev/null
}
new_files_again() {
  on_windows || { chmod 755 "$1"; return; }
  MSYS2_ARG_CONV_EXCL='*' icacls "$(cygpath -w "$1")" /remove:d '*S-1-1-0' > /dev/null
}
