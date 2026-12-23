/* alojamiento.js — Alojamiento del forecast: ocupadas, % de ocupación, ADR, ingresos y RevPAR de
   un hotel o de varios, frente al presupuesto y al año anterior, y su edición.

   Parte del presupuesto y se actualiza con las cargas (meses con real). En los meses abiertos se
   puede tocar: ocupadas y % cambian la ocupación; ADR e ingresos cambian el ADR (ingresos =
   ocupadas × ADR); las disponibles, el % y el RevPAR (no las ocupadas). Un importe del año se reparte en
   proporción entre los meses abiertos.

   Funciona en el navegador (window.FCAlojamiento) y en Node (module.exports). */
(function (raiz, fabrica) {
  "use strict";
  if (typeof module === "object" && module.exports) {
    module.exports = fabrica(require("./estado.js"), require("./operaciones.js"), require("./forecast.js"), require("./informes.js"), require("./informes_grupo.js"), require("./hoja.js"));
  } else raiz.FCAlojamiento = fabrica(raiz.FCEstado, raiz.FCOperaciones, raiz.FCForecast, raiz.FCInformes, raiz.FCInformesGrupo, raiz.FCHoja);
})(typeof self !== "undefined" ? self : this, function (Estado, Op, Forecast, Informes, Grupo, Hoja) {
  "use strict";

  var OCU = Estado.OCUPACION, MESES = Estado.MESES, Err = Estado.ErrorOperacion, G = Grupo.util, ref = Informes.util.ref;
  var COLS = Informes.COL_MES.concat(["anio"]);
  // Magnitudes en el orden de la pantalla; las de cociente dicen de qué filas salen.
  var MAGNITUDES = [
    { id: "ocu", etiqueta: "Habitaciones ocupadas", formato: "entero", ant: true, editable: true },
    { id: "pocu", etiqueta: "% de ocupación", formato: "pct", num: "ocu", den: "disp", editable: true },
    { id: "adr", etiqueta: "ADR", formato: "importe2", num: "ing", den: "ocu", ant: true, editable: true },
    { id: "ing", etiqueta: "Ingresos de alojamiento", formato: "importe", ant: true, editable: true },
    { id: "revpar", etiqueta: "RevPAR", formato: "importe2", num: "ing", den: "disp" },
    { id: "disp", etiqueta: "Habitaciones disponibles", formato: "entero", editable: true }
  ];
  // Dato que cambia cada magnitud al teclearla.
  var CAMBIA = { ocu: "ocu", pocu: "ocu", adr: "adr", ing: "adr", disp: "disp" }, DATOS = ["ocu", "adr", "disp"];

  /** Hoteles con alojamiento en el presupuesto (los demás no tienen habitaciones que vender). */
  function hoteles(p0) {
    return p0.criterios.hoteles.map(String).filter(function (h) {
      var a = p0.criterios.alojamiento[h];
      return a && Array.isArray(a.adr) && MESES.some(function (m) { return G.disponibles(p0.criterios, h, m) > 0; });
    });
  }

  var nodos = function (p0, h) {
    var idx = Estado.indice(p0)[h];
    return Object.keys(idx).filter(function (n) { return idx[n].fuente === "aloj"; });
  };

  /** Ocupadas, ADR y disponibles mensuales del presupuesto. */
  function datosP0(p0, h) {
    var a = p0.criterios.alojamiento[h];
    return { ocu: a.ocu, adr: a.adr, disp: MESES.map(function (m) { return G.disponibles(p0.criterios, h, m); }) };
  }

  /* ---------------- Modelo ---------------- */

  /** Origen y color de la celda del forecast de un hotel en un mes. */
  function origen(p0, estado, esc, h, mes, concepto) {
    var cambio = Estado.leer(estado, ["criterios", "alojamiento", h]), a = datosP0(p0, h);
    var distinto = function (k) { return !!cambio && !!cambio.v[k] && cambio.v[k][mes - 1] !== a[k][mes - 1]; };
    if (concepto === "disp") return distinto("disp") ? Forecast.ORIGEN.MANUAL : Forecast.ORIGEN.CALCULADO;   // ninguna carga trae disponibles
    var fijado = (concepto === "ing" || concepto === "adr" ? nodos(p0, h) : [OCU]).map(function (c) { return Forecast.capaFijada(estado, h, c, mes); }).filter(Boolean)[0];
    if (fijado) return fijado.origen;
    if (Estado.soloReal(estado, h, mes)) return Forecast.ORIGEN.CIERRE;
    var depende = { ocu: ["ocu"], pocu: ["ocu", "disp"], adr: ["adr"], ing: ["ocu", "adr"], revpar: DATOS };
    var tocado = depende[concepto].some(distinto);
    return tocado ? Forecast.ORIGEN.MANUAL : Forecast.ORIGEN.CALCULADO;
  }

  /** Filas de una magnitud: el forecast y, debajo, con qué se compara. */
  function filasMagnitud(p0, mag, datos) {
    var fila = function (sufijo, etiqueta, formato, celdas) {
      return { id: mag.id + ":" + sufijo, tipo: sufijo === "fc" ? "grupo" : "detalle", etiqueta: etiqueta, nivel: sufijo === "fc" ? 0 : 1,
        grupo: sufijo === "fc" ? undefined : mag.id + ":fc", formato: formato, celdas: celdas };
    };
    var valores = function (e) {
      var id = mag.id + ":" + e, c = {};
      if (mag.num) COLS.forEach(function (k) { c[k] = G.cociente(ref(mag.num + ":" + e, k), ref(mag.den + ":" + e, k)); });
      else { Informes.COL_MES.forEach(function (k, i) { c[k] = { v: datos[e][mag.id][i] }; }); c.anio = G.rango(id, "m1", "m12"); }
      return c;
    };
    var resta = function (b) {
      var c = {};
      COLS.forEach(function (k) { c[k] = G.formula(Informes.util.lineal([{ signo: 1, ref: ref(mag.id + ":fc", k) }, { signo: -1, ref: ref(mag.id + ":" + b, k) }])); });
      return c;
    };
    var filas = [fila("fc", mag.etiqueta, mag.formato, valores("fc")), fila("p0", "Presupuesto " + p0.anio, mag.formato, valores("p0"))];
    filas.push(fila("dif", mag.id === "pocu" ? "Diferencia (puntos)" : "Diferencia con ppto", mag.formato, resta("p0")));
    if (mag.id !== "pocu") {
      var pct = {};
      COLS.forEach(function (k) { pct[k] = G.cociente(ref(mag.id + ":dif", k), ref(mag.id + ":p0", k)); });
      filas.push(fila("pct", "% con ppto", "pct", pct));
    }
    if (mag.ant) filas.push(fila("ant", p0.base.anioAct + " est.", mag.formato, valores("ant")), fila("dant", "Diferencia con " + p0.base.anioAct, mag.formato, resta("ant")));
    return filas;
  }

  /**
   * Modelo de tabla (pantalla y Excel) de un hotel o de la suma de varios.
   * @param {Object} esc FCHoja.escenarios(p0, estado).
   * @param {string[]} hs Hoteles.
   */
  function modelo(p0, estado, esc, hs, contexto) {
    var ss = Hoja.seriesDe(p0, esc, hs), uno = hs.length === 1, datos = {};
    var disp = function (cr) { return MESES.map(function (m) { return Informes.util.sumar(hs.map(function (h) { return G.disponibles(cr, h, m); })); }); };
    ["fc", "p0", "ant"].forEach(function (e) {
      datos[e] = { ocu: ss[e]["s:ocu"], ing: ss[e]["g:alojamiento"] || MESES.map(function () { return 0; }), disp: disp(e === "fc" ? esc.fc.criterios : p0.criterios) };
    });
    var filas = [];
    MAGNITUDES.forEach(function (mag) { filas = filas.concat(filasMagnitud(p0, mag, datos)); });
    if (uno) MAGNITUDES.forEach(function (mag) {
      var c = filas.find(function (f) { return f.id === mag.id + ":fc"; }).celdas, abiertos = editables(p0, estado, hs[0], MESES);
      MESES.forEach(function (m) { c["m" + m].origen = origen(p0, estado, esc, hs[0], m, mag.id); c["m" + m].editable = !!mag.editable && abiertos.indexOf(m) !== -1; });
      c.anio.editable = !!mag.editable && abiertos.length > 0;
    });
    var ficha = uno ? Informes.fichaHotel(p0, hs[0]) : null, nombre = uno ? ficha.nombreHoja || ficha.nombre : "Agregado";
    var cols = [{ clave: "concepto", titulo: "Concepto", formato: "texto", ancho: 30 }];
    MESES.forEach(function (m) { cols.push({ clave: "m" + m, titulo: Informes.MESES[m - 1] + " " + String(p0.anio).slice(2), formato: "importe", ancho: 12, grupo: "mes", mes: m }); });
    cols.push({ clave: "anio", titulo: "Año " + p0.anio, formato: "importe", ancho: 14 });
    return Grupo.calcularValores({ id: "alojamiento:" + (uno ? hs[0] : "agregado"), hotel: uno ? hs[0] : null, hoja: nombre, titulo: "Alojamiento " + p0.anio + " — " + (uno ? ficha.nombre : "Agregado"),
      cabecera: Informes.cabecera(p0, estado, uno ? hs[0] : null, contexto), leyenda: uno ? Informes.LEYENDA.filter(function (l) { return l.origen !== "criterio"; }) : [], columnas: cols, filas: filas }, {});
  }

  /* ---------------- Edición ---------------- */

  /** Meses de un hotel que admiten cambios: abiertos y sin real de avance de alojamiento. */
  function editables(p0, estado, h, meses) {
    var conceptos = nodos(p0, h).concat([OCU]);
    return meses.filter(function (m) {
      return !Estado.soloReal(estado, h, m) && !conceptos.some(function (c) { return Estado.leer(estado, ["capas", "avance", h, c, String(m)]); });
    });
  }

  /** Lo que se ve hoy en cada mes: ocupadas, ADR, ingresos y disponibles. */
  function visible(p0, esc, h) {
    var s = Hoja.seriesDe(p0, esc, [h]).fc, cr = esc.fc.criterios.alojamiento[h];
    return MESES.map(function (m, i) {
      var ocu = s["s:ocu"][i], ing = s["g:alojamiento"][i];
      return { ocu: ocu, ing: ing, adr: ocu ? ing / ocu : cr.adr[i], disp: G.disponibles(esc.fc.criterios, h, m) };
    });
  }

  /** Factor por el que se multiplican los meses abiertos para que el total pedido salga. */
  function factor(objetivo, total, abierto) {
    if (!abierto) throw Err("Los meses abiertos están a 0: teclea primero las habitaciones de cada mes");
    var f = (objetivo - (total - abierto)) / abierto;
    if (f < 0) throw Err("El importe pedido es menor que lo que ya es real");
    return f;
  }

  /** Valor nuevo de ocupadas, ADR o disponibles en cada mes abierto. */
  function nuevosValores(mag, x, ver, meses, abiertos) {
    var suma = function (k, ms) { return ms.reduce(function (a, m) { return a + ver[m - 1][k]; }, 0); }, res = {};
    var clave = CAMBIA[mag], f = null;
    if (x.pct !== undefined) f = 1 + x.pct / 100;
    else if (clave !== "adr") {
      var objetivo = mag === "pocu" ? x.importe / 100 * suma("disp", meses) : x.importe;
      if (meses.length === 1) { res[meses[0]] = objetivo; return res; }
      f = factor(objetivo, suma(clave, meses), suma(clave, abiertos));
    } else {
      if (mag === "adr" && meses.length === 1) { res[meses[0]] = x.importe; return res; }
      f = factor(mag === "ing" ? x.importe : x.importe * suma("ocu", meses), suma("ing", meses), suma("ing", abiertos));
    }
    abiertos.forEach(function (m) { res[m] = ver[m - 1][clave] * f; });
    return res;
  }

  /**
   * Borrador de un cambio de alojamiento. Si había importes u ocupadas tecleados en esos meses
   * (capa manual), los sustituye: si no, taparían el cambio.
   * @param {Object} p {hotel, magnitud: "ocu"|"pocu"|"adr"|"ing"|"disp", meses: [1..12],
   *   valor: {importe} | {pct} (variación) | {vacio: true} (volver al presupuesto), comentario?}
   */
  function cambiar(p0, estado, p) {
    var h = String(p.hotel), x = p.valor, mag = MAGNITUDES.find(function (y) { return y.id === p.magnitud && y.editable; });
    if (!mag) throw Err("La magnitud " + p.magnitud + " no se puede cambiar");
    if (hoteles(p0).indexOf(h) === -1) throw Err("El hotel " + h + " no tiene alojamiento en el presupuesto");
    if (!x.vacio && !isFinite(x.pct !== undefined ? x.pct : x.importe)) throw Err("Valor no válido");
    var abiertos = editables(p0, estado, h, p.meses), previo = datosP0(p0, h);
    if (!abiertos.length) throw Err("Esos meses ya tienen real: no se pueden cambiar");
    var ver = visible(p0, Hoja.escenarios(p0, estado), h), cambio = { ocu: {}, adr: {}, disp: {} };
    var vuelven = p.magnitud === "ing" ? ["ocu", "adr"] : [CAMBIA[p.magnitud]];
    if (x.vacio) abiertos.forEach(function (m) { vuelven.forEach(function (k) { cambio[k][m] = previo[k][m - 1]; }); });
    else cambio[CAMBIA[p.magnitud]] = nuevosValores(p.magnitud, x, ver, p.meses, abiertos);
    return borrador(p0, estado, h, cambio, ver, abiertos, p.comentario);
  }

  /** Borrador de {ocu: {mes: v}, adr: {mes: v}, disp: {mes: v}} que además quita lo tecleado que taparía el cambio. */
  function borrador(p0, estado, h, cambio, ver, abiertos, comentario) {
    var quitar = [], mueveVentas = Object.keys(cambio.ocu).length + Object.keys(cambio.adr).length > 0;
    if (mueveVentas) abiertos.forEach(function (m) {
      var manuales = nodos(p0, h).concat([OCU]).filter(function (c) { return Estado.leer(estado, ["capas", "manual", h, c, String(m)]); });
      if (!manuales.length) return;
      manuales.forEach(function (c) { quitar.push({ ruta: ["capas", "manual", h, c, String(m)], v: null }); });
      ["ocu", "adr"].forEach(function (k) { if (cambio[k][m] === undefined) cambio[k][m] = ver[m - 1][k]; });
    });
    var b = Op.cambiarAlojamiento(p0, estado, { hotel: h, ocu: cambio.ocu, adr: cambio.adr, disp: cambio.disp, comentario: comentario });
    var tras = function (k, m) { return cambio[k][m] === undefined ? ver[m - 1][k] : cambio[k][m]; };
    var llenos = Object.keys(Object.assign({}, cambio.ocu, cambio.disp)).filter(function (m) { return tras("ocu", m) > tras("disp", m) + 0.5; });
    b.avisos = llenos.length ? [Informes.fichaHotel(p0, h).nombre + ": ocupación por encima del 100 % en " + llenos.map(function (m) { return Informes.MESES[m - 1]; }).join(", ")] : [];
    b.ambito.meses = abiertos;
    b.cambios = quitar.concat(b.cambios);
    return b;
  }

  /** Une en una sola operación el cambio de cada hotel en sus meses abiertos (`de(h, abiertos, ver)`). */
  function enVarios(p0, estado, p, de) {
    var esc = Hoja.escenarios(p0, estado), validos = hoteles(p0), partes = [];
    p.hoteles.map(String).filter(function (h) { return validos.indexOf(h) !== -1; }).forEach(function (h) {
      var abiertos = editables(p0, estado, h, MESES), ver = visible(p0, esc, h);
      if (abiertos.length) partes.push(borrador(p0, estado, h, de(h, abiertos, ver), ver, abiertos, p.comentario));
    });
    if (!partes.length) throw Err("No hay meses abiertos que cambiar");
    return { tipo: "cambio_alojamiento", comentario: p.comentario, ambito: { hoteles: partes.map(function (b) { return b.ambito.hoteles[0]; }), bloques: ["alojamiento"] },
      avisos: [].concat.apply([], partes.map(function (b) { return b.avisos; })), cambios: [].concat.apply([], partes.map(function (b) { return b.cambios; })) };
  }

  /**
   * Sube o baja un % la ocupación y el ADR de todos los meses abiertos, sobre lo que se ve ahora.
   * @param {{hoteles: string[], ocu?: number, adr?: number, comentario?: string}} p Porcentajes (5 = +5 %).
   */
  function mover(p0, estado, p) {
    var pct = { ocu: p.ocu || 0, adr: p.adr || 0 };
    ["ocu", "adr"].forEach(function (k) { if (!(isFinite(pct[k]) && pct[k] > -100)) throw Err("Porcentaje no válido"); });
    if (!pct.ocu && !pct.adr) throw Err("Indica un porcentaje de ocupación o de ADR");
    return enVarios(p0, estado, p, function (h, abiertos, ver) {
      var cambio = { ocu: {}, adr: {}, disp: {} };
      ["ocu", "adr"].forEach(function (k) { if (pct[k]) abiertos.forEach(function (m) { cambio[k][m] = ver[m - 1][k] * (1 + pct[k] / 100); }); });
      return cambio;
    });
  }

  /** Devuelve los meses abiertos a la ocupación, el ADR y las disponibles del presupuesto. */
  function restaurar(p0, estado, p) {
    return enVarios(p0, estado, p, function (h, abiertos) {
      var cambio = { ocu: {}, adr: {}, disp: {} }, a = datosP0(p0, h);
      abiertos.forEach(function (m) { DATOS.forEach(function (k) { cambio[k][m] = a[k][m - 1]; }); });
      return cambio;
    });
  }

  /* ---------------- Libro ---------------- */

  /**
   * Libro de Excel: agregado (si hay varios), una hoja por hotel y Control.
   * @returns {{modelos: Object[], ambito: string, errores: string[]}} errores vacío = se puede descargar.
   */
  function libro(p0, estado, pedidos, contexto) {
    var validos = hoteles(p0), hs = (pedidos ? pedidos.map(String) : validos).filter(function (h) { return validos.indexOf(h) !== -1; });
    if (!hs.length) throw new Error("Ninguna de las sociedades elegidas tiene alojamiento");
    var esc = Hoja.escenarios(p0, estado), hojas = hs.map(function (h) { return modelo(p0, estado, esc, [h], contexto); });
    if (hs.length > 1) hojas.unshift(modelo(p0, estado, esc, hs, contexto));
    var filas = [];
    hojas.forEach(function (m) {
      var ambito = m.hotel ? [m.hotel] : hs, total = function (fn) { return Informes.util.sumar(ambito.map(function (h) { return Informes.util.sumar(MESES.map(function (mes) { return fn(h, mes); })); })); };
      G.filaControl(filas, m.hoja, m.hoja + " · ingresos FC", ref("ing:fc", "anio", m.hoja), total(function (h, mes) { return Informes.util.sumar(nodos(p0, h).map(function (n) { return Forecast.valorEfectivo(esc.fc, h, n, mes).valor; })); }));
      G.filaControl(filas, m.hoja, m.hoja + " · ingresos ppto", ref("ing:p0", "anio", m.hoja), total(function (h, mes) { return Informes.util.sumar(nodos(p0, h).map(function (n) { return (p0.importes[h][n] || [])[mes - 1] || 0; })); }));
      G.filaControl(filas, m.hoja, m.hoja + " · ocupadas FC", ref("ocu:fc", "anio", m.hoja), total(function (h, mes) { return Forecast.valorEfectivo(esc.fc, h, OCU, mes).valor; }));
    });
    var control = G.hojaControl({ contexto: contexto }, filas, hojas), modelos = hojas.concat([control]);
    return { modelos: modelos, ambito: hs.length === 1 ? hojas[0].hoja : hs.length + "_hoteles",
      errores: Informes.descuadres(control).map(function (x) { return "Control descuadrado: " + x; }).concat(Informes.evaluarLibro(modelos)) };
  }

  return { hoteles: hoteles, modelo: modelo, cambiar: cambiar, mover: mover, restaurar: restaurar, libro: libro };
});
