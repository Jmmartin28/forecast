/* cargas.js — Cargas de datos reales: extracto de SAP y ocupación.

   Convierte las filas de los ficheros (leídas con FCXlsx) en celdas del forecast
   (hotel × línea de la Hoja de trabajo × mes) con las MISMAS reglas que la app de
   Presupuestos, y prepara los borradores de operación (avance o cierre) con su cuadre:

     sucursal ──crosswalk──▶ hotel/sociedad ──(sociedad 30 = plan SHG)──▶ plan
     (cuenta [corregida], plan) ──plan de cuentas──▶ nodo USALI ──jerarquía──▶ línea del hotel
     importe de la línea = Σ cuentas de su subárbol; los ingresos cambian de signo
     (en SAP el ingreso es negativo).

   Nada se carga a ciegas. Cada importe del fichero acaba en UNA de estas partidas y su
   suma tiene que ser el total del fichero al céntimo:
     - cargado:        va al forecast.
     - excluido:       sucursal fuera del forecast por decisión del usuario.
     - eliminar:       sucursal marcada ELIMINAR en el crosswalk (residual).
     - fueraPerimetro: hotel que no está en el perímetro del P0.
     - fueraAmbito:    dato de un hotel o bloque que no se ha elegido cargar.
     - pendiente:      no se sabe dónde va (sucursal o cuenta sin mapear...). BLOQUEA la
                       carga salvo que el usuario la acepte expresamente (queda anotado).
   Los importes se suman en céntimos enteros: el cuadre es exacto, sin errores de coma.

   Funciona en el navegador (window.FCCargas) y en Node (module.exports). */
(function (raiz, fabrica) {
  "use strict";
  if (typeof module === "object" && module.exports) {
    module.exports = fabrica(require("./motor.js"), require("./estado.js"), require("./forecast.js"), require("./operaciones.js"));
  } else raiz.FCCargas = fabrica(raiz.FCMotor, raiz.FCEstado, raiz.FCForecast, raiz.FCOperaciones);
})(typeof self !== "undefined" ? self : this, function (Motor, Estado, Forecast, Operaciones) {
  "use strict";

  var N = Motor.N_MESES, OCU = Motor.OCUPACION, Err = Estado.ErrorOperacion;
  var FORMATO_MAESTROS = "SHG_FORECAST_MAESTROS";
  var MESES_SAP = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
  var MESES_OCU = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
  var PARTIDAS = ["cargado", "excluido", "eliminar", "fueraPerimetro", "fueraAmbito", "pendiente"];
  var FORMAS_SOCIETARIAS = /\b(s l u|s l|sl|s a|sa|slu)\b/g;

  /** Normaliza un nombre igual que `normalizar_nombre` de Python (src/utils.py). */
  function normalizar(texto) {
    if (texto === null || texto === undefined || String(texto).trim() === "") return "";
    var s = String(texto).trim().toLowerCase().normalize("NFD").replace(/\p{Mn}/gu, "");
    s = s.replace(/[.,_]/g, " ").replace(FORMAS_SOCIETARIAS, "");
    return s.replace(/\s+/g, " ").trim();
  }

  var aCentimos = function (x) { return Math.round(x * 100); };
  var esNumero = function (x) { return typeof x === "number" && isFinite(x); };

  /* ---------------- Maestros ---------------- */

  /** Comprueba que el JSON de maestros tiene la estructura esperada. */
  function validarMaestros(m) {
    if (!m || m.formato !== FORMATO_MAESTROS) throw Err("El fichero de maestros no es " + FORMATO_MAESTROS);
    ["sucursales", "excluidas", "cuentas", "usaliPadre", "ocupacion", "correccionesCuenta", "planShg"].forEach(function (k) {
      if (!m[k] || typeof m[k] !== "object") throw Err("Maestros incompletos: falta " + k);
    });
    if (m.ocupacionFueraCartera !== undefined && (!m.ocupacionFueraCartera || typeof m.ocupacionFueraCartera !== "object")) {
      throw Err("Maestros: ocupacionFueraCartera no válido");
    }
    return m;
  }

  /** Línea de la Hoja de trabajo de un hotel que recoge un nodo USALI (o null). */
  function lineaDeNodo(p0, maestros, h, nodo) {
    var cache = p0._lineas || {}, clave = h + "|" + nodo;
    if (!p0._lineas) Object.defineProperty(p0, "_lineas", { value: cache, enumerable: false });
    if (clave in cache) return cache[clave];
    var idx = Estado.indice(p0)[h], actual = String(nodo), pasos = 0, linea = null;
    while (actual !== undefined && pasos++ < 100) {
      if (idx && idx[actual]) { linea = actual; break; }
      var padre = maestros.usaliPadre[actual];
      if (padre === undefined || String(padre) === actual) break;
      actual = String(padre);
    }
    cache[clave] = linea;
    return linea;
  }

  /* ---------------- Lectura de filas ---------------- */

  /** Índice de la fila de cabecera que contiene todas las columnas pedidas. */
  function buscarCabecera(filas, requeridas, origen) {
    for (var i = 0; i < Math.min(filas.length, 50); i++) {
      var f = (filas[i] || []).map(function (c) { return typeof c === "string" ? c.trim() : c; });
      if (requeridas.every(function (r) { return f.indexOf(r) !== -1; })) return { fila: i, cols: f };
    }
    throw Err("No se encuentra la cabecera en " + origen + ": faltan columnas " + requeridas.join(", "));
  }

  function anioDe(v) {
    var n = typeof v === "string" ? Number(v.trim()) : v;
    return esNumero(n) && Math.floor(n) === n ? n : null;
  }

  function cuentaDe(v) {
    if (esNumero(v)) return String(Math.round(v));
    var s = v === null || v === undefined ? "" : String(v).trim();
    return /^\d+(\.0+)?$/.test(s) ? s.replace(/\.0+$/, "") : (s || null);
  }

  /** Importe de un mes: número, vacío (= 0) o error con la fila. */
  function importe(v, fila, columna, errores) {
    if (v === null || v === undefined || v === "") return 0;
    if (esNumero(v)) return v;
    errores.push("Fila " + fila + ", " + columna + ": valor no numérico (" + (v && v.error ? v.error : String(v)) + ")");
    return 0;
  }

  /**
   * Interpreta las filas del extracto de SAP (formato Real<año>: Sucursal, Año, Account,
   * Enero..Diciembre). Se usa la PRIMERA columna "Sucursal" (sucursal/hotel); la segunda,
   * si existe, es la sociedad y solo es informativa. Las filas sin año son subtotales.
   * @returns {{registros: Array<{fila, sucursal, cuenta, anio, importes: number[]}>, errores: string[]}}
   */
  function interpretarSap(filas) {
    var cab = buscarCabecera(filas, ["Sucursal", "Año", "Account"].concat(MESES_SAP), "el extracto de SAP");
    var col = function (n) { return cab.cols.indexOf(n); };
    var iMes = MESES_SAP.map(col), registros = [], errores = [];
    for (var r = cab.fila + 1; r < filas.length; r++) {
      var f = filas[r] || [], numFila = r + 1, anioBruto = f[col("Año")];
      var importes = iMes.map(function (i, k) { return importe(f[i], numFila, MESES_SAP[k], errores); });
      var conImporte = importes.some(function (x) { return x !== 0; });
      if (anioBruto === null || anioBruto === undefined || anioBruto === "") {
        if (conImporte && (f[col("Account")] || f[col("Sucursal")])) errores.push("Fila " + numFila + ": tiene importes pero no año");
        continue;
      }
      var anio = anioDe(anioBruto), cuenta = cuentaDe(f[col("Account")]), sucursal = f[col("Sucursal")];
      if (anio === null) { errores.push("Fila " + numFila + ": año no válido (" + anioBruto + ")"); continue; }
      if (conImporte && (!cuenta || !sucursal)) { errores.push("Fila " + numFila + ": importes sin cuenta o sin sucursal"); continue; }
      if (conImporte) registros.push({ fila: numFila, sucursal: String(sucursal).trim(), cuenta: cuenta, anio: anio, importes: importes });
    }
    return { registros: registros, errores: errores };
  }

  var CONCEPTOS_OCU = { "habitaciones disponibles": "disponibles", "nº habitaciones ocupadas": "ocupadas", "nº clientes": "clientes" };

  /**
   * Interpreta las filas del fichero de ocupación (hoja Ocup<año>: Año-Hotel, AÑO, HOTEL,
   * CONCEPTO, ene..dic). Un mes vacío es "sin dato" (null); un 0 es cero.
   * @returns {{registros: Array<{fila, nombre, anio, concepto, valores: Array<number|null>}>, errores: string[]}}
   */
  function interpretarOcupacion(filas) {
    var cab = buscarCabecera(filas, ["AÑO", "HOTEL", "CONCEPTO"].concat(MESES_OCU), "el fichero de ocupación");
    var col = function (n) { return cab.cols.indexOf(n); }, registros = [], errores = [];
    for (var r = cab.fila + 1; r < filas.length; r++) {
      var f = filas[r] || [], numFila = r + 1, nombre = f[col("HOTEL")];
      if (nombre === null || nombre === undefined || String(nombre).trim() === "") continue;
      var concepto = CONCEPTOS_OCU[normalizar(f[col("CONCEPTO")])];
      if (!concepto) { errores.push("Fila " + numFila + ": concepto de ocupación desconocido (" + f[col("CONCEPTO")] + ")"); continue; }
      var anio = anioDe(f[col("AÑO")]);
      if (anio === null) { errores.push("Fila " + numFila + ": año no válido"); continue; }
      var valores = MESES_OCU.map(function (m) {
        var v = f[col(m)];
        if (v === null || v === undefined || v === "") return null;
        if (esNumero(v) && v >= 0) return v;
        errores.push("Fila " + numFila + ", " + m + ": valor de ocupación no válido (" + (v && v.error ? v.error : String(v)) + ")");
        return null;
      });
      registros.push({ fila: numFila, nombre: String(nombre).trim(), anio: anio, concepto: concepto, valores: valores });
    }
    return { registros: registros, errores: errores };
  }

  /* ---------------- Mapeo y cuadre ---------------- */

  function nuevaCuenta() {
    var c = { totalFichero: 0, celdas: {}, conDato: {}, detalle: {} };
    PARTIDAS.forEach(function (p) { c[p] = 0; c.detalle[p] = {}; });
    return c;
  }

  /** Anota céntimos en una partida, con su motivo para el informe. */
  function anotar(cuenta, partida, motivo, centimos) {
    cuenta[partida] += centimos;
    cuenta.detalle[partida][motivo] = (cuenta.detalle[partida][motivo] || 0) + centimos;
  }

  /** Destino de un registro de SAP: {partida, motivo} o {hotel, linea, signo}. */
  function destinoSap(p0, maestros, reg, perimetro) {
    var suc = maestros.sucursales[normalizar(reg.sucursal)];
    if (!suc) {
      if (maestros.excluidas[normalizar(reg.sucursal)]) return { partida: "excluido", motivo: "Sucursal fuera del forecast: " + reg.sucursal };
      return { partida: "pendiente", motivo: "Sucursal sin crosswalk: " + reg.sucursal };
    }
    if (suc.ignorar) return { partida: "eliminar", motivo: "Sucursal ELIMINAR en el crosswalk: " + reg.sucursal };
    if (suc.idHotel === null || suc.idHotel === undefined) return { partida: "pendiente", motivo: "Sucursal sin hotel asignado en el crosswalk: " + reg.sucursal };
    var h = String(suc.idHotel);
    if (!perimetro[h]) return { partida: "fueraPerimetro", motivo: "Hotel " + h + " fuera del perímetro del forecast (" + reg.sucursal + ")" };
    var cuenta = maestros.correccionesCuenta[reg.cuenta] || reg.cuenta, nodo = maestros.cuentas[cuenta + "|" + suc.plan];
    if (nodo === undefined) return { partida: "pendiente", motivo: "Cuenta " + cuenta + " sin mapear en el plan " + suc.plan };
    var linea = lineaDeNodo(p0, maestros, h, nodo);
    if (!linea) return { partida: "pendiente", motivo: "Nodo USALI " + nodo + " (cuenta " + cuenta + ") sin línea en el hotel " + h };
    return { hotel: h, linea: linea, signo: p0.nodosIngreso.indexOf(Number(linea)) !== -1 ? -1 : 1 };
  }

  function perimetroDe(p0) {
    var r = {};
    p0.criterios.hoteles.forEach(function (h) { r[String(h)] = 1; });
    return r;
  }

  /**
   * Reparte el extracto de SAP en partidas y celdas para los meses y el ámbito pedidos.
   * @param {{anio: number, ambito: Object}} opciones ámbito = {hoteles?, bloques?, meses}.
   * @returns {Object} cuenta: {totalFichero, cargado, ..., celdas: {"h|linea|mes": céntimos firmados}, detalle}
   */
  function mapearSap(p0, maestros, registros, opciones) {
    var amb = Estado.resolverAmbito(p0, opciones.ambito), perimetro = perimetroDe(p0), cuenta = nuevaCuenta();
    var conceptos = {};
    amb.hoteles.forEach(function (h) { conceptos[h] = {}; amb.conceptos(h).forEach(function (c) { conceptos[h][c] = 1; }); });
    registros.forEach(function (reg) {
      if (reg.anio !== opciones.anio) return;
      var destino = destinoSap(p0, maestros, reg, perimetro);
      amb.meses.forEach(function (m) {
        var cts = aCentimos(reg.importes[m - 1]);
        if (!cts) return;
        cuenta.totalFichero += cts;
        cuenta.conDato[m] = 1;
        if (destino.partida) return anotar(cuenta, destino.partida, destino.motivo, cts);
        if (!conceptos[destino.hotel] || !conceptos[destino.hotel][destino.linea]) {
          return anotar(cuenta, "fueraAmbito", "Hotel " + destino.hotel + ", línea " + destino.linea + " fuera del ámbito elegido", cts);
        }
        anotar(cuenta, "cargado", "Hotel " + destino.hotel, cts);
        var clave = destino.hotel + "|" + destino.linea + "|" + m;
        cuenta.celdas[clave] = (cuenta.celdas[clave] || 0) + destino.signo * cts;
      });
    });
    return cuenta;
  }

  /**
   * Ocupación (habitaciones ocupadas) por hotel y mes, con el mapeo de nombres confirmado.
   * Los nombres de hoteles fuera de cartera (maestros.ocupacionFueraCartera) se ignoran.
   * @returns {{celdas: Object<string, number>, pendientes: string[], avisos: string[], fueraCartera: string[]}}
   */
  function mapearOcupacion(p0, maestros, registros, opciones) {
    var amb = Estado.resolverAmbito(p0, opciones.ambito), perimetro = perimetroDe(p0);
    var res = { celdas: {}, pendientes: [], avisos: [], fueraCartera: [] }, origenPorHotel = {};
    var fueraCartera = maestros.ocupacionFueraCartera || {};
    registros.forEach(function (reg) {
      if (reg.anio !== opciones.anio || reg.concepto !== "ocupadas") return;
      if (fueraCartera[normalizar(reg.nombre)]) { res.fueraCartera.push(reg.nombre); return; }   // no está en cartera: se ignora
      var conDato = amb.meses.some(function (m) { return reg.valores[m - 1] !== null; });
      var hotel = maestros.ocupacion[normalizar(reg.nombre)];
      if (hotel === undefined) {
        if (conDato && amb.meses.some(function (m) { return reg.valores[m - 1]; })) res.pendientes.push("Ocupación de '" + reg.nombre + "' sin hotel en el mapeo confirmado (fila " + reg.fila + ")");
        return;
      }
      var h = String(hotel);
      if (!perimetro[h]) { if (conDato) res.avisos.push("Ocupación de '" + reg.nombre + "': hotel " + h + " fuera del perímetro, no se carga"); return; }
      if (origenPorHotel[h]) throw Err("Dos filas de ocupación para el hotel " + h + ": '" + origenPorHotel[h] + "' y '" + reg.nombre + "'");
      origenPorHotel[h] = reg.nombre;
      if (amb.hoteles.indexOf(h) === -1 || amb.conceptos(h).indexOf(OCU) === -1) return;
      amb.meses.forEach(function (m) { if (reg.valores[m - 1] !== null) res.celdas[h + "|" + OCU + "|" + m] = reg.valores[m - 1]; });
    });
    amb.hoteles.forEach(function (h) {
      if (!origenPorHotel[h] && amb.conceptos(h).indexOf(OCU) !== -1 && tieneOcupacionP0(p0, h)) {
        res.avisos.push("El hotel " + h + " tiene ocupación en el presupuesto pero no viene en el fichero: mantiene la del criterio");
      }
    });
    return res;
  }

  function tieneOcupacionP0(p0, h) {
    var al = p0.criterios.alojamiento && p0.criterios.alojamiento[h];
    return !!(al && al.ocu && al.ocu.some(function (x) { return x; }));
  }

  /* ---------------- Preparación de la carga ---------------- */

  var euros = function (cts) { return cts / 100; };

  /** Detalle de partidas en euros, de mayor a menor importe absoluto. */
  function informePartidas(cuenta) {
    var r = { totalFichero: euros(cuenta.totalFichero), partidas: {}, detalle: {} };
    PARTIDAS.forEach(function (p) {
      r.partidas[p] = euros(cuenta[p]);
      r.detalle[p] = Object.keys(cuenta.detalle[p]).map(function (k) { return { motivo: k, importe: euros(cuenta.detalle[p][k]) }; })
        .sort(function (a, b) { return Math.abs(b.importe) - Math.abs(a.importe); });
    });
    var suma = PARTIDAS.reduce(function (a, p) { return a + cuenta[p]; }, 0);
    r.cuadre = { ok: suma === cuenta.totalFichero, diferencia: euros(suma - cuenta.totalFichero) };
    return r;
  }

  /** Valida y normaliza los parámetros comunes de una carga. */
  function validarPeticion(p0, p) {
    if (p.modo !== "avance" && p.modo !== "cierre") throw Err("Modo de carga no válido: " + p.modo + " (avance o cierre)");
    var a = p.ambito || {};
    if (!Array.isArray(a.meses) || !a.meses.length) throw Err("Indica los meses que se cargan");
    if (!p.sap && !p.ocupacion) throw Err("No hay ningún fichero que cargar");
    if (p.modo === "cierre" && !p.sap) throw Err("Un cierre exige el extracto de SAP del mes");
    if (p.modo === "cierre" && (a.bloques || a.nodos)) throw Err("Un cierre es del mes completo: no admite elegir bloques ni líneas");
    var anio = p.anio || p0.anio;
    if (!Number.isInteger(anio)) throw Err("Año de los datos no válido: " + p.anio);
    return { ambito: a, anio: anio };
  }

  /** Celdas de la carga (lista {hotel, concepto, mes, valor}) a partir de los mapas. */
  function listaCeldas(celdasSap, celdasOcu) {
    var lista = [];
    Object.keys(celdasSap).forEach(function (k) {
      var x = k.split("|");
      lista.push({ hotel: x[0], concepto: x[1], mes: Number(x[2]), valor: euros(celdasSap[k]) });
    });
    Object.keys(celdasOcu).forEach(function (k) {
      var x = k.split("|");
      lista.push({ hotel: x[0], concepto: OCU, mes: Number(x[2]), valor: celdasOcu[k] });
    });
    return lista;
  }

  /** Borradores de cierre: uno por mes, para los hoteles con datos en ese mes. */
  function borradoresCierre(p0, estado, peticion, celdas, informe) {
    var amb = Estado.resolverAmbito(p0, { hoteles: peticion.ambito.hoteles, meses: peticion.ambito.meses });
    return amb.meses.map(function (m) {
      var delMes = celdas.filter(function (c) { return c.mes === m; });
      var conDato = {};
      delMes.forEach(function (c) { if (c.concepto !== OCU) conDato[c.hotel] = 1; });
      var hoteles = amb.hoteles.filter(function (h) { return conDato[h]; });
      var sinDato = amb.hoteles.filter(function (h) { return !conDato[h]; });
      if (peticion.ambito.hoteles && sinDato.length) {
        informe.bloqueos.push("Mes " + m + ": se pidió cerrar hoteles sin ningún dato real: " + sinDato.join(", "));
      } else if (sinDato.length) {
        informe.avisos.push("Mes " + m + ": hoteles del perímetro sin datos en el fichero, NO se cierran: " + sinDato.join(", "));
      }
      if (!hoteles.length) { informe.bloqueos.push("Mes " + m + ": ningún hotel con datos que cerrar"); return null; }
      return Operaciones.cerrarMes(p0, estado, { hoteles: hoteles, mes: m, comentario: peticion.comentario || ("Cierre del mes " + m),
        celdas: delMes.filter(function (c) { return hoteles.indexOf(c.hotel) !== -1; }), origen: peticion.origen });
    });
  }

  /**
   * Prepara una carga de reales (SAP y/u ocupación) en modo avance o cierre.
   * No modifica nada: devuelve el informe (partidas, cuadre, pendientes, avisos, bloqueos)
   * y, si no hay bloqueos, los borradores a aplicar con FCEstado.aplicar.
   * @param {{modo: "avance"|"cierre", sap?: {registros, errores}, ocupacion?: {registros, errores},
   *          ambito: {hoteles?, bloques?, nodos?, meses}, anio?: number,
   *          aceptarPendientes?: boolean, origen?: Object, comentario?: string}} p
   * @returns {{ok: boolean, informe: Object, borradores: Object[]}}
   */
  function prepararCarga(p0, estado, maestros, p) {
    validarMaestros(maestros);
    var pet = validarPeticion(p0, p), opciones = { anio: pet.anio, ambito: pet.ambito };
    var informe = { modo: p.modo, anio: pet.anio, meses: pet.ambito.meses.slice(), sap: null, ocupacion: null,
      pendientes: [], avisos: [], bloqueos: [], celdas: 0 };
    if (pet.anio !== p0.anio) informe.avisos.push("Se cargan datos de " + pet.anio + " sobre el forecast " + p0.anio + " (modo prueba)");
    var celdasSap = {}, celdasOcu = {};
    if (p.sap) {
      p.sap.errores.forEach(function (e) { informe.bloqueos.push("Extracto SAP: " + e); });
      var cuenta = mapearSap(p0, maestros, p.sap.registros, opciones);
      informe.sap = informePartidas(cuenta);
      if (!informe.sap.cuadre.ok) informe.bloqueos.push("El reparto del extracto no cuadra con su total (" + informe.sap.cuadre.diferencia + " €)");
      pet.ambito.meses.forEach(function (m) { if (!cuenta.conDato[m]) informe.bloqueos.push("El extracto no trae ningún importe de " + pet.anio + " en el mes " + m); });
      informe.sap.detalle.pendiente.forEach(function (d) { informe.pendientes.push(d.motivo + ": " + d.importe.toFixed(2) + " €"); });
      celdasSap = cuenta.celdas;
    }
    if (p.ocupacion) {
      p.ocupacion.errores.forEach(function (e) { informe.bloqueos.push("Ocupación: " + e); });
      var ocu = mapearOcupacion(p0, maestros, p.ocupacion.registros, opciones);
      informe.ocupacion = { celdas: Object.keys(ocu.celdas).length, avisos: ocu.avisos, fueraCartera: ocu.fueraCartera };
      informe.pendientes = informe.pendientes.concat(ocu.pendientes);
      informe.avisos = informe.avisos.concat(ocu.avisos);
      celdasOcu = ocu.celdas;
    }
    if (informe.pendientes.length && !p.aceptarPendientes) {
      informe.bloqueos.push(informe.pendientes.length + " importes o nombres sin mapear: corrige los maestros o acéptalos expresamente para cargar el resto");
    }
    var celdas = listaCeldas(celdasSap, celdasOcu);
    informe.celdas = celdas.length;
    if (informe.bloqueos.length) return { ok: false, informe: informe, borradores: [] };
    var origen = Object.assign({}, p.origen || {}, { anioDatos: pet.anio, pendientesAceptados: informe.pendientes.slice() });
    var peticion = { ambito: pet.ambito, comentario: p.comentario, origen: origen };
    var borradores;
    if (p.modo === "cierre") {
      borradores = borradoresCierre(p0, estado, peticion, celdas, informe);
    } else {
      var ambito = p.sap ? pet.ambito : { hoteles: pet.ambito.hoteles, meses: pet.ambito.meses, nodos: [OCU] };
      borradores = [Operaciones.avance(p0, estado, { ambito: ambito, celdas: celdas, origen: origen, comentario: p.comentario || "Avance de reales" })];
    }
    if (informe.bloqueos.length) return { ok: false, informe: informe, borradores: [] };
    borradores.forEach(function (b) { b.avisos = (b.avisos || []).concat(informe.avisos, informe.pendientes.map(function (x) { return "Aceptado sin cargar: " + x; })); });
    return { ok: true, informe: informe, borradores: borradores };
  }

  /**
   * Control posterior a aplicar: cada celda escrita por la carga tiene que verse tal cual en
   * el forecast (valorEfectivo) y, en un cierre, el mes tiene que quedar cerrado.
   * @returns {{ok: boolean, celdas: number, diferencias: Object[]}}
   */
  function comprobarAplicada(p0, estado, operacion) {
    var fc = Forecast.calcular(p0, estado), dif = [], n = 0;
    operacion.cambios.forEach(function (c) {
      var r = c.ruta;
      if (r[0] === "meses") {
        if (Estado.estadoMes(estado, r[1], Number(r[2])) !== (c.despues ? c.despues.v : "abierto")) dif.push({ ruta: r.join("/"), motivo: "estado del mes" });
        return;
      }
      if (r[0] !== "capas" || (r[1] !== "avance" && r[1] !== "cierre") || !c.despues) return;
      n++;
      var ve = Forecast.valorEfectivo(fc, r[2], r[3], Number(r[4]));
      if (Math.abs(ve.valor - c.despues.v) > 0.004) dif.push({ ruta: r.join("/"), esperado: c.despues.v, visto: ve.valor });
    });
    return { ok: dif.length === 0, celdas: n, diferencias: dif };
  }

  /**
   * Aplica en orden los borradores de una carga sobre una copia del estado.
   * @param {Object} contexto Quién, vía y fecha.
   * @param {boolean} comprobar Exige que el forecast refleje cada celda cargada.
   * @returns {{estado: Object, operaciones: Object[]}}
   * @throws {ErrorOperacion} Si alguna celda no se ve en el forecast: no debe guardarse nada.
   */
  function aplicarCarga(p0, estado, borradores, contexto, comprobar) {
    var actual = estado;
    var operaciones = borradores.map(function (b) {
      var r = Estado.aplicar(actual, b, contexto);
      actual = r.estado;
      if (comprobar) {
        var c = comprobarAplicada(p0, actual, r.operacion);
        if (!c.ok) throw Err(r.operacion.id + ": el forecast no refleja la carga (" + c.diferencias.length + " celdas). No se guarda nada.");
      }
      return r.operacion;
    });
    return { estado: actual, operaciones: operaciones };
  }

  /** Efecto de la carga: variación de ingresos, gastos y resultado, y por hotel y bloque. */
  function efecto(p0, antes, despues) {
    var d = Forecast.comparar(Forecast.calcular(p0, antes), Forecast.calcular(p0, despues));
    var redondeo = function (x) { return Math.round(x * 100) / 100; };
    var ingresos = 0, gastos = 0, porHotelBloque = {}, esIngreso = {};
    p0.nodosIngreso.forEach(function (n) { esIngreso[String(n)] = 1; });
    d.celdas.forEach(function (c) {
      if (c.concepto === OCU) return;
      if (esIngreso[String(c.concepto)]) ingresos += c.diferencia; else gastos += c.diferencia;
    });
    Object.keys(d.porHotelBloque).forEach(function (h) {
      porHotelBloque[h] = {};
      Object.keys(d.porHotelBloque[h]).forEach(function (b) { porHotelBloque[h][b] = redondeo(d.porHotelBloque[h][b]); });
    });
    return { celdasCambiadas: d.celdas.length, ingresos: redondeo(ingresos), gastos: redondeo(gastos),
      resultado: redondeo(ingresos - gastos), porHotelBloque: porHotelBloque };
  }

  /** Hojas de un libro que son extracto de SAP (Datos<año>, Real<año>) u ocupación (Ocup<año>); la más reciente, primero. */
  function detectarHojas(nombres) {
    var elegir = function (patron) {
      return nombres.filter(function (n) { return patron.test(n.trim()); })
        .sort(function (a, b) { return Number(b.replace(/\D/g, "")) - Number(a.replace(/\D/g, "")); });
    };
    return { sap: elegir(/^(datos|real|reales)[ _]?\d{4}$/i), ocupacion: elegir(/^ocup(aci[oó]n)?[ _]?\d{4}$/i) };
  }

  /** Años que traen las hojas interpretadas, del más reciente al más antiguo. */
  function aniosConDato(sap, ocupacion) {
    var anios = {};
    [sap, ocupacion].forEach(function (x) { if (x) x.registros.forEach(function (reg) { anios[reg.anio] = 1; }); });
    return Object.keys(anios).map(Number).sort(function (a, b) { return b - a; });
  }

  /** Meses con algún importe de SAP (o, si no hay extracto, alguna ocupación) de un año. */
  function mesesConDato(sap, ocupacion, anio) {
    var origen = sap || ocupacion, serie = sap ? "importes" : "valores";
    return Estado.MESES.filter(function (m) {
      return !!origen && origen.registros.some(function (reg) { return reg.anio === anio && !!reg[serie][m - 1]; });
    });
  }

  return {
    aplicarCarga: aplicarCarga, efecto: efecto, detectarHojas: detectarHojas, aniosConDato: aniosConDato, mesesConDato: mesesConDato,
    FORMATO_MAESTROS: FORMATO_MAESTROS, PARTIDAS: PARTIDAS, normalizar: normalizar, validarMaestros: validarMaestros,
    lineaDeNodo: lineaDeNodo, interpretarSap: interpretarSap, interpretarOcupacion: interpretarOcupacion,
    mapearSap: mapearSap, mapearOcupacion: mapearOcupacion, prepararCarga: prepararCarga, comprobarAplicada: comprobarAplicada
  };
});
