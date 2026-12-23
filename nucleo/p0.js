/* p0.js — Importación del PRESUPUESTO INICIAL (P0) del forecast.

   A partir del paquete "Exportar versión completa" de la app de Presupuestos y de sus datos
   base (hoja_trabajo.json, powerbi.json) construye un P0 AUTOCONTENIDO e INMUTABLE:
   criterios + base de cálculo + importe exacto por hotel × nodo USALI × mes.

   Fiabilidad (bloqueante):
   1. El paquete tiene el formato esperado, su huella SHA-256 es correcta y todos los hoteles
      del perímetro traen el presupuesto exacto por partida.
   2. Se RECALCULA cada hotel con el motor y debe coincidir con el presupuesto exportado en
      cada partida y mes con una diferencia máxima de TOLERANCIA_CUADRE. Si una sola celda no
      cuadra, no se genera el P0.

   Funciona en el navegador (window.FCP0) y en Node (module.exports). La huella SHA-256 la
   calcula quien llama (Node: crypto; navegador: crypto.subtle) y se pasa ya calculada. */
(function (raiz, fabrica) {
  "use strict";
  if (typeof module === "object" && module.exports) module.exports = fabrica(require("./motor.js"));
  else raiz.FCP0 = fabrica(raiz.FCMotor);
})(typeof self !== "undefined" ? self : this, function (Motor) {
  "use strict";

  var FORMATO_PAQUETE = "SHG_PRESUPUESTO_VERSION";
  var FORMATO_P0 = "SHG_FORECAST_P0";
  var VERSION_FORMATO = 1;
  /** Diferencia máxima admitida por celda (€) entre el recálculo y el presupuesto. */
  var TOLERANCIA_CUADRE = 0.01;
  var N = Motor.N_MESES;

  /** Error de validación con la lista de problemas encontrados. */
  function ErrorValidacion(mensaje, problemas) {
    var e = new Error(mensaje + (problemas && problemas.length ? ":\n - " + problemas.join("\n - ") : ""));
    e.name = "ErrorValidacion"; e.problemas = problemas || [];
    return e;
  }

  var esSerieNumerica = function (a) {
    return Array.isArray(a) && a.length === N && a.every(function (x) { return typeof x === "number" && isFinite(x); });
  };

  /** Texto exacto sobre el que Presupuestos calcula la huella de la versión. */
  function textoHuella(paquete) { return JSON.stringify(paquete.version); }

  /**
   * Valida la estructura y la integridad del paquete exportado por Presupuestos.
   * @param {Object} paquete Contenido del fichero Version_*.json.
   * @param {string} sha256Calculado Huella SHA-256 (hex) de textoHuella(paquete).
   * @throws {Error} ErrorValidacion con todos los problemas detectados.
   */
  function validarPaquete(paquete, sha256Calculado) {
    var p = [];
    if (!paquete || paquete.formato !== FORMATO_PAQUETE) p.push("No es un paquete de versión de Presupuestos (formato)");
    else if (paquete.formatoVersion !== VERSION_FORMATO) p.push("Versión de formato no soportada: " + paquete.formatoVersion);
    var v = paquete && paquete.version;
    if (!v || typeof v !== "object") { p.push("El paquete no contiene la versión"); throw ErrorValidacion("Paquete inválido", p); }
    var esperado = paquete.control && paquete.control.sha256Version;
    if (!esperado) p.push("El paquete no trae huella SHA-256 (exportado sin contexto seguro)");
    else if (esperado !== sha256Calculado) p.push("La huella SHA-256 no coincide: el fichero se ha modificado tras exportarlo");
    if (!Array.isArray(v.hoteles) || !v.hoteles.length) p.push("La versión no tiene hoteles en el perímetro");
    (v.hoteles || []).forEach(function (id) { p.push.apply(p, problemasHotel(v, id)); });
    if (p.length) throw ErrorValidacion("El paquete de versión no es válido", p);
  }

  /** Problemas del presupuesto exacto publicado de un hotel. */
  function problemasHotel(version, id) {
    var pc = version.pptoCat && version.pptoCat[id];
    var nodos = pc && pc._nodos;
    if (!nodos || typeof nodos !== "object") return ["Hotel " + id + ": sin presupuesto exacto por partida (abre su Hoja de trabajo y vuelve a exportar)"];
    var malos = Object.keys(nodos).filter(function (k) { return !esSerieNumerica(nodos[k]); });
    return malos.length ? ["Hotel " + id + ": partidas con importes no numéricos o sin 12 meses: " + malos.join(", ")] : [];
  }

  /** Comprueba que los datos base de Presupuestos cubren el perímetro de la versión. */
  function validarDatosBase(version, hojaTrabajo, powerbi) {
    var p = [];
    if (!hojaTrabajo || !hojaTrabajo.porHotel || !Array.isArray(hojaTrabajo.hoteles)) p.push("hoja_trabajo.json no tiene la estructura esperada");
    if (!powerbi || !Array.isArray(powerbi.hoteles) || !powerbi.cuentaPorNodo) p.push("powerbi.json no tiene la estructura esperada");
    if (p.length) throw ErrorValidacion("Datos base de Presupuestos inválidos", p);
    if (hojaTrabajo.anioObjetivo !== version.anio) p.push("hoja_trabajo.json es del ejercicio " + hojaTrabajo.anioObjetivo + " y la versión de " + version.anio);
    version.hoteles.forEach(function (id) {
      if (!hojaTrabajo.porHotel[id]) p.push("Hotel " + id + ": no está en hoja_trabajo.json");
      if (!powerbi.hoteles.some(function (h) { return h.id === id; })) p.push("Hotel " + id + ": no está en powerbi.json");
    });
    if (p.length) throw ErrorValidacion("Los datos base de Presupuestos no cubren la versión", p);
  }

  /**
   * Compara el recálculo con el presupuesto exportado, celda a celda.
   * @returns {{ok: boolean, difMax: number, celdas: number, hoteles: Object[]}} Informe de cuadre.
   */
  function cuadrar(resultados, version, nombres) {
    var informe = { ok: true, difMax: 0, celdas: 0, tolerancia: TOLERANCIA_CUADRE, hoteles: [] };
    version.hoteles.forEach(function (id) {
      var calc = resultados[id].nodos, ref = version.pptoCat[id]._nodos;
      var h = { id: id, nombre: nombres[id] || String(id), celdas: 0, descuadres: 0, difMax: 0, ejemplos: [] };
      Object.keys(Object.assign({}, calc, ref)).forEach(function (nodo) {
        var a = calc[nodo] || new Array(N).fill(0), b = ref[nodo] || new Array(N).fill(0);
        for (var m = 0; m < N; m++) {
          var d = Math.abs(a[m] - b[m]);
          h.celdas++; h.difMax = Math.max(h.difMax, d);
          if (!(d <= TOLERANCIA_CUADRE)) {   // NaN también es descuadre
            h.descuadres++;
            if (h.ejemplos.length < 5) h.ejemplos.push({ nodo: +nodo, mes: m + 1, calculado: a[m], presupuesto: b[m] });
          }
        }
      });
      informe.celdas += h.celdas; informe.difMax = Math.max(informe.difMax, h.difMax);
      if (h.descuadres) informe.ok = false;
      informe.hoteles.push(h);
    });
    return informe;
  }

  /** Base de cálculo congelada: solo los hoteles del perímetro y los campos que usa el motor. */
  function congelarBase(hojaTrabajo, ids) {
    var porHotel = {};
    ids.forEach(function (id) { porHotel[id] = JSON.parse(JSON.stringify(hojaTrabajo.porHotel[id])); });
    var hoteles = hojaTrabajo.hoteles.map(function (h) {
      return { id: h.id, nombre: h.nombre, hotelera: !!h.hotelera, esCentral: !!h.esCentral, idZona: h.idZona, zona: h.zona };
    });
    return { anio: hojaTrabajo.anioObjetivo, anioAnt: hojaTrabajo.anioAnt, anioAct: hojaTrabajo.anioAct, hoteles: hoteles, porHotel: porHotel };
  }

  /** Ficha de cada hotel del perímetro (nombres de cada sistema, plan contable, zona…). */
  function fichasHoteles(version, hojaTrabajo, powerbi) {
    return version.hoteles.map(function (id) {
      var hb = powerbi.hoteles.find(function (h) { return h.id === id; });
      var hh = hojaTrabajo.hoteles.find(function (h) { return h.id === id; }) || {};
      return { id: id, nombre: hb.nombre, nomHotel: hb.nomHotel, nomSociedad: hb.nomSociedad, plan: hb.plan,
        hotelera: !!hb.hotelera, esCentral: !!hb.esCentral, idZona: hb.idZona, zona: hb.zona,
        grupoAnalisis: hb.grupoAnalisis || null, nombreHoja: hh.nombre || hb.nombre };
    });
  }

  /** Criterios del presupuesto: punto de partida (inmutable) de los criterios del forecast. */
  function extraerCriterios(version) {
    var campos = ["hoteles", "mesAuditado", "incrementos", "overrides", "medidas", "alojamiento", "personal", "centralMf", "consolidacion"];
    var c = {};
    campos.forEach(function (k) { c[k] = version[k] === undefined ? null : JSON.parse(JSON.stringify(version[k])); });
    return c;
  }

  /**
   * Construye el P0 tras validar y cuadrar. No modifica ninguna entrada.
   * @param {Object} args {paquete, sha256Paquete, hojaTrabajo, powerbi, huellasDatosBase, creado}
   * @returns {{p0: Object, informe: Object}} P0 listo para guardar e informe de cuadre.
   * @throws {Error} ErrorValidacion si algo no es válido o no cuadra.
   */
  function construirP0(args) {
    var paquete = args.paquete, v = paquete && paquete.version;
    validarPaquete(paquete, args.sha256Paquete);
    validarDatosBase(v, args.hojaTrabajo, args.powerbi);
    var base = congelarBase(args.hojaTrabajo, v.hoteles);
    var criterios = extraerCriterios(v);
    var resultados = Motor.calcularPerimetro(base, criterios);
    var fichas = fichasHoteles(v, args.hojaTrabajo, args.powerbi);
    var nombres = {}; fichas.forEach(function (f) { nombres[f.id] = f.nombre; });
    var informe = cuadrar(resultados, v, nombres);
    if (!informe.ok) {
      var malos = informe.hoteles.filter(function (h) { return h.descuadres; })
        .map(function (h) { return h.nombre + ": " + h.descuadres + " celdas, dif. máx. " + h.difMax.toFixed(2) + " €"; });
      var e = ErrorValidacion("El recálculo no cuadra con el presupuesto exportado", malos);
      e.informe = informe; throw e;
    }
    var importes = {};
    v.hoteles.forEach(function (id) { importes[id] = JSON.parse(JSON.stringify(v.pptoCat[id]._nodos)); });
    var p0 = {
      formato: FORMATO_P0, formatoVersion: VERSION_FORMATO, creado: args.creado,
      origen: { versionId: paquete.versionId, nombre: v.nombre, autor: v.autor, hipotesis: v.hipotesis,
        exportado: paquete.exportado, sha256Version: args.sha256Paquete, datosBase: args.huellasDatosBase || null },
      anio: v.anio, hoteles: fichas, base: base, criterios: criterios, importes: importes,
      nodosIngreso: args.powerbi.ingresoIds.slice(), cuentaPorNodo: JSON.parse(JSON.stringify(args.powerbi.cuentaPorNodo)),
      cuadre: { celdas: informe.celdas, difMax: informe.difMax, tolerancia: TOLERANCIA_CUADRE }
    };
    return { p0: p0, informe: informe };
  }

  /**
   * Abre un P0 guardado: comprueba el formato y vuelve a recalcularlo entero; si algún
   * importe no coincide con el congelado (fichero dañado o manipulado), no se usa.
   * @param {Object} p0 P0 leído del fichero.
   * @returns {Object} El mismo P0, verificado.
   * @throws {Error} ErrorValidacion si no es un P0 o no cuadra.
   */
  function abrirP0(p0) {
    if (!p0 || p0.formato !== FORMATO_P0) throw ErrorValidacion("El fichero no es un presupuesto inicial (P0) del forecast", []);
    if (p0.formatoVersion !== VERSION_FORMATO) throw ErrorValidacion("Versión de formato del P0 no admitida: " + p0.formatoVersion, []);
    var resultados = Motor.calcularPerimetro(p0.base, p0.criterios), pptoCat = {}, nombres = {};
    p0.criterios.hoteles.forEach(function (id) { pptoCat[id] = { _nodos: p0.importes[id] || {} }; });
    p0.hoteles.forEach(function (f) { nombres[f.id] = f.nombre; });
    var informe = cuadrar(resultados, { hoteles: p0.criterios.hoteles, pptoCat: pptoCat }, nombres);
    if (!informe.ok) {
      var e = ErrorValidacion("El P0 guardado no cuadra al recalcularlo: el fichero está dañado o se ha modificado", []);
      e.informe = informe; throw e;
    }
    return p0;
  }

  return {
    FORMATO_PAQUETE: FORMATO_PAQUETE, FORMATO_P0: FORMATO_P0, TOLERANCIA_CUADRE: TOLERANCIA_CUADRE,
    textoHuella: textoHuella, validarPaquete: validarPaquete, cuadrar: cuadrar, construirP0: construirP0,
    abrirP0: abrirP0
  };
});
