/* centro.js — Centro de control: mapa de hoteles con semáforo de EBITDA frente al presupuesto,
   y evolución de ventas y EBITDA (forecast, presupuesto y año anterior). Pulsar un hotel del
   mapa filtra el resto de la pantalla. Los importes salen de FCPanel (mismos que los informes). */
(function () {
  "use strict";

  var A = window.FCApp, Informes = window.FCInformes, Estado = window.FCEstado, S = window.FCSesion, Panel = window.FCPanel, Mapa = window.FCMapa, MapaHoteles = window.FCMapaHoteles, Hoja = window.FCHoja, Grafica = window.FCGrafica;
  var $ = A.$, nodo = A.nodo, TODAS = "*";
  var SEMAFORO = { mejora: { signo: "+", texto: "Mejora el presupuesto" }, igual: { signo: "=", texto: "En línea con el presupuesto" }, empeora: { signo: "−", texto: "Empeora el presupuesto" } };
  var v = { sesion: null, hoteles: [], series: {}, periodo: null, selector: null, empresa: TODAS, provincia: null, enMapa: [], escenarios: null, tolerancia: Panel.TOLERANCIA_PCT, cierre: { mes: 0, hoteles: 0 }, cerrados: {} };

  /** Lo que se ve: la empresa elegida, los hoteles de la provincia desplegada o todas. */
  function ids() {
    if (v.empresa !== TODAS) return [v.empresa];
    if (v.provincia) return v.enMapa.filter(function (h) { return MapaHoteles.provinciaDe(h) === v.provincia; }).map(function (h) { return h.id; });
    return v.hoteles.map(function (h) { return String(h.id); });
  }
  function serieActual() { return Panel.sumarSeries(ids().map(function (h) { return v.series[h]; })); }
  function nombre() {
    if (v.empresa !== TODAS) return v.hoteles.find(function (h) { return String(h.id) === v.empresa; }).nombre;
    if (v.provincia) return v.provincia + ", " + ids().length + (ids().length === 1 ? " hotel" : " hoteles");
    return v.hoteles.length + (v.hoteles.length === 1 ? " sociedad" : " sociedades");
  }
  /** EBITDA del periodo de un hotel y su semáforo. */
  function estadoHotel(h) {
    var e = v.series[String(h.id)].ebitda, fc = Panel.acumulado(e.fc, v.periodo.meses), p0 = Panel.acumulado(e.p0, v.periodo.meses);
    return { fc: fc, p0: p0, semaforo: Panel.semaforo(fc, p0, v.tolerancia) };
  }
  function textoDif(fc, base) { return A.conSigno(fc - base) + " €" + (base ? " (" + A.conSigno((fc - base) / Math.abs(base), "pct") + ")" : ""); }

  /* ---------------- Mapa ---------------- */

  /** Elige una empresa en toda la pantalla; si está en el mapa, su provincia queda desplegada. */
  function elegir(id) {
    v.empresa = id; $("globo").hidden = true;
    var h = v.enMapa.find(function (x) { return x.id === id; });
    if (h) v.provincia = MapaHoteles.provinciaDe(h); else if (id !== TODAS) v.provincia = null;
    pintar();
  }
  function abrirProvincia(nombreProvincia) { v.provincia = nombreProvincia; v.empresa = TODAS; $("globo").hidden = true; pintar(); }

  function mostrarGlobo(ancla, lineas) {
    var g = $("globo");
    g.hidden = !ancla;
    if (!ancla) return;
    var r = ancla.getBoundingClientRect();
    g.replaceChildren.apply(g, lineas.map(function (l, i) { return nodo(i ? "div" : "strong", "", l); }));
    g.style.left = Math.max(8, Math.min(r.right + 10, document.documentElement.clientWidth - g.offsetWidth - 8)) + window.scrollX + "px";
    g.style.top = Math.max(8, Math.min(r.top, document.documentElement.clientHeight - g.offsetHeight - 8)) + window.scrollY + "px";
  }

  function hotelMapa(h) {
    var est = estadoHotel(h);
    return Object.assign({ semaforo: est.semaforo, dato: "EBITDA " + textoDif(est.fc, est.p0), globo: [h.nombre, h.localidad, SEMAFORO[est.semaforo].texto,
      "EBITDA " + v.periodo.texto.toLowerCase() + ": " + A.FMT.importe.format(est.fc) + " €", "Presupuesto: " + A.FMT.importe.format(est.p0) + " €"] }, h);
  }

  function pintarMapa() {
    var signos = {}, cuenta = { mejora: 0, igual: 0, empeora: 0 }, hoteles = v.enMapa.map(hotelMapa);
    Object.keys(SEMAFORO).forEach(function (k) { signos[k] = SEMAFORO[k].signo; });
    MapaHoteles.pintar($("mapa"), { hoteles: hoteles, abierta: v.provincia, elegido: v.empresa === TODAS ? null : v.empresa, signos: signos, alAbrir: abrirProvincia,
      alElegir: function (id) { elegir(v.empresa === id ? TODAS : id); }, globo: mostrarGlobo });
    (v.provincia ? hoteles.filter(function (h) { return MapaHoteles.provinciaDe(h) === v.provincia; }) : v.hoteles.filter(function (h) { return h.hotelera; })).forEach(function (h) { cuenta[estadoHotel(h).semaforo]++; });
    $("leyendaMapa").replaceChildren.apply($("leyendaMapa"), Object.keys(SEMAFORO).map(function (k) {
      var l = nodo("span", "", cuenta[k] + " · " + SEMAFORO[k].texto); l.prepend(nodo("i", "p-" + k, SEMAFORO[k].signo)); return l;
    }));
  }

  /** Separa los hoteles que se pueden situar y avisa de los que no. */
  function situar() {
    var maestros = v.sesion.maestros || {}, lugares = maestros.hoteles || {}, fuera = [];
    v.hoteles.filter(function (h) { return h.hotelera; }).forEach(function (h) {
      var l = lugares[String(h.id)];
      if (l && l.lon !== null && l.lat !== null && Mapa.dentro(l.lon, l.lat)) v.enMapa.push({ id: String(h.id), nombre: h.nombre, localidad: l.localidad, lon: l.lon, lat: l.lat });
      else fuera.push(h.nombre + (l ? " (" + l.localidad + ")" : " (sin localidad)"));
    });
    $("fueraMapa").textContent = !maestros.hoteles ? "Para situar los hoteles abre en Inicio el fichero de maestros (Maestros_….json) más reciente." : fuera.length ? "Sin situar en el mapa: " + fuera.join(", ") + "." : "";
  }

  /* ---------------- Etiquetas y gráficas ---------------- */

  function pintarEtiquetas() {
    var series = Hoja.seriesDe(v.sesion.p0, v.escenarios, ids());
    window.FCEtiquetas.pintar($("etiquetas"), Panel.indicadores(series, v.periodo.meses), { tolerancia: v.tolerancia, anterior: v.sesion.p0.base.anioAct });
  }

  function pintarGraficas(s) {
    var p0 = v.sesion.p0, ant = p0.base.anioAct;
    [["ventas", "Ventas", "Ventas"], ["ebitda", "EBITDA", "Ebitda"]].forEach(function (k) {
      $("t" + k[2]).textContent = k[1] + " " + p0.anio + " · " + nombre();
      Grafica.pintar($("g" + k[2]), { titulo: k[1] + " mensual de " + nombre(), meses: window.FCInformes.MESES, periodo: v.periodo.meses, cierre: v.cierre.mes, cerrados: Object.keys(v.cerrados).map(Number), series: [
        { clave: "fc", nombre: "Forecast " + p0.anio, corto: "Forecast", valores: s[k[0]].fc }, { clave: "p0", nombre: "Presupuesto " + p0.anio, corto: "Presupuesto", valores: s[k[0]].p0 },
        { clave: "ant", nombre: ant + " (cierre estimado)", corto: String(ant), valores: s[k[0]].ant }] });
    });
  }

  function pintar() {
    var s = serieActual(), c = Panel.ultimoCierre(v.sesion.estado, ids());
    v.cierre = c; v.cerrados = Estado.mesesCerrados(v.sesion.estado, ids()); v.selector.cerrados(v.cerrados, ids().length);
    $("bQuitar").hidden = v.empresa === TODAS && !v.provincia;
    $("selEmpresa").options[0].textContent = v.provincia ? "Todos los de " + v.provincia : "Todas las seleccionadas (" + v.hoteles.length + ")"; $("selEmpresa").value = v.empresa;
    $("tEtiquetas").textContent = nombre() + " · " + v.periodo.texto;
    $("tMapa").textContent = "EBITDA frente al presupuesto · " + v.periodo.texto;
    pintarMapa(); pintarEtiquetas(); pintarGraficas(s);
    A.mostrar(c.mes && c.hoteles < ids().length ? "Ojo: " + (ids().length - c.hoteles) + " de " + ids().length + " sociedades no tienen cerrado " + window.FCInformes.MESES[c.mes - 1] + "; en ellas se ve la previsión." : "", "nota");
  }

  /* ---------------- Arranque ---------------- */

  function opciones(sel, lista) { sel.replaceChildren.apply(sel, lista.map(function (o) { return new Option(o[1], o[0]); })); }

  function elegirPeriodo(meses) { v.periodo = { meses: meses, texto: Informes.textoMeses(meses) }; }

  function preparar(sesion) {
    v.sesion = sesion;
    v.escenarios = Hoja.escenarios(sesion.p0, sesion.estado);
    v.hoteles = sesion.p0.hoteles.filter(function (h) { return sesion.seleccion.indexOf(String(h.id)) !== -1; })
      .sort(function (a, b) { return (!!b.hotelera - !!a.hotelera) || a.nombre.localeCompare(b.nombre, "es"); });
    v.hoteles.forEach(function (h) { v.series[String(h.id)] = Panel.seriesHotel(sesion.p0, v.escenarios.fc, h.id); });
    situar();
    v.selector = window.FCSelectorMeses.montar($("selPeriodo"), function (meses) { elegirPeriodo(meses); pintar(); });
    elegirPeriodo(v.selector.meses());
    opciones($("selEmpresa"), [[TODAS, "Todas las seleccionadas (" + v.hoteles.length + ")"]].concat(v.hoteles.map(function (h) { return [String(h.id), h.nombre]; })));
    $("tolerancia").value = v.tolerancia;
  }

  function enlazar() {
    $("selEmpresa").addEventListener("change", A.protegido(function () { elegir(this.value); }));
    $("bQuitar").addEventListener("click", A.protegido(function () { abrirProvincia(null); }));
    document.addEventListener("keydown", A.protegido(function (e) { if (e.key === "Escape" && v.provincia) abrirProvincia(null); }));
    $("tolerancia").addEventListener("change", A.protegido(function () {
      var t = Number(this.value);
      if (this.value === "" || !(t >= 0 && t <= 100)) { this.value = v.tolerancia; throw new Error("La tolerancia debe estar entre 0 y 100 %"); }
      v.tolerancia = t; pintar();
    }));
    var espera = null, ancho = window.innerWidth;
    window.addEventListener("resize", function () {
      if (window.innerWidth === ancho) return;
      ancho = window.innerWidth; clearTimeout(espera); espera = setTimeout(A.protegido(pintar), 150);
    });
  }

  S.leer().then(function (s) {
    if (!s.p0 || !s.seleccion.length) { window.location.replace("index.html"); return; }
    window.FCP0.abrirP0(s.p0);   // se vuelve a verificar: la sesión vive fuera de nuestro control
    A.marco("centro.html", s);
    preparar(s); pintar(); enlazar();
  }).catch(function (e) { A.mostrar(e.message, "error"); console.error(e); });
})();
