#!/usr/bin/env bash
# open-prs.test.sh — red de scripts/nightly/open-prs/open-prs.js.
#
# Lo que la motiva: un pull request del backend de un producto del equipo puede quedar días abierto con auto-completar,
# esperando un verde que nunca va a llegar, sin que nadie se entere. La sección que arma este guion va
# al final del resumen diario de Telegram. Los casos giran alrededor de las formas de mentir sin un
# solo error:
#   · un «ninguno» cuando en realidad Azure no contestó (no medido no es cero);
#   · perder los PR de la página 2 (el endpoint corta en 101 sin avisar);
#   · listar los borradores y los PR de las colas del arnés, que ya tienen su rubro;
#   · un listado tan largo que nadie lo lee.
#
# 🔴 NINGÚN CASO TOCA LA RED: Azure es `scripts/tests/lib/fake-az.sh` (TYCON_ADO_CMD), con las
# respuestas en $FIXAZ.
#
# Sin el guion, toda la suite sale roja.
#
# Correr: bash scripts/tests/open-prs.test.sh   (~2 s)

set -uo pipefail
RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
GUION="$RAIZ/scripts/nightly/open-prs/open-prs.js"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
# Como las demás suites: el doble se copia y se hace ejecutable (en el repo no tiene el bit).
DOBLE="$TMP/az"; cp "$RAIZ/scripts/tests/lib/fake-az.sh" "$DOBLE"; chmod +x "$DOBLE"
# Windows: Node no lanza un guion sin extensión; el doble lleva su lanzador .exe (scripts/tests/lib/fake-tool.js)
node "$RAIZ/scripts/tests/lib/fake-tool.js" shim "$DOBLE" || exit 1

FALLOS=0; TOTAL=0
ok() { TOTAL=$((TOTAL+1)); echo "✅ prs-abiertos: $1"; }
no() { TOTAL=$((TOTAL+1)); FALLOS=$((FALLOS+1)); echo "❌ prs-abiertos: $1"; }

HOY=2026-09-20

# prs <dir> <skip> <spec>…  — escribe la página `prs-<skip>.json` con la forma que devuelve la API.
# spec = id:dias[:draft|:rama=<ref>|:autor=<x>|:repo=<x>|:proy=<x>|:fecha=<texto>|:fecha=AUSENTE]  (sin «:» en los valores)
prs() {
  local D="$1" SKIP="$2"; shift 2
  node -e '
const [arch, hoy, ...specs] = process.argv.slice(1);
const value = specs.map((s) => {
  const [id, dias, ...extra] = s.split(":");
  const creado = new Date(Date.parse(hoy + "T10:00:00Z") - Number(dias) * 864e5).toISOString();
  const opt = (k, def) => { const e = extra.find((x) => x.startsWith(k + "=")); return e === undefined ? def : e.slice(k.length + 1); };
  const rama = opt("rama", "refs/heads/feature/x");
  const fecha = opt("fecha", null);
  const pr = { pullRequestId: Number(id), creationDate: fecha === null ? creado : fecha, isDraft: extra.includes("draft"), sourceRefName: rama,
    status: "active", title: "titulo " + id, createdBy: { displayName: opt("autor", "Autor " + id) },
    repository: { name: opt("repo", "Repo" + id), project: { name: opt("proy", "Proy" + id) } } };
  if (fecha === "AUSENTE") delete pr.creationDate;
  return pr;
});
require("fs").writeFileSync(arch, JSON.stringify({ count: value.length, value }, null, 2));' "$D/fixaz/prs-$SKIP.json" "$HOY" "$@"
}
mundo() { rm -rf "$1"; mkdir -p "$1/fixaz"; }
# correr <dir> [args…] → exit code; stdout+stderr en <dir>/out.txt, sección en <dir>/seccion.txt
correr() {
  local D="$1"; shift
  FIXAZ="$D/fixaz" TYCON_ADO_CMD="$DOBLE" node "$GUION" --today "$HOY" --org https://dev.azure.com/prueba \
    --out "$D/seccion.txt" "$@" > "$D/out.txt" 2>&1
  echo $?
}

# ════════════════════════════════════════════════════════════════════════════════════════════════
# T1 lista_los_de_mas_de_dos_dias
D="$TMP/t1"; mundo "$D"; prs "$D" 0 101:1 102:3 103:12
RC=$(correr "$D")
ESPERADO=$'PR abiertos hace más de 2 días: 2\n#102 Proy102/Repo102 — Autor 102 — 3 días\n#103 Proy103/Repo103 — Autor 103 — 12 días'
# el detalle sale por stdout (el registro del pipeline); el archivo que va al aviso lleva sólo la cantidad
[ "$RC" = 0 ] && [ "$(cat "$D/out.txt" 2>/dev/null)" = "$ESPERADO" ] && [ "$(cat "$D/seccion.txt")" = "PR abiertos hace más de 2 días: 2" ] \
  && ok "T1 salen los de 3 y 12 días, del más nuevo al más viejo, con el total arriba (por stdout); el archivo, sólo la cantidad" \
  || no "T1 rc=$RC · sección: $(cat "$D/seccion.txt" 2>/dev/null) · $(head -c 300 "$D/out.txt")"
grep -qF "#102 Proy102/Repo102" "$D/out.txt" && ok "T1 la sección también sale por stdout" || no "T1 stdout sin la sección: $(head -c 300 "$D/out.txt")"

# T2 excluye_borradores_y_colas_del_arnes
D="$TMP/t2"; mundo "$D"
prs "$D" 0 201:10:draft 202:10:rama=refs/heads/vigilante/2026-09-05-fresno-x 203:10:rama=refs/heads/dependencias/d7b4a316 204:5
RC=$(correr "$D")
[ "$RC" = 0 ] && [ "$(cat "$D/out.txt" 2>/dev/null)" = $'PR abiertos hace más de 2 días: 1\n#204 Proy204/Repo204 — Autor 204 — 5 días' ] && [ "$(cat "$D/seccion.txt")" = "PR abiertos hace más de 2 días: 1" ] \
  && ok "T2 el borrador y los PR de vigilante/ y dependencias/ no salen" \
  || no "T2 rc=$RC · $(cat "$D/seccion.txt" 2>/dev/null) · $(head -c 300 "$D/out.txt")"

# T3 pagina_hasta_pagina_incompleta
D="$TMP/t3"; mundo "$D"
SPECS=(); for i in $(seq 1000 1099); do SPECS+=("$i:5"); done
prs "$D" 0 "${SPECS[@]}"; prs "$D" 100 2000:5 2001:5 2002:5
RC=$(correr "$D")
SKIPS=$(grep '^prs' "$D/fixaz/llamadas.log" 2>/dev/null | grep -o '\$skip=[0-9]*' | tr '\n' ' ')
[ "$RC" = 0 ] && [ "$(head -1 "$D/seccion.txt" 2>/dev/null)" = "PR abiertos hace más de 2 días: 103" ] && [ "$SKIPS" = '$skip=0 $skip=100 ' ] \
  && ok "T3 pide la página 2 (\$skip=100), para en la incompleta y cuenta los 103" \
  || no "T3 rc=$RC · pedidos: [$SKIPS] · $(head -1 "$D/seccion.txt" 2>/dev/null) · $(head -c 300 "$D/out.txt")"
grep '^prs' "$D/fixaz/llamadas.log" 2>/dev/null | head -1 | grep '\$top=100' >/dev/null && grep -q 'searchCriteria.status=active' "$D/fixaz/llamadas.log" \
  && ok "T3 cada página pide \$top=100 y sólo los activos" || no "T3 la consulta no pide \$top=100 / status=active"

# T4 consulta_fallida_no_es_cero
for SAB in FAIL GARBAGE; do
  D="$TMP/t4-$SAB"; mundo "$D"; prs "$D" 0 401:9
  RC=$(export "TYCON_AZ_$SAB=prs"; correr "$D")
  SEC=$(head -1 "$D/out.txt" 2>/dev/null)
  [ "$RC" != 0 ] && [[ "$SEC" == "PR abiertos: no se pudo consultar ("*")" ]] && ! grep -qi 'ninguno' "$D/out.txt" "$D/seccion.txt" \
    && [ "$(cat "$D/seccion.txt")" = "PR abiertos hace más de 2 días: ? (no se pudo consultar)" ] \
    && ok "T4 con az $SAB: sale ≠ 0, el registro dice «no se pudo consultar (motivo)», el archivo «?» sin el motivo, y nunca «ninguno»" \
    || no "T4 $SAB rc=$RC · sección: [$SEC] · $(head -c 300 "$D/out.txt")"
done

# T5 sin_trabados_una_linea
D="$TMP/t5"; mundo "$D"; prs "$D" 0 501:0 502:1 503:2
RC=$(correr "$D")
[ "$RC" = 0 ] && [ "$(cat "$D/out.txt" 2>/dev/null)" = "PR abiertos hace más de 2 días: ninguno" ] && [ "$(cat "$D/seccion.txt")" = "PR abiertos hace más de 2 días: 0" ] \
  && ok "T5 con todos recientes (0, 1 y 2 días) la sección es una línea: ninguno" \
  || no "T5 rc=$RC · [$(cat "$D/seccion.txt" 2>/dev/null)] · $(head -c 300 "$D/out.txt")"
D="$TMP/t5b"; mundo "$D"; prs "$D" 0 511:3
RC=$(correr "$D" --days 5)
[ "$RC" = 0 ] && [ "$(cat "$D/out.txt" 2>/dev/null)" = "PR abiertos hace más de 5 días: ninguno" ] && [ "$(cat "$D/seccion.txt")" = "PR abiertos hace más de 5 días: 0" ] \
  && ok "T5 --days cambia el umbral y el texto" || no "T5 --days: rc=$RC · [$(cat "$D/seccion.txt" 2>/dev/null)]"

# T6 tope_de_diez_lineas
D="$TMP/t6"; mundo "$D"
SPECS=(); for d in $(seq 3 16); do SPECS+=("$((600 + d)):$d"); done
prs "$D" 0 "${SPECS[@]}"
RC=$(correr "$D")
SEC="$D/out.txt"
[ "$RC" = 0 ] && [ "$(grep -c . "$SEC" 2>/dev/null)" = 12 ] && [ "$(head -1 "$SEC")" = "PR abiertos hace más de 2 días: 14" ] \
  && [ "$(tail -1 "$SEC")" = "(+4 más)" ] && grep -q '^#612 .* — 12 días$' "$SEC" && ! grep -q '— 13 días' "$SEC" \
  && ok "T6 14 viejos: el total, los 10 más nuevos y «(+4 más)» — los más viejos quedan afuera" \
  || no "T6 rc=$RC · $(tr '\n' '|' < "$SEC" 2>/dev/null)"

# T7 (SEC-C5) nombres_hostiles_no_llegan_como_comando — Azure interpreta `##vso[` y `##[` en cualquier
# línea de stdout: un display name o un nombre de repo no pueden fijar variables ni marcar errores en la corrida.
D="$TMP/t7"; mundo "$D"
prs "$D" 0 '701:9:autor=Eve ##vso[task.setvariable variable=PWN]si' '702:8:repo=##[error]repo' '703:7:proy=P##vso[task.complete result=Failed]'
RC=$(correr "$D")
[ "$RC" = 0 ] && ! grep -qE '##(vso)?\[' "$D/out.txt" "$D/seccion.txt" && [ "$(grep -c '^#70' "$D/out.txt")" = 3 ] \
  && ok "T7 ningún «##vso[» ni «##[» llega a stdout ni a la sección, y los tres PR siguen listados" \
  || no "T7 rc=$RC · $(tr '\n' '|' < "$D/seccion.txt" 2>/dev/null)"

# T8 fecha_ilegible_no_desaparece — un PR sin fecha legible no puede ser invisible
D="$TMP/t8"; mundo "$D"; prs "$D" 0 801:9 802:9:fecha=AUSENTE 803:9:fecha=no-es-fecha
RC=$(correr "$D")
[ "$RC" = 0 ] && [ "$(tail -1 "$D/out.txt" 2>/dev/null)" = "(2 PR sin fecha legible: no se pudo medir su antigüedad)" ] && grep -q '^#801 ' "$D/out.txt" \
  && ok "T8 dos PR sin fecha legible salen contados al final, y el que sí tiene fecha se lista" \
  || no "T8 rc=$RC · $(tr '\n' '|' < "$D/seccion.txt" 2>/dev/null)"
D="$TMP/t8b"; mundo "$D"; prs "$D" 0 811:1 812:9:fecha=AUSENTE
RC=$(correr "$D")
[ "$RC" = 0 ] && [ "$(cat "$D/out.txt" 2>/dev/null)" = $'PR abiertos hace más de 2 días: ninguno\n(1 PR sin fecha legible: no se pudo medir su antigüedad)' ] \
  && ok "T8 «ninguno» no esconde a los que no se pudieron medir" || no "T8b rc=$RC · $(tr '\n' '|' < "$D/seccion.txt" 2>/dev/null)"
# la línea del aviso tampoco los esconde — «0» donde no se midió sería mentira
[ "$(cat "$D/seccion.txt")" = "PR abiertos hace más de 2 días: 0 (+1 sin fecha legible)" ] \
  && ok "2.30-T24b la línea del aviso cuenta aparte los PR sin fecha legible" || no "2.30-T24b línea: [$(cat "$D/seccion.txt")]"

# T9 (TEST-W4) org_por_defecto — sin --org usa `ado.org` de la configuración del arnés (acá, por variable),
#    no el default de `az devops configure` ni el repos.json de la operación interna
D="$TMP/t9"; mundo "$D"; prs "$D" 0 901:1
ORG=https://dev.azure.com/configurada
FIXAZ="$D/fixaz" TYCON_ADO_CMD="$DOBLE" TYCON_ADO_ORG="$ORG" node "$GUION" --today "$HOY" --out "$D/seccion.txt" > "$D/out.txt" 2>&1; RC=$?
[ "$RC" = 0 ] && grep '^prs' "$D/fixaz/llamadas.log" | grep -F "\"--org\",\"$ORG\"" >/dev/null \
  && ok "T9 sin --org pregunta a la organización de la configuración del arnés ($ORG)" || no "T9 rc=$RC · $(head -c 300 "$D/out.txt")"

# T10 — sin --org y sin organización configurada (HOME vacía, sin perfil): Azure DevOps está APAGADA:
#    la sección lo dice, el guion sale 0 y NO consulta nada. Nunca «ninguno» sin haber mirado.
D="$TMP/t10"; mundo "$D"; mkdir -p "$D/casa"
FIXAZ="$D/fixaz" TYCON_ADO_CMD="$DOBLE" HOME="$D/casa" TYCON_PROFILE=0 node "$GUION" --today "$HOY" --out "$D/seccion.txt" > "$D/out.txt" 2>&1; RC=$?
if [ "$RC" = 0 ] && grep -qi 'Azure DevOps apagad' "$D/out.txt" && ! grep -qiE 'ninguno|: 0$' "$D/out.txt" "$D/seccion.txt" && [ "$(cat "$D/seccion.txt")" = "PR abiertos hace más de 2 días: ? (Azure DevOps apagado)" ] && [ ! -s "$D/fixaz/llamadas.log" ]; then
  ok "T10 sin organización configurada: «Azure DevOps apagado», exit 0, y no se consulta Azure"
else no "T10 rc=$RC · sección: $(tr '\n' '|' < "$D/seccion.txt" 2>/dev/null) · llamadas: $(wc -l < "$D/fixaz/llamadas.log" 2>/dev/null)"; fi

# T26 OpenPrs_JsonConAutorSinTitulo — `--json <archivo>` deja, por PR, número, proyecto, repo, días, la
#    identidad única del autor y el enlace: NUNCA el título ni el nombre para mostrar (los lee el sitio de la organización).
#    Con az fallando, el archivo dice `no_medido` con su motivo y el guion sale 1.
#    🔴 Sin --json no hay archivo; volcar el PR entero traería el título.
D="$TMP/t26"; mundo "$D"
node -e '
const hoy = Date.parse(process.argv[2] + "T10:00:00Z");
const pr = (id, dias, unico, extra = {}) => ({ pullRequestId: id, creationDate: new Date(hoy - dias * 864e5).toISOString(), isDraft: false, sourceRefName: "refs/heads/f",
  title: "TITULO-SECRETO-" + id, createdBy: { displayName: "NOMBRE-VISIBLE-" + id, uniqueName: unico }, repository: { name: "Repo X", project: { name: "Proyecto X" } }, ...extra });
// el 262 viene dos veces: el paginado sobre una lista viva puede repetir un PR entre dos páginas (pase adversarial 2.23)
const value = [pr(261, 1, "Dev.A@Acme.Example"), pr(262, 5, "dev.b@acme.example"), pr(263, 9, "dev.a@acme.example"), pr(264, 3, "x@acme.example", { isDraft: true }), pr(262, 5, "dev.b@acme.example")];
require("fs").writeFileSync(process.argv[1], JSON.stringify({ count: value.length, value }));' "$D/fixaz/prs-0.json" "$HOY"
RC=$(correr "$D" --json "$D/prs.json")
if [ "$RC" = 0 ] && node -e '
const d = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
const txt = JSON.stringify(d);
const ok = d.estado === "medido" && d.fecha === process.argv[2] && Array.isArray(d.prs) && d.prs.length === 3
  && d.prs.every((p) => Object.keys(p).sort().join() === "autor,dias,enlace,numero,proyecto,repo")
  && d.prs.find((p) => p.numero === 261).autor === "dev.a@acme.example" && d.prs.find((p) => p.numero === 262).dias === 5
  && /^https:\/\/dev\.azure\.com\/prueba\/Proyecto%20X\/_git\/Repo%20X\/pullrequest\/263$/.test(d.prs.find((p) => p.numero === 263).enlace)
  && !/TITULO-SECRETO|NOMBRE-VISIBLE/.test(txt);
process.exit(ok ? 0 : 1);' "$D/prs.json" "$HOY"; then
  ok "T26 --json: número, proyecto, repo, días, autor (identidad única, en minúsculas) y enlace; sin título ni nombre; sin borradores"
else no "T26 rc=$RC · $(head -c 400 "$D/prs.json" 2>/dev/null) · $(head -c 300 "$D/out.txt")"; fi
D="$TMP/t26b"; mundo "$D"
RC=$(FIXAZ="$D/fixaz" TYCON_AZ_FAIL=prs TYCON_ADO_CMD="$DOBLE" node "$GUION" --today "$HOY" --org https://dev.azure.com/prueba --json "$D/prs.json" > "$D/out.txt" 2>&1; echo $?)
if [ "$RC" = 1 ] && node -e 'const d = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); process.exit(d.estado === "no_medido" && d.motivo && Array.isArray(d.prs) && d.prs.length === 0 ? 0 : 1);' "$D/prs.json"; then
  ok "T26 con az fallando: el archivo dice no_medido con su motivo y el guion sale 1"
else no "T26b rc=$RC · $(head -c 300 "$D/prs.json" 2>/dev/null)"; fi

D="$TMP/t26c"; mundo "$D"
RC=$(FIXAZ="$D/fixaz" TYCON_ADO_CMD="$DOBLE" node "$GUION" --today "$HOY" --provider github --json "$D/prs.json" > "$D/out.txt" 2>&1; echo $?)
if [ ! -s "$D/fixaz/llamadas.log" ] && node -e 'const d = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); process.exit(!/todavía no se leen/.test(String(d.motivo)) && Array.isArray(d.prs) ? 0 : 1);' "$D/prs.json"; then
  ok "T26 en GitHub: lee los repos por la capa de plataforma y no consulta Azure"
else no "T26c rc=$RC · $(head -c 300 "$D/prs.json" 2>/dev/null) · $(head -c 200 "$D/out.txt")"; fi

# T24 OpenPrs_SeccionComoCantidad — lo que va al aviso es sólo la cantidad: ni repo, ni título, ni
#    autor, ni la organización que az nombra en su error
D="$TMP/t2430"; mundo "$D"; prs "$D" 0 '2401:9:autor=AutorMarcador:repo=RepoMarcador' '2402:8:proy=ProyMarcador' 2403:5
RC=$(correr "$D")
[ "$RC" = 0 ] && [ "$(cat "$D/seccion.txt")" = "PR abiertos hace más de 2 días: 3" ] && ! grep -qE 'Marcador|titulo|#240' "$D/seccion.txt" \
  && ok "2.30-T24 tres PR viejos con título y autor: el archivo dice «PR abiertos hace más de 2 días: 3» y nada más" \
  || no "2.30-T24 cantidad: rc=$RC · [$(tr '\n' '|' < "$D/seccion.txt")]"
D="$TMP/t2430b"; mundo "$D"
printf '#!/usr/bin/env bash\necho "ERROR: TF400813: la organización OrgMarcador ($*) rechazó el pedido" >&2\nexit 1\n' > "$D/az-que-nombra"; chmod +x "$D/az-que-nombra"
node "$RAIZ/scripts/tests/lib/fake-tool.js" shim "$D/az-que-nombra" || exit 1
TYCON_ADO_CMD="$D/az-que-nombra" node "$GUION" --today "$HOY" --org https://dev.azure.com/OrgMarcador --out "$D/seccion.txt" > "$D/out.txt" 2>&1; RC=$?
[ "$RC" != 0 ] && [ "$(cat "$D/seccion.txt")" = "PR abiertos hace más de 2 días: ? (no se pudo consultar)" ] && ! grep -q 'OrgMarcador\|prueba' "$D/seccion.txt" \
  && ok "2.30-T24 con az fallando y la organización en su error: «? (no se pudo consultar)», sin el motivo ni la organización" \
  || no "2.30-T24 falla: rc=$RC · [$(cat "$D/seccion.txt")] · $(head -c 200 "$D/out.txt")"

# Uso: sin --today sale 2 y no consulta nada
D="$TMP/uso"; mundo "$D"
FIXAZ="$D/fixaz" TYCON_ADO_CMD="$DOBLE" node "$GUION" --org https://x > "$D/out.txt" 2>&1; RC=$?
[ "$RC" = 2 ] && [ ! -s "$D/fixaz/llamadas.log" ] && ok "uso: sin --today sale 2 sin llamar a Azure" || no "uso: rc=$RC · $(head -c 200 "$D/out.txt")"

# ── Historia 1.7: los repos de las fuentes de la noche (`source` en repos.json) ─────────────────────────────────────
# La corrida del tablero (`--provider github`) suma las entradas con `source`, cada una por la plataforma de su
# `source.platform`, por la capa (`change-request.list`), con la credencial de HARNESS_SOURCE_CREDENTIALS en
# `args.credential`. La plataforma es una falsa de pruebas: un conector en TYCON_INTEGRATIONS_DIR con el manifiesto del
# de verdad, que contesta lo que dice $FAKE_PLATFORM_FIXTURE y anota cada llamada en $FAKE_PLATFORM_LOG (sin la credencial).
PLAT=gitlab
TOKEN17="tok17-$(od -An -N6 -tx1 /dev/urandom | tr -d ' \n')"
# plataforma_falsa <dir> <fix.json> — arma la integración falsa y las respuestas
plataforma_falsa() {
  local D="$1"; mkdir -p "$D/int/$PLAT/scripts"
  cp "$RAIZ/integrations/$PLAT/integration.json" "$D/int/$PLAT/integration.json"
  cat > "$D/int/$PLAT/scripts/connector.js" <<'JS'
'use strict';
const fs = require('fs');
module.exports = { run(op, args, ctx) {
  const id = `${ctx.repo.namespace}/${ctx.repo.repo}`;
  fs.appendFileSync(process.env.FAKE_PLATFORM_LOG, `${JSON.stringify({ op, id, credencial: Boolean(args && args.credential), igual: args && args.credential === process.env.FAKE_PLATFORM_TOKEN, secretoEnElEntorno: Object.prototype.hasOwnProperty.call(ctx.env, 'HARNESS_SOURCE_CREDENTIALS') })}\n`);
  const r = JSON.parse(fs.readFileSync(process.env.FAKE_PLATFORM_FIXTURE, 'utf8'))[id];
  if (!r || r.falla) return { ok: false, reason: r ? r.falla : 'no_encontrado', detail: `falla de prueba de ${id}` };
  return { ok: true, value: op === 'change-request.list' ? r.prs : r.asignados };
} };
JS
  printf '%s\n' "$2" > "$D/fix.json"; : > "$D/llamadas.log"
}
pedido() { printf '{"number":%s,"draft":false,"autoComplete":false,"mergeState":"clean","sourceBranch":"feature/%s","sourceCommit":"abc","createdAt":"%s","title":"titulo %s","author":"%s","ciRunning":null,"url":"https://example.test/%s/-/merge_requests/%s"}' "$1" "$1" "$2" "$1" "$3" "$4" "$1"; }
REPOS17='{"repos":[{"producto":"Tienda","ruta":"Equipo/Web","source":{"platform":"gitlab","namespace":"grupo/sub","repo":"web"},"activo":true},{"producto":"Api","ruta":"Equipo/Api","source":{"platform":"gitlab","namespace":"grupo/sub","repo":"api"},"activo":true}]}'
correr17() {
  local D="$1"; shift
  FAKE_PLATFORM_FIXTURE="$D/fix.json" FAKE_PLATFORM_LOG="$D/llamadas.log" FAKE_PLATFORM_TOKEN="$TOKEN17" TYCON_INTEGRATIONS_DIR="$D/int" \
    node "$GUION" --today "$HOY" --provider github --repos "$D/repos.json" --json "$D/prs.json" --out "$D/seccion.txt" "$@" > "$D/out.txt" 2>&1
}

# T6 PedidosAbiertos_Gitlab @story-1.7 @ac-5
# 🔴 Mutación que lo pone en rojo: leer sólo `github:` de repos.json → la entrada `source` no se pide y no hay pedidos.
D="$TMP/t17-6"; mkdir -p "$D"; printf '%s' "$REPOS17" > "$D/repos.json"
plataforma_falsa "$D" "{\"grupo/sub/web\":{\"prs\":[$(pedido 7 2026-09-10T10:00:00Z ana grupo/sub/web)]},\"grupo/sub/api\":{\"prs\":[]}}"
RC=$(HARNESS_SOURCE_CREDENTIALS="{\"gitlab\":\"$TOKEN17\"}" correr17 "$D"; echo $?)
if [ "$RC" = 0 ] && node -e '
const fs = require("fs"); const d = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
const l = fs.readFileSync(process.argv[2], "utf8").trim().split("\n").map((x) => JSON.parse(x));
const p = (d.prs || [])[0] || {};
const bien = d.estado === "medido" && d.prs.length === 1 && p.numero === 7 && p.proyecto === "grupo/sub" && p.repo === "web" && p.autor === "ana"
  && p.enlace === "https://example.test/grupo/sub/web/-/merge_requests/7" && p.dias === 10
  && l.length === 2 && l.every((x) => x.op === "change-request.list" && x.igual && !x.secretoEnElEntorno);
process.exit(bien ? 0 : 1);' "$D/prs.json" "$D/llamadas.log"; then
  ok "T6 (1.7) los pedidos de un repo de fuente, por la capa, con la credencial en args y sin el secreto en el entorno del conector"
else no "T6 (1.7) rc=$RC · $(head -c 400 "$D/prs.json" 2>/dev/null) · $(head -c 300 "$D/llamadas.log") · $(head -c 300 "$D/out.txt")"; fi
! grep -rq "$TOKEN17" "$D/prs.json" "$D/seccion.txt" "$D/llamadas.log" && ! grep -v '^::add-mask::' "$D/out.txt" | grep "$TOKEN17" >/dev/null \
  && ok "T6 (1.7) el token no aparece en la salida ni en los archivos" || no "T6 (1.7) el token aparece"

# T10 Credencial_Falta @story-1.7 @ac-9 (pedidos abiertos)
# 🔴 Mutación que lo pone en rojo: llamar al conector sin credencial, o dar «ninguno» con el repo sin medir.
D="$TMP/t17-10"; mkdir -p "$D"; printf '%s' "$REPOS17" > "$D/repos.json"
plataforma_falsa "$D" '{"grupo/sub/web":{"prs":[]},"grupo/sub/api":{"prs":[]}}'
RC=$(HARNESS_SOURCE_CREDENTIALS='{"github":"otro"}' correr17 "$D"; echo $?)
if [ "$RC" = 1 ] && [ ! -s "$D/llamadas.log" ] && node -e '
const d = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
const nm = d.proyectos_no_medidos || [];
process.exit(d.estado === "no_medido" && d.motivo && nm.length === 2 && nm.every((x) => /credencial/i.test(x.motivo))
  && nm.map((x) => x.proyecto).sort().join(",") === "grupo/sub/api,grupo/sub/web" ? 0 : 1);' "$D/prs.json"; then
  ok "T10 (1.7) sin la credencial de la fuente: no medido con su motivo, sin llamar, sale 1"
else no "T10 (1.7) sin credencial: rc=$RC · $(head -c 400 "$D/prs.json" 2>/dev/null) · $(head -c 200 "$D/llamadas.log")"; fi
D="$TMP/t17-10b"; mkdir -p "$D"; printf '%s' "$REPOS17" > "$D/repos.json"
plataforma_falsa "$D" '{"grupo/sub/web":{"falla":"rechazado"},"grupo/sub/api":{"falla":"rechazado"}}'
RC=$(HARNESS_SOURCE_CREDENTIALS="{\"gitlab\":\"$TOKEN17\"}" correr17 "$D"; echo $?)
if [ "$RC" = 1 ] && node -e '
const d = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
process.exit(d.estado === "no_medido" && (d.proyectos_no_medidos || []).length === 2 && d.proyectos_no_medidos.every((x) => /rechazado/.test(x.motivo)) ? 0 : 1);' "$D/prs.json" \
  && ! grep -rq "$TOKEN17" "$D/prs.json" "$D/seccion.txt" && ! grep -v '^::add-mask::' "$D/out.txt" | grep "$TOKEN17" >/dev/null; then
  ok "T10 (1.7) con la credencial rechazada: no medido con su motivo, sale 1, el token no aparece"
else no "T10 (1.7) rechazada: rc=$RC · $(head -c 400 "$D/prs.json" 2>/dev/null)"; fi

# T15 PedidosAsignados_MedidaEnParte @story-1.7 @ac-9 (pedidos abiertos)
# 🔴 Mutación que lo pone en rojo: cortar en el primer repo que falla (lo de antes) → todo no_medido, sin los pedidos del otro.
D="$TMP/t17-15"; mkdir -p "$D"; printf '%s' "$REPOS17" > "$D/repos.json"
plataforma_falsa "$D" "{\"grupo/sub/web\":{\"prs\":[$(pedido 7 2026-09-10T10:00:00Z ana grupo/sub/web)]},\"grupo/sub/api\":{\"falla\":\"red\"}}"
RC=$(HARNESS_SOURCE_CREDENTIALS="{\"gitlab\":\"$TOKEN17\"}" correr17 "$D"; echo $?)
if [ "$RC" = 1 ] && node -e '
const d = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
const nm = d.proyectos_no_medidos || [];
process.exit(d.estado === "medido" && d.prs.length === 1 && d.prs[0].numero === 7 && nm.length === 1 && nm[0].proyecto === "grupo/sub/api" && /red/.test(nm[0].motivo) ? 0 : 1);' "$D/prs.json"; then
  ok "T15 (1.7) un repo que se lee y otro que falla: el medido con sus pedidos, el otro en proyectos_no_medidos, sale 1"
else no "T15 (1.7) rc=$RC · $(head -c 400 "$D/prs.json" 2>/dev/null) · $(head -c 300 "$D/out.txt")"; fi

# T15b PedidosAbiertos_DosGithubUnoCaido @story-1.7 @ac-9 — revisión del pedido: con dos repos `github:` (sin `source`)
# y uno que falla, el medido queda con sus pedidos, el caído en proyectos_no_medidos, sale 1, y la línea del aviso dice
# «(+1 repo(s) sin medir)» con la forma que acepta el resumen diario (daily-summary.js).
# 🔴 Mutación que lo pone en rojo: cortar en el primer repo que falla (lo de antes) → todo no_medido; o un sufijo que el
# resumen no reconoce → «?».
D="$TMP/t17-15b"; mkdir -p "$D"
printf '%s' '{"repos":[{"producto":"A","ruta":"A/web","github":"acme/web","activo":true},{"producto":"B","ruta":"B/api","github":"acme/api","activo":true}]}' > "$D/repos.json"
cat > "$D/gh.js" <<'JS'
const ruta = process.argv.find((x) => x.startsWith('repos/')) || '';
if (ruta.startsWith('repos/acme/api')) { process.stderr.write('error connecting to api.github.com'); process.exit(1); }
const pedido = { number: 4, state: 'open', draft: false, head: { ref: 'feature/x', sha: 'abc' }, created_at: '2026-09-10T10:00:00Z', title: 't', user: { login: 'ana' } };
process.stdout.write(JSON.stringify(/^repos\/acme\/web\/pulls\?state=open&per_page=100&page=1$/.test(ruta) ? [pedido] : []));
JS
RC=$(TYCON_GH_CMD="$D/gh.js" node "$GUION" --today "$HOY" --provider github --repos "$D/repos.json" --json "$D/prs.json" --out "$D/seccion.txt" > "$D/out.txt" 2>&1; echo $?)
if [ "$RC" = 1 ] && node -e '
const d = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
const nm = d.proyectos_no_medidos || [];
process.exit(d.estado === "medido" && d.prs.length === 1 && d.prs[0].numero === 4 && d.prs[0].repo === "web" && nm.length === 1 && nm[0].proyecto === "acme/api" && /red/.test(nm[0].motivo) ? 0 : 1);' "$D/prs.json" \
  && grep -qx 'PR abiertos hace más de 2 días: 1 (+1 repo(s) sin medir)' "$D/seccion.txt" \
  && [ "$(node -e 'const S = require(process.argv[1]); process.stdout.write(S.seccionExtra(process.argv[2], 0))' "$RAIZ/scripts/nightly/dependencies/daily-summary.js" "$D/seccion.txt" 2>/dev/null)" = "$(cat "$D/seccion.txt")" ]; then
  ok "T15b (1.7) dos repos github: y uno caído: medido en parte, sale 1, y el resumen diario toma la línea tal cual"
else no "T15b (1.7) rc=$RC · $(head -c 400 "$D/prs.json" 2>/dev/null) · $(cat "$D/seccion.txt" 2>/dev/null) · $(head -c 300 "$D/out.txt")"; fi

echo
if [ "$FALLOS" -eq 0 ]; then echo "✅ prs-abiertos: $TOTAL/$TOTAL"; exit 0; fi
echo "❌ prs-abiertos: $FALLOS de $TOTAL en rojo"; exit 1
