/* hoja.js — Modelo de la pantalla Forecast: filas de la cuenta de resultados y sus series
   mensuales en cada escenario (forecast, P0, año anterior y previsión del año siguiente), para un
   hotel o la suma de varios. Mismas filas (ids) y misma cascada que la Hoja que va al Excel.

   Funciona en el navegador (window.FCHoja) y en Node (module.exports). */
(function (raiz, fabrica) {
  "use strict";
  if (typeof module === "object" && module.exports) {
    module.exports = fabrica(require("./motor.js"), require("./estado.js"), require("./forecast.js"), require("./informes.js"), require("./prevision.js"));
  } else raiz.FCHoja = fabrica(raiz.FCMotor, raiz.FCEstado, raiz.FCForecast, raiz.FCInformes, raiz.FCPrevision);
})(typeof self !== "undefined" ? self : this, function (Motor, Estado, Forecast, Informes, Prevision) {
  "use strict";

  var N = Motor.N_MESES, OCU = Motor.OCUPACION, SECCIONES = Informes.util.SECCIONES;
  var TOTALES = [["t:ing", "ingresos"], ["t:gas", "gastos"], ["m:gop", "gop"], ["m:ebitda", "ebitda"], ["m:rn", "rn"]];
  var ceros = function () { return new Array(N).fill(0); };

  /** Filas de un hotel en el orden de la cascada (sin importes). */
  function filasHotel(p0, h) {
    var filas = [], grupos = p0.base.porHotel[h].grupos;
    var poner = function (secciones) {
      grupos.filter(function (g) { return secciones.indexOf(g.seccion) !== -1; }).forEach(function (g) {
        filas.push({ id: "g:" + g.catClave, tipo: "grupo", etiqueta: g.nombre, nivel: 1, bloque: g.catClave, alojamiento: !!g.esAlojamiento });
        g.detalle.forEach(function (d) {
          filas.push({ id: "d:" + d.nodo, tipo: "detalle", etiqueta: d.nombre, nivel: 2, grupo: "g:" + g.catClave, bloque: g.catClave, nodo: String(d.nodo), alojamiento: !!g.esAlojamiento });
        });
      });
    };
    var total = function (id, etiqueta, tipo) { filas.push({ id: id, tipo: tipo, etiqueta: etiqueta, nivel: 0 }); };
    poner(["ing"]); total("t:ing", "TOTAL INGRESOS", "total");
    poner(["dir", "ind"]); total("t:gas", "TOTAL GASTOS", "total"); total("m:gop", "GOP", "margen");
    poner(["mf", "arr", "onp"]); total("m:ebitda", "EBITDA", "margen");
    poner(["soc"]); total("m:rn", "RESULTADO NETO", "margen");
    filas.push({ id: "s:ocu", tipo: "estadistica", etiqueta: "Habitaciones ocupadas", nivel: 0, formato: "entero", concepto: OCU });
    filas.push({ id: "s:pocu", tipo: "estadistica", etiqueta: "% de ocupación", nivel: 0, formato: "pct", concepto: OCU, magnitud: "pocu" });
    filas.push({ id: "s:adr", tipo: "estadistica", etiqueta: "ADR", nivel: 0, formato: "importe2", concepto: "adr", magnitud: "adr" });
    return filas;
  }

  /** Filas comunes de varios hoteles, en el orden de la cascada. */
  function estructura(p0, hoteles) {
    var u = Informes.util.estructuraUnion(hoteles.map(function (h) { return { filas: filasHotel(p0, h) }; }));
    return u.orden.map(function (id) { return u.filas[id].plantilla; });
  }

  /**
   * Series mensuales de todas las filas sumando varios hoteles.
   * @param {Object} p0 Presupuesto inicial (estructura de cada hotel).
   * @param {string[]} hoteles Hoteles que se suman.
   * @param {function(string): Object<string, number[]>} nodos Importes por nodo de un hotel.
   * @param {function(string): number[]} ocupadas Habitaciones ocupadas de un hotel.
   * @param {Object|null} criterios Criterios de los que salen las disponibles (null = no se conocen).
   * @returns {Object<string, number[]>} [12] por id de fila (ADR y % de ocupación, con `importe`).
   */
  function series(p0, hoteles, nodos, ocupadas, criterios) {
    var res = {}, sec = {}, en = function (id, serie) { var a = res[id] = res[id] || ceros(); for (var m = 0; m < N; m++) a[m] += serie[m] || 0; };
    SECCIONES.forEach(function (s) { sec[s] = ceros(); });
    res["s:ocu"] = ceros(); res["s:disp"] = ceros();
    hoteles.forEach(function (h) {
      var importes = nodos(h);
      p0.base.porHotel[h].grupos.forEach(function (g) { g.detalle.forEach(function (d) {
        var serie = importes[d.nodo] || ceros();
        en("d:" + d.nodo, serie); en("g:" + g.catClave, serie);
        for (var m = 0; m < N; m++) sec[g.seccion][m] += serie[m] || 0;
      }); });
      en("s:ocu", ocupadas(h));
      if (criterios) en("s:disp", Estado.MESES.map(function (m) { return Forecast.disponibles(criterios, h, m); }));
    });
    TOTALES.forEach(function (t) { res[t[0]] = ceros(); });
    for (var m = 0; m < N; m++) {
      var mes = {}; SECCIONES.forEach(function (s) { mes[s] = sec[s][m]; });
      var margenes = Informes.margenes(mes);
      TOTALES.forEach(function (t) { res[t[0]][m] = margenes[t[1]]; });
    }
    return res;
  }

  var COCIENTES = { "s:adr": ["g:alojamiento", "s:ocu"], "s:pocu": ["s:ocu", "s:disp"] };

  /** Importe de una fila en unos meses (ADR = ventas de alojamiento / ocupadas; % = ocupadas / disponibles). */
  function importe(serie, idFila, meses) {
    var suma = function (id) { return serie[id] ? meses.reduce(function (a, m) { return a + serie[id][m - 1]; }, 0) : 0; };
    var q = COCIENTES[idFila];
    if (!q) return suma(idFila);
    var den = suma(q[1]);
    return den ? suma(q[0]) / den : null;
  }

  var iniciales = new WeakMap();   // el P0 es inmutable: su cálculo sin operaciones se hace una vez
  function inicial(p0) {
    if (!iniciales.has(p0)) iniciales.set(p0, Forecast.calcular(p0, Estado.crearEstado(p0)));
    return iniciales.get(p0);
  }

  /** Forecast vivo y presupuesto inicial calculados, para sacar series de cualquier conjunto de hoteles. */
  function escenarios(p0, estado) { return { fc: Forecast.calcular(p0, estado), p0: inicial(p0) }; }

  /** Series {fc, p0, ant} de unos hoteles a partir de `escenarios`. */
  function seriesDe(p0, esc, hs) {
    return { fc: series(p0, hs, function (h) { return esc.fc.hoteles[h].nodos; }, function (h) { return esc.fc.hoteles[h].ocu; }, esc.fc.criterios),
      p0: series(p0, hs, function (h) { return p0.importes[h] || {}; }, function (h) { return esc.p0.hoteles[h].ocu; }, p0.criterios),
      ant: series(p0, hs, function (h) { return Informes.anterior(p0, h).nodos; }, function (h) { return Informes.anterior(p0, h).ocuMes; }, null) };
  }

  /**
   * Todo lo que enseña la pantalla para unos hoteles.
   * @returns {{hoteles: string[], filas: Object[], series: {fc, p0, ant, sig}, fc: Object, prevision: Object}}
   */
  function construir(p0, estado, hoteles) {
    var hs = hoteles.map(String), esc = escenarios(p0, estado), prev = Prevision.calcular(p0, estado, esc.fc);
    var ss = seriesDe(p0, esc, hs);
    ss.sig = series(p0, hs, function (h) { return prev.hoteles[h].nodos; }, function (h) { return prev.hoteles[h].ocu; }, prev.criterios);
    return { hoteles: hs, filas: estructura(p0, hs).filter(function (f) { return f.id !== "s:ocu"; }),   // la ocupación se enseña en %
      fc: esc.fc, prevision: prev, series: ss };
  }

  /** Criterio vigente de una línea y si difiere del presupuesto. */
  function criterio(p0, estado, fc, hotel, nodo) {
    var h = String(hotel), info = Estado.indice(p0)[h][nodo], leer = function (cr) { return (cr.medidas && cr.medidas[h] && cr.medidas[h][info.clave]) || {}; };
    var limpiar = function (m) { return { fijo: m.fijo == null ? null : m.fijo, ratio: m.ratio == null ? null : m.ratio, pct: m.pct == null ? null : m.pct, formula: m.formula || "" }; };
    var vigente = limpiar(leer(fc.criterios));
    return { fuente: info.fuente, vigente: vigente, p0: limpiar(leer(p0.criterios)), modificado: !!Estado.leer(estado, ["criterios", "medidas", h, String(nodo)]),
      conMetodo: vigente.fijo !== null || vigente.ratio !== null || vigente.pct !== null || !!vigente.formula.trim() };
  }

  return { construir: construir, escenarios: escenarios, seriesDe: seriesDe, estructura: estructura, series: series, importe: importe, mesesCerrados: Estado.mesesCerrados, criterio: criterio };
});
