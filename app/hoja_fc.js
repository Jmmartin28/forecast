/* hoja_fc.js — Pantalla Forecast: hoja de trabajo por sociedad (o suma de las elegidas en
   Inicio) con sus criterios, meses y líneas plegables y, a continuación, el presupuesto del año
   siguiente con palancas. Cada edición se aplica al momento, dice su efecto y se puede deshacer.
   El Excel sale del mismo núcleo, con la hoja Control que impide descargar un libro sin cuadrar. */
(function () {
  "use strict";

  var A = window.FCApp, Pagina = window.FCPagina, Estado = window.FCEstado, Op = window.FCOperaciones, Hoja = window.FCHoja;
  var Prevision = window.FCPrevision, Informes = window.FCInformes, Tabla = window.FCTabla, Celdas = window.FCCeldas, Edicion = window.FCEdicion, Motor = window.FCMotor;
  var $ = A.$, protegido = A.protegido, TODOS = Pagina.TODOS;
  var pagina = null, sesion = null, datos = null, pintada = null;
  var v = { unHotel: true, criterios: false, sig: false, ceros: false, plegados: { sig: true }, abiertos: {}, desplegados: {} };

  /* ---------------- Datos y pintado ---------------- */

  /** Criterios, incrementos y líneas cambiadas de un hotel (solo se enseñan de uno en uno). */
  function completar(d) {
    var h = d.hoteles[0], est = sesion.estado, idx = Estado.indice(sesion.p0)[h];
    d.unHotel = v.unHotel; d.criterios = {}; d.incrementos = {}; d.cambiadas = {};
    if (!v.unHotel) return d;
    d.criteriosSig = Prevision.criteriosHotel(sesion.p0, est, d.fc, h);
    Object.keys(idx).forEach(function (n) {
      var c = d.criterios[n] = Hoja.criterio(sesion.p0, est, d.fc, h, n), manuales = Estado.leer(est, ["capas", "manual", h, n]) || {};
      if (c.modificado || Object.keys(manuales).some(function (m) { return !Estado.soloReal(est, h, +m); })) d.cambiadas[n] = true;
      if (!c.fuente && !c.conMetodo) d.incrementos[idx[n].bloque] = { v: Motor.incrementoFraccion(d.fc.criterios, idx[n].bloque, h), modificado: !!Estado.leer(est, ["criterios", "incrementos", h, idx[n].bloque]) };
    });
    return d;
  }

  function calcular() {
    v.unHotel = $("selHotel").value !== TODOS; v.estado = sesion.estado;
    datos = completar(Hoja.construir(sesion.p0, sesion.estado, pagina.hoteles()));
  }

  function alternar(id, activo) { $(id).setAttribute("aria-pressed", String(activo)); }

  function pintar() {
    pintada = Tabla.pintar($("tabla"), datos, v);
    alternar("bCriterios", v.criterios && v.unHotel); alternar("bSig", v.sig); alternar("bCeros", v.ceros);
    $("bCriterios").disabled = !v.unHotel; $("bCriterios").title = v.unHotel ? "Fijo, ratio, % y fórmula de cada línea" : "Elige una sociedad para ver sus criterios";
    $("bPlegar").textContent = Object.keys(v.desplegados).length ? "Plegar líneas" : "Desplegar líneas";
    $("palancas").hidden = !v.sig; $("bExcelSig").hidden = !v.sig;
    if (v.sig) pintarPalancas();
    $("ayuda").textContent = "Pulsa una celda y teclea: un importe, +5% o -3%. Enter aplica, vacío quita lo tecleado." + (v.unHotel ? "" : " Aquí el cambio se reparte entre las sociedades.");
  }

  function pintarPalancas() {
    var ambito = v.unHotel ? datos.hoteles[0] : TODOS;
    $("tPalancas").textContent = v.unHotel ? "Palancas " + (sesion.p0.anio + 1) + " de esta sociedad" : "Palancas " + (sesion.p0.anio + 1) + " de todas las sociedades";
    document.querySelectorAll("#palancas input").forEach(function (c) {
      var leer = function (a) { var x = Estado.leer(sesion.estado, ["criterios", "prevision", a, "pct", c.dataset.clave]); return x ? A.FMT.pct1.format(x.v * 100) : null; };
      c.value = leer(ambito) || ""; c.placeholder = v.unHotel && leer(TODOS) ? leer(TODOS) + " (general)" : "0,0";
    });
  }

  function pintarLeyenda() {
    [["o-cierre", "Real cerrado"], ["o-avance", "Real de avance"], ["o-manual", "Tecleado"], ["o-criterio", "Criterio cambiado"]].forEach(function (x) { $("leyenda").appendChild(A.nodo("span", x[0], x[1])); });
  }

  /* ---------------- Operaciones ---------------- */

  var ebitda = function (d, esc) { return Hoja.importe(d.series[esc], "m:ebitda", Estado.MESES); };

  /** Efecto del último cambio en el EBITDA de lo que se está viendo. */
  function efecto(antes) {
    return [["fc", sesion.p0.anio], ["sig", sesion.p0.anio + 1]].filter(function (x) { return x[0] === "fc" || v.sig; })
      .map(function (x) { return "EBITDA " + x[1] + ": " + A.conSigno(ebitda(datos, x[0]) - ebitda(antes, x[0])) + " €"; }).join(" · ");
  }

  /** Vuelve a calcular y pintar tras un cambio; devuelve su efecto. */
  function refrescar() { var antes = datos; calcular(); pintar(); return antes ? efecto(antes) : ""; }

  var nota = function () { return pagina.nota(); }, aplicar = function (b) { return pagina.aplicar(b); };

  function alEditar(idFila, idColumna, texto) {
    var fila = pintada.filas[idFila], col = pintada.columnas[idColumna];
    return aplicar(Edicion.borrador(sesion.p0, sesion.estado, datos, fila, col, texto, nota())).then(function () { Celdas.enfocar($("tabla"), idFila, idColumna); });
  }

  function alAccion(accion, id) {
    if (accion === "restaurar") return A.siConfirma("¿Seguro que quieres volver al presupuesto inicial en «" + pintada.filas["d:" + id].etiqueta + "»?\n\nSe perderán sus cambios en los meses abiertos.", "Volver al presupuesto", function () {
      return aplicar(Op.restaurarP0(sesion.p0, sesion.estado, { ambito: { hoteles: [datos.hoteles[0]], nodos: [id] }, comentario: nota() }));
    });
    var mapa = { grupo: v.desplegados, mes: v.abiertos, meses: v.plegados }[accion];
    if (mapa[id]) delete mapa[id]; else mapa[id] = true;
    pintar();
    return undefined;
  }

  function exportar(siguiente) {
    return pagina.excel(siguiente ? "Prevision" : "HojaFC", function (ctx) {
      return (siguiente ? Informes.libroPrevision : Informes.libroHojaFC)(sesion.p0, sesion.estado, pagina.hoteles(), ctx);
    });
  }

  /* ---------------- Arranque ---------------- */

  function conmutar2028() {
    v.sig = !v.sig;
    // Al enseñar el año siguiente se pliegan los meses del forecast para que quepa sin desplazarse.
    v.plegados = { sig: true, fc: v.sig };
    pintar();
  }

  function enlazar() {
    var clic = function (id, fn) { $(id).addEventListener("click", protegido(fn)); };
    clic("bCriterios", function () { v.criterios = !v.criterios; pintar(); if (v.criterios) Tabla.mostrarBanda($("tabla"), "b-crit"); });
    clic("bCeros", function () { v.ceros = !v.ceros; pintar(); });
    clic("bSig", conmutar2028);
    clic("bPlegar", function () {
      var hay = Object.keys(v.desplegados).length; v.desplegados = {};
      if (!hay) datos.filas.forEach(function (f) { if (f.tipo === "grupo") v.desplegados[f.id] = true; });
      pintar();
    });
    clic("bExcel", function () { return exportar(false); }); clic("bExcelSig", function () { return exportar(true); });
    clic("bVaciar", function () {
      return A.siConfirma("¿Quitar las palancas, los criterios y los importes tecleados del " + (sesion.p0.anio + 1) + (v.unHotel ? " de esta sociedad?" : " de TODAS las sociedades?"), "Vaciar", function () {
        return aplicar(Prevision.limpiarPrevision(sesion.p0, sesion.estado, { hotel: v.unHotel ? datos.hoteles[0] : TODOS, comentario: nota() }));
      });
    });
    document.querySelectorAll("#palancas input").forEach(function (c) {
      c.addEventListener("change", protegido(function () {
        return aplicar(Prevision.cambiarPalanca(sesion.p0, sesion.estado, { hotel: v.unHotel ? datos.hoteles[0] : TODOS, clave: c.dataset.clave, porcentaje: A.numero(c.value.trim()), comentario: nota() }));
      }));
    });
    Celdas.conectar($("tabla"), protegido(alAccion), protegido(alEditar));
  }

  Pagina.iniciar({ archivo: "hoja_fc.html", conHotel: true, refrescar: refrescar, abrir: function (pag) {
    pagina = pag; sesion = pag.sesion;
    v.anio = sesion.p0.anio; v.ant = sesion.p0.base.anioAct;
    $("bSig").textContent = String(v.anio + 1); $("bExcelSig").textContent = "Excel " + (v.anio + 1);
    pintarLeyenda(); enlazar();
  } });
})();
