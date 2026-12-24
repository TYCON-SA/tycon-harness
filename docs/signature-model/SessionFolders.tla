---------------------------- MODULE SessionFolders ----------------------------
(***************************************************************************)
(* Las sesiones de fondo de una maquina y sus copias de trabajo            *)
(* (scripts/tools/coordination.js, scripts/lib/sibling-copy.js,            *)
(* scripts/hooks/worktree-sweep.js).                                       *)
(*                                                                         *)
(*   open --repo: toma un nombre libre (ni sesion viva con ese nombre, ni  *)
(*   copia <principal>--wt-<n> ni rama wt/<n>), crea la copia y abre la    *)
(*   sesion ahi, solo debajo del tope (las que trabajan). Con --reuse, en  *)
(*   la copia de ese nombre que quedo, sin una viva adentro.               *)
(*   stop, o Claude Code que retira una quieta: la sesion queda parada,    *)
(*   sin archivo de sesion, y se retoma con relaunch --id. Pasadas 72 h    *)
(*   sin moverse queda vieja: se puede retomar, pero el barrido ya no la   *)
(*   cuida.                                                                *)
(*   close: solo una quieta o parada con su rama entrada a main (o, viva,  *)
(*   con su pedido traspasado al cuidador). Con el trabajo en main, manda  *)
(*   la copia a la Papelera, salvo que otra parada la pueda retomar.       *)
(*   barrido, o el cuidador al entrar un pedido traspasado: saca copia y   *)
(*   rama si estan limpias, con la punta en main, sin una sesion viva      *)
(*   adentro ni una parada de las ultimas 72 h.                            *)
(*   relaunch: mira el tope, el nombre, y que su carpeta siga y sea la     *)
(*   suya; despues la relanza ahi.                                         *)
(*                                                                         *)
(* Una sola copia por nombre: la carpeta y la rama van juntas (las crea    *)
(* sibling-copy, y las sacan el cierre, el cuidador o el barrido).         *)
(***************************************************************************)
EXTENDS Naturals, FiniteSets

CONSTANTS Names,          \* los nombres de coordination.session_names
          Ids,            \* las sesiones que se pueden abrir en la corrida
          Cap,            \* coordination.max_working
          MaxGen          \* tope de copias por nombre, para que el modelo sea finito

(* El estado de una copia: none (no hay), fresh (sin trabajo propio), work (commits sin empujar), pushed (pedido     *)
(* abierto), merged (la punta entro a main), abandoned (el pedido se cerro sin entrar).                              *)
CopyStates == {"none", "fresh", "work", "pushed", "merged", "abandoned"}
\* stale: parada hace mas de 72 h; se retoma igual, pero el barrido ya no cuida su copia
SessStates == {"none", "working", "idle", "stopped", "stale", "closed"}
Parked == {"stopped", "stale"}

VARIABLES st,       \* el estado de cada sesion
          nm,       \* su nombre ("-" antes de abrirse); su carpeta es la copia de ese nombre
          copy,     \* la copia de cada nombre
          handed,   \* las sesiones que traspasaron su pedido al cuidador
          gen,      \* cuantas veces se creo la copia de cada nombre
          sgen,     \* la copia (su vez) en la que se abrio cada sesion
          overcap,  \* fantasma: una sesion arranco (open o relaunch) con la maquina en el tope
          lostdir   \* fantasma: una sesion se retomo con su carpeta borrada o rehecha para otra

vars == <<st, nm, copy, handed, gen, sgen, overcap, lostdir>>

Alive(i) == st[i] \in {"working", "idle"}
LiveNames == {nm[i] : i \in {j \in Ids : Alive(j)}}
Used == Cardinality({i \in Ids : st[i] = "working"})
\* capCheck, el mismo control en open y en relaunch
UnderCap == Used < Cap
\* el nombre que open --repo da por tomado (sin --name, o con --name y la copia que sibling-copy no pisa)
Taken(n) == n \in LiveNames \/ copy[n] # "none"

TypeOK ==
  /\ st \in [Ids -> SessStates] /\ nm \in [Ids -> Names \cup {"-"}]
  /\ copy \in [Names -> CopyStates] /\ handed \subseteq Ids
  /\ gen \in [Names -> Nat] /\ sgen \in [Ids -> Nat]
  /\ overcap \in BOOLEAN /\ lostdir \in BOOLEAN

Init ==
  /\ st = [i \in Ids |-> "none"] /\ nm = [i \in Ids |-> "-"]
  /\ copy = [n \in Names |-> "none"] /\ handed = {}
  /\ gen = [n \in Names |-> 0] /\ sgen = [i \in Ids |-> 0]
  /\ overcap = FALSE /\ lostdir = FALSE

\* open --repo, bajo el candado de las aperturas (atomico en el modelo)
Open(i, n) ==
  /\ st[i] = "none" /\ ~Taken(n) /\ UnderCap /\ gen[n] < MaxGen
  /\ st' = [st EXCEPT ![i] = "working"] /\ nm' = [nm EXCEPT ![i] = n]
  /\ copy' = [copy EXCEPT ![n] = "fresh"] /\ gen' = [gen EXCEPT ![n] = @ + 1]
  /\ sgen' = [sgen EXCEPT ![i] = gen[n] + 1]
  /\ overcap' = (overcap \/ Used >= Cap)
  /\ UNCHANGED <<handed, lostdir>>

\* el lanzador no contesta en 30 s, o la copia no esta aprobada, y la sesion no abrio: la copia queda
OpenTimeout(n) ==
  /\ ~Taken(n) /\ UnderCap /\ gen[n] < MaxGen
  /\ copy' = [copy EXCEPT ![n] = "fresh"] /\ gen' = [gen EXCEPT ![n] = @ + 1]
  /\ UNCHANGED <<st, nm, handed, sgen, overcap, lostdir>>

\* open --reuse: en la copia de ese nombre que quedo, sin una viva con ese nombre
Reuse(i, n) ==
  /\ st[i] = "none" /\ copy[n] # "none" /\ n \notin LiveNames /\ UnderCap
  /\ st' = [st EXCEPT ![i] = "working"] /\ nm' = [nm EXCEPT ![i] = n]
  /\ sgen' = [sgen EXCEPT ![i] = gen[n]]
  /\ overcap' = (overcap \/ Used >= Cap)
  /\ UNCHANGED <<copy, handed, gen, lostdir>>

Busy(i) == /\ st[i] = "idle" /\ st' = [st EXCEPT ![i] = "working"] /\ UNCHANGED <<nm, copy, handed, gen, sgen, overcap, lostdir>>
Rest(i) == /\ st[i] = "working" /\ st' = [st EXCEPT ![i] = "idle"] /\ UNCHANGED <<nm, copy, handed, gen, sgen, overcap, lostdir>>

\* la sesion commitea en su copia
Commit(i) ==
  /\ st[i] = "working" /\ copy[nm[i]] \in {"fresh", "merged"}
  /\ copy' = [copy EXCEPT ![nm[i]] = "work"]
  /\ UNCHANGED <<st, nm, handed, gen, sgen, overcap, lostdir>>

\* empuja, abre su pedido y lo traspasa al cuidador
PushHandOff(i) ==
  /\ st[i] = "working" /\ copy[nm[i]] = "work"
  /\ copy' = [copy EXCEPT ![nm[i]] = "pushed"] /\ handed' = handed \cup {i}
  /\ UNCHANGED <<st, nm, gen, sgen, overcap, lostdir>>

Merge(n) == /\ copy[n] = "pushed" /\ copy' = [copy EXCEPT ![n] = "merged"] /\ UNCHANGED <<st, nm, handed, gen, sgen, overcap, lostdir>>
Abandon(n) == /\ copy[n] = "pushed" /\ copy' = [copy EXCEPT ![n] = "abandoned"] /\ UNCHANGED <<st, nm, handed, gen, sgen, overcap, lostdir>>

\* stop, o Claude Code retira una quieta: parada, sin archivo de sesion
Stop(i) == /\ Alive(i) /\ st' = [st EXCEPT ![i] = "stopped"] /\ UNCHANGED <<nm, copy, handed, gen, sgen, overcap, lostdir>>

\* pasan 72 h sin moverse: la parada queda vieja
Age(i) == /\ st[i] = "stopped" /\ st' = [st EXCEPT ![i] = "stale"] /\ UNCHANGED <<nm, copy, handed, gen, sgen, overcap, lostdir>>

\* la copia de n se puede sacar: con la punta en main (una fresca, cuando main avanzo), sin una viva adentro ni una parada
\* de las ultimas 72 h, sin contar a las de `but` (la que se esta cerrando). La vieja ya no la cuida
Removable(n, but) ==
  /\ copy[n] \in {"fresh", "merged"}
  /\ ~\E j \in Ids \ but : nm[j] = n /\ (Alive(j) \/ st[j] = "stopped")

\* close: quieta o parada; su rama entro a main, o (viva) su pedido lo sigue el cuidador. La copia con el trabajo en main
\* va a la Papelera, o queda si algo mas la frena (una ejecucion abierta, por ejemplo)
Close(i) ==
  /\ st[i] \in {"idle"} \cup Parked
  /\ \/ copy[nm[i]] \in {"none", "fresh", "merged"}
     \/ (copy[nm[i]] = "pushed" /\ st[i] = "idle" /\ i \in handed)
  /\ st' = [st EXCEPT ![i] = "closed"]
  /\ \/ copy' = copy
     \/ Removable(nm[i], {i}) /\ copy' = [copy EXCEPT ![nm[i]] = "none"]
  /\ UNCHANGED <<nm, handed, gen, sgen, overcap, lostdir>>

\* relaunch --id, en la carpeta de su ficha: mira el tope, el nombre, que la carpeta siga y que no se haya rehecho despues
\* de abrirse la sesion (la hora de creacion de la carpeta contra la de su ficha de fondo)
Relaunch(i) ==
  /\ st[i] \in Parked
  /\ UnderCap /\ nm[i] \notin LiveNames /\ copy[nm[i]] # "none" /\ gen[nm[i]] = sgen[i]
  /\ st' = [st EXCEPT ![i] = "working"]
  /\ overcap' = (overcap \/ Used >= Cap)
  /\ lostdir' = (lostdir \/ copy[nm[i]] = "none" \/ gen[nm[i]] # sgen[i])
  /\ UNCHANGED <<nm, copy, handed, gen, sgen>>

\* el barrido, o el cuidador al ver entrar el pedido traspasado
Sweep(n) ==
  /\ Removable(n, {})
  /\ copy' = [copy EXCEPT ![n] = "none"]
  /\ UNCHANGED <<st, nm, handed, gen, sgen, overcap, lostdir>>

Next ==
  \/ \E i \in Ids, n \in Names : Open(i, n) \/ Reuse(i, n)
  \/ \E n \in Names : OpenTimeout(n) \/ Merge(n) \/ Abandon(n) \/ Sweep(n)
  \/ \E i \in Ids : Busy(i) \/ Rest(i) \/ Commit(i) \/ PushHandOff(i) \/ Stop(i) \/ Age(i) \/ Close(i) \/ Relaunch(i)

Spec == Init /\ [][Next]_vars

(***************************************************************************)
(* Propiedades                                                             *)
(***************************************************************************)
\* dos sesiones vivas nunca se llaman igual (lo cuidan open y relaunch)
UniqueLiveNames == \A i, j \in Ids : (i # j /\ Alive(i) /\ Alive(j)) => nm[i] # nm[j]

\* ninguna sesion arranca con la maquina en el tope
NoStartOverCap == ~overcap

\* una sesion retomada vuelve a su carpeta, no a una borrada ni a la rehecha para otra sesion
RelaunchKeepsFolder == ~lostdir

\* una sesion viva, o parada en las ultimas 72 h, conserva su carpeta (la vieja no: el barrido la puede borrar, y relaunch
\* se niega)
SessionKeepsFolder == \A i \in Ids : (Alive(i) \/ st[i] = "stopped") => copy[nm[i]] # "none"

\* una copia sin ninguna sesion que la use (ni viva ni parada) termina borrada: no queda huerfana para siempre
Owned(n) == \E i \in Ids : nm[i] = n /\ st[i] \in {"working", "idle"} \cup Parked
NoForeverOrphan == \A n \in Names : (copy[n] = "abandoned" /\ ~Owned(n)) => FALSE
==============================================================================
