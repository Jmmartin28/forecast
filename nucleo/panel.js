/* panel.js — Datos del Centro de control: series mensuales de ventas y EBITDA (forecast, P0 y
   año anterior), semáforo de cada hotel frente al presupuesto y posición de los puntos del mapa.

   Los importes salen de FCForecast.valorEfectivo y de la misma cascada de márgenes que los
   informes (FCInformes.margenes): el Centro de control no puede dar otra cifra que la Hoja.
   Año anterior = el del presupuesto (FCInformes.anterior: real hasta su mes auditado y
   presupuesto de ese año después), hasta que se carguen los reales históricos.

   Funciona en el navegador (window.FCPanel) y en Node (module.exports). */
(function (raiz, fabrica) {
  "use strict";
  if (typeof module === "object" && module.exports) {
    module.exports = fabrica(require("./informes.js"), require("./forecast.js"), require("./estado.js"));
  } else raiz.FCPanel = fabrica(raiz.FCInformes, raiz.FCForecast, raiz.FCEstado);
})(typeof self !== "undefined" ? self : this, function (Informes, Forecast, Estado) {
  "use strict";

  var MESES = Estado.MESES, SECCIONES = Informes.util.SECCIONES;
  var ESCENARIOS = ["fc", "p0", "ant"], MAGNITUDES = ["ventas", "ebitda"];
  var TOLERANCIA_PCT = 2;   // % de desviación del EBITDA que se considera "igual que presupuesto"

  function ceros() { return MESES.map(function () { return 0; }); }

  /** Importe de una línea en un mes para un escenario: forecast, P0 o año anterior. */
  function importe(p0, fc, h, d, mes, escenario) {
    if (escenario === "ant") return (Informes.anterior(p0, h).nodos[d.nodo] || [])[mes - 1] || 0;
    var ve = Forecast.valorEfectivo(fc, h, d.nodo, mes);
    return escenario === "fc" ? ve.valor : (ve.p0 || 0);
  }

  /**
   * Ventas y EBITDA mensuales de un hotel en los tres escenarios.
   * @param {Object} p0 Presupuesto inicial.
   * @param {Object} fc Forecast calculado.
   * @param {string} hotel Id de hotel.
   * @returns {{ventas: Object<string, number[]>, ebitda: Object<string, number[]>}} series de 12 meses por escenario.
   */
  function seriesHotel(p0, fc, hotel) {
    var h = String(hotel), res = { ventas: {}, ebitda: {} };
    ESCENARIOS.forEach(function (e) {
      res.ventas[e] = ceros(); res.ebitda[e] = ceros();
      MESES.forEach(function (mes, i) {
        var sec = {};
        SECCIONES.forEach(function (s) { sec[s] = 0; });
        p0.base.porHotel[h].grupos.forEach(function (g) { g.detalle.forEach(function (d) { sec[g.seccion] += importe(p0, fc, h, d, mes, e); }); });
        var m = Informes.margenes(sec);
        res.ventas[e][i] = m.ingresos; res.ebitda[e][i] = m.ebitda;
      });
    });
    return res;
  }

  /** Suma de las series de varios hoteles (agregado, sin eliminaciones de consolidado). */
  function sumarSeries(lista) {
    var res = {};
    MAGNITUDES.forEach(function (k) {
      res[k] = {};
      ESCENARIOS.forEach(function (e) {
        res[k][e] = MESES.map(function (_, i) { return lista.reduce(function (a, s) { return a + s[k][e][i]; }, 0); });
      });
    });
    return res;
  }

  /** Suma de una serie mensual en los meses dados (1..12). */
  function acumulado(serie, meses) { return meses.reduce(function (a, m) { return a + serie[m - 1]; }, 0); }

  /**
   * Semáforo frente al presupuesto: "mejora", "empeora" o "igual" (desviación dentro de la
   * tolerancia, en % del valor absoluto del presupuesto).
   */
  function semaforo(forecast, presupuesto, toleranciaPct) {
    var tol = toleranciaPct === undefined ? TOLERANCIA_PCT : toleranciaPct;
    if (!(tol >= 0)) throw new Error("Tolerancia no válida: " + toleranciaPct);
    var dif = forecast - presupuesto;
    if (Math.abs(dif) <= Math.abs(presupuesto) * tol / 100 + 0.005) return "igual";
    return dif > 0 ? "mejora" : "empeora";
  }

  /* Indicadores de las etiquetas: importe de una fila o cociente entre dos (ids de FCHoja.seriesDe). */
  var INDICADORES = [
    { id: "ventas", nombre: "Ventas", formato: "importe", num: "t:ing" }, { id: "ebitda", nombre: "EBITDA", formato: "importe", num: "m:ebitda" },
    { id: "ocupacion", nombre: "Ocupación", formato: "pct", num: "s:ocu", den: "s:disp" }, { id: "adr", nombre: "ADR", formato: "precio", num: "g:alojamiento", den: "s:ocu" },
    { id: "revpar", nombre: "RevPAR", formato: "precio", num: "g:alojamiento", den: "s:disp" }, { id: "personal", nombre: "Personal / ventas", formato: "pct", num: "g:personal", den: "t:ing", menosEsMejor: true }];

  /**
   * Indicadores principales de unos hoteles en los meses dados.
   * @param {{fc: Object, p0: Object, ant: Object}} series Series por fila de FCHoja.seriesDe.
   * @param {number[]} meses Meses 1..12.
   * @returns {Array<Object>} Indicadores con fc, p0 y ant (null = no hay dato con que calcularlo).
   */
  function indicadores(series, meses) {
    return INDICADORES.map(function (k) {
      var res = Object.assign({}, k);
      ESCENARIOS.forEach(function (e) {
        var suma = function (fila) { return acumulado(series[e][fila] || ceros(), meses); }, den = k.den ? suma(k.den) : 1;
        res[e] = den ? suma(k.num) / den : null;
      });
      return res;
    });
  }
  /** Semáforo de un indicador frente a una base; en los de coste, menos es mejor. */
  function semaforoIndicador(k, base, toleranciaPct) {
    var s = semaforo(k.fc * 1e4, base * 1e4, toleranciaPct);   // ×10⁴: el margen de medio céntimo no cuenta en los cocientes
    return !k.menosEsMejor || s === "igual" ? s : s === "mejora" ? "empeora" : "mejora";
  }

  /** Último mes con cierre real en alguno de los hoteles (0 = ninguno) y cuántos lo tienen. */
  function ultimoCierre(estado, hoteles) {
    var ultimo = 0, cuantos = 0;
    MESES.forEach(function (m) {
      var n = hoteles.filter(function (h) { return Estado.soloReal(estado, h, m); }).length;
      if (n) { ultimo = m; cuantos = n; }
    });
    return { mes: ultimo, hoteles: cuantos };
  }

  /**
   * Separa los puntos que se solapan en el mapa (hoteles de la misma ciudad o de ciudades
   * vecinas) lo justo para poder señalarlos, sin alejarlos de su sitio más de lo necesario.
   * Es determinista: los mismos hoteles quedan siempre en el mismo lugar.
   * @param {Array<{x: number, y: number}>} puntos Posiciones reales.
   * @param {number} distancia Distancia mínima entre centros.
   * @returns {Array<{x: number, y: number}>} Posiciones separadas, en el mismo orden.
   */
  function separarPuntos(puntos, distancia) {
    var AUREO = 2.399963, pos = puntos.map(function (p, i) {
      return { x: p.x + 0.01 * (i + 1) * Math.cos(i * AUREO), y: p.y + 0.01 * (i + 1) * Math.sin(i * AUREO) };
    });
    for (var it = 0; it < 400; it++) {
      var movido = false;
      for (var i = 0; i < pos.length; i++) {
        for (var j = i + 1; j < pos.length; j++) {
          var dx = pos[j].x - pos[i].x, dy = pos[j].y - pos[i].y, d = Math.sqrt(dx * dx + dy * dy) || 1e-6;
          if (d >= distancia - 1e-3) continue;
          var e = (distancia - d) / 2 / d;
          pos[i].x -= dx * e; pos[i].y -= dy * e; pos[j].x += dx * e; pos[j].y += dy * e;
          movido = true;
        }
      }
      if (!movido) break;
    }
    return pos;
  }

  return { TOLERANCIA_PCT: TOLERANCIA_PCT, seriesHotel: seriesHotel, sumarSeries: sumarSeries, acumulado: acumulado,
    semaforo: semaforo, indicadores: indicadores, semaforoIndicador: semaforoIndicador, ultimoCierre: ultimoCierre, separarPuntos: separarPuntos };
});
