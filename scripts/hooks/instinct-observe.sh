#!/usr/bin/env bash
# instinct-observe.sh — reenvío a la grabadora de instintos (integrations/instincts/scripts/instinct-observe.js) para
# una registración vieja del gancho que todavía nombra este guion. El aplicador la reemplaza en su próxima corrida;
# mientras tanto, el evento pasa entero a node. Sale 0 siempre.
set -u
_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
node "$_DIR/../../integrations/instincts/scripts/instinct-observe.js" 2>/dev/null || true
exit 0
