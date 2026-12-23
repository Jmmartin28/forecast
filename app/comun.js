/* comun.js — Utilidades de las pantallas: formato español, mensajes, ficheros y DOM.
   Seguridad: el contenido se pinta siempre con textContent (nunca innerHTML con datos). */
(function () {
  "use strict";

  var $ = function (id) { return document.getElementById(id); };
  var SVG = "http://www.w3.org/2000/svg";
  var FMT = {
    importe: new Intl.NumberFormat("es-ES", { maximumFractionDigits: 0, useGrouping: "always" }),
    importe2: new Intl.NumberFormat("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: "always" }),
    importe3: new Intl.NumberFormat("es-ES", { maximumFractionDigits: 3, useGrouping: "always" }),
    pct1: new Intl.NumberFormat("es-ES", { minimumFractionDigits: 1, maximumFractionDigits: 2 }),
    entero: new Intl.NumberFormat("es-ES", { maximumFractionDigits: 0, useGrouping: "always" }),
    pct: new Intl.NumberFormat("es-ES", { style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1 })
  };

  /** Igual que el formato del Excel: cero = "-", vacío = "". */
  function formatear(valor, formato) {
    if (valor === null || valor === undefined || valor === "") return "";
    if (typeof valor !== "number") return String(valor);
    var f = FMT[formato] || FMT.importe;
    return Math.abs(valor) < (formato === "pct" ? 0.0005 : 0.5) ? "-" : f.format(valor);
  }
  var euros = function (v) { return FMT.importe2.format(v) + " €"; };
  /** Con signo explícito: "+1.234" / "-1.234". */
  var conSigno = function (v, formato) { return (v > 0 ? "+" : "") + (FMT[formato] || FMT.importe).format(v); };

  /**
   * Importe tecleado en formato español ("1.234,56", "50.000") o con punto decimal
   * ("1234.56"). Sin coma, los puntos en grupos de tres cifras son separadores de miles.
   */
  function leerImporte(texto) {
    var t = String(texto || "").replace(/[\s€]/g, "");
    if (t.indexOf(",") !== -1 || /^-?\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, "").replace(",", ".");
    if (!/^-?\d+(\.\d+)?$/.test(t)) throw new Error("Importe no válido: " + texto);
    return Number(t);
  }

  /** Lee "+5%", "5 %", "1.234,5" o "" → {pct} | {importe} | {vacio: true}. */
  function interpretar(texto) {
    if (!texto) return { vacio: true };
    var m = /^([+-]?\d+(?:[.,]\d+)?)\s*%$/.exec(texto);
    return m ? { pct: Number(m[1].replace(",", ".")) } : { importe: leerImporte(texto.replace(/^\+/, "")) };
  }
  /** En una celda de porcentaje, "75%" es el valor pedido y no una variación; "+5%" sí lo es. */
  function interpretarPct(texto) {
    var x = interpretar(texto);
    return x.pct !== undefined && !/^[+-]/.test(texto) ? { importe: x.pct } : x;
  }
  function numero(texto) {
    if (!texto) return null;
    var x = interpretar(texto);
    return x.pct !== undefined ? x.pct : x.importe;
  }

  function mostrar(texto, tipo) {
    var m = $("mensaje");
    m.textContent = texto; m.classList.remove("ok", "error", "atencion"); m.classList.add("aviso", tipo || "ok"); m.hidden = !texto;
  }
  function fallo(e) { mostrar(e.message, "error"); console.error(e); }
  /** Envuelve un manejador: cualquier error, también en una promesa, se enseña en pantalla. */
  function protegido(fn) {
    return function () {
      try {
        var r = fn.apply(this, arguments);
        return r && typeof r.catch === "function" ? r.catch(fallo) : r;
      } catch (e) { fallo(e); }
    };
  }

  /**
   * Pregunta en una ventana de la propia página y, si se acepta, ejecuta la acción. No se usa
   * window.confirm: algunos navegadores (el panel de Claude) lo anulan y contestan «no» sin enseñarlo.
   * @param {string} texto Pregunta; tras una línea en blanco, el detalle.
   * @param {string} aceptar Texto del botón que confirma.
   * @param {function(): *} accion Lo que se hace al aceptar.
   * @returns {Promise<*>} Resultado de la acción, o undefined si se cancela.
   */
  function siConfirma(texto, aceptar, accion) {
    return new Promise(function (ok) {
      var d = nodo("dialog", "confirmar"), partes = texto.split("\n\n"), pie = nodo("div", "confirmar-pie");
      partes.forEach(function (p, i) { d.appendChild(nodo("p", i ? "sub" : "", p)); });
      [["Cancelar", "btn", ""], [aceptar, "btn primario", "si"]].forEach(function (b) {
        var boton = nodo("button", b[1], b[0]); boton.type = "button";
        boton.addEventListener("click", function () { d.close(b[2]); }); pie.appendChild(boton);
      });
      d.appendChild(pie); d.setAttribute("aria-label", partes[0]);
      d.addEventListener("close", function () { var si = d.returnValue === "si"; d.remove(); ok(si); });   // Escape = cancelar
      document.body.appendChild(d); d.showModal();
    }).then(function (si) { return si ? accion() : undefined; });
  }

  function fechaLegible(d) {
    var p = function (n) { return (n < 10 ? "0" : "") + n; };
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + " " + p(d.getHours()) + ":" + p(d.getMinutes());
  }
  /** AAAAMMDD_HHMMSS para nombres de fichero. */
  function marcaTiempo(d) {
    var p = function (n) { return (n < 10 ? "0" : "") + n; };
    return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + "_" + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
  }
  /** SHA-256 (hex) de unos bytes. */
  function huella(bytes) {
    return window.crypto.subtle.digest("SHA-256", bytes).then(function (h) {
      return Array.prototype.map.call(new Uint8Array(h), function (b) { return (b < 16 ? "0" : "") + b.toString(16); }).join("");
    });
  }
  function descargar(bytes, nombre, tipo) {
    var url = URL.createObjectURL(new Blob([bytes], { type: tipo })), a = document.createElement("a");
    a.href = url; a.download = nombre; document.body.appendChild(a); a.click();
    setTimeout(function () { document.body.removeChild(a); URL.revokeObjectURL(url); }, 1500);
  }

  function nodo(etiqueta, clase, texto) {
    var e = document.createElement(etiqueta);
    if (clase) e.className = clase;
    if (texto !== undefined) e.textContent = texto;
    return e;
  }
  /** Elemento SVG con atributos (y texto). */
  function svg(etiqueta, atributos, texto) {
    var e = document.createElementNS(SVG, etiqueta);
    Object.keys(atributos || {}).forEach(function (k) { e.setAttribute(k, atributos[k]); });
    if (texto !== undefined) e.textContent = texto;
    return e;
  }

  /** Rechaza cualquier cambio de un usuario de consulta o mientras se consulta una versión guardada. */
  function exigirActual(sesion) {
    if (sesion.soloLectura) throw new Error("Tu usuario es solo de consulta: no puede cambiar ni guardar el forecast.");
    if (sesion.version) throw new Error(window.FCSesion.SOLO_LECTURA);
  }

  /** Guarda el forecast en un fichero: en SharePoint si es la aplicación publicada, en outputs/ si hay servidor local, o como descarga. */
  function guardarFichero(sesion) {
    exigirActual(sesion);
    var L = window.FCLocal, apuntar = function (nombre) {
      return window.FCSesion.guardar(sesion, { sinGuardar: false, ficheroEstado: nombre }).then(function () { return nombre; });
    };
    return L.info().then(function (info) {
      if (info) return L.guardar(sesion.estado, sesion.ficheroEstado).then(apuntar);
      var nombre = "Estado_FC" + sesion.p0.anio + "_" + marcaTiempo(new Date()) + ".json";
      descargar(JSON.stringify(sesion.estado), nombre, "application/json");
      return apuntar(nombre);
    });
  }

  /** Contexto de una operación hecha en pantalla (quién y cuándo). */
  function contexto(sesion) {
    if (!sesion.usuario) throw new Error("Indica tu nombre en Inicio: queda registrado en cada cambio y en los Excel.");
    return { usuario: sesion.usuario, via: "web", fecha: new Date().toISOString() };
  }

  /** Última operación del diario que se puede deshacer (o null). */
  function ultimaDeshacible(estado) {
    for (var i = estado.diario.length - 1; i >= 0; i--) if (estado.diario[i].estado === "aplicada" && !estado.diario[i].deshaceA) return estado.diario[i];
    return null;
  }

  /** Barra superior con las pestañas; Inicio solo lo ven los gestores (sesion.gestor) y elige qué sociedades se ven en todas. */
  var PESTANAS = [["index.html", "Inicio", "inicio"], ["centro.html", "Centro de control", "centro"], ["hoja_fc.html", "Forecast", "forecast"], ["alojamiento.html", "Alojamiento", "alojamiento"], ["personal.html", "Personal", "personal"],
    ["resumen.html", "Resumen", "resumen"], ["analisis.html", "Análisis", "analisis"], ["partida.html", "Por partida", "partida"], ["comparativo.html", "Comparativo", "comparativo"], ["consolidado.html", "Consolidado", "consolidado"]];
  /** Nombre del usuario y botón de salir (solo en la aplicación publicada). */
  function cuentaAbierta(sesion) {
    var caja = nodo("span", "cuenta"), b = nodo("button", "salir", "Salir"), salir = function () { return window.FCLocal.salir(); };
    b.type = "button"; b.title = "Cierra la sesión y borra los datos de este navegador";
    b.addEventListener("click", protegido(function () { return sesion.sinGuardar ? siConfirma("Tienes cambios sin guardar que se perderán. ¿Salir?", "Salir", salir) : salir(); }));
    caja.appendChild(nodo("span", "", sesion.usuario + (sesion.soloLectura ? " · consulta" : ""))); caja.appendChild(b);
    return caja;
  }
  function marco(actual, sesion) {
    var barra = nodo("header", "marco"), nav = nodo("nav"), hay = !!(sesion && sesion.p0), franjaTitulo = nodo("div", "titulo-pestana");
    nav.setAttribute("aria-label", "Pantallas");
    PESTANAS.filter(function (p) { return sesion && sesion.permisos ? window.FCPermisos.paginaPermitida(sesion.permisos, p[2]) : p[2] !== "inicio" || (sesion && sesion.gestor); }).forEach(function (p) {
      var a = nodo("a", "t-" + p[2] + (p[0] === actual ? " on" : "")), ficha = nodo("span", "ficha-icono");
      ficha.appendChild(window.FCIcono(p[2])); a.appendChild(ficha); a.appendChild(nodo("span", "", p[1]));
      if (p[0] === actual) { document.body.classList.add("t-" + p[2]); franjaTitulo.appendChild(window.FCIcono(p[2])); franjaTitulo.appendChild(nodo("strong", "", p[1])); }
      if (hay || p[0] === "index.html") a.href = p[0]; else a.setAttribute("aria-disabled", "true");
      if (p[0] === actual) a.setAttribute("aria-current", "page");
      nav.appendChild(a);
    });
    barra.appendChild(nav); barra.appendChild(franjaTitulo);
    franjaTitulo.appendChild(nodo("span", "estado", hay ? "FC " + sesion.p0.anio + " · " + sesion.p0.origen.nombre + " · " + sesion.estado.diario.length + " operaciones · " +
      sesion.seleccion.length + " de " + sesion.p0.criterios.hoteles.length + " sociedades" + (sesion.sinGuardar ? " · sin guardar" : "") : "Sin forecast abierto"));
    if (sesion && sesion.nube) franjaTitulo.appendChild(cuentaAbierta(sesion));
    if (hay && sesion.version) {
      var franja = nodo("div", "version", "Versión guardada «" + sesion.version.nombre + "» · solo consulta · ");
      if (actual !== "index.html" && sesion.gestor) { var enlace = nodo("a", "", "Cambiar en Inicio"); enlace.href = "index.html"; franja.appendChild(enlace); } else if (sesion.gestor) franja.appendChild(nodo("span", "", "vuelve al forecast actual en el selector"));
      barra.appendChild(franja);
    }
    var previo = document.querySelector("header.marco");
    if (previo) previo.replaceWith(barra); else document.body.prepend(barra);
  }

  window.FCApp = { $: $, PESTANAS: PESTANAS, FMT: FMT, formatear: formatear, euros: euros, conSigno: conSigno, leerImporte: leerImporte, interpretar: interpretar, interpretarPct: interpretarPct, numero: numero, mostrar: mostrar,
    protegido: protegido, siConfirma: siConfirma, fechaLegible: fechaLegible, descargar: descargar, nodo: nodo, svg: svg, marco: marco,
    guardarFichero: guardarFichero, exigirActual: exigirActual, marcaTiempo: marcaTiempo, huella: huella, contexto: contexto, ultimaDeshacible: ultimaDeshacible };
})();
