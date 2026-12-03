Si abriste el pedido en borrador (`--draft true`), sus validaciones de la rama (las políticas de compilación) pueden
quedar «en cola» sin arrancar: en un borrador, Azure DevOps no siempre las dispara solo, y el estado «queued» no
prueba que haya una corrida. Para saberlo, `az repos pr policy list --id <N>` muestra cada una con su `evaluationId`
y, si arrancó, su corrida (`context.buildId`). Sin corrida, se encola a mano, una sola vez cada una y sobre la punta
del pedido:

    az repos pr policy queue --id <N> --evaluation-id <evaluationId>

Nunca en un lazo: cada encolada es una corrida que ocupa un carril. Si un empuje nuevo cambia la punta, se vuelven a
encolar las de esa punta, también una vez. Después de un empuje, `context.buildId` puede seguir mostrando la corrida de
la punta vieja: si `context.isExpired` o `context.buildIsNotCurrent` dicen `true`, esa corrida no es de la punta actual.
