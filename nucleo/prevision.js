/* prevision.js — Presupuesto del año siguiente (2028) construido con palancas sobre el forecast.

   Es la mecánica del Excel de forecast del grupo:
   - Alojamiento = habitaciones ocupadas × ADR, cada uno con su palanca de %.
   - Resto de ingresos: mantienen su proporción sobre el alojamiento de cada mes.
   - Gastos: suben con la palanca general de gastos. En las líneas con criterio, el fijo y el
     ratio suben con esa palanca y se aplican a la ocupación nueva, el % se aplica a las ventas
     nuevas (comisiones, fees…) y la fórmula se evalúa con los totales nuevos (rentas variables).
     Se calcula como variación sobre el importe del forecast: con todas las palancas a 0 el año
     siguiente es exactamente el forecast.
   - Un incremento de bloque cambia la subida de sus líneas SIN criterio.
   - Un % propio en un bloque o línea sustituye a lo anterior.
   - Un criterio propio del año siguiente (fijo + ratio × ocupadas + % × ventas + fórmula, como en
     el presupuesto y el forecast) da el importe de los 12 meses y sustituye a todas las palancas.
   - Un importe tecleado manda sobre todo.
   - Central: su ingreso por management fees recoge la variación de los fees de los hoteles.

   Palancas en el estado (con diario y deshacer, como todo lo demás):
     criterios.prevision[ámbito].pct[clave]            fracción (0,05 = 5 %)
     criterios.prevision[hotel].manual[concepto][mes]  importe
     criterios.prevision[hotel].medidas[nodo]          {fijo, ratio, pct, formula}
   ámbito = id de hotel o "*" (todas).
   clave = "ocu" | "adr" | "gastos" | "g:bloque" | "d:nodo" | "i:bloque" (incremento de bloque).
   Prioridad: criterio propio > palanca de línea del hotel > bloque del hotel > línea general >
   bloque general > automático. En una línea, lo último que se pone (criterio o palanca) quita lo otro.

   Funciona en el navegador (window.FCPrevision) y en Node (module.exports). */
(function (raiz, fabrica) {
  "use strict";
  if (typeof module === "object" && module.exports) {
    module.exports = fabrica(require("./motor.js"), require("./estado.js"), require("./forecast.js"), require("./operaciones.js"), require("./formula.js"));
  } else raiz.FCPrevision = fabrica(raiz.FCMotor, raiz.FCEstado, raiz.FCForecast, raiz.FCOperaciones, raiz.FCFormula);
})(typeof self !== "undefined" ? self : this, function (Motor, Estado, Forecast, Op, Formula) {
  "use strict";

  var N = Motor.N_MESES, OCU = Motor.OCUPACION, ADR = "adr", GASTOS = "gastos", TODAS = "*", MINIMO = 0.005, CAMPOS = ["fijo", "ratio", "pct"];
  var GENERALES = [OCU, ADR, GASTOS];
  var ceros = function () { return new Array(N).fill(0); };
  var sumarEn = function (acc, serie) { serie.forEach(function (v, m) { acc[m] += v; }); };

  /** Palanca de una clave: la del hotel o, si no tiene, la general (undefined = sin palanca). */
  function palanca(estado, h, clave) {
    var propia = Estado.leer(estado, ["criterios", "prevision", h, "pct", clave]);
    var hoja = propia || Estado.leer(estado, ["criterios", "prevision", TODAS, "pct", clave]);
    return hoja ? hoja.v : undefined;
  }

  /** % propio de una línea (undefined = automático). */
  function palancaLinea(estado, h, bloque, nodo) {
    var candidatas = [[h, "d:" + nodo], [h, "g:" + bloque], [TODAS, "d:" + nodo], [TODAS, "g:" + bloque]];
    for (var i = 0; i < candidatas.length; i++) {
      var hoja = Estado.leer(estado, ["criterios", "prevision", candidatas[i][0], "pct", candidatas[i][1]]);
      if (hoja) return hoja.v;
    }
    return undefined;
  }

  function manual(estado, h, concepto, mes) {
    var hoja = Estado.leer(estado, ["criterios", "prevision", h, "manual", String(concepto), String(mes)]);
    return hoja ? hoja.v : null;
  }

  /** Ocupación y ADR de los dos años de un hotel. */
  function estadisticas(estado, h, base, alojamiento) {
    var pOcu = palanca(estado, h, OCU) || 0, pAdr = palanca(estado, h, ADR) || 0;
    var ocu = base.ocu.map(function (v, m) { var x = manual(estado, h, OCU, m + 1); return x !== null ? x : v * (1 + pOcu); });
    var adrBase = base.ocu.map(function (v, m) { return v ? alojamiento[m] / v : 0; });
    var adr = adrBase.map(function (v, m) { var x = manual(estado, h, ADR, m + 1); return x !== null ? x : v * (1 + pAdr); });
    // Sin ocupadas en el forecast no hay ADR del que partir: las ventas suben con las dos palancas.
    var factor = base.ocu.map(function (v, m) { return v && adrBase[m] ? (ocu[m] / v) * (adr[m] / adrBase[m]) : (1 + pOcu) * (1 + pAdr); });
    return { ocu: ocu, adr: adr, factor: factor };
  }

  /** Criterio propio del año siguiente de una línea (null = no tiene). */
  function criterioPropio(estado, h, nodo) {
    var hoja = Estado.leer(estado, ["criterios", "prevision", h, "medidas", String(nodo)]);
    return hoja ? hoja.v : null;
  }
  var conFormula = function (medida) { return !!(medida && medida.formula && medida.formula.trim()); };
  var conMetodo = function (medida) { return !!medida && (conFormula(medida) || CAMPOS.some(function (k) { return medida[k] != null; })); };

  /** Criterio del forecast de una línea; null si no tiene o si su importe viene de otra página. */
  function medidaForecast(fc, h, g, d) {
    var medida = Motor.fuentePagina(g, d) ? null : (fc.criterios.medidas[h] || {})[Motor.claveMedida(g, d)];
    return conMetodo(medida) ? medida : null;
  }

  /** fijo + ratio × ocupadas + % × ventas de cada mes (sin la fórmula); `subida` mueve fijo y ratio. */
  function serieCriterio(medida, ocu, ventas, subida) {
    return ventas.map(function (x, m) { return ((medida.fijo || 0) + (medida.ratio || 0) * ocu[m]) * (1 + subida) + (medida.pct || 0) / 100 * x; });
  }

  /**
   * Gasto del año siguiente con el criterio del forecast. La parte de fijo, ratio y % se aplica
   * como crecimiento y la de la fórmula como diferencia (puede ser 0 o negativa en el forecast).
   */
  function gastoAutomatico(serie, medida, subida, ocu, ventas, refs) {
    var med = medida || {}, antes = serieCriterio(med, ocu.antes, ventas.antes, 0), despues = serieCriterio(med, ocu.despues, ventas.despues, subida);
    var valor = function (r) { return conFormula(med) ? Formula.evaluar(med.formula, r) || 0 : 0; }, fAntes = valor(refs.antes), fDespues = valor(refs.despues);
    return serie.map(function (v, m) {
      if (conFormula(med)) return v + despues[m] - antes[m] + fDespues - fAntes;
      if (Math.abs(antes[m]) >= MINIMO) return v * despues[m] / antes[m];
      return Math.abs(v) < MINIMO ? despues[m] : v * (1 + subida);   // sin importe de partida: el del criterio
    });
  }

  /** Totales del año por nombre de línea y de margen, para las fórmulas. */
  function referencias(grupos, nodos) {
    return Motor.referencias(grupos.map(function (g) {
      var acc = ceros();
      return { seccion: g.seccion, _m: acc, detalle: g.detalle.map(function (d) { sumarEn(acc, nodos[d.nodo]); return { nombre: d.nombre, _m: nodos[d.nodo] }; }) };
    }));
  }

  /** Ventas mensuales por driver (total, alojamiento y F&B) de unas series por nodo. */
  function ventasDe(grupos, nodos) {
    var res = { total: ceros(), aloj: ceros(), fb: ceros() };
    grupos.forEach(function (g) {
      if (g.seccion === "ing") g.detalle.forEach(function (d) {
        sumarEn(res.total, nodos[d.nodo]);
        if (g.esAlojamiento) sumarEn(res.aloj, nodos[d.nodo]);
        if (g.nombre === "F&B") sumarEn(res.fb, nodos[d.nodo]);
      });
    });
    return res;
  }

  /** Lo que no cambia entre pasadas del cálculo de un hotel. */
  function contextoHotel(p0, estado, fc, h) {
    var c = { estado: estado, fc: fc, h: h, base: fc.hoteles[h], grupos: p0.base.porHotel[h].grupos, gastos: palanca(estado, h, GASTOS) || 0 };
    c.ventas = ventasDe(c.grupos, c.base.nodos);
    c.est = estadisticas(estado, h, c.base, c.ventas.aloj);
    c.formulas = c.grupos.some(function (g) { return g.detalle.some(function (d) { return conFormula(criterioPropio(estado, h, d.nodo) || medidaForecast(fc, h, g, d)); }); });
    c.propios = c.grupos.some(function (g) { return g.seccion === "ing" && g.detalle.some(function (d) { return !!criterioPropio(estado, h, d.nodo); }); });
    c.refs = c.formulas ? referencias(c.grupos, c.base.nodos) : {};
    return c;
  }

  /** Serie de una línea antes de importes tecleados: criterio propio > palanca > automático. */
  function serieLinea(c, g, d, primera, ventas, refs) {
    var serie = c.base.nodos[d.nodo], est = c.est, driver = c.ventas[d.driver] ? d.driver : "total";
    if (g.esAlojamiento) return serie.map(function (v, m) {
      // Mes sin ventas en el forecast pero con ocupación y ADR tecleados: ventas nuevas.
      return primera && !c.base.ocu[m] && !c.ventas.aloj[m] && est.ocu[m] && est.adr[m] ? est.ocu[m] * est.adr[m] : v * est.factor[m];
    });
    var propio = criterioPropio(c.estado, c.h, d.nodo);
    if (propio) {
      var extra = conFormula(propio) ? Formula.evaluar(propio.formula, refs) || 0 : 0;
      return serieCriterio(propio, est.ocu, ventas[driver], 0).map(function (x) { return x + extra; });
    }
    var pct = palancaLinea(c.estado, c.h, g.catClave, d.nodo);
    var medida = medidaForecast(c.fc, c.h, g, d), incremento = medida ? undefined : palanca(c.estado, c.h, "i:" + g.catClave);
    if (pct === undefined) pct = incremento;
    if (pct !== undefined) return serie.map(function (v) { return v * (1 + pct); });
    if (g.seccion === "ing") return serie.map(function (v, m) { return v * est.factor[m]; });
    return gastoAutomatico(serie, medida, c.gastos, { antes: c.base.ocu, despues: est.ocu }, { antes: c.ventas[driver], despues: ventas[driver] }, { antes: c.refs, despues: refs });
  }

  /** Una pasada: primero los ingresos (con las ventas de la pasada anterior) y luego el resto. */
  function pasada(c, ventasPrevias, refs) {
    var res = { nodos: {}, origen: {}, modificado: {} }, ventas = ventasPrevias;
    var calcularGrupo = function (g) {
      g.detalle.forEach(function (d, i) {
        var origen = new Array(N).fill(null), hayManual = false;
        res.nodos[d.nodo] = serieLinea(c, g, d, i === 0, ventas, refs).map(function (v, m) {
          var x = manual(c.estado, c.h, d.nodo, m + 1);
          if (x === null) return v;
          hayManual = true; origen[m] = { origen: Forecast.ORIGEN.MANUAL, op: null };
          return x;
        });
        if (hayManual) res.origen[d.nodo] = origen;
        if (!g.esAlojamiento && (criterioPropio(c.estado, c.h, d.nodo) || palancaLinea(c.estado, c.h, g.catClave, d.nodo) !== undefined)) res.modificado[d.nodo] = true;
      });
    };
    c.grupos.filter(function (g) { return g.seccion === "ing"; }).forEach(calcularGrupo);
    ventas = res.ventas = ventasDe(c.grupos, res.nodos);
    c.grupos.filter(function (g) { return g.seccion !== "ing"; }).forEach(calcularGrupo);
    return res;
  }

  /** Series del año siguiente de un hotel y origen de cada celda. */
  function calcularHotel(p0, estado, fc, h) {
    var c = contextoHotel(p0, estado, fc, h), res = pasada(c, c.ventas, c.refs);
    // Fórmulas e ingresos con criterio dependen de totales nuevos: dos pasadas más los dejan al día.
    for (var i = 0; (c.formulas || c.propios) && i < 2; i++) res = pasada(c, res.ventas, c.formulas ? referencias(c.grupos, res.nodos) : {});
    delete res.ventas;
    res.ocu = c.est.ocu;
    return res;
  }

  /**
   * Criterios del año siguiente de un hotel, para enseñarlos y editarlos.
   * @returns {{lineas: Object, incrementos: Object}} lineas[nodo] = {editable, propio, vigente: {fijo,
   *   ratio, pct, formula}, nota}; incrementos[bloque] = {v: fracción|null, propio, general}, solo de
   *   los bloques con alguna línea sin criterio.
   */
  function criteriosHotel(p0, estado, fc, hotel) {
    var h = String(hotel), subida = 1 + (palanca(estado, h, GASTOS) || 0), res = { lineas: {}, incrementos: {} };
    p0.base.porHotel[h].grupos.forEach(function (g) {
      g.detalle.forEach(function (d) {
        var linea = res.lineas[d.nodo] = lineaCriterio(estado, fc, h, g, d, subida);
        if (!linea.editable || linea.propio || medidaForecast(fc, h, g, d) || res.incrementos[g.catClave]) return;
        var leer = function (a) { return Estado.leer(estado, ["criterios", "prevision", a, "pct", "i:" + g.catClave]); }, propio = leer(h), general = leer(TODAS);
        res.incrementos[g.catClave] = { v: propio ? propio.v : general ? general.v : g.seccion === "ing" ? null : subida - 1, propio: !!propio, general: !propio && !!general };
      });
    });
    return res;
  }
  function lineaCriterio(estado, fc, h, g, d, subida) {
    var vacio = { fijo: null, ratio: null, pct: null, formula: "" }, res = { editable: !g.esAlojamiento, propio: false, vigente: vacio, nota: "" };
    var propio = criterioPropio(estado, h, d.nodo), medida = medidaForecast(fc, h, g, d);
    if (g.esAlojamiento) res.nota = "Ocupación × ADR";
    else if (propio) { res.propio = true; res.vigente = Object.assign(vacio, propio); }
    else if (palancaLinea(estado, h, g.catClave, d.nodo) !== undefined) res.nota = "Manda la palanca de la línea o de su bloque";
    else if (g.seccion === "ing") res.nota = "Automático: sigue a las ventas de alojamiento";
    else if (medida) {
      var por = function (x) { return x == null ? null : x * subida; };
      res.vigente = { fijo: por(medida.fijo), ratio: por(medida.ratio), pct: medida.pct == null ? null : medida.pct, formula: medida.formula || "" };
      res.nota = "Criterio del forecast con la palanca de gastos";
    } else res.nota = "Sin criterio: sube con el incremento de su bloque o la palanca de gastos";
    return res;
  }

  /** Suma mensual de los management fees de los hoteles (los que cobra la Central). */
  function fees(p0, hoteles) {
    var acc = ceros();
    p0.base.hoteles.filter(function (x) { return x.hotelera && !x.esCentral && hoteles[String(x.id)]; }).forEach(function (x) {
      p0.base.porHotel[x.id].grupos.filter(function (g) { return g.catClave === "management_fees"; })
        .forEach(function (g) { g.detalle.forEach(function (d) { sumarEn(acc, hoteles[String(x.id)].nodos[d.nodo]); }); });
    });
    return acc;
  }

  /** La Central recoge en su ingreso la variación de los fees de los hoteles. */
  function ajustarCentral(p0, estado, fc, hoteles) {
    var central = p0.base.hoteles.find(function (x) { return x.esCentral && hoteles[String(x.id)]; });
    if (!central) return;
    var h = String(central.id), g = p0.base.porHotel[h].grupos.find(function (x) { return x.catClave === "mf_ing"; });
    if (!g || !g.detalle.length) return;
    var nodo = g.detalle[0].nodo;
    if (criterioPropio(estado, h, nodo) || palancaLinea(estado, h, g.catClave, nodo) !== undefined) return;
    var antes = fees(p0, fc.hoteles), despues = fees(p0, hoteles);
    hoteles[h].nodos[nodo] = fc.hoteles[h].nodos[nodo].map(function (v, m) {
      var x = manual(estado, h, nodo, m + 1);
      return x !== null ? x : v + despues[m] - antes[m];
    });
  }

  /**
   * Previsión del año siguiente, con la misma forma que FCForecast.calcular (se lee igual).
   * @param {Object} p0 Presupuesto inicial.
   * @param {Object} estado Estado del forecast (con sus palancas).
   * @param {Object} fc FCForecast.calcular(p0, estado).
   * @returns {{p0: Object, hoteles: Object, criterios: Object}} valorEfectivo().p0 = forecast base.
   */
  function calcular(p0, estado, fc) {
    var hoteles = {}, importes = {};
    Object.keys(fc.hoteles).forEach(function (h) { hoteles[h] = calcularHotel(p0, estado, fc, h); importes[h] = fc.hoteles[h].nodos; });
    ajustarCentral(p0, estado, fc, hoteles);
    return { p0: { importes: importes }, hoteles: hoteles, criterios: fc.criterios };
  }

  /* ---------------- Operaciones ---------------- */

  var Err = Estado.ErrorOperacion;
  function validarAmbito(p0, hotel) {
    var h = String(hotel);
    if (h !== TODAS) Estado.resolverAmbito(p0, { hoteles: [h] });
    return h;
  }

  /**
   * Pone o quita (porcentaje null) una palanca.
   * @param {{hotel: string, clave: string, porcentaje: number|null, comentario?: string}} p hotel "*" = todas.
   */
  function cambiarPalanca(p0, estado, p) {
    var h = validarAmbito(p0, p.hotel), clave = String(p.clave), idx = Estado.indice(p0);
    var hoteles = h === TODAS ? p0.criterios.hoteles.map(String) : [h];
    var existe = GENERALES.indexOf(clave) !== -1 || hoteles.some(function (x) {
      return Object.keys(idx[x]).some(function (n) { return ["d:" + n, "g:" + idx[x][n].bloque, "i:" + idx[x][n].bloque].indexOf(clave) !== -1; });
    });
    if (!existe) throw Err("Palanca no válida: " + clave);
    if (clave === "g:alojamiento" || clave === "i:alojamiento" || hoteles.some(function (x) { var i = idx[x][clave.slice(2)]; return clave.slice(0, 2) === "d:" && i && i.fuente === "aloj"; })) {
      throw Err("Las ventas de alojamiento se mueven con las palancas de ocupación y ADR");
    }
    if (p.porcentaje !== null && !(typeof p.porcentaje === "number" && isFinite(p.porcentaje) && p.porcentaje >= -100)) throw Err("Porcentaje no válido");
    var cambios = [{ ruta: ["criterios", "prevision", h, "pct", clave], v: p.porcentaje === null ? null : p.porcentaje / 100 }];
    // Una palanca de línea sustituye al criterio propio que tuviera en ese hotel.
    if (h !== TODAS && clave.slice(0, 2) === "d:" && p.porcentaje !== null) cambios.push({ ruta: ["criterios", "prevision", h, "medidas", clave.slice(2)], v: null });
    return { tipo: "palanca_prevision", comentario: p.comentario, ambito: h === TODAS ? { palanca: clave } : { hoteles: [h], palanca: clave }, cambios: cambios };
  }

  /**
   * Pone (o quita, si queda vacío) el criterio propio del año siguiente de una línea.
   * @param {{hotel: string, nodo: string, criterio: {fijo?, ratio?, pct?, formula?}, comentario?: string}} p
   */
  function cambiarCriterio(p0, estado, p) {
    var h = validarAmbito(p0, p.hotel), n = String(p.nodo);
    if (h === TODAS) throw Err("Los criterios se ponen hotel a hotel");
    var info = Estado.indice(p0)[h][n];
    if (!info) throw Err("La línea " + n + " no existe en el hotel " + h);
    if (info.fuente === "aloj") throw Err("Las ventas de alojamiento se mueven con las palancas de ocupación y ADR");
    var nuevo = Op.validarCriterio(p0, h, p.criterio), hay = conMetodo(nuevo);
    return { tipo: "criterio_prevision", comentario: p.comentario, ambito: { hoteles: [h], nodos: [n] },
      cambios: [{ ruta: ["criterios", "prevision", h, "medidas", n], v: hay ? nuevo : null }].concat(hay ? [{ ruta: ["criterios", "prevision", h, "pct", "d:" + n], v: null }] : []) };
  }

  /**
   * Teclea (o quita, valor null) importes de la previsión de un hotel.
   * @param {{hotel: string, concepto: string, valores: Object<number, number|null>, comentario?: string}} p
   *   concepto = nodo, "ocu" o "adr"; valores = {mes: importe}.
   */
  function ajustarPrevision(p0, estado, p) {
    var h = validarAmbito(p0, p.hotel), c = String(p.concepto), meses = Object.keys(p.valores || {});
    if (h === TODAS) throw Err("Los importes se teclean hotel a hotel");
    if (c !== OCU && c !== ADR && !Estado.indice(p0)[h][c]) throw Err("El concepto " + c + " no existe en el hotel " + h);
    if (!meses.length) throw Err("No hay importes que cambiar");
    return { tipo: "ajuste_prevision", comentario: p.comentario, ambito: { hoteles: [h], meses: meses.map(Number) }, cambios: meses.map(function (m) {
      var v = p.valores[m];
      if (Estado.MESES.indexOf(+m) === -1) throw Err("Mes no válido: " + m);
      if (v !== null && !(typeof v === "number" && isFinite(v) && (v >= 0 || (c !== OCU && c !== ADR)))) throw Err("Importe no válido en el mes " + m);
      return { ruta: ["criterios", "prevision", h, "manual", c, String(m)], v: v === null || c === OCU || c === ADR ? v : Math.round(v * 100) / 100 };
    }) };
  }

  /** Quita todas las palancas, criterios e importes de la previsión de un ámbito (hotel o "*" = todo). */
  function limpiarPrevision(p0, estado, p) {
    var h = validarAmbito(p0, p.hotel), cambios = [], hojas = Estado.hojas(estado);
    Object.keys(hojas).forEach(function (k) {
      var r = hojas[k].ruta;
      if (r[0] === "criterios" && r[1] === "prevision" && (h === TODAS || r[2] === h)) cambios.push({ ruta: r, v: null });
    });
    if (!cambios.length) throw Err("La previsión no tiene palancas, criterios ni importes que quitar");
    return { tipo: "limpiar_prevision", comentario: p.comentario, ambito: h === TODAS ? {} : { hoteles: [h] }, cambios: cambios };
  }

  return { TODAS: TODAS, ADR: ADR, GASTOS: GASTOS, palanca: palanca, palancaLinea: palancaLinea, calcular: calcular,
    criteriosHotel: criteriosHotel, cambiarPalanca: cambiarPalanca, cambiarCriterio: cambiarCriterio, ajustarPrevision: ajustarPrevision, limpiarPrevision: limpiarPrevision };
});
