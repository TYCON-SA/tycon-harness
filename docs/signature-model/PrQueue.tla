------------------------------ MODULE PrQueue ------------------------------
(***************************************************************************)
(* La cola de pedidos de una maquina y el relevo de la coordinadora        *)
(* (scripts/tools/pr-keeper.js, scripts/hooks/stuck-pr-notice.js y         *)
(* keeperLines/coordinate en scripts/tools/coordination.js).               *)
(*                                                                         *)
(*   Una sesion abre su pedido y lo traspasa al cuidador (hand-off): el    *)
(*   traspaso pide el cuidador vivo y el pedido abierto, en verde o en     *)
(*   rojo. Lo avisado antes del traspaso se avisa de nuevo, diciendo que   *)
(*   su sesion ya no esta. Despues la sesion termina.                      *)
(*   El cuidador da vueltas. Cada una lee al empezar lo que ya aviso       *)
(*   (sent.json, que solo escribe el), mira los pedidos con su traspaso,   *)
(*   deja en notices/ un aviso por problema nuevo (clave                   *)
(*   <pedido>:<causa>@<punta>) o avisado antes del traspaso, y al final    *)
(*   escribe sent.json y poda los entregados que ya no estan vigentes. Un  *)
(*   traspaso puede caer entre dos pasos cualesquiera. Sin coordinadora    *)
(*   confirmada y viva en tres vueltas seguidas, o con su codigo cambiado  *)
(*   en el disco, termina entre dos vueltas.                               *)
(*   El turno de la coordinadora entrega los avisos de notices/ y los      *)
(*   guarda en delivered/. Con el cuidador vivo, un entregado que sigue    *)
(*   vigente se dice una vez a cada coordinadora: la que llega con un      *)
(*   relevo oye lo que oyo la anterior.                                    *)
(*   Las lineas de la foto de pedidos (listo sin encolar, se cayo de la    *)
(*   cola) se calculan en cada turno y se dicen una vez a cada             *)
(*   coordinadora.                                                         *)
(*                                                                         *)
(* El relevo: la coordinadora se cierra (o limpia su conversacion) y, mas  *)
(* tarde, el duenio confirma una nueva. Cada coordinadora es una           *)
(* generacion (gen); lo que sabe una no lo sabe la siguiente.              *)
(***************************************************************************)
EXTENDS Naturals, FiniteSets

CONSTANTS PRs,          \* los pedidos
          MaxRelevos,   \* cuantas veces se releva la coordinadora
          MaxReds       \* cuantas veces puede ponerse en rojo cada pedido

VARIABLES coord,     \* "alive" | "gap"
          gen,       \* la generacion de la coordinadora (1, 2, ...)
          keeper,    \* las vueltas seguidas sin coordinadora (0..2), o NoKeeper: el cuidador no corre
          st,        \* st[p]: "working" (su sesion lo mira) | "handed" | "merged"
          pr,        \* pr[p]: "green" | "red" | "queued" | "dropped"
          lap,       \* lap[p]: en que paso va la vuelta ("none" | "read" | "looked") y lo que tiene en memoria de sent.json
          sent,      \* sent[p]: el aviso del problema vigente (sent.json): "no" | "plain" (de antes del traspaso) | "handed"
          pending,   \* pending[p]: el aviso que espera en notices/: "no" | "plain" | "handed" (dice que se traspaso)
          delivered, \* delivered[p]: el aviso entregado y vigente (delivered/), con los mismos valores
          known,     \* known[p]: la coordinadora que sabe del rojo vigente y de que su sesion no esta (0: ninguna)
          reds

vars == <<coord, gen, keeper, st, pr, lap, sent, pending, delivered, known, reds>>

NoKeeper == 99
KeeperAlive == keeper # NoKeeper
Problem(p) == pr[p] = "red"
NoLap == <<"none", "no">>
BetweenLaps == \A p \in PRs : lap[p] = NoLap
Notice == {"no", "plain", "handed"}

\* a un problema le falta aviso: no lo tuvo nunca, o lo tuvo antes del traspaso
Unsaid(p, said) == said = "no" \/ (said = "plain" /\ st[p] = "handed")

TypeOK ==
  /\ coord \in {"alive", "gap"} /\ gen \in 1..(MaxRelevos + 1)
  /\ keeper \in {NoKeeper, 0, 1, 2}
  /\ \A p \in PRs : /\ st[p] \in {"working", "handed", "merged"}
                    /\ pr[p] \in {"green", "red", "queued", "dropped"}
                    /\ lap[p] \in {NoLap} \cup ({"read", "looked"} \X Notice)
                    /\ sent[p] \in Notice /\ pending[p] \in Notice /\ delivered[p] \in Notice
                    /\ known[p] \in 0..(MaxRelevos + 1)

Init ==
  /\ coord = "alive" /\ gen = 1 /\ keeper = 0
  /\ st = [p \in PRs |-> "working"] /\ pr = [p \in PRs |-> "green"] /\ lap = [p \in PRs |-> NoLap]
  /\ sent = [p \in PRs |-> "no"] /\ pending = [p \in PRs |-> "no"] /\ delivered = [p \in PRs |-> "no"]
  /\ known = [p \in PRs |-> 0] /\ reds = [p \in PRs |-> 0]

\* hand-off: con el cuidador vivo, tambien en medio de una vuelta. No escribe sent.json: su hora alcanza para que lo
\* avisado antes salga de nuevo con el traspaso
HandOff(p) ==
  /\ st[p] = "working" /\ KeeperAlive
  /\ st' = [st EXCEPT ![p] = "handed"]
  /\ delivered' = [delivered EXCEPT ![p] = "no"]
  /\ UNCHANGED <<coord, gen, keeper, pr, lap, sent, pending, known, reds>>

\* la CI se pone en rojo, o el pedido choca con main: otra punta, otra clave
GoRed(p) ==
  /\ st[p] # "merged" /\ pr[p] = "green" /\ reds[p] < MaxReds
  /\ pr' = [pr EXCEPT ![p] = "red"] /\ reds' = [reds EXCEPT ![p] = @ + 1]
  /\ UNCHANGED <<coord, gen, keeper, st, lap, sent, pending, delivered, known>>

\* la sesion que todavia lo mira lo arregla ella
SessionFixes(p) ==
  /\ st[p] = "working" /\ pr[p] = "red"
  /\ pr' = [pr EXCEPT ![p] = "green"]
  /\ UNCHANGED <<coord, gen, keeper, st, lap, sent, pending, delivered, known, reds>>

\* una vuelta del cuidador sobre un pedido empieza: lee lo que ya aviso
LapStart(p) ==
  /\ KeeperAlive /\ st[p] # "merged" /\ lap[p] = NoLap
  /\ IF Problem(p) THEN Unsaid(p, sent[p]) ELSE sent[p] # "no"
  /\ lap' = [lap EXCEPT ![p] = <<"read", sent[p]>>]
  /\ UNCHANGED <<coord, gen, keeper, st, pr, sent, pending, delivered, known, reds>>

\* la vuelta que mira un pedido sin novedad tambien corre: en ese rato puede caer un traspaso
LapStartQuiet(p) ==
  /\ KeeperAlive /\ st[p] = "working" /\ lap[p] = NoLap /\ Problem(p) /\ sent[p] # "no"
  /\ lap' = [lap EXCEPT ![p] = <<"read", sent[p]>>]
  /\ UNCHANGED <<coord, gen, keeper, st, pr, sent, pending, delivered, known, reds>>

\* mira el pedido y su traspaso: un aviso si le falta, y lo que ya no esta vigente se olvida
LapLook(p) ==
  /\ lap[p][1] = "read"
  /\ LET now == IF st[p] = "handed" THEN "handed" ELSE "plain" IN
     IF Problem(p) /\ Unsaid(p, lap[p][2])
       THEN pending' = [pending EXCEPT ![p] = now] /\ lap' = [lap EXCEPT ![p] = <<"looked", now>>]
       ELSE lap' = [lap EXCEPT ![p] = <<"looked", IF Problem(p) THEN @[2] ELSE "no">>] /\ UNCHANGED pending
  /\ UNCHANGED <<coord, gen, keeper, st, pr, sent, delivered, known, reds>>

\* y termina: escribe lo avisado y poda los entregados de lo que ya no esta vigente
LapEnd(p) ==
  /\ lap[p][1] = "looked"
  /\ lap' = [lap EXCEPT ![p] = NoLap] /\ sent' = [sent EXCEPT ![p] = lap[p][2]]
  /\ IF lap[p][2] = "no"
       THEN delivered' = [delivered EXCEPT ![p] = "no"] /\ known' = [known EXCEPT ![p] = 0]
       ELSE UNCHANGED <<delivered, known>>
  /\ UNCHANGED <<coord, gen, keeper, st, pr, pending, reds>>

\* el final de una vuelta entera: cuenta las vueltas sin coordinadora confirmada y viva; a la tercera, termina
KeeperLap ==
  /\ KeeperAlive /\ BetweenLaps
  /\ keeper' = IF coord = "alive" THEN 0 ELSE IF keeper = 2 THEN NoKeeper ELSE keeper + 1
  /\ UNCHANGED <<coord, gen, st, pr, lap, sent, pending, delivered, known, reds>>

\* el arnes se actualizo: antes de la vuelta siguiente el cuidador ve su codigo cambiado y termina
KeeperOldCode ==
  /\ KeeperAlive /\ BetweenLaps
  /\ keeper' = NoKeeper
  /\ UNCHANGED <<coord, gen, st, pr, lap, sent, pending, delivered, known, reds>>

\* el turno de la coordinadora: entrega el aviso de notices/ y lo guarda entre los entregados
Deliver(p) ==
  /\ coord = "alive" /\ pending[p] # "no"
  /\ pending' = [pending EXCEPT ![p] = "no"] /\ delivered' = [delivered EXCEPT ![p] = pending[p]]
  /\ known' = [known EXCEPT ![p] = IF pending[p] = "handed" THEN gen ELSE @]
  /\ UNCHANGED <<coord, gen, keeper, st, pr, lap, sent, reds>>

\* el mismo turno dice los entregados vigentes que esta coordinadora no oyo, con el cuidador vivo
DeliverAgain(p) ==
  /\ coord = "alive" /\ KeeperAlive /\ delivered[p] = "handed" /\ sent[p] # "no" /\ known[p] # gen
  /\ known' = [known EXCEPT ![p] = gen]
  /\ UNCHANGED <<coord, gen, keeper, st, pr, lap, sent, pending, delivered, reds>>

\* la coordinadora que sabe del problema abre una sesion que lo arregla (nueva punta: la clave cambia)
CoordFixes(p) ==
  /\ coord = "alive" /\ st[p] = "handed" /\ Problem(p) /\ known[p] = gen
  /\ pr' = [pr EXCEPT ![p] = "green"]
  /\ UNCHANGED <<coord, gen, keeper, st, lap, sent, pending, delivered, known, reds>>

\* "listo sin encolar": la linea sale de la foto, la ve cualquier coordinadora viva
Enqueue(p) ==
  /\ coord = "alive" /\ st[p] # "merged" /\ pr[p] = "green"
  /\ pr' = [pr EXCEPT ![p] = "queued"]
  /\ UNCHANGED <<coord, gen, keeper, st, lap, sent, pending, delivered, known, reds>>

\* otro pedido de la cola entra antes y este se cae (choque): la linea "se cayo de la cola" tambien sale de la foto
DropOut(p) ==
  /\ pr[p] = "queued" /\ st[p] # "merged" /\ \E o \in PRs \ {p} : st[o] = "merged"
  /\ pr' = [pr EXCEPT ![p] = "dropped"]
  /\ UNCHANGED <<coord, gen, keeper, st, lap, sent, pending, delivered, known, reds>>

\* la coordinadora viva ve la caida en la foto y la manda arreglar y volver a encolar
Requeue(p) ==
  /\ coord = "alive" /\ pr[p] = "dropped"
  /\ pr' = [pr EXCEPT ![p] = "green"]
  /\ UNCHANGED <<coord, gen, keeper, st, lap, sent, pending, delivered, known, reds>>

Merge(p) ==
  /\ pr[p] = "queued" /\ st[p] # "merged"
  /\ st' = [st EXCEPT ![p] = "merged"]
  /\ UNCHANGED <<coord, gen, keeper, pr, lap, sent, pending, delivered, known, reds>>

\* el relevo: la coordinadora se cierra o limpia su conversacion (otra identidad); lo que sabia se va con ella
Relevo ==
  /\ coord = "alive" /\ gen <= MaxRelevos
  /\ coord' = "gap"
  /\ UNCHANGED <<gen, keeper, st, pr, lap, sent, pending, delivered, known, reds>>

\* el duenio confirma la nueva
Designate ==
  /\ coord = "gap"
  /\ coord' = "alive" /\ gen' = gen + 1
  /\ UNCHANGED <<keeper, st, pr, lap, sent, pending, delivered, known, reds>>

\* la coordinadora ve "el cuidador no corre (y N traspasados que nadie mira): lanzalo"
LaunchKeeper ==
  /\ coord = "alive" /\ keeper = NoKeeper
  /\ keeper' = 0
  /\ UNCHANGED <<coord, gen, st, pr, lap, sent, pending, delivered, known, reds>>

Next ==
  \/ \E p \in PRs : HandOff(p) \/ GoRed(p) \/ SessionFixes(p) \/ LapStart(p) \/ LapStartQuiet(p) \/ LapLook(p) \/ LapEnd(p)
                    \/ Deliver(p) \/ DeliverAgain(p) \/ CoordFixes(p) \/ Enqueue(p) \/ DropOut(p) \/ Requeue(p) \/ Merge(p)
  \/ KeeperLap \/ KeeperOldCode \/ Relevo \/ Designate \/ LaunchKeeper

Spec == Init /\ [][Next]_vars

\* Cada actor hace lo suyo: el cuidador da vueltas, la coordinadora lee su turno y actua sobre lo que sabe, el duenio
\* termina confirmando una coordinadora nueva. Lo que no es justo: que un pedido se ponga en rojo o se caiga, que se
\* traspase y que el arnes se actualice.
FairSpec ==
  /\ Spec
  /\ WF_vars(KeeperLap) /\ WF_vars(Designate) /\ WF_vars(LaunchKeeper)
  /\ \A p \in PRs : SF_vars(LapStart(p)) /\ WF_vars(LapLook(p)) /\ WF_vars(LapEnd(p)) /\ WF_vars(Deliver(p)) /\ SF_vars(DeliverAgain(p))
                    /\ WF_vars(CoordFixes(p)) /\ WF_vars(SessionFixes(p))
                    /\ WF_vars(Requeue(p)) /\ WF_vars(Enqueue(p)) /\ WF_vars(Merge(p))

-----------------------------------------------------------------------------
\* Con una coordinadora viva, el problema vigente de un pedido traspasado lo sabe ella, o esta por saberlo
\* (el aviso espera en notices/ o entre los entregados, o el cuidador todavia no lo anoto)
CurrentKnows ==
  \A p \in PRs : (coord = "alive" /\ st[p] = "handed" /\ Problem(p) /\ sent[p] = "handed" /\ lap[p] = NoLap)
                   => (known[p] = gen \/ pending[p] = "handed" \/ delivered[p] = "handed")

\* Liveness: un pedido traspasado en rojo no queda en rojo para siempre
RedGetsFixed == \A p \in PRs : (st[p] = "handed" /\ pr[p] = "red") ~> (pr[p] # "red")

\* Liveness: un pedido que se cayo de la cola vuelve a ella
DroppedComesBack == \A p \in PRs : (pr[p] = "dropped") ~> (pr[p] # "dropped")
=============================================================================
