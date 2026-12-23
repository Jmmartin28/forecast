/* iconos.js — Dibujos de línea (24×24) de las pestañas y de los indicadores. */
(function () {
  "use strict";

  var circulo = function (x, y, r) { return "M" + (x - r) + " " + y + "a" + r + " " + r + " 0 1 0 " + 2 * r + " 0a" + r + " " + r + " 0 1 0 " + -2 * r + " 0"; };
  var PERSONAS = [circulo(9, 8, 3.2), "M3 20c0-4 2.5-6 6-6s6 2 6 6", "M15.5 5.2a3.2 3.2 0 0 1 0 5.8M17.5 14.5c2.2.7 3.5 2.5 3.5 5.5"];
  var DIBUJOS = {
    inicio: ["M3 11l9-7 9 7M5.5 9.5V20h13V9.5M10 20v-6h4v6"],
    centro: [circulo(12, 12, 9), "M15.8 8.2l-2.3 5.3-5.3 2.3 2.3-5.3z"],
    forecast: ["M3 20h18M4 15l5-5 4 3 7-8M15.5 5H20v4.5"],
    alojamiento: ["M3 19V6M3 16h18v3M21 16v-3a3 3 0 0 0-3-3h-7v6", circulo(7, 12, 2)],
    personal: PERSONAS,
    resumen: ["M6 3h9l4 4v14H6zM15 3v4h4M9 12h7M9 16h5"],
    analisis: [circulo(10.5, 10.5, 7), "M15.7 15.7L21 21M8 13v-2M10.5 13V8M13 13v-3"],
    partida: ["M9 6h12M9 12h12M9 18h12M3.5 6h1.5M3.5 12h1.5M3.5 18h1.5"],
    comparativo: ["M12 4v16M8 20h8M5 7h14M5 7l-3 6a3 3 0 0 0 6 0zM19 7l-3 6a3 3 0 0 0 6 0z"],
    consolidado: ["M12 3l9 5-9 5-9-5zM3 12.5l9 5 9-5M3 17l9 5 9-5"],
    ventas: [circulo(12, 12, 9), "M15.5 8.7a4.3 4.3 0 1 0 0 6.6M7 11h6M7 13.3h5"],
    ebitda: ["M4 20V11h4v9M10 20V5h4v15M16 20v-6h4v6M2.5 20h19"],
    ocupacion: [circulo(8, 8, 4.5), "M11.3 11.3L20 20M16.5 16.5l2.5-2.5"],
    adr: ["M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z"],
    revpar: ["M6 21V3h12v18M3 21h18M14.5 12h.01"]
  };

  /** Icono como elemento SVG decorativo (el texto que lo acompaña es el que se lee). */
  window.FCIcono = function (nombre) {
    var NS = "http://www.w3.org/2000/svg", s = document.createElementNS(NS, "svg");
    s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("class", "icono"); s.setAttribute("aria-hidden", "true");
    DIBUJOS[nombre].forEach(function (d) { var p = document.createElementNS(NS, "path"); p.setAttribute("d", d); s.appendChild(p); });
    return s;
  };
})();
