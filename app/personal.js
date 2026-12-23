/* personal.js — Pantalla Personal: coste de personal del forecast y, debajo, la plantilla del
   presupuesto por puestos con una casilla al lado para los empleados reales (opcional). */
(function () {
  "use strict";

  var A = window.FCApp, P = window.FCPlantilla, Hoja = window.FCHoja, Estado = window.FCEstado, T = window.FCTablaModelo, Celdas = window.FCCeldas;
  var $ = A.$, protegido = A.protegido, pagina = null, modelo = null, coste = null;
  // Plegada: una casilla por puesto (el año entero). Desplegada: una por mes.
  var v = T.vista({ meses: false }), vCoste = T.vista({ meses: true });

  function refrescar() {
    var s = pagina.sesion, hs = pagina.hoteles(), uno = pagina.unHotel(), ctx = pagina.contexto();
    coste = P.modeloCoste(s.p0, s.estado, Hoja.escenarios(s.p0, s.estado), hs, ctx);
    modelo = uno ? P.modelo(s.p0, s.estado, hs[0], ctx) : P.modeloResumen(s.p0, s.estado, hs, ctx);
    vCoste.cerrados = Hoja.mesesCerrados(s.estado, hs); v.ordenable = !uno;
    if (uno) v.orden = null;
    $("bCopiar").disabled = !uno; $("bVaciar").disabled = !uno;
    $("ayuda").textContent = uno ? "Teclea en «Real»: en la media del año vale para los 12 meses; despliega los meses para detallar. Vacío quita el dato."
      : "Elige una sociedad para rellenar sus empleados reales.";
    pintar();
  }
  function pintar() { T.pintar($("coste"), coste, vCoste); T.pintar($("tabla"), modelo, v); T.rotularBotones(v); }

  function editar(fila, col, texto) {
    var x = A.interpretar(texto), valores = {}, s = pagina.sesion;
    if (x.pct !== undefined) throw new Error("Teclea el número de empleados, no un porcentaje.");
    (col === "mr" ? Estado.MESES : [+col.slice(1)]).forEach(function (m) { valores[m] = x.vacio ? null : x.importe; });
    return pagina.aplicar(P.anotar(s.p0, s.estado, { hotel: modelo.hotel, puesto: fila.slice(2), valores: valores, comentario: pagina.nota() }))
      .then(function () { Celdas.enfocar($("tabla"), fila, col); });
  }
  function operar(fn) { return function () { return pagina.aplicar(fn(pagina.sesion.p0, pagina.sesion.estado, { hotel: modelo.hotel, comentario: pagina.nota() })); }; }

  window.FCPagina.iniciar({ archivo: "personal.html", conHotel: true, refrescar: refrescar, abrir: function (pag) {
    pagina = pag;
    T.botones(v, pintar);
    Celdas.conectar($("tabla"), protegido(function (que, id) { T.accion(v, que, id); pintar(); }), protegido(editar));
    $("bCopiar").addEventListener("click", protegido(operar(P.copiarPresupuesto)));
    $("bVaciar").addEventListener("click", protegido(operar(P.vaciar)));
    $("bExcel").addEventListener("click", protegido(function () {
      return pagina.excel("Personal", function (ctx) { return P.libro(pag.sesion.p0, pag.sesion.estado, pagina.hoteles(), ctx); });
    }));
  } });
})();
