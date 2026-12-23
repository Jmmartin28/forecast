/* fotos.js — Fotos del forecast: copias inmutables del estado en un momento dado.

   Una foto es un documento aparte (fichero JSON; en la fase de nube, un elemento de la
   biblioteca de SharePoint), no una copia dentro del estado, para que el estado no crezca
   con cada foto. Lleva su resumen (totales del grupo, meses cerrados) para listarlas sin
   recalcular, y la huella SHA-256 del estado para detectar cualquier alteración.

   foto = { formato, formatoVersion, nombre, comentario, autor, fecha, automatica,
            p0: {versionId, sha256Version}, ultimaOp, resumen, sha256Estado, estado }

   La huella se calcula con una función inyectada (Node: crypto; navegador: SubtleCrypto),
   como la descompresión en xlsx.js.

   Funciona en el navegador (window.FCFotos) y en Node (module.exports). */
(function (raiz, fabrica) {
  "use strict";
  if (typeof module === "object" && module.exports) {
    module.exports = fabrica(require("./estado.js"), require("./forecast.js"), require("./informes.js"));
  } else raiz.FCFotos = fabrica(raiz.FCEstado, raiz.FCForecast, raiz.FCInformes);
})(typeof self !== "undefined" ? self : this, function (Estado, Forecast, Informes) {
  "use strict";

  var FORMATO = "SHG_FORECAST_FOTO";
  var MAX_NOMBRE = 120, MAX_COMENTARIO = 1000;

  function ErrorFoto(mensaje) { var e = new Error(mensaje); e.name = "ErrorFoto"; return e; }

  /** Último mes cerrado (o reabierto) de cada hotel y meses cerrados en todos los hoteles. */
  function mesesCerrados(p0, estado) {
    var hoteles = p0.criterios.hoteles.map(String), porHotel = {};
    hoteles.forEach(function (h) {
      porHotel[h] = Estado.MESES.filter(function (m) { return Estado.soloReal(estado, h, m); });
    });
    var enTodos = Estado.MESES.filter(function (m) { return hoteles.every(function (h) { return porHotel[h].indexOf(m) !== -1; }); });
    return { enTodos: enTodos, porHotel: porHotel };
  }

  /** Resumen para el repositorio: totales del grupo y meses cerrados. */
  function resumen(p0, estado) {
    var fc = Forecast.calcular(p0, estado), t = Informes.totales(p0, fc, null);
    var c = mesesCerrados(p0, estado);
    return { totales: t, mesesCerradosEnTodos: c.enTodos, operaciones: estado.diario.length };
  }

  function texto(valor, maximo, campo, obligatorio) {
    var t = String(valor === undefined || valor === null ? "" : valor).trim();
    if (obligatorio && !t) throw ErrorFoto("Falta el " + campo + " de la foto");
    if (t.length > maximo) throw ErrorFoto("El " + campo + " de la foto supera " + maximo + " caracteres");
    return t;
  }

  /**
   * Crea una foto del estado.
   * @param {Object} p0 Presupuesto inicial.
   * @param {Object} estado Estado del forecast (se copia).
   * @param {{nombre: string, comentario?: string, autor: string, fecha: string, automatica?: boolean}} datos
   * @param {function(string): string} huella SHA-256 (hex) de un texto.
   */
  function crearFoto(p0, estado, datos, huella) {
    Estado.validarEstado(estado, p0);
    if (typeof huella !== "function") throw ErrorFoto("Falta la función de huella");
    var copia = Estado.clonar(estado), ult = copia.diario.length ? copia.diario[copia.diario.length - 1].id : null;
    return {
      formato: FORMATO, formatoVersion: 1,
      nombre: texto(datos.nombre, MAX_NOMBRE, "nombre", true), comentario: texto(datos.comentario, MAX_COMENTARIO, "comentario", false),
      autor: texto(datos.autor, MAX_NOMBRE, "autor", true), fecha: texto(datos.fecha, 40, "fecha", true), automatica: !!datos.automatica,
      p0: Estado.clonar(copia.p0), ultimaOp: ult, resumen: resumen(p0, copia),
      sha256Estado: huella(JSON.stringify(copia)), estado: copia
    };
  }

  /**
   * Abre una foto guardada: formato, P0 y huella del estado (solo lectura).
   * @returns {Object} La foto, verificada.
   * @throws {ErrorFoto} Si no es una foto, es de otro P0 o el estado no coincide con su huella.
   */
  function abrirFoto(foto, p0, huella) {
    if (!foto || foto.formato !== FORMATO) throw ErrorFoto("No es una foto del forecast");
    if (foto.formatoVersion !== 1) throw ErrorFoto("Versión de foto no admitida: " + foto.formatoVersion);
    Estado.validarEstado(foto.estado, p0);
    if (huella(JSON.stringify(foto.estado)) !== foto.sha256Estado) throw ErrorFoto("La foto '" + foto.nombre + "' está alterada: su estado no coincide con la huella");
    var errores = Estado.verificarDiario(foto.estado);
    if (errores.length) throw ErrorFoto("La foto '" + foto.nombre + "' no coincide con su propio diario (" + errores.length + " diferencias)");
    return foto;
  }

  /**
   * Borrador que devuelve el forecast vivo a lo que tenía la foto (capas, meses y criterios);
   * el diario sigue creciendo: es una operación más, reversible con deshacer.
   * @returns {Object} borrador de operación "restaurar_foto".
   */
  function restaurarFoto(p0, estado, foto, comentario) {
    Estado.validarEstado(estado, p0);
    var ahora = Estado.hojas(estado), objetivo = Estado.hojas(foto.estado), cambios = [], avisos = [];
    Object.keys(ahora).concat(Object.keys(objetivo)).forEach(function (k) {
      if (cambios.some(function (c) { return c.clave === k; })) return;
      var a = ahora[k] && ahora[k].hoja, b = objetivo[k] && objetivo[k].hoja;
      if (JSON.stringify(a || null) === JSON.stringify(b || null)) return;
      var ruta = (ahora[k] || objetivo[k]).ruta;
      cambios.push({ clave: k, ruta: ruta, hoja: b ? Estado.clonar(b) : null });
      if (ruta[0] === "meses") avisos.push("Hotel " + ruta[1] + ", mes " + ruta[2] + ": pasa de " + (a ? a.v : "abierto") + " a " + (b ? b.v : "abierto"));
    });
    if (!cambios.length) throw ErrorFoto("El forecast vivo ya es igual a la foto '" + foto.nombre + "'");
    return { tipo: "restaurar_foto", comentario: comentario || "Recupera la versión '" + foto.nombre + "'",
      origen: { foto: foto.nombre, fecha: foto.fecha, sha256Estado: foto.sha256Estado }, avisos: avisos,
      cambios: cambios.map(function (c) { return { ruta: c.ruta, hoja: c.hoja }; }) };
  }

  return { FORMATO: FORMATO, ErrorFoto: ErrorFoto, crearFoto: crearFoto, abrirFoto: abrirFoto, restaurarFoto: restaurarFoto,
    resumen: resumen, mesesCerrados: mesesCerrados };
});
