/* grafica.js — Gráfica mensual de líneas (forecast, presupuesto y año anterior) con los meses
   cerrados sombreados, el periodo elegido marcado en el eje, la separación entre real y previsión, valores al pasar el ratón o con las
   flechas del teclado, y la tabla de datos debajo. */
(function () {
  "use strict";

  var A = window.FCApp, svg = A.svg, nodo = A.nodo;
  var MARGEN = { izq: 66, der: 96, sup: 22, inf: 26 }, ALTO = 250;

  /** Marcas "redondas" del eje (siempre incluyen el cero). */
  function marcas(minimo, maximo) {
    var a = Math.min(0, minimo), b = Math.max(0, maximo), bruto = ((b - a) || 1) / 4, pot = Math.pow(10, Math.floor(Math.log10(bruto)));
    var paso = [1, 2, 2.5, 5, 10].map(function (x) { return x * pot; }).find(function (x) { return x >= bruto; }), lista = [];
    for (var v = Math.floor(a / paso) * paso; v < b + paso * 0.999; v += paso) lista.push(Math.abs(v) < paso / 1e6 ? 0 : v);
    return lista;
  }
  /** Eje compacto: 1,5 M€ / 250 m€ según el tamaño. */
  function escalaEje(maximo) {
    var u = maximo >= 1e6 ? [1e6, "M€"] : maximo >= 1e4 ? [1e3, "miles €"] : [1, "€"];
    return { texto: function (v) { return (v / u[0]).toLocaleString("es-ES", { maximumFractionDigits: 2 }); }, unidad: u[1] };
  }

  /** Alturas de las etiquetas del final de línea, separadas para que no se pisen. */
  function repartir(alturas, minimo) {
    var orden = alturas.map(function (y, i) { return { y: y, i: i }; }).sort(function (a, b) { return a.y - b.y; });
    for (var k = 1; k < orden.length; k++) orden[k].y = Math.max(orden[k].y, orden[k - 1].y + minimo);
    var res = []; orden.forEach(function (o) { res[o.i] = o.y; });
    return res;
  }

  function tablaDatos(o) {
    var det = nodo("details"), t = nodo("table"), cab = nodo("tr"), cont = nodo("div", "tabla-datos");
    det.appendChild(nodo("summary", "", "Ver datos"));
    [""].concat(o.meses, ["Año"]).forEach(function (m, i) { cab.appendChild(nodo("th", i ? "" : "lbl", m)); });
    t.appendChild(nodo("thead")).appendChild(cab);
    var tb = t.appendChild(nodo("tbody"));
    o.series.forEach(function (s) {
      var tr = nodo("tr"), total = s.valores.reduce(function (a, b) { return a + b; }, 0);
      tr.appendChild(nodo("td", "lbl", s.nombre));
      s.valores.concat([total]).forEach(function (v) { tr.appendChild(nodo("td", v < 0 ? "neg" : "", A.formatear(v, "importe"))); });
      tb.appendChild(tr);
    });
    cont.appendChild(t); det.appendChild(cont);
    return det;
  }

  /**
   * Pinta la gráfica en un contenedor (sustituye lo que hubiera).
   * @param {HTMLElement} cont Contenedor.
   * @param {{titulo: string, meses: string[], series: Array<{clave: string, nombre: string, valores: number[]}>,
   *          periodo: number[], cerrados: number[], cierre: number}} o periodo = meses 1..12 elegidos; cerrados = meses con cierre real (sombreados); cierre = último mes real (0 = ninguno).
   */
  function pintar(cont, o) {
    var abierto = !!cont.querySelector("details[open]");
    var ancho = Math.max(560, cont.clientWidth), w = ancho - MARGEN.izq - MARGEN.der, h = ALTO - MARGEN.sup - MARGEN.inf;
    var todos = [].concat.apply([], o.series.map(function (s) { return s.valores; }));
    var ejes = marcas(Math.min.apply(null, todos), Math.max.apply(null, todos)), y0 = ejes[0], y1 = ejes[ejes.length - 1];
    var banda = w / 12, X = function (i) { return MARGEN.izq + banda * (i + 0.5); }, Y = function (v) { return MARGEN.sup + h - (v - y0) / (y1 - y0) * h; };
    var g = svg("svg", { viewBox: "0 0 " + ancho + " " + ALTO, class: "grafica", role: "img", tabindex: "0", "aria-label": o.titulo + ". Usa las flechas para recorrer los meses; los datos están en la tabla de debajo." });
    var franja = function (meses, y, alto, clase) {
      window.FCInformes.tramosMeses(meses).forEach(function (t) { g.appendChild(svg("rect", { x: MARGEN.izq + banda * (t[0] - 1), y: y, width: banda * (t[1] - t[0] + 1), height: alto, class: clase })); });
    };
    franja(o.cerrados, MARGEN.sup, h, "g-cerrado");
    if (o.periodo.length < 12) franja(o.periodo, MARGEN.sup + h + 2, 3, "g-periodo");
    var eje = escalaEje(Math.max(Math.abs(y0), Math.abs(y1)));
    ejes.forEach(function (v) {
      g.appendChild(svg("line", { x1: MARGEN.izq, x2: MARGEN.izq + w, y1: Y(v), y2: Y(v), class: v === 0 ? "g-cero" : "g-rejilla" }));
      g.appendChild(svg("text", { x: MARGEN.izq - 8, y: Y(v) + 4, class: "g-texto g-fin" }, eje.texto(v)));
    });
    g.appendChild(svg("text", { x: MARGEN.izq - 8, y: 12, class: "g-texto g-fin" }, eje.unidad));
    o.meses.forEach(function (m, i) { g.appendChild(svg("text", { x: X(i), y: ALTO - 8, class: "g-texto g-medio" }, m)); });
    if (o.cierre > 0 && o.cierre < 12) {
      var xc = MARGEN.izq + banda * o.cierre;
      g.appendChild(svg("line", { x1: xc, x2: xc, y1: MARGEN.sup - 6, y2: MARGEN.sup + h, class: "g-cierre" }));
      g.appendChild(svg("text", { x: xc - 6, y: 12, class: "g-texto g-fin" }, "Real"));
      g.appendChild(svg("text", { x: xc + 6, y: 12, class: "g-texto" }, "Previsión"));
    }
    var finales = repartir(o.series.map(function (s) { return Y(s.valores[11]); }), 14);
    // Al revés: el forecast (primera serie) queda dibujado encima.
    o.series.slice().reverse().forEach(function (s) {
      g.appendChild(svg("path", { d: s.valores.map(function (v, i) { return (i ? "L" : "M") + X(i).toFixed(1) + " " + Y(v).toFixed(1); }).join(""), class: "g-linea s-" + s.clave }));
      g.appendChild(svg("text", { x: MARGEN.izq + w + 8, y: finales[o.series.indexOf(s)] + 4, class: "g-texto g-nombre" }, s.corto || s.nombre));
    });
    var leyenda = nodo("div", "leyenda-series");
    o.series.forEach(function (s) { var l = nodo("span", "", s.nombre); l.prepend(nodo("i", "s-" + s.clave)); leyenda.appendChild(l); });
    var caja = nodo("div", "grafica-caja"); caja.appendChild(g);
    var det = tablaDatos(o); det.open = abierto;
    cont.replaceChildren(leyenda, caja, det);
    interaccion(g, caja, o, { X: X, Y: Y, banda: banda, alto: h, ancho: ancho });
  }

  /** Guía vertical con los valores del mes señalado. */
  function interaccion(g, caja, o, geo) {
    var guia = svg("line", { y1: MARGEN.sup, y2: MARGEN.sup + geo.alto, class: "g-guia", visibility: "hidden" }), globo = nodo("div", "globo en-grafica"), actual = -1;
    var puntos = o.series.map(function (s) { return svg("circle", { r: 4.5, class: "g-punto s-" + s.clave, visibility: "hidden" }); });
    [guia].concat(puntos).forEach(function (e) { g.appendChild(e); });
    globo.hidden = true; caja.appendChild(globo);
    var ocultar = function () { actual = -1; globo.hidden = true; [guia].concat(puntos).forEach(function (e) { e.setAttribute("visibility", "hidden"); }); };
    var senalar = function (i) {
      actual = i;
      guia.setAttribute("x1", geo.X(i)); guia.setAttribute("x2", geo.X(i)); guia.setAttribute("visibility", "visible");
      globo.replaceChildren(nodo("strong", "", o.meses[i] + (i < o.cierre ? " · real" : " · previsión")));
      o.series.forEach(function (s, k) {
        puntos[k].setAttribute("cx", geo.X(i)); puntos[k].setAttribute("cy", geo.Y(s.valores[i])); puntos[k].setAttribute("visibility", "visible");
        var f = nodo("div", "globo-fila"); f.appendChild(nodo("i", "s-" + s.clave)); f.appendChild(nodo("span", "", s.nombre)); f.appendChild(nodo("b", "", A.FMT.importe.format(s.valores[i]) + " €"));
        globo.appendChild(f);
      });
      var d = o.series[0].valores[i] - o.series[1].valores[i];
      globo.appendChild(nodo("div", "globo-pie", "Forecast − ppto: " + A.conSigno(d) + " €"));
      globo.hidden = false;
      var px = geo.X(i) / geo.ancho * caja.clientWidth, izq = px + 14 + globo.offsetWidth > caja.clientWidth ? px - 14 - globo.offsetWidth : px + 14;
      globo.style.left = Math.max(0, izq) + "px"; globo.style.top = "24px";
    };
    g.addEventListener("pointermove", function (e) {
      var r = g.getBoundingClientRect(), i = Math.floor(((e.clientX - r.left) / r.width * geo.ancho - MARGEN.izq) / geo.banda);
      if (i >= 0 && i < 12) senalar(i); else ocultar();
    });
    g.addEventListener("pointerleave", ocultar);
    g.addEventListener("blur", ocultar);
    g.addEventListener("keydown", function (e) {
      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") { if (e.key === "Escape") ocultar(); return; }
      e.preventDefault(); senalar(Math.min(11, Math.max(0, actual + (e.key === "ArrowRight" ? 1 : -1))));
    });
  }

  window.FCGrafica = { pintar: pintar };
})();
