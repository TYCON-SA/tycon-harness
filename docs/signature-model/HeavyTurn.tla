------------------------------ MODULE HeavyTurn ------------------------------
(***************************************************************************)
(* El turno de tarea pesada (scripts/tools/heavy-turn.js) en una maquina   *)
(* con coordinadora: las ejecuciones grandes de pruebas (portones) y un    *)
(* pase adversarial de una sesion.                                         *)
(*                                                                         *)
(*   take: dos lugares; el segundo, con la memoria en el piso o arriba.    *)
(*   Con coordinadora viva, quien recibio un "no" queda en la fila y toma  *)
(*   el turno solo con el "arranca" (grant). El pase va con la reserva:    *)
(*   owner-wait se la da a la primera de la fila solo con el turno libre   *)
(*   del todo, y reserve se niega mientras corre una ejecucion grande.     *)
(*   Ninguna ejecucion grande va al lado de un pase.                       *)
(*                                                                         *)
(* Sin coordinadora designada y viva, take no toma nada y todo corre como  *)
(* siempre: es el hueco del relevo de la coordinadora.                     *)
(***************************************************************************)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS Gates,      \* los portones (ejecuciones grandes) de las sesiones
          MaxRelevos, \* cuantas veces se releva la coordinadora
          MaxPasses,  \* cuantas veces la sesion del pase lo pide
          AgilePass,  \* TRUE: el pase no deja marcador (lo frena solo la reserva lanzada)
          GrantInOrder, \* TRUE: el "arranca" se da solo a la primera de la fila (hoy grant no lo mira)
          LongPass,   \* TRUE: el pase puede durar mas que los topes (1 h el marcador, 90 min la reserva)
          RelayTakes  \* TRUE: el arreglo de T-1348 (#2931); en el hueco del relevo el turno se toma igual, sin fila

P == "p"   \* la sesion que espera su pase

VARIABLES runs,     \* los portones que corren
          tracked,  \* los que corren con su lugar publicado (suite-turn*.json): los que cuentan las puertas
          q,        \* la fila (suite-waits/), en orden de llegada
          granted,  \* los "arranca" vigentes
          pass,     \* idle | waiting | running
          long,     \* el pase en vuelo ya paso los topes
          rsv,      \* la reserva: none | inforce | lapsed (vencida sin soltar)
          mem,      \* la memoria libre: ok (en el piso o arriba) | low
          coord,    \* alive | gap (relevo: la vieja se cerro y la nueva no esta designada)
          relevos, passes

vars == <<runs, tracked, q, granted, pass, long, rsv, mem, coord, relevos, passes>>

InQ(w) == \E i \in 1..Len(q) : q[i] = w
Drop(s, w) == SelectSeq(s, LAMBDA x : x # w)
N == Cardinality(tracked)

\* lo que frena a un porton por el pase: el marcador del pase (menos de una hora) o la reserva lanzada (pase agil)
PassBlocks == pass = "running" /\ ~long /\ (~AgilePass \/ rsv = "inforce")

TypeOK ==
  /\ runs \subseteq Gates /\ tracked \subseteq runs /\ granted \subseteq Gates
  /\ pass \in {"idle", "waiting", "running"} /\ long \in BOOLEAN
  /\ rsv \in {"none", "inforce", "lapsed"} /\ mem \in {"ok", "low"} /\ coord \in {"alive", "gap"}

Init ==
  /\ runs = {} /\ tracked = {} /\ q = << >> /\ granted = {}
  /\ pass = "idle" /\ long = FALSE /\ rsv = "none" /\ mem \in {"ok", "low"} /\ coord = "alive"
  /\ relevos = 0 /\ passes = 0

\* take de un portón
GateTry(g) ==
  /\ g \notin runs
  /\ IF coord = "gap"
       THEN IF RelayTakes
              THEN \* con el arreglo: toma y publica su lugar, sin fila ni "arranca"; un "no" no la anota
                   /\ ~PassBlocks /\ rsv # "inforce" /\ N < 2 /\ (N = 1 => mem = "ok")
                   /\ runs' = runs \cup {g} /\ tracked' = tracked \cup {g}
                   /\ granted' = granted \ {g} /\ q' = Drop(q, g)
              ELSE \* sin coordinadora designada y viva: corre sin turno y sin publicar lugar
                   /\ runs' = runs \cup {g}
                   /\ UNCHANGED <<tracked, q, granted>>
       ELSE LET waited == InQ(g)
                ok == /\ ~PassBlocks /\ rsv # "inforce" /\ N < 2 /\ (N = 1 => mem = "ok")
                      /\ (g \in granted \/ (~waited /\ q = << >>))
            IN IF ok
                 THEN /\ runs' = runs \cup {g} /\ tracked' = tracked \cup {g}
                      /\ granted' = granted \ {g} /\ q' = Drop(q, g)
                 ELSE /\ ~waited /\ q' = Append(q, g)   \* el "no" lo anota en la fila
                      /\ UNCHANGED <<runs, tracked, granted>>
  /\ UNCHANGED <<pass, long, rsv, mem, coord, relevos, passes>>

GateEnd(g) ==
  /\ g \in runs
  /\ runs' = runs \ {g} /\ tracked' = tracked \ {g}
  /\ UNCHANGED <<q, granted, pass, long, rsv, mem, coord, relevos, passes>>

\* el "arranca" de la coordinadora a un portón de la fila. grant no mira cuantas corren (eso lo mira take) ni el
\* orden de la fila: solo la sesion con prioridad de un modo, que aca no hay.
Grant(g) ==
  /\ coord = "alive" /\ InQ(g) /\ g \notin granted /\ g \notin runs
  /\ GrantInOrder => Head(q) = g
  /\ ~PassBlocks /\ rsv # "inforce"
  /\ granted' = granted \cup {g}
  /\ UNCHANGED <<runs, tracked, q, pass, long, rsv, mem, coord, relevos, passes>>

\* el "arranca" vence a los 10 min sin tomarse: la sesion sale de la fila hasta anotarse de nuevo
GrantLapse(g) ==
  /\ g \in granted /\ g \notin runs
  /\ granted' = granted \ {g} /\ q' = Drop(q, g)
  /\ UNCHANGED <<runs, tracked, pass, long, rsv, mem, coord, relevos, passes>>

\* la sesion pide su pase: con coordinadora, el freno del pase la anota en la fila; sin ella, corre sin turno
PassAsk ==
  /\ pass = "idle" /\ passes < MaxPasses /\ passes' = passes + 1
  /\ IF coord = "alive"
       THEN /\ pass' = "waiting" /\ q' = Append(q, P)
       ELSE IF RelayTakes
              THEN \* con el arreglo: el pase no va al lado de una ejecucion grande; espera que termine
                   /\ pass' = (IF runs = {} THEN "running" ELSE "waiting") /\ UNCHANGED q
              ELSE /\ pass' = "running" /\ UNCHANGED q
  /\ UNCHANGED <<runs, tracked, granted, long, rsv, mem, coord, relevos>>

\* owner-wait (giveTurn): con el turno libre del todo y el pase primero en la fila, la reserva para el pase.
\* reserve se niega si corre una ejecucion grande (de las que cuenta) o hay una reserva escrita de otra sesion viva.
GiveTurn ==
  /\ coord = "alive" /\ Len(q) > 0 /\ Head(q) = P
  /\ N = 0 /\ pass = "waiting" /\ rsv = "none"
  /\ rsv' = "inforce" /\ q' = Tail(q)
  /\ UNCHANGED <<runs, tracked, granted, pass, long, mem, coord, relevos, passes>>

\* la coordinadora pisa una reserva vencida sin soltar (--replace, despues de preguntar)
ReplaceLapsed ==
  /\ coord = "alive" /\ rsv = "lapsed" /\ pass # "running"
  /\ rsv' = "none"
  /\ UNCHANGED <<runs, tracked, q, granted, pass, long, mem, coord, relevos, passes>>

\* la sesion vuelve a lanzar el pase sin reserva vigente (vencio antes de lanzarlo): el freno la anota de nuevo
PassRetry ==
  /\ coord = "alive" /\ pass = "waiting" /\ ~InQ(P) /\ rsv # "inforce"
  /\ q' = Append(q, P)
  /\ UNCHANGED <<runs, tracked, granted, pass, long, rsv, mem, coord, relevos, passes>>

\* el freno del pase lo deja pasar con su reserva, sin una ejecucion grande ajena que cuente
PassLaunch ==
  /\ pass = "waiting" /\ rsv = "inforce" /\ N = 0
  /\ pass' = "running"
  /\ UNCHANGED <<runs, tracked, q, granted, long, rsv, mem, coord, relevos, passes>>

\* con el arreglo, en el hueco: el pase que esperaba arranca cuando no corre ninguna ejecucion grande
PassRelayLaunch ==
  /\ RelayTakes /\ coord = "gap" /\ pass = "waiting" /\ runs = {}
  /\ pass' = "running"
  /\ UNCHANGED <<runs, tracked, q, granted, long, rsv, mem, coord, relevos, passes>>

PassEnd ==
  /\ pass = "running"
  /\ pass' = "idle" /\ long' = FALSE
  /\ UNCHANGED <<runs, tracked, q, granted, rsv, mem, coord, relevos, passes>>

\* la sesion del pase suelta la reserva al terminar (release --reserve)
ReleaseReserve ==
  /\ rsv = "inforce" /\ pass = "idle"
  /\ rsv' = "none"
  /\ UNCHANGED <<runs, tracked, q, granted, pass, long, mem, coord, relevos, passes>>

\* la reserva vence sin soltarse: 90 min, o 10 con sus sesiones cerradas. Con el pase corriendo, solo si dura de mas
ReserveLapse ==
  \* la sesion del pase lanza al rato de tener la reserva: vence sin lanzar solo si la sesion ya no pide el pase
  /\ rsv = "inforce" /\ (pass = "idle" \/ (LongPass /\ long))
  /\ rsv' = "lapsed"
  /\ UNCHANGED <<runs, tracked, q, granted, pass, long, mem, coord, relevos, passes>>

\* el pase pasa los topes: su marcador deja de frenar a la hora
PassAges ==
  /\ LongPass /\ pass = "running" /\ ~long /\ long' = TRUE
  /\ UNCHANGED <<runs, tracked, q, granted, pass, rsv, mem, coord, relevos, passes>>

\* el relevo: la coordinadora se cierra antes de que la nueva quede designada y viva
Relevo ==
  /\ coord = "alive" /\ relevos < MaxRelevos
  /\ coord' = "gap" /\ relevos' = relevos + 1
  /\ UNCHANGED <<runs, tracked, q, granted, pass, long, rsv, mem, passes>>

Designate ==
  /\ coord = "gap" /\ coord' = "alive"
  /\ UNCHANGED <<runs, tracked, q, granted, pass, long, rsv, mem, relevos, passes>>

MemMoves ==
  /\ mem' = IF mem = "ok" THEN "low" ELSE "ok"
  /\ UNCHANGED <<runs, tracked, q, granted, pass, long, rsv, coord, relevos, passes>>

Next ==
  \/ \E g \in Gates : GateTry(g) \/ GateEnd(g) \/ Grant(g) \/ GrantLapse(g)
  \/ PassAsk \/ PassRelayLaunch \/ PassRetry \/ GiveTurn \/ ReplaceLapsed \/ PassLaunch \/ PassEnd \/ ReleaseReserve \/ ReserveLapse \/ PassAges
  \/ Relevo \/ Designate \/ MemMoves

Spec == Init /\ [][Next]_vars

\* Todos terminan lo que corren y vuelven a pedir; la coordinadora da el "arranca" a cada una de la fila y la reserva
\* cuando owner-wait se la propone; la nueva coordinadora llega. Una sesion que puede tomar el turno lo intenta antes de
\* que su "arranca" venza (justicia fuerte: si se habilita una y otra vez, pasa). Lo que no es justo: el orden en que la
\* coordinadora da los "arranca".
FairSpec ==
  /\ Spec
  /\ \A g \in Gates : SF_vars(GateTry(g)) /\ WF_vars(GateEnd(g)) /\ WF_vars(Grant(g)) /\ WF_vars(GrantLapse(g))
  /\ WF_vars(PassRetry) /\ WF_vars(GiveTurn) /\ WF_vars(ReplaceLapsed) /\ WF_vars(PassLaunch) /\ WF_vars(PassEnd)
  /\ WF_vars(ReleaseReserve) /\ WF_vars(Designate)

-----------------------------------------------------------------------------
\* Nunca corren mas de dos ejecuciones grandes
AtMostTwo == Cardinality(runs) <= 2

\* Ninguna ejecucion grande al lado de un pase
NoRunBesidePass == pass = "running" => runs = {}

\* Liveness (con FairSpec): ningun pedido de turno espera para siempre
PassGetsTurn == (pass = "waiting") ~> (pass = "running")
GatesGetTurn == \A g \in Gates : InQ(g) ~> (g \in runs)
=============================================================================
