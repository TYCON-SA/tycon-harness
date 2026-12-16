------------------------------ MODULE PrQueue ------------------------------
(***************************************************************************)
(* La cola de pedidos de una maquina y el relevo de la coordinadora        *)
(* (scripts/tools/pr-keeper.js, scripts/hooks/stuck-pr-notice.js y         *)
(* keeperLines/coordinate en scripts/tools/coordination.js).               *)
(*                                                                         *)
(*   Una sesion abre su pedido y lo traspasa al cuidador (hand-off): el    *)
(*   traspaso mira solo que el latido del cuidador este fresco. Despues    *)
(*   la sesion termina.                                                    *)
(*   El cuidador da vueltas. En cada una anota un aviso por problema       *)
(*   nuevo (clave <pedido>:<causa>@<punta> en sent.json) y lo deja en      *)
(*   notices/. La clave queda mientras el problema siga igual: el aviso    *)
(*   sale una sola vez. Sin coordinadora confirmada y viva en tres         *)
(*   vueltas seguidas, el cuidador termina.                                *)
(*   El turno de la coordinadora entrega los avisos de notices/ y los      *)
(*   borra en el acto (ack). Sin coordinadora, quedan en notices/.         *)
(*   Las lineas de la foto de pedidos (listo sin encolar, se cayo de la    *)
(*   cola) no se borran: se calculan en cada turno y se dicen una vez a    *)
(*   cada coordinadora.                                                    *)
(*                                                                         *)
(* El relevo: la coordinadora se cierra (o limpia su conversacion) y, mas  *)
(* tarde, el duenio confirma una nueva. Cada coordinadora es una           *)
(* generacion (gen); lo que sabe una no lo sabe la siguiente.              *)
(***************************************************************************)
EXTENDS Naturals, FiniteSets

CONSTANTS PRs,          \* los pedidos traspasados
          MaxRelevos,   \* cuantas veces se releva la coordinadora
          MaxReds,      \* cuantas veces puede ponerse en rojo cada pedido
          ResendOnRelay \* TRUE: el arreglo; al llegar una coordinadora nueva, los avisos vigentes se dicen otra vez

VARIABLES coord,    \* "alive" | "gap"
          gen,      \* la generacion de la coordinadora (1, 2, ...)
          keeper,   \* las vueltas seguidas sin coordinadora (0..2), o NoKeeper: el cuidador no corre
          st,       \* st[p]: "working" (su sesion lo mira) | "handed" | "merged"
          pr,       \* pr[p]: "green" | "red" | "queued" | "dropped"
          sent,     \* sent[p]: la clave del problema vigente ya tiene su aviso (sent.json)
          pending,  \* pending[p]: el aviso espera en notices/
          known,    \* known[p]: la generacion de coordinadora que recibio el aviso del problema vigente (0: ninguna)
          reds

vars == <<coord, gen, keeper, st, pr, sent, pending, known, reds>>

NoKeeper == 99
KeeperAlive == keeper # NoKeeper
Problem(p) == pr[p] = "red"

TypeOK ==
  /\ coord \in {"alive", "gap"} /\ gen \in 1..(MaxRelevos + 1)
  /\ keeper \in {NoKeeper, 0, 1, 2}
  /\ \A p \in PRs : /\ st[p] \in {"working", "handed", "merged"}
                    /\ pr[p] \in {"green", "red", "queued", "dropped"}
                    /\ sent[p] \in BOOLEAN /\ pending[p] \in BOOLEAN /\ known[p] \in 0..(MaxRelevos + 1)

Init ==
  /\ coord = "alive" /\ gen = 1 /\ keeper = 0
  /\ st = [p \in PRs |-> "working"] /\ pr = [p \in PRs |-> "green"]
  /\ sent = [p \in PRs |-> FALSE] /\ pending = [p \in PRs |-> FALSE] /\ known = [p \in PRs |-> 0]
  /\ reds = [p \in PRs |-> 0]

\* hand-off: el traspaso mira solo el latido (alive), no si el cuidador esta por terminar
HandOff(p) ==
  /\ st[p] = "working" /\ pr[p] = "green" /\ KeeperAlive
  /\ st' = [st EXCEPT ![p] = "handed"]
  /\ UNCHANGED <<coord, gen, keeper, pr, sent, pending, known, reds>>

\* la CI se pone en rojo, o el pedido choca con main
GoRed(p) ==
  /\ st[p] # "merged" /\ pr[p] = "green" /\ reds[p] < MaxReds
  /\ pr' = [pr EXCEPT ![p] = "red"] /\ reds' = [reds EXCEPT ![p] = @ + 1]
  /\ UNCHANGED <<coord, gen, keeper, st, sent, pending, known>>

\* la sesion que todavia lo mira lo arregla ella
SessionFixes(p) ==
  /\ st[p] = "working" /\ pr[p] = "red"
  /\ pr' = [pr EXCEPT ![p] = "green"]
  /\ UNCHANGED <<coord, gen, keeper, st, sent, pending, known, reds>>

\* una vuelta del cuidador sobre un pedido: aviso nuevo una vez por clave; lo que ya no esta vigente se olvida
KeeperSees(p) ==
  /\ KeeperAlive /\ st[p] = "handed"
  /\ IF Problem(p)
       THEN /\ ~sent[p]
            /\ sent' = [sent EXCEPT ![p] = TRUE] /\ pending' = [pending EXCEPT ![p] = TRUE]
            /\ UNCHANGED known
       ELSE /\ sent[p]
            /\ sent' = [sent EXCEPT ![p] = FALSE] /\ known' = [known EXCEPT ![p] = 0]
            /\ UNCHANGED pending
  /\ UNCHANGED <<coord, gen, keeper, st, pr, reds>>

\* el final de una vuelta: cuenta las vueltas sin coordinadora confirmada y viva; a la tercera, termina
KeeperLap ==
  /\ KeeperAlive
  /\ keeper' = IF coord = "alive" THEN 0 ELSE IF keeper = 2 THEN NoKeeper ELSE keeper + 1
  /\ UNCHANGED <<coord, gen, st, pr, sent, pending, known, reds>>

\* el turno de la coordinadora: entrega el aviso y lo borra de notices/ (ack)
Deliver(p) ==
  /\ coord = "alive" /\ pending[p]
  /\ pending' = [pending EXCEPT ![p] = FALSE]
  /\ known' = [known EXCEPT ![p] = gen]
  /\ UNCHANGED <<coord, gen, keeper, st, pr, sent, reds>>

\* la coordinadora que sabe del problema abre una sesion que lo arregla (nueva punta: la clave cambia)
CoordFixes(p) ==
  /\ coord = "alive" /\ st[p] = "handed" /\ Problem(p) /\ known[p] = gen
  /\ pr' = [pr EXCEPT ![p] = "green"]
  /\ UNCHANGED <<coord, gen, keeper, st, sent, pending, known, reds>>

\* "listo sin encolar": la linea sale de la foto en cada turno, la ve cualquier coordinadora viva
Enqueue(p) ==
  /\ coord = "alive" /\ st[p] # "merged" /\ pr[p] = "green"
  /\ pr' = [pr EXCEPT ![p] = "queued"]
  /\ UNCHANGED <<coord, gen, keeper, st, sent, pending, known, reds>>

\* otro pedido de la cola entra antes y este se cae (choque): la linea "se cayo de la cola" tambien sale de la foto
Drop(p) ==
  /\ pr[p] = "queued" /\ \E o \in PRs \ {p} : st[o] = "merged"
  /\ pr' = [pr EXCEPT ![p] = "dropped"]
  /\ UNCHANGED <<coord, gen, keeper, st, sent, pending, known, reds>>

\* la coordinadora viva ve la caida en la foto y la manda arreglar y volver a encolar
Requeue(p) ==
  /\ coord = "alive" /\ pr[p] = "dropped"
  /\ pr' = [pr EXCEPT ![p] = "green"]
  /\ UNCHANGED <<coord, gen, keeper, st, sent, pending, known, reds>>

Merge(p) ==
  /\ pr[p] = "queued"
  /\ st' = [st EXCEPT ![p] = "merged"]
  /\ UNCHANGED <<coord, gen, keeper, pr, sent, pending, known, reds>>

\* el relevo: la coordinadora se cierra o limpia su conversacion (otra identidad); lo que sabia se va con ella
Relevo ==
  /\ coord = "alive" /\ gen <= MaxRelevos
  /\ coord' = "gap"
  /\ UNCHANGED <<gen, keeper, st, pr, sent, pending, known, reds>>

\* el duenio confirma la nueva. Con el arreglo, los avisos vigentes ya entregados vuelven a notices/
Designate ==
  /\ coord = "gap"
  /\ coord' = "alive" /\ gen' = gen + 1
  /\ IF ResendOnRelay
       THEN pending' = [p \in PRs |-> pending[p] \/ (sent[p] /\ Problem(p))]
       ELSE UNCHANGED pending
  /\ UNCHANGED <<keeper, st, pr, sent, known, reds>>

\* la coordinadora ve "el cuidador no corre (y N traspasados que nadie mira): lanzalo"
LaunchKeeper ==
  /\ coord = "alive" /\ keeper = NoKeeper
  /\ keeper' = 0
  /\ UNCHANGED <<coord, gen, st, pr, sent, pending, known, reds>>

Next ==
  \/ \E p \in PRs : HandOff(p) \/ GoRed(p) \/ SessionFixes(p) \/ KeeperSees(p) \/ Deliver(p) \/ CoordFixes(p)
                    \/ Enqueue(p) \/ Drop(p) \/ Requeue(p) \/ Merge(p)
  \/ KeeperLap \/ Relevo \/ Designate \/ LaunchKeeper

Spec == Init /\ [][Next]_vars

\* Cada actor hace lo suyo: el cuidador da vueltas, la coordinadora lee su turno y actua sobre lo que sabe, el duenio
\* termina confirmando una coordinadora nueva. Lo que no es justo: que un pedido se ponga en rojo o se caiga.
FairSpec ==
  /\ Spec
  /\ WF_vars(KeeperLap) /\ WF_vars(Designate) /\ WF_vars(LaunchKeeper)
  /\ \A p \in PRs : WF_vars(KeeperSees(p)) /\ WF_vars(Deliver(p)) /\ WF_vars(CoordFixes(p)) /\ WF_vars(SessionFixes(p))
                    /\ WF_vars(Requeue(p)) /\ WF_vars(Enqueue(p)) /\ WF_vars(Merge(p))

-----------------------------------------------------------------------------
\* Con una coordinadora viva, el problema vigente de un pedido traspasado lo sabe ella, o esta por saberlo
\* (el aviso espera en notices/ o el cuidador todavia no lo anoto)
CurrentKnows ==
  \A p \in PRs : (coord = "alive" /\ st[p] = "handed" /\ Problem(p) /\ sent[p] /\ ~pending[p]) => known[p] = gen

\* Liveness: un pedido traspasado en rojo no queda en rojo para siempre
RedGetsFixed == \A p \in PRs : (st[p] = "handed" /\ pr[p] = "red") ~> (pr[p] # "red")

\* Liveness: un pedido que se cayo de la cola vuelve a ella
DroppedComesBack == \A p \in PRs : (pr[p] = "dropped") ~> (pr[p] # "dropped")
=============================================================================
