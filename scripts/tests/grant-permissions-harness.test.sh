#!/usr/bin/env bash
# grant-permissions-harness.test.sh — el guion que da los permisos de un producto nuevo en Azure DevOps no supone el
# proyecto del arnés de ninguna organización (T-410).
#
# Qué fija:
#   T1  sin team-repos.json y sin --harness, no pregunta por ningún proyecto del arnés y dice por qué
#   T2  el repo de mantenimiento (privado) no es el arnés de un producto: con sólo ése en Azure, no pregunta por él
#   T2b con una copia del arnés en Azure en `harness_copies`, pregunta por ese proyecto y ese repo, no por el de mantenimiento
#   T3  --harness le gana a lo declarado
#   T4  --repo sin --harness ni arnés declarado frena con un motivo, sin preguntar por un proyecto «null»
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
  if (/\/_apis\/projects\/acme-copias\?/.test(url)) return { ok: true, status: 200, json: async () => ({ id: 'c1', name: 'acme-copias' }), text: async () => '{}' };
  if (/\/acme\/Prod\//.test(url)) return { ok: true, status: 200, json: async () => ({ value: [] }), text: async () => '{"value":[]}' };
  return { ok: false, status: 404, json: async () => ({}), text: async () => '' };
};
JS
correr() { (cd "$LAB" && env -i HOME="$LAB/h" PATH="$PATH" TYCON_ADO_ORG=https://dev.azure.com/acme AZURE_DEVOPS_EXT_PAT=x TYCON_PROFILE=0 \
  node -r ./fetch.js integrations/azure-devops/scripts/grant-new-product-permissions.js --project Prod --verify "$@" 2>&1); }

SAL=$(correr)
if ! grep -q "tycon-claude-guides" <<<"$SAL" && ! grep -q "_apis/projects/[^P]" <<<"$SAL" && grep -q "no encontré team-repos.json" <<<"$SAL"; then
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
if ! grep -q "_apis/projects/acme-arnes?" <<<"$SAL" && grep -q "no declara un repo del arnés" <<<"$SAL"; then
  ok "T2 ElRepoDeMantenimiento_NoEsElArnesDeUnProducto"
else bad "T2 mantenimiento" "$(grep -E 'FETCH|arnés' <<<"$SAL" | head -5 | tr '\n' '|')"; fi

cat > "$LAB/team-repos.json" <<'JSON'
{ "version": 1,
  "public": { "platform": "github", "org": "acme", "repo": "harness" },
  "profile": { "platform": "github", "org": "acme", "repo": "harness-profile" },
  "operations": { "platform": "azure", "org": "acme", "project": "ops", "repo": "harness-ops" },
  "maintainers": { "platform": "azure", "org": "acme", "project": "acme-arnes", "repo": "acme-arnes-repo" },
  "harness_copies": [
    { "platform": "azure", "org": "acme", "project": "acme-arnes", "repo": "acme-arnes-repo" },
    { "platform": "azure", "org": "acme", "project": "ops", "repo": "harness-ops" },
    { "platform": "azure", "org": "acme", "project": "acme-copias", "repo": "arnes-copia" } ] }
JSON
SAL=$(correr)
if grep -q "_apis/projects/acme-copias?" <<<"$SAL" && grep -q "acme-copias/_apis/git/repositories/arnes-copia" <<<"$SAL" && ! grep -q "acme-arnes" <<<"$SAL"; then
  ok "T2b LaCopiaDelArnesEnAzure_EsLaQueSePregunta"
else bad "T2b copia del arnés" "$(grep -E 'FETCH|arnés' <<<"$SAL" | head -6 | tr '\n' '|')"; fi

SAL=$(correr --harness otro-arnes)
if grep -q "_apis/projects/otro-arnes?" <<<"$SAL" && ! grep -q "_apis/projects/acme-copias?" <<<"$SAL"; then
  ok "T3 ElHarnessDadoLeGanaAlDeclarado"
else bad "T3 --harness" "$(grep -E 'FETCH|arnés' <<<"$SAL" | head -5 | tr '\n' '|')"; fi

rm -f "$LAB/team-repos.json"
SAL=$(correr --repo x); rc=$?
if [ "$rc" -eq 2 ] && grep -q "repo necesita --harness" <<<"$SAL" && ! grep -q "null" <<<"$SAL" && ! grep -q "FETCH" <<<"$SAL"; then
  ok "T4 RepoSinArnes_FrenaConMotivo"
else bad "T4 --repo sin arnés" "rc=$rc $(head -3 <<<"$SAL" | tr '\n' '|')"; fi

[ "$fallos" -eq 0 ] && { echo "todo verde"; exit 0; }
echo "FALLARON $fallos"; exit 1
