#!/usr/bin/env bash
# instinct-trigger.sh — SessionStart hook que ya no dispara el observador de instintos.
#
# Las propuestas de aprendizajes ya no se arman en cada máquina: las arma la noche de la organización
# (scripts/instincts/instinct-nightly.js, pipelines/operations/instinct-proposals.yml) con lo que suben las máquinas, y se
# deciden en la pestaña Aprendizajes del sitio. Este hook no lanza `instinct-observer.js` en ninguna máquina, con
# TYCON_INSTINCT_OBSERVER prendida o no: el observador queda como biblioteca de la noche y como herramienta manual.
#
# No hace nada y sale 0: queda registrado en las máquinas que lo tienen hasta que se retire su registro.

exit 0
