#!/usr/bin/env node
'use strict';
// on-activity.js — hook PostToolUse de Solidtime (de fondo): cada uso de una herramienta anota la última actividad de la
// sesión, sin llamar a la API. La lógica, en hook-event.js.

try { require('../../../scripts/lib/script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
require('./hook-event.js').run('activity');
