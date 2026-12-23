/* selector_meses.js — Elegir periodo: «Todos» o los meses sueltos que se quieran, seguidos o no.
   Con «Todos» activo, pulsar un mes empieza una selección; cada mes se añade o se quita, y al
   quitar el último (o marcar los doce) se vuelve a «Todos». Los meses cerrados llevan candado. */
(function () {
  "use strict";

  var A = window.FCApp, nodo = A.nodo, NOMBRES = window.FCInformes.MESES, TODOS = window.FCEstado.MESES;

  /**
   * Monta el selector en un contenedor.
   * @param {HTMLElement} cont Contenedor.
   * @param {function(number[])} alCambiar Recibe los meses elegidos (1..12, en orden).
   * @returns {{meses: function(): number[], cerrados: function(Object, number)}} `cerrados(mapa, total)`
   *   pone los candados: mapa = {mes: nº de sociedades con ese mes cerrado}, total = sociedades que se ven.
   */
  function montar(cont, alCambiar) {
    var elegidos = [], botones = {};   // vacío = todos
    var meses = function () { return elegidos.length ? elegidos.slice() : TODOS.slice(); };
    var marcar = function () {
      todos.setAttribute("aria-pressed", String(!elegidos.length));
      TODOS.forEach(function (m) { botones[m].setAttribute("aria-pressed", String(elegidos.indexOf(m) !== -1)); });
    };
    var elegir = function (lista) {
      elegidos = lista.length === TODOS.length ? [] : lista;
      marcar(); alCambiar(meses());
    };
    var boton = function (texto, alPulsar) {
      var b = nodo("button", "btn mes-boton", texto); b.type = "button";
      b.addEventListener("click", A.protegido(alPulsar)); cont.appendChild(b);
      return b;
    };
    cont.classList.add("segmentos"); cont.setAttribute("role", "group"); cont.setAttribute("aria-label", "Meses del periodo");
    var todos = boton("Todos", function () { if (elegidos.length) elegir([]); });
    TODOS.forEach(function (m) {
      botones[m] = boton(NOMBRES[m - 1], function () {
        elegir(TODOS.filter(function (x) { return (elegidos.indexOf(x) !== -1) !== (x === m); }));
      });
    });
    marcar();
    return { meses: meses, cerrados: function (mapa, total) {
      TODOS.forEach(function (m) {
        var n = mapa[m] || 0;
        botones[m].classList.toggle("cerrado", n > 0);
        botones[m].title = !n ? "Previsión" : n === total ? "Mes cerrado" : "Mes cerrado en " + n + " de " + total + " sociedades";
      });
    } };
  }

  window.FCSelectorMeses = { montar: montar };
})();
