/* mapa_hoteles.js — Mapa del Centro de control en relieve. Cerrado, cada provincia enseña una
   burbuja con su número de hoteles y un aro con cuántos mejoran o empeoran. Al pulsarla, el mapa
   se acerca, la provincia se levanta y sus hoteles se despliegan a los lados, cada uno con su
   nombre y unido por una línea a su sitio. Escape o «Ver toda España» vuelve atrás. */
(function () {
  "use strict";

  var A = window.FCApp, Panel = window.FCPanel, Mapa = window.FCMapa, svg = A.svg;
  var MARCO = { x: -85, ancho: 870, alto: Mapa.ALTO }, CENTRO = { x: MARCO.x + MARCO.ancho / 2, y: Mapa.ALTO / 2 };
  var BOTON = { ancho: 242, alto: 46, paso: 54 }, HUECO = { ancho: 300, alto: 340 }, SEMAFOROS = ["mejora", "igual", "empeora"];
  var vista = { k: 1, x: 0, y: 0 }, abiertaAntes = null;

  /** Agrupa por provincia (o por localidad si la provincia no está dibujada). */
  function agrupar(hoteles) {
    var grupos = {};
    hoteles.forEach(function (h) {
      var p = Mapa.provinciaDe(h.lon, h.lat), clave = p || h.localidad;
      (grupos[clave] = grupos[clave] || { nombre: clave, provincia: p, hoteles: [] }).hoteles.push(Object.assign({ punto: Mapa.proyectar(h.lon, h.lat) }, h));
    });
    return Object.keys(grupos).sort().map(function (k) {
      var g = grupos[k], media = function (e) { return g.hoteles.reduce(function (a, h) { return a + h.punto[e]; }, 0) / g.hoteles.length; };
      g.punto = { x: media("x"), y: media("y") };
      return g;
    });
  }

  function pulsable(g, texto, alPulsar) {
    g.setAttribute("tabindex", "0"); g.setAttribute("role", "button"); g.setAttribute("aria-label", texto);
    g.addEventListener("click", A.protegido(function (e) { e.stopPropagation(); alPulsar(); }));
    g.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); alPulsar(); } });
    return g;
  }
  function conGlobo(g, lineas, o) {
    ["pointerenter", "focus"].forEach(function (ev) { g.addEventListener(ev, function () { o.globo(g, lineas); }); });
    ["pointerleave", "blur"].forEach(function (ev) { g.addEventListener(ev, function () { o.globo(null); }); });
    return g;
  }

  /* ---------------- Base: tierra en relieve y provincias ---------------- */

  function bloque(d, clase, grosor, recortar) {
    var g = svg("g"), copia = function (y, c) {
      var capa = svg("g", { transform: "translate(0 " + y + ")" }), p = svg("path", { d: d, class: c });
      if (recortar) p.setAttribute("clip-path", "url(#recorteEspana)");
      capa.appendChild(p); g.appendChild(capa);
    };
    for (var y = grosor; y > 0; y -= grosor / 12) copia(y, clase + "-canto");
    copia(0, clase);
    return g;
  }
  function base(grupos, o) {
    var g = svg("g", { class: "lienzo" }), recorte = svg("clipPath", { id: "recorteEspana" });
    recorte.appendChild(svg("path", { d: Mapa.espana })); g.appendChild(recorte);
    g.appendChild(svg("path", { d: Mapa.portugal, class: "vecino" })); g.appendChild(bloque(Mapa.espana, "tierra", o.abierta ? 3.5 : 10));
    grupos.filter(function (x) { return x.provincia && x.nombre !== o.abierta; }).forEach(function (x) {
      var p = svg("path", { d: Mapa.trazoProvincia(x.provincia), class: "provincia" + (o.abierta ? " atenuada" : ""), "clip-path": "url(#recorteEspana)", "data-provincia": x.nombre });
      p.addEventListener("click", A.protegido(function (e) { e.stopPropagation(); o.alAbrir(x.nombre); })); g.appendChild(p);
    });
    var abierta = grupos.find(function (x) { return x.nombre === o.abierta; });
    if (abierta && abierta.provincia) {
      var alzada = svg("g", { class: "alzada" }); alzada.appendChild(bloque(Mapa.trazoProvincia(abierta.provincia), "provincia", 4, true)); g.appendChild(alzada);
    }
    return g;
  }

  /* ---------------- Cerrado: una burbuja por provincia ---------------- */

  function burbuja(x, pos, o) {
    var n = x.hoteles.length, r = 12 + Math.sqrt(n) * 2.8, vuelta = 2 * Math.PI * r, desde = 0;
    var g = svg("g", { class: "burbuja", transform: "translate(" + pos.x.toFixed(1) + " " + pos.y.toFixed(1) + ")" });
    g.appendChild(svg("circle", { r: r + 3, class: "b-fondo" }));
    SEMAFOROS.forEach(function (s) {
      var parte = x.hoteles.filter(function (h) { return h.semaforo === s; }).length / n * vuelta;
      if (parte) g.appendChild(svg("circle", { r: r, class: "aro a-" + s, "stroke-dasharray": parte.toFixed(2) + " " + (vuelta - parte).toFixed(2), "stroke-dashoffset": (-desde).toFixed(2), transform: "rotate(-90)" }));
      desde += parte;
    });
    g.appendChild(svg("text", { y: 5, class: "b-numero" }, String(n))); g.appendChild(svg("text", x.nombre === "Huelva" ? { x: -r - 6, y: 5, class: "b-nombre g-fin" } : { y: x.nombre === "Granada" ? -r - 9 : r + 19, class: "b-nombre" }, x.nombre));
    conGlobo(g, [x.nombre + " · " + n + (n === 1 ? " hotel" : " hoteles")].concat(x.hoteles.map(function (h) { return h.nombre; })), o);
    return pulsable(g, x.nombre + ", " + n + (n === 1 ? " hotel" : " hoteles") + ". Desplegar", function () { o.alAbrir(x.nombre); });
  }

  /* ---------------- Abierto: los hoteles de la provincia, con nombre ---------------- */

  /** Escala y desplazamiento que dejan la provincia en el hueco central. */
  function encuadre(x, capa) {
    var forma = capa.querySelector(".alzada .provincia"), xs = x.hoteles.map(function (h) { return h.punto.x; }), ys = x.hoteles.map(function (h) { return h.punto.y; });
    var caja = forma ? forma.getBBox() : { x: Math.min.apply(null, xs) - 25, y: Math.min.apply(null, ys) - 25, width: Math.max.apply(null, xs) - Math.min.apply(null, xs) + 50, height: Math.max.apply(null, ys) - Math.min.apply(null, ys) + 50 };
    var k = Math.min(HUECO.ancho / caja.width, HUECO.alto / caja.height, 4.5);
    return { k: k, x: CENTRO.x - k * (caja.x + caja.width / 2), y: CENTRO.y - k * (caja.y + caja.height / 2) };
  }

  /** Mitad oeste a la izquierda y mitad este a la derecha; en cada lado, de norte a sur. */
  function repartir(puntos) {
    var orden = puntos.slice().sort(function (a, b) { return a.p.x - b.p.x; }), corte = Math.ceil(orden.length / 2), res = [];
    [orden.slice(0, corte), orden.slice(corte)].forEach(function (lado, i) {
      lado.sort(function (a, b) { return a.p.y - b.p.y; }).forEach(function (q, j) {
        res.push({ h: q.h, p: q.p, izquierda: !i, x: i ? MARCO.x + MARCO.ancho - BOTON.ancho - 4 : MARCO.x + 4, y: CENTRO.y + (j - (lado.length - 1) / 2) * BOTON.paso - BOTON.alto / 2 });
      });
    });
    return res;
  }

  function botonHotel(b, orden, o) {
    var h = b.h, sel = o.elegido === h.id, g = svg("g", { class: "hotel" + (sel ? " sel" : o.elegido ? " atenuado" : ""), "data-hotel": h.id, "aria-pressed": String(sel) });
    var borde = b.izquierda ? b.x + BOTON.ancho : b.x, y = b.y + BOTON.alto / 2, medio = (borde + b.p.x) / 2;
    g.appendChild(svg("path", { class: "union a-" + h.semaforo, d: "M" + borde + " " + y + "C" + medio + " " + y + " " + medio + " " + b.p.y + " " + b.p.x + " " + b.p.y }));
    g.appendChild(svg("circle", { class: "sitio f-" + h.semaforo, cx: b.p.x, cy: b.p.y, r: 5.5 }));
    var caja = svg("g", { class: "caja-hotel" }), t = svg("g", { transform: "translate(" + b.x + " " + b.y + ")" });
    caja.style.setProperty("--dx", b.p.x - b.x - BOTON.ancho / 2 + "px"); caja.style.setProperty("--dy", b.p.y - y + "px"); g.style.setProperty("--orden", orden);
    t.appendChild(svg("rect", { width: BOTON.ancho, height: BOTON.alto, rx: 10 }));
    t.appendChild(svg("circle", { cx: 19, cy: BOTON.alto / 2, r: 10, class: "f-" + h.semaforo })); t.appendChild(svg("text", { x: 19, y: BOTON.alto / 2 + 4.5, class: "signo" }, o.signos[h.semaforo]));
    t.appendChild(svg("text", { x: 37, y: 20, class: "h-nombre" }, h.nombre)); t.appendChild(svg("text", { x: 37, y: 36, class: "h-dato" }, h.dato));
    caja.appendChild(t); g.appendChild(caja);
    conGlobo(g, h.globo, o);
    return pulsable(g, h.nombre + ", " + h.dato, function () { o.alElegir(h.id); });
  }

  /**
   * Pinta el mapa.
   * @param {HTMLElement} cont Contenedor.
   * @param {Object} o {hoteles: [{id, nombre, localidad, lon, lat, semaforo, dato, globo: string[]}], abierta: string|null,
   *   elegido: string|null, signos, alAbrir(nombre|null), alElegir(id), globo(elemento|null, lineas)}.
   */
  function pintar(cont, o) {
    var grupos = agrupar(o.hoteles), abierto = grupos.find(function (x) { return x.nombre === o.abierta; }), nueva = (abierto ? abierto.nombre : null) !== abiertaAntes;
    var s = svg("svg", { viewBox: [MARCO.x, -6, MARCO.ancho, MARCO.alto + 22].join(" "), class: "mapa-svg" + (nueva ? " estrena" : ""), role: "group", "aria-label": "Mapa de los hoteles" });
    var capa = base(grupos, o); s.appendChild(capa); cont.replaceChildren(s);
    var fin = abierto ? encuadre(abierto, capa) : { k: 1, x: 0, y: 0 }, poner = function (t) { capa.style.transform = "translate(" + t.x + "px," + t.y + "px) scale(" + t.k + ")"; };
    poner(vista); capa.getBoundingClientRect(); poner(fin); vista = fin; abiertaAntes = abierto ? abierto.nombre : null;   // de donde estaba a donde va
    if (abierto) {
      var donde = Panel.separarPuntos(abierto.hoteles.map(function (h) { return { x: fin.x + fin.k * h.punto.x, y: fin.y + fin.k * h.punto.y }; }), 14);
      repartir(abierto.hoteles.map(function (h, i) { return { h: h, p: donde[i] }; })).forEach(function (b, i) { s.appendChild(botonHotel(b, i, o)); });
      s.addEventListener("click", function () { o.alAbrir(null); });
    } else {
      var pos = Panel.separarPuntos(grupos.map(function (x) { return x.punto; }), 50);
      grupos.forEach(function (x, i) { s.appendChild(burbuja(x, pos[i], o)); });
    }
  }

  window.FCMapaHoteles = { pintar: pintar, provinciaDe: function (h) { return Mapa.provinciaDe(h.lon, h.lat) || h.localidad; } };
})();
