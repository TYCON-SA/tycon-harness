------------------------------ MODULE GuardUpdate ------------------------------
(***************************************************************************)
(* La actualizacion del freno de produccion: la sola y la con contrasena   *)
(* (epica 11, decision 281).                                               *)
(*                                                                         *)
(* Al abrir una sesion, guard-auto-update.js decide si lanzar             *)
(* `sudo -n /opt/tycon/setup/update-guard.sh`, que corre la copia de root  *)
(* del instalador en su modo --auto-update (update-guard.sh:41). La        *)
(* persona puede correr la instalacion con contrasena cuando quiere. Las   *)
(* dos toman el mismo candado del sistema, copian la version bajada a una  *)
(* carpeta de root, la verifican contra lo publicado, ensayan el freno     *)
(* nuevo, anotan lo que van a instalar y reemplazan las piezas de          *)
(* /opt/tycon de a una, cada una escrita aparte y movida. Al final         *)
(* escriben la constancia de lo instalado y la version instalada; la sola  *)
(* deja ademas su renglon del registro. Una salida con error de la sola    *)
(* deja un renglon de falla; un corte duro no deja nada.                   *)
(*                                                                         *)
(* El modelo mira las piezas por su contenido: Guard[v] es el freno de la  *)
(* version v, y cada version lo cambia (es lo que mas pide: con un freno   *)
(* igual no hay nada que instalar). Dos piezas alcanzan para ver una       *)
(* mezcla: el freno (hooks/prod-access-guard.js) y una biblioteca (lib/).  *)
(* El aviso de arranque es production-notice.js con guard-update-notice.js *)
(* (Told): dice si hace falta algo de la persona.                          *)
(* Fault pone una falla a proposito, para comprobar que cada chequeo ve    *)
(* lo que tiene que ver.                                                   *)
(***************************************************************************)
EXTENDS Naturals, FiniteSets, Sequences, TLC

CONSTANTS MaxV,       \* las versiones publicadas posibles: 1..MaxV
          NewInstaller, \* desde que version cambia install-guard.sh o update-guard.sh (0: ninguna)
          Procs,      \* las actualizaciones que pueden correr: una por arranque de sesion, o la persona
          PwProcs,    \* las de Procs que son la instalacion con contrasena
          MaxCuts,    \* cuantas veces se puede apagar la Mac en el medio
          Rollbacks,  \* cuantas veces la persona puede volver atras el arnes
          Alters,     \* cuantas veces alguien con root cambia a mano una pieza instalada
          PwRuns,     \* cuantas veces la persona corre la instalacion con contrasena
          Flaky,      \* TRUE: la verificacion puede fallar por la red, el tope de lo publicado o el ensayo
          Fault       \* "none", o la falla puesta a proposito: "unatomic", "toctou", "nochecks", "nolock",
                      \* "quietnotice", "nopending", "pendingany"

\* Guard[v]: el contenido del freno de la version v (cada version cambia el freno: el caso que mas pide)
Guard == [v \in 1..MaxV |-> v]
\* Inst[v]: el contenido del instalador de la version v
Inst == [v \in 1..MaxV |-> IF NewInstaller # 0 /\ v >= NewInstaller THEN 2 ELSE 1]
Bad == 99                     \* un contenido que no es de ninguna version publicada
Retries == 1                  \* los relanzamientos de una falla pasajera (REINTENTOS = 3 en guard-auto-update.js)
Pieces == <<"hook", "lib">>   \* el orden de install-guard.sh:1453 y :1457
PieceSet == {Pieces[i] : i \in 1..Len(Pieces)}
InstallPcs == {"pend", "i1", "r1", "i2", "r2", "C", "R", "log"}
AutoProcs == Procs \ PwProcs

VARIABLES tip,     \* la punta publicada de main
          hv,      \* la version en ~/.tycon/harness (la bajada)
          fresh,   \* la version bajada llego hace menos de 24 h (downloaded_at)
          tamp,    \* el asistente edito la carpeta bajada
          rbs,     \* las vueltas atras que ya hizo la persona
          alts,    \* las piezas que ya se cambiaron a mano
          pws,     \* las veces que la persona ya corrio la instalacion con contrasena
          P,       \* P[x]: el contenido de la pieza x en /opt/tycon (0: no esta)
          C,       \* production/installed-files.json: el contenido que dejo la ultima instalacion completa
          pend,    \* pend[x]: production/installed-files.pending.json, lo que se estaba instalando de la pieza x
          R,       \* production/installed-release.json: la version instalada
          setup,   \* /opt/tycon/setup/install-guard.sh: el instalador de root (lo renueva solo la con contrasena)
          lock,    \* el candado del sistema (production/update.flock): "free" o el proceso que lo tiene
          pc,      \* pc[p]: el paso de la actualizacion p
          cv,      \* cv[p]: la version que copio p
          cok,     \* cok[p]: lo que copio p es lo publicado
          failed,  \* las versiones con un renglon de falla despues del ultimo exito
          transient, \* las de failed cuya ultima falla es pasajera del servidor de versiones (el tope, la red, un 5xx): el gancho las relanza
          tries,   \* tries[v]: las veces que el gancho lanzo la version v (sus registros posteriores a la bajada)
          lastLog, \* el ultimo renglon del registro: "none", "ok" o "fail"
          lastFailV, \* la version del ultimo renglon de falla
          cuts     \* los cortes que ya pasaron

vars == <<tip, hv, fresh, tamp, rbs, alts, pws, P, C, pend, R, setup, lock, pc, cv, cok, failed, transient, tries, lastLog, lastFailV, cuts>>
world == <<tip, hv, fresh, tamp, rbs, alts, pws>>

Contents == {0, Bad} \cup {Guard[v] : v \in 1..MaxV}
TypeOK ==
  /\ tip \in 1..MaxV /\ hv \in 1..MaxV /\ fresh \in BOOLEAN /\ tamp \in BOOLEAN /\ rbs \in 0..Rollbacks
  /\ P \in [PieceSet -> Contents] /\ pend \in [PieceSet -> SUBSET Contents]
  /\ lock \in {"free"} \cup Procs
  /\ pc \in [Procs -> {"idle", "lock", "copy", "verify"} \cup InstallPcs]
  /\ failed \subseteq 1..MaxV /\ lastLog \in {"none", "ok", "fail"} /\ cuts \in 0..MaxCuts
  /\ transient \subseteq failed /\ tries \in [1..MaxV -> 0..Retries + 1]

Init ==
  /\ tip = 1 /\ hv = 1 /\ fresh = FALSE /\ tamp = FALSE /\ rbs = 0 /\ alts = 0 /\ pws = 0
  /\ P = [x \in PieceSet |-> Guard[1]] /\ C = Guard[1] /\ pend = [x \in PieceSet |-> {}] /\ R = 1 /\ setup = Inst[1]
  /\ lock = "free"
  /\ pc = [p \in Procs |-> "idle"] /\ cv = [p \in Procs |-> 1] /\ cok = [p \in Procs |-> TRUE]
  /\ failed = {} /\ transient = {} /\ tries = [v \in 1..MaxV |-> 0] /\ lastLog = "none" /\ lastFailV = 0 /\ cuts = 0

-----------------------------------------------------------------------------
(* La falla pasajera del servidor de versiones (guard-auto-update.js pasajera y reintento) *)

\* el gancho relanza una version con falla pasajera mientras la lanzo a lo sumo Retries + 1 veces (REINTENTOS = 3 en el
\* codigo; 1 aca, que alcanza para ver el tope). La espera hasta la hora del tope o los 30 min no esta: el reintento es
\* un paso con fairness. "noretrycap": la falla puesta a proposito, sin tope (en el gancho y en el aviso, que comparten
\* la funcion)
CanRetry(v) == v \in transient /\ (tries[v] <= Retries \/ Fault = "noretrycap")
\* el aviso dice «se reintenta sola, no hace falta nada» (guard-update-notice.js, tipo espera). "quiettransient": la falla
\* puesta a proposito, un aviso que sigue diciendo eso pasado el tope
Waiting == lastLog = "fail" /\ lastFailV \in transient /\ (tries[lastFailV] <= Retries \/ Fault \in {"noretrycap", "quiettransient"})

-----------------------------------------------------------------------------
(* Lo que juzga el aviso de arranque (production-notice.js juzgar, 421-560) *)

\* cada pieza contra la version que corre, la constancia y la lista de lo que se estaba instalando
\* (estadoContraVersionBajada, 302-315; pendienteDe, 261-279)
Alterada == \E x \in PieceSet : P[x] \notin {Guard[hv], C} \cup pend[x]
\* viejo: alguna pieza no es la de la version que corre, y ninguna alterada (544-550)
Viejo == ~Alterada /\ \E x \in PieceSet : P[x] # Guard[hv]
UpToDate == \A x \in PieceSet : P[x] = Guard[hv]
Mixed == \E x, y \in PieceSet : P[x] # P[y]

\* una actualizacion viva: el pid de update.lock, vivo, de este arranque y de menos de una hora
\* (guard-update-notice.js actualizacionViva, 134-142). El candado es del sistema: con el proceso muere
LockLive == lock \in Procs
\* la ultima falla, que no resolvio una instalacion posterior (fallaResuelta, 89-99)
FailUnresolved == lastLog = "fail" /\ R < lastFailV

\* el aviso le dice a la persona que hace falta algo (atraso, 169-188; y el rojo de una pieza alterada, 546-548):
\* otro instalador, una falla, o mas de 24 h. Con una actualizacion viva o la version de menos de 24 h dice «no hace
\* falta nada», y tambien con una falla pasajera que el gancho todavia reintenta (Waiting). "quietnotice": la falla
\* puesta a proposito, un aviso que calla la falla anotada y las 24 h
Told ==
  \/ Alterada
  \/ Viejo /\ (Inst[hv] # setup \/ (Fault # "quietnotice" /\ ~LockLive /\ ~Waiting /\ (FailUnresolved \/ ~fresh)))

-----------------------------------------------------------------------------
(* El mundo: lo publicado, la version bajada, la persona y el reloj         *)

Unch == UNCHANGED <<P, C, pend, R, setup, lock, pc, cv, cok, failed, transient, tries, lastLog, lastFailV, cuts>>

Publish ==
  /\ tip < MaxV /\ tip' = tip + 1 /\ UNCHANGED <<hv, fresh, tamp, rbs, alts, pws>> /\ Unch

\* la actualizacion del arnes (release.js): baja la punta; la carpeta queda como se bajo
HarnessUpdate ==
  /\ hv < tip /\ hv' = tip /\ fresh' = TRUE /\ tamp' = FALSE /\ UNCHANGED <<tip, rbs, alts, pws>> /\ Unch

\* harness.js rollback: la version anterior, con su fecha de bajada vieja
Rollback ==
  /\ rbs < Rollbacks /\ hv > 1 /\ hv' = hv - 1 /\ rbs' = rbs + 1 /\ fresh' = FALSE
  /\ UNCHANGED <<tip, tamp, alts, pws>> /\ Unch

\* el asistente edita un archivo de la carpeta bajada (es suya: ~/.tycon/harness)
Tamper ==
  /\ ~tamp /\ tamp' = TRUE /\ UNCHANGED <<tip, hv, fresh, rbs, alts, pws>> /\ Unch

DayPasses ==
  /\ fresh /\ fresh' = FALSE /\ UNCHANGED <<tip, hv, tamp, rbs, alts, pws>> /\ Unch

\* alguien con root cambia a mano una pieza instalada (el asistente no puede: /opt/tycon es de root)
Alter ==
  /\ alts < Alters /\ alts' = alts + 1
  /\ \E x \in PieceSet : P' = [P EXCEPT ![x] = Bad]
  /\ UNCHANGED <<tip, hv, fresh, tamp, rbs, pws, C, pend, R, setup, lock, pc, cv, cok, failed, transient, tries, lastLog, lastFailV, cuts>>

\* se apaga la Mac: mueren todas las actualizaciones (la trampa de salida no corre, install-guard.sh:381) y el sistema
\* suelta el candado con ellas (tomar_candado, 344-379: flock sobre el descriptor 9 del instalador)
Cut ==
  /\ cuts < MaxCuts /\ \E p \in Procs : pc[p] # "idle"
  /\ cuts' = cuts + 1
  /\ pc' = [p \in Procs |-> "idle"]
  /\ lock' = "free"
  /\ UNCHANGED <<tip, hv, fresh, tamp, rbs, alts, pws, P, C, pend, R, setup, cv, cok, failed, transient, tries, lastLog, lastFailV>>

-----------------------------------------------------------------------------
(* Una actualizacion p                                                      *)

Done(p) == pc' = [pc EXCEPT ![p] = "idle"]
Free(p) == lock' = IF lock = p THEN "free" ELSE lock     \* la salida suelta el candado (el proceso termina)
Auto(p) == p \in AutoProcs

\* la sola: guard-auto-update.js decide (58-105): sin la version instalada igual a la bajada (79), con el freno viejo
\* segun el aviso (83, frenoViejo), y sin una falla de esa version despues del ultimo exito (89-103). La con contrasena:
\* la persona la corre cuando quiere (el aviso se la pide en varios casos), una cantidad de veces. Una falla pasajera no
\* frena el relanzamiento mientras no se pase el tope (CanRetry); cada lanzamiento de la sola deja su registro (tries,
\* que satura en Retries + 1: pasado el tope ya no se cuenta mas)
Launch(p) ==
  /\ pc[p] = "idle" /\ R # hv
  /\ IF Auto(p)
       THEN Viejo /\ (hv \notin failed \/ CanRetry(hv)) /\ UNCHANGED pws
            /\ tries' = [tries EXCEPT ![hv] = IF @ > Retries THEN @ ELSE @ + 1]
       ELSE pws < PwRuns /\ pws' = pws + 1 /\ UNCHANGED tries
  /\ pc' = [pc EXCEPT ![p] = "lock"]
  /\ UNCHANGED <<tip, hv, fresh, tamp, rbs, alts>> /\ UNCHANGED <<P, C, pend, R, setup, lock, cv, cok, failed, transient, lastLog, lastFailV, cuts>>

\* el candado (tomar_candado, 344-379, llamado en 526): tomarlo es un solo paso. Ocupado, la sola sale sin anotar nada
\* (359); la con contrasena espera (hasta 120 s: GiveUp). "nolock": la falla puesta a proposito, sin candado
TakeLock(p) ==
  /\ pc[p] = "lock"
  /\ IF lock = "free" \/ Fault = "nolock"
       THEN lock' = p /\ pc' = [pc EXCEPT ![p] = "copy"]
       ELSE Auto(p) /\ UNCHANGED lock /\ Done(p)
  /\ UNCHANGED world /\ UNCHANGED <<P, C, pend, R, setup, cv, cok, failed, transient, tries, lastLog, lastFailV, cuts>>
GiveUp(p) ==
  /\ pc[p] = "lock" /\ ~Auto(p) /\ lock \notin {"free", p}
  /\ Done(p)
  /\ UNCHANGED world /\ UNCHANGED <<P, C, pend, R, setup, lock, cv, cok, failed, transient, tries, lastLog, lastFailV, cuts>>

\* la copia de root de la version bajada (528-529, cp -RP), con la actualizacion del arnes terminada: la sola la espera
\* (esperar_al_arnes, 523) antes de tomar el candado, y la con contrasena despues. Esa espera y la copia son un solo paso.
\* Lo que copio es lo publicado si nadie edito la carpeta
Copy(p) ==
  /\ pc[p] = "copy"
  /\ cv' = [cv EXCEPT ![p] = hv] /\ cok' = [cok EXCEPT ![p] = ~tamp]
  /\ pc' = [pc EXCEPT ![p] = "verify"]
  /\ UNCHANGED world /\ UNCHANGED <<P, C, pend, R, setup, lock, failed, transient, tries, lastLog, lastFailV, cuts>>

\* una salida con error: la sola la anota (anotar_falla, 241-269, desde la trampa de salida 381; una igual despues del
\* ultimo exito no suma renglon, y el gancho deja de mirar en el ultimo exito: por eso failed se vacia en WriteLog). La
\* con contrasena no anota. `pasa`: la falla es pasajera del servidor (su motivo lo reconoce guard-auto-update.js pasajera);
\* la ultima falla de la version decide
Fail(p, pasa) ==
  /\ IF Auto(p)
       THEN /\ failed' = failed \cup {cv[p]} /\ lastLog' = "fail" /\ lastFailV' = cv[p]
            /\ transient' = IF pasa THEN transient \cup {cv[p]} ELSE transient \ {cv[p]}
       ELSE UNCHANGED <<failed, transient, lastLog, lastFailV>>
  /\ UNCHANGED tries
  /\ Free(p) /\ Done(p)

\* la verificacion de la copia (660-793: cada archivo, el arbol y el commit publicado; 794-822: la punta o un commit de
\* main con el freno igual al de la punta; 823-832, solo la sola: solo hacia adelante), y antes de copiar a /opt, solo
\* la sola, el instalador igual al de root (1061-1066) y, las dos, el ensayo del freno nuevo (1149-1231). La sola con la
\* misma version instalada sale 0 sin tocar nada (848-851)
Genuine(p) == IF Fault = "toctou" THEN ~tamp ELSE cok[p]   \* "toctou": verifica la carpeta del usuario, no la copia (ver Content)
TipOk(p) == Guard[cv[p]] = Guard[tip] \/ Fault = "nochecks"
Forward(p) == cv[p] > R \/ ~Auto(p) \/ Fault = "nochecks"
SameInstaller(p) == Inst[cv[p]] = setup \/ ~Auto(p)
Verify(p) ==
  /\ pc[p] = "verify"
  /\ IF Auto(p) /\ cv[p] = R /\ Fault # "nochecks"
       THEN Free(p) /\ Done(p) /\ UNCHANGED <<failed, transient, tries, lastLog, lastFailV>>
       ELSE IF Genuine(p) /\ TipOk(p) /\ Forward(p) /\ SameInstaller(p)
         THEN \/ pc' = [pc EXCEPT ![p] = "pend"] /\ UNCHANGED <<lock, failed, transient, tries, lastLog, lastFailV>>
              \* la red, el tope o un 5xx del servidor (pasajera); el ensayo que frena (de verdad)
              \/ Flaky /\ Fail(p, TRUE)
              \/ Flaky /\ Fail(p, FALSE)
         ELSE Fail(p, FALSE)
  /\ UNCHANGED world /\ UNCHANGED <<P, C, pend, R, setup, cv, cok, cuts>>

\* lo que se copia a /opt: la copia de root (si alguien la edito, eso). "toctou": lo que hay en la carpeta del usuario al copiar
Content(p) == IF ~cok[p] \/ (Fault = "toctou" /\ tamp) THEN Bad ELSE Guard[cv[p]]

\* la lista de lo que se va a instalar (1435-1458), escrita entera o nada antes de la primera pieza: lo verificado, mas lo
\* de un intento anterior que no termino. "nopending": la falla puesta a proposito, sin lista. "pendingany": una lista que
\* anota tambien lo que esta en el disco, verificado o no
WritePend(p) ==
  /\ pc[p] = "pend"
  /\ pend' = IF Fault = "nopending" THEN pend
             ELSE [x \in PieceSet |-> {Content(p)} \cup pend[x] \cup (IF Fault = "pendingany" THEN {P[x]} ELSE {})]
  /\ pc' = [pc EXCEPT ![p] = IF Fault = "unatomic" THEN "r1" ELSE "i1"]
  /\ UNCHANGED world /\ UNCHANGED <<P, C, R, setup, lock, cv, cok, failed, transient, tries, lastLog, lastFailV, cuts>>

\* instalar (1257-1263): escrito aparte (.nuevo) y movido con mv -f, de a una pieza (1460, 1464...). "unatomic": la falla
\* puesta a proposito, la pieza se borra antes de escribirla
Remove(p, k, next) ==
  /\ pc[p] = next
  /\ P' = [P EXCEPT ![Pieces[k]] = 0]
  /\ pc' = [pc EXCEPT ![p] = "i" \o ToString(k)]
  /\ UNCHANGED world /\ UNCHANGED <<C, pend, R, setup, lock, cv, cok, failed, transient, tries, lastLog, lastFailV, cuts>>
Install(p, k) ==
  /\ pc[p] = "i" \o ToString(k)
  /\ P' = [P EXCEPT ![Pieces[k]] = Content(p)]
  /\ pc' = [pc EXCEPT ![p] = IF k < Len(Pieces) THEN (IF Fault = "unatomic" THEN "r2" ELSE "i2") ELSE "C"]
  /\ UNCHANGED world /\ UNCHANGED <<C, pend, R, setup, lock, cv, cok, failed, transient, tries, lastLog, lastFailV, cuts>>

\* la constancia de lo instalado (1711-1724), al final de las piezas, y despues se borra la lista (1725)
WriteC(p) ==
  /\ pc[p] = "C" /\ C' = Content(p) /\ pend' = [x \in PieceSet |-> {}] /\ pc' = [pc EXCEPT ![p] = "R"]
  /\ UNCHANGED world /\ UNCHANGED <<P, R, setup, lock, cv, cok, failed, transient, tries, lastLog, lastFailV, cuts>>

\* la version instalada (1743-1749); la con contrasena renueva ademas la copia de root del instalador (poner_en_setup, 1738)
WriteR(p) ==
  /\ pc[p] = "R" /\ R' = cv[p] /\ pc' = [pc EXCEPT ![p] = "log"]
  /\ setup' = IF Auto(p) THEN setup ELSE Inst[cv[p]]
  /\ UNCHANGED world /\ UNCHANGED <<P, C, pend, lock, cv, cok, failed, transient, tries, lastLog, lastFailV, cuts>>

\* el renglon con to_version de la sola (1752-1757) y la salida, que suelta el candado. Despues de un exito, el gancho ya
\* no cuenta las fallas de antes (guard-auto-update.js:95)
WriteLog(p) ==
  /\ pc[p] = "log"
  /\ IF Auto(p) THEN lastLog' = "ok" /\ failed' = {} /\ transient' = {} ELSE UNCHANGED <<lastLog, failed, transient>>
  /\ Free(p) /\ Done(p)
  /\ UNCHANGED world /\ UNCHANGED <<P, C, pend, R, setup, cv, cok, tries, lastFailV, cuts>>

Step(p) ==
  \/ TakeLock(p) \/ GiveUp(p) \/ Copy(p) \/ Verify(p) \/ WritePend(p)
  \/ Remove(p, 1, "r1") \/ Remove(p, 2, "r2")
  \/ Install(p, 1) \/ Install(p, 2) \/ WriteC(p) \/ WriteR(p) \/ WriteLog(p)

Next ==
  \/ Publish \/ HarnessUpdate \/ Rollback \/ Tamper \/ DayPasses \/ Alter \/ Cut
  \/ \E p \in Procs : Launch(p) \/ Step(p)

Spec == Init /\ [][Next]_vars

\* Las actualizaciones solas (una por arranque de sesion) son intercambiables: ningun paso ni ninguna propiedad mira cual
\* es cual. Con SYMMETRY, TLC recorre uno solo de los estados que son iguales salvo ese nombre. Vale para las
\* invariantes.
Symmetry == Permutations(AutoProcs)

\* Cada actualizacion lanzada termina; las sesiones siguen abriendose (el gancho mira en cada una); el arnes se pone al
\* dia y el reloj corre. No es justo: publicar, volver atras, editar la carpeta, cambiar una pieza, cortar ni que la
\* persona corra la instalacion con contrasena.
FairSpec ==
  /\ Spec
  /\ \A p \in Procs : WF_vars(Step(p))
  /\ WF_vars(\E p \in AutoProcs : Launch(p))
  /\ WF_vars(HarnessUpdate) /\ WF_vars(DayPasses)

-----------------------------------------------------------------------------
(* Las propiedades. Cada una se corre sola (un .cfg por propiedad).        *)

\* 1. Ninguna pieza del freno falta, en ningun momento
AlwaysGuard == \A x \in PieceSet : P[x] # 0

\* 2. Nunca hay piezas de dos versiones a la vez
NoMixed == ~Mixed

\* 3 y 4. Lo que quedo a medias o viejo termina al dia, o el aviso de arranque dice que hace falta algo
HealsOrTold == <>[](UpToDate \/ Told)

\* 5. Nunca hay dos actualizaciones copiando o instalando a la vez, sola o con contrasena
OneUpdater == Cardinality({p \in Procs : pc[p] \in {"copy", "verify"} \cup InstallPcs}) <= 1

\* 6. En /opt solo hay contenido de una version publicada
OnlyPublished == \A x \in PieceSet : P[x] \in {0} \cup {Guard[v] : v \in 1..tip}

\* 7. El freno instalado nunca retrocede (una pieza que se reemplaza pasa a un contenido igual o mas nuevo)
NoRegress == [][\A x \in PieceSet : P'[x] \in {0, Bad} \/ P[x] \in {0, Bad} \/ P'[x] >= P[x]]_P

\* 8. El aviso dice «alguien lo cambio» solo si hay en /opt algo que no es de ninguna version publicada
NoFalseTamper == Alterada => \E x \in PieceSet : P[x] = Bad

\* 9. Una pieza cambiada a mano sale siempre en rojo, aunque una instalacion se corte despues
TamperRed == (\E x \in PieceSet : P[x] = Bad) => Alterada
=============================================================================
