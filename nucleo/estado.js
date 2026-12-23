/* estado.js — Estado del forecast vivo, ámbitos y aplicación de operaciones al diario.

   El estado NO contiene importes del presupuesto: solo lo que se ha apilado sobre el P0.

   estado = {
     formato, formatoVersion, p0: {versionId, sha256Version}, siguienteOp,
     capas:     { cierre|avance|manual: { hotel: { concepto: { mes: HOJA } } } },
     meses:     { hotel: { mes: HOJA(v="cerrado"|"reabierto") } },   (sin hoja = abierto)
     criterios: { medidas:     { hotel: { nodo: HOJA(v={fijo,ratio,pct,formula,manual}) } },
                  incrementos: { hotel: { bloque: HOJA(v=fracción) } },
                  alojamiento: { hotel: HOJA(v={ocu:[12], adr:[12], disp?:[12]}) },
                  prevision:   { ámbito: {pct, manual, medidas} } },   (año siguiente: ver prevision.js)
     plantilla: { hotel: { puesto: { mes: HOJA(v=empleados reales) } } },   (solo informativa: ver plantilla.js)
     diario: [operación]
   }
   HOJA = { v: valor, op: id de la operación que la creó }.
   concepto = id de nodo USALI, o "ocu" (habitaciones ocupadas, driver de ocupación).
   mes = 1..12.

   Toda modificación es una OPERACIÓN: una lista de cambios {ruta, antes, despues} sobre esas
   hojas. Aplicar y deshacer usan la misma función, de modo que deshacer devuelve cada hoja
   exactamente a su valor anterior (incluido quién la creó). El estado nunca se modifica en
   sitio: cada operación devuelve un estado nuevo.

   Funciona en el navegador (window.FCEstado) y en Node (module.exports). */
(function (raiz, fabrica) {
  "use strict";
  if (typeof module === "object" && module.exports) module.exports = fabrica(require("./motor.js"));
  else raiz.FCEstado = fabrica(raiz.FCMotor);
})(typeof self !== "undefined" ? self : this, function (Motor) {
  "use strict";

  var FORMATO = "SHG_FORECAST_ESTADO";
  var CAPAS = ["cierre", "avance", "manual"];     // de mayor a menor prioridad
  var OCUPACION = Motor.OCUPACION;
  var MESES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

  function ErrorOperacion(mensaje, detalle) {
    var e = new Error(mensaje); e.name = "ErrorOperacion"; if (detalle) e.detalle = detalle; return e;
  }
  var clonar = function (x) { return x === undefined ? undefined : JSON.parse(JSON.stringify(x)); };
  var iguales = function (a, b) { return JSON.stringify(a === undefined ? null : a) === JSON.stringify(b === undefined ? null : b); };

  /** Estado vacío ligado a un P0: el forecast inicial es exactamente el presupuesto. */
  function crearEstado(p0) {
    if (!p0 || p0.formato !== "SHG_FORECAST_P0") throw ErrorOperacion("El estado debe crearse a partir de un P0 válido");
    return {
      formato: FORMATO, formatoVersion: 1,
      p0: { versionId: p0.origen.versionId, sha256Version: p0.origen.sha256Version },
      siguienteOp: 1,
      capas: { cierre: {}, avance: {}, manual: {} }, meses: {},
      criterios: { medidas: {}, incrementos: {}, alojamiento: {}, prevision: {} },
      plantilla: {}, diario: []
    };
  }

  /** Comprueba que el estado corresponde a ese P0 (no mezclar forecasts de versiones distintas). */
  function validarEstado(estado, p0) {
    if (!estado || estado.formato !== FORMATO) throw ErrorOperacion("No es un estado de forecast");
    if (estado.p0.sha256Version !== p0.origen.sha256Version) {
      throw ErrorOperacion("El estado pertenece a otro presupuesto inicial (" + estado.p0.versionId + ")");
    }
  }

  // --- Rutas -----------------------------------------------------------------------------
  /** Lee la hoja de una ruta ["capas","manual","23","35","3"] (undefined si no existe). */
  function leer(estado, ruta) {
    var nodo = estado;
    for (var i = 0; i < ruta.length; i++) {
      if (nodo === null || typeof nodo !== "object" || !(ruta[i] in nodo)) return undefined;
      nodo = nodo[ruta[i]];
    }
    return nodo;
  }

  /** Escribe (o borra, si hoja es null) y poda los objetos que queden vacíos. */
  function escribir(estado, ruta, hoja) {
    var padres = [estado];
    for (var i = 0; i < ruta.length - 1; i++) {
      var actual = padres[i];
      if (!actual[ruta[i]]) { if (hoja === null) return; actual[ruta[i]] = {}; }
      padres.push(actual[ruta[i]]);
    }
    var ultimo = ruta[ruta.length - 1];
    if (hoja === null) delete padres[padres.length - 1][ultimo];
    else padres[padres.length - 1][ultimo] = hoja;
    // Las ramas raíz (meses, plantilla, capas.x, criterios.x) se conservan aunque queden vacías.
    var raiz = ruta[0] === "meses" || ruta[0] === "plantilla" ? 1 : 2;
    for (var j = padres.length - 1; j > raiz; j--) {
      if (Object.keys(padres[j]).length) break;
      delete padres[j - 1][ruta[j - 1]];
    }
  }

  // --- Índice del P0 y ámbitos -------------------------------------------------------------
  /** Para cada hotel: nodo → {bloque, clave de criterio, fuente de página}. */
  function indice(p0) {
    if (p0._indice) return p0._indice;
    var idx = {};
    Object.keys(p0.base.porHotel).forEach(function (h) {
      idx[h] = {};
      p0.base.porHotel[h].grupos.forEach(function (g) {
        g.detalle.forEach(function (d) {
          idx[h][String(d.nodo)] = { bloque: g.catClave, clave: Motor.claveMedida(g, d), fuente: Motor.fuentePagina(g, d), nombre: d.nombre };
        });
      });
    });
    Object.defineProperty(p0, "_indice", { value: idx, enumerable: false });   // caché, no se serializa
    return idx;
  }

  /** Hoteles del perímetro del P0 (como texto). */
  function hotelesP0(p0) { return p0.criterios.hoteles.map(String); }

  /**
   * Resuelve un ámbito {hoteles?, bloques?, nodos?, meses?} (vacío = todo) y lo valida.
   * @returns {{hoteles: string[], meses: number[], conceptos: function(string): string[], completo: Object}}
   */
  function resolverAmbito(p0, ambito) {
    var a = ambito || {}, idx = indice(p0), todos = hotelesP0(p0);
    var hoteles = a.hoteles ? a.hoteles.map(String) : todos;
    hoteles.forEach(function (h) { if (todos.indexOf(h) === -1) throw ErrorOperacion("El hotel " + h + " no está en el forecast"); });
    var meses = a.meses ? a.meses.slice() : MESES.slice();
    meses.forEach(function (m) { if (MESES.indexOf(m) === -1) throw ErrorOperacion("Mes no válido: " + m); });
    var bloques = a.bloques || null, nodos = a.nodos ? a.nodos.map(String) : null;
    if (bloques) validarBloques(p0, bloques);
    if (nodos) hoteles.forEach(function (h) {
      nodos.forEach(function (n) { if (n !== OCUPACION && !idx[h][n]) throw ErrorOperacion("El nodo " + n + " no existe en el hotel " + h); });
    });
    var conceptos = function (h) {
      return Object.keys(idx[h]).concat([OCUPACION]).filter(function (n) {
        if (nodos) return nodos.indexOf(n) !== -1;
        if (bloques) return bloques.indexOf(n === OCUPACION ? "alojamiento" : idx[h][n].bloque) !== -1;
        return true;
      });
    };
    return { hoteles: hoteles, meses: meses, conceptos: conceptos, bloques: bloques, nodos: nodos };
  }

  /** Comprueba que los bloques existen (las 18 categorías de presupuestos). */
  function validarBloques(p0, bloques) {
    var validos = {};
    Object.keys(indice(p0)).forEach(function (h) { Object.keys(indice(p0)[h]).forEach(function (n) { validos[indice(p0)[h][n].bloque] = 1; }); });
    bloques.forEach(function (b) { if (!validos[b]) throw ErrorOperacion("Bloque no válido: " + b); });
  }

  /**
   * Estado de un mes de un hotel:
   * - "abierto": avance > manual > cálculo.
   * - "cerrado": solo el real del cierre (línea sin dato = 0); no admite cambios.
   * - "reabierto": sigue mostrando SOLO real (el del cierre) hasta que se carguen reales
   *   nuevos, que lo sustituyen; no admite ajustes manuales.
   */
  function estadoMes(estado, hotel, mes) {
    var hoja = leer(estado, ["meses", String(hotel), String(mes)]);
    return hoja ? hoja.v : "abierto";
  }
  /** ¿Está cerrado (y no reabierto) ese mes de ese hotel? */
  function cerrado(estado, hotel, mes) { return estadoMes(estado, hotel, mes) === "cerrado"; }
  /** ¿Muestra ese mes solo datos reales (cerrado o reabierto)? */
  function soloReal(estado, hotel, mes) { return estadoMes(estado, hotel, mes) !== "abierto"; }

  /** Meses que enseñan real: {mes: nº de hoteles que lo tienen cerrado}; sin entrada = previsión. */
  function mesesCerrados(estado, hoteles) {
    var res = {};
    MESES.forEach(function (m) {
      var n = hoteles.filter(function (h) { return soloReal(estado, h, m); }).length;
      if (n) res[m] = n;
    });
    return res;
  }

  // --- Operaciones -------------------------------------------------------------------------
  /**
   * Aplica un borrador de operación y lo registra en el diario.
   * @param {Object} estado Estado actual (no se modifica).
   * @param {{tipo: string, comentario?: string, ambito?: Object, avisos?: string[],
   *          cambios: Array<{ruta: string[], v?: *, hoja?: Object|null}>}} borrador
   *   Cada cambio da el nuevo valor `v` (null = quitar) o la hoja completa a restaurar.
   * @param {{usuario: string, via: string, fecha: string}} contexto Quién, por dónde y cuándo.
   * @returns {{estado: Object, operacion: Object}} Estado nuevo y operación registrada.
   */
  function aplicar(estado, borrador, contexto) {
    if (!contexto || !contexto.usuario || !contexto.fecha) throw ErrorOperacion("Falta el usuario o la fecha de la operación");
    var nuevo = clonar(estado);
    var id = "OP-" + String(nuevo.siguienteOp).padStart(6, "0");
    var cambios = [];
    borrador.cambios.forEach(function (c) {
      var antes = leer(nuevo, c.ruta);
      var despues = c.hoja !== undefined ? clonar(c.hoja) : (c.v === null || c.v === undefined ? null : { v: clonar(c.v), op: id });
      if (iguales(antes, despues) || (antes === undefined && despues === null)) return;
      if (antes !== undefined && despues !== null && iguales(antes.v, despues.v) && c.hoja === undefined) return;   // mismo valor: no se reescribe
      escribir(nuevo, c.ruta, despues);
      // El diario guarda COPIAS: nada que se haga luego sobre el estado altera el registro.
      cambios.push({ ruta: c.ruta.slice(), antes: antes === undefined ? null : clonar(antes), despues: clonar(despues) });
    });
    if (!cambios.length) throw ErrorOperacion("La operación no cambia nada");
    var operacion = {
      id: id, fecha: contexto.fecha, usuario: contexto.usuario, via: contexto.via || "web",
      tipo: borrador.tipo, comentario: borrador.comentario || "", ambito: borrador.ambito || null,
      avisos: borrador.avisos || [], origen: borrador.origen || null, deshaceA: borrador.deshaceA || null,
      estado: "aplicada", deshechaPor: null, cambios: cambios
    };
    nuevo.siguienteOp++;
    nuevo.diario.push(operacion);
    return { estado: nuevo, operacion: operacion };
  }

  /**
   * Operaciones aplicadas posteriores a `op` que han vuelto a tocar alguna de sus rutas.
   * No cuentan las que ya se anularon entre sí (una operación posterior y su inversa).
   */
  function dependientes(estado, op) {
    var rutas = {};
    op.cambios.forEach(function (c) { rutas[c.ruta.join("|")] = 1; });
    var pos = estado.diario.indexOf(op);
    var posterior = function (id) { return estado.diario.findIndex(function (o) { return o.id === id; }) > pos; };
    return estado.diario.slice(pos + 1).filter(function (o) {
      if (o.estado !== "aplicada" || (o.deshaceA && posterior(o.deshaceA))) return false;
      return o.cambios.some(function (c) { return rutas[c.ruta.join("|")]; });
    });
  }

  /**
   * Deshace una operación: crea la operación inversa (el diario nunca se borra).
   * Si operaciones posteriores tocaron lo mismo, se rechaza salvo `enBloque`, que deshace
   * primero esas (de la más reciente a la más antigua).
   * @returns {{estado: Object, operaciones: Object[]}} Estado nuevo y operaciones inversas creadas.
   */
  function deshacer(estado, idOp, contexto, opciones) {
    var op = estado.diario.find(function (o) { return o.id === idOp; });
    if (!op) throw ErrorOperacion("No existe la operación " + idOp);
    if (op.estado !== "aplicada") throw ErrorOperacion("La operación " + idOp + " ya está deshecha");
    if (op.deshaceA) throw ErrorOperacion("Una operación de deshacer no se deshace: repite la operación " + op.deshaceA + " si la necesitas");
    var deps = dependientes(estado, op);
    if (deps.length && !(opciones && opciones.enBloque)) {
      throw ErrorOperacion("Hay operaciones posteriores que dependen de " + idOp + ": " +
        deps.map(function (d) { return d.id; }).join(", ") + ". Deshazlas antes o deshaz en bloque.", { dependientes: deps.map(function (d) { return d.id; }) });
    }
    var actual = estado, creadas = [];
    deps.slice().reverse().forEach(function (d) {
      var r = deshacer(actual, d.id, contexto, opciones); actual = r.estado; creadas = creadas.concat(r.operaciones);
    });
    op.cambios.forEach(function (c) {   // control de integridad: nada ha tocado lo que se revierte
      if (!iguales(leer(actual, c.ruta), c.despues)) throw ErrorOperacion("El estado no coincide con lo que dejó " + idOp + " en " + c.ruta.join("/"));
    });
    var r = aplicar(actual, {
      tipo: "deshacer", deshaceA: idOp, comentario: "Deshace " + idOp + " (" + op.tipo + ")" + (contexto.comentario ? ": " + contexto.comentario : ""),
      ambito: op.ambito, cambios: op.cambios.map(function (c) { return { ruta: c.ruta, hoja: c.antes }; })
    }, contexto);
    var original = r.estado.diario.find(function (o) { return o.id === idOp; });
    original.estado = "deshecha"; original.deshechaPor = r.operacion.id;
    return { estado: r.estado, operaciones: creadas.concat([r.operacion]) };
  }

  // --- Hojas, reconstrucción y auditoría del diario ----------------------------------------
  var RAMAS = [["capas"], ["meses"], ["criterios"], ["plantilla"]];

  /** Todas las hojas del estado como {clave de ruta: {ruta, hoja}} (capas, meses y criterios). */
  function hojas(estado) {
    var res = {};
    var recorrer = function (nodo, ruta) {
      if (nodo && typeof nodo === "object" && Object.prototype.hasOwnProperty.call(nodo, "op") && Object.prototype.hasOwnProperty.call(nodo, "v")) {
        res[ruta.join("|")] = { ruta: ruta, hoja: nodo }; return;
      }
      if (nodo && typeof nodo === "object") Object.keys(nodo).forEach(function (k) { recorrer(nodo[k], ruta.concat([k])); });
    };
    RAMAS.forEach(function (r) { recorrer(estado[r[0]], r); });
    return res;
  }

  /**
   * Estado tras las `n` primeras operaciones del diario, rehecho desde cero con los cambios
   * registrados (el diario de la copia lleva esas n operaciones tal como estaban).
   * @param {Object} estado Estado con su diario.
   * @param {number} n Operaciones a reproducir (0..diario.length).
   */
  function reconstruir(estado, n) {
    if (!(n >= 0 && n <= estado.diario.length)) throw ErrorOperacion("Número de operaciones no válido: " + n);
    var nuevo = { formato: estado.formato, formatoVersion: estado.formatoVersion, p0: clonar(estado.p0), siguienteOp: 1,
      capas: { cierre: {}, avance: {}, manual: {} }, meses: {}, criterios: { medidas: {}, incrementos: {}, alojamiento: {}, prevision: {} }, plantilla: {}, diario: [] };
    estado.diario.slice(0, n).forEach(function (op) {
      op.cambios.forEach(function (c) { escribir(nuevo, c.ruta, c.despues === null ? null : clonar(c.despues)); });
      nuevo.diario.push(clonar(op));
      nuevo.siguienteOp = Number(op.id.slice(3)) + 1;
    });
    return nuevo;
  }

  /**
   * Auditoría: el estado debe ser exactamente lo que resulta de reproducir su diario.
   * @returns {string[]} Rutas que no coinciden (vacío = diario íntegro).
   */
  function verificarDiario(estado) {
    var real = hojas(estado), rehecho = hojas(reconstruir(estado, estado.diario.length)), errores = [];
    Object.keys(real).concat(Object.keys(rehecho)).forEach(function (k) {
      if (errores.indexOf(k) === -1 && !iguales(real[k] && real[k].hoja, rehecho[k] && rehecho[k].hoja)) errores.push(k);
    });
    return errores;
  }

  return {
    FORMATO: FORMATO, CAPAS: CAPAS, MESES: MESES, OCUPACION: OCUPACION, ErrorOperacion: ErrorOperacion,
    crearEstado: crearEstado, validarEstado: validarEstado, leer: leer, indice: indice,
    resolverAmbito: resolverAmbito, estadoMes: estadoMes, cerrado: cerrado, soloReal: soloReal, mesesCerrados: mesesCerrados, aplicar: aplicar, deshacer: deshacer,
    dependientes: dependientes, clonar: clonar, hojas: hojas, reconstruir: reconstruir, verificarDiario: verificarDiario
  };
});
