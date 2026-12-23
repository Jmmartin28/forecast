/* reales.js — Subida de datos reales desde Inicio: lee el Excel (contabilidad SAP y ocupación) en
   el propio navegador, enseña qué se cargaría y cómo queda el forecast y, si se acepta, lo aplica.
   Usa el mismo núcleo que cli/cargar.js: mismo reparto, mismo cuadre y mismos bloqueos.

   FCReales.conectar({sesion(), aplicada(estado, texto, cierre)}) → {pintar()}. */
(function () {
  "use strict";

  var A = window.FCApp, Cargas = window.FCCargas, Xlsx = window.FCXlsx, Estado = window.FCEstado, Forecast = window.FCForecast, Informes = window.FCInformes, Operaciones = window.FCOperaciones;
  var $ = A.$, nodo = A.nodo, op = null, fichero = null, preparada = null;
  var NO_CARGAR = "";
  var TEXTO_PARTIDA = { cargado: "Se carga en el forecast", excluido: "Sociedades fuera del forecast", eliminar: "Sucursales marcadas para eliminar", fueraPerimetro: "Hoteles fuera del perímetro",
    fueraAmbito: "Fuera de lo que has elegido", pendiente: "Sin mapear (no se sabe dónde va)" };
  var BLOQUES = [["alojamiento", "Alojamiento"], ["fb", "Ventas F&B"], ["varios", "Otras ventas"], ["mf_ing", "Ingresos por management fees"], ["consumos_fb", "Consumos F&B"], ["personal", "Personal"],
    ["g_alojamiento", "Gastos de alojamiento"], ["g_fb", "Gastos de F&B"], ["otros_dptos", "Otros departamentos"], ["ayg", "Administración y generales"], ["sistemas", "Sistemas"], ["marketing", "Marketing"],
    ["mantenimiento", "Mantenimiento"], ["energeticos", "Energéticos"], ["management_fees", "Management fees"], ["arrendamientos", "Arrendamientos"], ["otros_no_op", "Otros no operativos"], ["societarios", "Societarios"]];

  /* ---------------- Lectura del fichero ---------------- */

  function rellenar(id, valores, vacio) {
    var sel = $(id);
    sel.replaceChildren();
    valores.forEach(function (v) { sel.appendChild(new Option(String(v), String(v))); });
    if (vacio) sel.appendChild(new Option(vacio, NO_CARGAR));
  }

  function elegirFichero() {
    var f = $("fReales").files[0];
    if (!f) return undefined;
    descartar(); A.mostrar("Leyendo " + f.name + "…", "ok");
    return f.arrayBuffer().then(function (bytes) {
      return Promise.all([Xlsx.abrir(bytes, Xlsx.inflarNavegador), A.huella(bytes)]);
    }).then(function (r) {
      var hojas = Cargas.detectarHojas(r[0].hojas);
      if (!hojas.sap.length && !hojas.ocupacion.length) throw new Error(f.name + " no trae hojas de contabilidad (Datos2027 o Real2027) ni de ocupación (Ocup2027). Hojas: " + r[0].hojas.join(", "));
      fichero = { nombre: f.name, sha256: r[1], libro: r[0], leidas: {} };
      rellenar("hojaSap", hojas.sap, "No cargar"); rellenar("hojaOcu", hojas.ocupacion, "No cargar");
      return leerHojas();
    }).finally(function () { $("fReales").value = ""; });
  }

  /** Interpreta una hoja una sola vez. */
  function leerHoja(nombre, interpretar) {
    if (nombre === NO_CARGAR) return Promise.resolve(null);
    if (fichero.leidas[nombre]) return Promise.resolve(fichero.leidas[nombre]);
    return fichero.libro.filas(nombre).then(function (filas) { return (fichero.leidas[nombre] = interpretar(filas)); });
  }

  function leerHojas() {
    var actual = fichero;
    return Promise.all([leerHoja($("hojaSap").value, Cargas.interpretarSap), leerHoja($("hojaOcu").value, Cargas.interpretarOcupacion)]).then(function (r) {
      if (fichero !== actual) return;
      fichero.sap = r[0]; fichero.ocupacion = r[1];
      var anios = Cargas.aniosConDato(r[0], r[1]), anio = op.sesion().p0.anio;
      rellenar("anioReales", anios);
      if (anios.indexOf(anio) !== -1) $("anioReales").value = String(anio);
      if (!r[0]) $("modoReales").value = "avance";
      $("modoReales").options[0].disabled = !r[0];
      $("opcionesReales").hidden = false; $("nombreReales").textContent = fichero.nombre;
      A.mostrar("", "ok");
      pintarMeses(); previsualizar();
    });
  }

  /* ---------------- Opciones ---------------- */

  function casilla(caja, valor, texto, marcada, detalle, bloqueada) {
    var l = nodo("label", caja.id === "mesesReales" ? "mes" + (bloqueada ? " sin-real" : "") : ""), c = nodo("input");
    c.type = "checkbox"; c.value = String(valor); c.checked = marcada && !bloqueada; c.disabled = !!bloqueada;
    l.appendChild(c); l.appendChild(nodo(detalle === undefined ? "span" : "strong", "", texto));
    if (detalle !== undefined) l.appendChild(nodo("span", "", detalle));
    caja.appendChild(l);
  }
  var marcadas = function (id) { return Array.prototype.map.call(document.querySelectorAll("#" + id + " input:checked"), function (c) { return c.value; }); };
  var hotelesElegidos = function () { return $("ambitoReales").value === "seleccion" ? op.sesion().seleccion.slice() : undefined; };

  /** Meses con dato en el fichero, sin marcar ninguno: qué se cierra lo decide siempre el usuario. Los ya cerrados no se tocan hasta que se quitan en «Meses cerrados». */
  function pintarMeses() {
    var s = op.sesion(), caja = $("mesesReales"), con = Cargas.mesesConDato(fichero.sap, fichero.ocupacion, Number($("anioReales").value));
    var hoteles = hotelesElegidos() || s.p0.criterios.hoteles.map(String), cargados = Operaciones.cierresCargados(s.estado);
    caja.replaceChildren();
    Estado.MESES.forEach(function (m) {
      var cerrado = hoteles.some(function (h) { return Estado.cerrado(s.estado, h, m); }), ya = hoteles.some(function (h) { return cargados[h] && cargados[h][m]; });
      var hay = con.indexOf(m) !== -1, detalle = !hay ? "Sin datos en el fichero" : cerrado ? "Ya cerrado" : ya ? "Sustituye al real cargado" : "Con datos";
      casilla(caja, m, Informes.MESES[m - 1], false, detalle, !hay || cerrado);
    });
    $("bloquesReales").hidden = $("modoReales").value === "cierre";
  }

  function peticion() {
    var s = op.sesion(), cierre = $("modoReales").value === "cierre", bloques = marcadas("listaBloques");
    if (!cierre && !bloques.length) throw new Error("Marca al menos un bloque");
    return { modo: cierre ? "cierre" : "avance", sap: fichero.sap, ocupacion: fichero.ocupacion, anio: Number($("anioReales").value),
      ambito: { meses: marcadas("mesesReales").map(Number), hoteles: hotelesElegidos(), bloques: cierre || bloques.length === BLOQUES.length ? undefined : bloques },
      aceptarPendientes: $("aceptarPendientes").checked, comentario: $("notaReales").value.trim() || undefined,
      origen: { fichero: fichero.nombre, sha256: fichero.sha256, maestros: s.maestros.creado } };
  }

  /* ---------------- Vista previa ---------------- */

  function lista(caja, titulo, textos, clase) {
    if (!textos.length) return;
    var d = nodo("details", clase), ul = nodo("ul");
    d.appendChild(nodo("summary", "", titulo + " (" + textos.length + ")"));
    textos.forEach(function (t) { ul.appendChild(nodo("li", "", t)); });
    d.open = clase === "bloqueo"; d.appendChild(ul); caja.appendChild(d);
  }

  /** Tabla sencilla: cabecera de textos y filas [texto, número…]. */
  function tabla(cabecera, filas) {
    var t = nodo("table", "sencilla"), cab = nodo("tr"), th = nodo("thead"), tb = nodo("tbody");
    cabecera.forEach(function (c) { cab.appendChild(nodo("th", "", c)); });
    th.appendChild(cab);
    filas.forEach(function (f) {
      var tr = nodo("tr", f.clase || "");
      f.celdas.forEach(function (v) { tr.appendChild(nodo("td", typeof v === "number" && v < 0 ? "neg" : "", A.formatear(v))); });
      tb.appendChild(tr);
    });
    t.appendChild(th); t.appendChild(tb);
    return t;
  }

  /** EBITDA antes y después: total de sociedades y las que cambian, de mayor a menor. */
  function tablaEfecto(p0, antes, despues) {
    var a = Forecast.calcular(p0, antes), d = Forecast.calcular(p0, despues), ebitda = function (fc, hs) { return Informes.totales(p0, fc, hs).ebitda; };
    var fila = function (nombre, hs, clase) { var x = ebitda(a, hs), y = ebitda(d, hs); return { clase: clase, celdas: [nombre, x, y, y - x] }; };
    var filas = p0.hoteles.map(function (h) { return fila(h.nombre, [String(h.id)]); }).filter(function (f) { return Math.abs(f.celdas[3]) >= 0.5; })
      .sort(function (x, y) { return Math.abs(y.celdas[3]) - Math.abs(x.celdas[3]); });
    return { total: fila("Todas las sociedades", null, "total"), filas: filas };
  }

  function pintarInforme(informe) {
    var caja = $("previaReales");
    caja.replaceChildren();
    if (informe.sap) {
      caja.appendChild(tabla(["Contabilidad del fichero", "Saldo SAP €"], Cargas.PARTIDAS.filter(function (p) { return informe.sap.partidas[p] || p === "cargado"; })
        .map(function (p) { return { celdas: [TEXTO_PARTIDA[p], informe.sap.partidas[p]] }; }).concat([{ clase: "total", celdas: ["Total del fichero", informe.sap.totalFichero] }])));
      caja.appendChild(nodo("div", "sub", (informe.sap.cuadre.ok ? "El reparto cuadra al céntimo con el fichero." : "El reparto NO cuadra con el fichero.") + " En SAP los ingresos van en negativo."));
    }
    lista(caja, "No se puede cargar", informe.bloqueos, "bloqueo");
    lista(caja, "Sin mapear", informe.pendientes); lista(caja, "Avisos", informe.avisos);
    $("ctlPendientes").hidden = !informe.pendientes.length;
  }

  function pintarEfecto(antes, despues) {
    var caja = $("previaReales"), e = Cargas.efecto(op.sesion().p0, antes, despues), t = tablaEfecto(op.sesion().p0, antes, despues), cab = ["EBITDA del forecast", "Ahora €", "Con el real €", "Diferencia €"];
    caja.appendChild(nodo("p", "", "Ingresos " + A.conSigno(e.ingresos) + " € · gastos " + A.conSigno(e.gastos) + " € · resultado neto " + A.conSigno(e.resultado) + " €"));
    caja.appendChild(tabla(cab, [t.total]));
    if (!t.filas.length) return;
    var d = nodo("details"); d.appendChild(nodo("summary", "", "Por sociedad (" + t.filas.length + ")")); d.appendChild(tabla(cab, t.filas)); caja.appendChild(d);
  }

  /** Recalcula la vista previa con las opciones marcadas; no cambia nada del forecast. */
  function previsualizar() {
    var s = op.sesion();
    preparada = null; $("bCargarReales").disabled = true; $("previaReales").replaceChildren();
    if (!marcadas("mesesReales").length) { $("ctlPendientes").hidden = true; $("previaReales").appendChild(nodo("p", "sub", "Marca los meses que quieres cargar. Si un mes ya está cerrado, quítalo antes en «Meses cerrados».")); return; }
    var prep = Cargas.prepararCarga(s.p0, s.estado, s.maestros, peticion());
    pintarInforme(prep.informe);
    if (!prep.ok) return;
    var prueba = Cargas.aplicarCarga(s.p0, s.estado, prep.borradores, { usuario: "vista-previa", via: "vista-previa", fecha: new Date().toISOString() }, false);
    pintarEfecto(s.estado, prueba.estado);
    preparada = { borradores: prep.borradores, estado: s.estado, meses: marcadas("mesesReales").map(Number), cierre: prep.informe.modo === "cierre" };
    $("bCargarReales").disabled = false;
  }

  function cargar() {
    var s = op.sesion(), p = preparada;
    if (!p) return undefined;
    if (p.estado !== s.estado) throw new Error("El forecast ha cambiado desde la vista previa: vuelve a elegir el fichero.");
    var r = Cargas.aplicarCarga(s.p0, s.estado, p.borradores, A.contexto(s), true), meses = p.meses.map(function (m) { return Informes.MESES[m - 1]; }).join(", ");
    $("bCargarReales").disabled = true;
    return op.aplicada(r.estado, (p.cierre ? "Real cargado y meses cerrados: " : "Avance de real cargado: ") + meses, p.cierre ? "FC tras cierre de " + meses : null).then(descartar);
  }

  function descartar() {
    fichero = preparada = null;
    $("opcionesReales").hidden = true; $("previaReales").replaceChildren(); $("aceptarPendientes").checked = false; $("notaReales").value = "";
  }

  /** Muestra la caja solo si se puede cargar (hay maestros y no se está consultando una versión). */
  function pintar() {
    var s = op.sesion(), puede = !!(s.p0 && s.maestros && !s.version);
    $("fReales").disabled = !puede;
    $("avisoReales").textContent = puede ? "" : s.version ? "Estás viendo una versión guardada: vuelve al forecast actual para cargar datos." : "Faltan los maestros (Maestros_….json): ábrelos en «Datos abiertos».";
    if (preparada && preparada.estado !== s.estado || !puede) descartar();
  }

  function conectar(opciones) {
    op = opciones;
    BLOQUES.forEach(function (b) { casilla($("listaBloques"), b[0], b[1], true); });
    var alCambiar = function (id, fn) { $(id).addEventListener("change", A.protegido(fn)); };
    alCambiar("fReales", elegirFichero); alCambiar("hojaSap", leerHojas); alCambiar("hojaOcu", leerHojas);
    ["anioReales", "modoReales", "ambitoReales"].forEach(function (id) { alCambiar(id, function () { pintarMeses(); previsualizar(); }); });
    ["mesesReales", "listaBloques", "aceptarPendientes", "notaReales"].forEach(function (id) { alCambiar(id, previsualizar); });
    $("bCargarReales").addEventListener("click", A.protegido(cargar));
    $("bDescartarReales").addEventListener("click", A.protegido(descartar));
    return { pintar: pintar };
  }

  window.FCReales = { conectar: conectar, BLOQUES: BLOQUES };
})();
