/* plantilla.js — Personal: estructura del presupuesto (puestos y FTE por mes) y, al lado, los
   empleados reales que el usuario quiera anotar. Es OPCIONAL y solo sirve para comparar
   plantillas: vive en su propia rama del estado, que el cálculo del forecast no lee, así que
   nunca cambia el coste (este viene de contabilidad o de las previsiones).

   Funciona en el navegador (window.FCPlantilla) y en Node (module.exports). */
(function (raiz, fabrica) {
  "use strict";
  if (typeof module === "object" && module.exports) {
    module.exports = fabrica(require("./estado.js"), require("./informes.js"), require("./informes_grupo.js"), require("./hoja.js"), require("./forecast.js"));
  } else raiz.FCPlantilla = fabrica(raiz.FCEstado, raiz.FCInformes, raiz.FCInformesGrupo, raiz.FCHoja, raiz.FCForecast);
})(typeof self !== "undefined" ? self : this, function (Estado, Informes, Grupo, Hoja, Forecast) {
  "use strict";

  var MESES = Estado.MESES, Err = Estado.ErrorOperacion, G = Grupo.util, U = Informes.util, ref = U.ref;
  var OTROS = "otros", MAXIMO = 999, TOTAL = "t:total";
  var ceros = function () { return MESES.map(function () { return 0; }); };

  /** Puestos del presupuesto de un hotel y una fila para quien no esté en ninguno. */
  function puestos(p0, h) {
    var pers = (p0.criterios.personal || {})[h];
    return ((pers && pers.puestos) || []).map(function (p, i) { return { id: String(i), nombre: p.nombre || "Puesto " + (i + 1), fte: p.fte.map(Number), sueldo: Number(p.sueldo) || 0 }; })
      .concat([{ id: OTROS, nombre: "Otros (fuera del presupuesto)", fte: ceros(), sueldo: null }]);
  }

  /** Empleados reales anotados en un puesto: [12] con null donde no hay dato. */
  function reales(estado, h, puesto) {
    return MESES.map(function (m) { var x = Estado.leer(estado, ["plantilla", h, puesto, String(m)]); return x ? x.v : null; });
  }

  /* ---------------- Operaciones ---------------- */

  function borrador(h, cambios, comentario) {
    if (!cambios.length) throw Err("No hay nada que cambiar en la plantilla");
    return { tipo: "plantilla_real", comentario: comentario, ambito: { hoteles: [h] }, avisos: [], cambios: cambios };
  }
  function validarHotel(p0, hotel) { Estado.resolverAmbito(p0, { hoteles: [hotel] }); return String(hotel); }

  /** Anota los empleados reales de un puesto ({mes: número}, null = sin dato). */
  function anotar(p0, estado, p) {
    var h = validarHotel(p0, p.hotel), puesto = String(p.puesto);
    if (!puestos(p0, h).some(function (x) { return x.id === puesto; })) throw Err("El puesto " + puesto + " no existe en el hotel " + h);
    return borrador(h, Object.keys(p.valores).map(function (mes) {
      var v = p.valores[mes];
      if (MESES.indexOf(+mes) === -1) throw Err("Mes no válido: " + mes);
      if (v !== null && !(typeof v === "number" && v >= 0 && v <= MAXIMO)) throw Err("Número de empleados no válido (de 0 a " + MAXIMO + ")");
      return { ruta: ["plantilla", h, puesto, String(+mes)], v: v };
    }), p.comentario);
  }

  /** Rellena con la plantilla del presupuesto las casillas sin dato, para corregir solo lo distinto. */
  function copiarPresupuesto(p0, estado, p) {
    var h = validarHotel(p0, p.hotel), cambios = [];
    puestos(p0, h).forEach(function (x) {
      if (x.id === OTROS) return;
      reales(estado, h, x.id).forEach(function (v, i) { if (v === null) cambios.push({ ruta: ["plantilla", h, x.id, String(i + 1)], v: x.fte[i] }); });
    });
    return borrador(h, cambios, p.comentario);
  }

  /** Quita todos los empleados reales de un hotel. */
  function vaciar(p0, estado, p) {
    var h = validarHotel(p0, p.hotel), cambios = [], de = Estado.leer(estado, ["plantilla", h]) || {};
    Object.keys(de).forEach(function (x) { Object.keys(de[x]).forEach(function (m) { cambios.push({ ruta: ["plantilla", h, x, m], v: null }); }); });
    return borrador(h, cambios, p.comentario);
  }

  /* ---------------- Modelos ---------------- */

  /**
   * Resumen anual de un puesto: media del presupuesto y, solo con los meses anotados, media real
   * y media del presupuesto de esos mismos meses (para no comparar meses distintos).
   */
  function medias(fte, real) {
    var con = MESES.filter(function (m) { return real[m - 1] !== null; }), media = function (serie, ms) { return U.sumar(ms.map(function (m) { return serie[m - 1]; })) / ms.length; };
    return { p: media(fte, MESES), c: con.length ? media(fte, con) : null, r: con.length ? media(real, con) : null };
  }

  function columnas(p0, titulo, conSueldo) {
    var cols = [{ clave: "concepto", titulo: titulo, formato: "texto", ancho: 34 }];
    if (conSueldo) cols.push({ clave: "sueldo", titulo: "Sueldo €/FTE", formato: "importe", ancho: 13 });
    MESES.forEach(function (m) {
      cols.push({ clave: "p" + m, titulo: "Ppto", formato: "importe2", ancho: 8, grupo: "mes", bloque: Informes.MESES[m - 1] + " " + String(p0.anio).slice(2) },
        { clave: "r" + m, titulo: "Real", formato: "importe2", ancho: 8, grupo: "mes", real: true });
    });
    return cols.concat([{ clave: "mp", titulo: "Ppto", formato: "importe2", ancho: 10, bloque: "Media del año" }, { clave: "mr", titulo: "Real", formato: "importe2", ancho: 10, real: true },
      { clave: "mc", titulo: "Ppto mismos meses", formato: "importe2", ancho: 18, bloque: "Donde hay real" }, { clave: "dif", titulo: "Real − ppto", formato: "importe2", ancho: 12 }]);
  }

  /** Celdas de una fila de datos (un puesto o un hotel). */
  function celdas(id, fte, real) {
    var c = {}, md = medias(fte, real);
    MESES.forEach(function (m) { c["p" + m] = { v: fte[m - 1] }; c["r" + m] = { v: real[m - 1] }; });
    c.mp = { v: md.p }; c.mr = { v: md.r }; c.mc = { v: md.c };
    c.dif = md.r === null ? { v: null } : G.dif(id, "mr", "mc");
    return c;
  }

  function conTotal(filas, etiqueta) {
    var claves = ["mp", "mr", "mc"], total = { id: TOTAL, tipo: "total", etiqueta: etiqueta, nivel: 0, celdas: {} };
    MESES.forEach(function (m) { claves.push("p" + m, "r" + m); });
    claves.forEach(function (k) {
      var hay = filas.some(function (f) { return f.celdas[k].v !== null; });
      total.celdas[k] = hay ? G.formula(U.suma(filas.map(function (f) { return ref(f.id, k); }))) : { v: null };
    });
    total.celdas.dif = total.celdas.mr.formula ? G.dif(TOTAL, "mr", "mc") : { v: null };
    return filas.concat([total]);
  }

  /** Plantilla de un hotel: un puesto por fila, presupuesto y real de cada mes. */
  function modelo(p0, estado, hotel, contexto) {
    var h = String(hotel), ficha = Informes.fichaHotel(p0, h);
    var filas = puestos(p0, h).map(function (x) {
      var f = { id: "x:" + x.id, tipo: "detalle", etiqueta: x.nombre, nivel: 0, celdas: celdas("x:" + x.id, x.fte, reales(estado, h, x.id)) };
      f.celdas.sueldo = { v: x.sueldo };
      MESES.forEach(function (m) { f.celdas["r" + m].editable = true; if (f.celdas["r" + m].v !== null) f.celdas["r" + m].origen = "manual"; });
      f.celdas.mr.editable = true;
      return f;
    });
    return Grupo.calcularValores({ id: "plantilla:" + h, hotel: h, hoja: ficha.nombreHoja || ficha.nombre, titulo: "Plantilla " + p0.anio + " — " + ficha.nombre,
      cabecera: Informes.cabecera(p0, estado, h, contexto).concat(["Empleados a jornada completa (FTE). Los reales son opcionales y solo sirven para comparar: no cambian el coste."]),
      leyenda: [], columnas: columnas(p0, "Puesto", true), filas: conTotal(filas, "TOTAL PLANTILLA") }, {});
  }

  /** Plantilla de varios hoteles: uno por fila. Un mes de un hotel tiene real si lo tiene algún puesto. */
  function modeloResumen(p0, estado, hs, contexto) {
    var filas = hs.map(function (h) {
      var fte = ceros(), real = MESES.map(function () { return null; }), comp = 0, mr = 0, hay = false;
      puestos(p0, h).forEach(function (x) {
        var r = reales(estado, h, x.id), md = medias(x.fte, r);
        x.fte.forEach(function (v, i) { fte[i] += v; if (r[i] !== null) real[i] = (real[i] || 0) + r[i]; });
        if (md.r !== null) { hay = true; mr += md.r; comp += md.c; }
      });
      var c = celdas("h:" + h, fte, real);
      c.mr = { v: hay ? mr : null }; c.mc = { v: hay ? comp : null }; c.dif = hay ? G.dif("h:" + h, "mr", "mc") : { v: null };
      return { id: "h:" + h, tipo: "detalle", etiqueta: Informes.fichaHotel(p0, h).nombre, nivel: 0, celdas: c };
    });
    return Grupo.calcularValores({ id: "plantilla:resumen", hotel: null, hoja: "Plantilla", titulo: "Plantilla " + p0.anio + " por sociedad",
      cabecera: Informes.cabecera(p0, estado, null, contexto).concat(["Empleados a jornada completa (FTE). La diferencia solo compara los puestos y meses con real anotado."]),
      leyenda: [], columnas: columnas(p0, "Sociedad", false), filas: conTotal(filas, "TOTAL") }, {});
  }

  /** Coste de personal del forecast (real de contabilidad o previsión), presupuesto y año anterior. */
  function modeloCoste(p0, estado, esc, hs, contexto) {
    var ss = Hoja.seriesDe(p0, esc, hs), cols = Informes.COL_MES.concat(["anio"]), ant = p0.base.anioAct;
    var datos = function (id, etiqueta, tipo, serie) {
      var c = {};
      Informes.COL_MES.forEach(function (k, i) { c[k] = { v: serie ? serie[i] : 0 }; });
      c.anio = G.rango(id, "m1", "m12");
      return { id: id, tipo: tipo, etiqueta: etiqueta, nivel: 0, celdas: c };
    };
    var resta = function (id, etiqueta, b) { var c = {}; cols.forEach(function (k) { c[k] = G.formula(U.lineal([{ signo: 1, ref: ref("fc", k) }, { signo: -1, ref: ref(b, k) }])); }); return { id: id, tipo: "detalle", etiqueta: etiqueta, nivel: 0, celdas: c }; };
    var pct = { id: "pct", tipo: "detalle", etiqueta: "% con ppto", nivel: 0, formato: "pct", celdas: {} };
    cols.forEach(function (k) { pct.celdas[k] = G.cociente(ref("dif", k), ref("p0", k)); });
    return Grupo.calcularValores({ id: "plantilla:coste", hotel: null, hoja: "Coste personal", titulo: "Coste de personal " + p0.anio,
      cabecera: Informes.cabecera(p0, estado, hs.length === 1 ? hs[0] : null, contexto).concat(["Real de contabilidad en los meses cerrados y previsión en el resto. No depende de los empleados reales anotados."]), leyenda: [],
      columnas: [{ clave: "concepto", titulo: "Coste de personal", formato: "texto", ancho: 34 }].concat(Informes.COL_MES.map(function (k, i) {
        return { clave: k, titulo: Informes.MESES[i] + " " + String(p0.anio).slice(2), formato: "importe", ancho: 12, grupo: "mes", mes: i + 1 };
      }), [{ clave: "anio", titulo: "Año " + p0.anio, formato: "importe", ancho: 14 }]),
      filas: [datos("fc", "Forecast " + p0.anio, "total", ss.fc["g:personal"]), datos("p0", "Presupuesto " + p0.anio, "detalle", ss.p0["g:personal"]), resta("dif", "Diferencia con ppto", "p0"), pct,
        datos("ant", ant + " est.", "detalle", ss.ant["g:personal"]), resta("dant", "Diferencia con " + ant, "ant")] }, {});
  }

  /** Libro: plantilla por sociedad, una hoja por hotel con puestos, coste de personal y Control. */
  function libro(p0, estado, pedidos, contexto) {
    var esc = Hoja.escenarios(p0, estado), hs = Informes.hotelesValidos(esc.fc, pedidos);
    var conPuestos = hs.filter(function (h) { return puestos(p0, h).length > 1 || Estado.leer(estado, ["plantilla", h]); });
    var modelos = (hs.length > 1 ? [modeloResumen(p0, estado, hs, contexto)] : []).concat(conPuestos.map(function (h) { return modelo(p0, estado, h, contexto); }));
    var coste = modeloCoste(p0, estado, esc, hs, contexto), filas = [], directo = 0;
    modelos.forEach(function (m) {
      G.filaControl(filas, m.hoja, m.hoja + " · FTE medios del ppto", ref(TOTAL, "mp", m.hoja), U.sumar((m.hotel ? [m.hotel] : hs).map(function (h) {
        return U.sumar((((p0.criterios.personal || {})[h] || {}).puestos || []).map(function (x) { return U.sumar(x.fte.map(Number)) / MESES.length; }));
      })));
    });
    hs.forEach(function (h) {
      var idx = Estado.indice(p0)[h];
      Object.keys(idx).forEach(function (n) { if (idx[n].bloque === "personal") MESES.forEach(function (m) { directo += Forecast.valorEfectivo(esc.fc, h, n, m).valor; }); });
    });
    G.filaControl(filas, coste.hoja, "Coste de personal FC", ref("fc", "anio", coste.hoja), directo);
    modelos.push(coste);
    var control = G.hojaControl({ contexto: contexto }, filas, modelos);
    modelos.push(control);
    return { modelos: modelos, ambito: hs.length === 1 ? Informes.fichaHotel(p0, hs[0]).nombre : hs.length + "_sociedades",
      errores: Informes.descuadres(control).map(function (x) { return "Control descuadrado: " + x; }).concat(Informes.evaluarLibro(modelos)) };
  }

  return { OTROS: OTROS, puestos: puestos, reales: reales, anotar: anotar, copiarPresupuesto: copiarPresupuesto, vaciar: vaciar,
    modelo: modelo, modeloResumen: modeloResumen, modeloCoste: modeloCoste, libro: libro };
});
