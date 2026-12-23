/* informes.js — Modelos de tabla de los informes del forecast.

   Un MODELO DE TABLA describe un informe una sola vez: filas, columnas, valor, formato y
   origen (color) de cada celda, y qué celdas son FÓRMULAS (totales, márgenes, diferencias).
   La pantalla lo pinta y excel.js lo escribe: lo que se ve y lo que se descarga no pueden
   divergir. Los importes salen de FCForecast.valorEfectivo, con todos sus decimales.

   modelo = {
     id, hoja, titulo, cabecera: [texto],            como mucho dos líneas bajo el título
     columnas: [{clave, titulo, formato, ancho, grupo?, bloque?, marca?, tono?}],
                 bloque = título común sobre varias columnas; marca = aviso encima del
                 título ("Real"); tono = nombre del color de la cabecera (excel.js)
     filas:    [{id, tipo, etiqueta, nivel, grupo?, celdas: {clave: celda}}]
   }
   celda   = {v: número|texto|null, formato?, origen?, modificado?, op?, editable?, formula?}
   formula = {op: "lineal", terminos: [{signo, ref}]}        Σ signo × ref
           | {op: "rango", fila, desde, hasta}                suma de columnas de una fila
           | {op: "cociente", num: ref, den: ref}            num / den (vacío si den = 0)
   ref     = {fila, col, hoja?}                                hoja = otro modelo del libro

   El valor de una fórmula se calcula aquí con los mismos números; evaluarLibro() lo vuelve
   a calcular desde las referencias para comprobar que fórmula y valor coinciden.

   Funciona en el navegador (window.FCInformes) y en Node (module.exports). */
(function (raiz, fabrica) {
  "use strict";
  if (typeof module === "object" && module.exports) {
    module.exports = fabrica(require("./motor.js"), require("./estado.js"), require("./forecast.js"), require("./prevision.js"));
  } else raiz.FCInformes = fabrica(raiz.FCMotor, raiz.FCEstado, raiz.FCForecast, raiz.FCPrevision);
})(typeof self !== "undefined" ? self : this, function (Motor, Estado, Forecast, Prevision) {
  "use strict";

  var N = Motor.N_MESES, OCU = Motor.OCUPACION, ORIGEN = Forecast.ORIGEN;
  var MESES = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];
  var COL_MES = MESES.map(function (_, i) { return "m" + (i + 1); });
  var TOLERANCIA = 0.005;
  // Cascada de márgenes: secciones del motor que entran en cada total (signo +1 suma, −1 resta).
  var SECCIONES = ["ing", "dir", "ind", "mf", "arr", "onp", "soc"];

  var ref = function (fila, col, hoja) { var r = { fila: fila, col: col }; if (hoja) r.hoja = hoja; return r; };
  var lineal = function (terminos) { return { op: "lineal", terminos: terminos }; };
  var suma = function (refs) { return lineal(refs.map(function (r) { return { signo: 1, ref: r }; })); };
  var sumar = function (xs) { return xs.reduce(function (a, b) { return a + (b || 0); }, 0); };

  /** Tramos seguidos de una lista ordenada de meses: [1,2,3,6] → [[1,3],[6,6]]. */
  function tramosMeses(meses) {
    var res = [];
    meses.forEach(function (m) {
      var ultimo = res[res.length - 1];
      if (ultimo && ultimo[1] === m - 1) ultimo[1] = m; else res.push([m, m]);
    });
    return res;
  }
  /** "Ene–Mar, Jun"; los doce meses = "Año completo". */
  function textoMeses(meses) {
    if (meses.length === N) return "Año completo";
    return tramosMeses(meses).map(function (t) { return MESES[t[0] - 1] + (t[0] === t[1] ? "" : "–" + MESES[t[1] - 1]); }).join(", ");
  }

  /* ---------------- Columnas ---------------- */

  /** Columnas de la Hoja de trabajo FC (meses del forecast, año, P0 y año anterior). */
  function columnasHojaFC(p0) {
    var anio = p0.anio, ant = p0.base.anioAct;
    var cols = [{ clave: "concepto", titulo: "Concepto", formato: "texto", ancho: 38 }];
    COL_MES.forEach(function (c, i) { cols.push({ clave: c, titulo: MESES[i] + " " + String(anio).slice(2), formato: "importe", ancho: 12, grupo: "mes" }); });
    return cols.concat([
      { clave: "anio", titulo: "FC " + anio, formato: "importe", ancho: 14 },
      { clave: "p0", titulo: "Ppto " + anio + " (P0)", formato: "importe", ancho: 14 },
      { clave: "difP0", titulo: "FC − P0", formato: "importe", ancho: 13 },
      { clave: "pctP0", titulo: "% s/ P0", formato: "pct", ancho: 9 },
      { clave: "ant", titulo: "Cierre " + ant + " est. (ppto)", formato: "importe", ancho: 14 },
      { clave: "difAnt", titulo: "FC − " + ant, formato: "importe", ancho: 13 },
      { clave: "pctAnt", titulo: "% s/ " + ant, formato: "pct", ancho: 9 }
    ]);
  }

  /**
   * Una "vista" dice con qué se compara la hoja: la del forecast (P0 y año anterior) o la de la
   * previsión del año siguiente (forecast y P0). Las series son [12] por hotel y nodo.
   */
  function vistaForecast(p0, fcP0) {
    return { titulo: "Hoja de trabajo FC " + p0.anio, columnas: columnasHojaFC(p0), reales: true,
      p0: { nodos: function (h) { return p0.importes[h] || {}; }, ocu: function (h) { return fcP0.hoteles[h].ocu; }, criterios: p0.criterios },
      ant: { nodos: function (h) { return anterior(p0, h).nodos; }, ocu: function (h) { return anterior(p0, h).ocuMes; } } };
  }

  /** Vista de la previsión del año siguiente, comparada con el forecast y con el P0. */
  function vistaPrevision(p0, fc, fcP0) {
    var sig = p0.anio + 1, titulos = { anio: "Ppto " + sig, p0: "FC " + p0.anio, difP0: sig + " − FC", pctP0: "% s/ FC",
      ant: "Ppto " + p0.anio + " (P0)", difAnt: sig + " − P0", pctAnt: "% s/ P0" };
    var columnas = columnasHojaFC(p0).map(function (c) {
      return Object.assign({}, c, { titulo: c.grupo === "mes" ? MESES[+c.clave.slice(1) - 1] + " " + String(sig).slice(2) : titulos[c.clave] || c.titulo });
    });
    return { titulo: "Presupuesto " + sig + " (previsión)", columnas: columnas, reales: false,
      p0: { nodos: function (h) { return fc.hoteles[h].nodos; }, ocu: function (h) { return fc.hoteles[h].ocu; }, criterios: fc.criterios },
      ant: { nodos: function (h) { return p0.importes[h] || {}; }, ocu: function (h) { return fcP0.hoteles[h].ocu; }, criterios: p0.criterios } };
  }

  /** Celdas comunes de una fila con importes: año, diferencias y porcentajes. */
  function completarFila(fila, valores) {
    var c = fila.celdas, id = fila.id;
    c.anio = { v: sumar(COL_MES.map(function (k) { return c[k].v; })), formula: { op: "rango", fila: id, desde: "m1", hasta: "m12" } };
    c.p0 = c.p0 || { v: valores.p0 };
    c.ant = c.ant || { v: valores.ant };
    [["difP0", "pctP0", "p0"], ["difAnt", "pctAnt", "ant"]].forEach(function (k) {
      c[k[0]] = { v: c.anio.v - c[k[2]].v, formula: lineal([{ signo: 1, ref: ref(id, "anio") }, { signo: -1, ref: ref(id, k[2]) }]) };
      c[k[1]] = { v: c[k[2]].v ? c[k[0]].v / c[k[2]].v : null, formula: { op: "cociente", num: ref(id, k[0]), den: ref(id, k[2]) } };
    });
    return fila;
  }

  /* ---------------- Año anterior ---------------- */

  var anteriores = new WeakMap();   // el P0 es inmutable: su año anterior se calcula una vez
  /** Año anterior mensual de un hotel ({nodos, ocuMes}), igual que en Presupuestos. */
  function anterior(p0, h) {
    if (!anteriores.has(p0)) anteriores.set(p0, Motor.anioAnterior(p0.base, p0.criterios, p0.importes));
    return anteriores.get(p0)[h];
  }

  /* ---------------- Hoja de trabajo FC de un hotel ---------------- */

  /**
   * Fila de detalle (línea USALI) con el valor efectivo y el origen de cada mes. Una celda es
   * editable (ajuste manual) salvo en meses cerrados o reabiertos, que solo muestran el real.
   */
  function filaDetalle(estado, fc, vista, h, d, catClave) {
    var c = {}, f = { id: "d:" + d.nodo, tipo: "detalle", etiqueta: d.nombre, nivel: 2, grupo: "g:" + catClave, celdas: c };
    COL_MES.forEach(function (k, i) {
      var ve = Forecast.valorEfectivo(fc, h, d.nodo, i + 1);
      c[k] = { v: ve.valor, origen: ve.origen, op: ve.op, modificado: ve.criterioModificado, editable: !Estado.soloReal(estado, h, i + 1), nodo: d.nodo, mes: i + 1 };
    });
    return completarFila(f, { p0: sumar(vista.p0.nodos(h)[d.nodo] || []), ant: sumar(vista.ant.nodos(h)[d.nodo] || []) });
  }

  /** Fila de grupo (bloque): suma de sus detalles en cada columna de importes. */
  function filaGrupo(g, detalles) {
    var c = {}, f = { id: "g:" + g.catClave, tipo: "grupo", etiqueta: g.nombre, nivel: 1, seccion: g.seccion, celdas: c };
    COL_MES.concat(["p0", "ant"]).forEach(function (k) {
      c[k] = { v: sumar(detalles.map(function (d) { return d.celdas[k].v; })), formula: suma(detalles.map(function (d) { return ref(d.id, k); })) };
    });
    return completarFila(f, {});
  }

  /** Fila de total o margen: combinación con signo de filas de grupo o de otros totales. */
  function filaTotal(id, etiqueta, tipo, terminos, porId) {
    var c = {}, f = { id: id, tipo: tipo, etiqueta: etiqueta, nivel: 0, celdas: c };
    COL_MES.concat(["p0", "ant"]).forEach(function (k) {
      c[k] = { v: sumar(terminos.map(function (t) { return t.signo * porId[t.fila].celdas[k].v; })),
        formula: lineal(terminos.map(function (t) { return { signo: t.signo, ref: ref(t.fila, k) }; })) };
    });
    return completarFila(f, {});
  }

  /** Términos (filas de grupo con signo) de cada total de la cascada. */
  function terminosCascada(grupos) {
    var de = function (secs, signo) {
      return grupos.filter(function (g) { return secs.indexOf(g.seccion) !== -1; }).map(function (g) { return { fila: g.id, signo: signo }; });
    };
    return {
      ing: de(["ing"], 1), gas: de(["dir", "ind"], 1),
      gop: [{ fila: "t:ing", signo: 1 }, { fila: "t:gas", signo: -1 }],
      ebitda: [{ fila: "m:gop", signo: 1 }].concat(de(["mf", "arr", "onp"], -1)),
      rn: [{ fila: "m:ebitda", signo: 1 }].concat(de(["soc"], -1))
    };
  }

  /** Filas de grupo y detalle en el orden de la cascada, con los totales intercalados. */
  function filasCuentaResultados(grupos) {
    var porId = {}, salida = [];
    grupos.forEach(function (g) { porId[g.fila.id] = g.fila; g.detalles.forEach(function (d) { porId[d.id] = d; }); });
    var filasGrupo = grupos.map(function (g) { return g.fila; }), t = terminosCascada(filasGrupo);
    var poner = function (secs) {
      grupos.filter(function (g) { return secs.indexOf(g.fila.seccion) !== -1; })
        .forEach(function (g) { salida.push(g.fila); g.detalles.forEach(function (d) { salida.push(d); }); });
    };
    var total = function (id, etiqueta, tipo, terminos) { var f = filaTotal(id, etiqueta, tipo, terminos, porId); porId[id] = f; salida.push(f); };
    poner(["ing"]); total("t:ing", "TOTAL INGRESOS", "total", t.ing);
    poner(["dir", "ind"]); total("t:gas", "TOTAL GASTOS", "total", t.gas);
    total("m:gop", "GOP", "margen", t.gop);
    poner(["mf", "arr", "onp"]); total("m:ebitda", "EBITDA", "margen", t.ebitda);
    poner(["soc"]); total("m:rn", "RESULTADO NETO", "margen", t.rn);
    return { filas: salida, porId: porId };
  }

  var disponiblesAnio = function (criterios, h) { return Estado.MESES.map(function (m) { return Forecast.disponibles(criterios, h, m); }); };

  /** Fila de disponibles; de los años sin ese dato (el anterior) no se enseña nada. */
  function filaDisponibles(fc, vista, h) {
    var c = {}, f = { id: "s:disp", tipo: "estadistica", etiqueta: "Habitaciones disponibles", nivel: 0, formato: "entero", celdas: c }, serie = disponiblesAnio(fc.criterios, h);
    COL_MES.forEach(function (k, i) { c[k] = { v: serie[i] }; });
    completarFila(f, { p0: sumar(disponiblesAnio(vista.p0.criterios, h)), ant: vista.ant.criterios ? sumar(disponiblesAnio(vista.ant.criterios, h)) : 0 });
    return vista.ant.criterios ? f : sinAnterior(f);
  }
  function sinAnterior(f) { ["ant", "difAnt", "pctAnt"].forEach(function (k) { f.celdas[k] = { v: null }; }); return f; }

  /** Celdas de un cociente entre dos filas (ADR, % de ocupación) en meses, año y comparaciones. */
  function celdasCociente(num, den) {
    var c = {};
    COL_MES.concat(["anio", "p0", "ant"]).forEach(function (k) {
      var d = den.celdas[k].v;
      c[k] = { v: d ? num.celdas[k].v / d : null, formula: { op: "cociente", num: ref(num.id, k), den: ref(den.id, k) } };
    });
    return c;
  }

  /** Filas de estadística: ocupadas (con origen), disponibles, % de ocupación y ADR (fórmulas). */
  function filasEstadistica(fc, vista, h, porId) {
    var c = {}, ocu = { id: "s:ocu", tipo: "estadistica", etiqueta: "Habitaciones ocupadas", nivel: 0, formato: "entero", celdas: c };
    var origenOcu = fc.hoteles[h].origen[OCU] || [];
    COL_MES.forEach(function (k, i) {
      var o = origenOcu[i];
      c[k] = { v: fc.hoteles[h].ocu[i], origen: o ? o.origen : ORIGEN.CALCULADO, op: o ? o.op : null, editable: false };
    });
    completarFila(ocu, { p0: sumar(vista.p0.ocu(h)), ant: sumar(vista.ant.ocu(h)) });
    var disp = filaDisponibles(fc, vista, h), aloj = porId["g:alojamiento"];
    var filas = [ocu, disp, { id: "s:pocu", tipo: "estadistica", etiqueta: "% de ocupación", nivel: 0, formato: "pct", celdas: celdasCociente(ocu, disp) }];
    if (aloj) filas.push({ id: "s:adr", tipo: "estadistica", etiqueta: "ADR (ventas alojamiento / ocupadas)", nivel: 0, formato: "importe2", celdas: celdasCociente(aloj, ocu) });
    return filas;
  }

  /**
   * Las dos líneas de cabecera de un informe, bajo el título: de qué trata (el hotel, la línea
   * indicada o, si no hay otra, el presupuesto inicial) y qué versión del forecast es.
   */
  function cabecera(p0, estado, h, contexto, linea) {
    var ult = estado.diario.length ? estado.diario[estado.diario.length - 1] : null, ficha = h === null ? null : fichaHotel(p0, h);
    var version = ult ? estado.diario.length + (estado.diario.length === 1 ? " operación" : " operaciones") + ", la última " + ult.id + " (" + ult.tipo + ") del " + String(ult.fecha).slice(0, 10)
      : "sin operaciones, igual al presupuesto inicial";
    return [ficha ? "Hotel " + h + " · " + ficha.nombre + (ficha.nomSociedad ? " · " + ficha.nomSociedad : "") : linea || textoP0(p0),
      "Versión del forecast: " + version + " · " + textoGenerado(contexto)];
  }
  function textoP0(p0) { return "Presupuesto inicial (P0): " + p0.origen.nombre + " · versión " + p0.origen.versionId; }
  function textoGenerado(contexto) { return "Generado por " + contexto.usuario + " el " + contexto.fecha; }

  /**
   * Columnas con la marca "Real" en los meses que enseñan solo reales (cerrados o reabiertos) en
   * esos hoteles; "Real n/N" si solo lo hacen n de los N. El mes sale de la clave (m3, cons_m3).
   */
  function conReales(columnas, estado, hoteles) {
    var cerrados = Estado.mesesCerrados(estado, hoteles.map(String));
    return columnas.map(function (c) {
      var mes = /(?:^|_)m(\d+)$/.exec(c.clave), n = mes && cerrados[mes[1]];
      return n ? Object.assign({}, c, { marca: n === hoteles.length ? "Real" : "Real " + n + "/" + hoteles.length }) : c;
    });
  }

  /**
   * Hoja de trabajo FC de un hotel.
   * @param {Object} p0 Presupuesto inicial.
   * @param {Object} estado Estado del forecast.
   * @param {Object} fc FCForecast.calcular(p0, estado).
   * @param {Object} fcP0 FCForecast.calcular(p0, estado vacío) (ocupación del P0).
   * @param {string|number} hotel Id del hotel.
   * @param {{usuario: string, fecha: string}} contexto Quién y cuándo genera.
   * @param {Object} [vista] Con qué se compara (por defecto, vistaForecast).
   * @returns {Object} modelo de tabla.
   */
  function hojaFC(p0, estado, fc, fcP0, hotel, contexto, vista) {
    var vis = vista || vistaForecast(p0, fcP0);
    var h = String(hotel), base = p0.base.porHotel[h], ficha = fichaHotel(p0, h);
    if (!base || !fc.hoteles[h]) throw new Error("El hotel " + h + " no está en el forecast");
    var grupos = base.grupos.map(function (g) {
      var detalles = g.detalle.map(function (d) { return filaDetalle(estado, fc, vis, h, d, g.catClave); });
      return { fila: filaGrupo(g, detalles), detalles: detalles };
    });
    var cr = filasCuentaResultados(grupos);
    return { id: "hojaFC:" + h, hotel: h, hoja: ficha.nombreHoja || ficha.nombre, titulo: vis.titulo + " — " + ficha.nombre,
      cabecera: cabecera(p0, estado, h, contexto), columnas: vis.reales ? conReales(vis.columnas, estado, [h]) : vis.columnas,
      filas: cr.filas.concat(filasEstadistica(fc, vis, h, cr.porId)) };
  }

  function fichaHotel(p0, h) {
    return p0.hoteles.find(function (x) { return String(x.id) === h; }) || { nombre: "Hotel " + h };
  }

  /* ---------------- Agregado de varios hoteles ---------------- */

  /**
   * Estructura unión (grupos y líneas) de las hojas de los hoteles. Las filas que solo tiene un
   * hotel se insertan delante de su siguiente fila ya conocida (quedan dentro de su bloque,
   * tras las líneas de los hoteles anteriores), no al final.
   */
  function estructuraUnion(modelos) {
    var orden = [], filas = {};
    modelos.forEach(function (m) {
      var nuevas = [];
      m.filas.forEach(function (f) {
        if (!filas[f.id]) { filas[f.id] = { plantilla: f, hojas: [] }; nuevas.push(f.id); }
        else if (nuevas.length) { orden.splice.apply(orden, [orden.indexOf(f.id), 0].concat(nuevas)); nuevas = []; }
        filas[f.id].hojas.push(m);
      });
      orden = orden.concat(nuevas);
    });
    return { orden: orden, filas: filas };
  }

  /**
   * Agregado de varias hojas FC: cada importe es la suma de la misma celda en las hojas de los
   * hoteles (fórmula entre hojas); totales y márgenes con las mismas fórmulas que un hotel.
   */
  function hojaFCAgregada(p0, estado, modelos, contexto, vista) {
    var hoteles = modelos.map(function (m) { return m.hotel; });
    var u = estructuraUnion(modelos), porId = {};
    var importes = COL_MES.concat(["p0", "ant"]);
    var filas = u.orden.map(function (id) {
      var plant = u.filas[id].plantilla, hojas = u.filas[id].hojas, c = {};
      var f = { id: id, tipo: plant.tipo, etiqueta: plant.etiqueta, nivel: plant.nivel, grupo: plant.grupo, seccion: plant.seccion, formato: plant.formato, celdas: c };
      if (id === "s:adr" || id === "s:pocu") return f;
      importes.forEach(function (k) {
        c[k] = { v: sumar(hojas.map(function (m) { return m.filas.find(function (x) { return x.id === id; }).celdas[k].v; })),
          formula: suma(hojas.map(function (m) { return ref(id, k, m.hoja); })) };
      });
      porId[id] = completarFila(f, {});
      if (id === "s:disp" && hojas.every(function (m) { return m.filas.find(function (x) { return x.id === id; }).celdas.ant.v === null; })) sinAnterior(f);
      return f;
    });
    filas.forEach(function (f) {
      if (f.id === "s:adr") f.celdas = celdasCociente(porId["g:alojamiento"], porId["s:ocu"]);
      if (f.id === "s:pocu") f.celdas = celdasCociente(porId["s:ocu"], porId["s:disp"]);
    });
    return { id: "hojaFC:agregado", hotel: null, hoja: "Agregado", titulo: (vista ? vista.titulo : "Hoja de trabajo FC " + p0.anio) + " — Agregado",
      cabecera: cabecera(p0, estado, null, contexto, "Suma simple de " + modelos.length + " hoteles, sin eliminaciones: " + modelos.map(function (m) { return m.hoja; }).join(", ")),
      columnas: !vista ? conReales(columnasHojaFC(p0), estado, hoteles) : vista.reales ? conReales(vista.columnas, estado, hoteles) : vista.columnas, filas: filas };
  }

  /* ---------------- Control ---------------- */

  /**
   * Hoja Control: total anual de cada hotel y bloque en el libro (fórmula a su hoja) frente
   * al forecast calculado de nuevo con valorEfectivo, sin pasar por el modelo.
   */
  function hojaControl(p0, fc, modelos, contexto) {
    var filas = [];
    modelos.forEach(function (m) {
      var h = m.hotel;
      p0.base.porHotel[h].grupos.forEach(function (g) {
        var directo = 0;
        g.detalle.forEach(function (d) { for (var mes = 1; mes <= N; mes++) directo += Forecast.valorEfectivo(fc, h, d.nodo, mes).valor; });
        filas.push(filaControl(m, "g:" + g.catClave, g.nombre, directo, filas.length));
      });
      var rn = m.filas.find(function (f) { return f.id === "m:rn"; });
      filas.push(filaControl(m, "m:rn", "RESULTADO NETO", rn ? recalcularRN(p0, fc, h) : 0, filas.length));
    });
    return { id: "control", hotel: null, hoja: "Control", titulo: "Control: libro frente al forecast calculado",
      cabecera: ["Cada fila compara el total anual del libro con el forecast recalculado. Diferencia admitida: 0,00 €.",
        textoP0(p0) + " · " + textoGenerado(contexto)],
      columnas: [{ clave: "hotel", titulo: "Hoja", formato: "texto", ancho: 30 }, { clave: "concepto", titulo: "Bloque", formato: "texto", ancho: 34 },
        { clave: "libro", titulo: "Libro", formato: "importe", ancho: 16 }, { clave: "forecast", titulo: "Forecast", formato: "importe", ancho: 16 },
        { clave: "dif", titulo: "Diferencia", formato: "importe", ancho: 14 }],
      filas: filas };
  }

  function filaControl(m, idFila, concepto, directo, n) {
    var id = "c:" + n, libro = m.filas.find(function (f) { return f.id === idFila; }).celdas.anio.v;
    return { id: id, tipo: "detalle", etiqueta: concepto, nivel: 2, celdas: {
      hotel: { v: m.hoja }, concepto: { v: concepto },
      libro: { v: libro, formula: suma([ref(idFila, "anio", m.hoja)]) },
      forecast: { v: directo },
      dif: { v: libro - directo, formula: lineal([{ signo: 1, ref: ref(id, "libro") }, { signo: -1, ref: ref(id, "forecast") }]) } } };
  }

  /** Importe anual por sección del motor (ing, dir, ind, mf, arr, onp, soc) de un hotel. */
  function sumaSecciones(p0, fc, h) {
    var res = {};
    SECCIONES.forEach(function (x) { res[x] = 0; });
    p0.base.porHotel[h].grupos.forEach(function (g) {
      if (SECCIONES.indexOf(g.seccion) === -1) throw new Error("Sección desconocida: " + g.seccion);
      g.detalle.forEach(function (d) { for (var m = 1; m <= N; m++) res[g.seccion] += Forecast.valorEfectivo(fc, h, d.nodo, m).valor; });
    });
    return res;
  }

  /** Cascada de márgenes a partir de las secciones (la misma que el motor y la Hoja FC). */
  function margenes(sec) {
    var gop = sec.ing - sec.dir - sec.ind, ebitda = gop - sec.mf - sec.arr - sec.onp;
    return { ingresos: sec.ing, gastos: sec.dir + sec.ind, gop: gop, ebitda: ebitda, rn: ebitda - sec.soc };
  }

  /** Resultado neto anual recalculado desde valorEfectivo y la sección de cada grupo. */
  function recalcularRN(p0, fc, h) { return margenes(sumaSecciones(p0, fc, h)).rn; }

  /**
   * Totales anuales (ingresos, gastos, GOP, EBITDA, RN) de un conjunto de hoteles, suma simple
   * sin eliminaciones de consolidado.
   * @param {Object} p0 Presupuesto inicial.
   * @param {Object} fc Forecast calculado.
   * @param {Array<string>|null} hoteles Hoteles (null = todos los del forecast).
   */
  function totales(p0, fc, hoteles) {
    var sec = {};
    SECCIONES.forEach(function (x) { sec[x] = 0; });
    (hoteles || Object.keys(fc.hoteles)).forEach(function (h) {
      var s = sumaSecciones(p0, fc, String(h));
      SECCIONES.forEach(function (x) { sec[x] += s[x]; });
    });
    return margenes(sec);
  }

  /** Filas del Control que no cuadran (vacío = el libro se puede descargar). */
  function descuadres(control) {
    return control.filas.filter(function (f) { return !(Math.abs(f.celdas.dif.v) <= TOLERANCIA); })
      .map(function (f) { return f.celdas.hotel.v + " / " + f.celdas.concepto.v + ": " + f.celdas.dif.v.toFixed(2) + " €"; });
  }

  /* ---------------- Verificación de fórmulas ---------------- */

  /**
   * Recalcula cada fórmula del libro desde sus referencias y la compara con el valor guardado.
   * @param {Object[]} modelos Modelos del libro (las referencias entre hojas usan modelo.hoja).
   * @returns {string[]} Descripción de las celdas que no coinciden.
   */
  function evaluarLibro(modelos) {
    var porHoja = {}, errores = [];
    modelos.forEach(function (m) { var idx = {}; m.filas.forEach(function (f) { idx[f.id] = f; }); porHoja[m.hoja] = idx; });
    var leer = function (m, r) {
      var fila = porHoja[r.hoja || m.hoja] && porHoja[r.hoja || m.hoja][r.fila];
      if (!fila || !fila.celdas[r.col]) throw new Error("Referencia rota en " + m.hoja + ": " + JSON.stringify(r));
      return fila.celdas[r.col].v;
    };
    modelos.forEach(function (m) {
      m.filas.forEach(function (f) {
        Object.keys(f.celdas).forEach(function (k) {
          var c = f.celdas[k];
          if (!c.formula) return;
          var v = evaluar(m, f, c.formula, leer);
          // Mismos números y mismas operaciones: solo cabe ruido de coma flotante.
          var ok = (v === null && c.v === null) || (v !== null && c.v !== null && Math.abs(v - c.v) <= 1e-6 * Math.max(1, Math.abs(v)));
          if (!ok) errores.push(m.hoja + " / " + f.etiqueta + " / " + k + ": fórmula " + v + " ≠ valor " + c.v);
        });
      });
    });
    return errores;
  }

  function evaluar(m, f, formula, leer) {
    if (formula.op === "lineal") return sumar(formula.terminos.map(function (t) { return t.signo * (leer(m, t.ref) || 0); }));
    if (formula.op === "rango") {
      var cols = m.columnas.map(function (c) { return c.clave; }), i = cols.indexOf(formula.desde), j = cols.indexOf(formula.hasta);
      return sumar(cols.slice(i, j + 1).map(function (k) { return leer(m, { fila: formula.fila, col: k }) || 0; }));
    }
    if (formula.op === "cociente") { var den = leer(m, formula.den); return den ? (leer(m, formula.num) || 0) / den : null; }
    throw new Error("Fórmula desconocida: " + formula.op);
  }

  /* ---------------- Libro completo ---------------- */

  /**
   * Hoteles de un informe como texto, comprobados contra el forecast.
   * @param {Object} fc Forecast calculado.
   * @param {Array<string|number>|null} hoteles Hoteles pedidos (null = todos los del forecast).
   * @returns {string[]}
   * @throws {Error} Si la lista está vacía o un hotel no está en el forecast.
   */
  function hotelesValidos(fc, hoteles) {
    var todos = fc.criterios.hoteles.map(String), ids = hoteles ? hoteles.map(String) : todos;
    if (!ids.length) throw new Error("No hay hoteles que exportar");
    ids.forEach(function (h) { if (todos.indexOf(h) === -1) throw new Error("El hotel " + h + " no está en el forecast"); });
    return ids;
  }

  /**
   * Libro de la Hoja de trabajo FC: agregado (si hay más de un hotel), una hoja por hotel y la
   * hoja Control, con las dos comprobaciones que impiden descargarlo si algo no cuadra.
   * @param {Object} p0 Presupuesto inicial.
   * @param {Object} estado Estado del forecast.
   * @param {Array<string|number>|null} hoteles Hoteles (null = todos los del forecast).
   * @param {{usuario: string, fecha: string}} contexto Quién y cuándo genera.
   * @returns {{modelos: Object[], ambito: string, errores: string[]}} errores vacío = se puede descargar.
   */
  function libroHojaFC(p0, estado, hoteles, contexto) {
    var fc = Forecast.calcular(p0, estado), fcP0 = Forecast.calcular(p0, Estado.crearEstado(p0));
    return libroHojas(p0, estado, fc, fcP0, hoteles, contexto, vistaForecast(p0, fcP0));
  }

  /** Libro del presupuesto del año siguiente: mismas hojas, fórmulas y Control que la Hoja FC. */
  function libroPrevision(p0, estado, hoteles, contexto) {
    var fc = Forecast.calcular(p0, estado), fcP0 = Forecast.calcular(p0, Estado.crearEstado(p0));
    return libroHojas(p0, estado, Prevision.calcular(p0, estado, fc), fcP0, hoteles, contexto, vistaPrevision(p0, fc, fcP0));
  }

  function libroHojas(p0, estado, fc, fcP0, hoteles, contexto, vista) {
    var ids = hotelesValidos(fc, hoteles);
    var porHotel = ids.map(function (h) { return hojaFC(p0, estado, fc, fcP0, h, contexto, vista); });
    var control = hojaControl(p0, fc, porHotel, contexto);
    var modelos = (porHotel.length > 1 ? [hojaFCAgregada(p0, estado, porHotel, contexto, vista)] : []).concat(porHotel, [control]);
    var ambito = !hoteles ? "Todos" : (porHotel.length <= 3 ? porHotel.map(function (m) { return m.hoja; }).join("-") : porHotel.length + "_hoteles");
    var errores = descuadres(control).map(function (x) { return "Control descuadrado: " + x; }).concat(evaluarLibro(modelos));
    return { modelos: modelos, ambito: ambito, errores: errores };
  }

  return {
    tramosMeses: tramosMeses, textoMeses: textoMeses, MESES: MESES, COL_MES: COL_MES, conReales: conReales, TOLERANCIA: TOLERANCIA,
    hojaFC: hojaFC, hojaFCAgregada: hojaFCAgregada, hojaControl: hojaControl, descuadres: descuadres,
    evaluarLibro: evaluarLibro, libroHojaFC: libroHojaFC, libroPrevision: libroPrevision, totales: totales, sumaSecciones: sumaSecciones,
    margenes: margenes, fichaHotel: fichaHotel, cabecera: cabecera, hotelesValidos: hotelesValidos, anterior: anterior,
    // Piezas para construir otros modelos de tabla (diario, comparación…) con la misma notación.
    util: { ref: ref, lineal: lineal, suma: suma, sumar: sumar, SECCIONES: SECCIONES,
      estructuraUnion: estructuraUnion, terminosCascada: terminosCascada }
  };
});
