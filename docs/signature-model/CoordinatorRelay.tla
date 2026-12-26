--------------------------- MODULE CoordinatorRelay ---------------------------
(***************************************************************************)
(* El relevo de la coordinadora: la designacion y las firmas por           *)
(* delegacion.                                                             *)
(*                                                                         *)
(*   La designacion se lee del registro comun de las firmas                *)
(*   (critical-waivers.js, signature-log.js): ultima, confirmada y las que *)
(*   siguen en pie. Vigente es la confirmada o, sin ella, la ultima. Nadie *)
(*   anota que una sesion se cerro: cada lector mira si su proceso vive.   *)
(*   designate-relay por click, con el rol en el perfil, anota la          *)
(*   designacion y su confirmacion juntas: reemplaza a la confirmada sin   *)
(*   retirarla.                                                            *)
(*   Firma por delegacion (delegated-signing.js): la firma quien es la     *)
(*   vigente confirmada. La fila delegable (delegation-routing.js) lleva   *)
(*   el id de la coordinadora confirmada y viva al anotarse; owner-next    *)
(*   se la da solo a ella, y si ya no es ella o vencio el plazo, pasa al   *)
(*   duenio.                                                               *)
(*   La tarea con prioridad es de la designada de ahora (work-priority.js, *)
(*   T-1403): no tiene paso propio en el relevo.                           *)
(***************************************************************************)
EXTENDS Naturals, FiniteSets

CONSTANTS S,          \* las sesiones que pueden ser coordinadora
          Rows,       \* las firmas delegables que piden las sesiones
          MaxDesig    \* cuantas designaciones se anotan

None == "none"   \* ninguna sesion
NoD == <<>>      \* ninguna designacion

VARIABLES alive,   \* alive[s]: el proceso de la sesion vive
          ult,     \* la ultima designacion: <<sesion, n>> o NoD
          conf,    \* la confirmada: <<sesion, n>> o NoD
          enPie,   \* las designaciones sin retirar
          nd,      \* cuantas designaciones se anotaron
          row      \* row[r]: [st |-> "none"|"deleg"|"given"|"signed"|"owner", coord |-> sesion o None, by |-> sesion o None]

vars == <<alive, ult, conf, enPie, nd, row>>

Vig == IF conf # NoD THEN conf ELSE ult
SesOf(d) == IF d = NoD THEN None ELSE d[1]

\* la coordinadora confirmada y viva (coordinadoraViva / confirmedCoordinator)
CoordViva == IF conf # NoD /\ Vig = conf /\ alive[conf[1]] THEN conf[1] ELSE None
\* la designada viva, confirmada o no (designatedCoordinator): la que da turnos y abre tareas
Designada == IF Vig # NoD /\ alive[Vig[1]] THEN Vig[1] ELSE None
\* delegaSinVentana: quien firma es la vigente confirmada (no mira si vive)
PuedeFirmar(s) == conf # NoD /\ Vig = conf /\ conf[1] = s

Desigs == (S \X (1..MaxDesig)) \cup {NoD}

TypeOK ==
  /\ alive \in [S -> BOOLEAN] /\ ult \in Desigs /\ conf \in Desigs /\ enPie \subseteq (S \X (1..MaxDesig))
  /\ \A r \in Rows : row[r].st \in {"none", "deleg", "given", "signed", "owner"}

Init ==
  /\ alive = [s \in S |-> TRUE]
  /\ \E s0 \in S : /\ ult = <<s0, 1>> /\ conf = <<s0, 1>> /\ enPie = {<<s0, 1>>}
  /\ nd = 1
  /\ row = [r \in Rows |-> [st |-> "none", coord |-> None, by |-> None]]

\* designate-relay por click, con el rol en el perfil: designacion y confirmacion en el acto
DesignClick(s) ==
  /\ alive[s] /\ nd < MaxDesig
  /\ LET d == <<s, nd + 1>> IN
       /\ ult' = d /\ conf' = d /\ enPie' = enPie \cup {d} /\ nd' = nd + 1
  /\ UNCHANGED <<alive, row>>

\* withdraw-relay --session de una vigente cerrada, pedido por otra sesion viva (con click del duenio)
Withdraw(t) ==
  /\ Vig # NoD /\ Vig[1] = t /\ ~alive[t] /\ \E o \in S : alive[o]
  /\ enPie' = {d \in enPie : d[1] # t}
  /\ ult' = IF SesOf(ult) = t THEN NoD ELSE ult
  /\ conf' = IF SesOf(conf) = t THEN NoD ELSE conf
  /\ UNCHANGED <<alive, nd, row>>

\* la sesion se cierra (o limpia su conversacion: otra identidad). Nada se anota
Close(s) ==
  /\ alive[s] /\ alive' = [alive EXCEPT ![s] = FALSE]
  /\ UNCHANGED <<ult, conf, enPie, nd, row>>

\* una sesion pide una firma para si: con coordinadora confirmada y viva, la fila es delegable a ella
RowAsk(r) ==
  /\ row[r].st = "none"
  /\ row' = [row EXCEPT ![r] = IF CoordViva # None THEN [st |-> "deleg", coord |-> CoordViva, by |-> None]
                                                   ELSE [st |-> "owner", coord |-> None, by |-> None]]
  /\ UNCHANGED <<alive, ult, conf, enPie, nd>>

\* owner-next le da la fila a la coordinadora confirmada y viva, si es la de la fila y esta en plazo
RowGive(r) ==
  /\ row[r].st = "deleg" /\ row[r].coord = CoordViva
  /\ row' = [row EXCEPT ![r].st = "given"]
  /\ UNCHANGED <<alive, ult, conf, enPie, nd>>

\* la coordinadora corre el comando --for-session: el freno de SU sesion decide con delegaSinVentana
RowSign(r) ==
  /\ row[r].st = "given" /\ alive[row[r].coord] /\ PuedeFirmar(row[r].coord)
  /\ row' = [row EXCEPT ![r].st = "signed", ![r].by = row[r].coord]
  /\ UNCHANGED <<alive, ult, conf, enPie, nd>>

\* la fila pasa al duenio: otra coordinadora, ninguna, o vencio el plazo (10 min)
RowToOwner(r) ==
  /\ row[r].st \in {"deleg", "given"}
  /\ row' = [row EXCEPT ![r].st = "owner"]
  /\ UNCHANGED <<alive, ult, conf, enPie, nd>>

Next ==
  \/ \E s \in S : DesignClick(s) \/ Withdraw(s) \/ Close(s)
  \/ \E r \in Rows : RowAsk(r) \/ RowGive(r) \/ RowSign(r) \/ RowToOwner(r)

Spec == Init /\ [][Next]_vars

-----------------------------------------------------------------------------
\* Una firma delegada la hace la coordinadora a la que se le dio la fila, y lo es cuando firma
SignedByCurrent == \A r \in Rows : row[r].st = "signed" => row[r].by = row[r].coord

\* Nunca hay dos sesiones que firman por delegacion
OneSigner == Cardinality({s \in S : PuedeFirmar(s)}) <= 1

\* Lo que puede la coordinadora es de una sola sesion: la que firma es la que da turnos y abre tareas
SameCoordinator == \A s \in S : PuedeFirmar(s) /\ alive[s] => Designada = s
=============================================================================
