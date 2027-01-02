#!/usr/bin/env bash
# minimal-lane-gate.test.sh — con la instalación mínima, el portón de edición está registrado y hace lo mismo que en la
# completa, sobre un repo con la forma del laboratorio del capítulo 2 (specs/story-1-1.md, src/, test/):
#   T2 editar código sin recorrido se niega, con la pregunta en llano para la persona
#   T3 el ajuste puntual sin la firma del dueño no se declara; firmado en la ventana, pasa
#   T4 la primera historia: con el recorrido abierto y sin plan aprobado se niega; con el plan aprobado, pasa
#   T5 la lista de la completa no cambia: el portón sigue ahí, y el resto de full también
# El hook se corre como lo corre el agente: el comando que la lista de efectos registra antes de Edit|Write, con el
# evento en la entrada. HOME temporal: nada toca la máquina.
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# En Windows las rutas van en la forma que lee node (`C:/…`): adentro del evento, de NODE_OPTIONS y de la casa, la de
# bash (`/tmp/…`, `/d/…`) node la lee como otra carpeta. Los enlaces, con make_link (el `ln -s` del bash de Git copia).
. "$HERE/lib/make-link.sh"
ROOT="$(native_path "$(cd "$HERE/../.." && pwd)")"
SKILL="$ROOT/skills/tycon-pipeline/scripts"
EFFECTS="$ROOT/scripts/setup/install-effects.json"
T="$(native_path "$(cd "$(mktemp -d "${TMPDIR:-/tmp}/minimal-lane-XXXXXX")" && pwd -P)")"
# los dos enlaces al árbol que se mide se sacan antes: la limpieza no tiene que poder entrar a él
trap '[ -n "${H:-}" ] && rm -f "$H/.claude/tycon-harness" "$H/.claude/agent-skills"; rm -rf "$T"' EXIT
fail=0
ok() { echo "  ✓ $1"; }
mal() { echo "  ✗ $1"; fail=1; }
unset TYCON_STORY_GATE TYCON_SESSION_ID CODEX_SESSION_ID TYCON_TEST_GATE NODE_TEST_CONTEXT

# el repo del capítulo 2, con git y una rama de trabajo
R="$T/precios"; mkdir -p "$R/src" "$R/test" "$R/specs"
export GIT_AUTHOR_DATE=2026-01-01T00:00:00Z GIT_COMMITTER_DATE=2026-01-01T00:00:00Z
git -C "$R" -c maintenance.auto=false init -q -b main
git -C "$R" config user.email prueba@ejemplo.invalid; git -C "$R" config user.name prueba
printf '{ "name": "precios", "version": "1.0.0", "scripts": { "test": "node --test" } }\n' > "$R/package.json"
printf 'export const enPesos = (n) => `$ ${n}`;\n' > "$R/src/formato.js"
printf 'import test from "node:test";\n' > "$R/test/formato.test.js"
printf -- '---\nepic: 1\nstory: "1.1"\ntitle: "El precio en pesos"\nstatus: ready-for-dev\nfiles_to_create: []\nfiles_to_modify:\n  - src/formato.js\n---\n\n# Story 1.1: El precio en pesos\n\n## Acceptance Criteria\n\n1. **Given** un precio **When** se formatea **Then** se ve en pesos\n\n### Tests\n\n| # | Test | AC | Nivel | Escenario | Resultado esperado |\n|---|---|---|---|---|---|\n| T1 | `EnPesos_Formatea` | 1 | unit | 96.8 | $ 96,80 |\n' > "$R/specs/story-1-1.md"
git -C "$R" add -A; git -C "$R" -c maintenance.auto=false commit -qm base; git -C "$R" checkout -qb trabajo

H="$T/home"; mkdir -p "$H/.claude"
# los dos lugares que deja el instalador: el arnés y las skills, apuntando al árbol que se mide
make_link "$ROOT" "$H/.claude/tycon-harness"; make_link "$ROOT" "$H/.claude/agent-skills"
# el comando que la lista de efectos registra en minimal para el portón (si no lo registra, no hay qué correr)
SPEC="$(node -e 'const e=require(process.argv[1]).effects.find((x)=>x.id==="PreToolUse:tycon-pipeline/scripts/hook-pre-edit.js");process.stdout.write(e&&(e.profiles||[]).includes("minimal")?"si":"no")' "$EFFECTS")"
[ "$SPEC" = si ] || mal "la lista de efectos no registra el portón en minimal: lo que sigue mide un hook que la mínima no instala"

editar() { # editar <sid> <archivo> → salida del hook (y deja su exit code en RC)
  local ev; ev="$(printf '{"session_id":"%s","hook_event_name":"PreToolUse","tool_name":"Edit","cwd":"%s","tool_input":{"file_path":"%s","old_string":"a","new_string":"b"}}' "$1" "$R" "$2")"
  OUT="$(cd "$R" && printf '%s' "$ev" | HOME="$H" USERPROFILE="$H" CLAUDE_CODE_SESSION_ID="$1" node "$SKILL/hook-pre-edit.js" 2>&1)"; RC=$?
}
# negado: el portón niega (salida 2 o la decisión deny) con su propio texto · pasa: el hook terminó bien y no negó.
# Un hook que se cae (salida 1, sin deny) no es ninguna de las dos: no se lee como «pasa».
negado() { { [ "$RC" = 2 ] || grep -q '"permissionDecision":"deny"' <<<"$OUT"; } && grep -q 'tycon-pipeline' <<<"$OUT"; }
pasa() { [ "$RC" = 0 ] && ! grep -q '"permissionDecision":"deny"' <<<"$OUT"; }

echo "T2 · MinimalLab_EditWithoutLane_DeniedPlain @story-8.74 @ac-2"
editar s874a "$R/src/formato.js"
if negado && grep -q 'CÓDIGO SIN CARRIL' <<<"$OUT" && grep -q 'Este cambio no tiene historia. ¿Cómo sigo?' <<<"$OUT" && grep -q 'Escribí: con historia' <<<"$OUT"; then
  ok "editar src/formato.js sin recorrido se niega, con la pregunta en llano (arreglo rápido o con historia)"
else mal "no se negó o el mensaje no trae la pregunta: rc=$RC $(head -c 300 <<<"$OUT")"; fi

echo "T3 · MinimalLab_AdhocSigned_Allowed @story-8.74 @ac-3 @story-8.141 @ac-4"
# el ajuste puntual es una firma del dueño (adhoc-lane): sin la ventana no se declara; con la ventana dada por pasada
# (scripts/tests/lib/window-passed.js), como la deja el «Sí» del dueño, se declara y la edición pasa
if ( cd "$R" && HOME="$H" USERPROFILE="$H" CLAUDE_CODE_SESSION_ID=s874b node "$SKILL/marker.js" adhoc set '{"reason":"es un ajuste chico, sin story","datos":"sin-cambio"}' ) >"$T/adhoc-sin.out" 2>&1; then
  mal "el ajuste puntual se declaró sin la firma del dueño"
elif [ -f "$H/.claude/.tycon-pipeline/adhoc/s874b.json" ]; then mal "sin la firma quedó escrita la declaración"
else ok "sin la firma del dueño, el ajuste puntual no se declara"; fi
AD="$( cd "$R" && HOME="$H" USERPROFILE="$H" CLAUDE_CODE_SESSION_ID=s874b NODE_OPTIONS="--require $ROOT/scripts/tests/lib/window-passed.js" \
  node "$SKILL/marker.js" adhoc set '{"reason":"es un ajuste chico, sin story","datos":"sin-cambio","allowedFiles":["src/formato.js"]}' 2>&1 )" \
  || mal "no se pudo declarar el ajuste puntual con la firma: $(head -c 300 <<<"$AD")"
editar s874b "$R/src/formato.js"
pasa && ok "con el ajuste puntual firmado, la edición pasa" || mal "el ajuste puntual firmado no pasó: rc=$RC $(head -c 300 <<<"$OUT")"

echo "T4 · MinimalLab_FirstStory_PipelineOpensGate @story-8.74 @ac-4"
S1="$( cd "$R" && HOME="$H" USERPROFILE="$H" CLAUDE_CODE_SESSION_ID=s874c TYCON_PIPELINE_NO_AUTONOMOUS=1 node "$SKILL/pipeline.js" start --story "$R/specs/story-1-1.md" --repo "$R" --brief 2>&1 )"
grep -q '"ready": true' <<<"$S1" || mal "pipeline.js start no abrió el recorrido: $(head -c 300 <<<"$S1")"
editar s874c "$R/src/formato.js"
if negado && grep -q 'Aprobar el plan' <<<"$OUT"; then ok "con el recorrido abierto y sin plan aprobado, se niega por el plan"
else mal "sin plan aprobado no se negó por el plan: rc=$RC $(head -c 300 <<<"$OUT")"; fi
# el plan queda escrito donde lo dice «Armar el plan» (steps/step-03-plan.md): en la carpeta de la ejecución, que da `run-dir`
RUN_DIR="$( cd "$R" && HOME="$H" USERPROFILE="$H" CLAUDE_CODE_SESSION_ID=s874c node "$SKILL/pipeline.js" run-dir --story "$R/specs/story-1-1.md" --repo "$R" --create 2>"$T/run-dir.err" )"
if [ -n "$RUN_DIR" ] && [ -d "$RUN_DIR" ]; then
  printf '# Plan\n\n## Qué hace\n\nMuestra el precio en pesos, con coma y dos decimales.\n\n## Archivos\n\n- src/formato.js\n- test/formato.test.js\n\n## Suposiciones sobre el código\n\n- `src/formato.js:1` — `enPesos` arma el texto del precio\n' > "$RUN_DIR/step-02-bmad-plan.md"
else mal "run-dir no dio la carpeta de la ejecución: «${RUN_DIR}» $(head -c 300 "$T/run-dir.err")"; fi
( cd "$R" && for n in validate-story plan; do HOME="$H" USERPROFILE="$H" CLAUDE_CODE_SESSION_ID=s874c node "$SKILL/marker.js" complete-step $n || exit 1; done
  # la firma del plan la da el dueño en la ventana de permiso; acá se da por pasada (scripts/tests/lib/window-passed.js)
  HOME="$H" USERPROFILE="$H" CLAUDE_CODE_SESSION_ID=s874c NODE_OPTIONS="--require $ROOT/scripts/tests/lib/window-passed.js" \
    node "$SKILL/marker.js" complete-step approve-plan --approved "dale, implementala" --approved-by prueba@ejemplo.invalid ) >"$T/pasos.out" 2>&1 \
  || mal "no se pudieron cerrar los pasos 1 a 3: $(tail -c 300 "$T/pasos.out")"
# la aprobación guarda la huella del plan sólo si lo encontró escrito: sin ella, el plan quedó en otro lado
grep -q '"planSha"' "$T/pasos.out" || mal "la aprobación no encontró el plan escrito en ${RUN_DIR}"
editar s874c "$R/test/formato.test.js"
pasa && ok "con el plan aprobado, la edición pasa" || mal "con el plan aprobado, la prueba no se pudo escribir: rc=$RC $(head -c 300 <<<"$OUT")"

echo "T5 · MinimalLab_FullUnchanged @story-8.74 @ac-1"
# la lista que lee la instalación: el archivo y los hooks de las integraciones, con sus textos de su manifiesto
EFFECTS_ALL="$T/effects-all.json"
node -e 'const r=require(process.argv[1]).readEffects(process.argv[2]);require("fs").writeFileSync(process.argv[3],JSON.stringify({effects:r.effects}))' "$ROOT/scripts/setup/harness/managed.js" "$ROOT" "$EFFECTS_ALL"
EFFECTS="$EFFECTS_ALL"
FULL="$(node -e 'const l=require(process.argv[1]).effects.filter((x)=>x.kind==="hook"&&(x.profiles||[]).includes("full")).map((x)=>x.id);console.log(l.length+" "+l.includes("PreToolUse:tycon-pipeline/scripts/hook-pre-edit.js"))' "$EFFECTS")"
# lo que se mide es que la completa no PIERDA ningún hook de main: un pedido que suma uno nuevo a la completa es legítimo,
# y uno de main que la lista declara reemplazado (`superseded`: el instalador lo cambia por su ruta nueva) o retirado
# (`legacy_fragments`: el instalador lo saca del settings.json) no se perdió;
# un `@tcg:<guion>` de main se busca ahí por su ruta, `scripts/hooks/<guion>`
# RETIRED: el freno de git de session-collision-guard.js se retiró a propósito y su guion sigue vivo como aviso de
# arranque, así que no va en `superseded`; se nombra con su evento, y perder ese aviso sigue siendo rojo
RETIRED="PreToolUse:@tcg:session-collision-guard.js"
FULL_MAIN="$(git -C "$ROOT" show origin/main:scripts/setup/install-effects.json 2>/dev/null | node -e 'let s="";process.stdin.on("data",(d)=>s+=d).on("end",()=>{try{const ahora=new Set(require(process.argv[1]).effects.filter((x)=>x.kind==="hook"&&(x.profiles||[]).includes("full")).map((x)=>x.id));const lista=require(process.argv[2]);const sup=new Set([...(lista.superseded||[]),...(lista.legacy_fragments||[])]);const ruta=(i)=>{const sp=i.slice(i.indexOf(":")+1);return sp.startsWith("@tcg:")?"scripts/hooks/"+sp.slice(5):sp;};const faltan=JSON.parse(s).effects.filter((x)=>x.kind==="hook"&&(x.profiles||[]).includes("full")).map((x)=>x.id).filter((i)=>!ahora.has(i)&&!sup.has(ruta(i))&&i!==process.argv[3]);console.log(faltan.length?faltan.join(","):"ninguno")}catch(e){console.log("?")}})' "$EFFECTS" "$ROOT/scripts/setup/hooks-list.json" "$RETIRED")"
if [ "$FULL_MAIN" = "ninguno" ] && [ "${FULL##* }" = true ]; then ok "la completa conserva todos los hooks de main (${FULL%% *} ahora), el portón entre ellos"
elif [ "$FULL_MAIN" = "?" ] && [ "${FULL##* }" = true ]; then echo "  ⏭ NO MEDIDO: sin origin/main no comparo la completa (trae el portón: ${FULL%% *} hooks); no es un verde"
else mal "la completa perdió hooks de main: ${FULL_MAIN} (portón presente: ${FULL##* })"; fi

[ "$fail" = 0 ] && echo "=== TODOS OK ===" || { echo "=== HUBO FALLOS ==="; exit 1; }
