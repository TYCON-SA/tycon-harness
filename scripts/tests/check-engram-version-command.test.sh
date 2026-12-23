#!/usr/bin/env bash
# check-engram-version-command.test.sh — el chequeo del arranque no actualiza engram por su cuenta: da el comando del
# guion que respalda, y repite la alarma de una actualización que perdió memoria hasta que se resuelve.
#
# La falla que caza: el chequeo actualizaba engram solo al arrancar una sesión (brew o go), sin respaldo y justo cuando
# esa sesión levanta su servidor de engram; desde la 3.x la base se migra al abrirla, y eso puede perder memoria que vive
# sólo en esa máquina. Además sugería `brew trust`, que el dueño del arnés no autoriza. Y un rojo de memoria perdida que
# sale una sola vez se pierde.
# Lo que fija: con engram-upgrade.js al lado, el chequeo muestra su comando con el número del equipo y NO lo lanza; nunca
# nombra `brew trust`; la alarma sale en cada arranque, con la vuelta atrás y el --acknowledge; sin el guion, la ruta de
# `go install` lleva la versión mayor (/v3); y el par de Windows hace lo mismo.
# Cómo mide: un árbol de laboratorio con el chequeo, sus bibliotecas, un `engram-version` de juguete y un engram-upgrade.js
# de mentira que anota si lo llamaron. `env -i`, HOME de laboratorio, engram de mentira. Los dos chequeos reciben la
# misma casa también como USERPROFILE: en Windows pwsh arma su `$HOME` con ella, y el node que dice dónde está la
# alarma (stateDir) la toma de ahí; sin ella, uno queda vacío y el otro mira la casa real.
# Correr: bash scripts/tests/check-engram-version-command.test.sh   (~4 s)

set -uo pipefail
RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# USERPROFILE va en la forma de Windows (el bash de Git traduce HOME y PATH, no USERPROFILE); T queda en la de bash,
# porque arma el PATH de cada caso y la letra de unidad lo partiría en el «:»
. "$RAIZ/scripts/tests/lib/native-path.sh"
. "$RAIZ/scripts/tests/lib/windows-env.sh"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
FALLOS=0; TOTAL=0
ok() { TOTAL=$((TOTAL+1)); echo "✅ check-engram-version-command: $1"; }
no() { TOTAL=$((TOTAL+1)); FALLOS=$((FALLOS+1)); echo "❌ check-engram-version-command: $1"; }

ARBOL="$T/arbol"
mkdir -p "$ARBOL/scripts/setup" "$T/bin"
windows_env "$(native_path "$T/tmp")"
cp "$RAIZ/scripts/setup/check-engram-version.sh" "$RAIZ/scripts/setup/check-engram-version.ps1" "$ARBOL/scripts/setup/"
cp -R "$RAIZ/scripts/setup/harness" "$ARBOL/scripts/setup/harness"
cp -R "$RAIZ/scripts/lib" "$ARBOL/scripts/lib"
printf '# de juguete\n9.9.9\n' > "$ARBOL/engram-version"
printf '#!/bin/sh\necho "engram 1.20.0"\n' > "$T/bin/engram"; chmod +x "$T/bin/engram"
ln -s "$(command -v node)" "$T/bin/node"
# Windows: el chequeo de pwsh busca node.exe; un `node` sin extensión lo corre bash, pero no Windows
EN_WINDOWS=""; on_windows && EN_WINDOWS=1
# y a engram tampoco: cada `engram` de mentira lleva su .exe, que corre el guion de al lado como esté en ese momento
engram_exe() { windows_exes "$@" || { echo "❌ check-engram-version-command: no pude armar el engram de mentira para Windows"; exit 1; }; }
engram_exe "$T/bin/engram"
[ -n "$EN_WINDOWS" ] && cp "$(command -v node)" "$T/bin/node.exe"
# El chequeo de bash pide python3. Se le da el de la máquina, o `python` si no hay un python3 que arranque (la máquina de
# Windows de GitHub), con un lanzador y no con `ln -s`: en el bash de Git el enlace es una copia del .exe, que sin sus
# DLL no arranca y el chequeo calla.
PY=""
for c in python3 python; do
  p="$(command -v "$c" 2>/dev/null)" && "$p" -c 'import sys' >/dev/null 2>&1 && { PY="$p"; break; }
done
if [ -z "$PY" ]; then
  echo "⏭️  check-engram-version-command: NO MEDIDO — esta máquina no tiene un python3 ni un python que arranque, y el chequeo de bash lo pide"
  exit 0
fi
poner_python() { printf '#!/bin/sh\nexec "%s" "$@"\n' "$PY" > "$1/python3" && chmod +x "$1/python3"; }
poner_python "$T/bin"
printf 'require("fs").appendFileSync(%s, process.argv.slice(2).join(" ") + "\\n");\n' \
  "$(node -e 'console.log(JSON.stringify(process.argv[1]))' "$T/upgrader.log")" > "$ARBOL/scripts/setup/engram-upgrade.js"

correr() { # <casa> [VAR=valor…] → corre el chequeo de bash; deja SAL
  local casa="$1"; shift
  mkdir -p "$casa"
  SAL="$(env -i HOME="$casa" USERPROFILE="$(native_path "$casa")" PATH="$T/bin:/usr/bin:/bin" "$@" bash "$ARBOL/scripts/setup/check-engram-version.sh" 2>&1)"
}
por_que_calla() { # <casa> → para el mensaje de una falla: qué programas encuentra el chequeo en su PATH y en qué renglón
  # termina. Sale «en silencio» ante cualquier problema, así que una salida vacía sola no dice por qué
  local p v
  for p in node python3 engram; do
    v="$(env -i HOME="$1" USERPROFILE="$(native_path "$1")" PATH="$T/bin:/usr/bin:/bin" "$p" --version 2>&1 | head -1)"
    printf '%s: %s (salida %s) · ' "$p" "${v:-nada}" "$?"
  done
  printf 'termina en: %s' "$(env -i HOME="$1" USERPROFILE="$(native_path "$1")" PATH="$T/bin:/usr/bin:/bin" bash -x "$ARBOL/scripts/setup/check-engram-version.sh" 2>&1 | tail -3 | tr '\n' ' ')"
}
alarma() { # <casa> → deja la alarma de una actualización que perdió memoria en la carpeta del estado de esa casa
  mkdir -p "$1/.claude/.tycon-pipeline"
  printf '{"motivo":"BAJÓ LA MEMORIA CONTADA (observaciones: 3 → 2)","volver":"node x/engram-upgrade.js --restore \\"/r\\""}\n' \
    > "$1/.claude/.tycon-pipeline/engram-upgrade-alarm.json"
}

# ── T1: atrasado: da el comando del guion con el número del equipo, no lo lanza, no nombra brew trust ──
: > "$T/upgrader.log"; correr "$T/h1"
if [ ! -s "$T/upgrader.log" ] && printf '%s\n' "$SAL" | grep 'engram-upgrade.js" --to 9.9.9' >/dev/null \
   && printf '%s\n' "$SAL" | grep "cerrá las sesiones" >/dev/null && ! printf '%s\n' "$SAL" | grep -i "brew trust" >/dev/null \
   && [ ! -e "$T/h1/.claude/.tycon-pipeline/.tycon-engram-upgrade-failed" ] && [ ! -e "$T/h1/.claude/.tycon-engram-upgrade-failed" ]; then
  ok "T1 atrasado: da el comando del guion y no lo lanza (sin brew trust, sin marca de falla)"
else
  no "T1 esperaba el comando, ninguna llamada y ninguna marca — llamadas: $(cat "$T/upgrader.log") — salida: $SAL — $(por_que_calla "$T/h1")"
fi

# ── T2: la alarma sale en cada arranque, con la vuelta atrás y el --acknowledge ──
alarma "$T/h2"
correr "$T/h2"; PRIMERA="$SAL"; correr "$T/h2"
if printf '%s\n%s\n' "$PRIMERA" "$SAL" | grep -c "PERDIÓ memoria" | grep -x 2 >/dev/null \
   && printf '%s\n' "$SAL" | grep "observaciones: 3 → 2" >/dev/null && printf '%s\n' "$SAL" | grep -- "--restore" >/dev/null \
   && printf '%s\n' "$SAL" | grep -- "--acknowledge" >/dev/null; then
  ok "T2 la alarma de memoria perdida sale en cada arranque, con la vuelta atrás y el --acknowledge"
else
  no "T2 esperaba la alarma dos veces, con --restore y --acknowledge — salidas: $PRIMERA / $SAL"
fi

# ── T3: la alarma sale aunque la versión ya coincida con la del equipo ──
printf '#!/bin/sh\necho "engram 9.9.9"\n' > "$T/bin/engram"
alarma "$T/h3"; correr "$T/h3"
if printf '%s\n' "$SAL" | grep "PERDIÓ memoria" >/dev/null; then
  ok "T3 con la versión ya igual a la del equipo, la alarma sigue saliendo"
else
  no "T3 esperaba la alarma con la versión igual — salida: $SAL"
fi
printf '#!/bin/sh\necho "engram 1.20.0"\n' > "$T/bin/engram"

# ── T4: sin el guion, la ruta de go install lleva la versión mayor ──
mv "$ARBOL/scripts/setup/engram-upgrade.js" "$T/upgrader.js.aparte"
GP="$T/gopath"; mkdir -p "$GP/bin" "$T/gobin"; cp "$T/bin/engram" "$GP/bin/engram"
printf '#!/bin/sh\n[ "$1 $2" = "env GOPATH" ] && echo "%s"\nexit 0\n' "$GP" > "$T/gobin/go"; chmod +x "$T/gobin/go"
SAL="$(env -i HOME="$T/h4" USERPROFILE="$(native_path "$T/h4")" PATH="$GP/bin:$T/gobin:$T/bin:/usr/bin:/bin" TYCON_ENGRAM_AUTO_UPGRADE=0 bash "$ARBOL/scripts/setup/check-engram-version.sh" 2>&1)"
if printf '%s\n' "$SAL" | grep "go install github.com/Gentleman-Programming/engram/v9/cmd/engram@v9.9.9" >/dev/null; then
  ok "T4 sin el guion, go install usa la ruta con la versión mayor"
else
  no "T4 esperaba …/engram/v9/cmd/engram@v9.9.9 — salida: $SAL"
fi
mv "$T/upgrader.js.aparte" "$ARBOL/scripts/setup/engram-upgrade.js"

# ── T5: el par de Windows hace lo mismo (con el pwsh de esta máquina; sin pwsh: NO MEDIDO) ──
if command -v pwsh >/dev/null 2>&1; then
  : > "$T/upgrader.log"; alarma "$T/h5"
  SAL="$(env -i ${WIN_ENV[@]+"${WIN_ENV[@]}"} HOME="$T/h5" USERPROFILE="$(native_path "$T/h5")" PATH="$T/bin:/usr/bin:/bin:$(dirname "$(command -v pwsh)")" pwsh -NoProfile -NonInteractive -File "$ARBOL/scripts/setup/check-engram-version.ps1" 2>&1)"
  if [ ! -s "$T/upgrader.log" ] && printf '%s\n' "$SAL" | grep 'engram-upgrade.js" --to 9.9.9' >/dev/null \
     && printf '%s\n' "$SAL" | grep "PERDIÓ memoria" >/dev/null && ! printf '%s\n' "$SAL" | grep -i "brew trust" >/dev/null; then
    ok "T5 el chequeo de Windows da el comando sin lanzarlo y muestra la alarma"
  else
    no "T5 esperaba el comando, la alarma y ninguna llamada — llamadas: $(cat "$T/upgrader.log") — salida: $SAL"
  fi
else
  echo "– check-engram-version-command: T5 sin pwsh en esta máquina: NO MEDIDO"
fi

# ── T6: el paquete viejo de Homebrew (cask) no se migra solo al arrancar: ni con el guion ni sin él ──
mkdir -p "$T/brewbin"
printf '#!/bin/sh\necho "$*" >> "%s"\ncase "$1 $2" in "list --formula") exit 1 ;; "list --cask") exit 0 ;; esac\nexit 0\n' "$T/brew.log" > "$T/brewbin/brew"
chmod +x "$T/brewbin/brew"
correr_cask() { SAL="$(env -i HOME="$1" USERPROFILE="$(native_path "$1")" PATH="$T/brewbin:$T/bin:/usr/bin:/bin" bash "$ARBOL/scripts/setup/check-engram-version.sh" 2>&1)"; }
: > "$T/brew.log"; : > "$T/upgrader.log"; correr_cask "$T/h6"; CON="$SAL"
mv "$ARBOL/scripts/setup/engram-upgrade.js" "$T/upgrader.js.aparte"; correr_cask "$T/h6b"; SIN="$SAL"
mv "$T/upgrader.js.aparte" "$ARBOL/scripts/setup/engram-upgrade.js"
if ! grep -E '(^| )(uninstall|install|upgrade)( |$)' "$T/brew.log" >/dev/null && [ ! -s "$T/upgrader.log" ] \
   && printf '%s\n' "$CON" | grep 'engram-upgrade.js" --to 9.9.9' >/dev/null \
   && printf '%s\n' "$SIN" | grep 'brew uninstall --cask engram' >/dev/null; then
  ok "T6 el cask viejo no se migra solo: da el comando del guion (o el manual, sin él)"
else
  no "T6 esperaba ninguna instalación y el comando — brew: $(tr '\n' ';' < "$T/brew.log") — con guion: $CON — sin guion: $SIN"
fi

# ── T7: con engram de la fórmula de Homebrew o de Go y el guion al lado, no llama a ninguno de los dos para actualizar ──
mkdir -p "$T/b7" "$T/g7/bin"
printf '#!/bin/sh\necho "$*" >> "%s"\ncase "$1 $2" in "list --formula") exit 0 ;; "list --cask") exit 1 ;; esac\nexit 0\n' "$T/b7.log" > "$T/b7/brew"
printf '#!/bin/sh\necho "go $*" >> "%s"\n[ "$1 $2" = "env GOPATH" ] && echo "%s"\nexit 0\n' "$T/b7.log" "$T/g7" > "$T/b7/go"
chmod +x "$T/b7/brew" "$T/b7/go"; cp "$T/bin/engram" "$T/g7/bin/engram"; engram_exe "$T/g7/bin/engram"
: > "$T/b7.log"
SAL_B="$(env -i HOME="$T/h7" USERPROFILE="$(native_path "$T/h7")" PATH="$T/b7:$T/bin:/usr/bin:/bin" bash "$ARBOL/scripts/setup/check-engram-version.sh" 2>&1)"
SAL_G="$(env -i HOME="$T/h7b" USERPROFILE="$(native_path "$T/h7b")" PATH="$T/g7/bin:$T/b7:$T/bin:/usr/bin:/bin" bash "$ARBOL/scripts/setup/check-engram-version.sh" 2>&1)"
if ! grep -E '^(update|upgrade|install|go install)' "$T/b7.log" >/dev/null \
   && printf '%s\n%s\n' "$SAL_B" "$SAL_G" | grep -c 'engram-upgrade.js" --to 9.9.9' | grep -x 2 >/dev/null; then
  ok "T7 con Homebrew o Go y el guion al lado, da el comando y no actualiza por su cuenta"
else
  no "T7 esperaba ninguna actualización — llamadas: $(tr '\n' ';' < "$T/b7.log") — salidas: $SAL_B / $SAL_G"
fi

# ── T8: sin node en el PATH, con el Node propio del arnés en la casa: la alarma sale y el comando también ──
mkdir -p "$T/sinnode" "$T/h8/.tycon/node/current/bin"
ln -s "$T/bin/engram" "$T/sinnode/engram"; poner_python "$T/sinnode"
ln -s "$(command -v node)" "$T/h8/.tycon/node/current/bin/node"
cp "$T/b7/brew" "$T/sinnode/brew"; : > "$T/b7.log"
alarma "$T/h8"
SAL="$(env -i HOME="$T/h8" USERPROFILE="$(native_path "$T/h8")" PATH="$T/sinnode:/usr/bin:/bin" bash "$ARBOL/scripts/setup/check-engram-version.sh" 2>&1)"
if ! command -v node >/dev/null 2>&1 || [ "$(PATH="$T/sinnode:/usr/bin:/bin" command -v node)" = "" ]; then
  if printf '%s\n' "$SAL" | grep "PERDIÓ memoria" >/dev/null && printf '%s\n' "$SAL" | grep 'engram-upgrade.js" --to 9.9.9' >/dev/null \
     && printf '%s\n' "$SAL" | grep -- '--restore "/r"' >/dev/null && ! grep -E '^(update|upgrade)' "$T/b7.log" >/dev/null; then
    ok "T8 sin node en el PATH: el Node del arnés muestra la alarma y el comando, sin tocar Homebrew"
  else
    no "T8 esperaba la alarma y el comando sin tocar brew — llamadas: $(tr '\n' ';' < "$T/b7.log") — salida: $SAL"
  fi
else
  echo "– check-engram-version-command: T8 esta máquina tiene node en /usr/bin o /bin: NO MEDIDO"
fi

# ── T9: el de Windows, con Go y sin node en el PATH: la alarma sale y no compila nada ──
if command -v pwsh >/dev/null 2>&1; then
  : > "$T/b7.log"; alarma "$T/h9"; mkdir -p "$T/h9/.tycon/node/current/bin"
  ln -s "$(command -v node)" "$T/h9/.tycon/node/current/bin/node"
  # en Windows el Node propio del arnés vive en current/node.exe, que es donde lo busca el chequeo de pwsh
  [ -n "$EN_WINDOWS" ] && cp "$(command -v node)" "$T/h9/.tycon/node/current/node.exe"
  SAL="$(env -i ${WIN_ENV[@]+"${WIN_ENV[@]}"} HOME="$T/h9" USERPROFILE="$(native_path "$T/h9")" PATH="$T/g7/bin:$T/sinnode:$T/b7:/usr/bin:/bin:$(dirname "$(command -v pwsh)")" pwsh -NoProfile -NonInteractive -File "$ARBOL/scripts/setup/check-engram-version.ps1" 2>&1)"
  if printf '%s\n' "$SAL" | grep "PERDIÓ memoria" >/dev/null && printf '%s\n' "$SAL" | grep 'engram-upgrade.js" --to 9.9.9' >/dev/null \
     && ! grep 'go install' "$T/b7.log" >/dev/null; then
    ok "T9 el chequeo de Windows, con Go y sin node en el PATH: alarma y comando, sin compilar"
  else
    no "T9 esperaba la alarma y el comando sin go install — llamadas: $(tr '\n' ';' < "$T/b7.log") — salida: $SAL"
  fi
else
  echo "– check-engram-version-command: T9 sin pwsh en esta máquina: NO MEDIDO"
fi

# ── T10: la alarma con su carpeta de respaldo: el comando para volver lo arma el chequeo con su propia ruta ──
alarma_con_respaldo() {
  mkdir -p "$1/.claude/.tycon-pipeline"
  printf '{"motivo":"BAJÓ LA MEMORIA CONTADA","respaldo":"/resp/A9","volver":"node /ruta/vieja/engram-upgrade.js --restore x"}\n' \
    > "$1/.claude/.tycon-pipeline/engram-upgrade-alarm.json"
}
alarma_con_respaldo "$T/h10"; correr "$T/h10"; SH="$SAL"
PS="(sin pwsh)"
if command -v pwsh >/dev/null 2>&1; then
  alarma_con_respaldo "$T/h10b"
  PS="$(env -i ${WIN_ENV[@]+"${WIN_ENV[@]}"} HOME="$T/h10b" USERPROFILE="$(native_path "$T/h10b")" PATH="$T/bin:/usr/bin:/bin:$(dirname "$(command -v pwsh)")" pwsh -NoProfile -NonInteractive -File "$ARBOL/scripts/setup/check-engram-version.ps1" 2>&1)"
fi
if printf '%s\n' "$SH" | grep "$(native_path "$ARBOL")/scripts/setup/engram-upgrade.js\" --restore \"/resp/A9\"" >/dev/null && ! printf '%s\n' "$SH" | grep "ruta/vieja" >/dev/null \
   && { [ "$PS" = "(sin pwsh)" ] || { printf '%s\n' "$PS" | grep 'engram-upgrade.js" --restore "/resp/A9"' >/dev/null && ! printf '%s\n' "$PS" | grep "ruta/vieja" >/dev/null; }; }; then
  ok "T10 la alarma muestra el comando para volver con la ruta del chequeo y la carpeta del respaldo (no la ruta vieja)"
else
  no "T10 esperaba --restore \"/resp/A9\" con la ruta del chequeo — sh: $SH — ps1: $PS"
fi

# ── T11: el aviso de «atrasado» dice que lo corre la persona, no un agente ──
correr "$T/h11"
if printf '%s\n' "$SAL" | grep -i "lo corre la persona" >/dev/null; then ok "T11 el aviso de atrasado dice que lo corre la persona"
else no "T11 esperaba «lo corre la persona» — salida: $SAL"; fi

# ── T12: la alarma de una ejecución cortada antes de instalar manda a volver a correr el guion, no a volver atrás ──
mkdir -p "$T/h12/.claude/.tycon-pipeline"
printf '{"motivo":"la actualización no terminó","respaldo":"/resp/A9","fase":"instalando","volver":"x"}\n' > "$T/h12/.claude/.tycon-pipeline/engram-upgrade-alarm.json"
correr "$T/h12"; SH="$SAL"; PS="(sin pwsh)"
if command -v pwsh >/dev/null 2>&1; then
  mkdir -p "$T/h12b/.claude/.tycon-pipeline"; cp "$T/h12/.claude/.tycon-pipeline/engram-upgrade-alarm.json" "$T/h12b/.claude/.tycon-pipeline/"
  PS="$(env -i ${WIN_ENV[@]+"${WIN_ENV[@]}"} HOME="$T/h12b" USERPROFILE="$(native_path "$T/h12b")" PATH="$T/bin:/usr/bin:/bin:$(dirname "$(command -v pwsh)")" pwsh -NoProfile -NonInteractive -File "$ARBOL/scripts/setup/check-engram-version.ps1" 2>&1)"
fi
if printf '%s\n' "$SH" | grep "Volvé a correr el guion" >/dev/null && ! printf '%s\n' "$SH" | grep -- "--restore" >/dev/null \
   && { [ "$PS" = "(sin pwsh)" ] || { printf '%s\n' "$PS" | grep "Volvé a correr el guion" >/dev/null && ! printf '%s\n' "$PS" | grep -- "--restore" >/dev/null; }; }; then
  ok "T12 la alarma de una ejecución cortada manda a volver a correr el guion, no a --restore"
else
  no "T12 esperaba «Volvé a correr el guion» sin --restore — sh: $SH — ps1: $PS"
fi

# ── T13–T15: la actualización automática del cierre de sesión (scripts/hooks/engram-auto-upgrade.js) ──
# el estado de su último intento, en la carpeta del estado de la casa (al lado de la alarma)
estado_auto() { # <casa> <json>
  mkdir -p "$1/.claude/.tycon-pipeline"; printf '%s\n' "$2" > "$1/.claude/.tycon-pipeline/engram-auto-upgrade.json"
}
pwsh_de() { # <casa> [VAR=valor…] → corre el chequeo de Windows; deja PS (o «(sin pwsh)»)
  local casa="$1"; shift; PS="(sin pwsh)"
  command -v pwsh >/dev/null 2>&1 || return 0
  PS="$(env -i ${WIN_ENV[@]+"${WIN_ENV[@]}"} HOME="$casa" USERPROFILE="$(native_path "$casa")" PATH="$T/bin:/usr/bin:/bin:$(dirname "$(command -v pwsh)")" "$@" pwsh -NoProfile -NonInteractive -File "$ARBOL/scripts/setup/check-engram-version.ps1" 2>&1)"
}
# T13: atrasado: dice que se actualiza sola; con el interruptor en 0, que está apagada (y el comando sigue en los dos)
correr "$T/h13"; ON="$SAL"; correr "$T/h13b" TYCON_ENGRAM_AUTO_UPGRADE=0; OFF="$SAL"
pwsh_de "$T/h13c"; PSON="$PS"; pwsh_de "$T/h13d" TYCON_ENGRAM_AUTO_UPGRADE=0; PSOFF="$PS"
if printf '%s\n' "$ON" | grep "Se actualiza sola" >/dev/null && ! printf '%s\n' "$ON" | grep "apagada" >/dev/null \
   && printf '%s\n' "$OFF" | grep "actualización automática está apagada" >/dev/null && ! printf '%s\n' "$OFF" | grep "Se actualiza sola" >/dev/null \
   && printf '%s\n%s\n' "$ON" "$OFF" | grep -c 'engram-upgrade.js" --to 9.9.9' | grep -x 2 >/dev/null \
   && printf '%s\n' "$ON" | grep "el arnés fija la 9.9.9" >/dev/null \
   && { [ "$PSON" = "(sin pwsh)" ] || { printf '%s\n' "$PSON" | grep "Se actualiza sola" >/dev/null && printf '%s\n' "$PSOFF" | grep "está apagada" >/dev/null; }; }; then
  ok "T13 atrasado: dice que se actualiza sola (o que está apagada), y da el comando para hacerlo ya"
else
  no "T13 esperaba «Se actualiza sola» / «está apagada» y el comando — on: $ON — off: $OFF — ps1: $PSON / $PSOFF"
fi
# T14: el último intento no pudo: cuándo, qué dijo y dónde está todo
F14='{"intento":"2026-12-07T19:30:00.000Z","desde":"1.20.0","hasta":"9.9.9","registro":"/estado/engram-auto-upgrade.log","estado":"terminado","salida":1,"resumen":"⛔ Homebrew trae la 3.8.0, no la 9.9.9\n   No se instaló nada."}'
estado_auto "$T/h14" "$F14"; correr "$T/h14"; SH="$SAL"
mkdir -p "$T/h14b"; estado_auto "$T/h14b" "$F14"; pwsh_de "$T/h14b"
if printf '%s\n' "$SH" | grep "El intento automático del 2026-12-07 19:30 (UTC) no pudo: ⛔ Homebrew trae la 3.8.0" >/dev/null \
   && printf '%s\n' "$SH" | grep "No se instaló nada" >/dev/null && printf '%s\n' "$SH" | grep "Todo lo que dijo: /estado/engram-auto-upgrade.log" >/dev/null \
   && { [ "$PS" = "(sin pwsh)" ] || { printf '%s\n' "$PS" | grep "El intento automático del 2026-12-07 19:30 (UTC) no pudo: ⛔ Homebrew" >/dev/null && printf '%s\n' "$PS" | grep "Todo lo que dijo:" >/dev/null; }; }; then
  ok "T14 el intento automático que no pudo sale con su fecha, su motivo y el registro"
else
  no "T14 esperaba el intento fallido con fecha, motivo y registro — sh: $SH — ps1: $PS"
fi
# T15: el intento que pudo se dice con lo que falta hacer a mano mientras no se le haya dicho a la persona, y este
# chequeo no lo cuenta ni escribe nada: en el arranque corre dentro del instalador, cuya salida no llega a la
# conversación (T-707: en la VM gastó su aviso sin que nadie lo viera). Quien avisa y anota `avisado` es
# scripts/hooks/engram-drift-notice.js; con `avisado`, ni el .sh ni el .ps1 lo repiten
printf '#!/bin/sh\necho "engram 9.9.9"\n' > "$T/bin/engram"
F15='{"intento":"2026-12-07T19:30:00.000Z","desde":"1.20.0","hasta":"9.9.9","registro":"/r.log","estado":"terminado","salida":0,"resumen":"✓ engram 9.9.9 instalado, con la memoria contada completa. Respaldo: /resp\n   Falta, en una terminal (hace preguntas): engram setup claude-code — y reiniciar las sesiones."}'
F15A='{"intento":"2026-12-07T19:30:00.000Z","desde":"1.20.0","hasta":"9.9.9","registro":"/r.log","estado":"terminado","salida":0,"resumen":"✓ engram 9.9.9 instalado","avisado":"2026-12-07T20:00:00.000Z"}'
estado_auto "$T/h15" "$F15"; ANTES15="$(cat "$T/h15/.claude/.tycon-pipeline/engram-auto-upgrade.json")"
SALC="$(env -i HOME="$T/h15" USERPROFILE="$(native_path "$T/h15")" PATH="$T/bin:/usr/bin:/bin" bash "$ARBOL/scripts/setup/check-engram-version.sh" --check 2>&1)"
correr "$T/h15"; UNA="$SAL"; correr "$T/h15"; DOS="$SAL"; correr "$T/h15"; TRES="$SAL"; correr "$T/h15"; CUATRO="$SAL"
DESPUES15="$(cat "$T/h15/.claude/.tycon-pipeline/engram-auto-upgrade.json")"
estado_auto "$T/h15a" "$F15A"; correr "$T/h15a"; AVISADO="$SAL"
mkdir -p "$T/h15b"; estado_auto "$T/h15b" "$F15"; pwsh_de "$T/h15b"; PS1A="$PS"; pwsh_de "$T/h15b"; PS1B="$PS"
DESPUES15B="$(cat "$T/h15b/.claude/.tycon-pipeline/engram-auto-upgrade.json")"
mkdir -p "$T/h15c"; estado_auto "$T/h15c" "$F15A"; pwsh_de "$T/h15c"; PS1C="$PS"
# con --check / -Check se dice siempre, también con `avisado`: es una persona que lo pide
AVISADOC="$(env -i HOME="$T/h15a" USERPROFILE="$(native_path "$T/h15a")" PATH="$T/bin:/usr/bin:/bin" bash "$ARBOL/scripts/setup/check-engram-version.sh" --check 2>&1)"
PS1D="(sin pwsh)"; command -v pwsh >/dev/null 2>&1 && PS1D="$(env -i ${WIN_ENV[@]+"${WIN_ENV[@]}"} HOME="$T/h15c" USERPROFILE="$(native_path "$T/h15c")" PATH="$T/bin:/usr/bin:/bin:$(dirname "$(command -v pwsh)")" pwsh -NoProfile -NonInteractive -File "$ARBOL/scripts/setup/check-engram-version.ps1" -Check 2>&1)"
if printf '%s\n' "$SALC" | grep "se actualizó solo, de la 1.20.0 a la 9.9.9" >/dev/null \
   && printf '%s\n' "$UNA" | grep "se actualizó solo, de la 1.20.0 a la 9.9.9" >/dev/null && printf '%s\n' "$UNA" | grep "engram setup claude-code" >/dev/null \
   && printf '%s\n%s\n%s\n' "$DOS" "$TRES" "$CUATRO" | grep -c "se actualizó solo" | grep -x 3 >/dev/null \
   && [ "$ANTES15" = "$DESPUES15" ] \
   && ! printf '%s\n' "$AVISADO" | grep "se actualizó solo" >/dev/null && printf '%s\n' "$AVISADOC" | grep "se actualizó solo" >/dev/null \
   && { [ "$PS1D" = "(sin pwsh)" ] || printf '%s\n' "$PS1D" | grep "se actualizó solo" >/dev/null; } \
   && { [ "$PS1A" = "(sin pwsh)" ] || { printf '%s\n%s\n' "$PS1A" "$PS1B" | grep -c "se actualizó solo, de la 1.20.0 a la 9.9.9" | grep -x 2 >/dev/null \
        && [ "$ANTES15" = "$DESPUES15B" ] && ! printf '%s\n' "$PS1C" | grep "se actualizó solo" >/dev/null; }; }; then
  ok "T15 el intento que pudo se dice con lo que falta mientras no se avisó, sin contarlo ni escribir (con avisado, sólo con --check)"
else
  no "T15 esperaba el ✓ sin contar y nada con avisado — check: $SALC — 1: $UNA — 4: $CUATRO — avisado: $AVISADO — ps1: $PS1A / $PS1C — archivo: $DESPUES15 / $DESPUES15B"
fi
printf '#!/bin/sh\necho "engram 1.20.0"\n' > "$T/bin/engram"
# T16: la última espera encontró sesiones abiertas (más nueva que el intento que falló): lo dice, sin mandar a nadie a
# cerrar engram a la fuerza; un intento más nuevo que la espera vuelve a mostrar el intento, con qué pasó con el servidor
F16='{"intento":"2026-12-06T10:00:00.000Z","estado":"terminado","salida":1,"resumen":"⛔ viejo","registro":"/r.log","espera":{"fecha":"2026-12-07T21:05:00.000Z","procesos":2,"hasta":"9.9.9"}}'
estado_auto "$T/h16" "$F16"; correr "$T/h16"; SH="$SAL"
mkdir -p "$T/h16b"; estado_auto "$T/h16b" "$F16"; pwsh_de "$T/h16b"
F16C='{"intento":"2026-12-07T22:00:00.000Z","estado":"terminado","salida":1,"resumen":"⛔ nuevo","registro":"/r.log","servidor":"vuelto a lanzar","espera":{"fecha":"2026-12-07T21:05:00.000Z","procesos":2,"hasta":"9.9.9"}}'
estado_auto "$T/h16c" "$F16C"; correr "$T/h16c"; SHC="$SAL"
mkdir -p "$T/h16d"; estado_auto "$T/h16d" "$F16C"; PSB="$PS"; pwsh_de "$T/h16d"; PSC="$PS"; PS="$PSB"
if printf '%s\n' "$SH" | grep "El cierre de sesión del 2026-12-07 21:05 (UTC) no pudo: seguían 2 proceso(s) de engram (de sesiones de Claude Code o de Codex abiertas, u otro uso de engram)" >/dev/null \
   && ! printf '%s\n%s\n' "$SH" "$SHC" | grep -- "--stop-server lo" >/dev/null && ! printf '%s\n' "$SH" | grep "⛔ viejo" >/dev/null \
   && printf '%s\n' "$SHC" | grep "no pudo: ⛔ nuevo" >/dev/null && ! printf '%s\n' "$SHC" | grep "seguían" >/dev/null \
   && printf '%s\n' "$SHC" | grep "El servidor compartido de engram: vuelto a lanzar." >/dev/null \
   && { [ "$PS" = "(sin pwsh)" ] || { printf '%s\n' "$PS" | grep "El cierre de sesión del 2026-12-07 21:05 (UTC) no pudo: seguían 2 proceso" >/dev/null && ! printf '%s\n' "$PS" | grep "⛔ viejo" >/dev/null \
        && printf '%s\n' "$PSC" | grep "El servidor compartido de engram: vuelto a lanzar." >/dev/null; }; }; then
  ok "T16 la espera con sesiones abiertas sale sin mandar a cerrar engram, y un intento más nuevo la reemplaza con el servidor"
else
  no "T16 esperaba la espera ocupada (o el intento más nuevo) — sh: $SH — sh nuevo: $SHC — ps1: $PS"
fi
# T17: cuándo lo vuelve a intentar, que ya no lo hace solo después de 4 fallos, que se está actualizando ahora (el
# candado vivo) y que con un servidor ajeno no se actualiza sola; los dos chequeos dicen lo mismo
dos_chequeos() { # <nombre> <json> → deja SH y PS con lo que dijeron los dos
  estado_auto "$T/h17$1" "$2"; correr "$T/h17$1"; SH="$SAL"
  mkdir -p "$T/h17$1b"; estado_auto "$T/h17$1b" "$2"; pwsh_de "$T/h17$1b"
}
dos_chequeos a '{"intento":"2026-12-07T19:30:00.000Z","desde":"1.20.0","hasta":"9.9.9","registro":"/r.log","estado":"terminado","salida":1,"fallos":2,"resumen":"⛔ x"}'
SHA="$SH"; PSA="$PS"
dos_chequeos b '{"intento":"2026-12-07T19:30:00.000Z","desde":"1.20.0","hasta":"9.9.9","registro":"/r.log","estado":"terminado","salida":1,"fallos":4,"resumen":"⛔ x"}'
SHB="$SH"; PSB="$PS"
VIVO="$(live_pid)"; [ -n "$VIVO" ] || { no "T17: no pude leer el número de proceso de esta prueba"; VIVO=sin-numero; }
mkdir -p "$T/h17c/.claude/.tycon-pipeline" "$T/h17cb/.claude/.tycon-pipeline"
printf '%s' "$VIVO" > "$T/h17c/.claude/.tycon-pipeline/engram-auto-upgrade.lock"; printf '%s' "$VIVO" > "$T/h17cb/.claude/.tycon-pipeline/engram-auto-upgrade.lock"
dos_chequeos c '{"intento":"2026-12-07T19:30:00.000Z","desde":"1.20.0","hasta":"9.9.9","registro":"/r.log","estado":"corriendo"}'
SHC="$SH"; PSC="$PS"
dos_chequeos d '{"espera":{"fecha":"2026-12-07T21:05:00.000Z","procesos":1,"hasta":"9.9.9","externo":true}}'
SHD="$SH"; PSD="$PS"
# un intento que quedó «corriendo» sin candado (la máquina se apagó): se dice que se cortó, y cuenta como un fallo más
dos_chequeos e '{"intento":"2026-12-07T19:30:00.000Z","desde":"1.20.0","hasta":"9.9.9","registro":"/r.log","estado":"corriendo","fallos":1}'
SHE="$SH"; PSE="$PS"
# cuatro fallos hacia otra versión que la que se pide hoy: no se dice el tope (el gancho intenta enseguida)
dos_chequeos f '{"intento":"2026-12-07T19:30:00.000Z","desde":"1.20.0","hasta":"8.0.0","registro":"/r.log","estado":"terminado","salida":1,"fallos":4,"resumen":"⛔ x"}'
SHF="$SH"; PSF="$PS"
# la alarma de «instalando» con la actualización automática corriendo: no es un 🛑, se está actualizando
mkdir -p "$T/h17g/.claude/.tycon-pipeline" "$T/h17gb/.claude/.tycon-pipeline"
for c in h17g h17gb; do
  printf '%s' "$VIVO" > "$T/$c/.claude/.tycon-pipeline/engram-auto-upgrade.lock"
  printf '{"motivo":"la actualización a la 9.9.9 no terminó","respaldo":"/r","fase":"instalando","volver":"x"}\n' > "$T/$c/.claude/.tycon-pipeline/engram-upgrade-alarm.json"
done
correr "$T/h17g"; SHG="$SAL"; pwsh_de "$T/h17gb"; PSG="$PS"
if printf '%s\n' "$SHA" | grep "Lo vuelve a intentar desde el 2026-12-09 19:30 (UTC)" >/dev/null \
   && printf '%s\n' "$SHB" | grep "Falló 4 veces seguidas: ya no lo intenta solo hasta que cambie la versión que fija el arnés" >/dev/null && ! printf '%s\n' "$SHB" | grep "Lo vuelve a intentar" >/dev/null \
   && printf '%s\n' "$SHC" | grep "Se está actualizando ahora, de fondo (desde el 2026-12-07 19:30 UTC)" >/dev/null \
   && printf '%s\n' "$SHD" | grep "Con ENGRAM_URL o ENGRAM_SOCKET puestos" >/dev/null \
   && printf '%s\n' "$SHE" | grep "se cortó a mitad" >/dev/null && printf '%s\n' "$SHE" | grep "Lo vuelve a intentar desde el 2026-12-09 19:30 (UTC)" >/dev/null \
   && ! printf '%s\n' "$SHF" | grep -E "Falló 4|Lo vuelve a intentar" >/dev/null && printf '%s\n' "$SHF" | grep "no pudo: ⛔ x" >/dev/null \
   && printf '%s\n' "$SHG" | grep "engram se está actualizando ahora, de fondo" >/dev/null && ! printf '%s\n' "$SHG" | grep -E "🛑|--acknowledge" >/dev/null \
   && { [ "$PSA" = "(sin pwsh)" ] || { printf '%s\n' "$PSA" | grep "Lo vuelve a intentar desde el 2026-12-09 19:30 (UTC)" >/dev/null \
        && printf '%s\n' "$PSB" | grep "Falló 4 veces seguidas: ya no lo intenta solo hasta que cambie la versión que fija el arnés" >/dev/null \
        && printf '%s\n' "$PSC" | grep "Se está actualizando ahora, de fondo (desde el 2026-12-07 19:30 UTC)" >/dev/null \
        && printf '%s\n' "$PSD" | grep "Con ENGRAM_URL o ENGRAM_SOCKET puestos" >/dev/null \
        && printf '%s\n' "$PSE" | grep "se cortó a mitad" >/dev/null && printf '%s\n' "$PSE" | grep "Lo vuelve a intentar desde el 2026-12-09 19:30 (UTC)" >/dev/null \
        && ! printf '%s\n' "$PSF" | grep -E "Falló 4|Lo vuelve a intentar" >/dev/null \
        && printf '%s\n' "$PSG" | grep "engram se está actualizando ahora, de fondo" >/dev/null && ! printf '%s\n' "$PSG" | grep -E "🛑|--acknowledge" >/dev/null; }; }; then
  ok "T17 dice cuándo lo reintenta, el tope, el intento cortado, que se está actualizando ahora (sin 🛑) y el servidor ajeno"
else
  no "T17 — sh: $SHA / $SHB / $SHC / $SHD / $SHE / $SHF / $SHG — ps1: $PSA / $PSB / $PSC / $PSD / $PSE / $PSF / $PSG"
fi

# T18: un intento que no pudo porque faltaba sqlite3 (el PATH viejo de un proceso abierto antes de instalarlo) se
# reintenta en una hora, no en días: el chequeo dice la hora de verdad, no la espera de los fallos repetidos
dos_chequeos h '{"intento":"2026-12-07T19:30:00.000Z","desde":"1.20.0","hasta":"9.9.9","registro":"/r.log","estado":"terminado","salida":1,"fallos":2,"causa":"sin-sqlite3","resumen":"⛔ falta sqlite3: sin él no puedo respaldar la base"}'
SHH="$SH"; PSH="$PS"
# el mismo intento, anotado por el gancho de antes (sin la causa): lo reconoce por el resumen
dos_chequeos i '{"intento":"2026-12-07T19:30:00.000Z","desde":"1.20.0","hasta":"9.9.9","registro":"/r.log","estado":"terminado","salida":1,"fallos":1,"resumen":"⛔ falta sqlite3: sin él no puedo respaldar la base"}'
SHI="$SH"; PSI="$PS"
if printf '%s\n' "$SHI" | grep "Lo vuelve a intentar al cerrarse una sesión desde el 2026-12-07 20:30 (UTC)" >/dev/null \
   && { [ "$PSI" = "(sin pwsh)" ] || printf '%s\n' "$PSI" | grep "Lo vuelve a intentar al cerrarse una sesión desde el 2026-12-07 20:30 (UTC)" >/dev/null; }; then
  ok "T18b el intento sin sqlite3 que anotó el gancho de antes, sin la causa, también se reintenta en una hora"
else
  no "T18b — sh: $SHI — ps1: $PSI"
fi
# la cuarta falta seguida espera un día (un sqlite3 que de verdad no está no relanza cada hora)
dos_chequeos j '{"intento":"2026-12-07T19:30:00.000Z","desde":"1.20.0","hasta":"9.9.9","registro":"/r.log","estado":"terminado","salida":1,"causa":"sin-sqlite3","faltas":4,"resumen":"⛔ falta sqlite3: sin él no puedo respaldar la base"}'
SHJ="$SH"; PSJ="$PS"
if printf '%s\n' "$SHJ" | grep "Lo vuelve a intentar al cerrarse una sesión desde el 2026-12-08 19:30 (UTC)" >/dev/null \
   && { [ "$PSJ" = "(sin pwsh)" ] || printf '%s\n' "$PSJ" | grep "Lo vuelve a intentar al cerrarse una sesión desde el 2026-12-08 19:30 (UTC)" >/dev/null; }; then
  ok "T18c la cuarta falta seguida de sqlite3 se reintenta en un día, y el chequeo lo dice"
else
  no "T18c — sh: $SHJ — ps1: $PSJ"
fi
# la sexta espera 4 días (crece como un fallo repetido); y un estado del gancho de ahora (con formato) sin la causa no se
# toma por el viejo: dice la espera de los fallos repetidos, no la hora
dos_chequeos k '{"intento":"2026-12-07T19:30:00.000Z","desde":"1.20.0","hasta":"9.9.9","registro":"/r.log","estado":"terminado","salida":1,"causa":"sin-sqlite3","faltas":6,"resumen":"⛔ falta sqlite3: sin él no puedo respaldar la base"}'
SHK="$SH"; PSK="$PS"
dos_chequeos l '{"formato":2,"intento":"2026-12-07T19:30:00.000Z","desde":"1.20.0","hasta":"9.9.9","registro":"/r.log","estado":"terminado","salida":1,"fallos":1,"resumen":"⛔ falta sqlite3: sin él no puedo respaldar la base"}'
SHL="$SH"; PSL="$PS"
if printf '%s\n' "$SHK" | grep "Lo vuelve a intentar al cerrarse una sesión desde el 2026-12-11 19:30 (UTC)" >/dev/null \
   && printf '%s\n' "$SHL" | grep "Lo vuelve a intentar desde el 2026-12-08 19:30 (UTC)" >/dev/null \
   && { [ "$PSK" = "(sin pwsh)" ] || { printf '%s\n' "$PSK" | grep "Lo vuelve a intentar al cerrarse una sesión desde el 2026-12-11 19:30 (UTC)" >/dev/null \
        && printf '%s\n' "$PSL" | grep "Lo vuelve a intentar desde el 2026-12-08 19:30 (UTC)" >/dev/null; }; }; then
  ok "T18d la sexta falta espera 4 días, y un estado con formato sin la causa sigue la espera de los fallos repetidos"
else
  no "T18d — sh: $SHK / $SHL — ps1: $PSK / $PSL"
fi
if printf '%s\n' "$SHH" | grep "no pudo: ⛔ falta sqlite3" >/dev/null \
   && printf '%s\n' "$SHH" | grep "Lo vuelve a intentar al cerrarse una sesión desde el 2026-12-07 20:30 (UTC)" >/dev/null \
   && ! printf '%s\n' "$SHH" | grep "2026-12-09" >/dev/null \
   && { [ "$PSH" = "(sin pwsh)" ] || { printf '%s\n' "$PSH" | grep "Lo vuelve a intentar al cerrarse una sesión desde el 2026-12-07 20:30 (UTC)" >/dev/null \
        && ! printf '%s\n' "$PSH" | grep "2026-12-09" >/dev/null; }; }; then
  ok "T18 sin sqlite3, el reintento es en una hora y el chequeo lo dice (no la espera de días)"
else
  no "T18 — sh: $SHH — ps1: $PSH"
fi

# ── T19: el par de Windows fija él mismo su salida en UTF-8 ──
# En Windows sin consola (lanzado por un gancho o por otro programa), PowerShell escribe en la página de códigos de la
# máquina y los avisos salen con las tildes y los símbolos rotos. Acá se lo lanza con la consola puesta en Latin1, que es
# lo mismo en cualquier sistema: 🔴 sin su renglón de UTF-8, este caso falla también en Mac.
if command -v pwsh >/dev/null 2>&1; then
  mkdir -p "$T/h19"; alarma "$T/h19"
  printf '%s\n' 'param([string]$Chequeo)' '[Console]::OutputEncoding = [System.Text.Encoding]::Latin1' '& $Chequeo' > "$T/latin1.ps1"
  SAL="$(env -i ${WIN_ENV[@]+"${WIN_ENV[@]}"} HOME="$T/h19" USERPROFILE="$(native_path "$T/h19")" PATH="$T/bin:/usr/bin:/bin:$(dirname "$(command -v pwsh)")" pwsh -NoProfile -NonInteractive -File "$(native_path "$T/latin1.ps1")" -Chequeo "$(native_path "$ARBOL/scripts/setup/check-engram-version.ps1")" 2>&1)"
  if printf '%s\n' "$SAL" | grep "🛑 tycon: la última actualización de engram en esta máquina PERDIÓ memoria" >/dev/null \
     && printf '%s\n' "$SAL" | grep "⚠ tycon: engram 1.20.0 — el arnés fija la 9.9.9" >/dev/null; then
    ok "T19 en Windows, los avisos salen con sus tildes y símbolos aunque la consola no esté en UTF-8"
  else
    no "T19 esperaba las tildes y los símbolos enteros — salida: $SAL"
  fi
else
  echo "– check-engram-version-command: T19 sin pwsh en esta máquina: NO MEDIDO"
fi

# ── T20: el chequeo de bash no depende de la codificación de Python ──
# En Windows, Python escribe a un tubo o a un archivo en cp1252, que no tiene «⚠» ni «ℹ»: el primer aviso tira un error, el
# guion calla ante cualquier error, y no sale el aviso ni queda el sello. Acá se le pone esa codificación a Python, que es
# lo mismo en cualquier sistema: 🔴 sin el UTF-8 en su llamada, este caso falla también en Mac.
mkdir -p "$T/b20"
printf '#!/bin/sh\necho "engram 1.20.0"\necho "Update available: 1.20.0 -> 10.0.0" >&2\n' > "$T/b20/engram"; chmod +x "$T/b20/engram"
correr "$T/h20" PATH="$T/b20:$T/bin:/usr/bin:/bin" PYTHONUTF8=0 PYTHONIOENCODING=cp1252
SELLO="$(find "$T/h20" -name .tycon-engram-upstream-notice -type f)"
if printf '%s\n' "$SAL" | grep "⚠ tycon: engram 1.20.0 — el arnés fija la 9.9.9" >/dev/null \
   && printf '%s\n' "$SAL" | grep "ℹ tycon: salió engram 10.0.0" >/dev/null && [ -n "$SELLO" ]; then
  ok "T20 con Python en la codificación de Windows, el chequeo de bash da los dos avisos enteros y deja el sello"
else
  no "T20 esperaba los avisos «⚠» e «ℹ» enteros y el sello — sello: ${SELLO:-no quedó} — salida: $SAL"
fi

echo "check-engram-version-command: $((TOTAL-FALLOS))/$TOTAL"
[ "$FALLOS" = 0 ]
