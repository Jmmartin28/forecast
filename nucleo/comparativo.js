/* comparativo.js — Cuenta de resultados de dos selecciones A y B (escenario × sociedades) y su
   diferencia A − B, por meses y año. Escenarios: forecast, presupuesto, año anterior estimado y
   presupuesto del año siguiente.

   Funciona en el navegador (window.FCComparativo) y en Node (module.exports). */
(function (raiz, fabrica) {
  "use strict";
  if (typeof module === "object" && module.exports) {
    module.exports = fabrica(require("./informes.js"), require("./informes_grupo.js"), require("./hoja.js"));
  } else raiz.FCComparativo = fabrica(raiz.FCInformes, raiz.FCInformesGrupo, raiz.FCHoja);
})(typeof self !== "undefined" ? self : this, function (Informes, Grupo, Hoja) {
  "use strict";

  var U = Informes.util, G = Grupo.util, ref = U.ref, MESES = Informes.MESES, TODO = MESES.map(function (_, i) { return i + 1; });

  /** Escenarios que se pueden comparar: clave → nombre. */
  function escenarios(p0) {
    var todos = Grupo.escenarios(p0), res = {};
    Object.keys(todos).forEach(function (k) { res[k] = todos[k].nombre; });
    return res;
  }

  /** Columnas de A, B y la diferencia, cada lado con su color; en el forecast se marcan los meses reales. */
  function columnas(nombres, estado, lados) {
    var cols = [{ clave: "concepto", titulo: "Concepto", formato: "texto", ancho: 38 }];
    ["a", "b", "d"].forEach(function (lado) {
      var tono = lado === "d" ? "dif" : lado, meses = MESES.map(function (m, i) { return { clave: lado + "_m" + (i + 1), titulo: m, formato: "importe", ancho: 12, grupo: "mes", bloque: i ? null : nombres[lado], tono: tono }; });
      cols = cols.concat(lados[lado] && lados[lado].escenario === "fc" ? Informes.conReales(meses, estado, lados[lado].hoteles) : meses,
        [{ clave: lado + "_t", titulo: lado === "d" ? "€" : "Año", formato: "importe", ancho: 13, bloque: nombres[lado], tono: tono }]);
    });
    return cols.concat([{ clave: "d_p", titulo: "%", formato: "pct", ancho: 11, tono: "dif" }]);
  }

  /** Celdas de un lado en una fila: valores en las líneas y fórmulas en bloques, totales y ADR. */
  function celdasLado(f, lado, series, hijos, cascada) {
    TODO.map(function (m) { return "_m" + m; }).concat(["_t"]).forEach(function (s, i) {
      var k = lado + s, esTotal = i === MESES.length;
      if (f.id === "s:adr") f.celdas[k] = G.cociente(ref("g:alojamiento", k), ref("s:ocu", k));
      else if (esTotal) f.celdas[k] = G.rango(f.id, lado + "_m1", lado + "_m12");
      else if (f.tipo === "grupo") f.celdas[k] = G.formula(U.suma(hijos[f.id].map(function (id) { return ref(id, k); })));
      else if (cascada[f.id]) f.celdas[k] = G.formula(U.lineal(cascada[f.id].map(function (t) { return { signo: t.signo, ref: ref(t.fila, k) }; })));
      else f.celdas[k] = { v: series[f.id] ? series[f.id][i] : 0 };
    });
  }

  /**
   * Modelo del comparativo.
   * @param {{a: Lado, b: Lado}} lados Lado = {escenario: "fc"|"p0"|"ant"|"sig", hoteles: string[], nombre: string}.
   */
  function modelo(p0, estado, lados, contexto) {
    var nombres = escenarios(p0), union = [], series = {}, secciones = {};
    ["a", "b"].forEach(function (k) {
      if (!nombres[lados[k].escenario]) throw new Error("Escenario no válido: " + lados[k].escenario + " (válidos: " + Object.keys(nombres).join(", ") + ")");
      if (!lados[k].hoteles.length) throw new Error("La selección " + k.toUpperCase() + " no tiene sociedades");
      lados[k].hoteles.map(String).forEach(function (h) { if (union.indexOf(h) === -1) union.push(h); });
      series[k] = Hoja.construir(p0, estado, lados[k].hoteles).series[lados[k].escenario];
    });
    union.forEach(function (h) { p0.base.porHotel[h].grupos.forEach(function (g) { secciones["g:" + g.catClave] = g.seccion; }); });
    var hijos = {}, filas = Hoja.estructura(p0, union).filter(function (x) { return x.id !== "s:pocu"; }).map(function (x) {
      if (x.grupo) (hijos[x.grupo] = hijos[x.grupo] || []).push(x.id);
      return { id: x.id, tipo: x.tipo, etiqueta: x.etiqueta, nivel: x.nivel, grupo: x.grupo, seccion: secciones[x.id], formato: x.formato, celdas: {} };
    }).filter(function (x) { return x.id !== "s:adr" || secciones["g:alojamiento"]; });
    var t = U.terminosCascada(filas.filter(function (f) { return f.tipo === "grupo"; }));
    var cascada = { "t:ing": t.ing, "t:gas": t.gas, "m:gop": t.gop, "m:ebitda": t.ebitda, "m:rn": t.rn };
    filas.forEach(function (f) {
      ["a", "b"].forEach(function (lado) { celdasLado(f, lado, series[lado], hijos, cascada); });
      TODO.map(function (m) { return "_m" + m; }).concat(["_t"]).forEach(function (s) { f.celdas["d" + s] = G.dif(f.id, "a" + s, "b" + s); });
      f.celdas.d_p = G.cociente(ref(f.id, "d_t"), ref(f.id, "b_t"));
    });
    var titulo = function (k) { return k.toUpperCase() + " · " + nombres[lados[k].escenario] + " · " + lados[k].nombre; };
    return Grupo.calcularValores({ id: "comparativo", hotel: null, hoja: "Comparativo", titulo: "Comparativo de la cuenta de resultados",
      cabecera: Informes.cabecera(p0, estado, null, contexto, titulo("a") + "   frente a   " + titulo("b") + "   (diferencia = A − B; % sobre B)"),
      columnas: columnas({ a: titulo("a"), b: titulo("b"), d: "Diferencia (A − B)" }, estado, lados), filas: filas }, {});
  }

  /** Resultado de cada lado calculado sin pasar por el modelo. */
  function directo(p0, datos, lado) {
    var hs = lado.hoteles.map(String), esc = lado.escenario;
    if (esc === "fc") return Informes.totales(p0, datos.fc, hs);
    if (esc === "sig") return Informes.totales(p0, datos.prevision, hs);
    var s = Hoja.seriesDe(p0, Hoja.escenarios(p0, datos.estado), hs)[esc];
    return { ingresos: Hoja.importe(s, "t:ing", TODO), ebitda: Hoja.importe(s, "m:ebitda", TODO), rn: Hoja.importe(s, "m:rn", TODO) };
  }

  /** Libro con el comparativo y su Control. */
  function libro(p0, estado, lados, contexto) {
    var m = modelo(p0, estado, lados, contexto), filas = [];
    ["a", "b"].forEach(function (k) {
      var datos = Hoja.construir(p0, estado, lados[k].hoteles);
      datos.estado = estado;
      var d = directo(p0, datos, lados[k]);
      [["t:ing", "ingresos"], ["m:ebitda", "ebitda"], ["m:rn", "rn"]].forEach(function (x) { G.filaControl(filas, m.hoja, k.toUpperCase() + " · " + x[1], ref(x[0], k + "_t", m.hoja), d[x[1]]); });
    });
    var control = G.hojaControl({ contexto: contexto }, filas, [m]), modelos = [m, control];
    return { modelos: modelos, ambito: lados.a.escenario + "_" + lados.b.escenario,
      errores: Informes.descuadres(control).map(function (x) { return "Control descuadrado: " + x; }).concat(Informes.evaluarLibro(modelos)) };
  }

  return { escenarios: escenarios, modelo: modelo, libro: libro };
});
