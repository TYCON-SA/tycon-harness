----------------------------- MODULE HeavyTurn ------------------------------
(***************************************************************************)
(* El turno de tarea pesada (scripts/tools/heavy-turn.js) en una maquina   *)
(* con coordinadora: las ejecuciones grandes de pruebas (portones) y un    *)
(* pase adversarial de una sesion.                                         *)
(*                                                                         *)
(*   take: dos lugares; el segundo, con la memoria en el piso o arriba.    *)
(*   Con coordinadora viva, quien recibio un "no" queda en la fila y toma  *)
(*   el turno solo con el "arranca" (grant). grant hace la misma pregunta  *)
(*   que take, con los "arranca" sin tomar contados, y no se adelanta a un *)
(*   pase ni a una con prioridad que van antes en la fila. El "arranca"    *)
(*   que freno la memoria vence sin sacar a la sesion de su lugar.         *)
(*   La fila es una sola (Queue): grant lee la misma con que owner-wait    *)
(*   elige a la primera.                                                   *)
(*   El pase va con la reserva: owner-wait se la da a la primera de la     *)
(*   fila con el turno libre del todo, y reserve se niega mientras corre   *)
(*   una ejecucion grande. Ninguna ejecucion grande va al lado de un pase. *)
(*                                                                         *)
(* En el hueco del relevo (la coordinadora designada se cerro) el turno se *)
(* toma igual, con sus lugares publicados, sin fila ni "arranca".          *)
(***************************************************************************)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS Gates,      \* los portones (ejecuciones grandes) de las sesiones
          MaxRelevos, \* cuantas veces se releva la coordinadora
          MaxPasses,  \* cuantas veces la sesion del pase lo pide
          LongPass,   \* TRUE: el pase puede durar mas que el tope contra lo colgado
          Loose,      \* TRUE: la coordinadora tambien da el turno a mano, en cualquier orden que grant y reserve dejan, y
                      \* una sesion puede dejar vencer un "arranca" que podia tomar
          First,      \* los portones con prioridad: van antes en la fila, aunque hayan llegado despues
          Away        \* TRUE: la sesion del pase puede seguir con otra cosa despues de anotarse, y no volver a pedirlo

P == "p"   \* la sesion que espera su pase

VARIABLES runs,     \* los portones que corren, cada uno con su lugar publicado (suite-turn*.json)
          q,        \* la fila (suite-waits/), en orden de llegada
          granted,  \* los "arranca" vigentes sin tomar
          blocked,  \* de esos, los que la memoria no dejo tomar (memoryBlocked)
          pass,     \* idle | waiting | away (se anoto y siguio trabajando en otra cosa) | running
          long,     \* el pase en vuelo ya paso el tope
          rsv,      \* la reserva: none | inforce | lapsed (vencida sin soltar)
          mem,      \* la memoria libre: ok (en el piso o arriba) | low
          coord,    \* alive | gap (relevo: la vieja se cerro y la nueva no esta designada)
          relevos, passes

vars == <<runs, q, granted, blocked, pass, long, rsv, mem, coord, relevos, passes>>

InQ(w) == \E i \in 1..Len(q) : q[i] = w
Drop(s, w) == SelectSeq(s, LAMBDA x : x # w)

\* lo que frena a un porton por el pase: su marcador, su reserva lanzada o su lugar del relevo, hasta el tope
PassBlocks == pass = "running" /\ ~long

\* la pregunta de take y de grant (fits): `n` lugares ocupados
Fits(n) == n < 2 /\ (n = 1 => mem = "ok")
Open == ~PassBlocks /\ rsv # "inforce"

\* la fila con que se da el turno (giveQueue, en coordination.js): las de prioridad y despues por hora de llegada, sin la
\* que siguio trabajando
Queue ==
  LET w == SelectSeq(q, LAMBDA x : ~(x = P /\ pass = "away"))
  IN SelectSeq(w, LAMBDA x : x \in First) \o SelectSeq(w, LAMBDA x : x \notin First)

\* owner-wait da el turno a la primera
IsHead(w) == Queue # << >> /\ Head(Queue) = w

\* turnAhead: lo que grant no se saltea, un pase o una con prioridad que va antes que `g` en esa misma fila
Behind(g) == \E i, j \in 1..Len(Queue) : i < j /\ Queue[j] = g /\ Queue[i] \in First \cup {P}

TypeOK ==
  /\ runs \subseteq Gates /\ granted \subseteq Gates /\ blocked \subseteq granted
  /\ pass \in {"idle", "waiting", "away", "running"} /\ long \in BOOLEAN
  /\ rsv \in {"none", "inforce", "lapsed"} /\ mem \in {"ok", "low"} /\ coord \in {"alive", "gap"}

Init ==
  /\ runs = {} /\ q = << >> /\ granted = {} /\ blocked = {}
  /\ pass = "idle" /\ long = FALSE /\ rsv = "none" /\ mem \in {"ok", "low"} /\ coord = "alive"
  /\ relevos = 0 /\ passes = 0

\* take que da un lugar. Con coordinadora: con el "arranca", o sin nadie en la fila. En el hueco no hay fila, y no se
\* adelanta a un "arranca" ajeno vigente; tampoco gasta el propio ni borra su espera (eso lo hace GateEnd)
GateTake(g) ==
  /\ g \notin runs /\ Open /\ Fits(Cardinality(runs))
  /\ g \in granted \/ (granted = {} /\ (coord = "gap" \/ q = << >>))
  /\ runs' = runs \cup {g}
  /\ IF coord = "alive"
       THEN granted' = granted \ {g} /\ blocked' = blocked \ {g} /\ q' = Drop(q, g)
       ELSE UNCHANGED <<granted, blocked, q>>
  /\ UNCHANGED <<pass, long, rsv, mem, coord, relevos, passes>>

\* take que dice "no": anota en la fila a quien no estaba, y marca el "arranca" que la memoria no dejo tomar
GateRefused(g) ==
  /\ g \notin runs /\ coord = "alive"
  /\ \/ /\ ~InQ(g) /\ g \notin granted
        /\ ~(Open /\ Fits(Cardinality(runs)) /\ granted = {} /\ q = << >>)
        /\ q' = Append(q, g) /\ UNCHANGED blocked
     \/ /\ g \in granted \ blocked /\ Open /\ Cardinality(runs) = 1 /\ mem = "low"
        /\ blocked' = blocked \cup {g} /\ UNCHANGED q
  /\ UNCHANGED <<runs, granted, pass, long, rsv, mem, coord, relevos, passes>>

GateEnd(g) ==
  /\ g \in runs
  /\ runs' = runs \ {g} /\ q' = Drop(q, g)
  /\ UNCHANGED <<granted, blocked, pass, long, rsv, mem, coord, relevos, passes>>

\* lo que grant deja dar: no con un pase o una con prioridad antes en la fila, y con lugar contando lo que corre y los
\* "arranca" sin tomar
CanGrant(g) ==
  /\ coord = "alive" /\ InQ(g) /\ g \notin granted /\ g \notin runs
  /\ Open /\ ~Behind(g) /\ Fits(Cardinality(runs) + Cardinality(granted))

DoGrant(g) ==
  /\ granted' = granted \cup {g}
  /\ UNCHANGED <<runs, q, blocked, pass, long, rsv, mem, coord, relevos, passes>>

\* owner-wait: sin "arranca" vigente ni reserva escrita, el lugar libre va a la primera de la fila
AutoGrant(g) == CanGrant(g) /\ granted = {} /\ rsv = "none" /\ IsHead(g) /\ DoGrant(g)
HandGrant(g) == Loose /\ CanGrant(g) /\ DoGrant(g)

\* el "arranca" vence a los 10 min sin tomarse. El que freno la memoria deja a la sesion en su lugar de la fila; los
\* demas la sacan hasta anotarse de nuevo. Una sesion que puede tomarlo lo toma antes, salvo con Loose
GrantLapse(g) ==
  /\ g \in granted
  /\ Loose \/ g \in blocked \/ g \in runs \/ ~Open \/ Cardinality(runs) >= 2
  /\ granted' = granted \ {g} /\ blocked' = blocked \ {g}
  /\ q' = IF g \in blocked THEN q ELSE Drop(q, g)
  /\ UNCHANGED <<runs, pass, long, rsv, mem, coord, relevos, passes>>

\* la sesion pide su pase: con coordinadora, el freno del pase la anota en la fila. En el hueco arranca y publica su
\* lugar si no corre ninguna ejecucion grande; si corre una, espera
PassAsk ==
  /\ pass = "idle" /\ passes < MaxPasses /\ passes' = passes + 1
  /\ IF coord = "alive"
       THEN pass' = "waiting" /\ q' = (IF InQ(P) THEN q ELSE Append(q, P))
       ELSE pass' = (IF runs = {} THEN "running" ELSE "waiting") /\ UNCHANGED q
  /\ UNCHANGED <<runs, granted, blocked, long, rsv, mem, coord, relevos>>

\* la sesion vuelve a lanzar el pase sin reserva vigente: el freno la anota de nuevo
PassRetry ==
  /\ coord = "alive" /\ pass = "waiting" /\ ~InQ(P) /\ rsv # "inforce"
  /\ q' = Append(q, P)
  /\ UNCHANGED <<runs, granted, blocked, pass, long, rsv, mem, coord, relevos, passes>>

\* la sesion anotada para su pase sigue con otra cosa: la fila la saltea. Si vuelve a pedirlo, vuelve a su lugar; nada la
\* obliga
PassLeaves ==
  /\ Away /\ pass = "waiting" /\ InQ(P) /\ pass' = "away"
  /\ UNCHANGED <<runs, q, granted, blocked, long, rsv, mem, coord, relevos, passes>>
PassBack ==
  /\ pass = "away" /\ pass' = "waiting"
  /\ UNCHANGED <<runs, q, granted, blocked, long, rsv, mem, coord, relevos, passes>>

\* reserve para el pase: se niega con una ejecucion grande corriendo, con otra reserva escrita o si no es la primera.
\* No mira si la sesion sigue esperando: una espera que quedo del relevo tambien recibe la reserva
CanReserve == coord = "alive" /\ IsHead(P) /\ runs = {} /\ rsv = "none" /\ pass # "running"
DoReserve ==
  /\ rsv' = "inforce" /\ q' = Drop(q, P)
  /\ UNCHANGED <<runs, granted, blocked, pass, long, mem, coord, relevos, passes>>

\* owner-wait: con el turno libre del todo
AutoReserve == CanReserve /\ granted = {} /\ DoReserve
HandReserve == Loose /\ CanReserve /\ DoReserve

\* la coordinadora pisa una reserva vencida sin soltar (--replace, despues de preguntar)
ReplaceLapsed ==
  /\ coord = "alive" /\ rsv = "lapsed" /\ pass # "running"
  /\ rsv' = "none"
  /\ UNCHANGED <<runs, q, granted, blocked, pass, long, mem, coord, relevos, passes>>

\* el freno del pase lo deja pasar: con su reserva, o en el hueco del relevo; nunca con una ejecucion grande corriendo
PassLaunch ==
  /\ pass = "waiting" /\ runs = {} /\ (rsv = "inforce" \/ coord = "gap")
  /\ pass' = "running"
  /\ UNCHANGED <<runs, q, granted, blocked, long, rsv, mem, coord, relevos, passes>>

PassEnd ==
  /\ pass = "running"
  /\ pass' = "idle" /\ long' = FALSE
  /\ UNCHANGED <<runs, q, granted, blocked, rsv, mem, coord, relevos, passes>>

\* la sesion del pase suelta la reserva al terminar (release --reserve)
ReleaseReserve ==
  /\ rsv = "inforce" /\ pass = "idle"
  /\ rsv' = "none"
  /\ UNCHANGED <<runs, q, granted, blocked, pass, long, mem, coord, relevos, passes>>

\* la reserva vence sin soltarse. La del pase lanzado vale hasta el tope; la que nadie lanza, 90 min. La sesion que
\* espera su pase lo lanza al rato de tener la reserva
ReserveLapse ==
  /\ rsv = "inforce" /\ (pass = "idle" \/ long)
  /\ rsv' = "lapsed"
  /\ UNCHANGED <<runs, q, granted, blocked, pass, long, mem, coord, relevos, passes>>

\* el pase pasa el tope: deja de frenar
PassAges ==
  /\ LongPass /\ pass = "running" /\ ~long /\ long' = TRUE
  /\ UNCHANGED <<runs, q, granted, blocked, pass, rsv, mem, coord, relevos, passes>>

\* el relevo: la coordinadora se cierra antes de que la nueva quede designada y viva
Relevo ==
  /\ coord = "alive" /\ relevos < MaxRelevos
  /\ coord' = "gap" /\ relevos' = relevos + 1
  /\ UNCHANGED <<runs, q, granted, blocked, pass, long, rsv, mem, passes>>

Designate ==
  /\ coord = "gap" /\ coord' = "alive"
  /\ UNCHANGED <<runs, q, granted, blocked, pass, long, rsv, mem, relevos, passes>>

MemMoves ==
  /\ mem' = IF mem = "ok" THEN "low" ELSE "ok"
  /\ UNCHANGED <<runs, q, granted, blocked, pass, long, rsv, coord, relevos, passes>>

Next ==
  \/ \E g \in Gates : GateTake(g) \/ GateRefused(g) \/ GateEnd(g) \/ AutoGrant(g) \/ HandGrant(g) \/ GrantLapse(g)
  \/ PassAsk \/ PassRetry \/ PassLeaves \/ PassBack \/ AutoReserve \/ HandReserve \/ ReplaceLapsed \/ PassLaunch \/ PassEnd
  \/ ReleaseReserve \/ ReserveLapse \/ PassAges \/ Relevo \/ Designate \/ MemMoves

Spec == Init /\ [][Next]_vars

\* Todos terminan lo que corren; owner-wait mira cada 2 segundos, asi que un lugar que se libera una y otra vez termina
\* dado (justicia fuerte); la nueva coordinadora llega. Una sesion toma el turno si lo puede tomar todo el rato: con la
\* memoria que sube y baja puede errarle siempre. La que quedo afuera de la fila vuelve a pedir, salvo una con prioridad,
\* que puede haber terminado lo suyo. Lo que la coordinadora hace a mano no es justo: puede no pasar.
FairSpec ==
  /\ Spec
  /\ \A g \in Gates : WF_vars(GateTake(g)) /\ WF_vars(GateTake(g) \/ (GateRefused(g) /\ (g \in First => InQ(g)))) /\ WF_vars(GateEnd(g))
                      /\ SF_vars(AutoGrant(g)) /\ WF_vars(GrantLapse(g))
  /\ WF_vars(PassRetry) /\ SF_vars(AutoReserve) /\ WF_vars(ReplaceLapsed) /\ WF_vars(PassLaunch) /\ WF_vars(PassEnd)
  /\ WF_vars(ReleaseReserve) /\ WF_vars(Designate)

-----------------------------------------------------------------------------
\* Nunca corren mas de dos ejecuciones grandes
AtMostTwo == Cardinality(runs) <= 2

\* Ninguna ejecucion grande al lado de un pase
NoRunBesidePass == pass = "running" => runs = {}

\* Con el turno libre del todo y alguien en la fila, owner-wait puede darselo a la primera: grant y reserve no se lo niegan
FreeTurnIsGiven ==
  (coord = "alive" /\ runs = {} /\ granted = {} /\ rsv = "none" /\ pass # "running" /\ Queue # << >>)
    => (CanReserve \/ \E g \in Gates : IsHead(g) /\ CanGrant(g))

\* Liveness (con FairSpec): ningun pedido de turno espera para siempre
PassGetsTurn == (pass = "waiting") ~> (pass = "running")
GatesGetTurn == \A g \in Gates : InQ(g) ~> (g \in runs)

\* Lo mismo con prioridades: las demas esperan mientras las de prioridad sigan pidiendo, y no mas que eso
FirstStops == <>[](\A g \in First : ~InQ(g) /\ g \notin runs)
PassAfterFirst == FirstStops => PassGetsTurn
GatesAfterFirst == FirstStops => \A g \in Gates \ First : InQ(g) ~> (g \in runs)
=============================================================================
