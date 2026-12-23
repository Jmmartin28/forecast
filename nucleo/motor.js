/* motor.js — Motor de cálculo por partida (extraído de la Hoja de trabajo de Presupuestos).

   Reproduce, sin cambiar su lógica, el cálculo mensual y aditivo de la app de Presupuestos:
     partida_mes = fijo + ratio × ocupación_mes + % × ventas_mes + fórmula
   - Sin método: base del forecast del año anterior × (1 + incremento de la categoría).
   - Alojamiento: ventas de la página de Alojamiento (ocupación × ADR) repartidas por peso.
   - Personal (sueldos, Seg. Social, uniformes): importes de la página de Personal.
   - Manual: sustituye el importe del mes.
   - Central: el ingreso de Management Fees = Σ Management Fees de las hoteleras.
   Es la base del forecast: con los criterios del presupuesto inicial debe dar el mismo
   importe que el presupuesto en cada partida y mes (lo verifica la importación del P0).

   Entradas (sin dependencias del navegador):
     base      = { hoteles: [{id, hotelera, esCentral, ...}], porHotel: {id: {grupos, drivers,
                   ocuReal, ocuPpto, vRealMes, vPptoMes}} }  (datos de hoja_trabajo.json)
     criterios = { hoteles, mesAuditado, incrementos, overrides, medidas, alojamiento,
                   personal, centralMf }  (registro de versión de Presupuestos)

   Funciona en el navegador (window.FCMotor) y en Node (module.exports). */
(function (raiz, fabrica) {
  "use strict";
  if (typeof module === "object" && module.exports) module.exports = fabrica(require("./formula.js"));
  else raiz.FCMotor = fabrica(raiz.FCFormula);
})(typeof self !== "undefined" ? self : this, function (Formula) {
  "use strict";

  var N_MESES = 12;
  /** Clave del driver de ocupación (habitaciones ocupadas del mes) en los valores fijados. */
  var OCUPACION = "ocu";
  var ceros = function () { return new Array(N_MESES).fill(0); };
  var suma = function (a) { return a.reduce(function (x, y) { return x + y; }, 0); };
  var redondear = function (x, dec) { var f = Math.pow(10, dec); return Math.round(x * f) / f; };
  var esSerie = function (a) { return Array.isArray(a) && a.length === N_MESES; };
  var normalizar = Formula.normalizar;

  /** Clave con la que Presupuestos guarda los criterios de una partida. */
  function claveMedida(grupo, detalle) { return (grupo.catClave || "") + "::" + normalizar(detalle.nombre); }

  /** ¿Entra el hotel en el perímetro de los criterios? (sin lista = todos). */
  function incluido(criterios, idHotel) {
    return !Array.isArray(criterios.hoteles) || criterios.hoteles.indexOf(idHotel) !== -1;
  }

  /** Incremento (fracción) de una categoría: hotel > ADR de Alojamiento > general. */
  function incrementoFraccion(criterios, categoria, idHotel) {
    if (!categoria) return 0;
    var porHotel = (criterios.overrides && criterios.overrides[idHotel]) || {};
    if (categoria in porHotel) return porHotel[categoria];
    if (categoria === "alojamiento") {
      var aloj = criterios.alojamiento && criterios.alojamiento[idHotel];
      var inc = aloj && +aloj.incIng;
      if (inc) return inc / 100;
    }
    return (criterios.incrementos && criterios.incrementos[categoria]) || 0;
  }

  /** Copia profunda del hotel y estado inicial de cada partida (peso de reparto, métodos). */
  function prepararHotel(baseHotel) {
    var dv = JSON.parse(JSON.stringify(baseHotel));
    dv.grupos.forEach(function (g) {
      var n = g.detalle.length || 1;
      var totalFc = function (d) { return (d.fcMes || []).reduce(function (a, v) { return a + (v || 0); }, 0); };
      var pesoPrev = g.detalle.reduce(function (a, d) { return a + (d.prev || 0); }, 0);
      var pesoFc = g.detalle.reduce(function (a, d) { return a + totalFc(d); }, 0);
      g.detalle.forEach(function (d) {
        d.fijo = d.ratio = d.pct = null; d.formula = ""; d.manual = new Array(N_MESES).fill(null);
        d.share = pesoPrev ? (d.prev || 0) / pesoPrev : (pesoFc ? totalFc(d) / pesoFc : 1 / n);
      });
    });
    return dv;
  }

  /** Corte real→ppto del año anterior (mes auditado de la versión): recompone fcMes y drivers. */
  function aplicarCorte(dv, mesCorte, esCentral, mfCentral) {
    if (mesCorte === null) return;
    var seleccion = function (real, ppto) {
      return ceros().map(function (_, m) { return m < mesCorte ? real[m] : ppto[m]; });
    };
    if (Array.isArray(dv.ocuReal) && Array.isArray(dv.ocuPpto)) {
      dv.drivers.ocuMes = seleccion(dv.ocuReal, dv.ocuPpto).map(function (x) { return redondear(x, 1); });
    }
    var real = (dv.vRealMes && dv.vRealMes.aloj) || ceros(), ppto = (dv.vPptoMes && dv.vPptoMes.aloj) || ceros();
    dv.drivers.alojMes = seleccion(real, ppto).map(function (x) { return redondear(x, 2); });
    dv.grupos.forEach(function (g) {
      var mf = (esCentral && g.catClave === "mf_ing") ? mfCentral() : null;
      g.detalle.forEach(function (d, i) {
        if (!Array.isArray(d.realMes) || !Array.isArray(d.pptoMes)) return;
        var pp = (mf && i === 0) ? mf : d.pptoMes;
        d.fcMes = seleccion(d.realMes, pp).map(function (x) { return redondear(x, 2); });
      });
    });
  }

  /** Vuelca los criterios guardados (fijo, ratio, %, fórmula, manual) en cada partida. */
  function aplicarMedidas(dv, medidas) {
    dv.grupos.forEach(function (g) {
      g.detalle.forEach(function (d) {
        var m = medidas[claveMedida(g, d)];
        if (!m) return;
        d.fijo = m.fijo == null ? null : m.fijo;
        d.ratio = m.ratio == null ? null : m.ratio;
        d.pct = m.pct == null ? null : m.pct;
        d.formula = m.formula || "";
        d.manual = Array.isArray(m.manual) ? m.manual.slice() : new Array(N_MESES).fill(null);
      });
    });
  }

  /** Partidas que vienen de otra página: "aloj" | "sueldos" | "segsoc" | "uniformes" | null. */
  function fuentePagina(g, d) {
    if (g.esAlojamiento) return "aloj";
    if (g.catClave !== "personal") return null;
    var n = normalizar(d.nombre);
    if (n.indexOf("sueldos") !== -1) return "sueldos";
    if (n.indexOf("seguros") !== -1 && n.indexOf("social") !== -1) return "segsoc";
    if (n.indexOf("uniform") !== -1) return "uniformes";
    return null;
  }

  /** Contexto de cálculo del hotel: drivers, páginas e incrementos. */
  function crearContexto(dv, criterios, idHotel) {
    var aloj = criterios.alojamiento && criterios.alojamiento[idHotel];
    var pers = criterios.personal && criterios.personal[idHotel];
    var incPorCat = {};
    dv.grupos.forEach(function (g) { incPorCat[g.catClave] = incrementoFraccion(criterios, g.catClave, idHotel) * 100; });
    return {
      incPorCat: incPorCat, ocuMes: dv.drivers.ocuMes, alojMes: dv.drivers.alojMes,
      alojPag: aloj && esSerie(aloj.ventasMes) ? aloj.ventasMes : null,
      persPag: pers ? { sueldos: esSerie(pers.sueldosMes) ? pers.sueldosMes : null,
        segsoc: esSerie(pers.segsocMes) ? pers.segsocMes : null,
        uniformes: esSerie(pers.uniformesMes) ? pers.uniformesMes : null } : null,
      ventasTot: ceros(), ventasAloj: dv.drivers.alojMes, ventasFb: ceros(), refs: {}
    };
  }

  /** Serie mensual de una partida (antes de manuales) según su método. */
  function serieMetodo(d, g, c) {
    var incremento = function (inc) { return d.fcMes.map(function (v) { return v * (1 + inc / 100); }); };
    var fuente = fuentePagina(g, d);
    if (fuente === "aloj") {
      return c.alojPag ? c.alojPag.map(function (v) { return v * d.share; }) : incremento(c.incPorCat[g.catClave] || 0);
    }
    if (fuente) {
      var s = c.persPag && c.persPag[fuente];
      return s ? s.slice() : incremento(c.incPorCat.personal || 0);
    }
    var usaMetodo = d.fijo != null || d.ratio != null || d.pct != null || (d.formula && d.formula.trim());
    if (!usaMetodo) return incremento(c.incPorCat[g.catClave] || 0);
    var driver = d.driver === "aloj" ? c.ventasAloj : d.driver === "fb" ? c.ventasFb : c.ventasTot;
    var formula = Formula.evaluar(d.formula, c.refs) || 0;
    return ceros().map(function (_, i) {
      return (d.fijo || 0) + (d.ratio || 0) * c.ocuMes[i] + (d.pct || 0) / 100 * driver[i] + formula;
    });
  }

  /** Valor fijado por una capa del forecast (cierre, avance, manual) o null. */
  function fijado(c, clave, mes) {
    var serie = c.fijados[clave];
    return serie && serie[mes] != null ? serie[mes] : null;
  }

  /** Serie mensual final de una partida: capa fijada > manual de criterios > método. */
  function calcularDetalle(d, g, c) {
    return serieMetodo(d, g, c).map(function (v, i) {
      var f = fijado(c, d.nodo, i);
      if (f !== null) return f;
      return d.manual[i] != null ? d.manual[i] : v;
    });
  }

  /** Cascada de márgenes (ingresos, gastos, GOP, EBITDA, resultado) a partir de los grupos. */
  function cascada(grupos) {
    var sec = {};
    grupos.forEach(function (g) {
      var acc = sec[g.seccion] || ceros();
      sec[g.seccion] = acc.map(function (v, i) { return v + g._m[i]; });
    });
    var S = function (k) { return sec[k] || ceros(); };
    var ing = S("ing");
    var tg = ceros().map(function (_, i) { return S("dir")[i] + S("ind")[i]; });
    var gop = ceros().map(function (_, i) { return ing[i] - tg[i]; });
    var eb = ceros().map(function (_, i) { return gop[i] - S("mf")[i] - S("arr")[i] - S("onp")[i]; });
    var rn = ceros().map(function (_, i) { return eb[i] - S("soc")[i]; });
    return { ing: ing, tg: tg, gop: gop, eb: eb, rn: rn };
  }

  /** Totales anuales por partida y márgenes, para las referencias de las fórmulas. */
  function referencias(grupos) {
    var refs = {};
    grupos.forEach(function (g) { g.detalle.forEach(function (d) { refs[normalizar(d.nombre)] = suma(d._m); }); });
    var w = cascada(grupos);
    refs["ingresos"] = refs["total ingresos"] = suma(w.ing);
    refs["gastos"] = refs["total gastos"] = suma(w.tg);
    refs["gop"] = suma(w.gop); refs["ebitda"] = suma(w.eb);
    refs["resultado"] = refs["resultado neto"] = suma(w.rn);
    return refs;
  }

  /** Una pasada de cálculo: ventas (drivers) → todas las partidas → ajuste Central. */
  function pasada(dv, c, esCentral, mfCentral) {
    var vt = ceros(), va = ceros(), vf = ceros();
    dv.grupos.filter(function (g) { return g.seccion === "ing"; }).forEach(function (g) {
      g.detalle.forEach(function (d) {
        d._m = calcularDetalle(d, g, c);
        d._m.forEach(function (v, i) { vt[i] += v; if (g.esAlojamiento) va[i] += v; if (g.nombre === "F&B") vf[i] += v; });
      });
    });
    c.ventasTot = vt; c.ventasAloj = va.some(function (x) { return x; }) ? va : dv.drivers.alojMes; c.ventasFb = vf;
    dv.grupos.forEach(function (g) {
      g._m = ceros();
      g.detalle.forEach(function (d) { d._m = calcularDetalle(d, g, c); d._m.forEach(function (v, i) { g._m[i] += v; }); });
    });
    if (esCentral) ajustarMfCentral(dv, c, mfCentral());
    c.refs = referencias(dv.grupos);
  }

  /** Central: el ingreso de MF va en la 1ª partida de "MF y otros servicios" (intragrupo). */
  function ajustarMfCentral(dv, c, mf) {
    var gmf = dv.grupos.find(function (g) { return g.catClave === "mf_ing"; });
    if (!gmf) return;
    gmf._m = ceros();
    gmf.detalle.forEach(function (d, i) {
      d._m = (i === 0 ? mf : ceros()).map(function (v, m) { var f = fijado(c, d.nodo, m); return f !== null ? f : v; });
      d._m.forEach(function (v, m) { gmf._m[m] += v; });
    });
    var vt = ceros();
    dv.grupos.filter(function (g) { return g.seccion === "ing"; }).forEach(function (g) {
      g.detalle.forEach(function (d) { d._m.forEach(function (v, i) { vt[i] += v; }); });
    });
    c.ventasTot = vt;
  }

  /**
   * Calcula un hotel completo.
   * @param {Object} base Datos base (hoteles y porHotel).
   * @param {Object} criterios Criterios de la versión.
   * @param {number} idHotel Hotel a calcular.
   * @param {function(): number[]} mfCentral Serie del ingreso MF de la Central (Σ hoteleras).
   * @param {Object<string, Array<number|null>>} [fijados] Valores fijados por capas del forecast
   *   por nodo (y "ocu" para la ocupación): sustituyen al cálculo del mes y alimentan a las
   *   partidas que dependen de ellos. Sin fijados el resultado es el del presupuesto.
   * @returns {{grupos: Object[], nodos: Object<string, number[]>, ocuMes: number[]}} Resultado.
   */
  function calcularHotel(base, criterios, idHotel, mfCentral, fijados) {
    if (!base.porHotel[idHotel]) throw new Error("No hay datos base para el hotel " + idHotel);
    var meta = base.hoteles.find(function (h) { return h.id === idHotel; });
    var esCentral = !!(meta && meta.esCentral);
    var dv = prepararHotel(base.porHotel[idHotel]);
    var mesCorte = typeof criterios.mesAuditado === "number" ? criterios.mesAuditado : null;
    aplicarCorte(dv, mesCorte, esCentral, mfCentral);
    var aloj = criterios.alojamiento && criterios.alojamiento[idHotel];
    if (aloj && esSerie(aloj.ocu) && aloj.ocu.some(function (x) { return x; })) {
      dv.drivers.ocuMes = aloj.ocu.map(function (x) { return +x || 0; });
    }
    var fijos = fijados || {};
    if (fijos[OCUPACION]) {
      dv.drivers.ocuMes = dv.drivers.ocuMes.map(function (v, m) { return fijos[OCUPACION][m] != null ? fijos[OCUPACION][m] : v; });
    }
    aplicarMedidas(dv, (criterios.medidas && criterios.medidas[idHotel]) || {});
    var c = crearContexto(dv, criterios, idHotel);
    c.fijados = fijos;
    for (var it = 0; it < 2; it++) pasada(dv, c, esCentral, mfCentral);   // 2 pasadas: fórmulas
    var nodos = {};
    dv.grupos.forEach(function (g) { g.detalle.forEach(function (d) { if (d.nodo != null) nodos[d.nodo] = d._m.slice(); }); });
    return { grupos: dv.grupos, nodos: nodos, ocuMes: dv.drivers.ocuMes.slice() };
  }

  /** Σ Management Fees calculados de las hoteleras del perímetro (no Central). */
  function sumaMgmtFees(base, criterios, resultados) {
    var acc = ceros();
    if (Array.isArray(criterios.centralMf) && criterios.centralMf.length === N_MESES) {
      return criterios.centralMf.map(function (x) { return +x || 0; });
    }
    base.hoteles.forEach(function (h) {
      if (!h.hotelera || h.esCentral || !incluido(criterios, h.id)) return;
      var r = resultados[h.id];
      if (!r) throw new Error("La Central necesita antes el cálculo del hotel " + h.id);
      var g = r.grupos.find(function (x) { return x.catClave === "management_fees"; });
      if (g) for (var m = 0; m < N_MESES; m++) acc[m] += g._m[m] || 0;
    });
    return acc;
  }

  /**
   * Calcula todos los hoteles del perímetro (la Central al final, porque depende del resto).
   * @param {Object} base Datos base.
   * @param {Object} criterios Criterios (de la versión o vigentes del forecast).
   * @param {Object<string, Object>} [fijadosPorHotel] Valores fijados por hotel (ver calcularHotel).
   * @returns {Object<number, {grupos: Object[], nodos: Object<string, number[]>, ocuMes: number[]}>}
   */
  function calcularPerimetro(base, criterios, fijadosPorHotel) {
    var esCentral = function (id) { var h = base.hoteles.find(function (x) { return x.id === id; }); return !!(h && h.esCentral); };
    var ids = (Array.isArray(criterios.hoteles) ? criterios.hoteles : base.hoteles.map(function (h) { return h.id; }))
      .slice().sort(function (a, b) { return (esCentral(a) ? 1 : 0) - (esCentral(b) ? 1 : 0); });
    var resultados = {};
    var mfCentral = function () { return sumaMgmtFees(base, criterios, resultados); };
    var fijados = fijadosPorHotel || {};
    ids.forEach(function (id) { resultados[id] = calcularHotel(base, criterios, id, mfCentral, fijados[id]); });
    return resultados;
  }

  /**
   * Año anterior de cada hotel como lo enseña Presupuestos: real hasta el mes auditado de la
   * versión y presupuesto de ese año después (sin mes auditado, el cierre ya preparado).
   * @param {Object} base Datos base.
   * @param {Object} criterios Criterios de la versión.
   * @param {Object<number, Object<string, number[]>>} importes Importes de la versión por hotel y
   *   nodo: el ingreso de la Central tras el corte son los management fees presupuestados.
   * @returns {Object<number, {nodos: Object<string, number[]>, ocuMes: number[]}>} Series mensuales.
   */
  function anioAnterior(base, criterios, importes) {
    var mesCorte = typeof criterios.mesAuditado === "number" ? criterios.mesAuditado : null, fees = {}, res = {};
    var conDatos = base.hoteles.filter(function (h) { return !!base.porHotel[h.id]; });
    conDatos.forEach(function (h) {
      var suma = ceros();
      base.porHotel[h.id].grupos.filter(function (g) { return g.catClave === "management_fees"; }).forEach(function (g) {
        g.detalle.forEach(function (d) { ((importes[h.id] || {})[d.nodo] || []).forEach(function (v, m) { suma[m] += v || 0; }); });
      });
      fees[h.id] = { grupos: [{ catClave: "management_fees", _m: suma }] };
    });
    var mfCentral = function () { return sumaMgmtFees(base, criterios, fees); };
    conDatos.forEach(function (h) {
      var dv = prepararHotel(base.porHotel[h.id]), nodos = {};
      aplicarCorte(dv, mesCorte, !!h.esCentral, mfCentral);
      dv.grupos.forEach(function (g) { g.detalle.forEach(function (d) { if (d.nodo != null) nodos[d.nodo] = (d.fcMes || ceros()).slice(); }); });
      res[h.id] = { nodos: nodos, ocuMes: (dv.drivers.ocuMes || ceros()).slice() };
    });
    return res;
  }

  return {
    N_MESES: N_MESES, OCUPACION: OCUPACION, calcularHotel: calcularHotel, calcularPerimetro: calcularPerimetro, anioAnterior: anioAnterior,
    cascada: cascada, referencias: referencias, claveMedida: claveMedida, fuentePagina: fuentePagina,
    incrementoFraccion: incrementoFraccion
  };
});
