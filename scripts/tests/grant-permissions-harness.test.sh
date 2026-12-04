#!/usr/bin/env bash
# grant-permissions-harness.test.sh — el guion que da los permisos de un producto nuevo en Azure DevOps no supone el
# proyecto del arnés de ninguna organización (T-410).
#
# Qué fija:
#   T1  sin --harness y sin un arnés de Azure en team-repos.json, no pregunta por ningún proyecto del arnés y lo dice
#   T2  con el perfil que declara el repo de mantenimiento en Azure, pregunta por ése
#   T3  --harness le gana a lo declarado
#
# Cómo corre: copia el guion y las bibliotecas que carga a un árbol de laboratorio, con el ambiente vacío (`env -i`), y
# reemplaza `fetch` por uno de mentira que anota cada dirección: no toca la red ni Azure DevOps.
# Manual: bash scripts/tests/grant-permissions-harness.test.sh
set -uo pipefail
TCG="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
fallos=0
ok()  { echo "✅ $1"; }
bad() { echo "❌ $1 — $2"; fallos=$((fallos+1)); }

LAB=$(mktemp -d)
trap 'rm -rf "$LAB"' EXIT
mkdir -p "$LAB/scripts" "$LAB/h"
cp -R "$TCG/scripts/lib" "$TCG/scripts/ci" "$TCG/scripts/setup" "$LAB/scripts/"
cp -R "$TCG/integrations" "$LAB/"
# el proyecto del producto existe; todo lo demás, 404 (el guion no llega a escribir nada)
cat > "$LAB/fetch.js" <<'JS'
global.fetch = async (url) => {
  process.stderr.write(`FETCH ${url}\n`);
  if (/\/_apis\/projects\/Prod\?/.test(url)) return { ok: true, status: 200, json: async () => ({ id: 'p1', name: 'Prod' }), text: async () => '{"id":"p1","name":"Prod"}' };
  if (/\/acme\/Prod\//.test(url)) return { ok: true, status: 200, json: async () => ({ value: [] }), text: async () => '{"value":[]}' };
  return { ok: false, status: 404, json: async () => ({}), text: async () => '' };
};
JS
correr() { (cd "$LAB" && env -i HOME="$LAB/h" PATH="$PATH" TYCON_ADO_ORG=https://dev.azure.com/acme AZURE_DEVOPS_EXT_PAT=x TYCON_PROFILE=0 \
  node -r ./fetch.js integrations/azure-devops/scripts/grant-new-product-permissions.js --project Prod --verify "$@" 2>&1); }

SAL=$(correr)
if ! grep -q "tycon-claude-guides" <<<"$SAL" && ! grep -q "_apis/projects/[^P]" <<<"$SAL" && grep -q "no declara un repo del arnés" <<<"$SAL"; then
  ok "T1 SinArnesDeclarado_NoSuponeElDeNingunaOrganizacion"
else bad "T1 sin arnés declarado" "$(grep -E 'FETCH|arnés' <<<"$SAL" | head -5 | tr '\n' '|')"; fi

cat > "$LAB/team-repos.json" <<'JSON'
{ "version": 1,
  "public": { "platform": "github", "org": "acme", "repo": "harness" },
  "profile": { "platform": "github", "org": "acme", "repo": "harness-profile" },
  "operations": { "platform": "azure", "org": "acme", "project": "ops", "repo": "harness-ops" },
  "maintainers": { "platform": "azure", "org": "acme", "project": "acme-arnes", "repo": "acme-arnes-repo" } }
JSON
SAL=$(correr)
if grep -q "_apis/projects/acme-arnes?" <<<"$SAL"; then
  ok "T2 ConArnesDeclarado_PreguntaPorElDelPerfil"
else bad "T2 con arnés declarado" "$(grep -E 'FETCH|arnés' <<<"$SAL" | head -5 | tr '\n' '|')"; fi

SAL=$(correr --harness otro-arnes)
if grep -q "_apis/projects/otro-arnes?" <<<"$SAL" && ! grep -q "_apis/projects/acme-arnes?" <<<"$SAL"; then
  ok "T3 ElHarnessDadoLeGanaAlDeclarado"
else bad "T3 --harness" "$(grep -E 'FETCH|arnés' <<<"$SAL" | head -5 | tr '\n' '|')"; fi

[ "$fallos" -eq 0 ] && { echo "todo verde"; exit 0; }
echo "FALLARON $fallos"; exit 1
