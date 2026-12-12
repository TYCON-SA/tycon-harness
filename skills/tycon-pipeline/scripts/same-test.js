#!/usr/bin/env node
'use strict';
if (require.main === module) { try { require('./lib/node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
if (require.main === module) try { require('./lib/script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
/**
 * same-test.js — anota que la evidencia en vivo de un criterio sigue siendo la misma prueba aunque cambió su guion, con
 * su motivo. La matriz deja de avisar por ese cambio de guion. La anota la coordinadora viva desde su sesión o, sin
 * coordinadora viva, el dev desde su terminal (lib/same-test.js).
 *
 *   node same-test.js <historia> --ac <n> --from <guion> --to <guion> --reason <texto>
 *
 * Salida: 0 anotada · 1 no la puede anotar quien la pide (o no se confirmó) · 2 uso.
 */
if (require.main === module) require('./lib/same-test.js').cmd(process.argv.slice(2));
