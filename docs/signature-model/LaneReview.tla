----------------------------- MODULE LaneReview -----------------------------
(***************************************************************************)
(* Lo que se manda a revisar de un camino corto (`marker.js adhoc set`).   *)
(* Revisores, porton del pase y cupo miden lo mismo: lo cambiado desde la  *)
(* base del carril (adhoc-base.js `laBase`). Esa base es la punta con      *)
(* constancia: el guardado mas nuevo de la rama que anoto OTRO carril      *)
(* (`puntaConConstancia`). Los guardados del carril propio no cuentan como *)
(* punta, y quien es el carril lo dice `idDelCarril`.                      *)
(*                                                                         *)
(* Un trabajo: se abre el carril, se guarda, se amplia o se achica la      *)
(* lista (otra firma, y quiza otro motivo), se trae main, otra sesion lo   *)
(* toma, se guarda otra vez; al final se cierra. Abrir despues es otro     *)
(* trabajo.                                                                *)
(*                                                                         *)
(* KeepId: al ampliar o achicar en la misma copia, el carril conserva su   *)
(* identidad. Sin eso, cada firma nueva le da otra.                        *)
(***************************************************************************)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS KeepId,    \* ampliar conserva la identidad del carril
          MaxJobs,   \* cuantos trabajos se abren
          MaxSaves,  \* cuantos guardados en total
          MaxSigns   \* cuantas ampliaciones o achiques

VARIABLES open,      \* hay un carril abierto
          job,       \* el trabajo del carril abierto (o el ultimo)
          id,        \* la identidad del carril abierto
          nextId,    \* la proxima identidad nueva
          saves,     \* los guardados de la rama, en orden: [job, id, code]
          signs      \* las firmas de ampliar usadas

vars == <<open, job, id, nextId, saves, signs>>

Save == [job : 1..MaxJobs, id : 1..(MaxJobs + MaxSigns + 1), code : BOOLEAN]

TypeOK == /\ open \in BOOLEAN
          /\ job \in 0..MaxJobs
          /\ id \in 0..(MaxJobs + MaxSigns + 1)
          /\ nextId \in 1..(MaxJobs + MaxSigns + 2)
          /\ saves \in Seq(Save)
          /\ signs \in 0..MaxSigns

Init == /\ open = FALSE
        /\ job = 0
        /\ id = 0
        /\ nextId = 1
        /\ saves = << >>
        /\ signs = 0

\* la base: la posicion del guardado mas nuevo de otro carril (0: no hay, se mide desde main)
Tip == LET others == {i \in 1..Len(saves) : saves[i].id /= id}
       IN IF others = {} THEN 0 ELSE CHOOSE i \in others : \A j \in others : j <= i

\* lo que se manda a revisar: los guardados despues de la base
Measured == {i \in 1..Len(saves) : i > Tip}

\* abrir el carril: un trabajo nuevo, con una identidad nueva
Open == /\ ~open /\ job < MaxJobs
        /\ open' = TRUE /\ job' = job + 1
        /\ id' = nextId /\ nextId' = nextId + 1
        /\ UNCHANGED <<saves, signs>>

\* guardar un cambio de codigo o un documento por el carril
SaveOne(c) == /\ open /\ Len(saves) < MaxSaves
              /\ saves' = Append(saves, [job |-> job, id |-> id, code |-> c])
              /\ UNCHANGED <<open, job, id, nextId, signs>>

\* ampliar o achicar la lista: otra firma, y quiza otro motivo. El trabajo es el mismo
Resign == /\ open /\ signs < MaxSigns
          /\ signs' = signs + 1
          /\ IF KeepId THEN UNCHANGED <<id, nextId>>
                       ELSE /\ id' = nextId /\ nextId' = nextId + 1
          /\ UNCHANGED <<open, job, saves>>

\* traer main sin choque: la punta juntada con main sigue siendo la misma base (`puntaJuntadaConMain`)
BringMain == /\ open
             /\ UNCHANGED vars

\* otra sesion toma el trabajo (adhoc-take.js): el registro del carril pasa entero
Take == /\ open
        /\ UNCHANGED vars

\* cerrar el carril
Close == /\ open /\ open' = FALSE
         /\ UNCHANGED <<job, id, nextId, saves, signs>>

Next == Open \/ SaveOne(TRUE) \/ SaveOne(FALSE) \/ Resign \/ BringMain \/ Take \/ Close

Spec == Init /\ [][Next]_vars

\* Todo el codigo que guardo el trabajo abierto esta en lo que se manda a revisar
AllSavedCodeReviewed == open => \A i \in 1..Len(saves) : (saves[i].job = job /\ saves[i].code) => i \in Measured

\* Lo que guardo un trabajo anterior, ya cerrado, no entra en lo que se revisa del trabajo nuevo
NoForeignInheritance == open => \A i \in Measured : saves[i].job = job
=============================================================================
