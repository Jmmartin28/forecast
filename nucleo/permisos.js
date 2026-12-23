/* permisos.js — Reglas de acceso de la aplicación publicada, sin red ni pantalla: cuándo hay que
   identificarse, qué puede hacer cada usuario de la lista Presupuesto_Usuarios y con qué nombre se
   guarda el forecast para que dos personas no se pisen.

   La lista es la de la app de Presupuestos, así que estar en ella no basta: hace falta un rol en la
   columna Forecast_Rol. Ante la duda se deniega: sin fila, sin «Activo» o sin un rol conocido no se entra.
   Esto ordena la pantalla; la barrera real son los permisos de SharePoint. */
(function (raiz, fabrica) {
  "use strict";
  if (typeof module === "object" && module.exports) module.exports = fabrica(); else raiz.FCPermisos = fabrica();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var LOCALES = ["localhost", "127.0.0.1"], PUERTO_CON_ACCESO = "8000";
  var ROLES = ["administrador", "editor", "lectura"];
  var PATRON_ESTADO = /^Estado_FC(\d{4})_n(\d{5})\.json$/;

  /** ¿Hay que identificarse? Siempre, salvo en este equipo (y ahí también en el puerto de prueba). */
  function enNube(host, puerto) { return LOCALES.indexOf(host) === -1 || puerto === PUERTO_CON_ACCESO; }

  var limpio = function (v) { return String(v === undefined || v === null ? "" : v).trim().toLowerCase(); };
  var partes = function (v) { return String(v === undefined || v === null ? "" : v).split(/[;,]/).map(limpio).filter(Boolean); };
  /** Columna Sí/No de SharePoint: true, "1", "Sí"… Vacía cuenta como No. */
  function afirmativo(v) { return v === true || ["1", "true", "sí", "si", "yes"].indexOf(limpio(v)) !== -1; }

  /**
   * Permisos de una cuenta según las filas de Presupuesto_Usuarios.
   * @param {Object[]} filas Campos de cada fila (Title = correo).
   * @param {string} correo Cuenta con la que se ha entrado.
   * @returns {{autorizado: boolean, correo: string, nombre: string, gestor: boolean, soloLectura: boolean,
   *   ambito: string, zonas: string[], hoteles: string[], paginas: string[]|null}} paginas null = todas.
   */
  function permisos(filas, correo) {
    var cuenta = limpio(correo), suyas = filas.filter(function (f) { return cuenta && limpio(f.Title) === cuenta; });
    var f = suyas[0], rol = limpio(f && f.Forecast_Rol);
    if (suyas.length !== 1 || !afirmativo(f.Activo) || ROLES.indexOf(rol) === -1) return { autorizado: false, correo: cuenta };
    var gestor = rol === "administrador", paginas = partes(f.Forecast_Paginas);
    return { autorizado: true, correo: cuenta, nombre: String(f.Nombre || "").trim() || cuenta, gestor: gestor, soloLectura: rol === "lectura",
      ambito: gestor ? "todos" : limpio(f.Ambito) || "todos", zonas: partes(f.Zonas), hoteles: partes(f.Hoteles),
      paginas: gestor || !paginas.length || paginas.indexOf("todas") !== -1 ? null : paginas };
  }

  /** ¿Puede ver esta sociedad? `ficha` es la del P0 ({id, idZona, zona}); la zona vale por
      nombre o por número, como en Presupuestos. Un ámbito desconocido no ve ninguna. */
  function hotelPermitido(per, ficha) {
    if (per.ambito === "todos") return true;
    if (per.ambito === "hoteles") return per.hoteles.indexOf(limpio(ficha.id)) !== -1;
    if (per.ambito === "zona") return [ficha.zona, ficha.idZona].map(limpio).some(function (z) { return z && per.zonas.indexOf(z) !== -1; });
    return false;
  }
  function paginaPermitida(per, pagina) { return pagina === "inicio" ? per.gestor : !per.paginas || per.paginas.indexOf(pagina) !== -1; }

  /** Último forecast guardado de un año, o null. */
  function ultimoEstado(anio, nombres) {
    return nombres.filter(function (n) { var m = PATRON_ESTADO.exec(n); return m && m[1] === String(anio); }).sort().pop() || null;
  }
  /**
   * Nombre del siguiente forecast. Lleva número correlativo para que SharePoint rechace el segundo si
   * dos personas guardan a la vez; si ya hay otro más nuevo que el abierto, no se guarda.
   * @param {string|null} base Fichero del que parte el forecast abierto.
   */
  function siguienteEstado(anio, nombres, base) {
    var ultimo = ultimoEstado(anio, nombres);
    if (ultimo !== null && ultimo !== base) throw new Error(CONFLICTO);
    var n = ultimo ? +PATRON_ESTADO.exec(ultimo)[2] + 1 : 1;
    return "Estado_FC" + anio + "_n" + ("0000" + n).slice(-5) + ".json";
  }
  var CONFLICTO = "No se ha guardado: otra persona ha guardado el forecast después de que tú lo abrieras. Tus cambios siguen en este navegador; vuelve a entrar en la aplicación para abrir lo último.";

  return { enNube: enNube, permisos: permisos, hotelPermitido: hotelPermitido, paginaPermitida: paginaPermitida, ultimoEstado: ultimoEstado, siguienteEstado: siguienteEstado, CONFLICTO: CONFLICTO };
});
