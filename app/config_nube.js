/* config_nube.js — Conexión de la aplicación publicada: registro de Azure y sitio de SharePoint.
   Son identificadores públicos de una aplicación de navegador, no secretos (los mismos que usa la
   app de Presupuestos). Los datos solo se leen con el permiso de SharePoint de quien entra. */
(function () {
  "use strict";
  window.FC_NUBE = Object.freeze({
    clientId: "b8b460c9-0535-4974-be26-d059b19c9386",
    tenant: "a5839d11-3ae4-4e46-a6cb-db2abb961dfc",
    scopes: ["https://graph.microsoft.com/Sites.ReadWrite.All", "https://graph.microsoft.com/User.Read"],
    sitio: "sohohoteles.sharepoint.com:/sites/controldegestion:",
    // La lista y la biblioteca son las de la app de Presupuestos.
    listaUsuarios: "Presupuesto_Usuarios",   // quién entra (columna Forecast_Rol) y qué puede hacer
    biblioteca: "Presupuesto_Datos",
    carpeta: "Forecast",                     // con permisos propios: presupuesto inicial, forecast, maestros y versiones
    // Librería de acceso de Microsoft, con su huella: si el fichero cambiara, el navegador no lo ejecuta.
    msal: { url: "https://alcdn.msauth.net/browser/2.38.0/js/msal-browser.min.js", integridad: "sha384-mz+8Q3jA4XBFbnyAsyQegn/0LHvziH7qHLBa9GzcU3HzeWj9J16SXM5S+TsmPBy0" }
  });
})();
