#!/usr/bin/env node
'use strict';
// Gancho retirado: lo deja el aplicador en la copia instalada para las sesiones abiertas antes de retirarlo.
// Lee la entrada entera y sale 0 sin decir nada.
try { require('fs').readFileSync(0); } catch (_) { /* sin entrada */ }
