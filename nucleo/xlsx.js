/* xlsx.js — Lector mínimo de libros .xlsx (Office Open XML) sin dependencias.

   Lee VALORES (con el resultado cacheado de las fórmulas) de las hojas de un libro: números,
   textos (compartidos, en línea o de fórmula), booleanos y errores (#N/A...). No interpreta
   estilos ni fechas: una fecha llega como su número de serie de Excel.

   La descompresión se inyecta, para que el mismo código funcione en Node y en el navegador:
     - Node:       inflarNode   (zlib.inflateRawSync)
     - Navegador:  inflarNavegador (DecompressionStream("deflate-raw"))
   Ambas devuelven una promesa de Uint8Array.

   API:
     const libro = await FCXlsx.abrir(bytes, inflar);   // bytes: Uint8Array / ArrayBuffer
     libro.hojas                       → ["Datos2026", "Ocup2026", ...]
     await libro.filas("Datos2026")    → [[celda, celda, ...], ...]  (fila 1 = índice 0)
   Celda: number | string | boolean | null | { error: "#N/A" }.

   Seguridad: solo se leen las partes que se piden; los tamaños declarados se validan y el
   tamaño descomprimido se limita (defensa ante ficheros malformados o "zip bombs").

   Funciona en el navegador (window.FCXlsx) y en Node (module.exports). */
(function (raiz, fabrica) {
  "use strict";
  if (typeof module === "object" && module.exports) module.exports = fabrica();
  else raiz.FCXlsx = fabrica();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var MAX_PARTE = 512 * 1024 * 1024;   // límite de una parte descomprimida (bytes)
  var FIRMA_EOCD = 0x06054b50, FIRMA_CENTRAL = 0x02014b50, FIRMA_LOCAL = 0x04034b50;

  function ErrorXlsx(mensaje) {
    var e = new Error(mensaje); e.name = "ErrorXlsx"; return e;
  }

  function aBytes(datos) {
    if (datos instanceof Uint8Array) return datos;
    if (datos instanceof ArrayBuffer) return new Uint8Array(datos);
    if (datos && datos.buffer instanceof ArrayBuffer) return new Uint8Array(datos.buffer, datos.byteOffset, datos.byteLength);
    throw ErrorXlsx("Se esperaban los bytes del fichero (Uint8Array o ArrayBuffer)");
  }

  /* ---------------- ZIP ---------------- */

  function u16(b, i) { return b[i] | (b[i + 1] << 8); }
  function u32(b, i) { return (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0; }

  /** Índice del zip: nombre de parte → {metodo, comprimido, tamano, local}. */
  function indiceZip(b) {
    var fin = -1;
    for (var i = b.length - 22; i >= Math.max(0, b.length - 22 - 65535); i--) {
      if (u32(b, i) === FIRMA_EOCD) { fin = i; break; }
    }
    if (fin < 0) throw ErrorXlsx("El fichero no es un .xlsx válido (no es un zip)");
    var total = u16(b, fin + 10), pos = u32(b, fin + 16), partes = {};
    if (total === 0xffff || pos === 0xffffffff) throw ErrorXlsx("Formato zip64 no admitido");
    var decoder = new TextDecoder("utf-8");
    for (var n = 0; n < total; n++) {
      if (pos + 46 > b.length || u32(b, pos) !== FIRMA_CENTRAL) throw ErrorXlsx("Directorio del zip dañado");
      var lNombre = u16(b, pos + 28), lExtra = u16(b, pos + 30), lComent = u16(b, pos + 32);
      var nombre = decoder.decode(b.subarray(pos + 46, pos + 46 + lNombre));
      partes[nombre] = { metodo: u16(b, pos + 10), comprimido: u32(b, pos + 20), tamano: u32(b, pos + 24), local: u32(b, pos + 42) };
      pos += 46 + lNombre + lExtra + lComent;
    }
    return partes;
  }

  /** Bytes descomprimidos de una parte del zip. */
  function extraer(b, parte, inflar) {
    var p = parte.local;
    if (p + 30 > b.length || u32(b, p) !== FIRMA_LOCAL) return Promise.reject(ErrorXlsx("Cabecera local del zip dañada"));
    var inicio = p + 30 + u16(b, p + 26) + u16(b, p + 28), datos = b.subarray(inicio, inicio + parte.comprimido);
    if (inicio + parte.comprimido > b.length) return Promise.reject(ErrorXlsx("Parte del zip truncada"));
    if (parte.tamano > MAX_PARTE) return Promise.reject(ErrorXlsx("Parte del zip demasiado grande"));
    if (parte.metodo === 0) return Promise.resolve(datos);
    if (parte.metodo !== 8) return Promise.reject(ErrorXlsx("Método de compresión no admitido: " + parte.metodo));
    return Promise.resolve(inflar(datos)).then(function (salida) {
      salida = aBytes(salida);
      if (salida.length !== parte.tamano) throw ErrorXlsx("Tamaño descomprimido inesperado (fichero dañado)");
      return salida;
    });
  }

  /* ---------------- XML ---------------- */

  var ENTIDADES = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'" };

  /** Decodifica entidades XML y los escapes _xHHHH_ de Office. */
  function texto(s) {
    return s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-z]+);/g, function (todo, e) {
      if (e[0] === "#") return String.fromCodePoint(e[1] === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
      return Object.prototype.hasOwnProperty.call(ENTIDADES, e) ? ENTIDADES[e] : todo;
    }).replace(/_x([0-9A-Fa-f]{4})_/g, function (todo, h) { return String.fromCharCode(parseInt(h, 16)); });
  }

  function atributos(etiqueta) {
    var r = {}, re = /([\w:]+)\s*=\s*"([^"]*)"/g, m;
    while ((m = re.exec(etiqueta))) r[m[1]] = texto(m[2]);
    return r;
  }

  /** Texto de un elemento <si> o <is>: concatena los <t>, sin la fonética (<rPh>). */
  function textoRico(xml) {
    var limpio = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, ""), partes = [], re = /<t\b[^>]*>([\s\S]*?)<\/t>|<t\b[^>]*\/>/g, m;
    while ((m = re.exec(limpio))) partes.push(m[1] ? texto(m[1]) : "");
    return partes.join("");
  }

  function compartidas(xml) {
    var lista = [], re = /<si\b[^>]*>([\s\S]*?)<\/si>|<si\b[^>]*\/>/g, m;
    while ((m = re.exec(xml))) lista.push(m[1] ? textoRico(m[1]) : "");
    return lista;
  }

  /** Columna (0..) de una referencia "AB12". */
  function columna(ref) {
    var c = 0;
    for (var i = 0; i < ref.length; i++) {
      var k = ref.charCodeAt(i);
      if (k < 65 || k > 90) break;
      c = c * 26 + (k - 64);
    }
    return c - 1;
  }

  function valorCelda(attrs, cuerpo, tabla) {
    var tipo = attrs.t || "n";
    if (tipo === "inlineStr") { var is = /<is\b[^>]*>([\s\S]*?)<\/is>/.exec(cuerpo); return is ? textoRico(is[1]) : ""; }
    var mv = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(cuerpo);
    if (!mv) return null;
    var v = texto(mv[1]);
    if (tipo === "s") {
      var idx = parseInt(v, 10);
      if (!(idx >= 0 && idx < tabla.length)) throw ErrorXlsx("Referencia a texto compartido inexistente: " + v);
      return tabla[idx];
    }
    if (tipo === "str") return v;
    if (tipo === "b") return v === "1";
    if (tipo === "e") return { error: v };
    if (v.trim() === "") return null;
    var num = Number(v);
    if (!isFinite(num)) throw ErrorXlsx("Valor numérico no válido: " + v);
    return num;
  }

  /** Filas de la hoja (matriz densa; las filas y celdas ausentes quedan como null). */
  function filasHoja(xml, tabla) {
    var filas = [], reFila = /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g, mf, siguiente = 0;
    var reCelda = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    while ((mf = reFila.exec(xml))) {
      var af = atributos(mf[1]), r = af.r ? parseInt(af.r, 10) - 1 : siguiente;
      siguiente = r + 1;
      while (filas.length < r) filas.push([]);
      var fila = [], mc, col = 0;
      reCelda.lastIndex = 0;
      while (mf[2] && (mc = reCelda.exec(mf[2]))) {
        var ac = atributos(mc[1]);
        col = ac.r ? columna(ac.r) : col;
        while (fila.length < col) fila.push(null);
        fila[col] = valorCelda(ac, mc[2] || "", tabla);
        col++;
      }
      filas[r] = fila;
    }
    return filas;
  }

  /* ---------------- Libro ---------------- */

  function rutaParte(objetivo) {
    var t = objetivo.replace(/\\/g, "/");
    if (t[0] === "/") return t.slice(1);
    return ("xl/" + t).replace(/\/\.\//g, "/");
  }

  /**
   * Abre un libro .xlsx.
   * @param {Uint8Array|ArrayBuffer} datos Bytes del fichero.
   * @param {function(Uint8Array): (Uint8Array|Promise<Uint8Array>)} inflar Descompresor deflate "raw".
   * @returns {Promise<{hojas: string[], filas: function(string): Promise<Array<Array>>}>}
   */
  function abrir(datos, inflar) {
    if (typeof inflar !== "function") return Promise.reject(ErrorXlsx("Falta la función de descompresión"));
    var b, partes;
    try { b = aBytes(datos); partes = indiceZip(b); } catch (e) { return Promise.reject(e); }
    var decoder = new TextDecoder("utf-8");
    function xml(nombre, opcional) {
      if (!partes[nombre]) return opcional ? Promise.resolve(null) : Promise.reject(ErrorXlsx("Falta la parte " + nombre + " (¿es un .xlsx?)"));
      return extraer(b, partes[nombre], inflar).then(function (x) { return decoder.decode(x); });
    }
    return Promise.all([xml("xl/workbook.xml"), xml("xl/_rels/workbook.xml.rels"), xml("xl/sharedStrings.xml", true)])
      .then(function (r) {
        var rels = {}, re = /<Relationship\b([^>]*?)\/?>/g, m;
        while ((m = re.exec(r[1]))) { var a = atributos(m[1]); rels[a.Id] = rutaParte(a.Target); }
        var hojas = [], rutas = {}, reH = /<sheet\b([^>]*?)\/?>/g;
        while ((m = reH.exec(r[0]))) {
          var ah = atributos(m[1]), id = ah["r:id"];
          if (!id) Object.keys(ah).forEach(function (k) { if (/:id$/.test(k)) id = ah[k]; });
          hojas.push(ah.name); rutas[ah.name] = rels[id];
        }
        var tabla = r[2] ? compartidas(r[2]) : [];
        return {
          hojas: hojas,
          filas: function (nombre) {
            if (!rutas[nombre]) return Promise.reject(ErrorXlsx("El libro no tiene la hoja '" + nombre + "'. Hojas: " + hojas.join(", ")));
            return xml(rutas[nombre]).then(function (x) { return filasHoja(x, tabla); });
          }
        };
      });
  }

  /** Descompresor para Node (zlib). */
  function inflarNode(datos) {
    return require("zlib").inflateRawSync(datos, { maxOutputLength: MAX_PARTE });
  }

  /** Descompresor para el navegador (DecompressionStream). */
  function inflarNavegador(datos) {
    var flujo = new Blob([datos]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    return new Response(flujo).arrayBuffer().then(function (ab) { return new Uint8Array(ab); });
  }

  return { abrir: abrir, inflarNode: inflarNode, inflarNavegador: inflarNavegador, ErrorXlsx: ErrorXlsx, _interno: { columna: columna, texto: texto } };
});
