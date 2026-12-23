/* comparativo.js — Pantalla Comparativo: dos selecciones, A y B, cada una con su escenario y sus
   sociedades, y la diferencia A − B por líneas y meses. */
(function () {
  "use strict";

  var A = window.FCApp, C = window.FCComparativo, Pagina = window.FCPagina, T = window.FCTablaModelo;
  var $ = A.$, protegido = A.protegido, pagina = null, ambitos = [], modelo = null, v = T.vista({ meses: false, lineas: false, ocultarCeros: true });

  function lado(k) {
    var amb = ambitos.find(function (x) { return x.id === $("amb" + k).value; });
    return { escenario: $("esc" + k).value, hoteles: amb.hoteles, nombre: amb.nombre };
  }
  var lados = function () { return { a: lado("A"), b: lado("B") }; };

  function refrescar() { modelo = C.modelo(pagina.sesion.p0, pagina.sesion.estado, lados(), pagina.contexto()); pintar(); }
  function pintar() { T.pintar($("tabla"), modelo, v); T.rotularBotones(v); }

  function intercambiar() {
    ["esc", "amb"].forEach(function (x) { var a = $(x + "A").value; $(x + "A").value = $(x + "B").value; $(x + "B").value = a; });
    pagina.refrescar();
  }

  Pagina.iniciar({ archivo: "comparativo.html", refrescar: refrescar, abrir: function (pag) {
    var nombres = C.escenarios(pag.sesion.p0);
    pagina = pag; ambitos = pag.ambitos(true);
    ["A", "B"].forEach(function (k) {
      Pagina.opciones($("esc" + k), Object.keys(nombres).map(function (id) { return { id: id, nombre: nombres[id] }; })); Pagina.opciones($("amb" + k), ambitos);
      ["esc", "amb"].forEach(function (x) { $(x + k).addEventListener("change", protegido(function () { pagina.refrescar(); })); });
    });
    $("escB").value = "p0";
    $("bCambiar").addEventListener("click", protegido(intercambiar));
    T.botones(v, pintar);
    window.FCCeldas.conectar($("tabla"), protegido(function (que, id) { T.accion(v, que, id); pintar(); }), null);
    $("ayuda").textContent = "Diferencia = A − B, y % sobre B. Pulsa una cabecera para ver sus meses y un bloque para ver sus líneas.";
    $("bExcel").addEventListener("click", protegido(function () { return pagina.excel("Comparativo", function (ctx) { return C.libro(pag.sesion.p0, pag.sesion.estado, lados(), ctx); }); }));
  } });
})();
