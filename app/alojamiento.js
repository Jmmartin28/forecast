/* alojamiento.js — Pantalla Alojamiento: ocupación, ADR, ingresos y RevPAR de una sociedad o de la
   suma, con el presupuesto y el año anterior debajo de cada magnitud. Se teclea sobre la fila del
   forecast; los meses con real no se tocan. */
(function () {
  "use strict";

  var A = window.FCApp, Aloj = window.FCAlojamiento, Hoja = window.FCHoja, Estado = window.FCEstado, T = window.FCTablaModelo, Celdas = window.FCCeldas;
  var $ = A.$, nodo = A.nodo, protegido = A.protegido, pagina = null, modelo = null;
  var v = T.vista({ meses: true, lineas: false });   // plegada: solo el forecast; el presupuesto y el año anterior, al desplegar
  var FICHAS = [["pocu", "Ocupación", "pct", " puntos"], ["adr", "ADR", "importe2", " €"], ["ing", "Ingresos", "importe", " €"], ["revpar", "RevPAR", "importe2", " €"]];

  var celda = function (m, fila) { return m.filas.find(function (f) { return f.id === fila; }).celdas.anio.v; };

  function tarjeta(x) {
    var caja = nodo("div", "tarjeta"), dif = celda(modelo, x[0] + ":dif") || 0;
    var texto = x[2] === "pct" ? A.conSigno(dif * 100, "pct1") : A.conSigno(dif, x[2]);
    caja.appendChild(nodo("span", "cifra-nombre", x[1] + " " + pagina.sesion.p0.anio));
    caja.appendChild(nodo("strong", "", A.formatear(celda(modelo, x[0] + ":fc"), x[2]) + (x[2] === "pct" ? "" : " €")));
    caja.appendChild(nodo("span", dif < -0.0005 ? "neg" : "", texto + x[3] + " con ppto"));
    return caja;
  }

  function refrescar() {
    var s = pagina.sesion, hs = pagina.hoteles(), antes = modelo, uno = hs.length === 1;
    modelo = Aloj.modelo(s.p0, s.estado, Hoja.escenarios(s.p0, s.estado), hs, pagina.contexto());
    v.cerrados = Hoja.mesesCerrados(s.estado, hs);
    pintar();
    $("ayuda").textContent = uno ? "Teclea en las filas del forecast: un valor, +5% o -3%. En el año, el cambio se reparte entre los meses abiertos. Vacío vuelve al presupuesto."
      : "Suma de sociedades: elige una para teclear mes a mes, o usa los porcentajes de arriba para todas.";
    return antes && antes.id === modelo.id ? "Ingresos de alojamiento: " + A.conSigno(celda(modelo, "ing:fc") - celda(antes, "ing:fc")) + " €" : "";
  }
  function pintar() {
    $("tarjetas").replaceChildren.apply($("tarjetas"), FICHAS.map(tarjeta));
    T.pintar($("tabla"), modelo, v); T.rotularBotones(v);
  }

  function editar(fila, col, texto) {
    var s = pagina.sesion, meses = col === "anio" ? Estado.MESES : [+col.slice(1)];
    var b = Aloj.cambiar(s.p0, s.estado, { hotel: modelo.hotel, magnitud: fila.split(":")[0], meses: meses, valor: fila === "pocu:fc" ? A.interpretarPct(texto) : A.interpretar(texto), comentario: pagina.nota() });
    return pagina.aplicar(b).then(function () { Celdas.enfocar($("tabla"), fila, col); });
  }

  function mover() {
    var s = pagina.sesion;
    return pagina.aplicar(Aloj.mover(s.p0, s.estado, { hoteles: pagina.hoteles(), ocu: A.numero($("pctOcu").value.trim()) || 0, adr: A.numero($("pctAdr").value.trim()) || 0, comentario: pagina.nota() }))
      .then(function () { $("pctOcu").value = ""; $("pctAdr").value = ""; });
  }
  function restaurar() {
    var s = pagina.sesion;
    var donde = pagina.unHotel() ? "de " + $("selHotel").selectedOptions[0].textContent : "de TODAS las sociedades seleccionadas";
    return A.siConfirma("¿Seguro que quieres volver al presupuesto?\n\nSe perderán los cambios de ocupación, ADR y habitaciones disponibles en los meses abiertos " + donde + ".", "Volver al presupuesto", function () {
      return pagina.aplicar(Aloj.restaurar(s.p0, s.estado, { hoteles: pagina.hoteles(), comentario: pagina.nota() }));
    });
  }

  window.FCPagina.iniciar({ archivo: "alojamiento.html", conHotel: true, hoteles: Aloj.hoteles, refrescar: refrescar, abrir: function (pag) {
    pagina = pag;
    [["o-cierre", "Real cerrado"], ["o-avance", "Real de avance"], ["o-manual", "Cambiado a mano"]].forEach(function (x) { $("leyenda").appendChild(nodo("span", x[0], x[1])); });
    T.botones(v, pintar);
    Celdas.conectar($("tabla"), protegido(function (que, id) { T.accion(v, que, id); pintar(); }), protegido(editar));
    $("bMover").addEventListener("click", protegido(mover)); $("bRestaurar").addEventListener("click", protegido(restaurar));
    $("bExcel").addEventListener("click", protegido(function () {
      return pagina.excel("Alojamiento", function (ctx) { return Aloj.libro(pag.sesion.p0, pag.sesion.estado, pagina.hoteles(), ctx); });
    }));
  } });
})();
