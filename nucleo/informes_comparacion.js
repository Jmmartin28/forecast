/* informes_comparacion.js — Modelo de tabla de la Comparación de dos forecasts del mismo P0
   (dos fotos, una foto y el forecast vivo, o cualquiera de ellos con el presupuesto inicial),
   para pantalla y Excel, con la notación de informes.js.

   Hoja "Comparación": por hotel, el resultado neto (fórmula de sus bloques) y cada bloque
   con A, B, B − A y %; al final los totales del grupo (ingresos, gastos, GOP, EBITDA, RN)
   como fórmulas sobre las filas de bloque. Hoja "Control": resultado de cada hotel y del
   grupo en el libro frente al forecast recalculado de A y de B.

   Funciona en el navegador (window.FCInformesComparacion) y en Node (module.exports). */
(function (raiz, fabrica) {
  "use strict";
  if (typeof module === "object" && module.exports) {
    module.exports = fabrica(require("./estado.js"), require("./forecast.js"), require("./informes.js"));
  } else raiz.FCInformesComparacion = fabrica(raiz.FCEstado, raiz.FCForecast, raiz.FCInformes);
})(typeof self !== "undefined" ? self : this, function (Estado, Forecast, Informes) {
  "use strict";

  var U = Informes.util, N = 12;
  // Signo de cada sección en el resultado neto y en qué total del grupo entra.
  var SIGNO = { ing: 1, dir: -1, ind: -1, mf: -1, arr: -1, onp: -1, soc: -1 };
  var LADOS = ["a", "b"];

  var col = function (clave, titulo, formato, ancho) { return { clave: clave, titulo: titulo, formato: formato, ancho: ancho }; };

  /** Celdas de diferencia y % a partir de las columnas a y b de una fila. */
  function diferencias(fila) {
    var c = fila.celdas, id = fila.id;
    c.dif = { v: c.b.v - c.a.v, formula: U.lineal([{ signo: 1, ref: U.ref(id, "b") }, { signo: -1, ref: U.ref(id, "a") }]) };
    c.pct = { v: c.a.v ? c.dif.v / c.a.v : null, formula: { op: "cociente", num: U.ref(id, "dif"), den: U.ref(id, "a") } };
    return fila;
  }

  /** Filas de bloque de un hotel: importe anual de A y B por bloque. */
  function filasBloques(p0, fcs, h) {
    return p0.base.porHotel[h].grupos.map(function (g) {
      var c = {};
      LADOS.forEach(function (l) {
        var total = 0;
        g.detalle.forEach(function (d) { for (var m = 1; m <= N; m++) total += Forecast.valorEfectivo(fcs[l], h, d.nodo, m).valor; });
        c[l] = { v: total };
      });
      return diferencias({ id: "b:" + h + ":" + g.catClave, tipo: "detalle", etiqueta: g.nombre, nivel: 2, grupo: "h:" + h, seccion: g.seccion, celdas: c });
    });
  }

  /** Fila con fórmula lineal (con signo) sobre otras filas, en A y B. */
  function filaFormula(id, etiqueta, tipo, terminos, porId) {
    var c = {};
    LADOS.forEach(function (l) {
      c[l] = { v: U.sumar(terminos.map(function (t) { return t.signo * porId[t.fila].celdas[l].v; })),
        formula: U.lineal(terminos.map(function (t) { return { signo: t.signo, ref: U.ref(t.fila, l) }; })) };
    });
    return diferencias({ id: id, tipo: tipo, etiqueta: etiqueta, nivel: 0, celdas: c });
  }

  /** Totales del grupo sobre todas las filas de bloque, con la cascada del motor. */
  function filasGrupo(bloques, porId) {
    var de = function (secs, signo) { return bloques.filter(function (f) { return secs.indexOf(f.seccion) !== -1; }).map(function (f) { return { fila: f.id, signo: signo }; }); };
    var filas = [], poner = function (id, et, tipo, t) { var f = filaFormula(id, et, tipo, t, porId); porId[id] = f; filas.push(f); };
    poner("g:ing", "GRUPO — TOTAL INGRESOS", "total", de(["ing"], 1));
    poner("g:gas", "GRUPO — TOTAL GASTOS", "total", de(["dir", "ind"], 1));
    poner("g:gop", "GRUPO — GOP", "margen", [{ fila: "g:ing", signo: 1 }, { fila: "g:gas", signo: -1 }]);
    poner("g:ebitda", "GRUPO — EBITDA", "margen", [{ fila: "g:gop", signo: 1 }].concat(de(["mf", "arr", "onp"], -1)));
    poner("g:rn", "GRUPO — RESULTADO NETO", "margen", [{ fila: "g:ebitda", signo: 1 }].concat(de(["soc"], -1)));
    return filas;
  }

  function describir(fuente) {
    return fuente.nombre + (fuente.detalle ? " (" + fuente.detalle + ")" : "");
  }

  function hojaComparacion(p0, fuentes, fcs, hoteles, contexto) {
    var filas = [], porId = {}, bloques = [];
    hoteles.forEach(function (h) {
      var bl = filasBloques(p0, fcs, h);
      bl.forEach(function (f) { porId[f.id] = f; });
      var rn = filaFormula("h:" + h, Informes.fichaHotel(p0, h).nombre + " — Resultado neto", "grupo", bl.map(function (f) { return { fila: f.id, signo: SIGNO[f.seccion] }; }), porId);
      porId[rn.id] = rn;
      filas.push(rn); filas = filas.concat(bl); bloques = bloques.concat(bl);
    });
    return { id: "comparacion", hotel: null, hoja: "Comparación", titulo: "Comparación del forecast " + p0.anio + ": " + fuentes.a.nombre + " frente a " + fuentes.b.nombre,
      cabecera: ["A: " + describir(fuentes.a), "B: " + describir(fuentes.b), "Presupuesto inicial (P0): " + p0.origen.nombre + " · versión " + p0.origen.versionId,
        "Importes anuales; suma simple de hoteles, sin eliminaciones de consolidado", "Generado por " + contexto.usuario + " el " + contexto.fecha],
      leyenda: [], filas: filas.concat(filasGrupo(bloques, porId)),
      columnas: [col("concepto", "Hotel / bloque", "texto", 44), col("a", "A: " + fuentes.a.nombre, "importe", 16), col("b", "B: " + fuentes.b.nombre, "importe", 16),
        col("dif", "B − A", "importe", 14), col("pct", "% s/ A", "pct", 9)] };
  }

  /** Control: RN de cada hotel y del grupo en el libro frente al forecast recalculado. */
  function hojaControl(p0, fcs, modelo, hoteles, contexto) {
    var filas = [];
    var añadir = function (idFila, concepto, lado, directo) {
      var id = "c:" + filas.length, libro = modelo.filas.find(function (f) { return f.id === idFila; }).celdas[lado].v;
      filas.push({ id: id, tipo: "detalle", etiqueta: concepto, nivel: 0, celdas: {
        hotel: { v: lado.toUpperCase() }, concepto: { v: concepto },
        libro: { v: libro, formula: U.suma([U.ref(idFila, lado, modelo.hoja)]) }, forecast: { v: directo },
        dif: { v: libro - directo, formula: U.lineal([{ signo: 1, ref: U.ref(id, "libro") }, { signo: -1, ref: U.ref(id, "forecast") }]) } } });
    };
    LADOS.forEach(function (l) {
      hoteles.forEach(function (h) { añadir("h:" + h, Informes.fichaHotel(p0, h).nombre, l, Informes.totales(p0, fcs[l], [h]).rn); });
      añadir("g:rn", "Grupo — resultado neto", l, Informes.totales(p0, fcs[l], hoteles).rn);
    });
    return { id: "control", hotel: null, hoja: "Control", titulo: "Control: libro frente al forecast recalculado", leyenda: [],
      cabecera: ["Resultado neto de cada hotel y del grupo, en A y en B. Diferencia admitida: 0,00 €.", "Generado por " + contexto.usuario + " el " + contexto.fecha],
      columnas: [col("hotel", "Lado", "texto", 8), col("concepto", "Hotel", "texto", 34), col("libro", "Libro", "importe", 16), col("forecast", "Forecast", "importe", 16), col("dif", "Diferencia", "importe", 14)],
      filas: filas };
  }

  /**
   * Libro de comparación de dos forecasts del mismo P0.
   * @param {Object} p0 Presupuesto inicial.
   * @param {{a: {nombre, detalle?, estado}, b: {nombre, detalle?, estado}}} fuentes Los dos forecasts.
   * @param {Array<string|number>|null} hoteles Hoteles (null = todos).
   * @param {{usuario: string, fecha: string}} contexto Quién y cuándo genera.
   * @returns {{modelos: Object[], ambito: string, errores: string[]}}
   */
  function libroComparacion(p0, fuentes, hoteles, contexto) {
    var fcs = {};
    LADOS.forEach(function (l) {
      if (!fuentes[l] || !fuentes[l].estado) throw new Error("Falta el forecast " + l.toUpperCase() + " de la comparación");
      Estado.validarEstado(fuentes[l].estado, p0);
      fcs[l] = Forecast.calcular(p0, fuentes[l].estado);
    });
    var todos = p0.criterios.hoteles.map(String), ids = hoteles ? hoteles.map(String) : todos;
    ids.forEach(function (h) { if (todos.indexOf(h) === -1) throw new Error("El hotel " + h + " no está en el forecast"); });
    var comp = hojaComparacion(p0, fuentes, fcs, ids, contexto), control = hojaControl(p0, fcs, comp, ids, contexto);
    var modelos = [comp, control];
    var errores = Informes.descuadres(control).map(function (x) { return "Control descuadrado: " + x; }).concat(Informes.evaluarLibro(modelos));
    return { modelos: modelos, ambito: fuentes.a.nombre + "-vs-" + fuentes.b.nombre, errores: errores };
  }

  return { libroComparacion: libroComparacion };
});
