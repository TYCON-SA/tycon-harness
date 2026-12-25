------------------------------ MODULE SessionCap ------------------------------
(***************************************************************************)
(* El tope de sesiones de fondo cuando un archivo de sesion no se lee      *)
(* (pedido #3416 y su arreglo de los nombres). SessionFolders.tla da la    *)
(* cuenta por exacta; este modelo chico mira solo la cuenta corta.         *)
(*                                                                         *)
(* coordination.js open, bajo el candado de las aperturas (atomico):       *)
(*   - cuenta las que trabajan con su archivo de sesion leido, mas las     *)
(*     anotadas en opened.json en los ultimos 10 minutos cuyo nombre no    *)
(*     esta entre las vivas leidas (status: justOpened, opened);           *)
(*   - abre solo debajo del tope (capCheck, occupied);                     *)
(*   - da por tomado el nombre de cada viva leida y de cada anotada en     *)
(*     opened.json; con el arreglo, si algo no se leyo, tambien el de cada *)
(*     renglon de launched.json que ninguna sesion leida explica           *)
(*     (session-cap-verdict.js maybeTaken);                                *)
(*   - anota la nueva en opened.json y en launched.json, y poda            *)
(*     launched.json (pruneLaunched): se queda un renglon de menos de 24 h *)
(*     o el de una viva leida.                                             *)
(* Un archivo de sesion que no se lee (sessionsBySid lo salta): esa        *)
(* sesion no cuenta para el tope ni para los nombres.                      *)
(*                                                                         *)
(* Mode: "main" niega abrir si algo no se leyo (antes del #3416);          *)
(*       "pedido" abre si lo leido da lugar (#3416);                       *)
(*       "arreglo" ademas cuenta los nombres de launched.json, y su poda   *)
(*       no saca renglones viejos mientras alguna sesion no se lee.        *)
(* Fuera del modelo: las copias <principal>--wt-<n>, que tambien toman el  *)
(* nombre sin --reuse, y las sesiones abiertas a mano o por el freno de    *)
(* sesiones, que no dejan renglon en launched.json.                        *)
(***************************************************************************)
EXTENDS Naturals, FiniteSets

CONSTANTS Ids,        \* las sesiones que puede abrir la coordinadora
          Names,      \* los nombres de coordination.session_names
          Cap,        \* coordination.max_working
          MaxBroken,  \* cuantos archivos de sesion pueden quedar sin leerse
          Mode,       \* "main" | "pedido" | "arreglo"
          RowsAge     \* TRUE: una sesion puede vivir mas de 24 h

VARIABLES st,       \* none | working | idle | gone
          nm,       \* su nombre ("-" antes de abrirse)
          rd,       \* su archivo de sesion se lee
          win,      \* esta en opened.json, dentro de los 10 minutos
          row,      \* su renglon de launched.json: none | fresh (menos de 24 h) | old
          broken,   \* cuantos archivos se rompieron
          ovAny,    \* fantasma: una apertura arranco con la maquina en el tope
          ovBeyond  \* fantasma: una apertura arranco con mas de mas que las que trabajan sin leerse

vars == <<st, nm, rd, win, row, broken, ovAny, ovBeyond>>
ghosts == <<ovAny, ovBeyond>>

Alive(i)  == st[i] \in {"working", "idle"}
Unread    == {i \in Ids : Alive(i) /\ ~rd[i]}
Problems  == Unread # {}
ReadLive  == {i \in Ids : Alive(i) /\ rd[i]}
ReadNames == {nm[i] : i \in ReadLive}

\* la cuenta de open: las leidas que trabajan, y las de opened.json cuyo nombre no esta entre las vivas leidas
Counted == {i \in Ids : (i \in ReadLive /\ st[i] = "working") \/ (win[i] /\ nm[i] \notin ReadNames)}
Used    == Cardinality(Counted)
\* la verdad: las que trabajan, y las que trabajan sin que su archivo se lea
Real        == Cardinality({i \in Ids : st[i] = "working"})
UnreadWork  == Cardinality({i \in Unread : st[i] = "working"})

\* los nombres que open da por tomados
Maybe == IF Mode = "arreglo" /\ Problems
           THEN {nm[i] : i \in {j \in Ids : row[j] # "none" /\ j \notin ReadLive}}
           ELSE {}
Taken == ReadNames \cup {nm[i] : i \in {j \in Ids : win[j]}} \cup Maybe

\* pruneLaunched: sigue el renglon de menos de 24 h o el de una viva leida. Con el arreglo, mientras alguna sesion no se
\* lee no se poda ningun renglon viejo (como cuando no se leen las caidas)
Pruned(r) ==
  IF Mode = "arreglo" /\ Problems THEN r
  ELSE [i \in Ids |-> IF r[i] = "old" /\ i \notin ReadLive THEN "none" ELSE r[i]]

TypeOK ==
  /\ st \in [Ids -> {"none", "working", "idle", "gone"}] /\ nm \in [Ids -> Names \cup {"-"}]
  /\ rd \in [Ids -> BOOLEAN] /\ win \in [Ids -> BOOLEAN]
  /\ row \in [Ids -> {"none", "fresh", "old"}] /\ broken \in 0..MaxBroken
  /\ ovAny \in BOOLEAN /\ ovBeyond \in BOOLEAN

Init ==
  /\ st = [i \in Ids |-> "none"] /\ nm = [i \in Ids |-> "-"]
  /\ rd = [i \in Ids |-> TRUE] /\ win = [i \in Ids |-> FALSE]
  /\ row = [i \in Ids |-> "none"] /\ broken = 0
  /\ ovAny = FALSE /\ ovBeyond = FALSE

Open(i, n) ==
  /\ st[i] = "none"
  /\ Mode = "main" => ~Problems
  /\ Used < Cap /\ n \notin Taken
  /\ st' = [st EXCEPT ![i] = "working"] /\ nm' = [nm EXCEPT ![i] = n]
  /\ win' = [win EXCEPT ![i] = TRUE]
  /\ row' = [Pruned(row) EXCEPT ![i] = "fresh"]
  /\ ovAny' = (ovAny \/ Real >= Cap)
  /\ ovBeyond' = (ovBeyond \/ Real >= Cap + UnreadWork)
  /\ UNCHANGED <<rd, broken>>

\* el archivo de sesion de una viva deja de leerse (roto, a medio escribir, sin permiso)
Break(i) ==
  /\ Alive(i) /\ rd[i] /\ broken < MaxBroken
  /\ rd' = [rd EXCEPT ![i] = FALSE] /\ broken' = broken + 1
  /\ UNCHANGED <<st, nm, win, row, ghosts>>

\* pasan los 10 minutos de opened.json
Expire(i) == /\ win[i] /\ win' = [win EXCEPT ![i] = FALSE] /\ UNCHANGED <<st, nm, rd, row, broken, ghosts>>

\* pasan 24 h
AgeRow(i) ==
  /\ RowsAge /\ row[i] = "fresh" /\ ~win[i]
  /\ row' = [row EXCEPT ![i] = "old"] /\ UNCHANGED <<st, nm, rd, win, broken, ghosts>>

\* otra poda (stop, close)
Prune == /\ row' = Pruned(row) /\ row' # row /\ UNCHANGED <<st, nm, rd, win, broken, ghosts>>

Busy(i) == /\ st[i] = "idle" /\ st' = [st EXCEPT ![i] = "working"] /\ UNCHANGED <<nm, rd, win, row, broken, ghosts>>
Rest(i) == /\ st[i] = "working" /\ st' = [st EXCEPT ![i] = "idle"] /\ UNCHANGED <<nm, rd, win, row, broken, ghosts>>
\* la sesion termina: su archivo se va
End(i) ==
  /\ Alive(i) /\ st' = [st EXCEPT ![i] = "gone"] /\ rd' = [rd EXCEPT ![i] = TRUE]
  /\ UNCHANGED <<nm, win, row, broken, ghosts>>

Next ==
  \/ \E i \in Ids, n \in Names : Open(i, n)
  \/ \E i \in Ids : Break(i) \/ Expire(i) \/ AgeRow(i) \/ Busy(i) \/ Rest(i) \/ End(i)
  \/ Prune

Spec == Init /\ [][Next]_vars

(* Propiedades *)
\* dos sesiones vivas que abrio la coordinadora nunca se llaman igual
UniqueLiveNames == \A i, j \in Ids : (i # j /\ Alive(i) /\ Alive(j)) => nm[i] # nm[j]
\* ninguna apertura arranca con la maquina en el tope (las quietas que vuelven a trabajar no pasan por el tope)
NoStartOverCap == ~ovAny
\* lo que dice el pedido: una apertura pasa el tope solo por las que trabajan con su archivo sin leer, y a lo sumo una de
\* mas por cada una
StartOverCapOnlyByUnread == ~ovBeyond
==============================================================================
