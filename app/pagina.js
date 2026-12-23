/* pagina.js — Lo común a las pantallas de trabajo: abrir la sesión, elegir sociedad o conjunto,
   aplicar y deshacer operaciones, guardar y descargar el Excel (solo si cuadra).

   FCPagina.iniciar({archivo, conHotel?, hoteles?(p0), abrir(pagina), refrescar()}):
   `abrir` prepara la pantalla una vez; `refrescar` recalcula y pinta, y puede devolver el efecto
   del último cambio para contarlo. */
(function () {
  "use strict";

  var A = window.FCApp, S = window.FCSesion, Estado = window.FCEstado, Excel = window.FCExcel;
  var $ = A.$, TODOS = "*", MEMORIA = "forecast-hotel", TIPO_XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

  function Pagina(sesion, opciones) { this.sesion = sesion; this.opciones = opciones; }

  /** Pinta la pantalla y los botones comunes. */
  Pagina.prototype.refrescar = function () {
    var efecto = this.opciones.refrescar() || "", ult = A.ultimaDeshacible(this.sesion.estado);
    if ($("bDeshacer")) { $("bDeshacer").disabled = !ult; $("bDeshacer").title = ult ? "Deshace " + ult.id + " (" + ult.tipo.replace(/_/g, " ") + ")" : ""; }
    if ($("bGuardar")) $("bGuardar").classList.toggle("primario", !!this.sesion.sinGuardar);
    A.marco(this.opciones.archivo, this.sesion);
    return efecto;
  };

  Pagina.prototype.nota = function () { return ($("comentario") && $("comentario").value.trim()) || undefined; };

  Pagina.prototype.registrar = function (estado, texto, avisos) {
    var yo = this;
    return S.guardar(this.sesion, { estado: estado, sinGuardar: true }).then(function () {
      var efecto = yo.refrescar();
      A.mostrar(texto + (efecto ? " · " + efecto : "") + (avisos && avisos.length ? "\n" + avisos.join(". ") : ""), "ok");
    });
  };
  Pagina.prototype.aplicar = function (borrador) {
    A.exigirActual(this.sesion);
    var r = Estado.aplicar(this.sesion.estado, borrador, A.contexto(this.sesion));
    return this.registrar(r.estado, "Aplicado (" + r.operacion.id + ")", borrador.avisos);
  };
  Pagina.prototype.deshacer = function () {
    A.exigirActual(this.sesion);
    var op = A.ultimaDeshacible(this.sesion.estado);
    if (!op) return undefined;
    if (this.sesion.nube && !this.sesion.gestor && op.usuario !== this.sesion.usuario) throw new Error("El último cambio es de " + op.usuario + ": solo puede deshacerlo esa persona o quien gestiona el forecast.");
    var aviso = op.tipo === "cierre_mes" ? "\n\nOjo: es una carga de datos reales." : "";
    var yo = this, pregunta = "¿Seguro que quieres deshacer el último cambio?\n\n" + window.FCInformesDiario.describirOperacion(this.sesion.p0, op) + aviso;
    return A.siConfirma(pregunta, "Deshacer", function () {
      return yo.registrar(Estado.deshacer(yo.sesion.estado, op.id, A.contexto(yo.sesion)).estado, "Deshecho " + op.id);
    });
  };
  Pagina.prototype.guardar = function () {
    var yo = this;
    return A.guardarFichero(this.sesion).then(function (n) { yo.refrescar(); A.mostrar("Guardado como " + n + ".", "ok"); });
  };

  /** Descarga un libro: `construir(contexto)` → {modelos, ambito, errores}; si no cuadra, no se escribe. */
  function descargarLibro(sesion, informe, construir) {
    var ahora = new Date(), anio = sesion.p0.anio;
    var libro = construir({ usuario: A.contexto(sesion).usuario, fecha: A.fechaLegible(ahora) });
    if (libro.errores.length) throw new Error("Libro RECHAZADO, no cuadra:\n" + libro.errores.slice(0, 10).join("\n"));
    A.mostrar("Generando el Excel…", "ok");
    return Excel.zipNavegador(Excel.partes(libro.modelos)).then(function (bytes) {
      var nombre = Excel.nombreFichero(anio, informe, libro.ambito, ahora);
      A.descargar(bytes, nombre, TIPO_XLSX);
      A.mostrar("Excel generado, cuadrado al céntimo: " + nombre, "ok");
    });
  }
  Pagina.prototype.excel = function (informe, construir) { return descargarLibro(this.sesion, informe, construir); };
  /** Contexto de los modelos que solo se pintan (el Excel exige además un usuario). */
  Pagina.prototype.contexto = function () { return { usuario: this.sesion.usuario || "(sin nombre)", fecha: A.fechaLegible(new Date()) }; };

  /* ---------------- Sociedades ---------------- */

  /** Sociedades elegidas en Inicio: hoteles primero y por nombre. */
  Pagina.prototype.fichas = function () {
    var p0 = this.sesion.p0, elegidas = this.sesion.seleccion, validas = this.opciones.hoteles ? this.opciones.hoteles(p0) : null;
    return p0.hoteles.filter(function (h) { return elegidas.indexOf(String(h.id)) !== -1 && (!validas || validas.indexOf(String(h.id)) !== -1); })
      .sort(function (x, y) { return (!!y.hotelera - !!x.hotelera) || x.nombre.localeCompare(y.nombre, "es"); });
  };
  Pagina.prototype.unHotel = function () { return $("selHotel").value !== TODOS; };
  Pagina.prototype.hoteles = function () { return this.unHotel() ? [$("selHotel").value] : this.fichas().map(function (h) { return String(h.id); }); };

  /** Selector de una sociedad o la suma, recordado entre pantallas. */
  Pagina.prototype.selectorHotel = function () {
    var yo = this, sel = $("selHotel"), fichas = this.fichas(), ids = fichas.map(function (h) { return String(h.id); }), ultimo = sessionStorage.getItem(MEMORIA);
    if (!fichas.length) throw new Error("Ninguna de las sociedades elegidas en Inicio tiene datos en esta pantalla.");
    var cambiar = function () { sessionStorage.setItem(MEMORIA, sel.value); yo.refrescar(); };
    var mover = function (paso) { var n = sel.options.length; sel.selectedIndex = (sel.selectedIndex + paso + n) % n; cambiar(); };
    sel.appendChild(new Option("Suma de las " + fichas.length + " seleccionadas", TODOS));
    fichas.forEach(function (h) { sel.appendChild(new Option(h.nombre, String(h.id))); });
    sel.value = ultimo === TODOS || ids.indexOf(ultimo) !== -1 ? ultimo : ids[0];
    sel.addEventListener("change", A.protegido(cambiar));
    $("bAnterior").addEventListener("click", A.protegido(function () { mover(-1); }));
    $("bSiguiente").addEventListener("click", A.protegido(function () { mover(1); }));
  };

  /** Conjuntos de sociedades que se pueden elegir: {id, bloque, nombre, hoteles}. */
  Pagina.prototype.ambitos = function (conSociedades) {
    var fichas = this.fichas(), res = [], ids = function (filtro) { return fichas.filter(filtro).map(function (h) { return String(h.id); }); };
    var poner = function (bloque, id, nombre, filtro) { var hs = ids(filtro); if (hs.length) res.push({ id: id, bloque: bloque, nombre: nombre, hoteles: hs }); };
    var distintos = function (campo) { return fichas.map(function (h) { return h[campo]; }).filter(function (x, i, l) { return x && l.indexOf(x) === i; }).sort(); };
    poner("Conjuntos", "todas", "Todas las seleccionadas", function () { return true; });
    poner("Conjuntos", "hot", "Solo hoteleras", function (h) { return h.hotelera; });
    poner("Conjuntos", "noh", "Solo no hoteleras", function (h) { return !h.hotelera; });
    distintos("grupoAnalisis").forEach(function (g) { poner("Grupos", "g:" + g, g, function (h) { return h.grupoAnalisis === g; }); });
    distintos("zona").forEach(function (z) { poner("Zonas", "z:" + z, z, function (h) { return h.zona === z; }); });
    if (conSociedades) fichas.forEach(function (h) { poner("Sociedades", "s:" + h.id, h.nombre, function (x) { return x === h; }); });
    return res;
  };

  /** Rellena un <select> con opciones {id, nombre, bloque?} agrupadas por bloque. */
  function opciones(sel, lista) {
    var grupos = {};
    lista.forEach(function (o) {
      var destino = sel;
      if (o.bloque) {
        if (!grupos[o.bloque]) { grupos[o.bloque] = document.createElement("optgroup"); grupos[o.bloque].label = o.bloque; sel.appendChild(grupos[o.bloque]); }
        destino = grupos[o.bloque];
      }
      destino.appendChild(new Option(o.nombre, o.id));
    });
  }

  function iniciar(op) {
    return S.leer().then(function (sesion) {
      if (!sesion.p0 || !sesion.seleccion.length) { window.location.replace("index.html"); return undefined; }
      window.FCP0.abrirP0(sesion.p0); Estado.validarEstado(sesion.estado, sesion.p0);
      var pagina = new Pagina(sesion, op), clic = function (id, fn) { if ($(id)) $(id).addEventListener("click", A.protegido(fn)); };
      A.marco(op.archivo, sesion);
      if (op.conHotel) pagina.selectorHotel();
      clic("bDeshacer", function () { return pagina.deshacer(); }); clic("bGuardar", function () { return pagina.guardar(); });
      return Promise.resolve(op.abrir(pagina)).then(function () { pagina.refrescar(); });
    }).catch(function (e) { A.mostrar(e.message, "error"); console.error(e); });
  }

  window.FCPagina = { TODOS: TODOS, iniciar: iniciar, opciones: opciones, descargarLibro: descargarLibro };
})();
