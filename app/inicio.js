/* inicio.js — Pantalla de Inicio: abre sola los últimos datos de este equipo (o ficheros
   elegidos, validados por su formato), elige la versión que se ve (versiones.js), sube los datos
   reales (reales.js), decide qué meses se dan por cerrados y qué sociedades se ven en las
   pestañas, y saca el informe de cambios. Solo la ven los gestores: a los demás les abre el último
   forecast del equipo con todas las sociedades y los lleva al Centro de control. */
(function () {
  "use strict";

  var A = window.FCApp, S = window.FCSesion, L = window.FCLocal, Estado = window.FCEstado, P0 = window.FCP0, Cargas = window.FCCargas;
  var Operaciones = window.FCOperaciones, Forecast = window.FCForecast, Informes = window.FCInformes;
  var $ = A.$, nodo = A.nodo, sesion = null, equipo = null, elegidos = [], calculo = null, versiones = null, reales = null;

  /* ---------------- Datos ---------------- */

  /** Valida {p0, estado, maestros} y lo guarda en la sesión: o entra todo, o no entra nada. */
  function abrir(d, ficheroEstado) {
    return S.volverAlActual(sesion).then(function () { return abrirDatos(d, ficheroEstado); });
  }
  function abrirDatos(d, ficheroEstado) {
    var p0 = d.p0 ? P0.abrirP0(d.p0) : sesion.p0, cambios = {};
    if (!p0) throw new Error("Falta el presupuesto inicial (P0) del forecast");
    if (d.maestros) cambios.maestros = Cargas.validarMaestros(d.maestros);
    if (d.estado) Estado.validarEstado(d.estado, p0);
    if (d.p0 || d.estado) { cambios.estado = d.estado || Estado.crearEstado(p0); cambios.sinGuardar = false; cambios.ficheroEstado = d.estado ? ficheroEstado || null : null; }
    if (d.p0) {
      cambios.p0 = p0;
      var ids = p0.criterios.hoteles.map(String), previa = sesion.seleccion.filter(function (h) { return ids.indexOf(h) !== -1; });
      cambios.seleccion = previa.length ? previa : ids;
    }
    var guardar = function () { return S.guardar(sesion, cambios).then(function () { pintar(); return true; }); };
    if (!(d.p0 || d.estado) || !sesion.sinGuardar) return guardar();
    return A.siConfirma("Se va a abrir otro forecast y tienes cambios sin guardar que se perderán. ¿Continuar?", "Continuar", guardar);
  }

  /** Abre los últimos ficheros de outputs/ que entrega el servidor local. */
  function abrirUltimos() {
    var tipos = ["p0", "estado", "maestros"].filter(function (t) { return equipo[t]; });
    return Promise.all(tipos.map(L.leer)).then(function (datos) {
      var d = {};
      tipos.forEach(function (t, i) { d[t] = datos[i]; });
      return abrir(d, equipo.estado);
    }).then(function (ok) { return ok && equipo.firma ? S.guardar(sesion, { firma: equipo.firma }).then(function () { return ok; }) : ok; }).then(function (ok) { if (ok) A.mostrar("", "ok"); });
  }

  function clasificar(ficheros) {
    var tipos = { SHG_FORECAST_P0: "p0", SHG_FORECAST_ESTADO: "estado", SHG_FORECAST_MAESTROS: "maestros", SHG_FORECAST_FOTO: "foto" }, res = { datos: {}, estado: null };
    return Promise.all(ficheros.map(function (f) {
      return f.text().then(function (t) {
        var json;
        try { json = JSON.parse(t.replace(/^\uFEFF/, "")); } catch (e) { throw new Error(f.name + " no es un JSON válido"); }
        if (json && json.formato === "SHG_PRESUPUESTO_VERSION") throw new Error(f.name + " es una versión de la app de Presupuestos. Antes hay que convertirla en presupuesto inicial del forecast (P0): pídemelo o usa cli/importar_p0.js.");
        var tipo = tipos[json && json.formato];
        if (!tipo) throw new Error(f.name + " no es un P0, un estado, una versión ni unos maestros del forecast");
        if (res.datos[tipo]) throw new Error("Hay dos ficheros del mismo tipo (" + tipo + "): elige solo uno");
        res.datos[tipo] = json; if (tipo === "estado") res.estado = f.name; if (tipo === "foto") res.foto = f.name;
      });
    })).then(function () { return res; });
  }

  function abrirElegidos() {
    var ficheros = Array.prototype.slice.call($("fDatos").files);
    if (!ficheros.length) return undefined;
    return clasificar(ficheros).then(function (r) {
      var foto = r.datos.foto, resto = Object.keys(r.datos).length - (foto ? 1 : 0);
      return Promise.resolve(resto ? abrir(r.datos, r.estado) : true).then(function (ok) {
        if (!ok || !foto) return ok;
        if (!sesion.p0) throw new Error("Abre también el presupuesto inicial (P0) de esa versión");
        return versiones.verFoto(foto, r.foto).then(function () { return true; });
      });
    })
      .then(function (ok) { if (ok) A.mostrar("Abierto y verificado: " + ficheros.map(function (f) { return f.name; }).join(", ") + ".", "ok"); })
      .finally(function () { $("fDatos").value = ""; });
  }

  function cerrar() {
    var pregunta = "¿Quitar el forecast de este navegador?\n\n" + (sesion.sinGuardar || (sesion.version && sesion.version.vivo.sinGuardar) ? "Hay cambios sin guardar que SE PERDERÁN. " : "") + "Los ficheros guardados no se borran.";
    return A.siConfirma(pregunta, "Quitar", function () {
      return S.borrar().then(S.leer).then(function (s) { sesion = s; pintar(); A.mostrar("Este navegador ya no conserva datos del forecast.", "ok"); });
    });
  }

  function guardar() {
    return A.guardarFichero(sesion).then(function (n) { if (equipo) equipo.estado = n; pintar(); A.mostrar("Guardado como " + n + ".", "ok"); });
  }

  /* ---------------- Meses cerrados ---------------- */

  /** Por mes: cuántas sociedades tienen el real cargado y cuántas lo muestran. */
  function situacionMeses() {
    var cargados = Operaciones.cierresCargados(sesion.estado), hs = sesion.p0.criterios.hoteles.map(String);
    return Estado.MESES.map(function (m) {
      var con = hs.filter(function (h) { return cargados[h] && cargados[h][m]; });
      return { mes: m, con: con.length, total: hs.length, cerrado: con.length > 0 && con.every(function (h) { return Estado.soloReal(sesion.estado, h, m); }) };
    });
  }

  function pintarMeses() {
    var caja = $("meses"), sit = situacionMeses();
    elegidos = sit.filter(function (s) { return s.cerrado; }).map(function (s) { return s.mes; });
    caja.replaceChildren();
    sit.forEach(function (s) {
      var l = nodo("label", "mes" + (s.con ? "" : " sin-real")), c = nodo("input");
      c.type = "checkbox"; c.value = String(s.mes); c.checked = s.cerrado; c.disabled = !s.con || !!sesion.version;
      l.appendChild(c); l.appendChild(nodo("strong", "", Informes.MESES[s.mes - 1]));
      l.appendChild(nodo("span", "", s.con ? "Real de " + s.con + " de " + s.total : "Sin real cargado"));
      caja.appendChild(l);
    });
    efectoMeses();
  }

  function borradorMeses() {
    var meses = Array.prototype.map.call(document.querySelectorAll("#meses input:checked"), function (c) { return +c.value; });
    return meses.join() === elegidos.join() ? null : Operaciones.elegirCerrados(sesion.p0, sesion.estado, { meses: meses });
  }

  /** Enseña el efecto en el EBITDA antes de aplicar. */
  function efectoMeses() {
    var b = borradorMeses(), ebitda = function (fc) { return Informes.totales(sesion.p0, fc, null).ebitda; };
    $("bMeses").disabled = !b;
    if (!calculo || calculo.estado !== sesion.estado) calculo = { estado: sesion.estado, ebitda: ebitda(Forecast.calcular(sesion.p0, sesion.estado)) };
    var texto = "EBITDA del forecast " + sesion.p0.anio + " (suma de todas las sociedades): " + A.FMT.importe.format(calculo.ebitda) + " €";
    if (b) {
      var r = Estado.aplicar(sesion.estado, b, { usuario: "vista-previa", fecha: "1970-01-01" }), nuevo = ebitda(Forecast.calcular(sesion.p0, r.estado));
      texto += " → " + A.FMT.importe.format(nuevo) + " € si aplicas (" + A.conSigno(nuevo - calculo.ebitda) + " €)." + (b.avisos.length ? " " + b.avisos.join(". ") : "");
    }
    $("efectoMeses").textContent = texto;
  }

  function aplicarMeses() {
    A.exigirActual(sesion);
    var b = borradorMeses();
    if (!b) return undefined;
    var r = Estado.aplicar(sesion.estado, b, A.contexto(sesion));
    return S.guardar(sesion, { estado: r.estado, sinGuardar: true }).then(function () { pintar(); A.mostrar("Meses cerrados actualizados (" + r.operacion.id + "). Se puede deshacer en Forecast.", "ok"); });
  }

  /* ---------------- Reales e informe de cambios ---------------- */

  /** Guarda en la sesión una carga ya comprobada y, si cierra meses, su versión automática. */
  function cargaAplicada(estado, texto, nombreVersion) {
    return S.guardar(sesion, { estado: estado, sinGuardar: true }).then(function () {
      return nombreVersion ? versiones.automatica(nombreVersion).catch(function (e) { return e; }) : false;
    }).then(function (version) {
      pintar();
      var nota = version instanceof Error ? " No se pudo guardar la versión automática: " + version.message : version ? " Versión guardada automáticamente." : "";
      A.mostrar(texto + "." + nota + " Pulsa Guardar para conservar el forecast; se puede deshacer en Forecast.", version instanceof Error ? "atencion" : "ok");
    });
  }

  function informeCambios() {
    var desde = $("desdeCambios").value || undefined;
    return window.FCPagina.descargarLibro(sesion, "Cambios", function (ctx) { return window.FCInformesDiario.libroDiario(sesion.p0, sesion.estado, ctx, desde); });
  }

  /* ---------------- Selección ---------------- */

  function hoteles() {
    return sesion.p0.hoteles.slice().sort(function (a, b) { return (!!b.hotelera - !!a.hotelera) || a.nombre.localeCompare(b.nombre, "es"); });
  }
  function valores(campo) {
    return hoteles().map(function (h) { return h[campo]; }).filter(function (v, i, l) { return v && v !== "(sin zona)" && l.indexOf(v) === i; }).sort();
  }
  function seleccionar(filtro) {
    return S.guardar(sesion, { seleccion: hoteles().filter(filtro).map(function (h) { return String(h.id); }) }).then(function () { pintarLista(); pintarCuenta(); });
  }

  function pintarAtajos() {
    var caja = $("atajos"), boton = function (texto, filtro) {
      var b = nodo("button", "btn", texto);
      b.type = "button"; b.addEventListener("click", A.protegido(function () { return seleccionar(filtro); }));
      caja.appendChild(b);
    };
    caja.replaceChildren();
    boton("Todos", function () { return true; });
    boton("Ninguno", function () { return false; });
    boton("Solo hoteles", function (h) { return h.hotelera; });
    boton("Solo no hoteles", function (h) { return !h.hotelera; });
    valores("zona").forEach(function (z) { boton(z, function (h) { return h.zona === z; }); });
    valores("grupoAnalisis").forEach(function (g) { boton(g, function (h) { return h.grupoAnalisis === g; }); });
  }

  function pintarLista() {
    var cont = $("lista");
    cont.replaceChildren();
    [["Hoteles", true], ["Sociedades no hoteleras", false]].forEach(function (g) {
      var caja = nodo("fieldset", "rejilla");
      caja.appendChild(nodo("legend", "", g[0]));
      hoteles().filter(function (h) { return !!h.hotelera === g[1]; }).forEach(function (h) {
        var l = nodo("label"), c = nodo("input");
        c.type = "checkbox"; c.value = String(h.id); c.checked = sesion.seleccion.indexOf(c.value) !== -1;
        l.appendChild(c); l.appendChild(nodo("span", "", h.nombre)); l.title = h.nomSociedad || "";
        caja.appendChild(l);
      });
      cont.appendChild(caja);
    });
  }

  function marcada() {
    var ids = Array.prototype.map.call(document.querySelectorAll("#lista input:checked"), function (c) { return c.value; });
    return S.guardar(sesion, { seleccion: ids }).then(pintarCuenta);
  }

  function pintarCuenta() {
    var n = sesion.seleccion.length;
    $("cuenta").textContent = n ? n + " de " + sesion.p0.criterios.hoteles.length + " seleccionadas" : "Selecciona al menos una";
    A.marco("index.html", sesion);
  }

  /* ---------------- Pintado ---------------- */

  function pintarFicha() {
    var ficha = $("ficha"), dato = function (k, v) { ficha.appendChild(nodo("dt", "", k)); ficha.appendChild(nodo("dd", "", v)); };
    ficha.replaceChildren();
    if (!sesion.p0) { dato("Nada abierto", equipo && equipo.p0 ? "Hay datos en este equipo listos para abrir." : "Elige los ficheros del forecast."); return; }
    var ult = sesion.estado.diario[sesion.estado.diario.length - 1];
    dato("Presupuesto inicial", sesion.p0.origen.nombre);
    dato("Forecast", sesion.version ? "versión «" + sesion.version.nombre + "»" : (sesion.ficheroEstado || "nuevo") + (sesion.sinGuardar ? " + cambios sin guardar" : ""));
    dato("Cambios registrados", ult ? sesion.estado.diario.length + ", el último el " + new Date(ult.fecha).toLocaleString("es-ES", { dateStyle: "short", timeStyle: "short" }) + " por " + ult.usuario : "Ninguno: es igual al presupuesto");
    if (!sesion.maestros || !sesion.maestros.hoteles) dato("Mapa", "Faltan los maestros con las localidades");
    if (hayMasReciente()) dato("Aviso", "Hay un forecast más reciente en este equipo: " + equipo.estado);
  }

  function hayMasReciente() {
    return !!(equipo && equipo.estado && sesion.p0 && !sesion.version && equipo.estado > (sesion.ficheroEstado || ""));
  }

  function pintar() {
    var hay = !!sesion.p0;
    $("contenido").hidden = !hay; $("usuario").value = sesion.usuario; $("usuario").disabled = !!sesion.nube;
    $("bCerrar").disabled = !hay; $("bGuardar").disabled = !hay || !!sesion.version; $("bGuardar").className = "btn" + (sesion.sinGuardar ? " primario" : "");
    if (sesion.nube) $("bUltimos").textContent = "Abrir lo último publicado";
    $("bUltimos").hidden = !(equipo && equipo.p0 && (!hay || hayMasReciente()));
    $("otros").open = !hay && !(equipo && equipo.p0);
    $("titulo").textContent = hay ? "Forecast " + sesion.p0.anio : "Forecast";
    $("resumen").textContent = hay ? "Elige la versión, sube los datos reales, marca los meses cerrados y las sociedades que quieres ver." : "No hay ningún forecast abierto.";
    pintarFicha();
    if (!hay) { A.marco("index.html", sesion); return; }
    $("bCambios").disabled = !sesion.estado.diario.length;
    versiones.pintar(); reales.pintar(); pintarMeses(); pintarAtajos(); pintarLista(); pintarCuenta();
  }

  function enlazar() {
    versiones = window.FCVersiones.conectar({ sesion: function () { return sesion; }, cambio: function (texto) { pintar(); A.mostrar(texto, "ok"); } });
    reales = window.FCReales.conectar({ sesion: function () { return sesion; }, aplicada: cargaAplicada });
    $("bCambios").addEventListener("click", A.protegido(informeCambios));
    $("fDatos").addEventListener("change", A.protegido(abrirElegidos));
    $("bUltimos").addEventListener("click", A.protegido(abrirUltimos));
    $("bCerrar").addEventListener("click", A.protegido(cerrar));
    $("bGuardar").addEventListener("click", A.protegido(guardar));
    $("bMeses").addEventListener("click", A.protegido(aplicarMeses));
    $("meses").addEventListener("change", A.protegido(efectoMeses));
    $("usuario").addEventListener("change", A.protegido(function () { return S.guardar(sesion, { usuario: this.value.trim() }); }));
    $("lista").addEventListener("change", A.protegido(marcada));
  }

  /** En la aplicación publicada: han cambiado los datos y no hay nada propio que se pueda perder. */
  function publicadoNuevo() { return !!(equipo && equipo.firma && equipo.firma !== sesion.firma && !sesion.sinGuardar && !sesion.version); }
  /** En la aplicación publicada se entra siempre por aquí, para trabajar con lo último. */
  function apuntarEntrada() { if (L.entrada) L.entrada(); }

  function descubrir() { if (L.avisar) L.avisar(""); document.querySelector("main").hidden = false; }

  /** Quien no es gestor no ve Inicio: se le abre lo último (sin pisar cambios suyos por guardar) y pasa al Centro de control. */
  function entrarSinInicio() {
    var abrirAntes = equipo && equipo.p0 && (!sesion.p0 || publicadoNuevo() || (hayMasReciente() && (sesion.nube || !sesion.sinGuardar)));
    if (abrirAntes && L.avisar) L.avisar("Abriendo el forecast…");
    return Promise.resolve(abrirAntes ? abrirUltimos() : S.volverAlActual(sesion)).then(function () {
      var vistas = sesion.p0 ? sesion.p0.hoteles.filter(function (h) { return !sesion.permisos || window.FCPermisos.hotelPermitido(sesion.permisos, h); }).map(function (h) { return String(h.id); }) : [];
      if (vistas.length) return S.guardar(sesion, { seleccion: vistas }).then(function () { apuntarEntrada(); window.location.replace("centro.html"); });
      descubrir(); Array.prototype.forEach.call(document.querySelectorAll("main > :not(#mensaje)"), function (e) { e.hidden = true; });
      A.mostrar(sesion.p0 ? "Tu usuario no tiene ninguna sociedad asignada. Pídeselo a quien gestiona el forecast." : "Todavía no hay ningún forecast disponible. Pídeselo a quien lo gestiona.", "nota");
      return undefined;
    });
  }

  Promise.all([S.leer(), L.info()]).then(function (r) {
    sesion = r[0]; equipo = r[1];
    enlazar();
    var listo = !sesion.usuario && equipo ? S.guardar(sesion, { usuario: equipo.usuario }) : Promise.resolve();
    if (!sesion.gestor) return listo.then(entrarSinInicio);
    descubrir();
    return listo.then(versiones.listar).then(function () { return equipo && equipo.p0 && (!sesion.p0 || publicadoNuevo()) ? abrirUltimos() : pintar(); }).then(apuntarEntrada);
  }).catch(function (e) {
    descubrir();
    if (sesion && sesion.gestor) pintar(); else $("contenido").parentElement.querySelectorAll("section").forEach(function (s) { s.hidden = true; });
    A.mostrar(e.message, "error"); console.error(e);
  });
})();
