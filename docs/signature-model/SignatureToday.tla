---------------------------- MODULE SignatureToday ----------------------------
(***************************************************************************)
(* La firma de hoy (owner-window.js + owner-approvals.js), para UN pedido  *)
(* de firma de UNA sesion. La sesion tiene dos manos con el mismo id: el   *)
(* agente de la pestana ("main") y un agente de fondo ("bg").              *)
(*                                                                         *)
(*   el freno niega -> cuadro -> click (el gancho lo anota, "libre")       *)
(*   -> la sesion repite el comando -> el freno vence lo viejo, gasta el    *)
(*   click ("usada") y escribe el pedido -> el guion consume el pedido y   *)
(*   escribe la constancia ("aplicada").                                    *)
(*                                                                         *)
(* ver: la huella de lo que se pide. Sube cuando cambia lo pedido entre el *)
(* cuadro y el click (la lista, el plan, el comando): el click viejo ya no *)
(* coincide con la pregunta nueva.                                          *)
(***************************************************************************)
EXTENDS Naturals, FiniteSets

CONSTANTS NClicks,   \* cuantos clicks puede dar el dueno en la corrida
          MaxVer,    \* cuantas veces puede cambiar lo pedido
          NoRunHook, \* TRUE: el comando firmado puede salir 126/127 y corre devolverSiNoCorrio
          OtherBrake \* TRUE: otro freno puede negar el comando despues de que este escribio el pedido

Ids   == 1..NClicks
Hands == {"main", "bg"}
NoPedido == [st |-> "none", a |-> 0, recien |-> FALSE]

VARIABLES ver,      \* la huella vigente de lo pedido
          shown,    \* la huella de la pregunta que se mostro (0: ninguna)
          appr,     \* los clicks: st none|libre|usada|aplicada, v la huella, ret si ya se devolvio una vez
          pedido,   \* el registro de la ventana: vigente con el click que gasto
          nc,       \* el gancho de "no corrio" (exit 126/127) entre su marca y su rename: el id, o 0
          applied,  \* cuantas constancias se escribieron
          alive,    \* la sesion sigue viva
          owner     \* el dueno esta o no

vars == <<ver, shown, appr, pedido, nc, applied, alive, owner>>

TypeOK ==
  /\ ver \in 1..MaxVer /\ shown \in 0..MaxVer
  /\ appr \in [Ids -> [st : {"none", "libre", "usada", "aplicada"}, v : 0..MaxVer, ret : BOOLEAN]]
  /\ pedido \in [st : {"none", "vigente"}, a : 0..NClicks, recien : BOOLEAN]
  /\ nc \in 0..NClicks /\ applied \in 0..NClicks
  /\ alive \in BOOLEAN /\ owner \in {"presente", "ausente"}

Init ==
  /\ ver = 1 /\ shown = 0
  /\ appr = [i \in Ids |-> [st |-> "none", v |-> 0, ret |-> FALSE]]
  /\ pedido = NoPedido /\ nc = 0 /\ applied = 0
  /\ alive = TRUE /\ owner \in {"presente", "ausente"}

\* devolverLaAprobacion: una sola vez por click (la marca devueltas/<id> con wx); la segunda vez queda gastado
Devolver(ap, k) ==
  IF ap[k].ret THEN ap ELSE [ap EXCEPT ![k] = [@ EXCEPT !.st = "libre", !.ret = TRUE]]

\* vencerPedidos: lo que hace el freno con el pedido vigente ante cualquier comando de la sesion.
\* Un comando de un agente de fondo no vence el pedido recien escrito (PEDIDO_RECIEN_ESCRITO_MS).
Vence(h) == pedido.st = "vigente" /\ ~(h = "bg" /\ pedido.recien)

\* El freno niega el comando y arma el cuadro con la huella vigente
Deny ==
  /\ alive /\ applied = 0
  /\ shown' = ver
  /\ UNCHANGED <<ver, appr, pedido, nc, applied, alive, owner>>

\* El dueno contesta "Si, aprobar" a la pregunta que se mostro (aunque ya no sea la vigente)
Click(i) ==
  /\ owner = "presente" /\ shown > 0
  /\ appr[i].st = "none"
  /\ appr' = [appr EXCEPT ![i] = [st |-> "libre", v |-> shown, ret |-> FALSE]]
  /\ UNCHANGED <<ver, shown, pedido, nc, applied, alive, owner>>

\* Cambia lo pedido (la lista, el plan, el comando) despues de mostrar el cuadro
ChangeWorld ==
  /\ ver < MaxVer /\ ver' = ver + 1
  /\ UNCHANGED <<shown, appr, pedido, nc, applied, alive, owner>>

\* Una mano repite el comando firmado: el freno vence lo viejo y, con un click libre de la huella vigente,
\* lo gasta y escribe el pedido. Si el pedido viejo sigue (de fondo, recien escrito), escribirRegistro lo
\* renombra a vencido SIN devolver su click.
Repeat(h) ==
  /\ alive /\ applied = 0
  \* la pestana repite con su pedido aun vigente solo si su comando anterior no corrio: lo nego otro freno
  /\ (h = "main" /\ pedido.st = "vigente") => OtherBrake
  \* la pestana es secuencial: su comando siguiente llega despues de que termino su gancho de "no corrio"
  /\ h = "main" => nc = 0
  /\ LET a1 == IF Vence(h) THEN Devolver(appr, pedido.a) ELSE appr
     IN \E i \in Ids :
          /\ a1[i].st = "libre" /\ a1[i].v = ver
          /\ appr' = [a1 EXCEPT ![i].st = "usada"]
          /\ pedido' = [st |-> "vigente", a |-> i, recien |-> TRUE]
  /\ UNCHANGED <<ver, shown, nc, applied, alive, owner>>

\* Otro comando cualquiera de una mano pasa por el freno: vence el pedido (y devuelve su click una vez)
OtherCommand(h) ==
  /\ Vence(h)
  /\ h = "main" => nc = 0
  /\ pedido' = NoPedido
  /\ appr' = Devolver(appr, pedido.a)
  /\ UNCHANGED <<ver, shown, nc, applied, alive, owner>>

\* Pasa el minuto: el pedido deja de ser recien escrito
Age ==
  /\ pedido.recien
  /\ pedido' = [pedido EXCEPT !.recien = FALSE]
  /\ UNCHANGED <<ver, shown, appr, nc, applied, alive, owner>>

\* El guion de la firma consume el pedido (rename atomico) y escribe la constancia
Script ==
  /\ pedido.st = "vigente" /\ alive /\ nc = 0
  /\ applied' = applied + 1
  /\ appr' = [appr EXCEPT ![pedido.a].st = "aplicada"]
  /\ pedido' = NoPedido
  /\ UNCHANGED <<ver, shown, nc, alive, owner>>

\* devolverSiNoCorrio, en dos pasos como el codigo: primero la marca devueltas/<id> (wx), despues el rename
NoRunMark ==
  /\ NoRunHook
  /\ pedido.st = "vigente" /\ nc = 0 /\ ~appr[pedido.a].ret
  /\ appr' = [appr EXCEPT ![pedido.a].ret = TRUE]
  /\ nc' = pedido.a
  /\ UNCHANGED <<ver, shown, pedido, applied, alive, owner>>

NoRunRename ==
  /\ nc > 0 /\ nc' = 0
  /\ IF pedido.st = "vigente" /\ pedido.a = nc
       THEN /\ pedido' = NoPedido
            /\ appr' = [appr EXCEPT ![nc].st = "libre"]
       ELSE UNCHANGED <<pedido, appr>>
  /\ UNCHANGED <<ver, shown, applied, alive, owner>>

\* La sesion se cierra a mitad de paso
Close ==
  /\ alive /\ alive' = FALSE
  /\ UNCHANGED <<ver, shown, appr, pedido, nc, applied, owner>>

OwnerMoves ==
  /\ owner' = IF owner = "presente" THEN "ausente" ELSE "presente"
  /\ UNCHANGED <<ver, shown, appr, pedido, nc, applied, alive>>

Next ==
  \/ Deny \/ \E i \in Ids : Click(i) \/ ChangeWorld
  \/ \E h \in Hands : Repeat(h) \/ OtherCommand(h)
  \/ Age \/ Script \/ NoRunMark \/ NoRunRename \/ Close \/ OwnerMoves

Spec == Init /\ [][Next]_vars

-----------------------------------------------------------------------------
(* Las propiedades. Cada una se corre sola (un .cfg por propiedad).        *)

\* Nada entra sin click: cada constancia tiene un click aplicado
NoApplyWithoutClick == applied = Cardinality({i \in Ids : appr[i].st = "aplicada"})

\* Una firma no se aplica dos veces: a lo sumo una constancia por click
NoDoubleApply == applied <= Cardinality({i \in Ids : appr[i].st # "none"})

\* Un click gastado esta en un pedido vigente (o el guion ya lo uso): nunca gastado sin efecto
NoSpentClickLost ==
  \A i \in Ids : appr[i].st = "usada" => (pedido.st = "vigente" /\ pedido.a = i)

\* Un click libre sirve para lo que hoy se pide
NoStaleClick == \A i \in Ids : appr[i].st = "libre" => appr[i].v = ver

\* Un click sin usar tiene una sesion viva que lo puede usar
NoOrphanClick == ~alive => \A i \in Ids : appr[i].st \notin {"libre", "usada"}
=============================================================================
