/* operaciones.js — Constructores de operaciones sobre el forecast y vista previa.

   Cada constructor VALIDA y devuelve un BORRADOR {tipo, comentario, ambito, avisos, cambios};
   no modifica nada. Para aplicarlo: FCEstado.aplicar(estado, borrador, contexto), que lo
   registra en el diario y lo deja reversible. Antes se puede ver su efecto con previsualizar().

   Funciona en el navegador (window.FCOperaciones) y en Node (module.exports). */
(function (raiz, fabrica) {
  "use strict";
  if (typeof module === "object" && module.exports) {
    module.exports = fabrica(require("./motor.js"), require("./estado.js"), require("./forecast.js"), require("./formula.js"));
  } else raiz.FCOperaciones = fabrica(raiz.FCMotor, raiz.FCEstado, raiz.FCForecast, raiz.FCFormula);
})(typeof self !== "undefined" ? self : this, function (Motor, Estado, Forecast, Formula) {
  "use strict";

  var N = Motor.N_MESES, OCU = Motor.OCUPACION, Err = Estado.ErrorOperacion;
  var MARGENES = ["ingresos", "total ingresos", "gastos", "total gastos", "gop", "ebitda", "resultado", "resultado neto"];
  var redondear = function (x) { return Math.round(x * 100) / 100; };
  var esNumero = function (x) { return typeof x === "number" && isFinite(x); };
  var rutaCapa = function (capa, h, c, m) { return ["capas", capa, String(h), String(c), String(m)]; };

  /** Valida una celda {hotel, concepto, mes, valor} contra el P0. */
  function validarCelda(p0, celda, admiteNulo) {
    var h = String(celda.hotel), c = String(celda.concepto), idx = Estado.indice(p0);
    if (!idx[h] || p0.criterios.hoteles.map(String).indexOf(h) === -1) throw Err("El hotel " + h + " no está en el forecast");
    if (c !== OCU && !idx[h][c]) throw Err("El concepto " + c + " no existe en el hotel " + h);
    if (Estado.MESES.indexOf(celda.mes) === -1) throw Err("Mes no válido: " + celda.mes);
    if (!(esNumero(celda.valor) || (admiteNulo && celda.valor === null))) throw Err("Importe no numérico en " + h + "/" + c + "/" + celda.mes);
    return { h: h, c: c, m: celda.mes, v: celda.valor === null ? null : (c === OCU ? celda.valor : redondear(celda.valor)) };
  }

  /** Ajustes manuales y criterios: solo en meses abiertos (cerrado/reabierto = solo real). */
  function exigirAbierto(estado, h, m) {
    var em = Estado.estadoMes(estado, h, m);
    if (em === "cerrado") throw Err("El mes " + m + " del hotel " + h + " está cerrado: solo admite datos reales (reábrelo para cargar reales nuevos)");
    if (em === "reabierto") throw Err("El mes " + m + " del hotel " + h + " está reabierto: solo admite datos reales nuevos");
  }

  /** Cargas de real: en meses abiertos o reabiertos, nunca en uno cerrado. */
  function exigirAdmiteReal(estado, h, m) {
    if (Estado.cerrado(estado, h, m)) throw Err("El mes " + m + " del hotel " + h + " está cerrado: reábrelo antes de cargar reales nuevos");
  }

  /**
   * Ajuste manual de celdas concretas (valor null = quitar el manual de esa celda).
   * @param {{celdas: Array<{hotel, concepto, mes, valor}>, comentario?: string}} p
   */
  function ajusteManual(p0, estado, p) {
    if (!p || !Array.isArray(p.celdas) || !p.celdas.length) throw Err("No hay celdas que ajustar");
    var avisos = [], cambios = p.celdas.map(function (celda) {
      var x = validarCelda(p0, celda, true);
      exigirAbierto(estado, x.h, x.m);
      if (x.v !== null && Estado.leer(estado, rutaCapa("avance", x.h, x.c, x.m))) {
        avisos.push("Hotel " + x.h + ", concepto " + x.c + ", mes " + x.m + ": hay real de avance, el manual queda oculto");
      }
      return { ruta: rutaCapa("manual", x.h, x.c, x.m), v: x.v };
    });
    return { tipo: "ajuste_manual", comentario: p.comentario, avisos: avisos, cambios: cambios };
  }

  /**
   * Ajuste porcentual sobre un ámbito ("reduce las ventas de alojamiento de marzo un 5 %"):
   * cada celda pasa a manual con su valor visible actual × (1 + porcentaje/100).
   * Se omiten (con aviso) meses cerrados o reabiertos, celdas con real de avance y celdas a 0.
   * @param {{ambito: Object, porcentaje: number, comentario?: string}} p
   */
  function ajustePorcentaje(p0, estado, p) {
    if (!p || !esNumero(p.porcentaje) || p.porcentaje <= -100) throw Err("Porcentaje no válido");
    var amb = Estado.resolverAmbito(p0, p.ambito), fc = Forecast.calcular(p0, estado);
    var cambios = [], omitidas = { cerrado: 0, avance: 0 };
    amb.hoteles.forEach(function (h) {
      amb.conceptos(h).forEach(function (c) {
        if (c === OCU && !(amb.nodos && amb.nodos.indexOf(OCU) !== -1)) return;   // la ocupación solo si se pide
        amb.meses.forEach(function (m) {
          if (Estado.soloReal(estado, h, m)) { omitidas.cerrado++; return; }
          var ve = Forecast.valorEfectivo(fc, h, c, m);
          if (ve.origen === Forecast.ORIGEN.AVANCE) { omitidas.avance++; return; }
          if (!ve.valor) return;
          var nuevo = ve.valor * (1 + p.porcentaje / 100);
          cambios.push({ ruta: rutaCapa("manual", h, c, m), v: c === OCU ? nuevo : redondear(nuevo) });
        });
      });
    });
    if (!cambios.length) throw Err("El ámbito no tiene celdas ajustables");
    var avisos = [];
    if (omitidas.cerrado) avisos.push(omitidas.cerrado + " celdas omitidas por estar en meses cerrados o reabiertos (solo real)");
    if (omitidas.avance) avisos.push(omitidas.avance + " celdas omitidas porque ya tienen real de avance");
    return { tipo: "ajuste_porcentaje", comentario: p.comentario, ambito: Object.assign({ porcentaje: p.porcentaje }, p.ambito), avisos: avisos, cambios: cambios };
  }

  /** Referencias [Partida] de una fórmula que no existen en el hotel. */
  function referenciasDesconocidas(p0, h, formula) {
    var nombres = {};
    Object.keys(Estado.indice(p0)[h]).forEach(function (n) { nombres[Formula.normalizar(Estado.indice(p0)[h][n].nombre)] = 1; });
    MARGENES.forEach(function (n) { nombres[n] = 1; });
    var desconocidas = [], re = /\[([^\]]+)\]/g, m;
    while ((m = re.exec(formula))) if (!nombres[Formula.normalizar(m[1])]) desconocidas.push(m[1]);
    return desconocidas;
  }

  /** Criterio del P0 de una línea (o vacío). */
  function criterioP0(p0, h, info) {
    var m = (p0.criterios.medidas[h] || {})[info.clave] || {};
    return { fijo: m.fijo == null ? null : m.fijo, ratio: m.ratio == null ? null : m.ratio, pct: m.pct == null ? null : m.pct,
      formula: m.formula || "", manual: Array.isArray(m.manual) ? m.manual.slice() : new Array(N).fill(null) };
  }

  /** Comprueba un criterio tecleado y lo devuelve completo: {fijo, ratio, pct, formula}. */
  function validarCriterio(p0, h, criterio) {
    var c = criterio || {}, nuevo = { fijo: null, ratio: null, pct: null, formula: "" };
    ["fijo", "ratio", "pct"].forEach(function (k) {
      if (c[k] !== undefined && c[k] !== null && !esNumero(c[k])) throw Err("El " + k + " debe ser numérico");
      nuevo[k] = c[k] === undefined ? null : c[k];
    });
    nuevo.formula = (c.formula || "").trim();
    if (nuevo.formula) {
      if (Formula.evaluar(nuevo.formula, {}) === null) throw Err("La fórmula no es válida: " + nuevo.formula);
      var malas = referenciasDesconocidas(p0, h, nuevo.formula);
      if (malas.length) throw Err("La fórmula usa partidas que no existen: " + malas.join(", "));
    }
    return nuevo;
  }

  /**
   * Cambia el criterio de cálculo de una línea (fijo + ratio × ocupación + % × ventas + fórmula).
   * El criterio nuevo prevalece sobre el presupuesto en los 12 meses, también en los meses
   * cuyo importe se tecleó directamente en la Hoja de trabajo del presupuesto (restaurar P0
   * los devuelve). Si el criterio resultante es exactamente el del P0, se elimina el cambio.
   * @param {{hotel, nodo, criterio: {fijo?, ratio?, pct?, formula?}, comentario?: string}} p
   */
  function cambiarCriterio(p0, estado, p) {
    var h = String(p.hotel), n = String(p.nodo), info = (Estado.indice(p0)[h] || {})[n];
    if (!info) throw Err("La línea " + n + " no existe en el hotel " + h);
    if (info.fuente) throw Err("La línea " + info.nombre + " se calcula desde la página de " + (info.fuente === "aloj" ? "Alojamiento" : "Personal") + ": cambia esos criterios");
    var base = criterioP0(p0, h, info), nuevo = Object.assign(validarCriterio(p0, h, p.criterio), { manual: new Array(N).fill(null) });
    var esP0 = JSON.stringify(nuevo) === JSON.stringify(base);
    return { tipo: "cambio_criterio", comentario: p.comentario, ambito: { hoteles: [h], nodos: [n] },
      cambios: [{ ruta: ["criterios", "medidas", h, n], v: esP0 ? null : nuevo }] };
  }

  /**
   * Cambia el % de incremento de un bloque de un hotel (líneas sin método de cálculo).
   * @param {{hotel, bloque, porcentaje: number, comentario?: string}} p
   */
  function cambiarIncremento(p0, estado, p) {
    var h = String(p.hotel);
    Estado.resolverAmbito(p0, { hoteles: [h], bloques: [p.bloque] });
    if (!esNumero(p.porcentaje)) throw Err("El incremento debe ser numérico");
    var v = p.porcentaje / 100, deP0 = Motor.incrementoFraccion(p0.criterios, p.bloque, h);
    return { tipo: "cambio_incremento", comentario: p.comentario, ambito: { hoteles: [h], bloques: [p.bloque] },
      cambios: [{ ruta: ["criterios", "incrementos", h, p.bloque], v: Math.abs(v - deP0) < 1e-12 ? null : v }] };
  }

  /**
   * Cambia ocupación (habitaciones ocupadas), ADR y/o habitaciones disponibles de meses de un
   * hotel; las ventas de alojamiento pasan a ser ocupadas × ADR y todo lo que depende de ellas se
   * recalcula. Las disponibles solo mueven el % de ocupación y el RevPAR.
   * @param {{hotel, ocu?: Object<number, number>, adr?: Object<number, number>, disp?: Object<number, number>, comentario?: string}} p
   *   ocu/adr/disp: {mes: valor} con los meses a cambiar.
   */
  function cambiarAlojamiento(p0, estado, p) {
    var h = String(p.hotel), aloj = p0.criterios.alojamiento[h];
    Estado.resolverAmbito(p0, { hoteles: [h] });
    if (!aloj || !Array.isArray(aloj.adr)) throw Err("El hotel " + h + " no tiene criterios de alojamiento en el presupuesto");
    var actual = Estado.leer(estado, ["criterios", "alojamiento", h]);
    var nuevo = actual ? Estado.clonar(actual.v) : { ocu: aloj.ocu.slice(), adr: aloj.adr.slice() };
    var dispP0 = Estado.MESES.map(function (m) { return Forecast.disponibles(p0.criterios, h, m); });
    nuevo.disp = nuevo.disp || dispP0.slice();
    ["ocu", "adr", "disp"].forEach(function (k) {
      Object.keys(p[k] || {}).forEach(function (mes) {
        var m = +mes, val = p[k][mes];
        if (Estado.MESES.indexOf(m) === -1) throw Err("Mes no válido: " + mes);
        if (!esNumero(val) || val < 0) throw Err("Valor de " + k + " no válido en el mes " + mes);
        nuevo[k][m - 1] = val;
      });
    });
    if (JSON.stringify(nuevo.disp) === JSON.stringify(dispP0)) delete nuevo.disp;   // solo se guarda si difiere del presupuesto
    var esP0 = !nuevo.disp && JSON.stringify(nuevo.ocu) === JSON.stringify(aloj.ocu) && JSON.stringify(nuevo.adr) === JSON.stringify(aloj.adr);
    return { tipo: "cambio_alojamiento", comentario: p.comentario, ambito: { hoteles: [h], bloques: ["alojamiento"] },
      cambios: [{ ruta: ["criterios", "alojamiento", h], v: esP0 ? null : nuevo }] };
  }

  /**
   * Real de AVANCE de un ámbito (hoteles × bloques/nodos × meses): dentro del ámbito, cada
   * línea toma el valor del real y, si el real no la trae, 0 ("siempre gana el real").
   * Fuera del ámbito no se toca nada aunque las celdas traigan más datos.
   * @param {{ambito: Object, celdas: Array<{hotel, concepto, mes, valor}>, origen?: Object, comentario?: string}} p
   */
  function avance(p0, estado, p) {
    var amb = Estado.resolverAmbito(p0, p.ambito), valores = {}, fuera = 0, cambios = [];
    (p.celdas || []).forEach(function (celda) {
      var x = validarCelda(p0, celda, false), clave = x.h + "|" + x.c + "|" + x.m;
      if (amb.hoteles.indexOf(x.h) === -1 || amb.meses.indexOf(x.m) === -1 || amb.conceptos(x.h).indexOf(x.c) === -1) { fuera++; return; }
      if (clave in valores) throw Err("Celda duplicada en el real: " + clave.replace(/\|/g, "/"));
      valores[clave] = x.v;
    });
    amb.hoteles.forEach(function (h) {
      amb.meses.forEach(function (m) {
        exigirAdmiteReal(estado, h, m);
        amb.conceptos(h).forEach(function (c) {
          var v = valores[h + "|" + c + "|" + m];
          if (c === OCU && v === undefined) return;   // sin ocupación real se mantiene la del criterio
          cambios.push({ ruta: rutaCapa("avance", h, c, m), v: v === undefined ? 0 : v });
        });
      });
    });
    var avisos = fuera ? [fuera + " celdas del real fuera del ámbito elegido: no se cargan"] : [];
    return { tipo: "avance", comentario: p.comentario, ambito: p.ambito || {}, origen: p.origen || null, avisos: avisos, cambios: cambios };
  }

  /**
   * CIERRE de un mes para unos hoteles: el mes pasa a mostrar solo el real (líneas sin dato = 0).
   * Sustituye por completo un cierre anterior de ese hotel y mes, y retira los avances y
   * manuales del mes (quedan en el diario: deshacer el cierre los devuelve).
   * @param {{hoteles: Array, mes: number, celdas: Array<{hotel, concepto, mes, valor}>, origen?: Object, comentario?: string}} p
   */
  function cerrarMes(p0, estado, p) {
    var amb = Estado.resolverAmbito(p0, { hoteles: p.hoteles, meses: [p.mes] }), m = p.mes, cambios = [], vistos = {};
    amb.hoteles.forEach(function (h) {
      exigirAdmiteReal(estado, h, m);
      ["cierre", "avance", "manual"].forEach(function (capa) {
        var previo = Estado.leer(estado, ["capas", capa, h]) || {};
        Object.keys(previo).forEach(function (c) { if (previo[c][String(m)]) cambios.push({ ruta: rutaCapa(capa, h, c, m), v: null }); });
      });
      cambios.push({ ruta: ["meses", h, String(m)], v: "cerrado" });
    });
    (p.celdas || []).forEach(function (celda) {
      var x = validarCelda(p0, celda, false), clave = x.h + "|" + x.c;
      if (x.m !== m || amb.hoteles.indexOf(x.h) === -1) throw Err("La celda " + x.h + "/" + x.c + "/" + x.m + " no es del cierre indicado");
      if (vistos[clave]) throw Err("Celda duplicada en el cierre: " + x.h + "/" + x.c);
      vistos[clave] = 1;
      cambios.push({ ruta: rutaCapa("cierre", x.h, x.c, m), v: x.v });
    });
    // Un mismo valor reescrito no es cambio: se quita el borrado previo de esas celdas.
    var nuevas = {};
    cambios.forEach(function (c) { if (c.v !== null && c.ruta[1] === "cierre") nuevas[c.ruta.join("|")] = 1; });
    cambios = cambios.filter(function (c) { return !(c.v === null && nuevas[c.ruta.join("|")]); });
    return { tipo: "cierre_mes", comentario: p.comentario, ambito: { hoteles: amb.hoteles, meses: [m] }, origen: p.origen || null, cambios: cambios };
  }

  /**
   * Reabre un mes cerrado (motivo obligatorio) para poder cargar reales nuevos. Mientras no
   * lleguen, el mes sigue mostrando SOLO el real del cierre; los reales nuevos lo sustituyen
   * en su ámbito. Se vuelve a cerrar con un nuevo cierre (o se deshace la reapertura).
   * @param {{hoteles: Array, mes: number, motivo: string}} p
   */
  function reabrirMes(p0, estado, p) {
    if (!p.motivo || !String(p.motivo).trim()) throw Err("Reabrir un mes exige indicar el motivo");
    var amb = Estado.resolverAmbito(p0, { hoteles: p.hoteles, meses: [p.mes] });
    var cambios = amb.hoteles.map(function (h) {
      if (!Estado.cerrado(estado, h, p.mes)) throw Err("El mes " + p.mes + " del hotel " + h + " no está cerrado");
      return { ruta: ["meses", h, String(p.mes)], v: "reabierto" };
    });
    return { tipo: "reapertura_mes", comentario: p.motivo, ambito: { hoteles: amb.hoteles, meses: [p.mes] }, cambios: cambios };
  }

  /**
   * Hoteles y meses cuyo cierre real está cargado: {hotel: {mes: true}}. Cuenta lo que HAY en la
   * capa de cierre (recuperar una versión puede quitar o devolver cierres sin tocar sus
   * operaciones) y, además, los cierres aplicados que no traían ningún importe.
   */
  function cierresCargados(estado) {
    var res = {}, poner = function (h, m) { (res[h] = res[h] || {})[m] = true; }, capa = estado.capas.cierre || {};
    Object.keys(capa).forEach(function (h) {
      Object.keys(capa[h]).forEach(function (c) { Object.keys(capa[h][c]).forEach(function (m) { poner(h, m); }); });
    });
    estado.diario.forEach(function (op) {
      if (op.tipo !== "cierre_mes" || op.estado !== "aplicada") return;
      var conImporte = {};
      op.cambios.forEach(function (c) { if (c.ruta[0] === "capas" && c.ruta[1] === "cierre" && c.despues) conImporte[c.ruta[2]] = 1; });
      op.ambito.hoteles.forEach(function (h) { if (!conImporte[h]) op.ambito.meses.forEach(function (m) { poner(h, m); }); });
    });
    return res;
  }

  /**
   * Elige qué meses se dan por CERRADOS en todo el forecast. En cada hotel con el real del mes
   * cargado: marcado = solo real; desmarcado = previsión (el real se conserva y vuelve al
   * marcarlo de nuevo). Los hoteles sin real de ese mes siguen con la previsión.
   * @param {{meses: number[], comentario?: string}} p Meses que quedan cerrados.
   */
  function elegirCerrados(p0, estado, p) {
    var amb = Estado.resolverAmbito(p0, { meses: p.meses }), cargados = cierresCargados(estado), cambios = [], avisos = [];
    amb.meses.forEach(function (m) {
      if (!amb.hoteles.some(function (h) { return cargados[h] && cargados[h][m]; })) throw Err("El mes " + m + " no tiene el real cargado: no se puede dar por cerrado");
    });
    var reabiertos = 0;
    amb.hoteles.forEach(function (h) {
      Object.keys(cargados[h] || {}).map(Number).forEach(function (m) {
        var cerrar = amb.meses.indexOf(m) !== -1, em = Estado.estadoMes(estado, h, m);
        if (cerrar && em === "reabierto") { reabiertos++; return; }
        if (cerrar !== (em !== "abierto")) cambios.push({ ruta: ["meses", h, String(m)], v: cerrar ? "cerrado" : null });
      });
    });
    if (reabiertos) avisos.push(reabiertos + " meses reabiertos siguen a la espera de reales nuevos: ciérralos con una carga");
    if (!cambios.length) throw Err("Esos meses ya están así");
    return { tipo: "meses_cerrados", comentario: p.comentario, ambito: { meses: amb.meses }, avisos: avisos, cambios: cambios };
  }

  /** Quita las hojas de las capas indicadas dentro del ámbito, en los meses que admite `mesValido`. */
  function quitarHojas(estado, amb, capas, mesValido) {
    var cambios = [];
    amb.hoteles.forEach(function (h) {
      capas.forEach(function (capa) {
        var porConcepto = Estado.leer(estado, ["capas", capa, h]) || {};
        amb.conceptos(h).forEach(function (c) {
          Object.keys(porConcepto[c] || {}).forEach(function (mes) {
            if (amb.meses.indexOf(+mes) !== -1 && mesValido(h, +mes)) cambios.push({ ruta: rutaCapa(capa, h, c, mes), v: null });
          });
        });
      });
    });
    return cambios;
  }

  /**
   * Quita manuales y/o avances en un ámbito: las celdas vuelven al cálculo (en un mes
   * reabierto, quitar los reales nuevos devuelve el real del cierre). No toca meses cerrados.
   * @param {{ambito: Object, capas?: string[], comentario?: string}} p capas ⊆ ["manual","avance"]
   */
  function quitarCapa(p0, estado, p) {
    var capas = p.capas || ["manual", "avance"];
    capas.forEach(function (c) { if (c !== "manual" && c !== "avance") throw Err("Solo se pueden quitar las capas manual y avance"); });
    var abiertoOReabierto = function (h, m) { return !Estado.cerrado(estado, h, m); };
    var cambios = quitarHojas(estado, Estado.resolverAmbito(p0, p.ambito), capas, abiertoOReabierto);
    if (!cambios.length) throw Err("No hay nada que quitar en ese ámbito");
    return { tipo: "quitar_capa", comentario: p.comentario, ambito: Object.assign({ capas: capas }, p.ambito), cambios: cambios };
  }

  /** Cambios de criterio a deshacer dentro de un ámbito (para restaurar P0). */
  function criteriosEnAmbito(p0, estado, amb) {
    var cambios = [], cr = estado.criterios;
    var bloqueCompleto = function (b) { return !amb.nodos && (!amb.bloques || amb.bloques.indexOf(b) !== -1); };
    amb.hoteles.forEach(function (h) {
      var deLinea = amb.conceptos(h);
      Object.keys(cr.medidas[h] || {}).forEach(function (n) { if (deLinea.indexOf(n) !== -1) cambios.push({ ruta: ["criterios", "medidas", h, n], v: null }); });
      Object.keys(cr.incrementos[h] || {}).forEach(function (b) { if (bloqueCompleto(b)) cambios.push({ ruta: ["criterios", "incrementos", h, b], v: null }); });
      if (cr.alojamiento[h] && bloqueCompleto("alojamiento")) cambios.push({ ruta: ["criterios", "alojamiento", h], v: null });
    });
    return cambios;
  }

  /**
   * Restaura el presupuesto inicial en un ámbito (hoteles, bloques o líneas; sin meses):
   * vuelven los criterios del P0 y se quitan manuales y avances de los meses abiertos
   * (los meses cerrados o reabiertos son solo real y no se tocan).
   * Los incrementos y el alojamiento se restauran cuando el ámbito abarca su bloque entero.
   * @param {{ambito: Object, comentario?: string}} p
   */
  function restaurarP0(p0, estado, p) {
    var ambito = Object.assign({}, p.ambito);
    if (ambito.meses) throw Err("Restaurar el presupuesto inicial se hace por hotel, bloque o línea, no por meses (usa quitar capa)");
    var amb = Estado.resolverAmbito(p0, ambito);
    var abierto = function (h, m) { return !Estado.soloReal(estado, h, m); };
    var cambios = criteriosEnAmbito(p0, estado, amb).concat(quitarHojas(estado, amb, ["manual", "avance"], abierto));
    if (!cambios.length) throw Err("El ámbito ya está como en el presupuesto inicial");
    return { tipo: "restaurar_p0", comentario: p.comentario, ambito: ambito, cambios: cambios };
  }

  /**
   * Vista previa: aplica el borrador sobre una copia y compara el forecast antes y después.
   * @returns {{diferencias: Object, avisos: string[], cambios: number}}
   */
  function previsualizar(p0, estado, borrador) {
    var antes = Forecast.calcular(p0, estado);
    var r = Estado.aplicar(estado, borrador, { usuario: "vista-previa", via: "vista-previa", fecha: "1970-01-01T00:00:00Z" });
    var despues = Forecast.calcular(p0, r.estado);
    return { diferencias: Forecast.comparar(antes, despues), avisos: borrador.avisos || [], cambios: r.operacion.cambios.length };
  }

  return {
    validarCriterio: validarCriterio, ajusteManual: ajusteManual, ajustePorcentaje: ajustePorcentaje, cambiarCriterio: cambiarCriterio,
    cambiarIncremento: cambiarIncremento, cambiarAlojamiento: cambiarAlojamiento, avance: avance,
    cerrarMes: cerrarMes, reabrirMes: reabrirMes, cierresCargados: cierresCargados, elegirCerrados: elegirCerrados, quitarCapa: quitarCapa, restaurarP0: restaurarP0,
    previsualizar: previsualizar
  };
});
