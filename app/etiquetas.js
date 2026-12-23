/* etiquetas.js — Indicadores principales del Centro de control en forma de etiqueta: icono, valor y
   comparación visual con el presupuesto y el año anterior. Los valores salen de FCPanel.indicadores. */
(function () {
  "use strict";

  var A = window.FCApp, Panel = window.FCPanel, nodo = A.nodo;
  var SIGNOS = { mejora: "▲", empeora: "▼", igual: "=" };
  var FORMATOS = { importe: function (x) { return Math.abs(x) >= 1e6 ? (x / 1e6).toLocaleString("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " M€" : A.FMT.importe.format(x) + " €"; },
    precio: function (x) { return x.toLocaleString("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €"; },
    pct: function (x) { return (x * 100).toLocaleString("es-ES", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + " %"; } };

  function diferencia(k, base) {
    var enPuntos = k.formato === "pct", d = enPuntos ? (k.fc - base) * 100 : base ? (k.fc - base) / Math.abs(base) * 100 : null;
    return d === null ? "" : (d > 0 ? "+" : "") + d.toLocaleString("es-ES", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + (enPuntos ? " pts" : " %");
  }

  /** Barra de un escenario, a escala con las otras dos del mismo indicador. */
  function barra(k, clave, nombre, mayor, tolerancia) {
    var f = nodo("div", "et-fila"), via = nodo("span", "et-via"), b = nodo("i", "s-" + clave), valor = k[clave], hay = valor !== null;
    b.style.width = hay && mayor ? Math.abs(valor) / mayor * 100 + "%" : "0";
    via.appendChild(b); f.appendChild(nodo("span", "et-nombre", nombre)); f.appendChild(via);
    f.appendChild(nodo("b", "", hay ? FORMATOS[k.formato](valor) : "–"));
    var sem = hay && clave !== "fc" ? Panel.semaforoIndicador(k, valor, tolerancia) : "";
    f.appendChild(nodo("span", "et-dif t-" + sem, sem ? SIGNOS[sem] + " " + diferencia(k, valor) : ""));
    return f;
  }

  /**
   * Pinta las etiquetas en un contenedor.
   * @param {HTMLElement} cont Contenedor.
   * @param {Array<Object>} indicadores Resultado de FCPanel.indicadores.
   * @param {{tolerancia: number, anterior: number}} o Tolerancia en % y año anterior.
   */
  function pintar(cont, indicadores, o) {
    cont.replaceChildren.apply(cont, indicadores.map(function (k) {
      var e = nodo("article", "etiqueta e-" + k.id), cab = nodo("div", "et-cab"), ficha = nodo("span", "et-icono");
      var mayor = Math.max.apply(null, [k.fc, k.p0, k.ant].map(function (x) { return Math.abs(x || 0); }));
      ficha.appendChild(window.FCIcono(k.id)); cab.appendChild(ficha); cab.appendChild(nodo("h3", "", k.nombre)); e.appendChild(cab);
      e.appendChild(nodo("div", "et-valor", k.fc === null ? "–" : FORMATOS[k.formato](k.fc)));
      if (k.fc !== null) [["p0", "Ppto"], ["ant", String(o.anterior)]].forEach(function (x) { e.appendChild(barra(k, x[0], x[1], mayor, o.tolerancia)); });
      return e;
    }));
  }

  window.FCEtiquetas = { pintar: pintar };
})();
