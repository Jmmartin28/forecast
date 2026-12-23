/* tabla_fc.js — Tabla de la hoja Forecast: columnas según la vista (meses plegables, criterios,
   comparaciones y presupuesto del año siguiente) y pintado. La edición la lleva celdas.js.

   vista = { unHotel, estado, anio, ant, criterios, sig, ceros,
             plegados: {fc, sig: true}, abiertos: {mes: true}, desplegados: {grupo: true} } */
(function () {
  "use strict";

  var A = window.FCApp, Hoja = window.FCHoja, Forecast = window.FCForecast, Estado = window.FCEstado, Prevision = window.FCPrevision, MESES = window.FCInformes.MESES;
  var nodo = A.nodo, TODO = Estado.MESES;

  /* ---------------- Columnas ---------------- */

  /** Los doce meses y su total; plegados, solo el total. */
  function columnasMeses(v, cerrados) {
    var banda = { id: "fc", texto: "Forecast " + v.anio, plegado: !!v.plegados.fc, accion: "meses", clase: "b-fc" }, cols = [];
    if (!banda.plegado) TODO.forEach(function (m) {
      var mm = [m], n = cerrados[m] || 0;
      cols.push({ id: "fc" + m, tipo: "importe", esc: "fc", meses: mm, real: n > 0, titulo: MESES[m - 1] + " " + String(v.anio).slice(2), banda: banda, mes: m, abierto: !!v.abiertos[m],
        nota: n ? "Mes cerrado: real" + (v.unHotel ? "" : " de " + n + " de " + v.nHoteles + " sociedades") : "Previsión" });
      if (v.abiertos[m]) {
        cols.push({ id: "p0" + m, tipo: "importe", esc: "p0", meses: mm, titulo: "Ppto", banda: banda, clase: "sec" });
        cols.push({ id: "di" + m, tipo: "dif", a: "fc", b: "p0", meses: mm, titulo: "Dif.", banda: banda, clase: "sec" });
        cols.push({ id: "an" + m, tipo: "importe", esc: "ant", meses: mm, titulo: String(v.ant), banda: banda, clase: "sec" });
      }
    });
    return cols.concat({ id: "fcA", tipo: "importe", esc: "fc", meses: TODO, titulo: "FC " + v.anio, banda: banda, clase: "anio", total: true });
  }

  /** Columnas de criterio: las del forecast ("criterio") o las del año siguiente ("criterioSig"). */
  function columnasCriterios(tipo, banda) {
    return [["fijo", "Fijo €/mes"], ["ratio", "€/hab. ocup."], ["pct", "% ventas"], ["formula", "Fórmula"], ["incr", "Increm. %"]]
      .map(function (c) { return { id: tipo + ":" + c[0], campo: c[0], tipo: tipo, titulo: c[1], banda: banda }; });
  }

  /** Importe de otro escenario con la diferencia y el % del forecast frente a él. */
  function columnasReferencia(v, esc, texto, titulo, dif) {
    var banda = { id: "ref" + esc, texto: texto, clase: "b-" + esc };
    return [{ id: esc + "A", tipo: "importe", esc: esc, meses: TODO, titulo: titulo, banda: banda },
      { id: esc + "D", tipo: "dif", a: "fc", b: esc, meses: TODO, titulo: dif, banda: banda },
      { id: esc + "P", tipo: "pct", a: "fc", b: esc, meses: TODO, titulo: "%", banda: banda }];
  }

  function columnasSiguiente(v) {
    var sig = v.anio + 1, banda = { id: "sig", texto: "Presupuesto " + sig, plegado: !!v.plegados.sig, accion: "meses", clase: "b-sig" }, cols = [];
    var dif = { id: "sigD", texto: "Frente a FC " + v.anio, clase: "b-sig" }, crit = { id: "sigC", texto: "Criterios " + sig, clase: "b-crit" };
    if (!banda.plegado) TODO.forEach(function (m) { cols.push({ id: "sg" + m, tipo: "importe", esc: "sig", meses: [m], titulo: MESES[m - 1] + " " + String(sig).slice(2), banda: banda }); });
    return cols.concat([
      { id: "sgA", tipo: "importe", esc: "sig", meses: TODO, titulo: "Ppto " + sig, banda: banda, clase: "anio" },
      { id: "sgD", tipo: "dif", a: "sig", b: "fc", meses: TODO, titulo: sig + " − FC", banda: dif },
      { id: "sgP", tipo: "pct", a: "sig", b: "fc", meses: TODO, titulo: "%", banda: dif },
      { id: "palanca", tipo: "palanca", titulo: "Palanca %", banda: crit }], v.unHotel ? columnasCriterios("criterioSig", crit) : []);
  }

  function columnas(v, cerrados) {
    var cols = [{ id: "concepto", tipo: "concepto", titulo: "Concepto", banda: { id: "c", texto: "" } }].concat(columnasMeses(v, cerrados));
    if (v.criterios && v.unHotel) cols = cols.concat(columnasCriterios("criterio", { id: "cr", texto: "Criterios " + v.anio, clase: "b-crit" }));
    cols = cols.concat(columnasReferencia(v, "p0", "Presupuesto " + v.anio, "Ppto " + v.anio, "FC − Ppto"),
      columnasReferencia(v, "ant", "Año " + v.ant, v.ant + " est.", "FC − " + v.ant));
    if (v.sig) cols = cols.concat(columnasSiguiente(v));
    cols.forEach(function (c, i) { if (i > 1 && c.banda !== cols[i - 1].banda) c.clase = (c.clase ? c.clase + " " : "") + "ini"; });   // separa los grupos
    return cols;
  }

  /* ---------------- Celdas ---------------- */

  function valor(d, fila, col) {
    var leer = function (esc) { return Hoja.importe(d.series[esc], fila.id, col.meses); };
    if (col.tipo === "importe") return leer(col.esc);
    var a = leer(col.a), b = leer(col.b);
    if (a === null || b === null || (col.tipo === "pct" && fila.formato === "pct")) return null;   // un % se compara en puntos
    return col.tipo === "dif" ? a - b : (b ? (a - b) / Math.abs(b) : null);
  }

  /** Clave de palanca de una fila (null = no admite). */
  function clavePalanca(fila) {
    if (fila.id === "s:pocu") return "ocu";
    if (fila.id === "s:adr") return "adr";
    if (fila.id === "t:gas") return "gastos";
    return (fila.tipo === "detalle" || fila.tipo === "grupo") && !fila.alojamiento ? fila.id : null;
  }

  function textoPct(x) { return A.FMT.pct1.format(x * 100); }

  function celdaPalanca(td, d, v, fila) {
    var clave = clavePalanca(fila), ambito = v.unHotel ? d.hoteles[0] : Prevision.TODAS;
    var propia = clave && Estado.leer(v.estado, ["criterios", "prevision", ambito, "pct", clave]), general = clave && Estado.leer(v.estado, ["criterios", "prevision", Prevision.TODAS, "pct", clave]);
    if (clave) td.dataset.editable = "1";
    if (propia) { td.textContent = textoPct(propia.v); td.className += " o-manual"; td.title = "Palanca puesta aquí. Vacía la celda para quitarla."; }
    else if (general) { td.textContent = textoPct(general.v); td.className += " o-criterio"; td.title = "Palanca general de todas las sociedades"; }
    else {
      var a = Hoja.importe(d.series.sig, fila.id, TODO), b = Hoja.importe(d.series.fc, fila.id, TODO);
      td.textContent = a !== null && b ? textoPct((a - b) / Math.abs(b)) : ""; td.className += " auto"; td.title = clave ? "Resultado automático. Teclea un % para fijarlo." : "Variación resultante";
    }
    td.dataset.texto = propia ? textoPct(propia.v) : "";
  }

  function textoCriterio(td, col, x) {
    td.textContent = td.dataset.texto = x === null || x === "" ? "" : col.campo === "formula" ? x : A.FMT.importe3.format(x);
    if (col.campo === "formula") td.className += " formula";
  }

  /** Criterio del año siguiente: el propio en amarillo; el automático, en cursiva. */
  function celdaCriterioSig(td, d, v, fila, col) {
    if (fila.tipo === "grupo" && col.campo === "incr") {
      var inc = d.criteriosSig.incrementos[fila.bloque];
      if (!inc) return;
      td.dataset.editable = "1"; td.textContent = inc.v === null ? "" : textoPct(inc.v); td.dataset.texto = inc.propio ? td.textContent : "";
      td.className += inc.propio ? " o-manual" : inc.general ? " o-criterio" : " auto";
      td.title = "Incremento sobre el FC " + v.anio + " de las líneas del bloque sin criterio" + (inc.propio ? ". Vacía la celda para quitarlo." : "");
      return;
    }
    if (fila.tipo !== "detalle" || col.campo === "incr") return;
    var c = d.criteriosSig.lineas[fila.nodo];
    if (!c.editable) { if (col.campo === "fijo") { td.textContent = c.nota; td.className += " auto"; } return; }
    td.dataset.editable = "1"; textoCriterio(td, col, c.vigente[col.campo]);
    td.className += c.propio ? " o-manual" : " auto";
    td.title = c.propio ? "Criterio propio de " + (v.anio + 1) + ". Vacía sus valores para volver al automático." : c.nota;
  }

  function celdaCriterio(td, d, v, fila, col) {
    if (fila.tipo === "grupo" && col.campo === "incr") {
      if (!d.incrementos[fila.bloque]) return;
      var inc = d.incrementos[fila.bloque];
      td.textContent = td.dataset.texto = textoPct(inc.v); td.dataset.editable = "1"; td.title = "Incremento sobre " + v.ant + " de las líneas sin criterio propio";
      if (inc.modificado) td.className += " o-criterio";
      return;
    }
    if (fila.tipo !== "detalle" || col.campo === "incr") return;
    var c = d.criterios[fila.nodo], x = c.vigente[col.campo];
    if (c.fuente) { if (col.campo === "fijo") { td.textContent = c.fuente === "aloj" ? "Ocupación × ADR" : "Personal"; td.className += " auto"; } return; }
    td.dataset.editable = "1";
    textoCriterio(td, col, x);
    if (c.modificado) td.className += " o-criterio";
    var p = c.p0[col.campo]; td.title = "En el presupuesto: " + (p === null || p === "" ? "sin " + (col.campo === "formula" ? "fórmula" : "valor") : p);
  }

  var NOMBRES = { cierre: "Real del mes cerrado", avance: "Real de avance", manual: "Importe tecleado", calculado: "Calculado con sus criterios" };

  /** Color de origen, posibilidad de editar y detalle de un importe del forecast o del año siguiente. */
  function celdaImporte(td, d, v, fila, col, x) {
    var unMes = col.meses.length === 1, m = col.meses[0], h = d.hoteles[0], pie = "";
    if (col.esc === "fc" && !col.total) {
      var abierto = !col.real, conLineas = fila.tipo === "detalle" || fila.tipo === "grupo";
      if (abierto && (conLineas || (fila.concepto && v.unHotel))) td.dataset.editable = "1";
      if (v.unHotel && unMes && fila.nodo) {
        var ve = Forecast.valorEfectivo(d.fc, h, fila.nodo, m);
        td.className += ve.origen !== "calculado" ? " o-" + ve.origen : ve.criterioModificado ? " o-criterio" : ""; pie = " · " + NOMBRES[ve.origen] + (ve.op ? " (" + ve.op + ")" : "");
      } else if (col.real) td.className += " real";
    } else if (col.esc === "sig" && unMes && v.unHotel && (fila.nodo || fila.concepto)) {
      td.dataset.editable = "1";
      if (Estado.leer(v.estado, ["criterios", "prevision", h, "manual", fila.nodo || fila.concepto, String(m)])) { td.className += " o-manual"; pie = " · " + NOMBRES.manual; }
    }
    if (x !== null) td.title = (fila.formato === "pct" ? textoPct(x) + " %" : A.FMT.importe2.format(x)) + pie;
    td.dataset.texto = x === null ? "" : fila.formato === "pct" ? textoPct(x) : A.FMT.importe2.format(x);
  }

  function celda(d, v, fila, col) {
    var td = nodo("td", "num" + (col.clase ? " " + col.clase : ""));
    td.dataset.c = col.id;
    if (col.tipo === "palanca") celdaPalanca(td, d, v, fila);
    else if (col.tipo === "criterio") celdaCriterio(td, d, v, fila, col);
    else if (col.tipo === "criterioSig") celdaCriterioSig(td, d, v, fila, col);
    else {
      var x = valor(d, fila, col);
      td.textContent = A.formatear(x, col.tipo === "pct" ? "pct" : fila.formato || "importe");
      if (typeof x === "number" && x < -0.0005) td.className += " neg";
      if (col.tipo === "importe") celdaImporte(td, d, v, fila, col, x);
    }
    if (td.dataset.editable) { td.tabIndex = -1; td.className += " editable"; }
    return td;
  }

  function conDatos(d, v, fila) {
    return ["fc", "p0", "ant"].concat(v.sig ? ["sig"] : []).some(function (e) { return d.series[e][fila.id] && d.series[e][fila.id].some(function (x) { return Math.abs(x) >= 0.005; }); });
  }

  function filaTabla(d, v, fila, cols) {
    var tr = nodo("tr", fila.tipo); tr.dataset.f = fila.id;
    cols.forEach(function (col) {
      if (col.tipo !== "concepto") { tr.appendChild(celda(d, v, fila, col)); return; }
      var td = nodo("td", "lbl n" + fila.nivel);
      if (fila.tipo === "grupo") {
        var b = nodo("button", "plegador", (v.desplegados[fila.id] ? "▾ " : "▸ ") + fila.etiqueta);
        b.dataset.accion = "grupo"; b.dataset.id = fila.id; b.setAttribute("aria-expanded", String(!!v.desplegados[fila.id])); td.appendChild(b);
      } else td.appendChild(nodo("span", "", fila.etiqueta));
      if (fila.nodo && d.cambiadas[fila.nodo]) {
        var r = nodo("button", "restaurar", "↺"); r.title = "Volver al presupuesto inicial en esta línea"; r.setAttribute("aria-label", r.title + ": " + fila.etiqueta);
        r.dataset.accion = "restaurar"; r.dataset.id = fila.nodo; td.appendChild(r);
      }
      tr.appendChild(td);
    });
    return tr;
  }

  function cabecera(cols) {
    var th = nodo("thead"), tb = nodo("tr", "bandas"), tc = nodo("tr", "titulos"), ultima = null, celdaBanda = null, ancho = 0;
    cols.forEach(function (c) {
      if (ultima !== c.banda) {
        celdaBanda = nodo("th", (c.tipo === "concepto" ? "lbl " : "") + (c.banda.clase || "")); ancho = 0; ultima = c.banda;
        if (c.banda.accion) {
          var b = nodo("button", "plegador", (c.banda.plegado ? "▸ " : "▾ ") + c.banda.texto); b.dataset.accion = c.banda.accion; b.dataset.id = c.banda.id;
          b.title = c.banda.plegado ? "Desplegar los meses" : "Plegar los meses"; celdaBanda.appendChild(b);
        } else celdaBanda.textContent = c.banda.texto;
        tb.appendChild(celdaBanda);
      }
      ancho += 1; celdaBanda.colSpan = ancho;
      var t = nodo("th", (c.tipo === "concepto" ? "lbl " : "") + (c.clase || "")); t.scope = "col";
      if (c.mes) {
        var bm = nodo("button", "plegador", (c.abierto ? "▾ " : "▸ ") + c.titulo); bm.dataset.accion = "mes"; bm.dataset.id = String(c.mes); bm.title = c.nota + ". Pulsa para ver presupuesto, diferencia y año anterior"; if (c.real) t.className += " cerrado"; t.appendChild(bm);
      } else t.textContent = c.titulo;
      tc.appendChild(t);
    });
    th.appendChild(tb); th.appendChild(tc);
    return th;
  }

  /** Pinta la tabla conservando el desplazamiento; devuelve sus columnas y filas por id. */
  function pintar(cont, d, v) {
    v.nHoteles = d.hoteles.length;
    var cols = columnas(v, Hoja.mesesCerrados(v.estado, d.hoteles)), marco = cont.parentElement, x = marco.scrollLeft, y = marco.scrollTop;
    var t = nodo("table", "hoja"), tb = nodo("tbody"), filas = {}, porId = {};
    d.filas.forEach(function (f) {
      filas[f.id] = f;
      if (f.tipo === "detalle" && (!v.desplegados[f.grupo] || (!v.ceros && !conDatos(d, v, f)))) return;
      if (f.tipo === "grupo" && !v.ceros && !conDatos(d, v, f)) return;
      tb.appendChild(filaTabla(d, v, f, cols));
    });
    cols.forEach(function (c) { porId[c.id] = c; });
    t.appendChild(cabecera(cols)); t.appendChild(tb); cont.replaceChildren(t);
    marco.scrollLeft = x; marco.scrollTop = y;
    return { filas: filas, columnas: porId };
  }

  /* ---------------- Desplazamiento ---------------- */

  /** Desplaza la tabla lo justo para que se vea entero un grupo de columnas. */
  function mostrarBanda(cont, clase) {
    var th = cont.querySelector(".bandas ." + clase);
    if (th) th.scrollIntoView({ block: "nearest", inline: "end" });
  }

  window.FCTabla = { pintar: pintar, clavePalanca: clavePalanca, mostrarBanda: mostrarBanda };
})();
