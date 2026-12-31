----------------------------- MODULE ProdApproval -----------------------------
(***************************************************************************)
(* El permiso de un solo uso de produccion: una sesion pide una sentencia  *)
(* por la puerta, la persona la aprueba con un click en el cuadro de la    *)
(* sesion y la puerta la corre una vez.                                    *)
(*                                                                         *)
(* La puerta (scripts/production/tycon-prod-sql) llama, antes de leer la   *)
(* clave, a session-approval.js (aprobar_en_la_sesion, :355-390). Ese      *)
(* guion busca el click (owner-approvals.js buscar), mira que no tenga mas *)
(* de 10 minutos y lo gasta (consumir). Con 0 la puerta sigue: mira el     *)
(* Llavero, abre el firewall si hace falta, lee la clave, anota en         *)
(* production.log que empieza («start», log_start), corre la sentencia y   *)
(* anota su final con la misma corrida («run»).                            *)
(*                                                                         *)
(* El cuadro siguiente para la misma consulta, de cualquier sesion, avisa  *)
(* si una quedo sin su final (session-approval.js unfinishedRun): pudo     *)
(* haber corrido, y la persona lo comprueba antes de aprobar otra vez.     *)
(* Avisa y no frena. Un final deja atras su corrida y las iguales que      *)
(* empezaron antes que ella.                                               *)
(*                                                                         *)
(* El codigo del cuadro (session-approval.js codigoDe, :66-70) es la       *)
(* huella de la forma, el servidor, la sentencia, el tope de filas y la    *)
(* sesion. En el modelo, una consulta Q es todo eso menos la sesion: otra  *)
(* sentencia, otro servidor u otro tope de filas son otra Q. El aviso del  *)
(* codigo mira menos: el servidor y la huella de la sentencia               *)
(* (unfinishedRun, :79-106), asi que tambien avisa entre topes de filas y   *)
(* formas distintas. Avisa de mas, nunca de menos.                          *)
(*                                                                         *)
(* El click vale para la pregunta entera (buscar compara el texto): una    *)
(* pregunta con aviso y la misma sin aviso piden clicks distintos. En el    *)
(* modelo, el cuadro y el click guardan si la pregunta avisaba (w).        *)
(*                                                                         *)
(* El proceso de la herramienta: el click propio vale solo si lo anoto el  *)
(* mismo proceso que lanza la puerta (owner-approvals.js:1943,             *)
(* mismaHerramienta, numero y hora de inicio); el de la pestana de la      *)
(* coordinadora, solo si su proceso sigue vivo (procesoQueLaAnoto,         *)
(* :1566-1586). Un reinicio cambia los procesos de todas: en el modelo,    *)
(* los dos casos son "el click es de este arranque" (boot).                *)
(*                                                                         *)
(* Lo que queda en el disco sobrevive al reinicio: los clicks anotados     *)
(* (~/.tycon/state/owner-approvals/<sesion>.jsonl) y los gastados          *)
(* (owner-approvals/usadas/<id>). Lo que la puerta tiene en memoria muere  *)
(* con ella.                                                               *)
(*                                                                         *)
(* Fault: una falla puesta a proposito, para comprobar que el chequeo la   *)
(* ve. "ninguna" es el codigo de hoy.                                      *)
(*   "sin-candado": gastar no es atomico (sin la marca 'wx').              *)
(*   "sin-codigo": el click no esta atado a la consulta ni a la sesion.    *)
(*   "sin-proceso": no se mira que el click sea de este arranque.          *)
(*   "sin-vencer": no se mira la edad del click.                           *)
(*   "error-pasa": "no pude verificar" deja correr la sentencia.           *)
(*   "sin-aviso": el cuadro no avisa de una que quedo sin su final.        *)
(*   "solo-su-sesion": avisa solo si la que quedo es de la misma sesion.   *)
(*   "inicio-falla-pasa": sin poder anotar que empieza, corre igual.       *)
(*                                                                         *)
(* Fuera del modelo: el cuadro del sistema (la puerta desde la terminal,   *)
(* sin sesion), que contesta la persona en la Mac; que el click sea de la  *)
(* persona (lo cuida owner-approvals.js validarEnClaude); una sesion que   *)
(* se hace pasar por otra cambiando CLAUDE_CODE_SESSION_ID (el freno no    *)
(* deja una variable delante de la puerta ni encadenar comandos); el       *)
(* catalogo que cambia entre el click y la consulta (la base y el puerto   *)
(* salen de el y no del codigo); un subagente (el freno lo frena con       *)
(* cualquier forma de la puerta: aca cuenta como otra puerta de la misma   *)
(* sesion).                                                                *)
(***************************************************************************)
EXTENDS Naturals, FiniteSets, TLC

CONSTANTS Sessions,  \* las sesiones de Claude Code
          Queries,    \* servidor + sentencia + tope de filas + forma
          Gates,      \* puertas que pueden correr a la vez (de una sesion o de varias)
          MaxClicks,  \* cuantos clicks puede dar la persona
          Ttl,        \* VENCE_MIN, en pasos del reloj
          MaxTime,    \* hasta donde avanza el reloj
          MaxBoot,    \* cuantos reinicios
          Crash,      \* TRUE: una puerta puede morir en cualquier paso
          Fault       \* "ninguna" | "sin-candado" | "sin-codigo" | "sin-proceso" | "sin-vencer" | "error-pasa"
                      \* | "sin-aviso" | "solo-su-sesion" | "inicio-falla-pasa"

NoClick == 0
Ids == 1..MaxClicks

VARIABLES clicks,   \* los clicks anotados, 1..n: [s, q, w, t, boot]
          used,     \* los gastados (usadas/<id>)
          asked,    \* los cuadros que la sesion mostro y la persona no contesto: <<s, q, w>> (w: la pregunta avisaba)
          gate,     \* cada puerta: [st, s, q, c]
          now,      \* el reloj
          boot,     \* el arranque de la maquina
          runs,     \* fantasma: cuantas veces corrio la sentencia con cada click
          started,  \* los clicks con su «start» en production.log
          open,     \* los «start» sin su final, ni uno igual que empezo despues y termino
          seq,      \* el orden de cada «start» en production.log
          nseq,     \* cuantos «start» hay
          logged,   \* los clicks con su renglon final en production.log
          told,     \* los clicks gastados cuya puerta dijo que no corrio la sentencia
          foreign,  \* fantasma: corrio una sentencia que el click no aprobaba (otra consulta, otra sesion, sin click)
          stale,    \* fantasma: corrio con un click vencido o de antes de un reinicio
          blind     \* fantasma: la persona aprobo otra vez sin aviso con una igual que pudo haber corrido

vars == <<clicks, used, asked, gate, now, boot, runs, started, open, seq, nseq, logged, told, foreign, stale, blind>>
log == <<started, open, seq, nseq, logged>>

Idle == [st |-> "idle", s |-> "-", q |-> "-", c |-> NoClick]
NClicks == Cardinality(DOMAIN clicks)

TypeOK ==
  /\ used \subseteq Ids /\ logged \subseteq Ids /\ told \subseteq Ids
  /\ started \subseteq Ids /\ open \subseteq started /\ seq \in [Ids -> 0..MaxClicks] /\ nseq \in 0..MaxClicks
  /\ asked \subseteq (Sessions \X Queries \X BOOLEAN)
  /\ now \in 0..MaxTime /\ boot \in 0..MaxBoot
  /\ runs \in [Ids \cup {NoClick} -> 0..2]
  /\ foreign \in BOOLEAN /\ stale \in BOOLEAN /\ blind \in BOOLEAN

Init ==
  /\ clicks = [i \in {} |-> 0] /\ used = {} /\ asked = {}
  /\ gate = [g \in Gates |-> Idle]
  /\ now = 0 /\ boot = 0
  /\ runs = [i \in Ids \cup {NoClick} |-> 0]
  /\ started = {} /\ open = {} /\ seq = [i \in Ids |-> 0] /\ nseq = 0
  /\ logged = {} /\ told = {} /\ foreign = FALSE /\ stale = FALSE /\ blind = FALSE

Holding(c) == \E g \in Gates : gate[g].c = c /\ gate[g].st \in {"spent", "started", "ran"}

\* El aviso de la pregunta, al armarla (session-approval.js:170, unfinishedRun :79-106): un «start» de la misma consulta
\* sin su final, de cualquier sesion.
Warns(s, q) ==
  /\ Fault # "sin-aviso"
  /\ \E c \in open : clicks[c].q = q /\ (Fault # "solo-su-sesion" \/ clicks[c].s = s)

\* Una igual que pudo haber corrido y nadie sabe si termino: corrio, no tiene su final, su puerta ya no esta, y ninguna
\* igual que empezo despues termino (esa la aprobo la persona despues de que esta empezara).
MayHaveRun(q) ==
  \E c \in DOMAIN clicks :
    /\ clicks[c].q = q /\ runs[c] > 0 /\ c \notin logged /\ ~Holding(c)
    /\ ~\E d \in logged : clicks[d].q = q /\ seq[d] > seq[c]

\* buscar + la edad: el click vale para la puerta de la sesion s que pide q
\*   la pregunta entera: buscar compara su texto, con o sin aviso (owner-approvals.js clickEnLaTranscripcion, :1288)
\*   el codigo: el sello del click nombra la sesion y el codigo (el mismo renglon)
\*   sin usar: owner-approvals.js:1936 (usada)
\*   de este arranque: :1943 (mismaHerramienta) o :2023 (procesoQueLaAnoto, el de la coordinadora)
\*   10 minutos: session-approval.js:179-180
Valid(c, s, q) ==
  /\ c \notin used
  /\ Fault = "sin-codigo" \/ (clicks[c].s = s /\ clicks[c].q = q)
  /\ clicks[c].w = Warns(s, q)
  /\ Fault = "sin-proceso" \/ clicks[c].boot = boot
  /\ Fault = "sin-vencer" \/ now - clicks[c].t <= Ttl

\* La puerta arranca con la sentencia q de la sesion s (CLAUDE_CODE_SESSION_ID, tycon-prod-sql:356) y llama al
\* verificador (:370). Con un click valido sigue a gastarlo; sin el, imprime la pregunta para el cuadro (session-approval.js
\* :178 o :180, pedido) y sale 2 (tycon-prod-sql:384-386): la sesion le muestra el cuadro a la persona.
\* Sigue con un click dado sin aviso mientras una igual pudo haber corrido: blind.
Begin(g, s, q) ==
  /\ gate[g].st = "idle"
  /\ IF \E c \in DOMAIN clicks : Valid(c, s, q)
       THEN \E c \in DOMAIN clicks :
              /\ Valid(c, s, q)
              /\ gate' = [gate EXCEPT ![g] = [st |-> "checked", s |-> s, q |-> q, c |-> c]]
              /\ stale' = (stale \/ now - clicks[c].t > Ttl \/ clicks[c].boot # boot)
              /\ blind' = (blind \/ (MayHaveRun(q) /\ ~clicks[c].w))
              /\ UNCHANGED asked
       ELSE /\ asked' = asked \cup {<<s, q, Warns(s, q)>>}
            /\ UNCHANGED <<gate, stale, blind>>
  /\ UNCHANGED <<clicks, used, now, boot, runs, log, told, foreign>>

\* La falla puesta "error-pasa": el verificador no pudo leer algo y la puerta sigue igual, sin click.
VerifyErrorPasses(g, s, q) ==
  /\ Fault = "error-pasa" /\ gate[g].st = "idle"
  /\ gate' = [gate EXCEPT ![g] = [st |-> "spent", s |-> s, q |-> q, c |-> NoClick]]
  /\ UNCHANGED <<clicks, used, asked, now, boot, runs, log, told, foreign, stale, blind>>

\* La persona contesta "Si, aprobar" en el cuadro que le mostraron (con su aviso, o sin el), en la pestana de la sesion
\* o en la de la coordinadora. El gancho lo anota con la hora y el proceso que lo vio (owner-approval-record.js:49 y :254;
\* owner-approvals.js anotar, :905-910).
Click(s, q, w) ==
  /\ <<s, q, w>> \in asked /\ NClicks < MaxClicks
  /\ clicks' = [i \in 1..(NClicks + 1) |-> IF i <= NClicks THEN clicks[i] ELSE [s |-> s, q |-> q, w |-> w, t |-> now, boot |-> boot]]
  /\ asked' = asked \ {<<s, q, w>>}
  /\ UNCHANGED <<used, gate, now, boot, runs, log, told, foreign, stale, blind>>

\* consumir (session-approval.js:181; owner-approvals.js:932-941): crea usadas/<id> con la marca 'wx', que el sistema
\* operativo hace de a uno. Si ya estaba, la puerta pide el cuadro de nuevo ("esa aprobacion ya la uso otra firma",
\* session-approval.js:182) y sale 2.
Consume(g) ==
  /\ gate[g].st = "checked"
  /\ IF gate[g].c \notin used \/ Fault = "sin-candado"
       THEN /\ used' = used \cup {gate[g].c}
            /\ gate' = [gate EXCEPT ![g].st = "spent"]
            /\ UNCHANGED asked
       ELSE /\ asked' = asked \cup {<<gate[g].s, gate[g].q, Warns(gate[g].s, gate[g].q)>>}
            /\ gate' = [gate EXCEPT ![g] = Idle]
            /\ UNCHANGED used
  /\ UNCHANGED <<clicks, now, boot, runs, log, told, foreign, stale, blind>>

\* Gastado el click, la puerta mira el Llavero, abre el firewall si hace falta y lee la clave (tycon-prod-sql:1274-1314).
\* Si algo de eso falla, sale con muere (:99), que dice por que no corrio. Nada corrio: no hay nada que avisar.
Fail(g) ==
  /\ gate[g].st = "spent"
  /\ told' = told \cup ({gate[g].c} \ {NoClick})
  /\ gate' = [gate EXCEPT ![g] = Idle]
  /\ UNCHANGED <<clicks, used, asked, now, boot, runs, log, foreign, stale, blind>>

\* Justo antes del cliente anota «start» con su corrida (log_start, tycon-prod-sql:169-175, llamado en :1363).
Start(g) ==
  /\ gate[g].st = "spent"
  /\ LET c == gate[g].c IN
       IF c = NoClick
         THEN UNCHANGED log
         ELSE /\ started' = started \cup {c} /\ open' = open \cup {c}
              /\ nseq' = nseq + 1 /\ seq' = [seq EXCEPT ![c] = nseq + 1]
              /\ UNCHANGED logged
  /\ gate' = [gate EXCEPT ![g].st = "started"]
  /\ UNCHANGED <<clicks, used, asked, now, boot, runs, told, foreign, stale, blind>>

\* Sin poder anotarlo, muere diciendo que no la corre (:174). La falla puesta "inicio-falla-pasa" sigue igual, sin anotar.
StartFails(g) ==
  /\ gate[g].st = "spent"
  /\ IF Fault = "inicio-falla-pasa"
       THEN /\ gate' = [gate EXCEPT ![g].st = "started"] /\ UNCHANGED told
       ELSE /\ told' = told \cup ({gate[g].c} \ {NoClick}) /\ gate' = [gate EXCEPT ![g] = Idle]
  /\ UNCHANGED <<clicks, used, asked, now, boot, runs, log, foreign, stale, blind>>

\* El cliente corre la sentencia (tycon-prod-sql:1364). El tope de 2 corridas por click solo hace finito el modelo:
\* NoDoubleUse ya mira la segunda.
Run(g) ==
  /\ gate[g].st = "started" /\ runs[gate[g].c] < 2
  /\ LET c == gate[g].c IN
       /\ runs' = [runs EXCEPT ![c] = @ + 1]
       /\ foreign' = (foreign \/ c = NoClick \/ clicks[c].s # gate[g].s \/ clicks[c].q # gate[g].q)
  /\ gate' = [gate EXCEPT ![g].st = "ran"]
  /\ UNCHANGED <<clicks, used, asked, now, boot, log, told, stale, blind>>

\* La puerta anota el final con la misma corrida y sale (tycon-prod-sql:1396-1397). Para el aviso, el final deja atras su
\* corrida y las iguales que empezaron antes (session-approval.js unfinishedRun, el filtro por orden).
Log(g) ==
  /\ gate[g].st = "ran"
  /\ LET c == gate[g].c IN
       IF c = NoClick
         THEN UNCHANGED <<logged, open>>
         ELSE /\ logged' = logged \cup {c}
              /\ open' = {d \in open : ~(clicks[d].q = clicks[c].q /\ seq[d] <= seq[c])}
  /\ gate' = [gate EXCEPT ![g] = Idle]
  /\ UNCHANGED <<clicks, used, asked, now, boot, runs, started, seq, nseq, told, foreign, stale, blind>>

\* La puerta muere en cualquier paso (la matan, el tope de la consola, la maquina se duerme). Lo que tenia en memoria se
\* pierde; lo que escribio en el disco queda.
Die(g) ==
  /\ Crash /\ gate[g].st # "idle"
  /\ gate' = [gate EXCEPT ![g] = Idle]
  /\ UNCHANGED <<clicks, used, asked, now, boot, runs, log, told, foreign, stale, blind>>

\* Pasa el tiempo.
Tick == /\ now < MaxTime /\ now' = now + 1 /\ UNCHANGED <<clicks, used, asked, gate, boot, runs, log, told, foreign, stale, blind>>

\* La maquina se reinicia: mueren las puertas y los procesos de las sesiones; las sesiones se retoman con otro proceso.
\* Los cuadros mostrados siguen en la conversacion, y production.log en el disco.
Reboot ==
  /\ boot < MaxBoot /\ boot' = boot + 1
  /\ gate' = [g \in Gates |-> Idle]
  /\ UNCHANGED <<clicks, used, asked, now, runs, log, told, foreign, stale, blind>>

Next ==
  \/ \E g \in Gates, s \in Sessions, q \in Queries : Begin(g, s, q) \/ VerifyErrorPasses(g, s, q)
  \/ \E s \in Sessions, q \in Queries, w \in BOOLEAN : Click(s, q, w)
  \/ \E g \in Gates : Consume(g) \/ Fail(g) \/ Start(g) \/ StartFails(g) \/ Run(g) \/ Log(g) \/ Die(g)
  \/ Tick \/ Reboot

Spec == Init /\ [][Next]_vars

\* Las sesiones, las consultas y las puertas son intercambiables: ningun paso ni ninguna propiedad mira cual es cual. Con
\* SYMMETRY, TLC recorre uno solo de los estados que son iguales salvo esos nombres. Vale para las invariantes.
Symmetry == Permutations(Sessions) \cup Permutations(Queries) \cup Permutations(Gates)

(* Propiedades *)
\* un click hace correr la sentencia a lo sumo una vez, tambien con dos puertas a la vez
NoDoubleUse == \A c \in Ids : runs[c] <= 1
\* toda sentencia que corre la aprobo un click de la persona para esa misma consulta y esa misma sesion
OnlyWhatWasApproved == ~foreign
\* ninguna corre con un click de mas de 10 minutos ni con uno de antes de un reinicio
NoStaleUse == ~stale
\* un click gastado no se vuelve a aprobar a ciegas: si su sentencia pudo haber corrido sin que nadie sepa si termino,
\* ninguna puerta sigue con un click dado sobre una pregunta sin el aviso, de cualquier sesion
SpentAccounted == ~blind
\* toda sentencia que corrio queda en production.log, aunque la puerta muera: por lo menos su «start»
RunLogged == \A c \in Ids : runs[c] > 0 => c \in started
==============================================================================
