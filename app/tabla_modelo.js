/* tabla_modelo.js — Pinta en pantalla un modelo de tabla del núcleo (el mismo que se escribe en el
   Excel): bandas de columnas, meses y líneas plegables, orden por columna y celdas editables.

   vista = { meses: true|false (se ven los meses), bandas: {n: true|false} (excepción de una banda),
             lineas: true|false (se ven las líneas), grupos: {fila: true|false} (excepción),
             orden: {col, sentido} | null, ordenable, ceros, cerrados: {mes: n}, unHotel }
   Las excepciones se vacían al usar el botón general. */
(function () {
  "use strict";

  var A = window.FCApp, nodo = A.nodo;

  /** Banda de cada columna: empieza donde cambia `bloque`; las siguientes sin bloque la continúan. */
  function bandas(cols) {
    var lista = [], actual = null;
    cols.forEach(function (c) {
      var texto = c.clave === "concepto" ? "" : c.bloque;
      if (!actual || c.clave === "concepto" || (texto && texto !== actual.texto)) { actual = { n: lista.length, texto: texto || "", cols: [] }; lista.push(actual); }
      actual.cols.push(c);
      if (c.clave === "concepto") actual = null;
    });
    lista.forEach(function (b) { b.conMeses = b.cols.some(function (c) { return c.grupo === "mes"; }) && b.cols.some(function (c) { return c.grupo !== "mes"; }); });
    return lista;
  }

  /** Clase del bloque del Consolidado al que pertenece una columna (ent-cons, ent-agg… o ent-hotel). */
  function claseEntidad(col) {
    var m = /^(?:(cons|elim|agg|hot|noh)|h\d+)_/.exec(col.clave);
    return m ? " ent-" + (m[1] || "hotel") : "";
  }

  var segun = function (excepcion, general) { return excepcion === undefined ? !!general : excepcion; };
  var mesesVisibles = function (v, b) { return segun(v.bandas[b.n], v.meses); };
  var lineasVisibles = function (v, id) { return segun(v.grupos[id], v.lineas); };

  function columnasVisibles(modelo, v) {
    var cols = [], lista = bandas(modelo.columnas);
    lista.forEach(function (b) {
      b.cols.forEach(function (c, i) {
        if (c.grupo === "mes" && !(b.conMeses ? mesesVisibles(v, b) : v.meses)) return;
        cols.push({ col: c, banda: b, ini: b.n > 1 && !cols.some(function (x) { return x.banda === b; }) });
      });
    });
    return cols;
  }

  /* ---------------- Filas ---------------- */

  var vacia = function (f, cols) { return !cols.some(function (x) { var c = f.celdas[x.col.clave]; return c && typeof c.v === "number" && Math.abs(c.v) >= 0.005; }); };

  /** Ordena las filas de detalle entre sí dentro de su bloque; totales y bloques no se mueven. */
  function ordenar(filas, orden) {
    if (!orden) return filas;
    var res = [], tramo = [], valor = function (f) { var c = f.celdas[orden.col]; return c && c.v !== null && c.v !== "" ? c.v : null; };
    var cerrar = function () {
      tramo.sort(function (a, b) {
        if (orden.col === "concepto") return orden.sentido * a.etiqueta.localeCompare(b.etiqueta, "es");
        var x = valor(a), y = valor(b);
        return x === null || y === null ? (x === null) - (y === null) : orden.sentido * (typeof x === "number" ? x - y : String(x).localeCompare(String(y), "es"));
      });
      res = res.concat(tramo); tramo = [];
    };
    filas.forEach(function (f) { if (f.tipo === "detalle") tramo.push(f); else { cerrar(); res.push(f); } });
    cerrar();
    return res;
  }

  var ORIGENES = { cierre: "Real del mes cerrado", avance: "Real de avance", manual: "Cambiado a mano" };

  function celda(f, x, v) {
    var c = f.celdas[x.col.clave], td = nodo("td", "num" + (x.ini ? " ini" : ""));
    td.dataset.c = x.col.clave;
    if (!c) return td;
    var formato = c.formato || (x.col.formato === "pct" || x.col.formato === "texto" ? x.col.formato : f.formato || x.col.formato);
    td.textContent = A.formatear(c.v, formato === "importe2" && c.v === 0 ? "importe" : formato);
    if (formato === "importe2" && c.v && Math.abs(c.v) < 0.5) td.textContent = A.FMT.importe2.format(c.v);   // FTE y diferencias pequeñas también se ven
    if (formato === "texto") td.classList.add("texto");
    if (typeof c.v === "number") {
      if (c.v < -0.0005) td.classList.add("neg");
      td.title = (formato === "pct" ? A.FMT.pct : A.FMT.importe2).format(c.v) + (ORIGENES[c.origen] ? " · " + ORIGENES[c.origen] : "");
    }
    if (ORIGENES[c.origen]) td.classList.add("o-" + c.origen);
    else if (x.col.mes && v.cerrados[x.col.mes] && f.tipo !== "detalle") td.classList.add("real");
    if (x.col.real) td.classList.add("dato-real");
    if (x.col.grupo !== "mes" && /^(anio|.*_t)$/.test(x.col.clave)) td.className += " anio" + claseEntidad(x.col);
    if (c.editable) {
      td.dataset.editable = "1"; td.tabIndex = -1; td.classList.add("editable");
      td.dataset.texto = typeof c.v !== "number" ? "" : formato === "pct" ? A.FMT.pct1.format(c.v * 100) : (formato === "entero" ? A.FMT.entero : A.FMT.importe2).format(c.v);
    }
    return td;
  }

  function fila(f, cols, v, conHijas) {
    var tr = nodo("tr", f.tipo); tr.dataset.f = f.id;
    cols.forEach(function (x) {
      if (x.col.clave !== "concepto") { tr.appendChild(celda(f, x, v)); return; }
      var td = nodo("td", "lbl n" + (f.nivel || 0));
      if (conHijas) {
        var ver = lineasVisibles(v, f.id), b = nodo("button", "plegador", (ver ? "▾ " : "▸ ") + f.etiqueta);
        b.dataset.accion = "grupo"; b.dataset.id = f.id; b.setAttribute("aria-expanded", String(ver)); td.appendChild(b);
      } else td.appendChild(nodo("span", "", f.etiqueta));
      tr.appendChild(td);
    });
    return tr;
  }

  /* ---------------- Cabecera ---------------- */

  function filaBandas(cols, v) {
    var tr = nodo("tr", "bandas"), ultima = null, th = null;
    cols.forEach(function (x) {
      if (x.banda !== ultima) {
        ultima = x.banda; th = nodo("th", x.col.clave === "concepto" ? "lbl" : claseEntidad(x.col).trim()); th.colSpan = 0;
        if (x.banda.conMeses) {
          var ver = mesesVisibles(v, x.banda), b = nodo("button", "plegador", (ver ? "▾ " : "▸ ") + x.banda.texto);
          b.dataset.accion = "banda"; b.dataset.id = String(x.banda.n); b.title = (ver ? "Plegar" : "Desplegar") + " los meses"; th.appendChild(b);
        } else th.textContent = x.banda.texto;
        tr.appendChild(th); th.dataset.ancho = "0";
      }
      th.dataset.ancho = String(+th.dataset.ancho + 1); th.colSpan = +th.dataset.ancho;
    });
    return tr;
  }

  function filaTitulos(cols, v) {
    var tr = nodo("tr", "titulos");
    cols.forEach(function (x) {
      var th = nodo("th", (x.col.clave === "concepto" ? "lbl" : x.col.grupo === "mes" ? "" : claseEntidad(x.col)) + (x.ini ? " ini" : "") + (x.col.mes && v.cerrados[x.col.mes] ? " cerrado" : "")); th.scope = "col";
      if (v.ordenable) {
        var o = v.orden && v.orden.col === x.col.clave ? v.orden.sentido : 0, b = nodo("button", "plegador", x.col.titulo + (o ? (o > 0 ? " ▲" : " ▼") : ""));
        b.dataset.accion = "orden"; b.dataset.id = x.col.clave; b.title = "Ordenar por esta columna"; th.appendChild(b);
        if (o) th.setAttribute("aria-sort", o > 0 ? "ascending" : "descending");
      } else th.textContent = x.col.titulo;
      tr.appendChild(th);
    });
    return tr;
  }

  /** Pinta el modelo en `cont` conservando el desplazamiento. */
  function pintar(cont, modelo, v) {
    v.cerrados = v.cerrados || {};
    var cols = columnasVisibles(modelo, v), marco = cont.parentElement, x = marco.scrollLeft, y = marco.scrollTop, hijas = {};
    var t = nodo("table", "hoja"), th = nodo("thead"), tb = nodo("tbody"), conBandas = cols.some(function (c) { return c.banda.texto; });
    modelo.filas.forEach(function (f) { if (f.grupo) hijas[f.grupo] = true; });
    if (conBandas) th.appendChild(filaBandas(cols, v)); else t.classList.add("una-cabecera");
    th.appendChild(filaTitulos(cols, v));
    ordenar(modelo.filas, v.orden).forEach(function (f) {
      if (f.grupo && !lineasVisibles(v, f.grupo)) return;
      if (v.ocultarCeros && (f.tipo === "detalle" || f.tipo === "grupo") && vacia(f, cols)) return;
      tb.appendChild(fila(f, cols, v, hijas[f.id]));
    });
    if (cols.length < 9) t.classList.add("compacta");   // con pocas columnas no se estira a todo el ancho
    t.appendChild(th); t.appendChild(tb); cont.replaceChildren(t);
    marco.scrollLeft = x; marco.scrollTop = y;
  }

  /* ---------------- Vista ---------------- */

  function vista(op) { return Object.assign({ meses: true, bandas: {}, lineas: true, grupos: {}, orden: null, ordenable: false, ocultarCeros: false, cerrados: {} }, op); }

  /** Cambia la vista con las acciones de la propia tabla (plegar una banda o un bloque, ordenar). */
  function accion(v, que, id) {
    if (que === "grupo") v.grupos[id] = !lineasVisibles(v, id);
    if (que === "banda") v.bandas[id] = !segun(v.bandas[id], v.meses);
    if (que === "orden") {   // de mayor a menor, de menor a mayor y vuelta al orden original
      var s = v.orden && v.orden.col === id ? v.orden.sentido : 0, primero = id === "concepto" ? 1 : -1;
      v.orden = !s ? { col: id, sentido: primero } : s === primero ? { col: id, sentido: -primero } : null;
    }
  }

  /** Conecta los botones generales de meses (#bMeses) y líneas (#bLineas), si existen. */
  function botones(v, pintarTodo) {
    var poner = function (id, clave, excepciones) {
      var b = A.$(id);
      if (!b) return;
      b.addEventListener("click", A.protegido(function () { v[clave] = !v[clave]; v[excepciones] = {}; pintarTodo(); }));
    };
    poner("bMeses", "meses", "bandas"); poner("bLineas", "lineas", "grupos");
  }
  function rotularBotones(v) {
    if (A.$("bMeses")) A.$("bMeses").textContent = v.meses ? "Plegar meses" : "Desplegar meses";
    var b = A.$("bLineas");   // data-que: cómo se llaman las líneas en esa pantalla
    if (b) b.textContent = (v.lineas ? "Plegar " : "Desplegar ") + (b.dataset.que || "líneas");
  }

  window.FCTablaModelo = { pintar: pintar, vista: vista, accion: accion, botones: botones, rotularBotones: rotularBotones };
})();
