------------------------------ MODULE HarnessCut ------------------------------
(***************************************************************************)
(* La actualizacion de la version bajada que se corta (pedido #3422).      *)
(* HarnessUpdate.tla no tiene cortes: su arranque siguiente llega solo     *)
(* despues de una actualizacion terminada o trabada. Este modelo chico     *)
(* mira solamente el corte y lo que lo arregla.                            *)
(*                                                                         *)
(* La actualizacion (release.js update): baja la version 2 a incoming/,    *)
(* cambia las carpetas con el diario swap.json (swap), corre el aplicador, *)
(* graba el estado con la salud pendiente (failed.pending = 'health'),     *)
(* corre la salud y graba el estado final. Se puede cortar en cualquier    *)
(* punto: el proceso muere, su candado queda huerfano y lo que tenia en    *)
(* memoria se pierde.                                                      *)
(*                                                                         *)
(* El arranque (release.js startup, con el candado de lock.js): lee el     *)
(* estado, repara un diario, compara harness/ con el estado, corre la      *)
(* salud pendiente, quizas graba temprano (catchUpFixedCopy), corre la     *)
(* salud si la ultima sana es de otra version (healthDueAtStartup) y       *)
(* graba. Si otro le piso el candado, su escritura tira TYCON_LOCK_LOST y  *)
(* no graba nada.                                                          *)
(*                                                                         *)
(* Las dos versiones son sanas, salvo con ShellFallback: ahi la 2 pasa la  *)
(* salud de la actualizacion y despues no arranca, y el respaldo en shell  *)
(* vuelve a previous/ sin tocar el estado. Es el caso para el que existe   *)
(* la marca de fallida.                                                    *)
(***************************************************************************)
EXTENDS Naturals, FiniteSets

CONSTANTS Fix,             \* TRUE: el arranque del #3422 (harness/ mas nueva que el estado se adopta sin marcar fallida)
          UpdCut,          \* TRUE: la actualizacion se puede cortar
          Starts,          \* los procesos de arranque (dos: dos arranques a la vez)
          Steals,          \* cuantas veces un arranque o la vuelta atras pisa el candado de un arranque vivo (tope de 2 h)
          StartCuts,       \* cuantas veces se puede cortar un arranque
          PersonRollsBack, \* TRUE: la persona puede pedir harness.js rollback una vez
          ShellFallback    \* TRUE: la version 2 no arranca despues de su actualizacion y el respaldo vuelve a previous/

VARIABLES tree,      \* la version en harness/ (0: apartada, en medio del cambio de carpetas)
          prev,      \* la version en previous/ (0: ninguna)
          inc,       \* la version 2 esta bajada en incoming/
          jr,        \* esta el diario swap.json
          stVer,     \* lo que dice el estado en el disco: la version
          failedVer, \*   la version marcada como fallida, que no se reintenta sola (0: ninguna)
          pend,      \*   la marca de la actualizacion "salud pendiente" (failed.pending = 'health')
          healthV,   \*   la version con la que corrio la ultima salud sana (last_health_version)
          upd,       \* el paso de la actualizacion
          lock,      \* quien tiene el candado: "free", "orphan" (su dueno murio), "upd" o un arranque
          sp,        \* sp[s]: el paso del arranque s
          mem,       \* mem[s]: el estado que el arranque s tiene en memoria
          cuts,      \* los cortes de arranque que ya pasaron
          steals,    \* los candados pisados a un arranque vivo
          rb,        \* la persona ya pidio la vuelta atras
          fb         \* la version que el respaldo en shell saco porque no arrancaba (0: ninguna)

disk == <<stVer, failedVer, pend, healthV>>
vars == <<tree, prev, inc, jr, disk, upd, lock, sp, mem, cuts, steals, rb, fb>>

Mem == [st : 1..2, f : 0..2, p : BOOLEAN, h : 0..2]

TypeOK ==
  /\ tree \in 0..2 /\ prev \in 0..2 /\ inc \in BOOLEAN /\ jr \in BOOLEAN
  /\ stVer \in 1..2 /\ failedVer \in 0..2 /\ pend \in BOOLEAN /\ healthV \in 0..2
  /\ upd \in {"idle", "staged", "out", "in", "swapped", "wrote", "done", "cut"}
  /\ lock \in {"free", "orphan", "upd"} \cup Starts
  /\ sp \in [Starts -> {"idle", "run", "rec", "early", "hl"}]
  /\ mem \in [Starts -> Mem]
  /\ cuts \in 0..StartCuts /\ steals \in 0..Steals /\ rb \in BOOLEAN /\ fb \in 0..2

Init ==
  /\ tree = 1 /\ prev = 0 /\ inc = FALSE /\ jr = FALSE
  /\ stVer = 1 /\ failedVer = 0 /\ pend = FALSE /\ healthV = 1
  /\ upd = "idle" /\ lock = "free"
  /\ sp = [s \in Starts |-> "idle"]
  /\ mem = [s \in Starts |-> [st |-> 1, f |-> 0, p |-> FALSE, h |-> 1]]
  /\ cuts = 0 /\ steals = 0 /\ rb = FALSE /\ fb = 0

\* El candado se puede tomar: libre, o huerfano (el dueno murio: acquireLock lo pisa con el mutex de takeover)
Takeable == lock \in {"free", "orphan"}
\* ...o pisando el de un arranque vivo, las veces que deja Steals
CanSteal(s) == steals < Steals /\ lock \in Starts \ {s}
Take(who) ==
  IF Takeable THEN lock' = who /\ UNCHANGED steals ELSE lock' = who /\ steals' = steals + 1

\* La version 2 no arranca: mientras este en harness/, ninguna sesion corre su arranque (bootstrap.js sale != 0)
Broken == ShellFallback /\ fb = 0 /\ upd = "done" /\ tree = 2

-----------------------------------------------------------------------------
(* La actualizacion (release.js update), con el candado                    *)

UStart ==
  /\ upd = "idle" /\ lock = "free"
  /\ lock' = "upd" /\ upd' = "staged" /\ inc' = TRUE
  /\ UNCHANGED <<tree, prev, jr, disk, sp, mem, cuts, steals, rb, fb>>

\* swap: el diario, harness/ -> previous/ (desde aca hasta UIn, harness/ no existe)
UOut ==
  /\ upd = "staged"
  /\ jr' = TRUE /\ prev' = tree /\ tree' = 0 /\ upd' = "out"
  /\ UNCHANGED <<inc, disk, lock, sp, mem, cuts, steals, rb, fb>>

\* incoming/ -> harness/
UIn ==
  /\ upd = "out"
  /\ tree' = 2 /\ inc' = FALSE /\ upd' = "in"
  /\ UNCHANGED <<prev, jr, disk, lock, sp, mem, cuts, steals, rb, fb>>

\* el diario se borra: termino el cambio de carpetas
UJDone ==
  /\ upd = "in"
  /\ jr' = FALSE /\ upd' = "swapped"
  /\ UNCHANGED <<tree, prev, inc, disk, lock, sp, mem, cuts, steals, rb, fb>>

\* el aplicador, y el estado grabado con la version 2 y la salud pendiente (la marca reemplaza a la de antes)
UWrite ==
  /\ upd = "swapped"
  /\ stVer' = 2 /\ failedVer' = 0 /\ pend' = TRUE /\ upd' = "wrote"
  /\ UNCHANGED <<tree, prev, inc, jr, healthV, lock, sp, mem, cuts, steals, rb, fb>>

\* la salud en verde y el estado final
UHealth ==
  /\ upd = "wrote"
  /\ pend' = FALSE /\ healthV' = 2 /\ upd' = "done" /\ lock' = "free"
  /\ UNCHANGED <<tree, prev, inc, jr, stVer, failedVer, sp, mem, cuts, steals, rb, fb>>

\* el corte: el proceso muere, el candado queda huerfano
UCut ==
  /\ UpdCut /\ upd \in {"staged", "out", "in", "swapped", "wrote"}
  /\ upd' = "cut" /\ lock' = "orphan"
  /\ UNCHANGED <<tree, prev, inc, jr, disk, sp, mem, cuts, steals, rb, fb>>

UpdStep == UStart \/ UOut \/ UIn \/ UJDone \/ UWrite \/ UHealth

-----------------------------------------------------------------------------
(* La reparacion del diario (release.js repair): la de bootstrap.js, con   *)
(* el candado desde main, o la del arranque, que ya lo tiene               *)

RepairTree ==
  IF jr
    THEN /\ jr' = FALSE
         /\ IF tree = 0 /\ inc THEN tree' = 2 /\ inc' = FALSE /\ UNCHANGED prev          \* se completo
            ELSE IF tree = 0 /\ prev # 0 THEN tree' = prev /\ prev' = 0 /\ UNCHANGED inc  \* se deshizo
            ELSE UNCHANGED <<tree, prev, inc>>                                           \* harness/ ya esta
    ELSE UNCHANGED <<tree, prev, inc, jr>>

BootRepair ==
  /\ jr /\ Takeable /\ ~Broken
  /\ RepairTree /\ lock' = "free"
  /\ UNCHANGED <<disk, upd, sp, mem, cuts, steals, rb, fb>>

-----------------------------------------------------------------------------
(* El arranque s                                                           *)

\* toma el candado, lee el estado y repara el diario
SStart(s) ==
  /\ sp[s] = "idle" /\ ~Broken /\ (Takeable \/ CanSteal(s))
  /\ Take(s) /\ RepairTree
  /\ sp' = [sp EXCEPT ![s] = "run"]
  /\ mem' = [mem EXCEPT ![s] = [st |-> stVer, f |-> failedVer, p |-> pend, h |-> healthV]]
  /\ UNCHANGED <<disk, upd, cuts, rb, fb>>

\* harness/ y el estado no dicen la misma version. Sin Fix (antes del #3422): "el respaldo volvio atras", la del estado
\* queda fallida. Con Fix (main): si harness/ es mas nueva, es una actualizacion cortada; se adopta y se borra la marca
\* de fallida de esa misma version. Si no es mas nueva, como antes. HarnessUpdate.tla Reconcile hace lo mismo.
\* Despues, la salud pendiente de la actualizacion: verde, borra la marca.
Reconciled(m) ==
  IF tree # m.st
    THEN IF Fix /\ tree > m.st
           THEN [m EXCEPT !.st = tree, !.f = IF m.f = tree THEN 0 ELSE m.f]
           ELSE [m EXCEPT !.st = tree, !.f = m.st]
    ELSE m
AfterPending(m) == IF m.p THEN [m EXCEPT !.p = FALSE, !.h = m.st] ELSE m

SRec(s) ==
  /\ sp[s] = "run"
  /\ mem' = [mem EXCEPT ![s] = AfterPending(Reconciled(mem[s]))]
  /\ sp' = [sp EXCEPT ![s] = "rec"]
  /\ UNCHANGED <<tree, prev, inc, jr, disk, upd, lock, cuts, steals, rb, fb>>

\* grabar lo que tiene en memoria; sin el candado, TYCON_LOCK_LOST: no graba y el arranque termina
Write(s, next) ==
  IF lock = s
    THEN /\ stVer' = mem[s].st /\ failedVer' = mem[s].f /\ pend' = mem[s].p /\ healthV' = mem[s].h
         /\ sp' = [sp EXCEPT ![s] = next]
    ELSE /\ UNCHANGED disk /\ sp' = [sp EXCEPT ![s] = "idle"]

\* la escritura temprana (la copia fija puesta al dia antes de la salud)
SEarly(s) ==
  /\ sp[s] = "rec"
  /\ Write(s, "early")
  /\ UNCHANGED <<tree, prev, inc, jr, upd, lock, mem, cuts, steals, rb, fb>>

\* la salud del arranque, si la ultima sana no es de esta version (las dos versiones dan verde)
SHealth(s) ==
  /\ sp[s] \in {"rec", "early"}
  /\ mem' = [mem EXCEPT ![s] = IF mem[s].h # mem[s].st THEN [mem[s] EXCEPT !.h = mem[s].st] ELSE mem[s]]
  /\ sp' = [sp EXCEPT ![s] = "hl"]
  /\ UNCHANGED <<tree, prev, inc, jr, disk, upd, lock, cuts, steals, rb, fb>>

SWrite(s) ==
  /\ sp[s] = "hl"
  /\ Write(s, "idle")
  /\ lock' = IF lock = s THEN "free" ELSE lock
  /\ UNCHANGED <<tree, prev, inc, jr, upd, mem, cuts, steals, rb, fb>>

\* el arranque se corta: su candado queda huerfano
SCut(s) ==
  /\ sp[s] # "idle" /\ cuts < StartCuts
  /\ sp' = [sp EXCEPT ![s] = "idle"] /\ cuts' = cuts + 1
  /\ lock' = IF lock = s THEN "orphan" ELSE lock
  /\ UNCHANGED <<tree, prev, inc, jr, disk, upd, mem, steals, rb, fb>>

SStep(s) == SRec(s) \/ SEarly(s) \/ SHealth(s) \/ SWrite(s)

-----------------------------------------------------------------------------
(* La persona y el respaldo                                                *)

\* harness.js rollback, con withLock: previous/ y harness/ se cambian, el estado pasa a la version que quedo, la salud
\* corre (verde). No toca la marca de fallida. Sin diario: la reparacion va antes.
Rollback ==
  /\ PersonRollsBack /\ ~rb /\ ~jr /\ prev # 0 /\ ~Broken
  /\ (Takeable \/ CanSteal("rb"))
  /\ IF Takeable THEN UNCHANGED steals ELSE steals' = steals + 1
  /\ tree' = prev /\ prev' = tree
  /\ stVer' = prev /\ healthV' = prev /\ rb' = TRUE /\ lock' = "free"
  /\ UNCHANGED <<inc, jr, failedVer, pend, upd, sp, mem, cuts, fb>>

\* bootstrap-fallback.sh: la version 2 no arranca, previous/ vuelve a harness/ y el estado no se toca
Fallback ==
  /\ Broken /\ prev # 0 /\ Takeable
  /\ fb' = tree /\ tree' = prev /\ prev' = 0 /\ lock' = "free"
  /\ UNCHANGED <<inc, jr, disk, upd, sp, mem, cuts, steals, rb>>

-----------------------------------------------------------------------------
Next ==
  \/ UpdStep \/ UCut \/ BootRepair \/ Rollback \/ Fallback
  \/ \E s \in Starts : SStart(s) \/ SStep(s) \/ SCut(s)

Spec == Init /\ [][Next]_vars

\* La actualizacion avanza, la reparacion llega, las sesiones siguen arrancando y cada arranque termina; el respaldo
\* llega. No es justo: que la persona pida la vuelta atras, ni los cortes.
FairSpec ==
  /\ Spec
  /\ WF_vars(UpdStep) /\ WF_vars(BootRepair) /\ WF_vars(Fallback)
  /\ WF_vars(\E s \in Starts : SStart(s))
  /\ \A s \in Starts : WF_vars(SStep(s))

-----------------------------------------------------------------------------
(* Las propiedades. Cada una se corre sola (un .cfg por propiedad).        *)

\* Ninguna version sana queda marcada como fallida: la unica marca que vale es la de la version que no arranco
NoFalseMark == failedVer \in {0, fb}

\* Liveness: la version que quedo en harness/ termina en el estado, con su salud corrida y sin salud pendiente
CutAdopted == <>[](tree = stVer /\ healthV = stVer /\ ~pend)

\* Liveness: la version que no arranco termina marcada, para no volver a bajarla sola
FallbackMarked == (fb # 0) ~> (failedVer = fb)
=============================================================================
