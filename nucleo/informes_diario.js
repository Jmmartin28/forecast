/* informes_diario.js — Modelo de tabla del Diario de operaciones (auditoría), para pantalla
   y Excel (excel.js), con la notación de informes.js.

   Libro: "Diario" (una fila por operación con el resultado del grupo antes y después y su
   impacto), "Detalle" (una fila por celda u hoja tocada: antes / después) y "Control".
   El impacto de cada operación se obtiene REPRODUCIENDO el diario desde el presupuesto
   inicial (Estado.reconstruir): así el libro también prueba que el estado es exactamente
   lo que dice su diario.

   Funciona en el navegador (window.FCInformesDiario) y en Node (module.exports). */
(function (raiz, fabrica) {
  "use strict";
  if (typeof module === "object" && module.exports) {
    module.exports = fabrica(require("./estado.js"), require("./forecast.js"), require("./informes.js"));
  } else raiz.FCInformesDiario = fabrica(raiz.FCEstado, raiz.FCForecast, raiz.FCInformes);
})(typeof self !== "undefined" ? self : this, function (Estado, Forecast, Informes) {
  "use strict";

  var U = Informes.util;
  var MESES = Informes.MESES;
  var TIPOS = {
    ajuste_manual: "Ajuste manual", ajuste_porcentaje: "Ajuste porcentual", cambio_criterio: "Cambio de criterio",
    cambio_incremento: "Cambio de incremento", cambio_alojamiento: "Cambio de alojamiento", avance: "Avance real",
    cierre_mes: "Cierre de mes", meses_cerrados: "Meses dados por cerrados",
    palanca_prevision: "Palanca del año siguiente", ajuste_prevision: "Importe del año siguiente", criterio_prevision: "Criterio del año siguiente", limpiar_prevision: "Vaciar año siguiente",
    plantilla_real: "Empleados reales (informativo)",
    reapertura_mes: "Reapertura de mes", quitar_capa: "Quitar capa",
    restaurar_p0: "Restaurar presupuesto inicial", restaurar_foto: "Recuperar versión", deshacer: "Deshacer"
  };

  var CLASES = { manual: "Importe a mano", avance: "Avance real", cierre: "Real del cierre", calculado: "Calculado" };

  var col = function (clave, titulo, formato, ancho) { return { clave: clave, titulo: titulo, formato: formato, ancho: ancho }; };

  /** Texto legible del ámbito de una operación. */
  function textoAmbito(p0, amb) {
    if (!amb) return "";
    var partes = [];
    if (amb.hoteles) partes.push(amb.hoteles.length > 4 ? amb.hoteles.length + " hoteles" : amb.hoteles.map(function (h) { return Informes.fichaHotel(p0, String(h)).nombre; }).join(", "));
    if (amb.meses) partes.push("meses " + amb.meses.join(","));
    if (amb.bloques) partes.push("bloques " + amb.bloques.join(","));
    if (amb.nodos) partes.push(amb.nodos.length + " líneas");
    if (amb.porcentaje !== undefined) partes.push(amb.porcentaje + " %");
    if (amb.capas) partes.push("capas " + amb.capas.join(","));
    return partes.join(" · ");
  }

  /** Una operación en una frase: qué fue, dónde, cuándo y por qué. */
  function describirOperacion(p0, op) {
    var ruta = describirRuta(p0, op.cambios[0].ruta), mas = op.cambios.length - 1;   // sin ámbito: la celda que cambió
    var donde = textoAmbito(p0, op.ambito) || [ruta.hotel, ruta.concepto, ruta.mes].filter(Boolean).join(", ") + (mas ? " y " + mas + " más" : "");
    return [TIPOS[op.tipo] || op.tipo, donde, fechaLocal(op.fecha).slice(0, 16), op.comentario].filter(Boolean).join(" · ") + " (" + op.id + ")";
  }

  function textoOrigen(o) {
    if (!o) return "";
    if (o.foto) return "Versión: " + o.foto;
    return (o.fichero || "") + (o.pendientesAceptados && o.pendientesAceptados.length ? " (" + o.pendientesAceptados.length + " pendientes aceptados)" : "");
  }

  /** Resultado neto del grupo antes de la operación `inicio` y tras cada una de las siguientes. */
  function resultadosPorPaso(p0, estado, inicio) {
    var res = [];
    for (var n = inicio; n <= estado.diario.length; n++) res.push(Informes.totales(p0, Forecast.calcular(p0, Estado.reconstruir(estado, n)), null).rn);
    return res;
  }

  /** Fecha y hora locales de una operación (el diario las guarda en UTC). */
  function fechaLocal(iso) {
    var f = new Date(iso), p = function (n) { return (n < 10 ? "0" : "") + n; };
    return isNaN(f) ? String(iso) : f.getFullYear() + "-" + p(f.getMonth() + 1) + "-" + p(f.getDate()) + " " + p(f.getHours()) + ":" + p(f.getMinutes()) + ":" + p(f.getSeconds());
  }

  function hojaDiario(p0, operaciones, rn, cab) {
    var filas = operaciones.map(function (op, i) {
      var id = "op:" + op.id, rel = op.deshaceA ? "Deshace " + op.deshaceA : (op.deshechaPor ? "Deshecha por " + op.deshechaPor : "");
      return { id: id, tipo: "detalle", etiqueta: op.id, nivel: 0, celdas: {
        fecha: { v: fechaLocal(op.fecha) }, usuario: { v: op.usuario }, via: { v: op.via },
        tipo: { v: TIPOS[op.tipo] || op.tipo }, estado: { v: op.estado }, relacion: { v: rel }, comentario: { v: op.comentario || "" },
        ambito: { v: textoAmbito(p0, op.ambito) }, origen: { v: textoOrigen(op.origen) }, cambios: { v: op.cambios.length, formato: "entero" },
        antes: { v: rn[i] }, despues: { v: rn[i + 1] },
        impacto: { v: rn[i + 1] - rn[i], formula: U.lineal([{ signo: 1, ref: U.ref(id, "despues") }, { signo: -1, ref: U.ref(id, "antes") }]) } } };
    });
    var total = { id: "total", tipo: "total", etiqueta: "TOTAL", nivel: 0, celdas: {
      antes: { v: rn[0] }, despues: { v: rn[rn.length - 1] },
      impacto: { v: U.sumar(filas.map(function (f) { return f.celdas.impacto.v; })), formula: U.suma(filas.map(function (f) { return U.ref(f.id, "impacto"); })) } } };
    return { id: "diario", hotel: null, hoja: "Diario", titulo: "Diario de operaciones del forecast " + p0.anio, cabecera: cab, leyenda: [],
      columnas: [col("concepto", "Operación", "texto", 11), col("fecha", "Fecha", "texto", 19), col("usuario", "Usuario", "texto", 14), col("via", "Vía", "texto", 8),
        col("tipo", "Tipo", "texto", 22), col("estado", "Estado", "texto", 10), col("relacion", "Relación", "texto", 20), col("comentario", "Comentario", "texto", 40),
        col("ambito", "Ámbito", "texto", 30), col("origen", "Origen", "texto", 30), col("cambios", "Celdas", "entero", 9),
        col("antes", "Resultado antes", "importe", 15), col("despues", "Resultado después", "importe", 15), col("impacto", "Impacto", "importe", 14)],
      filas: filas.concat([total]) };
  }

  /** Valor de una hoja del estado para el detalle: número tal cual; lo demás, como texto. */
  function valorHoja(hoja) {
    if (!hoja) return null;
    return typeof hoja.v === "number" ? hoja.v : (typeof hoja.v === "string" ? hoja.v : JSON.stringify(hoja.v));
  }

  /** Clase, hotel, concepto y mes de una ruta del estado. */
  function describirRuta(p0, ruta) {
    var idx = Estado.indice(p0), nombre = function (h, c) { return c === Estado.OCUPACION ? "Habitaciones ocupadas" : ((idx[h] && idx[h][c]) ? idx[h][c].nombre : c); };
    var hotel = function (h) { return Informes.fichaHotel(p0, h).nombre; };
    if (ruta[0] === "capas") return { clase: CLASES[ruta[1]] || ruta[1], hotel: hotel(ruta[2]), concepto: nombre(ruta[2], ruta[3]), mes: MESES[ruta[4] - 1] };
    if (ruta[0] === "meses") return { clase: "estado del mes", hotel: hotel(ruta[1]), concepto: "", mes: MESES[ruta[2] - 1] };
    if (ruta[0] === "plantilla") {
      var puesto = ((p0.criterios.personal[ruta[1]] || {}).puestos || [])[ruta[2]];
      return { clase: "empleados reales", hotel: hotel(ruta[1]), concepto: puesto ? puesto.nombre : ruta[2], mes: MESES[ruta[3] - 1] };
    }
    if (ruta[1] === "prevision") {
      var clave = String(ruta[4]), nodo = clave.replace(/^d:/, ""), conceptos = { ocu: "Ocupación", adr: "ADR", gastos: "Gastos" };
      return { clase: { pct: "palanca", manual: "importe", medidas: "criterio" }[ruta[3]] + " " + (p0.anio + 1), hotel: ruta[2] === "*" ? "Todas las sociedades" : hotel(ruta[2]),
        concepto: conceptos[clave] || (/^i:/.test(clave) ? "Incremento " + clave.slice(2) : ruta[2] === "*" ? nodo.replace(/^g:/, "") : nombre(ruta[2], nodo).replace(/^g:/, "")), mes: ruta[5] ? MESES[ruta[5] - 1] : "" };
    }
    return { clase: "criterio " + ruta[1], hotel: hotel(ruta[2]), concepto: ruta[3] ? (ruta[1] === "medidas" ? nombre(ruta[2], ruta[3]) : ruta[3]) : "", mes: "" };
  }

  function hojaDetalle(p0, operaciones, cab) {
    var filas = [];
    operaciones.forEach(function (op) {
      op.cambios.forEach(function (c) {
        var d = describirRuta(p0, c.ruta), antes = valorHoja(c.antes), despues = valorHoja(c.despues);
        var dif = typeof antes === "number" || typeof despues === "number" ? (typeof despues === "number" ? despues : 0) - (typeof antes === "number" ? antes : 0) : null;
        filas.push({ id: "c:" + filas.length, tipo: "detalle", etiqueta: op.id, nivel: 0, celdas: {
          fecha: { v: fechaLocal(op.fecha) }, usuario: { v: op.usuario }, tipo: { v: TIPOS[op.tipo] || op.tipo }, estado: { v: op.estado },
          clase: { v: d.clase }, hotel: { v: d.hotel }, linea: { v: d.concepto }, mes: { v: d.mes },
          antes: { v: antes, formato: typeof antes === "number" ? null : "texto" }, despues: { v: despues, formato: typeof despues === "number" ? null : "texto" },
          dif: { v: dif } } });
      });
    });
    return { id: "detalle", hotel: null, hoja: "Detalle", titulo: "Detalle celda a celda de cada operación", cabecera: cab, leyenda: [],
      columnas: [col("concepto", "Operación", "texto", 11), col("fecha", "Fecha", "texto", 19), col("usuario", "Usuario", "texto", 14), col("tipo", "Tipo", "texto", 22), col("estado", "Estado", "texto", 10),
        col("clase", "Qué cambia", "texto", 18), col("hotel", "Hotel", "texto", 26),
        col("linea", "Línea", "texto", 34), col("mes", "Mes", "texto", 6), col("antes", "Antes", "importe2", 14), col("despues", "Después", "importe2", 14),
        col("dif", "Diferencia", "importe2", 14)],
      filas: filas };
  }

  function hojaControl(p0, estado, diario, contexto) {
    var vivo = Informes.totales(p0, Forecast.calcular(p0, estado), null).rn, ultima = diario.filas[diario.filas.length - 1];
    var fila = { id: "c:0", tipo: "detalle", etiqueta: "Resultado neto del grupo", nivel: 0, celdas: {
      hotel: { v: "Diario" }, concepto: { v: "Resultado tras la última operación" },
      libro: { v: ultima.celdas.despues.v, formula: U.suma([U.ref(ultima.id, "despues", "Diario")]) }, forecast: { v: vivo },
      dif: { v: ultima.celdas.despues.v - vivo, formula: U.lineal([{ signo: 1, ref: U.ref("c:0", "libro") }, { signo: -1, ref: U.ref("c:0", "forecast") }]) } } };
    return { id: "control", hotel: null, hoja: "Control", titulo: "Control: diario reproducido frente al forecast vivo", leyenda: [],
      cabecera: ["El diario reproducido desde el presupuesto inicial debe dar el forecast vivo. Diferencia admitida: 0,00 €.", "Generado por " + contexto.usuario + " el " + contexto.fecha],
      columnas: [col("hotel", "Hoja", "texto", 20), col("concepto", "Concepto", "texto", 36), col("libro", "Libro", "importe", 16), col("forecast", "Forecast", "importe", 16), col("dif", "Diferencia", "importe", 14)],
      filas: [fila] };
  }

  /** Posición de la primera operación de una fecha local AAAA-MM-DD en adelante (0 sin fecha). */
  function primeraDesde(diario, desde) {
    if (!desde) return 0;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(desde)) throw Estado.ErrorOperacion("Fecha no válida: " + desde);
    var i = diario.findIndex(function (op) { return fechaLocal(op.fecha).slice(0, 10) >= desde; });
    return i === -1 ? diario.length : i;
  }

  /**
   * Libro del Diario: Diario, Detalle y Control.
   * @param {Object} p0 Presupuesto inicial.
   * @param {Object} estado Estado del forecast.
   * @param {{usuario: string, fecha: string}} contexto Quién y cuándo genera.
   * @param {string} [desde] Fecha local AAAA-MM-DD: solo los cambios de ese día en adelante.
   * @returns {{modelos: Object[], ambito: string, errores: string[]}}
   */
  function libroDiario(p0, estado, contexto, desde) {
    Estado.validarEstado(estado, p0);
    var inicio = primeraDesde(estado.diario, desde), operaciones = estado.diario.slice(inicio);
    if (!operaciones.length) throw Estado.ErrorOperacion(desde ? "No hay cambios desde el " + desde : "Todavía no hay ningún cambio: el forecast es igual al presupuesto");
    var integridad = Estado.verificarDiario(estado);
    var cab = Informes.cabecera(p0, estado, null, contexto).filter(function (l) { return !/^Agregado/.test(l); })
      .concat(desde ? ["Cambios desde el " + desde + " (" + inicio + " operaciones anteriores no se listan)"] : [])
      .concat([integridad.length ? "OJO: el estado NO coincide con su diario en " + integridad.length + " hojas" : "Diario íntegro: reproducido desde el presupuesto inicial da exactamente el estado actual"]);
    var diario = hojaDiario(p0, operaciones, resultadosPorPaso(p0, estado, inicio), cab), control = hojaControl(p0, estado, diario, contexto);
    var modelos = [diario, hojaDetalle(p0, operaciones, cab), control];
    var errores = integridad.map(function (k) { return "Diario no íntegro en " + k; })
      .concat(Informes.descuadres(control).map(function (x) { return "Control descuadrado: " + x; }), Informes.evaluarLibro(modelos));
    return { modelos: modelos, ambito: operaciones.length + "_operaciones", errores: errores };
  }

  return { TIPOS: TIPOS, describirOperacion: describirOperacion, libroDiario: libroDiario, textoAmbito: textoAmbito };
});
