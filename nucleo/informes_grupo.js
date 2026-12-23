/* informes_grupo.js — Informes de grupo del forecast: Forecast completo y consolidado,
   Resumen, Análisis y Por partida, cada uno con su libro Excel y su hoja Control.

   Todos parten de las Hojas de trabajo FC de los hoteles (informes.js): cada importe es el
   mismo número que enseña la Hoja, de modo que Completo = Resumen = Por partida = Hoja.

   Consolidado = Agregado + Eliminaciones intragrupo, con las reglas de presupuestos
   (config/consolidacion_forecast.json): cada regla resta el ingreso del emisor en su bloque
   de ingreso y el mismo importe en el bloque de coste, así que es neutral en resultado; el
   Control lo exige (RN consolidado = RN agregado). Los beneficios por participaciones no se
   eliminan.

   Funciona en el navegador (window.FCInformesGrupo) y en Node (module.exports). */
(function (raiz, fabrica) {
  "use strict";
  if (typeof module === "object" && module.exports) {
    module.exports = fabrica(require("./informes.js"), require("./forecast.js"), require("./estado.js"), require("./prevision.js"));
  } else raiz.FCInformesGrupo = fabrica(raiz.FCInformes, raiz.FCForecast, raiz.FCEstado, raiz.FCPrevision);
})(typeof self !== "undefined" ? self : this, function (I, Forecast, Estado, Prevision) {
  "use strict";

  var U = I.util, ref = U.ref, lineal = U.lineal, suma = U.suma, sumar = U.sumar;
  var MESES = I.MESES, COL_MES = I.COL_MES, N = COL_MES.length;
  var UMBRAL_REGLA = 0.5;           // € al mes: por debajo, la regla no tiene importe (como presupuestos)
  var HOJA_ELIM = "Eliminaciones";
  var PARTES = ["completo", "resumen", "analisis", "partida"];
  // Magnitudes del Resumen y del Análisis: fila de la Hoja FC de la que salen.
  var MAGNITUDES = [
    { clave: "ventas", titulo: "Ventas", fila: "t:ing" }, { clave: "personal", titulo: "Personal", fila: "g:personal" },
    { clave: "gop", titulo: "GOP", fila: "m:gop" }, { clave: "mf", titulo: "MF", fila: "g:management_fees" },
    { clave: "alq", titulo: "Alquiler", fila: "g:arrendamientos" }, { clave: "ebitda", titulo: "EBITDA", fila: "m:ebitda" },
    { clave: "rn", titulo: "RN", fila: "m:rn" }
  ];
  var ANALISIS = ["ventas", "gop", "ebitda", "rn"];

  /* ---------------- Base común ---------------- */

  /** Escenarios de Resumen y Por partida: clave → {nombre, corto (nombre de hoja)}. */
  function escenarios(p0) {
    var ant = p0.base.anioAct, sig = p0.anio + 1;
    return { fc: { nombre: "FC " + p0.anio, corto: "FC" }, p0: { nombre: "Presupuesto " + p0.anio, corto: "P0" },
      ant: { nombre: ant + " estimado", corto: String(ant) }, sig: { nombre: "Presupuesto " + sig, corto: String(sig) } };
  }

  /** Año anterior con la forma de un forecast, para que los informes lo lean igual. */
  function anteriorComoForecast(p0) {
    var hoteles = {};
    p0.criterios.hoteles.map(String).forEach(function (h) {
      var a = I.anterior(p0, h), nodos = {};
      Object.keys(Estado.indice(p0)[h]).forEach(function (n) { nodos[n] = a.nodos[n] || COL_MES.map(function () { return 0; }); });
      hoteles[h] = { nodos: nodos, ocu: a.ocuMes, origen: {}, modificado: {} };
    });
    return { p0: p0, hoteles: hoteles, criterios: p0.criterios };
  }

  /** Forecast vivo o el escenario pedido en su lugar. */
  function calcularEscenario(p0, estado, fcP0, escenario) {
    if (escenario === "p0") return fcP0;
    if (escenario === "ant") return anteriorComoForecast(p0);
    var fc = Forecast.calcular(p0, estado);
    return escenario === "sig" ? Prevision.calcular(p0, estado, fc) : fc;
  }

  /** Hojas FC de los hoteles (no hoteleras y luego hoteleras, por nombre) y los dos forecasts. */
  function base(p0, estado, hoteles, contexto, escenario) {
    var clave = escenario || "fc", datos = escenarios(p0)[clave];
    if (!datos) throw new Error("Escenario no válido: " + clave);
    var fcP0 = Forecast.calcular(p0, Estado.crearEstado(p0)), fc = calcularEscenario(p0, estado, fcP0, clave);
    var hojas = I.hotelesValidos(fc, hoteles).map(function (h) {
      var modelo = I.hojaFC(p0, estado, fc, fcP0, h, contexto), idx = {};
      modelo.filas.forEach(function (f) { idx[f.id] = f; });
      return { h: h, ficha: I.fichaHotel(p0, h), modelo: modelo, idx: idx };
    });
    hojas.sort(function (a, b) {
      return (!!a.ficha.hotelera - !!b.ficha.hotelera) || String(a.ficha.nombre).localeCompare(String(b.ficha.nombre), "es");
    });
    return { p0: p0, estado: estado, fc: fc, fcP0: fcP0, hojas: hojas, contexto: contexto, todos: !hoteles, escenario: clave, nombre: datos.nombre, corto: datos.corto };
  }

  /** Valor de una fila de la Hoja FC de un hotel en una columna (0 si el hotel no tiene esa fila). */
  function valor(hoja, id, col) {
    var f = hoja.idx[id];
    return f && f.celdas[col] && typeof f.celdas[col].v === "number" ? f.celdas[col].v : 0;
  }

  /** Periodo del informe: meses desde–hasta (por defecto el año) y su texto. */
  function periodo(desde, hasta) {
    var d = desde === undefined || desde === null ? 1 : desde, h = hasta === undefined || hasta === null ? N : hasta;
    if (!(Number.isInteger(d) && Number.isInteger(h) && d >= 1 && h <= N && d <= h)) throw new Error("Periodo no válido: " + d + " a " + h);
    return periodoMeses(Estado.MESES.slice(d - 1, h));
  }

  /** Periodo con los meses elegidos (en orden, seguidos o no). */
  function periodoMeses(meses) {
    var valido = Array.isArray(meses) && meses.length > 0 && meses.every(function (m, i) { return Estado.MESES.indexOf(m) !== -1 && (!i || m > meses[i - 1]); });
    if (!valido) throw new Error("Periodo no válido: " + meses);
    var anio = meses.length === N, texto = I.textoMeses(meses);
    return { desde: meses[0], hasta: meses[meses.length - 1], meses: meses.slice(), anio: anio,
      texto: anio ? "Año" : texto, sufijo: anio ? "" : texto.replace(/–/g, "-").replace(/, /g, "_") };
  }

  var disponibles = Forecast.disponibles;

  /** Habitaciones del hotel (máximo del año; con disponibles tecleadas, las que salen por día). */
  function habitaciones(criterios, h) {
    var a = criterios.alojamiento && criterios.alojamiento[h];
    if (a && a.disp && a.dias) return Math.round(Math.max.apply(null, a.disp.map(function (x, m) { return +a.dias[m] ? x / a.dias[m] : 0; })));
    return a && a.hab ? Math.max.apply(null, a.hab.map(function (x) { return +x || 0; })) : 0;
  }

  /* ---------------- Valores de las fórmulas ---------------- */

  /**
   * Calcula el valor de cada celda con fórmula a partir de sus referencias (en cualquier orden:
   * un bloque va antes que sus líneas). `externos` = filas de otras hojas ya calculadas.
   */
  function calcularValores(modelo, externos) {
    var idx = {}, hecho = {}, cols = modelo.columnas.map(function (c) { return c.clave; });
    modelo.filas.forEach(function (f) { idx[f.id] = f; });
    var leer = function (r) {
      if (r.hoja && r.hoja !== modelo.hoja) return externos[r.hoja][r.fila].celdas[r.col].v;
      var c = idx[r.fila] && idx[r.fila].celdas[r.col];
      if (!c) throw new Error("Referencia rota en " + modelo.hoja + ": " + r.fila + " / " + r.col);
      var k = r.fila + "|" + r.col;
      if (c.formula && !hecho[k]) { hecho[k] = true; c.v = evaluar(c.formula); }
      return c.v;
    };
    var evaluar = function (fm) {
      if (fm.op === "lineal") return sumar(fm.terminos.map(function (t) { return t.signo * (leer(t.ref) || 0); }));
      if (fm.op === "rango") {
        return sumar(cols.slice(cols.indexOf(fm.desde), cols.indexOf(fm.hasta) + 1).map(function (k) { return leer({ fila: fm.fila, col: k }) || 0; }));
      }
      var den = leer(fm.den);
      return den ? (leer(fm.num) || 0) / den : null;
    };
    modelo.filas.forEach(function (f) { Object.keys(f.celdas).forEach(function (k) { leer({ fila: f.id, col: k }); }); });
    return modelo;
  }

  var rango = function (fila, desde, hasta) { return { v: null, formula: { op: "rango", fila: fila, desde: desde, hasta: hasta } }; };
  var cociente = function (num, den) { return { v: null, formula: { op: "cociente", num: num, den: den } }; };
  var formula = function (f) { return { v: null, formula: f }; };
  var dif = function (fila, a, b) { return formula(lineal([{ signo: 1, ref: ref(fila, a) }, { signo: -1, ref: ref(fila, b) }])); };

  /* ---------------- Eliminaciones intragrupo ---------------- */

  /**
   * Reglas de consolidación con sus emisores resueltos a hoteles del forecast.
   * @param {Object[]} reglas Reglas de config/consolidacion_forecast.json.
   * @param {Object<string, Array<string|number>>} hotelesDeSociedad Id de sociedad → hoteles (maestros).
   * @returns {Object[]} Reglas con `emisores` (ids de hotel en texto).
   * @throws {Error} Si una regla está incompleta o repetida.
   */
  function resolverReglas(reglas, hotelesDeSociedad) {
    if (!Array.isArray(reglas)) throw new Error("Las reglas de consolidación deben ser una lista");
    var vistas = {};
    return reglas.map(function (r) {
      ["clave", "descripcion", "catIngreso", "catCoste"].forEach(function (k) {
        if (typeof r[k] !== "string" || !r[k].trim()) throw new Error("Regla de consolidación sin " + k + ": " + JSON.stringify(r));
      });
      if (!Number.isInteger(r.emisorSociedad)) throw new Error("Regla " + r.clave + ": emisorSociedad debe ser un id de sociedad");
      if (vistas[r.clave]) throw new Error("Regla de consolidación repetida: " + r.clave);
      vistas[r.clave] = true;
      return Object.assign({}, r, { emisores: (hotelesDeSociedad[r.emisorSociedad] || []).map(String) });
    });
  }

  /** Hoteles de cada sociedad según los maestros (una sucursal ignorada en las cargas tampoco emite). */
  function hotelesDeSociedad(maestros) {
    var res = {};
    Object.keys(maestros.sucursales).forEach(function (k) {
      var s = maestros.sucursales[k];
      if (s.ignorar || s.idHotel === null || s.idHotel === undefined) return;
      var lista = res[s.idSociedad] = res[s.idSociedad] || [];
      if (lista.indexOf(String(s.idHotel)) === -1) lista.push(String(s.idHotel));
    });
    return res;
  }

  /** Motivo por el que una regla no se aplica en este informe (null = se aplica). */
  function motivoOmitida(b, r, emisores) {
    var inactivas = (b.p0.criterios.consolidacion && b.p0.criterios.consolidacion.inactivas) || [];
    var existe = function (cat) { return b.hojas.some(function (x) { return !!x.idx["g:" + cat]; }); };
    if (inactivas.indexOf(r.clave) !== -1) return "desactivada en la versión del presupuesto";
    if (!r.emisores.length) return "la sociedad emisora " + r.emisorSociedad + " no tiene hotel en los maestros";
    if (!emisores.length) return "el emisor no está en el ámbito del informe";
    if (!existe(r.catCoste)) return "ningún hotel del ámbito tiene el bloque de coste " + r.catCoste;
    return null;
  }

  /** Importe mensual de cada regla (ingreso del emisor en su bloque) y las reglas no aplicadas. */
  function eliminaciones(b, reglas) {
    var aplicadas = [], omitidas = [];
    reglas.forEach(function (r) {
      var emisores = b.hojas.filter(function (x) { return r.emisores.indexOf(x.h) !== -1; });
      var serie = COL_MES.map(function (k) { return sumar(emisores.map(function (x) { return valor(x, "g:" + r.catIngreso, k); })); });
      var motivo = motivoOmitida(b, r, emisores);
      if (!motivo && !serie.some(function (v) { return Math.abs(v) > UMBRAL_REGLA; })) motivo = "sin importe en el ámbito";
      if (motivo) omitidas.push({ regla: r, motivo: motivo });
      else aplicadas.push({ regla: r, emisores: emisores, serie: serie });
    });
    return { aplicadas: aplicadas, omitidas: omitidas };
  }

  /** Nombre del bloque (grupo USALI) de una clave de categoría. */
  function nombreBloque(b, cat) {
    var x = b.hojas.find(function (y) { return !!y.idx["g:" + cat]; });
    return x ? x.idx["g:" + cat].etiqueta : cat;
  }

  /** Hoja Eliminaciones: una fila por regla aplicada (importe por mes) y las no aplicadas con su motivo. */
  function hojaEliminaciones(b, elim) {
    var filas = elim.aplicadas.map(function (a) {
      var id = "r:" + a.regla.clave, c = { emisor: { v: a.emisores.map(function (x) { return x.ficha.nombre; }).join(", ") },
        ingreso: { v: nombreBloque(b, a.regla.catIngreso) }, coste: { v: nombreBloque(b, a.regla.catCoste) + (a.regla.netoCero ? "" : " (puede quedar coste externo)") } };
      COL_MES.forEach(function (k, i) { c[k] = { v: a.serie[i] }; });
      c.anio = rango(id, "m1", "m" + N);
      return { id: id, tipo: "detalle", etiqueta: a.regla.descripcion, nivel: 0, celdas: c };
    });
    elim.omitidas.forEach(function (o) {
      filas.push({ id: "o:" + o.regla.clave, tipo: "detalle", etiqueta: o.regla.descripcion, nivel: 0, celdas: { emisor: { v: "No aplicada: " + o.motivo } } });
    });
    var cols = [{ clave: "concepto", titulo: "Eliminación", formato: "texto", ancho: 52 }, { clave: "emisor", titulo: "Emisor", formato: "texto", ancho: 30 },
      { clave: "ingreso", titulo: "Ingreso que se elimina", formato: "texto", ancho: 24 }, { clave: "coste", titulo: "Coste que se elimina", formato: "texto", ancho: 36 }];
    COL_MES.forEach(function (k, i) { cols.push({ clave: k, titulo: MESES[i], formato: "importe", ancho: 12, grupo: "mes" }); });
    cols.push({ clave: "anio", titulo: "Año", formato: "importe", ancho: 14 });
    return calcularValores({ id: "eliminaciones", hotel: null, hoja: HOJA_ELIM, titulo: "Eliminaciones intragrupo del consolidado FC " + b.p0.anio,
      cabecera: ["Cada regla resta el importe del ingreso del emisor y el mismo importe del coste: el resultado del grupo no cambia.",
        "Reglas de config/consolidacion_forecast.json (las de presupuestos). Los beneficios por participaciones no se eliminan."],
      leyenda: [], columnas: cols, filas: filas }, {});
  }

  /* ---------------- Forecast completo y consolidado ---------------- */

  /** Bloques de columnas: consolidado, eliminaciones, agregado, hoteles, no hoteles y cada hotel. */
  function entidades(b) {
    var hot = b.hojas.filter(function (x) { return x.ficha.hotelera; }), noh = b.hojas.filter(function (x) { return !x.ficha.hotelera; });
    return [{ clave: "cons", nombre: "Consolidado", tipo: "cons" }, { clave: "elim", nombre: "Eliminaciones", tipo: "elim" },
      { clave: "agg", nombre: "Agregado", tipo: "suma", hojas: b.hojas }, { clave: "hot", nombre: "Total hoteles", tipo: "suma", hojas: hot },
      { clave: "noh", nombre: "Total no hoteles", tipo: "suma", hojas: noh }]
      .concat(b.hojas.map(function (x) { return { clave: "h" + x.h, nombre: x.ficha.nombre, tipo: "hotel", hoja: x }; }));
  }

  function columnasCompleto(ents, per) {
    var cols = [{ clave: "concepto", titulo: "Concepto", formato: "texto", ancho: 38 }];
    ents.forEach(function (e) {
      per.meses.forEach(function (m, i) { cols.push({ clave: e.clave + "_m" + m, titulo: MESES[m - 1], formato: "importe", ancho: 11, grupo: "mes", mes: m, bloque: i ? null : e.nombre }); });
      cols.push({ clave: e.clave + "_t", titulo: per.texto, formato: "importe", ancho: 13, bloque: e.nombre });
    });
    return cols;
  }

  /** Filas del Completo: las de las Hojas FC (unión) con una línea de eliminaciones en los bloques afectados. */
  function filasCompleto(b, elim) {
    var u = U.estructuraUnion(b.hojas.map(function (x) { return x.modelo; }));
    var orden = u.orden.filter(function (id) { return id.indexOf("s:") !== 0; }), cats = [];
    elim.aplicadas.forEach(function (a) { [a.regla.catIngreso, a.regla.catCoste].forEach(function (c) { if (cats.indexOf(c) === -1) cats.push(c); }); });
    cats.forEach(function (cat) {
      var g = "g:" + cat, ultimo = -1;
      orden.forEach(function (id, i) { if (id === g || (u.filas[id] && u.filas[id].plantilla.grupo === g)) ultimo = i; });
      orden.splice(ultimo + 1, 0, "e:" + cat);
    });
    return orden.map(function (id) {
      if (id.indexOf("e:") === 0) return { id: id, tipo: "detalle", etiqueta: "Eliminaciones intragrupo (consolidado)", nivel: 2, grupo: "g:" + id.slice(2), celdas: {} };
      var p = u.filas[id].plantilla;
      return { id: id, tipo: p.tipo, etiqueta: p.etiqueta, nivel: p.nivel, grupo: p.grupo, seccion: p.seccion, celdas: {} };
    });
  }

  /** Celda de una línea (detalle) en una columna de mes de una entidad. */
  function celdaLinea(f, e, ents, mes, elim) {
    var k = e.clave + "_m" + mes, colMes = "m" + mes;
    if (e.tipo === "hotel") return { v: f.id.indexOf("e:") === 0 ? 0 : valor(e.hoja, f.id, colMes) };
    if (e.tipo === "suma") return formula(suma(e.hojas.map(function (x) { return ref(f.id, "h" + x.h + "_m" + mes); })));
    if (e.tipo === "cons") return formula(suma([ref(f.id, "agg_m" + mes), ref(f.id, "elim_m" + mes)]));
    if (f.id.indexOf("e:") !== 0) return { v: 0 };
    var cat = f.id.slice(2), terminos = [];
    elim.aplicadas.forEach(function (a) {
      [a.regla.catIngreso, a.regla.catCoste].forEach(function (c) { if (c === cat) terminos.push({ signo: -1, ref: ref("r:" + a.regla.clave, colMes, HOJA_ELIM) }); });
    });
    return formula(lineal(terminos));
  }

  /** Celdas de importes de todas las filas: líneas, bloques (Σ líneas) y cascada de márgenes. */
  function celdasImportes(filas, ents, per, elim) {
    var grupos = filas.filter(function (f) { return f.tipo === "grupo"; }), t = U.terminosCascada(grupos);
    var cascada = { "t:ing": t.ing, "t:gas": t.gas, "m:gop": t.gop, "m:ebitda": t.ebitda, "m:rn": t.rn };
    filas.forEach(function (f) {
      var hijos = filas.filter(function (x) { return x.grupo === f.id; });
      ents.forEach(function (e) {
        per.meses.forEach(function (m) {
          var k = e.clave + "_m" + m;
          if (f.tipo === "detalle") f.celdas[k] = celdaLinea(f, e, ents, m, elim);
          else if (f.tipo === "grupo") f.celdas[k] = formula(suma(hijos.map(function (x) { return ref(x.id, k); })));
          else f.celdas[k] = formula(lineal(cascada[f.id].map(function (x) { return { signo: x.signo, ref: ref(x.fila, k) }; })));
        });
        f.celdas[e.clave + "_t"] = rango(f.id, e.clave + "_m" + per.desde, e.clave + "_m" + per.hasta);
      });
    });
  }

  /** Filas de estadística: ocupadas, disponibles, ocupación %, ADR y RevPAR (sin columna de eliminaciones). */
  function filasEstadistica(b, ents, per, conAlojamiento) {
    var ocu = { id: "s:ocu", tipo: "estadistica", etiqueta: "Habitaciones ocupadas", nivel: 0, formato: "entero", celdas: {} };
    var disp = { id: "s:disp", tipo: "estadistica", etiqueta: "Habitaciones disponibles", nivel: 0, formato: "entero", celdas: {} };
    var ratios = [{ id: "s:pocu", etiqueta: "Ocupación %", formato: "pct", num: "s:ocu", den: "s:disp" }];
    if (conAlojamiento) ratios.push({ id: "s:adr", etiqueta: "ADR (ventas alojamiento / ocupadas)", formato: "importe2", num: "g:alojamiento", den: "s:ocu" },
      { id: "s:revpar", etiqueta: "RevPAR (ventas alojamiento / disponibles)", formato: "importe2", num: "g:alojamiento", den: "s:disp" });
    var filasRatio = ratios.map(function (r) { return { id: r.id, tipo: "estadistica", etiqueta: r.etiqueta, nivel: 0, formato: r.formato, celdas: {}, r: r }; });
    ents.filter(function (e) { return e.tipo !== "elim"; }).forEach(function (e) {
      var claves = per.meses.map(function (m) { return e.clave + "_m" + m; }).concat([e.clave + "_t"]);
      per.meses.forEach(function (m, i) {
        var k = claves[i];
        if (e.tipo === "hotel") { ocu.celdas[k] = { v: valor(e.hoja, "s:ocu", "m" + m) }; disp.celdas[k] = { v: disponibles(b.fc.criterios, e.hoja.h, m) }; return; }
        [ocu, disp].forEach(function (f) {
          f.celdas[k] = formula(e.tipo === "cons" ? suma([ref(f.id, "agg_m" + m)]) : suma(e.hojas.map(function (x) { return ref(f.id, "h" + x.h + "_m" + m); })));
        });
      });
      [ocu, disp].forEach(function (f) { f.celdas[e.clave + "_t"] = rango(f.id, claves[0], claves[claves.length - 2]); });
      filasRatio.forEach(function (f) { claves.forEach(function (k) { f.celdas[k] = cociente(ref(f.r.num, k), ref(f.r.den, k)); }); });
    });
    filasRatio.forEach(function (f) { delete f.r; });
    return [ocu, disp].concat(filasRatio);
  }

  /** Modelo del Forecast completo y consolidado (bloques en horizontal × meses del periodo). */
  function hojaCompleto(b, elim, per) {
    var ents = entidades(b), filas = filasCompleto(b, elim);
    celdasImportes(filas, ents, per, elim);
    var conAlojamiento = filas.some(function (f) { return f.id === "g:alojamiento"; });
    filas = filas.concat(filasEstadistica(b, ents, per, conAlojamiento));
    var externos = {};
    externos[HOJA_ELIM] = {};
    elim.aplicadas.forEach(function (a) { externos[HOJA_ELIM]["r:" + a.regla.clave] = { celdas: celdasSerie(a.serie) }; });
    return calcularValores({ id: "completo", hotel: null, hoja: "Completo",
      titulo: "Forecast completo y consolidado FC " + b.p0.anio + (per.anio ? "" : " · " + per.texto),
      cabecera: I.cabecera(b.p0, b.estado, null, b.contexto).filter(function (x) { return x.indexOf("Agregado:") !== 0; }).concat([
        "Agregado = suma simple de los hoteles. Consolidado = Agregado + Eliminaciones intragrupo (detalle en la hoja Eliminaciones). Los beneficios por participaciones no se eliminan.",
        "Periodo: " + (per.anio ? "año completo" : per.texto) + ". Pliega los meses con los botones de las columnas."]),
      leyenda: [], columnas: columnasCompleto(ents, per), filas: filas }, externos);
  }

  function celdasSerie(serie) { var c = {}; COL_MES.forEach(function (k, i) { c[k] = { v: serie[i] }; }); return c; }

  /* ---------------- Resumen y Análisis ---------------- */

  /** Filas de hotel y subtotales (hoteles, no hoteles, total grupo) con las columnas dadas. */
  function filasPorHotel(b, celdasHotel, columnasSuma, celdasDerivadas) {
    var filas = [], grupo = function (id, etiqueta, hojas) {
      var f = { id: id, tipo: "total", etiqueta: etiqueta, nivel: 0, celdas: {} };
      var hijas = hojas.map(function (x) {
        return { id: "x:" + x.h, tipo: "detalle", etiqueta: x.ficha.nombre, nivel: 1, grupo: id, celdas: celdasHotel(x) };
      });
      columnasSuma.forEach(function (k) { f.celdas[k] = formula(suma(hijas.map(function (x) { return ref(x.id, k); }))); });
      filas.push(f);
      hijas.forEach(function (x) { filas.push(x); });
    };
    grupo("t:hot", "TOTAL HOTELES", b.hojas.filter(function (x) { return x.ficha.hotelera; }));
    grupo("t:noh", "TOTAL NO HOTELES", b.hojas.filter(function (x) { return !x.ficha.hotelera; }));
    var total = { id: "t:grupo", tipo: "margen", etiqueta: "TOTAL GRUPO (agregado)", nivel: 0, celdas: {} };
    columnasSuma.forEach(function (k) { total.celdas[k] = formula(suma([ref("t:hot", k), ref("t:noh", k)])); });
    filas.push(total);
    filas.forEach(function (f) { celdasDerivadas(f); });
    return filas;
  }

  /** Hoja Resumen de un escenario: una fila por hotel con habitaciones, ventas, personal, márgenes… */
  function hojaResumen(b, escenario) {
    var col = escenario === "p0" ? "p0" : "anio", criterios = escenario === "p0" ? b.p0.criterios : b.fc.criterios;
    var sumas = ["hab"].concat(MAGNITUDES.map(function (m) { return m.clave; }));
    var filas = filasPorHotel(b, function (x) {
      var c = { hab: { v: habitaciones(criterios, x.h) } };
      MAGNITUDES.forEach(function (m) { c[m.clave] = { v: valor(x, m.fila, col) }; });
      return c;
    }, sumas, function (f) {
      f.celdas.persPct = cociente(ref(f.id, "personal"), ref(f.id, "ventas"));
      f.celdas.ebitdaSinMf = formula(suma([ref(f.id, "ebitda"), ref(f.id, "mf")]));
    });
    var cols = [{ clave: "concepto", titulo: "Hotel", formato: "texto", ancho: 34 }, { clave: "hab", titulo: "Hab.", formato: "entero", ancho: 8 }];
    MAGNITUDES.forEach(function (m) {
      cols.push({ clave: m.clave, titulo: m.titulo, formato: "importe", ancho: 14 });
      if (m.clave === "personal") cols.push({ clave: "persPct", titulo: "% Personal", formato: "pct", ancho: 10 });
      if (m.clave === "ebitda") cols.push({ clave: "ebitdaSinMf", titulo: "EBITDA sin MF", formato: "importe", ancho: 14 });
    });
    var nombre = escenario === "p0" ? "P0 " + b.p0.anio : b.nombre;
    return calcularValores({ id: "resumen:" + escenario, hotel: null, hoja: "Resumen " + (escenario === "p0" ? "P0" : b.corto),
      titulo: "Resumen " + nombre + " por hotel", cabecera: I.cabecera(b.p0, b.estado, null, b.contexto).concat(["Escenario: " + nombre +
        (escenario === "p0" ? " (presupuesto inicial)" : b.escenario === "fc" ? " (forecast vivo)" : "") + ". Habitaciones: máximo del año en los criterios de alojamiento."]),
      leyenda: [], columnas: cols, filas: filas }, {});
  }

  /** Hoja Análisis: ventas, GOP, EBITDA y RN de cada hotel, FC frente a P0 y al cierre estimado del año anterior. */
  function hojaAnalisis(b) {
    var ant = b.p0.base.anioAct, sumas = [];
    ANALISIS.forEach(function (k) { ["fc", "p0", "ant"].forEach(function (e) { sumas.push(k + "_" + e); }); });
    var magnitud = function (k) { return MAGNITUDES.find(function (m) { return m.clave === k; }); };
    var filas = filasPorHotel(b, function (x) {
      var c = {};
      ANALISIS.forEach(function (k) { [["fc", "anio"], ["p0", "p0"], ["ant", "ant"]].forEach(function (e) { c[k + "_" + e[0]] = { v: valor(x, magnitud(k).fila, e[1]) }; }); });
      return c;
    }, sumas, function (f) {
      ANALISIS.forEach(function (k) {
        [["dp0", "pp0", "p0"], ["dant", "pant", "ant"]].forEach(function (d) {
          f.celdas[k + "_" + d[0]] = dif(f.id, k + "_fc", k + "_" + d[2]);
          f.celdas[k + "_" + d[1]] = cociente(ref(f.id, k + "_" + d[0]), ref(f.id, k + "_" + d[2]));
        });
      });
    });
    var cols = [{ clave: "concepto", titulo: "Hotel", formato: "texto", ancho: 34 }];
    ANALISIS.forEach(function (k) {
      [["fc", "FC " + b.p0.anio, "importe"], ["p0", "Ppto " + b.p0.anio, "importe"], ["dp0", "FC − Ppto", "importe"], ["pp0", "%", "pct"],
        ["ant", ant + " est.", "importe"], ["dant", "FC − " + ant, "importe"], ["pant", "%", "pct"]].forEach(function (c, i) {
        cols.push({ clave: k + "_" + c[0], titulo: c[1], formato: c[2], ancho: c[2] === "pct" ? 8 : 13, bloque: i ? null : magnitud(k).titulo });
      });
    });
    return calcularValores({ id: "analisis", hotel: null, hoja: "Análisis", titulo: "Análisis FC " + b.p0.anio + ": márgenes por hotel",
      cabecera: I.cabecera(b.p0, b.estado, null, b.contexto).concat(["FC frente al presupuesto inicial (P0) y al cierre " + ant + " estimado en el presupuesto."]),
      leyenda: [], columnas: cols, filas: filas }, {});
  }

  /* ---------------- Por partida ---------------- */

  // Totales y márgenes que también se pueden pedir, con su nombre en FCInformes.margenes.
  var MARGEN = { "t:ing": "ingresos", "t:gas": "gastos", "m:gop": "gop", "m:ebitda": "ebitda", "m:rn": "rn" };

  /** Partidas que se pueden pedir: bloque (alojamiento…), nodo USALI de una línea o margen (m:gop…). */
  function partidas(b, partida) {
    var u = U.estructuraUnion(b.hojas.map(function (x) { return x.modelo; }));
    if (partida === null || partida === undefined || partida === "") return u.orden.filter(function (id) { return id.indexOf("g:") === 0; });
    var id = MARGEN[partida] ? partida : /^\d+$/.test(String(partida)) ? "d:" + partida : "g:" + partida;
    if (!u.filas[id]) throw new Error("La partida " + partida + " no está en ningún hotel del informe");
    return [id];
  }

  /** Hoja de una partida: importes mensuales, año y P0 de cada hotel que la tiene, con el total arriba. */
  function hojaPartida(b, id, usadas) {
    var hojas = b.hojas.filter(function (x) { return !!x.idx[id]; }), etiqueta = hojas[0].idx[id].etiqueta;
    var comparar = b.escenario === "fc", importes = COL_MES.concat(comparar ? ["p0"] : []), total = { id: "t:total", tipo: "total", etiqueta: "TOTAL", nivel: 0, celdas: {} };
    var filas = [total].concat(hojas.map(function (x) {
      var c = {};
      importes.forEach(function (k) { c[k] = { v: valor(x, id, k) }; });
      return { id: "x:" + x.h, tipo: "detalle", etiqueta: x.ficha.nombre, nivel: 1, grupo: "t:total", celdas: c };
    }));
    importes.forEach(function (k) { total.celdas[k] = formula(suma(filas.slice(1).map(function (x) { return ref(x.id, k); }))); });
    filas.forEach(function (f) {
      f.celdas.anio = rango(f.id, "m1", "m" + N);
      if (!comparar) return;
      f.celdas.difP0 = dif(f.id, "anio", "p0");
      f.celdas.pctP0 = cociente(ref(f.id, "difP0"), ref(f.id, "p0"));
    });
    var cols = [{ clave: "concepto", titulo: "Hotel", formato: "texto", ancho: 34 }];
    COL_MES.forEach(function (k, i) { cols.push({ clave: k, titulo: MESES[i] + " " + String(b.escenario === "ant" ? b.p0.base.anioAct : b.escenario === "sig" ? b.p0.anio + 1 : b.p0.anio).slice(2), formato: "importe", ancho: 12, grupo: "mes", mes: comparar ? i + 1 : undefined }); });
    cols.push({ clave: "anio", titulo: b.nombre, formato: "importe", ancho: 14 });
    if (comparar) cols.push({ clave: "p0", titulo: "Ppto " + b.p0.anio, formato: "importe", ancho: 14 },
      { clave: "difP0", titulo: "FC − Ppto", formato: "importe", ancho: 13 }, { clave: "pctP0", titulo: "% s/ ppto", formato: "pct", ancho: 9 });
    var hoja = etiqueta, n = 2;
    while (usadas[hoja]) hoja = etiqueta + " (" + n++ + ")";
    usadas[hoja] = true;
    return calcularValores({ id: "partida:" + id, hotel: null, hoja: hoja, partida: id, titulo: "Por partida " + b.nombre + ": " + etiqueta,
      cabecera: I.cabecera(b.p0, b.estado, null, b.contexto).concat([(MARGEN[id] ? "Total" : id.indexOf("g:") === 0 ? "Bloque" : "Línea") + " " + etiqueta + " por hotel."]),
      leyenda: [], columnas: cols, filas: filas }, {});
  }

  /* ---------------- Control ---------------- */

  /** Importes directos (valorEfectivo, sin pasar por ningún modelo) de un hotel en unos meses. */
  function directo(p0, fc, h, meses) {
    var sec = {}, bloques = {};
    U.SECCIONES.forEach(function (x) { sec[x] = 0; });
    p0.base.porHotel[h].grupos.forEach(function (g) {
      var s = 0;
      g.detalle.forEach(function (d) { meses.forEach(function (m) { s += Forecast.valorEfectivo(fc, h, d.nodo, m).valor; }); });
      sec[g.seccion] += s;
      bloques[g.catClave] = s;
    });
    var r = I.margenes(sec);
    r.bloques = bloques;
    return r;
  }

  /** Fila de Control: valor del libro (fórmula a su celda) frente al cálculo directo. */
  function filaControl(filas, hoja, concepto, r, directoV) {
    var id = "c:" + filas.length;
    filas.push({ id: id, tipo: "detalle", etiqueta: concepto, nivel: 2, celdas: { hotel: { v: hoja }, concepto: { v: concepto },
      libro: formula(suma([r])), forecast: { v: directoV }, dif: dif(id, "libro", "forecast") } });
  }

  /** Comprobaciones del Completo: cada hotel, agregado, subtotales, consolidado y eliminaciones. */
  function controlCompleto(b, elim, per, filas, dir) {
    var t = "_t", tot = { ing: 0, rn: 0 }, hot = 0, noh = 0, elimIng = 0;
    b.hojas.forEach(function (x) {
      var d = dir(b.fc, x.h, per.meses);
      filaControl(filas, "Completo", x.ficha.nombre + " · ingresos", ref("t:ing", "h" + x.h + t, "Completo"), d.ingresos);
      filaControl(filas, "Completo", x.ficha.nombre + " · resultado neto", ref("m:rn", "h" + x.h + t, "Completo"), d.rn);
      tot.ing += d.ingresos; tot.rn += d.rn;
      if (x.ficha.hotelera) hot += d.rn; else noh += d.rn;
    });
    elim.aplicadas.forEach(function (a) {
      var anual = sumar(a.emisores.map(function (x) { return dir(b.fc, x.h, COL_MES.map(function (_, i) { return i + 1; })).bloques[a.regla.catIngreso] || 0; }));
      filaControl(filas, HOJA_ELIM, a.regla.descripcion + " · año", ref("r:" + a.regla.clave, "anio", HOJA_ELIM), anual);
      elimIng += sumar(per.meses.map(function (m) { return a.serie[m - 1]; }));
    });
    filaControl(filas, "Completo", "Agregado · resultado neto", ref("m:rn", "agg" + t, "Completo"), tot.rn);
    filaControl(filas, "Completo", "Total hoteles · resultado neto", ref("m:rn", "hot" + t, "Completo"), hot);
    filaControl(filas, "Completo", "Total no hoteles · resultado neto", ref("m:rn", "noh" + t, "Completo"), noh);
    filaControl(filas, "Completo", "Consolidado · resultado neto (= agregado)", ref("m:rn", "cons" + t, "Completo"), tot.rn);
    filaControl(filas, "Completo", "Consolidado · ingresos (agregado − eliminados)", ref("t:ing", "cons" + t, "Completo"), tot.ing - elimIng);
  }

  /** Comprobaciones de Resumen, Análisis y Por partida frente al cálculo directo. */
  function controlResto(b, modelos, filas, dir) {
    var anio = COL_MES.map(function (_, i) { return i + 1; }), porHoja = {};
    modelos.forEach(function (m) { porHoja[m.id] = m; });
    var dFc = {}, dP0 = {};
    b.hojas.forEach(function (x) { dFc[x.h] = dir(b.fc, x.h, anio); dP0[x.h] = dir(b.fcP0, x.h, anio); });
    var total = function (d, k) { return sumar(b.hojas.map(function (x) { return d[x.h][k]; })); };
    [["resumen:fc", dFc], ["resumen:p0", dP0]].forEach(function (r) {
      var m = porHoja[r[0]];
      if (!m) return;
      b.hojas.forEach(function (x) { filaControl(filas, m.hoja, x.ficha.nombre + " · RN", ref("x:" + x.h, "rn", m.hoja), r[1][x.h].rn); });
      filaControl(filas, m.hoja, "Total grupo · ventas", ref("t:grupo", "ventas", m.hoja), total(r[1], "ingresos"));
      filaControl(filas, m.hoja, "Total grupo · RN", ref("t:grupo", "rn", m.hoja), total(r[1], "rn"));
    });
    if (porHoja.analisis) {
      filaControl(filas, "Análisis", "Total grupo · RN FC", ref("t:grupo", "rn_fc", "Análisis"), total(dFc, "rn"));
      filaControl(filas, "Análisis", "Total grupo · RN P0", ref("t:grupo", "rn_p0", "Análisis"), total(dP0, "rn"));
    }
    modelos.filter(function (m) { return m.partida; }).forEach(function (m) {
      var directoV = MARGEN[m.partida] ? total(dFc, MARGEN[m.partida]) : m.partida.indexOf("g:") === 0 ? sumar(b.hojas.map(function (x) { return dFc[x.h].bloques[m.partida.slice(2)] || 0; }))
        : sumar(b.hojas.map(function (x) { return sumar(anio.map(function (mes) { return x.idx[m.partida] ? Forecast.valorEfectivo(b.fc, x.h, +m.partida.slice(2), mes).valor : 0; })); }));
      filaControl(filas, m.hoja, "Total · año", ref("t:total", "anio", m.hoja), directoV);
    });
  }

  function hojaControl(b, filas, modelos) {   // b: solo su contexto
    var externos = {};
    modelos.forEach(function (m) { var idx = {}; m.filas.forEach(function (f) { idx[f.id] = f; }); externos[m.hoja] = idx; });
    return calcularValores({ id: "control", hotel: null, hoja: "Control", titulo: "Control: libro frente al forecast calculado",
      cabecera: ["Cada fila compara el libro con el forecast recalculado directamente (valorEfectivo). Diferencia admitida: 0,00 €.",
        "Generado por " + b.contexto.usuario + " el " + b.contexto.fecha], leyenda: [],
      columnas: [{ clave: "hotel", titulo: "Hoja", formato: "texto", ancho: 22 }, { clave: "concepto", titulo: "Comprobación", formato: "texto", ancho: 52 },
        { clave: "libro", titulo: "Libro", formato: "importe", ancho: 16 }, { clave: "forecast", titulo: "Forecast", formato: "importe", ancho: 16 },
        { clave: "dif", titulo: "Diferencia", formato: "importe", ancho: 14 }], filas: filas }, externos);
  }

  /* ---------------- Libro ---------------- */

  /**
   * Libro de informes de grupo con las partes pedidas y una hoja Control común.
   * @param {Object} p0 Presupuesto inicial.
   * @param {Object} estado Estado del forecast.
   * @param {{partes: string[], hoteles?: Array, reglas?: Object[], desde?: number, hasta?: number, meses?: number[], partida?: string, escenario?: string}} opciones
   *   partes ⊂ completo | resumen | analisis | partida; reglas = resolverReglas(...) (obligatorias con completo).
   *   escenario = fc (por defecto) | p0 | ant | sig: solo para resumen y partida, que salen con ese escenario.
   * @param {{usuario: string, fecha: string}} contexto Quién y cuándo genera.
   * @returns {{modelos: Object[], ambito: string, errores: string[], eliminaciones: Object|null}}
   */
  function libroGrupo(p0, estado, opciones, contexto) {
    var partes = opciones.partes || [];
    if (!partes.length || partes.some(function (x) { return PARTES.indexOf(x) === -1; })) throw new Error("Partes no válidas: " + partes.join(", ") + " (válidas: " + PARTES.join(", ") + ")");
    if (partes.indexOf("completo") !== -1 && !Array.isArray(opciones.reglas)) throw new Error("El consolidado necesita las reglas de consolidación");
    if (opciones.escenario && partes.some(function (x) { return x !== "resumen" && x !== "partida"; })) throw new Error("El escenario solo se elige en Resumen y Por partida");
    var b = base(p0, estado, opciones.hoteles || null, contexto, opciones.escenario), per = opciones.meses ? periodoMeses(opciones.meses) : periodo(opciones.desde, opciones.hasta);
    if (!per.anio && partes.some(function (x) { return x !== "completo"; })) throw new Error("El periodo solo se aplica al Completo");
    var dir = function (fc, h, meses) { return directo(p0, fc, h, meses); }, modelos = [], filasCtl = [], elim = null, usadas = {};
    if (partes.indexOf("completo") !== -1) {
      elim = eliminaciones(b, opciones.reglas);
      var elimHoja = hojaEliminaciones(b, elim);
      modelos.push(hojaCompleto(b, elim, per), elimHoja);
      controlCompleto(b, elim, per, filasCtl, dir);
    }
    if (partes.indexOf("resumen") !== -1) modelos.push.apply(modelos, (opciones.escenario ? ["fc"] : ["fc", "p0"]).map(function (e) { return hojaResumen(b, e); }));
    if (partes.indexOf("analisis") !== -1) modelos.push(hojaAnalisis(b));
    if (partes.indexOf("partida") !== -1) partidas(b, opciones.partida).forEach(function (id) { modelos.push(hojaPartida(b, id, usadas)); });
    controlResto(b, modelos, filasCtl, dir);
    var control = hojaControl(b, filasCtl, modelos);
    modelos.push(control);
    var ambito = (b.todos ? "Todos" : b.hojas.length <= 3 ? b.hojas.map(function (x) { return x.ficha.nombreHoja || x.ficha.nombre; }).join("-") : b.hojas.length + "_hoteles") +
      (per.anio ? "" : "_" + per.sufijo) + (opciones.partida ? "_" + modelos[modelos.length - 2].hoja : "");
    var errores = I.descuadres(control).map(function (x) { return "Control descuadrado: " + x; }).concat(I.evaluarLibro(modelos));
    return { modelos: modelos, ambito: ambito, errores: errores, eliminaciones: elim };
  }

  return { PARTES: PARTES, resolverReglas: resolverReglas, libroGrupo: libroGrupo, periodo: periodo, calcularValores: calcularValores,
    hotelesDeSociedad: hotelesDeSociedad, escenarios: escenarios,
    util: { rango: rango, cociente: cociente, formula: formula, dif: dif, filaControl: filaControl, hojaControl: hojaControl, disponibles: disponibles } };
});
