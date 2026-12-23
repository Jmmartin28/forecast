/* informe.js — Pantallas Resumen, Análisis, Por partida y Consolidado: eligen qué se ve y pintan el
   mismo modelo que se descarga en Excel. El informe va en <body data-informe="…">. */
(function () {
  "use strict";

  var A = window.FCApp, G = window.FCInformesGrupo, Hoja = window.FCHoja, Pagina = window.FCPagina, T = window.FCTablaModelo, Estado = window.FCEstado, Celdas = window.FCCeldas;
  var $ = A.$, protegido = A.protegido, INFORME = document.body.dataset.informe;
  var ARCHIVOS = { resumen: "resumen.html", analisis: "analisis.html", partida: "partida.html", completo: "consolidado.html" };
  var NOMBRES = { resumen: "Resumen", analisis: "Analisis", partida: "PorPartida", completo: "Completo" };
  var pagina = null, ambitos = [], reglas = null, libro = null, selector = null, escenario = "fc", verElim = false;
  var esCompleto = INFORME === "completo";
  var v = T.vista({ ordenable: !esCompleto, meses: !esCompleto, lineas: !esCompleto, ocultarCeros: esCompleto }), vElim = T.vista({ meses: true });

  function opciones() {
    var amb = ambitos.find(function (x) { return x.id === $("selAmbito").value; }), todos = amb.hoteles.length === pagina.sesion.p0.criterios.hoteles.length;
    var op = { partes: [INFORME], hoteles: todos ? null : amb.hoteles };
    if ($("escenarios")) op.escenario = escenario;
    if (INFORME === "partida") op.partida = $("selPartida").value;
    if (esCompleto) { op.reglas = reglas; op.meses = selector.meses(); }
    return op;
  }

  function refrescar() {
    var s = pagina.sesion, op = opciones();
    libro = G.libroGrupo(s.p0, s.estado, op, pagina.contexto());
    var hs = op.hoteles || s.p0.criterios.hoteles.map(String);
    v.cerrados = Estado.mesesCerrados(s.estado, hs);
    if (selector) selector.cerrados(v.cerrados, hs.length);
    pintar();
    if (libro.errores.length) A.mostrar("El informe no cuadra:\n" + libro.errores.slice(0, 5).join("\n"), "error");
  }
  function pintar() {
    T.pintar($("tabla"), libro.modelos[0], v); T.rotularBotones(v);
    document.querySelectorAll("#escenarios button").forEach(function (b) { b.setAttribute("aria-pressed", String(b.dataset.id === escenario)); });
    if (!esCompleto) return;
    $("cajaElim").hidden = !verElim; $("bElim").setAttribute("aria-pressed", String(verElim));
    if (verElim) T.pintar($("elim"), libro.modelos[1], vElim);
  }

  /** Partidas que se pueden pedir: totales, bloques y líneas de las sociedades elegidas. */
  function listaPartidas() {
    return Hoja.estructura(pagina.sesion.p0, pagina.fichas().map(function (h) { return String(h.id); })).filter(function (f) { return f.tipo !== "estadistica"; }).map(function (f) {
      var total = f.tipo === "total" || f.tipo === "margen";
      return { id: total ? f.id : f.id.slice(2), nombre: f.etiqueta, bloque: total ? "Totales y márgenes" : f.tipo === "grupo" ? "Bloques" : "Líneas" };
    }).sort(function (a, b) { var o = ["Totales y márgenes", "Bloques", "Líneas"]; return o.indexOf(a.bloque) - o.indexOf(b.bloque); });
  }

  function cargarReglas() {
    if (!pagina.sesion.maestros) throw new Error("El consolidado necesita los maestros: ábrelos en Inicio.");
    return window.FCLocal.leer("consolidacion").then(function (j) { reglas = G.resolverReglas(j.reglas, G.hotelesDeSociedad(pagina.sesion.maestros)); });
  }

  function prepararPeriodo() {
    selector = window.FCSelectorMeses.montar($("selPeriodo"), function () { pagina.refrescar(); });
    $("bElim").addEventListener("click", protegido(function () { verElim = !verElim; pintar(); }));
  }

  function prepararEscenarios() {
    var todos = G.escenarios(pagina.sesion.p0);
    Object.keys(todos).forEach(function (k) {
      var b = A.nodo("button", "btn", todos[k].nombre); b.dataset.id = k;
      b.addEventListener("click", protegido(function () { escenario = k; v.orden = null; pagina.refrescar(); }));
      $("escenarios").appendChild(b);
    });
  }

  Pagina.iniciar({ archivo: ARCHIVOS[INFORME], refrescar: refrescar, abrir: function (pag) {
    var cambio = protegido(function () { pagina.refrescar(); });
    pagina = pag; ambitos = pag.ambitos(false);
    Pagina.opciones($("selAmbito"), ambitos); $("selAmbito").addEventListener("change", cambio);
    if ($("escenarios")) prepararEscenarios();
    if (INFORME === "partida") { Pagina.opciones($("selPartida"), listaPartidas()); $("selPartida").addEventListener("change", cambio); }
    if (esCompleto) prepararPeriodo();
    T.botones(v, pintar);
    Celdas.conectar($("tabla"), protegido(function (que, id) { T.accion(v, que, id); pintar(); }), null);
    $("ayuda").textContent = esCompleto ? "Consolidado = agregado + eliminaciones. Pulsa el nombre de una sociedad para ver sus meses y un bloque para ver sus líneas."
      : "Pulsa un título de columna para ordenar.";
    $("bExcel").addEventListener("click", protegido(function () {
      return pagina.excel(NOMBRES[INFORME], function (ctx) { return G.libroGrupo(pag.sesion.p0, pag.sesion.estado, opciones(), ctx); });
    }));
    return esCompleto ? cargarReglas() : undefined;
  } });
})();
