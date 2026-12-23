/* sesion.js — Forecast abierto en este navegador, compartido por todas las pantallas.

   Hasta la fase de nube, el P0, el estado y los maestros se abren como ficheros en Inicio y se
   guardan en IndexedDB (solo en este equipo y navegador) para que las pestañas los compartan.
   El fichero descargado con «Guardar estado» sigue siendo la copia que hay que conservar.

   Concurrencia: cada escritura del estado lleva la revisión que se leyó; si otra ventana ha
   guardado antes, se rechaza para no pisar sus operaciones.

   Consulta de una versión guardada: `estado` pasa a ser el de la versión (así la ven todas las
   pestañas) y el forecast actual espera intacto en `version.vivo`. Mientras tanto no se admite
   ningún cambio del estado. */
(function () {
  "use strict";

  var BASE = "shg-forecast", ALMACEN = "sesion";
  var CLAVES = ["p0", "estado", "maestros", "seleccion", "usuario", "sinGuardar", "ficheroEstado", "version", "revision", "cuenta", "firma"];

  var SOLO_LECTURA = "Estás viendo una versión guardada: es solo para consultar. Vuelve al forecast actual o recupérala en Inicio.";

  function abrir() {
    return new Promise(function (ok, mal) {
      var r = indexedDB.open(BASE, 1);
      r.onupgradeneeded = function () { r.result.createObjectStore(ALMACEN); };
      r.onsuccess = function () { ok(r.result); };
      r.onerror = function () { mal(new Error("El navegador no permite guardar la sesión: " + r.error.message)); };
    });
  }

  /** Ejecuta `fn(almacen, resultado)` en una transacción; la promesa termina cuando se confirma. */
  function transaccion(modo, fn) {
    return abrir().then(function (db) {
      return new Promise(function (ok, mal) {
        var tx = db.transaction(ALMACEN, modo), res = { valor: undefined, error: null };
        fn(tx.objectStore(ALMACEN), res, tx);
        tx.oncomplete = function () { db.close(); ok(res.valor); };
        tx.onabort = function () { db.close(); mal(res.error || tx.error || new Error("No se pudo guardar la sesión")); };
      });
    });
  }

  /** Lee la sesión completa ({p0: null} si no hay forecast abierto) y qué puede hacer el usuario:
      `gestor` (ve Inicio) y, en la aplicación publicada, `nube`, `soloLectura` y `permisos`. Antes de
      leer nada se pasa la puerta de acceso. */
  function leer() {
    return window.FCLocal.quien().then(function (yo) {
      return leerGuardada().then(function (s) {
        if (!yo || !yo.nube) return Object.assign(s, { gestor: !!(yo && yo.gestor) });
        return (s.cuenta === yo.cuenta ? Promise.resolve(s) : estrenar(yo.cuenta)).then(function (suya) { return conPermisos(suya, yo); });
      });
    });
  }
  /** Otra cuenta en este navegador: no hereda los datos de la anterior. */
  function estrenar(cuenta) {
    return borrar().then(leerGuardada).then(function (s) { return guardar(s, { cuenta: cuenta }); });
  }
  function conPermisos(s, yo) {
    var P = window.FCPermisos, vistas = s.p0 ? s.p0.hoteles.filter(function (h) { return P.hotelPermitido(yo.permisos, h); }).map(function (h) { return String(h.id); }) : [];
    return Object.assign(s, { gestor: yo.gestor, nube: true, soloLectura: yo.soloLectura, permisos: yo.permisos, usuario: yo.usuario, seleccion: s.seleccion.filter(function (h) { return vistas.indexOf(h) !== -1; }) });
  }
  function leerGuardada() {
    return transaccion("readonly", function (al, res) {
      res.valor = { p0: null, estado: null, maestros: null, seleccion: [], usuario: "", sinGuardar: false, ficheroEstado: null, version: null, revision: 0, cuenta: null, firma: null };
      CLAVES.forEach(function (k) {
        al.get(k).onsuccess = function (e) { if (e.target.result !== undefined) res.valor[k] = e.target.result; };
      });
    });
  }

  /**
   * Guarda parte de la sesión. Si incluye el estado, exige que nadie lo haya cambiado desde
   * que se leyó y actualiza la revisión.
   * @param {Object} sesion Sesión leída (se actualiza con lo guardado).
   * @param {Object} cambios Claves a guardar.
   */
  function guardar(sesion, cambios) {
    var nueva = Object.assign({}, cambios);
    if ("estado" in nueva && sesion.version && !("version" in nueva)) return Promise.reject(new Error(SOLO_LECTURA));
    return transaccion("readwrite", function (al, res, tx) {
      al.get("revision").onsuccess = function (e) {
        var actual = e.target.result || 0;
        if ("estado" in nueva) {
          if (actual !== sesion.revision) {
            res.error = new Error("El forecast ha cambiado en otra ventana. Recarga esta página antes de seguir: lo último que has hecho aquí no se ha guardado.");
            tx.abort(); return;
          }
          nueva.revision = actual + 1;
        }
        Object.keys(nueva).forEach(function (k) { al.put(nueva[k], k); });
      };
    }).then(function () { return Object.assign(sesion, nueva); });
  }

  /** Enseña una versión guardada (foto ya verificada) sin perder el forecast actual. */
  function verVersion(sesion, foto, fichero) {
    var vivo = sesion.version ? sesion.version.vivo : { estado: sesion.estado, sinGuardar: sesion.sinGuardar, ficheroEstado: sesion.ficheroEstado };
    return guardar(sesion, { estado: foto.estado, sinGuardar: false, ficheroEstado: null, version: { fichero: fichero, nombre: foto.nombre, comentario: foto.comentario, autor: foto.autor, fecha: foto.fecha,
      sha256Estado: foto.sha256Estado, ebitda: foto.resumen.totales.ebitda, operaciones: foto.resumen.operaciones, vivo: vivo } });
  }
  /** Deja de consultar la versión: vuelve el forecast actual (o el `estado` nuevo que se indique). */
  function volverAlActual(sesion, estado) {
    if (!sesion.version) return Promise.resolve(sesion);
    var vivo = sesion.version.vivo;
    return guardar(sesion, { version: null, estado: estado || vivo.estado, sinGuardar: estado ? true : vivo.sinGuardar, ficheroEstado: vivo.ficheroEstado });
  }

  /** Borra el forecast de este navegador (los ficheros descargados no se tocan). */
  function borrar() { return transaccion("readwrite", function (al) { al.clear(); }); }

  window.FCSesion = { leer: leer, guardar: guardar, borrar: borrar, verVersion: verVersion, volverAlActual: volverAlActual, SOLO_LECTURA: SOLO_LECTURA };
})();
