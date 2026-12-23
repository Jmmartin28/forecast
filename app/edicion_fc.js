/* edicion_fc.js — Convierte lo que se teclea en una celda de la hoja Forecast en un borrador de
   operación del núcleo (que valida, se registra en el diario y se puede deshacer).

   En un importe: "50.000" lo fija, "+5%" / "-3%" lo mueve y vacío quita lo tecleado. En un bloque,
   en varios meses o en la suma de sociedades, el cambio se reparte en proporción. */
(function () {
  "use strict";

  var A = window.FCApp, Estado = window.FCEstado, Op = window.FCOperaciones, Prevision = window.FCPrevision, Hoja = window.FCHoja, Tabla = window.FCTabla, Alojamiento = window.FCAlojamiento;

  var interpretar = A.interpretar, numero = A.numero;

  /** Ámbito de una fila en los hoteles de la vista que la tienen. */
  function ambito(p0, d, fila, meses) {
    var idx = Estado.indice(p0), hs = d.hoteles.filter(function (h) {
      return fila.nodo ? !!idx[h][fila.nodo] : Object.keys(idx[h]).some(function (n) { return idx[h][n].bloque === fila.bloque; });
    });
    return Object.assign({ hoteles: hs, meses: meses }, fila.nodo ? { nodos: [fila.nodo] } : { bloques: [fila.bloque] });
  }

  function importeForecast(p0, estado, d, fila, col, x, nota) {
    var unaCelda = fila.nodo && d.hoteles.length === 1 && col.meses.length === 1;
    if (unaCelda && x.pct === undefined) return Op.ajusteManual(p0, estado, { comentario: nota, celdas: [{ hotel: d.hoteles[0], concepto: fila.nodo, mes: col.meses[0], valor: x.vacio ? null : x.importe }] });
    var amb = ambito(p0, d, fila, col.meses);
    if (x.vacio) return Op.quitarCapa(p0, estado, { ambito: amb, capas: ["manual"], comentario: nota });
    var actual = Hoja.importe(d.series.fc, fila.id, col.meses);
    if (x.pct === undefined && !actual) throw new Error("Este total está a 0 y no se puede repartir: teclea el importe en una de sus líneas.");
    return Op.ajustePorcentaje(p0, estado, { ambito: amb, porcentaje: x.pct !== undefined ? x.pct : (x.importe / actual - 1) * 100, comentario: nota });
  }

  function importeSiguiente(p0, estado, d, fila, col, x, nota) {
    var m = col.meses[0], valores = {};
    if (fila.magnitud === "pocu" && x.importe !== undefined) {   // la ocupación se guarda en habitaciones
      valores[m] = x.importe / 100 * d.series.sig["s:disp"][m - 1];
    } else if (fila.magnitud === "pocu" && !x.vacio) valores[m] = d.series.sig["s:ocu"][m - 1] * (1 + x.pct / 100);
    else valores[m] = x.vacio ? null : x.pct !== undefined ? (Hoja.importe(d.series.sig, fila.id, [m]) || 0) * (1 + x.pct / 100) : x.importe;
    return Prevision.ajustarPrevision(p0, estado, { hotel: d.hoteles[0], concepto: fila.nodo || fila.concepto, valores: valores, comentario: nota });
  }

  function criterio(p0, estado, d, fila, col, texto, nota) {
    var h = d.hoteles[0];
    if (col.campo === "incr") {
      if (!texto) throw new Error("Indica un porcentaje (0 = igual que el año anterior).");
      return Op.cambiarIncremento(p0, estado, { hotel: h, bloque: fila.bloque, porcentaje: numero(texto), comentario: nota });
    }
    var nuevo = Object.assign({}, d.criterios[fila.nodo].vigente);
    nuevo[col.campo] = col.campo === "formula" ? texto : numero(texto);
    return Op.cambiarCriterio(p0, estado, { hotel: h, nodo: fila.nodo, criterio: nuevo, comentario: nota });
  }

  /** Criterio del año siguiente: se parte del que se ve; si queda vacío, vuelve al automático. */
  function criterioSiguiente(p0, estado, d, fila, col, texto, nota) {
    var h = d.hoteles[0];
    if (col.campo === "incr") return Prevision.cambiarPalanca(p0, estado, { hotel: h, clave: "i:" + fila.bloque, porcentaje: numero(texto), comentario: nota });
    var nuevo = Object.assign({}, d.criteriosSig.lineas[fila.nodo].vigente);
    nuevo[col.campo] = col.campo === "formula" ? texto : numero(texto);
    return Prevision.cambiarCriterio(p0, estado, { hotel: h, nodo: fila.nodo, criterio: nuevo, comentario: nota });
  }

  /**
   * Borrador de la edición de una celda.
   * @param {Object} p0 Presupuesto inicial.
   * @param {Object} estado Estado del forecast.
   * @param {Object} d Datos de la vista (FCHoja.construir, con sus criterios).
   * @param {Object} fila Fila editada.
   * @param {Object} col Columna editada.
   * @param {string} texto Lo tecleado.
   * @param {string|undefined} nota Motivo del cambio.
   */
  function borrador(p0, estado, d, fila, col, texto, nota) {
    if (col.tipo === "criterio") return criterio(p0, estado, d, fila, col, texto, nota);
    if (col.tipo === "criterioSig") return criterioSiguiente(p0, estado, d, fila, col, texto, nota);
    if (col.tipo === "palanca") {
      return Prevision.cambiarPalanca(p0, estado, { hotel: d.hoteles.length === 1 && d.unHotel ? d.hoteles[0] : Prevision.TODAS, clave: Tabla.clavePalanca(fila), porcentaje: numero(texto), comentario: nota });
    }
    var x = fila.magnitud === "pocu" ? A.interpretarPct(texto) : interpretar(texto);
    if (col.esc === "sig") return importeSiguiente(p0, estado, d, fila, col, x, nota);
    return fila.concepto ? Alojamiento.cambiar(p0, estado, { hotel: d.hoteles[0], magnitud: fila.magnitud, meses: col.meses, valor: x, comentario: nota }) : importeForecast(p0, estado, d, fila, col, x, nota);
  }

  window.FCEdicion = { borrador: borrador };
})();
