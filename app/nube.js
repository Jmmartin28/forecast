/* nube.js — Aplicación publicada: identifica al usuario con su cuenta corporativa, comprueba que está
   en la lista de usuarios con un rol del forecast y lee y guarda los datos en su carpeta de la
   biblioteca de SharePoint (config_nube.js).

   En este equipo (localhost, salvo el puerto 8000) no hace nada y sigue mandando local.js. Fuera de
   él sustituye a FCLocal con las mismas funciones, así que las pantallas no distinguen el origen.
   Ninguna promesa de aquí se cumple hasta pasar la puerta: sin permiso, la página no pinta nada. */
(function () {
  "use strict";

  var Permisos = window.FCPermisos, C = window.FC_NUBE, GRAPH = "https://graph.microsoft.com/v1.0", ENTRADA = "fc-entrada";
  if (!Permisos.enNube(window.location.hostname, window.location.port)) return;

  var app = null, puerta = null, unidad = null, ultimos = null;
  var PATRONES = { p0: /^P0_\d{4}_.*_(\d{8}_\d{6})\.json$/, maestros: /^Maestros_(\d{8}_\d{6})\.json$/ };
  var PATRON_FOTO = /^Foto_FC\d{4}_\d{8}_\d{6}\.json$/, CONSOLIDACION = "config/consolidacion_forecast.json";
  /** Espera sin fin: la página se está yendo a otro sitio o está bloqueada. */
  var nunca = function () { return new Promise(function () {}); };

  /* ---------------- Identificación ---------------- */

  function cargarLibreria() {
    return new Promise(function (ok, mal) {
      var s = document.createElement("script");
      s.src = C.msal.url; s.integrity = C.msal.integridad; s.crossOrigin = "anonymous";
      s.onload = ok; s.onerror = function () { mal(new Error("no se ha podido cargar el acceso de Microsoft")); };
      document.head.appendChild(s);
    });
  }

  /** Cuenta con sesión abierta, o null. La sesión se guarda por pestaña y se borra al cerrarla. */
  function identificar() {
    var vuelta = new URL("./", window.location.href).href;
    if (vuelta === window.location.origin + "/") vuelta = window.location.origin;
    app = new window.msal.PublicClientApplication({ auth: { clientId: C.clientId, authority: "https://login.microsoftonline.com/" + C.tenant, redirectUri: vuelta, postLogoutRedirectUri: vuelta },
      cache: { cacheLocation: "sessionStorage" } });
    return app.handleRedirectPromise().then(function (r) {
      var cuenta = (r && r.account) || app.getActiveAccount() || app.getAllAccounts()[0] || null;
      if (cuenta) app.setActiveAccount(cuenta);
      return cuenta;
    });
  }

  function credencial() {
    var peticion = { scopes: C.scopes, account: app.getActiveAccount() };
    return app.acquireTokenSilent(peticion).then(function (r) { return r.accessToken; }, function (e) {
      if (!(e instanceof window.msal.InteractionRequiredAuthError)) throw e;
      return app.acquireTokenRedirect(peticion).then(nunca);   // caducada: se renueva y se vuelve a esta página
    });
  }

  /* ---------------- Microsoft Graph ---------------- */

  /** Petición a Graph; espera y repite si el servicio está saturado. El error lleva `estado` (HTTP). */
  function graph(ruta, opciones, intento) {
    var op = opciones || {}, n = intento || 0;
    return credencial().then(function (token) {
      return fetch(ruta.indexOf(GRAPH) === 0 ? ruta : GRAPH + ruta, { method: op.metodo || "GET", body: op.cuerpo, cache: "no-store", headers: Object.assign({ Authorization: "Bearer " + token }, op.cuerpo ? { "Content-Type": "application/json" } : {}) });
    }).then(function (r) {
      if ((r.status === 429 || r.status === 503) && n < 3) {
        var espera = Math.min(30, parseInt(r.headers.get("Retry-After") || "2", 10) || 2);
        return new Promise(function (ok) { setTimeout(ok, espera * 1000); }).then(function () { return graph(ruta, op, n + 1); });
      }
      if (!r.ok) { var e = new Error("SharePoint ha respondido " + r.status + (r.status === 403 ? " (tu cuenta no tiene permiso)" : "")); e.estado = r.status; throw e; }
      return r.json();
    });
  }
  /** Todas las páginas de una colección. */
  function coleccion(ruta, previos) {
    return graph(ruta).then(function (r) {
      var todos = (previos || []).concat(r.value || []);
      return r["@odata.nextLink"] ? coleccion(r["@odata.nextLink"], todos) : todos;
    });
  }
  function llamado(lista, campo, nombre) {
    var x = lista.find(function (e) { return e[campo] === nombre; });
    if (!x) throw new Error("no se encuentra «" + nombre + "» en SharePoint, o tu cuenta no tiene permiso para verlo");
    return x.id;
  }

  function filasUsuarios(sitio) {
    return coleccion("/sites/" + sitio + "/lists?$select=id,displayName").then(function (l) {
      return coleccion("/sites/" + sitio + "/lists/" + llamado(l, "displayName", C.listaUsuarios) + "/items?$expand=fields&$top=200");
    }).then(function (items) { return items.map(function (i) { return i.fields || {}; }); });
  }

  /* ---------------- Puerta de acceso ---------------- */

  /** Tapa la página con un mensaje; `conSalida` añade el botón para entrar con otra cuenta. */
  function tapar(texto, conSalida) {
    var previo = document.querySelector(".puerta"), d = document.createElement("div"), p = document.createElement("p");
    if (previo) previo.remove();
    d.className = "puerta"; d.setAttribute("role", "status"); p.textContent = texto; d.appendChild(p);
    if (conSalida) {
      var b = document.createElement("button"); b.type = "button"; b.className = "btn"; b.textContent = "Cerrar sesión";
      b.addEventListener("click", salir); d.appendChild(b);
    }
    document.body.appendChild(d);
  }
  function destapar() { var d = document.querySelector(".puerta"); if (d) d.remove(); }

  /** Borra los datos de este navegador y cierra la sesión de Microsoft. */
  function salir() {
    sessionStorage.removeItem(ENTRADA);
    return window.FCSesion.borrar().then(function () { return app.logoutRedirect({ account: app.getActiveAccount() }); });
  }

  /** Página actual según las pestañas (la raíz es Inicio). */
  function paginaActual() {
    var archivo = window.location.pathname.split("/").pop() || "index.html";
    return window.FCApp.PESTANAS.find(function (p) { return p[0] === archivo; });
  }
  /** Manda a Inicio la primera vez (allí se abre lo último) y fuera de las pantallas sin permiso. */
  function encaminar(per) {
    var pagina = paginaActual(), esInicio = pagina && pagina[2] === "inicio";
    if (esInicio) return per;
    if (!sessionStorage.getItem(ENTRADA)) { window.location.replace("index.html"); return nunca(); }
    if (pagina && Permisos.paginaPermitida(per, pagina[2])) return per;
    var otra = window.FCApp.PESTANAS.find(function (p) { return Permisos.paginaPermitida(per, p[2]); });
    if (!otra) { tapar("Tu usuario no tiene ninguna pantalla asignada. Pídelo a quien gestiona el forecast.", true); return nunca(); }
    window.location.replace(otra[0]);
    return nunca();
  }

  function abrirPuerta() {
    if (window.top !== window.self) return nunca();   // dentro de otra web, o renovando la sesión en segundo plano
    tapar("Comprobando tu acceso…", false);
    return cargarLibreria().then(identificar).then(function (cuenta) {
      if (!cuenta) return app.loginRedirect({ scopes: C.scopes }).then(nunca);
      return graph("/sites/" + C.sitio).then(function (sitio) { return filasUsuarios(sitio.id).then(function (filas) {
        var per = Permisos.permisos(filas, cuenta.username);
        if (!per.autorizado) {
          return window.FCSesion.borrar().then(function () { tapar("Tu cuenta (" + per.correo + ") no tiene acceso a esta aplicación. Pídelo a quien gestiona el forecast.", true); return nunca(); });
        }
        per.sitio = sitio.id;
        return encaminar(per);
      }); });
    }).then(function (per) { destapar(); return per; }, function (e) {
      console.error(e); tapar("No se ha podido comprobar tu acceso: " + e.message + ".", !!app); return nunca();
    });
  }
  function entrar() { if (!puerta) puerta = abrirPuerta(); return puerta; }

  /** Quién está dentro y qué puede hacer. */
  function quien() {
    return entrar().then(function (per) { return { nube: true, usuario: per.nombre, cuenta: per.correo, gestor: per.gestor, soloLectura: per.soloLectura, permisos: per }; });
  }

  /* ---------------- Biblioteca de datos ---------------- */

  function raiz() {
    if (!unidad) unidad = entrar().then(function (per) { return coleccion("/sites/" + per.sitio + "/drives?$select=id,name"); }).then(function (l) { return "/drives/" + llamado(l, "name", C.biblioteca) + "/root:/" + C.carpeta + "/"; });
    return unidad;
  }
  var direccion = function (ruta) { return ruta.split("/").map(encodeURIComponent).join("/"); };
  function carpeta(nombre) {
    return raiz().then(function (r) { return coleccion(r + direccion(nombre) + ":/children?$select=name,eTag&$top=200"); })
      .catch(function (e) { if (e.estado === 404) return []; throw e; });   // la carpeta se crea al guardar el primero
  }
  function bajar(ruta) { return raiz().then(function (r) { return graph(r + direccion(ruta) + ":/content"); }); }
  /** Sube un documento nuevo; si ya existe uno con ese nombre, falla (nunca sobrescribe). */
  function subir(ruta, documento) {
    return raiz().then(function (r) { return graph(r + direccion(ruta) + ":/content?@microsoft.graph.conflictBehavior=fail", { metodo: "PUT", cuerpo: JSON.stringify(documento) }); });
  }

  /** El más reciente de una carpeta según la marca de tiempo de su nombre. */
  function masReciente(lista, patron) {
    return lista.filter(function (f) { return patron.test(f.name); }).sort(function (a, b) { return patron.exec(a.name)[1] < patron.exec(b.name)[1] ? 1 : -1; })[0] || null;
  }
  /** Últimos ficheros publicados y su firma: si cambia, hay algo nuevo que abrir. */
  function info() {
    return Promise.all([quien(), carpeta("p0"), carpeta("estado"), carpeta("maestros")]).then(function (r) {
      var p0 = masReciente(r[1], PATRONES.p0), maestros = masReciente(r[3], PATRONES.maestros);
      var nombre = p0 ? Permisos.ultimoEstado(p0.name.slice(3, 7), r[2].map(function (f) { return f.name; })) : null;
      var estado = r[2].find(function (f) { return f.name === nombre; }) || null, res = Object.assign({}, r[0]);
      ultimos = { p0: p0, estado: estado, maestros: maestros };
      Object.keys(ultimos).forEach(function (t) { res[t] = ultimos[t] ? ultimos[t].name : null; });
      res.firma = [p0, estado, maestros].map(function (f) { return f ? f.name + "|" + f.eTag : ""; }).join("||");
      return res;
    });
  }
  function leer(tipo) {
    if (tipo === "consolidacion") return bajar(CONSOLIDACION);
    return (ultimos ? Promise.resolve() : info()).then(function () {
      if (!ultimos[tipo]) throw new Error("No hay ningún fichero publicado de tipo " + tipo);
      return bajar(tipo + "/" + ultimos[tipo].name);
    });
  }

  function guardar(estado, base) {
    var anio = String(estado.p0.versionId).slice(0, 4);
    return carpeta("estado").then(function (l) {
      var nombre = Permisos.siguienteEstado(anio, l.map(function (f) { return f.name; }), base || null);
      return subir("estado/" + nombre, estado).then(function () { return nombre; });
    }).catch(function (e) { throw e.estado === 409 ? new Error(Permisos.CONFLICTO) : e; });
  }

  /* Cada versión lleva al lado su ficha (los datos sin el contenido) para poder listarlas sin bajarlas. */
  function fotos() {
    return carpeta("fichas").then(function (l) {
      return Promise.all(l.filter(function (f) { return PATRON_FOTO.test(f.name); }).map(function (f) { return bajar("fichas/" + f.name); }));
    }).then(function (fichas) { return fichas.sort(function (a, b) { return a.fecha < b.fecha ? 1 : -1; }); });
  }
  function guardarFoto(foto) {
    var nombre = "Foto_FC" + String(foto.p0.versionId).slice(0, 4) + "_" + window.FCApp.marcaTiempo(new Date()) + ".json", ficha = Object.assign({}, foto, { fichero: nombre });
    delete ficha.estado;
    return subir("fotos/" + nombre, foto).then(function () { return subir("fichas/" + nombre, ficha); }).then(function () { return nombre; });
  }
  function foto(fichero) {
    if (!PATRON_FOTO.test(fichero)) return Promise.reject(new Error("Versión no válida: " + fichero));
    return bajar("fotos/" + fichero);
  }

  window.FCLocal = { quien: quien, info: info, leer: leer, fotos: fotos, foto: foto, guardar: guardar, guardarFoto: guardarFoto, salir: salir,
    avisar: function (texto) { if (texto) tapar(texto, false); else destapar(); },
    entrada: function () { sessionStorage.setItem(ENTRADA, "1"); } };
})();
