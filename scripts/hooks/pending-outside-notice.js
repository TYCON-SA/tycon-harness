#!/usr/bin/env node
'use strict';
// Gancho retirado: el arnés ya no lo registra. Lee la entrada entera y sale 0 sin decir nada, para las sesiones y los
// registros de una versión anterior, que todavía lo nombran mientras la máquina se actualiza.
// Se borra cuando ninguna máquina tenga la versión 2026.12.23.61 o una anterior: es la última que lo registra.
try { require('fs').readFileSync(0); } catch (_) { /* sin entrada */ }
