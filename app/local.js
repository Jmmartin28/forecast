/* local.js — Datos de este equipo a través del servidor local (src/servidor_local.py): abre los
   últimos ficheros de outputs/ y guarda el estado allí. Si la web se sirve sin él (GitHub
   Pages), `info` devuelve null y las pantallas usan la apertura y descarga de ficheros. */
(function () {
  "use strict";

  function info() {
    return fetch("datos/info").then(function (r) {
      return r.ok && /json/.test(r.headers.get("Content-Type") || "") ? r.json() : null;
    }).catch(function () { return null; });   // sin servidor local no hay datos del equipo: no es un error
  }

  function leer(tipo) {
    return fetch("datos/" + tipo).then(function (r) {
      if (!r.ok) throw new Error("No se pudo leer de este equipo: " + tipo);
      return r.json();
    });
  }

  /** Guarda un documento como fichero nuevo; devuelve su nombre. (En la aplicación publicada, nube.js.) */
  function enviar(tipo, documento) {
    return fetch("datos/" + tipo, { method: "POST", headers: { "X-Forecast-SHG": "1", "Content-Type": "application/json" }, body: JSON.stringify(documento) })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error("No se pudo guardar: " + j.error); return j.fichero; }); });
  }

  /** Fichas de las versiones guardadas, o null si no hay servidor local. */
  function fotos() {
    return info().then(function (hay) { return hay ? leer("fotos") : null; });
  }

  window.FCLocal = { info: info, quien: info, leer: leer, fotos: fotos,
    foto: function (fichero) { return leer("foto/" + encodeURIComponent(fichero)); },
    guardar: function (estado) { return enviar("estado", estado); },
    guardarFoto: function (foto) { return enviar("foto", foto); } };
})();
