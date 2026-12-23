/* versiones.js — Versiones guardadas del forecast (fotos, nucleo/fotos.js) en Inicio: selector para
   verlas en todas las pestañas (solo lectura), guardar una nueva y recuperar una anterior.
   Viven en outputs/fotos a través del servidor local; sin él, se descargan y se abren como fichero.

   FCVersiones.conectar({sesion(), cambio(texto)}) → {listar, pintar, automatica, verFoto}. */
(function () {
  "use strict";

  var A = window.FCApp, S = window.FCSesion, L = window.FCLocal, Fotos = window.FCFotos, Estado = window.FCEstado;
  var $ = A.$, op = null, fichas = [], hayServidor = false;
  var ACTUAL = "", fecha = function (iso) { return new Date(iso).toLocaleString("es-ES", { dateStyle: "short", timeStyle: "short" }); };

  /** Función de huella síncrona que pide el núcleo, con la SHA-256 ya calculada de ese texto. */
  function conHuella(estado) {
    var texto = JSON.stringify(estado);
    return A.huella(new TextEncoder().encode(texto)).then(function (sha) {
      return function (t) { if (t !== texto) throw new Error("La huella no corresponde a ese contenido"); return sha; };
    });
  }

  function listar() {
    return L.fotos().then(function (r) { hayServidor = !!r; fichas = r || []; });
  }
  /** Versiones del mismo presupuesto inicial que el forecast abierto. */
  function propias() {
    var p0 = op.sesion().p0;
    return p0 ? fichas.filter(function (f) { return f.p0 && f.p0.versionId === p0.origen.versionId; }) : [];
  }

  /* ---------------- Ver ---------------- */

  function verFoto(foto, fichero) {
    var s = op.sesion();
    return conHuella(foto.estado).then(function (huella) {
      Fotos.abrirFoto(foto, s.p0, huella);
      return S.verVersion(s, foto, fichero);
    }).then(function () { op.cambio("Estás viendo la versión «" + foto.nombre + "» en todas las pestañas, solo para consultar."); });
  }
  function volver() {
    return S.volverAlActual(op.sesion()).then(function () { op.cambio("Has vuelto al forecast actual."); });
  }
  function elegir() {
    var fichero = $("selVersion").value;
    return (fichero === ACTUAL ? volver() : L.foto(fichero).then(function (foto) { return verFoto(foto, fichero); })).catch(function (e) { pintar(); throw e; });
  }

  /** Lo que tenía la versión pasa a ser el forecast actual, como un cambio más que se puede deshacer. */
  function recuperar() {
    var s = op.sesion(), v = s.version;
    if (!v) return undefined;
    return A.siConfirma("¿Recuperar la versión «" + v.nombre + "» como forecast actual?\n\nQueda anotado y se puede deshacer.", "Recuperar", function () { return recuperarVersion(s, v); });
  }
  function recuperarVersion(s, v) {
    var foto = { nombre: v.nombre, fecha: v.fecha, sha256Estado: v.sha256Estado, estado: s.estado };
    var r = Estado.aplicar(v.vivo.estado, Fotos.restaurarFoto(s.p0, v.vivo.estado, foto), A.contexto(s));
    return S.volverAlActual(s, r.estado).then(function () { op.cambio("Versión «" + v.nombre + "» recuperada (" + r.operacion.id + ")."); });
  }

  /* ---------------- Guardar ---------------- */

  function crear(nombre, comentario, automatica) {
    var s = op.sesion(), ctx = A.contexto(s), estado = Estado.clonar(s.estado);
    A.exigirActual(s);
    return conHuella(estado).then(function (huella) {
      return Fotos.crearFoto(s.p0, estado, { nombre: nombre, comentario: comentario, autor: ctx.usuario, fecha: ctx.fecha, automatica: automatica }, huella);
    });
  }
  function guardar() {
    return crear($("nombreVersion").value, $("comentarioVersion").value, false).then(function (foto) {
      if (hayServidor) return L.guardarFoto(foto).then(listar);
      A.descargar(JSON.stringify(foto), "Foto_FC" + op.sesion().p0.anio + "_" + A.marcaTiempo(new Date(foto.fecha)) + ".json", "application/json");
      return undefined;
    }).then(function () {
      var nombre = $("nombreVersion").value.trim();
      $("nombreVersion").value = $("comentarioVersion").value = ""; pintar();
      A.mostrar("Versión «" + nombre + "» guardada.", "ok");
    });
  }
  /** Versión automática tras cerrar meses (solo con servidor local: no descarga ficheros sin pedirlo). */
  function automatica(nombre) {
    if (!hayServidor) return Promise.resolve(false);
    return crear(nombre, "", true).then(L.guardarFoto).then(listar).then(function () { return true; });
  }

  /* ---------------- Pintado ---------------- */

  function pintar() {
    var s = op.sesion(), v = s.version, sel = $("selVersion"), lista = propias();
    sel.replaceChildren(new Option("Forecast actual", ACTUAL));
    lista.forEach(function (f) { sel.appendChild(new Option(fecha(f.fecha) + " · " + f.nombre + (f.automatica ? " (automática)" : ""), f.fichero)); });
    if (v && !lista.some(function (f) { return f.fichero === v.fichero; })) sel.appendChild(new Option(fecha(v.fecha) + " · " + v.nombre, v.fichero));
    sel.value = v ? v.fichero : ACTUAL;
    $("bRecuperar").hidden = !v; $("nuevaVersion").hidden = !!v;
    $("detalleVersion").textContent = v ? "Guardada por " + v.autor + " el " + fecha(v.fecha) + ". EBITDA " + A.FMT.importe.format(v.ebitda) + " €. " + v.operaciones + " cambios hasta entonces." + (v.comentario ? " " + v.comentario : "")
      : lista.length ? "Elige una versión para verla en todas las pestañas sin tocar el forecast actual." : "Todavía no hay versiones guardadas de este forecast.";
  }

  function conectar(opciones) {
    op = opciones;
    $("selVersion").addEventListener("change", A.protegido(elegir));
    $("bRecuperar").addEventListener("click", A.protegido(recuperar));
    $("nuevaVersion").addEventListener("submit", A.protegido(function (e) { e.preventDefault(); return guardar(); }));
    return { listar: listar, pintar: pintar, automatica: automatica, verFoto: verFoto };
  }

  window.FCVersiones = { conectar: conectar };
})();
