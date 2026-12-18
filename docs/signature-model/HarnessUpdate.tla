---------------------------- MODULE HarnessUpdate ----------------------------
(***************************************************************************)
(* La actualizacion del arnes con sesiones trabajando (T-1431). Una sola   *)
(* actualizacion, de la version 1 a la 2, mientras otras sesiones lanzan   *)
(* ganchos, arrancan y piden una firma.                                    *)
(*                                                                         *)
(* El arbol cambia de una de tres formas (Move):                           *)
(*   "clone"   un clon de git: harness.js doUpdate -> sources.js advance.  *)
(*             git reescribe archivo por archivo: borra el viejo y escribe *)
(*             el nuevo (el "unable to unlink" que doUpdate reconoce).     *)
(*   "folders" la version bajada en Mac y Linux: release.js swap. Dos      *)
(*             rename de carpetas (harness -> previous, incoming ->        *)
(*             harness) con el diario swap.json en el medio.               *)
(*   "links"   la version bajada con enlaces (Windows, o                   *)
(*             TYCON_RELEASE_LINKS=1): release.js swapLinks. El enlace     *)
(*             harness pasa a la version nueva con un rename atomico       *)
(*             (tycon-home.js pointLink), con el diario link-swap.json.    *)
(*                                                                         *)
(* Lo que corre al lado:                                                   *)
(*   - Un gancho de una sesion viva: un proceso nuevo que lee su archivo   *)
(*     por su ruta al arrancar y una biblioteca despues (un require        *)
(*     perezoso: pre-bash.js main -> require(groupPath); owner-window.js   *)
(*     aprobacionExplicita -> require('./owner-approvals.js')).            *)
(*   - bootstrap.js de una sesion que arranca: repara el diario sin el     *)
(*     candado (bootstrap.js main -> repairRelease -> release.js repair;   *)
(*     lo mismo bootstrap-fallback.sh).                                    *)
(*   - El arranque siguiente, con el candado: lo que hay en harness/ manda *)
(*     (release.js startup).                                               *)
(*   - Una firma: el cuadro lo arma el codigo de antes y el click lo       *)
(*     valida el de despues (owner-approvals.js buscar).                   *)
(*                                                                         *)
(* Las versiones 1 y 2 son sanas: la salud siempre da verde. Lo que se     *)
(* mira es que lee cada proceso, quien juzga, que arbol queda y quien se   *)
(* entera.                                                                 *)
(***************************************************************************)
EXTENDS Naturals, FiniteSets

CONSTANTS Move,            \* "clone" | "folders" | "links"
          Parts,           \* lo que corre al lado de la actualizacion: subconjunto de {"gancho", "firma"}
          ListGrows,       \* TRUE: la version 2 suma un archivo a la lista de la copia fija (fixedCopyFiles)
          SealChanges,     \* TRUE: con la version 2, el sello de la misma firma y sesion lleva otro codigo;
                           \* FALSE: el sello es el mismo y cambia solo el texto de la pregunta
          OwnerLeaves,     \* TRUE: el dueno se puede ir y no volver
          PreloadJudge,    \* arreglo: la version bajada carga la salud antes del cambio, como doUpdate
          RepairLocked,    \* arreglo: bootstrap.js repara el diario solo con el candado del arnes
          StartupRecopies, \* arreglo: el arranque, con la salud en verde, rehace la copia fija con su propia lista
          TellChanged      \* arreglo: PREGUNTA_CAMBIADA tambien pide decirle a la persona que su click no firmo

Files   == {"entry", "lib"}     \* el archivo del gancho y la biblioteca que carga despues
Release == Move \in {"folders", "links"}
Clicks  == 1..2
\* La lista de la copia fija que arma el codigo de cada version (harness.js fixedCopyFiles): "A" es lo de siempre
\* (bootstrap.js, sus respaldos, program/harness.js, los modulos de harness/); "B", lo que suma la version 2.
List(v) == IF v = 2 /\ ListGrows THEN {"A", "B"} ELSE {"A"}

VARIABLES file,      \* file[f]: la version que lee quien abre f por su ruta (0: no esta, o esta a medio escribir)
          prev,      \* la version en previous/ (0: ninguna, o la de antes de la 1)
          inc,       \* la version nueva bajada y todavia no puesta (incoming/)
          jr,        \* la etapa del diario del cambio (swap.json o link-swap.json); "none": no hay diario
          upd,       \* el paso de la actualizacion
          judge,     \* la version del codigo de la salud que juzga (0: todavia no cargado)
          judged,    \* la version del arbol que la salud de la actualizacion dio por sana (0: ninguna)
          stVer,     \* la version que dice el estado (harness-state.json)
          failedVer, \* la version anotada como fallida, que no se reintenta sola (0: ninguna)
          boot,      \* los archivos de la lista que tiene la copia fija de arranque
          bootV,     \* la version del arbol del que salieron
          hk,        \* el gancho de una sesion viva: pc, e (version de su archivo), l (version de su biblioteca)
          shown,     \* la version del codigo que armo el cuadro que esta a la vista (0: ninguno)
          answered,  \* ese cuadro ya tiene su click
          clk,       \* los clicks: st none|libre|usada, f la version del cuadro que contestaron
          told,      \* los clicks de los que la persona ya sabe que no firmaron
          applied,   \* la firma entro
          owner,     \* el dueno esta o no
          sigAt      \* la version del codigo que valido el click con que entro la firma

treeVars == <<file, prev, inc, jr>>
updVars  == <<upd, judge, judged, stVer, failedVer, boot, bootV>>
sigVars  == <<shown, answered, clk, told, applied, owner, sigAt>>
vars     == <<treeVars, updVars, hk, sigVars>>

Tree  == file["entry"]                                 \* en "folders" y "links" los dos archivos cambian juntos
Whole == file["entry"] = file["lib"] /\ file["entry"] # 0   \* un arbol entero, de una sola version
All(v) == [f \in Files |-> v]

TypeOK ==
  /\ file \in [Files -> 0..2] /\ prev \in 0..2 /\ inc \in BOOLEAN
  /\ jr \in {"none", "cleared", "out", "start", "pointed"}
  /\ judge \in 0..2 /\ judged \in 0..2 /\ stVer \in 1..2 /\ failedVer \in 0..2
  /\ boot \subseteq {"A", "B"} /\ bootV \in 1..2
  /\ hk \in [pc : {"idle", "loaded", "done"}, e : 0..2, l : 0..2]
  /\ shown \in 0..2 /\ answered \in BOOLEAN
  /\ clk \in [Clicks -> [st : {"none", "libre", "usada"}, f : 0..2]]
  /\ told \subseteq Clicks /\ applied \in BOOLEAN /\ owner \in {"presente", "ausente"} /\ sigAt \in 0..2

Init ==
  /\ file = All(1) /\ prev = 0 /\ inc = FALSE /\ jr = "none"
  /\ upd = "idle" /\ judge = 0 /\ judged = 0 /\ stVer = 1 /\ failedVer = 0
  /\ boot = List(1) /\ bootV = 1
  /\ hk = [pc |-> "idle", e |-> 0, l |-> 0]
  /\ shown = 0 /\ answered = FALSE /\ clk = [i \in Clicks |-> [st |-> "none", f |-> 0]]
  /\ told = {} /\ applied = FALSE /\ owner = "presente" /\ sigAt = 0

-----------------------------------------------------------------------------
(* La actualizacion en un clon (harness.js doUpdate)                       *)

\* preloadRecovery: la salud y la vuelta atras se cargan ANTES de mover, de la version que estaba
Preload ==
  /\ Move = "clone" /\ upd = "idle"
  /\ judge' = 1 /\ upd' = "moving"
  /\ UNCHANGED <<treeVars, judged, stVer, failedVer, boot, bootV, hk, sigVars>>

\* sources.js advance (reset --hard o merge --ff-only): git borra el archivo viejo y escribe el nuevo, uno por uno
GitUnlink(f) ==
  /\ Move = "clone" /\ upd = "moving" /\ file[f] = 1
  /\ file' = [file EXCEPT ![f] = 0]
  /\ UNCHANGED <<prev, inc, jr, updVars, hk, sigVars>>

GitWrite(f) ==
  /\ Move = "clone" /\ upd = "moving" /\ file[f] = 0
  /\ file' = [file EXCEPT ![f] = 2]
  /\ UNCHANGED <<prev, inc, jr, updVars, hk, sigVars>>

MoveEnd ==
  /\ Move = "clone" /\ upd = "moving" /\ \A f \in Files : file[f] = 2
  /\ upd' = "swapped"
  /\ UNCHANGED <<treeVars, judge, judged, stVer, failedVer, boot, bootV, hk, sigVars>>

-----------------------------------------------------------------------------
(* La version bajada (release.js update)                                   *)

\* download: la version nueva queda armada en incoming/. Con PreloadJudge (el arreglo), la salud se carga aca
Download ==
  /\ Release /\ upd = "idle"
  /\ inc' = TRUE /\ upd' = "staged"
  /\ judge' = IF PreloadJudge THEN 1 ELSE 0
  /\ UNCHANGED <<file, prev, jr, judged, stVer, failedVer, boot, bootV, hk, sigVars>>

\* release.js swap: writeJournal 'start', la previous/ vieja a trash/, writeJournal 'previous-cleared'
JStart ==
  /\ Move = "folders" /\ upd = "staged"
  /\ jr' = "cleared" /\ prev' = 0 /\ upd' = "j1"
  /\ UNCHANGED <<file, inc, judge, judged, stVer, failedVer, boot, bootV, hk, sigVars>>

\* renameRetry(own.harness, own.previous): desde aca hasta RenameIn, harness/ no existe
RenameOut ==
  /\ upd = "j1"
  /\ IF Tree # 0 THEN prev' = Tree /\ file' = All(0) ELSE UNCHANGED <<prev, file>>
  /\ upd' = "out"
  /\ UNCHANGED <<inc, jr, judge, judged, stVer, failedVer, boot, bootV, hk, sigVars>>

\* writeJournal 'harness-out'
JOut ==
  /\ upd = "out"
  /\ jr' = "out" /\ upd' = "j2"
  /\ UNCHANGED <<file, prev, inc, judge, judged, stVer, failedVer, boot, bootV, hk, sigVars>>

\* renameRetry(incomingDir, own.harness). Si falla (incoming/ no esta, o harness/ ya esta), vuelve previous/ si
\* harness/ no esta, saca el diario y la actualizacion termina "blocked" sin tocar el estado
RenameIn ==
  /\ upd = "j2"
  /\ IF inc /\ Tree = 0
       THEN /\ file' = All(2) /\ inc' = FALSE /\ upd' = "in"
            /\ UNCHANGED <<prev, jr>>
       ELSE /\ IF prev # 0 /\ Tree = 0 THEN file' = All(prev) /\ prev' = 0 ELSE UNCHANGED <<file, prev>>
            /\ jr' = "none" /\ upd' = "blocked"
            /\ UNCHANGED inc
  /\ UNCHANGED <<judge, judged, stVer, failedVer, boot, bootV, hk, sigVars>>

\* writeJournal 'done' y rmSync del diario
JDone ==
  /\ upd = "in"
  /\ jr' = "none" /\ upd' = "swapped"
  /\ UNCHANGED <<file, prev, inc, judge, judged, stVer, failedVer, boot, bootV, hk, sigVars>>

\* release.js swapLinks: writeJournal 'start', incoming/ -> versions/<v>, writeJournal 'moved'
LJStart ==
  /\ Move = "links" /\ upd = "staged"
  /\ jr' = "start" /\ upd' = "l1"
  /\ UNCHANGED <<file, prev, inc, judge, judged, stVer, failedVer, boot, bootV, hk, sigVars>>

\* pointLink(own.previous, harnessWas) y writeJournal 'previous-pointed'
PointPrev ==
  /\ upd = "l1"
  /\ prev' = 1 /\ upd' = "l2"
  /\ UNCHANGED <<file, inc, jr, judge, judged, stVer, failedVer, boot, bootV, hk, sigVars>>

\* pointLink(own.harness, dest): el enlace temporal reemplaza al viejo con un rename atomico (en posix)
PointHarness ==
  /\ upd = "l2"
  /\ file' = All(2) /\ inc' = FALSE /\ upd' = "l3"
  /\ UNCHANGED <<prev, jr, judge, judged, stVer, failedVer, boot, bootV, hk, sigVars>>

\* writeJournal 'harness-pointed'
LJPointed ==
  /\ upd = "l3"
  /\ jr' = "pointed" /\ upd' = "l4"
  /\ UNCHANGED <<file, prev, inc, judge, judged, stVer, failedVer, boot, bootV, hk, sigVars>>

\* rmSync(own.linkJournal)
LJDone ==
  /\ upd = "l4"
  /\ jr' = "none" /\ upd' = "swapped"
  /\ UNCHANGED <<file, prev, inc, judge, judged, stVer, failedVer, boot, bootV, hk, sigVars>>

-----------------------------------------------------------------------------
(* Lo comun despues del cambio                                             *)

\* El estado pasa a la version nueva sin mirar el arbol (release.js update: Object.assign(src, {version}); harness.js
\* doUpdate: st.commit = a.to) y corre el aplicador del arbol que haya (runApplier)
Apply ==
  /\ upd = "swapped"
  /\ stVer' = 2 /\ upd' = "applied"
  /\ UNCHANGED <<treeVars, judge, judged, failedVer, boot, bootV, hk, sigVars>>

\* La salud (harness.js runHealth). En el clon corre la que se cargo antes (rec.health). La version bajada no la
\* precarga: runHealth la pide con mod('health'), un require perezoso por ruta. En "folders" esa ruta ya es la version
\* nueva; en "links" el proceso que actualiza arranco desde la ruta real versions/<1> (bootstrap.js realDir) y sigue ahi.
Judge ==
  /\ upd = "applied"
  /\ judge' = IF judge # 0 THEN judge ELSE IF Move = "links" THEN 1 ELSE file["lib"]
  /\ judged' = Tree /\ upd' = "judged"
  /\ UNCHANGED <<treeVars, stVer, failedVer, boot, bootV, hk, sigVars>>

\* Salud en verde: copyBootstrap con fixedCopyFiles del programa que actualiza (la version 1) sobre el arbol que quedo
\* (harness.js finishHealth; release.js update)
Copy ==
  /\ upd = "judged"
  /\ boot' = List(1) /\ bootV' = Tree /\ upd' = "done"
  /\ UNCHANGED <<treeVars, judge, judged, stVer, failedVer, hk, sigVars>>

UpdStep ==
  \/ Preload \/ \E f \in Files : GitUnlink(f) \/ GitWrite(f) \/ MoveEnd
  \/ Download \/ JStart \/ RenameOut \/ JOut \/ RenameIn \/ JDone
  \/ LJStart \/ PointPrev \/ PointHarness \/ LJPointed \/ LJDone
  \/ Apply \/ Judge \/ Copy

-----------------------------------------------------------------------------
(* Las otras sesiones                                                      *)

\* bootstrap.js main de una sesion que arranca: repairRelease ANTES de todo, sin el candado (hoy). Cree que un diario
\* es un cambio cortado. release.js repair (carpetas) completa o deshace; repairLinks -> restoreLinks vuelve los dos
\* enlaces a donde estaban, en cualquier etapa. Con RepairLocked (el arreglo) no repara mientras otro tiene el candado.
Repair ==
  /\ Release /\ jr # "none"
  /\ RepairLocked => upd \in {"idle", "done", "blocked"}
  /\ IF Move = "links"
       THEN /\ file' = All(1) /\ prev' = 0 /\ jr' = "none"
            /\ UNCHANGED inc
       ELSE CASE jr = "cleared" /\ Tree # 0 ->
                   jr' = "none" /\ UNCHANGED <<file, prev, inc>>          \* "con harness/ en su lugar: lo saco"
              [] Tree = 0 /\ inc ->
                   file' = All(2) /\ inc' = FALSE /\ jr' = "none" /\ UNCHANGED prev   \* "se completo (incoming -> harness)"
              [] Tree = 0 /\ ~inc /\ prev # 0 ->
                   file' = All(prev) /\ prev' = 0 /\ jr' = "none" /\ UNCHANGED inc  \* "se deshizo: previous -> harness"
              [] OTHER ->
                   jr' = "none" /\ UNCHANGED <<file, prev, inc>>          \* "harness/ ya esta en su lugar"
  /\ UNCHANGED <<updVars, hk, sigVars>>

\* El arranque siguiente, con el candado (release.js startup): harness/ dice otra version que el estado. Lo lee como
\* "el respaldo volvio atras": anota la del estado como fallida (no se reintenta sola) y adopta la del arbol.
Reconcile ==
  /\ Release /\ upd \in {"done", "blocked"} /\ jr = "none"
  /\ Tree # 0 /\ Tree # stVer
  /\ failedVer' = stVer /\ stVer' = Tree
  /\ UNCHANGED <<treeVars, upd, judge, judged, boot, bootV, hk, sigVars>>

\* El arreglo de la copia fija: el arranque, con el codigo nuevo y su salud en verde, rehace la copia con SU lista,
\* como ya hace cmdStartup con places.json (writePlaces). Hoy ningun arranque la toca.
Recopy ==
  /\ StartupRecopies /\ upd \in {"done", "blocked"} /\ jr = "none" /\ stVer = Tree
  /\ (boot # List(Tree) \/ bootV # Tree)
  /\ boot' = List(Tree) /\ bootV' = Tree
  /\ UNCHANGED <<treeVars, upd, judge, judged, stVer, failedVer, hk, sigVars>>

\* Un gancho de una sesion viva arranca: settings.json lo lanza como "node <arbol>/scripts/hooks/<gancho>.js" (o con
\* node-missing-launcher.sh delante, que mira solo el interprete). Sin su archivo, node sale 1 (o bash 127) y la
\* herramienta deja pasar sin anotarlo (hook-failure-policy.json sin_node_sin_lanzador; owner-approvals.js
\* ganchoDelArnesSinArchivo: "no corre nada").
HookStart ==
  /\ "gancho" \in Parts /\ hk.pc = "idle"
  /\ hk' = IF file["entry"] = 0 THEN [pc |-> "done", e |-> 0, l |-> 0]
           ELSE [pc |-> "loaded", e |-> file["entry"], l |-> 0]
  /\ UNCHANGED <<treeVars, updVars, sigVars>>

\* Despues carga su biblioteca con un require perezoso, por ruta relativa a su __dirname. En "links" Node arranco el
\* gancho desde la ruta real (versions/<v>): la biblioteca es la de su misma version. En los otros, la que haya ahora.
HookLoad ==
  /\ hk.pc = "loaded"
  /\ hk' = [hk EXCEPT !.pc = "done", !.l = IF Move = "links" THEN hk.e ELSE file["lib"]]
  /\ UNCHANGED <<treeVars, updVars, sigVars>>

-----------------------------------------------------------------------------
(* La firma (SignatureToday.tla, en corto): el freno niega y arma el       *)
(* cuadro, el dueno hace click, la sesion repite y el freno valida.        *)

Cur == file["entry"]   \* la version del codigo del freno, con el arbol entero

\* owner-approval-record.js anota el click con la pregunta que se mostro (la que armo el codigo de entonces)
Click(i) ==
  /\ "firma" \in Parts /\ owner = "presente" /\ shown # 0 /\ ~answered /\ ~applied
  /\ clk[i].st = "none" /\ \A j \in Clicks : j < i => clk[j].st # "none"
  /\ clk' = [clk EXCEPT ![i] = [st |-> "libre", f |-> shown]]
  /\ answered' = TRUE
  /\ UNCHANGED <<treeVars, updVars, hk, shown, told, applied, owner, sigAt>>

\* La sesion corre (o repite) el comando. owner-window.js decidir -> aprobacionExplicita -> owner-approvals.js buscar
\* arma el cuadro con el codigo de ahora y valida contra el: un click sobre la misma pregunta firma (consumir). Si no,
\* negarConElCuadro niega con el cuadro nuevo. El click a la pregunta de antes: con otro codigo en el sello,
\* LO_MOSTRADO_CAMBIO ("decile a la persona en una linea que su click ... no firmo nada"); con el mismo codigo y otro
\* texto, clickEnLaTranscripcion da PREGUNTA_CAMBIADA ("hace falta un click nuevo"), que no pide decirselo.
Repeat ==
  /\ "firma" \in Parts /\ ~applied /\ Whole
  /\ IF \E i \in Clicks : clk[i].st = "libre" /\ clk[i].f = Cur
       THEN \E i \in Clicks :
              /\ clk[i].st = "libre" /\ clk[i].f = Cur
              /\ clk' = [clk EXCEPT ![i].st = "usada"]
              /\ applied' = TRUE /\ sigAt' = Cur
              /\ UNCHANGED <<shown, answered, told>>
       ELSE LET stale == {i \in Clicks : clk[i].st = "libre" /\ clk[i].f # Cur}
            IN /\ shown' = Cur /\ answered' = FALSE
               /\ told' = IF SealChanges \/ TellChanged THEN told \cup stale ELSE told
               /\ UNCHANGED <<clk, applied, sigAt>>
  /\ UNCHANGED <<treeVars, updVars, hk, owner>>

OwnerMoves ==
  /\ "firma" \in Parts /\ OwnerLeaves
  /\ owner' = IF owner = "presente" THEN "ausente" ELSE "presente"
  /\ UNCHANGED <<treeVars, updVars, hk, shown, answered, clk, told, applied, sigAt>>

-----------------------------------------------------------------------------
Next ==
  \/ UpdStep \/ Repair \/ Reconcile \/ Recopy
  \/ HookStart \/ HookLoad
  \/ \E i \in Clicks : Click(i)
  \/ Repeat \/ OwnerMoves

Spec == Init /\ [][Next]_vars

\* La actualizacion avanza, el arranque siguiente llega, el gancho termina y la sesion vuelve a pedir. El dueno que
\* vuelve una y otra vez termina contestando el cuadro (justicia fuerte). No es justo: que una sesion arranque justo
\* durante el cambio, ni que el dueno vuelva.
FairSpec ==
  /\ Spec
  /\ WF_vars(UpdStep) /\ WF_vars(Reconcile) /\ WF_vars(Recopy) /\ WF_vars(HookLoad)
  /\ WF_vars(Repeat) /\ SF_vars(\E i \in Clicks : Click(i))

-----------------------------------------------------------------------------
(* Las propiedades. Cada una se corre sola (un .cfg por propiedad).        *)

\* Ningun gancho arranca sin su archivo (si pasa, no corre y la herramienta deja pasar)
HookFindsFile == hk.pc = "done" => hk.e # 0

\* Ningun gancho carga archivos de dos versiones (o uno a medio escribir)
HookOneVersion == (hk.pc = "done" /\ hk.e # 0) => hk.l = hk.e

\* La salud que acepta la version nueva es la de la version que corria, la que se sabe sana (preloadRecovery)
KnownSaneJudge == upd \in {"judged", "done"} => judge = 1

\* Terminada la actualizacion, el arbol no queda en una version que la salud de la actualizacion no juzgo
NoUnjudgedTree == (upd \in {"done", "blocked"} /\ Tree = 2) => judged = 2

\* Liveness: la version nueva termina instalada, y el estado lo sabe
NewVersionLands == <>[](Tree = 2 /\ stVer = 2)

\* Liveness: la copia fija de arranque termina igual a la del arbol: su version y la lista de ESE codigo
FixedCopyCatchesUp == <>[](boot = List(Tree) /\ bootV = Tree)

\* Un click dado sobre un cuadro de una version nunca firma con el codigo de otra
OldClickSignsNothing == \A i \in Clicks : clk[i].st = "usada" => clk[i].f = sigAt

\* Un click que ya no puede firmar: libre, sobre un cuadro que armo otra version que la del arbol de ahora
Stale(i) == clk[i].st = "libre" /\ Whole /\ clk[i].f # Cur

\* Liveness: la persona se entera de que ese click no firmo nada (o la firma entra con otro)
OldClickTold == \A i \in Clicks : Stale(i) ~> (i \in told \/ applied)

\* Liveness: ninguna firma queda pedida para siempre por el cambio de version (con el dueno presente)
SignatureEnds == <>applied
=============================================================================
