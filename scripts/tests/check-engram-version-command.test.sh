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
# de mentira que anota si lo llamaron. `env -i`, HOME de laboratorio, engram de mentira.
# Correr: bash scripts/tests/check-engram-version-command.test.sh   (~4 s)

set -uo pipefail
RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
FALLOS=0; TOTAL=0
ok() { TOTAL=$((TOTAL+1)); echo "✅ check-engram-version-command: $1"; }
no() { TOTAL=$((TOTAL+1)); FALLOS=$((FALLOS+1)); echo "❌ check-engram-version-command: $1"; }

ARBOL="$T/arbol"
mkdir -p "$ARBOL/scripts/setup" "$T/bin"
cp "$RAIZ/scripts/setup/check-engram-version.sh" "$RAIZ/scripts/setup/check-engram-version.ps1" "$ARBOL/scripts/setup/"
cp -R "$RAIZ/scripts/setup/harness" "$ARBOL/scripts/setup/harness"
cp -R "$RAIZ/scripts/lib" "$ARBOL/scripts/lib"
printf '# de juguete\n9.9.9\n' > "$ARBOL/engram-version"
printf '#!/bin/sh\necho "engram 1.20.0"\n' > "$T/bin/engram"; chmod +x "$T/bin/engram"
ln -s "$(command -v node)" "$T/bin/node"
ln -s "$(command -v python3)" "$T/bin/python3"
printf 'require("fs").appendFileSync(%s, process.argv.slice(2).join(" ") + "\\n");\n' \
  "$(node -e 'console.log(JSON.stringify(process.argv[1]))' "$T/upgrader.log")" > "$ARBOL/scripts/setup/engram-upgrade.js"

correr() { # <casa> [VAR=valor…] → corre el chequeo de bash; deja SAL
  local casa="$1"; shift
  mkdir -p "$casa"
  SAL="$(env -i HOME="$casa" PATH="$T/bin:/usr/bin:/bin" "$@" bash "$ARBOL/scripts/setup/check-engram-version.sh" 2>&1)"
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
  no "T1 esperaba el comando, ninguna llamada y ninguna marca — llamadas: $(cat "$T/upgrader.log") — salida: $SAL"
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
SAL="$(env -i HOME="$T/h4" PATH="$GP/bin:$T/gobin:$T/bin:/usr/bin:/bin" TYCON_ENGRAM_AUTO_UPGRADE=0 bash "$ARBOL/scripts/setup/check-engram-version.sh" 2>&1)"
if printf '%s\n' "$SAL" | grep "go install github.com/Gentleman-Programming/engram/v9/cmd/engram@v9.9.9" >/dev/null; then
  ok "T4 sin el guion, go install usa la ruta con la versión mayor"
else
  no "T4 esperaba …/engram/v9/cmd/engram@v9.9.9 — salida: $SAL"
fi
mv "$T/upgrader.js.aparte" "$ARBOL/scripts/setup/engram-upgrade.js"

# ── T5: el par de Windows hace lo mismo (con el pwsh de esta máquina; sin pwsh: NO MEDIDO) ──
if command -v pwsh >/dev/null 2>&1; then
  : > "$T/upgrader.log"; alarma "$T/h5"
  SAL="$(env -i HOME="$T/h5" PATH="$T/bin:/usr/bin:/bin:$(dirname "$(command -v pwsh)")" pwsh -NoProfile -NonInteractive -File "$ARBOL/scripts/setup/check-engram-version.ps1" 2>&1)"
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
correr_cask() { SAL="$(env -i HOME="$1" PATH="$T/brewbin:$T/bin:/usr/bin:/bin" bash "$ARBOL/scripts/setup/check-engram-version.sh" 2>&1)"; }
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
chmod +x "$T/b7/brew" "$T/b7/go"; cp "$T/bin/engram" "$T/g7/bin/engram"
: > "$T/b7.log"
SAL_B="$(env -i HOME="$T/h7" PATH="$T/b7:$T/bin:/usr/bin:/bin" bash "$ARBOL/scripts/setup/check-engram-version.sh" 2>&1)"
SAL_G="$(env -i HOME="$T/h7b" PATH="$T/g7/bin:$T/b7:$T/bin:/usr/bin:/bin" bash "$ARBOL/scripts/setup/check-engram-version.sh" 2>&1)"
if ! grep -E '^(update|upgrade|install|go install)' "$T/b7.log" >/dev/null \
   && printf '%s\n%s\n' "$SAL_B" "$SAL_G" | grep -c 'engram-upgrade.js" --to 9.9.9' | grep -x 2 >/dev/null; then
  ok "T7 con Homebrew o Go y el guion al lado, da el comando y no actualiza por su cuenta"
else
  no "T7 esperaba ninguna actualización — llamadas: $(tr '\n' ';' < "$T/b7.log") — salidas: $SAL_B / $SAL_G"
fi

# ── T8: sin node en el PATH, con el Node propio del arnés en la casa: la alarma sale y el comando también ──
mkdir -p "$T/sinnode" "$T/h8/.tycon/node/current/bin"
ln -s "$T/bin/engram" "$T/sinnode/engram"; ln -s "$(command -v python3)" "$T/sinnode/python3"
ln -s "$(command -v node)" "$T/h8/.tycon/node/current/bin/node"
cp "$T/b7/brew" "$T/sinnode/brew"; : > "$T/b7.log"
alarma "$T/h8"
SAL="$(env -i HOME="$T/h8" PATH="$T/sinnode:/usr/bin:/bin" bash "$ARBOL/scripts/setup/check-engram-version.sh" 2>&1)"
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
  SAL="$(env -i HOME="$T/h9" PATH="$T/g7/bin:$T/sinnode:$T/b7:/usr/bin:/bin:$(dirname "$(command -v pwsh)")" pwsh -NoProfile -NonInteractive -File "$ARBOL/scripts/setup/check-engram-version.ps1" 2>&1)"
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
  PS="$(env -i HOME="$T/h10b" PATH="$T/bin:/usr/bin:/bin:$(dirname "$(command -v pwsh)")" pwsh -NoProfile -NonInteractive -File "$ARBOL/scripts/setup/check-engram-version.ps1" 2>&1)"
fi
if printf '%s\n' "$SH" | grep "$ARBOL/scripts/setup/engram-upgrade.js\" --restore \"/resp/A9\"" >/dev/null && ! printf '%s\n' "$SH" | grep "ruta/vieja" >/dev/null \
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
  PS="$(env -i HOME="$T/h12b" PATH="$T/bin:/usr/bin:/bin:$(dirname "$(command -v pwsh)")" pwsh -NoProfile -NonInteractive -File "$ARBOL/scripts/setup/check-engram-version.ps1" 2>&1)"
fi
if printf '%s\n' "$SH" | grep "Volvé a correr el guion" >/dev/null && ! printf '%s\n' "$SH" | grep -- "--restore" >/dev/null \
   && { [ "$PS" = "(sin pwsh)" ] || { printf '%s\n' "$PS" | grep "Volvé a correr el guion" >/dev/null && ! printf '%s\n' "$PS" | grep -- "--restore" >/dev/null; }; }; then
  ok "T12 la alarma de una ejecución cortada manda a volver a correr el guion, no a --restore"
else
  no "T12 esperaba «Volvé a correr el guion» sin --restore — sh: $SH — ps1: $PS"
fi

echo "check-engram-version-command: $((TOTAL-FALLOS))/$TOTAL"
[ "$FALLOS" = 0 ]
