/* forecast.js — Cálculo del forecast vivo y resolución ÚNICA del valor de cada celda.

   forecast = P0 + estado:
   1. Criterios vigentes = los del P0 con los cambiados por el usuario encima.
   2. Valores fijados por capa, por celda (hotel, concepto, mes):
        mes cerrado → Cierre (si el real no trae la línea, 0);
        mes reabierto → solo real: reales nuevos (avance) > Cierre > 0;
        mes abierto → Avance > Manual.
   3. El motor calcula el resto con los drivers EFECTIVOS: las partidas que dependen de
      ventas, ocupación u otras partidas se recalculan con los valores fijados.

   `valorEfectivo` es la única puerta de lectura para pantallas, informes y exportaciones.

   Funciona en el navegador (window.FCForecast) y en Node (module.exports). */
(function (raiz, fabrica) {
  "use strict";
  if (typeof module === "object" && module.exports) module.exports = fabrica(require("./motor.js"), require("./estado.js"));
  else raiz.FCForecast = fabrica(raiz.FCMotor, raiz.FCEstado);
})(typeof self !== "undefined" ? self : this, function (Motor, Estado) {
  "use strict";

  var N = Motor.N_MESES, OCU = Motor.OCUPACION;
  /** Tolerancia para considerar que dos importes son distintos (medio céntimo). */
  var TOLERANCIA = 0.005;
  var ORIGEN = { CIERRE: "cierre", AVANCE: "avance", MANUAL: "manual", CALCULADO: "calculado" };

  /** Criterios vigentes: copia de los del P0 con los cambios del estado aplicados. */
  function criteriosVigentes(p0, estado) {
    var cr = Estado.clonar(p0.criterios), idx = Estado.indice(p0), cambios = estado.criterios;
    cr.medidas = cr.medidas || {}; cr.overrides = cr.overrides || {}; cr.alojamiento = cr.alojamiento || {};
    Object.keys(cambios.medidas).forEach(function (h) {
      cr.medidas[h] = cr.medidas[h] || {};
      Object.keys(cambios.medidas[h]).forEach(function (nodo) { cr.medidas[h][idx[h][nodo].clave] = Estado.clonar(cambios.medidas[h][nodo].v); });
    });
    Object.keys(cambios.incrementos).forEach(function (h) {
      cr.overrides[h] = cr.overrides[h] || {};
      Object.keys(cambios.incrementos[h]).forEach(function (b) { cr.overrides[h][b] = cambios.incrementos[h][b].v; });
    });
    Object.keys(cambios.alojamiento).forEach(function (h) {
      var v = cambios.alojamiento[h].v;
      cr.alojamiento[h] = Object.assign({}, cr.alojamiento[h], { ocu: v.ocu.slice(), adr: v.adr.slice(),
        ventasMes: v.ocu.map(function (o, m) { return o * v.adr[m]; }) }, v.disp ? { disp: v.disp.slice() } : {});   // ventas = ocupadas × ADR
    });
    return cr;
  }

  /** Habitaciones disponibles de un hotel en un mes: las tecleadas o días × habitaciones. */
  function disponibles(criterios, h, mes) {
    var a = criterios.alojamiento && criterios.alojamiento[h];
    if (a && a.disp) return +a.disp[mes - 1] || 0;
    return a && a.dias && a.hab ? (+a.dias[mes - 1] || 0) * (+a.hab[mes - 1] || 0) : 0;
  }

  /** Capa y valor que fija una celda, o null si la celda se calcula. */
  function capaFijada(estado, h, concepto, mes) {
    var leer = function (capa) { return Estado.leer(estado, ["capas", capa, h, concepto, String(mes)]); };
    var estadoMes = Estado.estadoMes(estado, h, mes);
    if (estadoMes !== "abierto") {
      var nuevo = estadoMes === "reabierto" ? leer("avance") : null;   // reales nuevos del mes reabierto
      if (nuevo) return { valor: nuevo.v, origen: ORIGEN.AVANCE, op: nuevo.op };
      var cierre = leer("cierre");
      if (cierre) return { valor: cierre.v, origen: ORIGEN.CIERRE, op: cierre.op };
      // Mes cerrado = solo real: la partida sin dato queda a 0 (la ocupación no es partida).
      return concepto === OCU ? null : { valor: 0, origen: ORIGEN.CIERRE, op: null };
    }
    var avance = leer("avance");
    if (avance) return { valor: avance.v, origen: ORIGEN.AVANCE, op: avance.op };
    var manual = leer("manual");
    return manual ? { valor: manual.v, origen: ORIGEN.MANUAL, op: manual.op } : null;
  }

  /** Valores fijados de un hotel (para el motor) y el origen de cada celda fijada. */
  function fijadosHotel(p0, estado, h) {
    var fijados = {}, origen = {};
    Object.keys(Estado.indice(p0)[h]).concat([OCU]).forEach(function (concepto) {
      for (var m = 1; m <= N; m++) {
        var f = capaFijada(estado, h, concepto, m);
        if (!f) continue;
        (fijados[concepto] = fijados[concepto] || new Array(N).fill(null))[m - 1] = f.valor;
        (origen[concepto] = origen[concepto] || new Array(N).fill(null))[m - 1] = { origen: f.origen, op: f.op };
      }
    });
    return { fijados: fijados, origen: origen };
  }

  /** ¿Tiene la línea un criterio distinto del P0 (se marca en amarillo)? */
  function criterioModificado(p0, estado, cr, h, nodo, info) {
    if (Estado.leer(estado, ["criterios", "medidas", h, nodo])) return true;
    if (info.fuente === "aloj") {   // las disponibles no mueven las ventas
      var cambio = Estado.leer(estado, ["criterios", "alojamiento", h]), a = p0.criterios.alojamiento[h];
      return !!cambio && ["ocu", "adr"].some(function (k) { return JSON.stringify(cambio.v[k]) !== JSON.stringify(a[k]); });
    }
    if (info.fuente) return false;   // personal: desde plantilla (sus criterios no se editan aún)
    var m = (cr.medidas[h] || {})[info.clave];
    var tieneMetodo = m && (m.fijo != null || m.ratio != null || m.pct != null || (m.formula && m.formula.trim()));
    return !tieneMetodo && !!Estado.leer(estado, ["criterios", "incrementos", h, info.bloque]);
  }

  /**
   * Calcula el forecast vivo completo.
   * @param {Object} p0 Presupuesto inicial congelado.
   * @param {Object} estado Estado del forecast.
   * @returns {Object} forecast: {hoteles: {h: {nodos, origen, modificado, ocu, origenOcu}}, criterios}
   */
  function calcular(p0, estado) {
    Estado.validarEstado(estado, p0);
    var cr = criteriosVigentes(p0, estado), idx = Estado.indice(p0);
    var porHotel = {}, fijados = {};
    cr.hoteles.forEach(function (id) { porHotel[id] = fijadosHotel(p0, estado, String(id)); fijados[id] = porHotel[id].fijados; });
    var resultados = Motor.calcularPerimetro(p0.base, cr, fijados);
    var hoteles = {};
    cr.hoteles.forEach(function (id) {
      var h = String(id), r = resultados[id], og = porHotel[id].origen, modificado = {};
      Object.keys(idx[h]).forEach(function (nodo) { if (criterioModificado(p0, estado, cr, h, nodo, idx[h][nodo])) modificado[nodo] = true; });
      hoteles[h] = { nodos: r.nodos, origen: og, modificado: modificado, ocu: r.ocuMes };
    });
    return { p0: p0, hoteles: hoteles, criterios: cr };
  }

  /**
   * Valor visible de una celda: la ÚNICA función que deben usar pantallas e informes.
   * @param {Object} forecast Resultado de calcular().
   * @param {number|string} hotel Id de hotel.
   * @param {number|string} concepto Nodo USALI o "ocu".
   * @param {number} mes 1..12.
   * @returns {{valor: number, origen: string, op: string|null, criterioModificado: boolean, p0: number|null}}
   */
  function valorEfectivo(forecast, hotel, concepto, mes) {
    var h = String(hotel), c = String(concepto), fh = forecast.hoteles[h];
    if (!fh) throw new Error("El hotel " + h + " no está en el forecast");
    if (!(mes >= 1 && mes <= N)) throw new Error("Mes no válido: " + mes);
    var serie = c === OCU ? fh.ocu : fh.nodos[c];
    if (!serie) throw new Error("El concepto " + c + " no existe en el hotel " + h);
    var o = fh.origen[c] && fh.origen[c][mes - 1];
    var p0 = c === OCU ? null : (forecast.p0.importes[h][c] || new Array(N).fill(0))[mes - 1];
    return { valor: serie[mes - 1], origen: o ? o.origen : ORIGEN.CALCULADO, op: o ? o.op : null,
      criterioModificado: !!fh.modificado[c], p0: p0 };
  }

  /**
   * Diferencias celda a celda entre dos forecasts del mismo P0 (vista previa y controles).
   * @returns {{celdas: Object[], porHotelBloque: Object<string, Object<string, number>>, total: number}}
   */
  function comparar(antes, despues) {
    var idx = Estado.indice(despues.p0), res = { celdas: [], porHotelBloque: {}, total: 0 };
    Object.keys(despues.hoteles).forEach(function (h) {
      var a = antes.hoteles[h], d = despues.hoteles[h];
      Object.keys(d.nodos).concat([OCU]).forEach(function (c) {
        var sa = a ? (c === OCU ? a.ocu : a.nodos[c]) : new Array(N).fill(0), sd = c === OCU ? d.ocu : d.nodos[c];
        for (var m = 0; m < N; m++) {
          var dif = sd[m] - (sa ? sa[m] : 0);
          if (!(Math.abs(dif) > TOLERANCIA)) continue;
          res.celdas.push({ hotel: h, concepto: c, mes: m + 1, antes: sa ? sa[m] : 0, despues: sd[m], diferencia: dif });
          if (c === OCU) continue;   // la ocupación no suma importes
          var b = idx[h][c].bloque, ph = res.porHotelBloque[h] = res.porHotelBloque[h] || {};
          ph[b] = (ph[b] || 0) + dif; res.total += dif;
        }
      });
    });
    return res;
  }

  return {
    ORIGEN: ORIGEN, TOLERANCIA: TOLERANCIA, criteriosVigentes: criteriosVigentes, calcular: calcular,
    valorEfectivo: valorEfectivo, comparar: comparar, capaFijada: capaFijada, disponibles: disponibles
  };
});
