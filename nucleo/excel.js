/* excel.js — Generador de libros .xlsx a partir de modelos de tabla (informes.js).

   - Sin librerías externas: SpreadsheetML escrito a mano y empaquetado en zip.
   - Importes como valores con todos sus decimales; totales, márgenes, diferencias y ratios
     como FÓRMULAS de Excel con su valor ya calculado, para que el libro siga vivo.
   - Color de origen de cada celda (cierre, avance, manual, criterio cambiado) y leyenda.
   - Funciona en Node (CLI, con zlib) y en el navegador (descarga, con CompressionStream).

   Uso: var bytes = FCExcel.zip(FCExcel.partes(modelos), FCExcel.comprimirNode); */
(function (raiz, fabrica) {
  "use strict";
  if (typeof module === "object" && module.exports) module.exports = fabrica();
  else raiz.FCExcel = fabrica();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var codificador = new TextEncoder();
  var MAX_NOMBRE_HOJA = 31;
  var FORMATOS = {
    importe: '#,##0;[Red]-#,##0;"-"',
    importe2: '#,##0.00;[Red]-#,##0.00;"-"',
    entero: '#,##0;[Red]-#,##0;"-"',
    pct: '0.0%;[Red]-0.0%;"-"'
  };
  // Colores de origen (ARGB), los mismos que la pantalla (hoja_fc.html).
  var COLOR_ORIGEN = { cierre: "FFD9D9D9", avance: "FFDDEBF7", manual: "FFFFE699", criterio: "FFFFF2CC" };
  var COLOR_FILA = { total: "FFF2F2F2", margen: "FFE2EFDA" };
  var COLOR_CABECERA = "FF1F3864";

  function ErrorExcel(mensaje) { var e = new Error(mensaje); e.name = "ErrorExcel"; return e; }

  /* ---------------- Utilidades ---------------- */

  // Caracteres no válidos en XML 1.0 (controles salvo tab, salto y retorno).
  var NO_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;
  function esc(texto) {
    return String(texto).replace(NO_XML, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  /** Índice de columna (0 = A) → letras de Excel. */
  function columna(i) {
    var s = "", n = i + 1;
    while (n > 0) { var r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = (n - 1 - r) / 26; }
    return s;
  }

  /** Nombres de hoja válidos y únicos (máx. 31 caracteres, sin []:*?/\). */
  function nombresHoja(modelos) {
    var usados = {}, mapa = {};
    modelos.forEach(function (m, i) {
      if (Object.prototype.hasOwnProperty.call(mapa, m.hoja)) throw ErrorExcel("Hoja repetida en el libro: " + m.hoja);
      var base = String(m.hoja || "Hoja").replace(/[\[\]:*?\/\\]/g, " ").replace(/^'+|'+$/g, "").trim().slice(0, MAX_NOMBRE_HOJA) || "Hoja";
      var nombre = base, n = 2;
      while (usados[nombre.toLowerCase()] || nombre.toLowerCase() === "history") {
        var suf = " (" + n++ + ")";
        nombre = base.slice(0, MAX_NOMBRE_HOJA - suf.length) + suf;
      }
      usados[nombre.toLowerCase()] = true;
      mapa[m.hoja] = nombre;
    });
    return mapa;
  }

  /* ---------------- Estilos ---------------- */

  function crearEstilos() {
    var E = { fuentes: [], rellenos: ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'],
      formatos: [], xfs: [], claves: {} };
    var indice = function (lista, clave, xml) {
      if (E.claves[clave] === undefined) { E.claves[clave] = lista.length; lista.push(xml); }
      return E.claves[clave];
    };
    E.fuente = function (negrita, color, tam) {
      return indice(E.fuentes, "f|" + !!negrita + "|" + (color || "") + "|" + (tam || 10),
        "<font>" + (negrita ? "<b/>" : "") + '<sz val="' + (tam || 10) + '"/>' + (color ? '<color rgb="' + color + '"/>' : "") + '<name val="Calibri"/></font>');
    };
    E.relleno = function (color) {
      return color ? indice(E.rellenos, "r|" + color, '<fill><patternFill patternType="solid"><fgColor rgb="' + color + '"/></patternFill></fill>') : 0;
    };
    E.formato = function (clave) {
      if (!clave || clave === "texto") return 0;
      if (!FORMATOS[clave]) throw ErrorExcel("Formato desconocido: " + clave);
      return 164 + indice(E.formatos, "n|" + clave, '<numFmt numFmtId="' + (164 + E.formatos.length) + '" formatCode="' + esc(FORMATOS[clave]) + '"/>');
    };
    E.xf = function (o) {
      var fu = E.fuente(o.negrita, o.colorTexto, o.tam), re = E.relleno(o.relleno), nf = E.formato(o.formato);
      var clave = ["x", fu, re, nf, o.alinear || "", o.sangria || 0, o.borde ? 1 : 0].join("|");
      return indice(E.xfs, clave, '<xf numFmtId="' + nf + '" fontId="' + fu + '" fillId="' + re + '" borderId="' + (o.borde ? 1 : 0) +
        '" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment' +
        (o.alinear ? ' horizontal="' + o.alinear + '"' : "") + (o.sangria ? ' indent="' + o.sangria + '"' : "") + "/></xf>");
    };
    E.xf({});   // estilo 0: normal
    return E;
  }

  function estilosXml(E) {
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      (E.formatos.length ? '<numFmts count="' + E.formatos.length + '">' + E.formatos.join("") + "</numFmts>" : "") +
      '<fonts count="' + E.fuentes.length + '">' + E.fuentes.join("") + "</fonts>" +
      '<fills count="' + E.rellenos.length + '">' + E.rellenos.join("") + "</fills>" +
      '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border>' +
      '<border><left/><right/><top/><bottom style="thin"><color rgb="FFD0D7E2"/></bottom><diagonal/></border></borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      '<cellXfs count="' + E.xfs.length + '">' + E.xfs.join("") + "</cellXfs>" +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
  }

  /** Color de fondo de una celda según su origen (o el tipo de fila en totales). */
  function rellenoCelda(fila, celda) {
    if (celda.origen && celda.origen !== "calculado") return COLOR_ORIGEN[celda.origen];
    if (celda.modificado) return COLOR_ORIGEN.criterio;
    return COLOR_FILA[fila.tipo] || null;
  }

  /* ---------------- Hojas ---------------- */

  /** Posición de cada fila y columna de cada modelo, para traducir referencias. */
  function plano(modelo) {
    // título + cabecera + leyenda + hueco + fila de bloques de columnas (si los hay) + títulos
    var cabecera = 1 + modelo.cabecera.length + (modelo.leyenda.length ? 1 : 0) + 1 + (conBloques(modelo) ? 1 : 0) + 1;
    var filas = {}, columnas = {};
    modelo.columnas.forEach(function (c, i) { columnas[c.clave] = columna(i); });
    modelo.filas.forEach(function (f, i) {
      if (filas[f.id]) throw ErrorExcel("Fila repetida en " + modelo.hoja + ": " + f.id);
      filas[f.id] = cabecera + 1 + i;
    });
    return { filaTitulos: cabecera, filas: filas, columnas: columnas };
  }

  /** ¿Tiene el modelo columnas agrupadas en bloques con título propio (p. ej. un hotel × meses)? */
  function conBloques(modelo) { return modelo.columnas.some(function (c) { return !!c.bloque; }); }

  /** Traduce la fórmula del modelo a sintaxis de Excel. */
  function formulaExcel(formula, modelo, planos, nombres) {
    var dir = function (r) {
      var hoja = r.hoja || modelo.hoja, p = planos[hoja];
      if (!p || !p.filas[r.fila] || !p.columnas[r.col]) throw ErrorExcel("Referencia rota en " + modelo.hoja + ": " + JSON.stringify(r));
      var celda = p.columnas[r.col] + p.filas[r.fila];
      return r.hoja && r.hoja !== modelo.hoja ? "'" + nombres[hoja].replace(/'/g, "''") + "'!" + celda : celda;
    };
    if (formula.op === "lineal") {
      if (!formula.terminos.length) return "0";
      return formula.terminos.map(function (t, i) {
        if (t.signo !== 1 && t.signo !== -1) throw ErrorExcel("Signo no válido en una fórmula de " + modelo.hoja);
        return (t.signo < 0 ? "-" : (i ? "+" : "")) + dir(t.ref);
      }).join("");
    }
    if (formula.op === "rango") return "SUM(" + dir({ fila: formula.fila, col: formula.desde }) + ":" + dir({ fila: formula.fila, col: formula.hasta }) + ")";
    if (formula.op === "cociente") { var d = dir(formula.den); return "IF(" + d + '=0,"",' + dir(formula.num) + "/" + d + ")"; }
    throw ErrorExcel("Fórmula desconocida: " + formula.op);
  }

  function celdaXml(ref, estilo, valor, formula) {
    var f = formula ? "<f>" + esc(formula) + "</f>" : "";
    if (valor === null || valor === undefined || valor === "") {
      return formula ? '<c r="' + ref + '" s="' + estilo + '" t="str">' + f + "<v></v></c>" : '<c r="' + ref + '" s="' + estilo + '"/>';
    }
    if (typeof valor === "number") {
      if (!isFinite(valor)) throw ErrorExcel("Valor no numérico en " + ref);
      return '<c r="' + ref + '" s="' + estilo + '">' + f + "<v>" + valor + "</v></c>";
    }
    return '<c r="' + ref + '" s="' + estilo + '" t="inlineStr"><is><t xml:space="preserve">' + esc(valor) + "</t></is></c>";
  }

  /** Filas de cabecera: título, líneas de contexto, leyenda y títulos de columna. */
  function cabeceraXml(modelo, E, p) {
    var xml = '<row r="1">' + celdaXml("A1", E.xf({ negrita: true, tam: 13, colorTexto: COLOR_CABECERA }), modelo.titulo) + "</row>", r = 1;
    var gris = E.xf({ colorTexto: "FF6B7688" });
    modelo.cabecera.forEach(function (linea) { r++; xml += '<row r="' + r + '">' + celdaXml("A" + r, gris, linea) + "</row>"; });
    if (modelo.leyenda.length) {
      r++;
      xml += '<row r="' + r + '">' + celdaXml("A" + r, gris, "Leyenda:") + modelo.leyenda.map(function (l, i) {
        return celdaXml(columna(i + 1) + r, E.xf({ relleno: l.origen === "calculado" ? null : COLOR_ORIGEN[l.origen], borde: true }), l.texto);
      }).join("") + "</row>";
    }
    var titulo = E.xf({ negrita: true, colorTexto: "FFFFFFFF", relleno: COLOR_CABECERA, alinear: "center" });
    if (conBloques(modelo)) {
      var rb = p.filaTitulos - 1, estiloBloque = E.xf({ negrita: true, colorTexto: COLOR_CABECERA, alinear: "center" });
      xml += '<row r="' + rb + '">' + modelo.columnas.map(function (c, i) { return c.bloque ? celdaXml(columna(i) + rb, estiloBloque, c.bloque) : ""; }).join("") + "</row>";
    }
    xml += '<row r="' + p.filaTitulos + '">' + modelo.columnas.map(function (c, i) { return celdaXml(columna(i) + p.filaTitulos, titulo, c.titulo); }).join("") + "</row>";
    return xml;
  }

  /**
   * Agrupadores (esquema de Excel): las filas con `grupo` (líneas de un bloque) en nivel 1,
   * con el botón en la fila del bloque, que queda visible al plegar; las columnas con
   * grupo "mes" en nivel 1, con el botón en la columna siguiente (el total del año).
   */
  function esquema(modelo) {
    var filas = modelo.filas.some(function (f) { return !!f.grupo; });
    var cols = modelo.columnas.some(function (c) { return c.grupo === "mes"; });
    return {
      sheetPr: filas || cols ? '<sheetPr><outlinePr summaryBelow="0" summaryRight="1"/></sheetPr>' : "",
      formato: '<sheetFormatPr defaultRowHeight="15"' + (filas ? ' outlineLevelRow="1"' : "") + (cols ? ' outlineLevelCol="1"' : "") + "/>",
      fila: function (f) { return f.grupo ? ' outlineLevel="1"' : ""; },
      col: function (c) { return c.grupo === "mes" ? ' outlineLevel="1"' : ""; }
    };
  }

  function hojaXml(modelo, E, planos, nombres) {
    var p = planos[modelo.hoja], xml = cabeceraXml(modelo, E, p), es = esquema(modelo);
    modelo.filas.forEach(function (f) {
      var r = p.filas[f.id], negrita = f.tipo === "grupo" || f.tipo === "total" || f.tipo === "margen";
      xml += '<row r="' + r + '"' + es.fila(f) + ">";
      modelo.columnas.forEach(function (col, i) {
        var ref = columna(i) + r;
        if (col.clave === "concepto") {
          xml += celdaXml(ref, E.xf({ negrita: negrita, relleno: COLOR_FILA[f.tipo], sangria: f.nivel || 0, borde: true }), f.etiqueta);
          return;
        }
        var c = f.celdas[col.clave];
        if (!c) { xml += celdaXml(ref, E.xf({ relleno: COLOR_FILA[f.tipo], borde: true }), null); return; }
        var fmt = c.formato || (col.formato === "pct" || col.formato === "texto" ? col.formato : (f.formato || col.formato));
        var estilo = E.xf({ negrita: negrita, relleno: rellenoCelda(f, c), formato: fmt, alinear: fmt === "texto" ? "left" : "right", borde: true });
        xml += celdaXml(ref, estilo, c.v, c.formula ? formulaExcel(c.formula, modelo, planos, nombres) : null);
      });
      xml += "</row>";
    });
    var cols = modelo.columnas.map(function (c, i) { return '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + (c.ancho || 12) + '" customWidth="1"' + es.col(c) + "/>"; }).join("");
    var vista = '<sheetViews><sheetView workbookViewId="0"><pane xSplit="1" ySplit="' + p.filaTitulos + '" topLeftCell="B' + (p.filaTitulos + 1) +
      '" activePane="bottomRight" state="frozen"/></sheetView></sheetViews>';
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' + es.sheetPr + vista +
      es.formato + "<cols>" + cols + "</cols><sheetData>" + xml + "</sheetData></worksheet>";
  }

  /* ---------------- Libro ---------------- */

  /**
   * Partes del libro (ficheros del paquete .xlsx) a partir de los modelos de tabla.
   * @param {Object[]} modelos Modelos de informes.js, en el orden de las pestañas.
   * @returns {Array<{nombre: string, datos: Uint8Array}>}
   * @throws {ErrorExcel} Si una referencia no existe, hay hojas o filas repetidas o un valor no es finito.
   */
  function partes(modelos) {
    if (!Array.isArray(modelos) || !modelos.length) throw ErrorExcel("El libro no tiene hojas");
    var nombres = nombresHoja(modelos), planos = {}, E = crearEstilos();
    modelos.forEach(function (m) { planos[m.hoja] = plano(m); });
    var hojas = modelos.map(function (m) { return hojaXml(m, E, planos, nombres); });
    var enc = function (s) { return codificador.encode(s); };
    var ct = "", libro = "", rels = "";
    var salida = hojas.map(function (xml, i) {
      var n = i + 1;
      ct += '<Override PartName="/xl/worksheets/sheet' + n + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>';
      libro += '<sheet name="' + esc(nombres[modelos[i].hoja]) + '" sheetId="' + n + '" r:id="rId' + n + '"/>';
      rels += '<Relationship Id="rId' + n + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + n + '.xml"/>';
      return { nombre: "xl/worksheets/sheet" + n + ".xml", datos: enc(xml) };
    });
    var cab = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
    return [
      { nombre: "[Content_Types].xml", datos: enc(cab + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' + ct +
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>') },
      { nombre: "_rels/.rels", datos: enc(cab + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>') },
      { nombre: "xl/workbook.xml", datos: enc(cab + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' + libro + '</sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>') },
      { nombre: "xl/_rels/workbook.xml.rels", datos: enc(cab + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + rels +
        '<Relationship Id="rId' + (hojas.length + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>') },
      { nombre: "xl/styles.xml", datos: enc(estilosXml(E)) }
    ].concat(salida);
  }

  /* ---------------- Zip ---------------- */

  var TABLA_CRC = (function () {
    var t = new Uint32Array(256);
    for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
    return t;
  })();
  function crc32(b) { var c = -1; for (var i = 0; i < b.length; i++) c = (c >>> 8) ^ TABLA_CRC[(c ^ b[i]) & 0xFF]; return (c ^ -1) >>> 0; }

  function unir(trozos) {
    var total = 0, i; for (i = 0; i < trozos.length; i++) total += trozos[i].length;
    var o = new Uint8Array(total), p = 0; for (i = 0; i < trozos.length; i++) { o.set(trozos[i], p); p += trozos[i].length; }
    return o;
  }

  /** Cabecera zip: campos de 16 y 32 bits en little-endian. */
  function cabeceraZip(firma, campos) {
    var b = []; firma.forEach(function (x) { b.push(x); });
    campos.forEach(function (c) { for (var i = 0; i < c[1]; i++) b.push((c[0] / Math.pow(256, i)) & 0xFF); });
    return new Uint8Array(b);
  }

  /**
   * Empaqueta las partes en un zip (.xlsx). Con `comprimidas` (deflate-raw de cada parte,
   * mismo orden) usa método 8; sin ellas, método 0 (sin comprimir).
   */
  function empaquetar(lista, comprimidas) {
    var locales = [], central = [], desplazamiento = 0;
    lista.forEach(function (parte, i) {
      var nombre = codificador.encode(parte.nombre), crc = crc32(parte.datos), datos = comprimidas ? comprimidas[i] : parte.datos;
      if (desplazamiento + datos.length > 0xFFFFFFFF) throw ErrorExcel("El libro supera 4 GB");
      var comun = [[comprimidas ? 8 : 0, 2], [0, 2], [0x21, 2], [crc, 4], [datos.length, 4], [parte.datos.length, 4], [nombre.length, 2], [0, 2]];
      var local = cabeceraZip([0x50, 0x4b, 0x03, 0x04], [[20, 2], [0x800, 2]].concat(comun));
      locales.push(local, nombre, datos);
      central.push(cabeceraZip([0x50, 0x4b, 0x01, 0x02], [[20, 2], [20, 2], [0x800, 2]].concat(comun, [[0, 2], [0, 2], [0, 2], [0, 4], [desplazamiento, 4]])), nombre);
      desplazamiento += local.length + nombre.length + datos.length;
    });
    var dir = unir(central);
    return unir([unir(locales), dir, cabeceraZip([0x50, 0x4b, 0x05, 0x06], [[0, 2], [0, 2], [lista.length, 2], [lista.length, 2], [dir.length, 4], [desplazamiento, 4], [0, 2]])]);
  }

  /** Zip síncrono; `comprimir(bytes) → bytes` deflate-raw opcional (Node: comprimirNode). */
  function zip(lista, comprimir) {
    return empaquetar(lista, comprimir ? lista.map(function (p) { return comprimir(p.datos); }) : null);
  }

  /** Deflate-raw de Node (zlib). */
  function comprimirNode(bytes) {
    return new Uint8Array(require("zlib").deflateRawSync(bytes, { level: 6 }));
  }

  /** Zip en el navegador: comprime con CompressionStream si existe; si no, sin comprimir. */
  function zipNavegador(lista) {
    if (typeof CompressionStream === "undefined") return Promise.resolve(zip(lista));
    return Promise.all(lista.map(function (p) {
      return new Response(new Blob([p.datos]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer()
        .then(function (b) { return new Uint8Array(b); });
    })).then(function (comprimidas) { return empaquetar(lista, comprimidas); });
  }

  /**
   * Nombre de fichero: FC<año>_<Informe>_<ámbito>_<AAAAMMDD_HHMMSS>.xlsx (sin caracteres
   * problemáticos), para no sobrescribir nunca un libro anterior.
   */
  function nombreFichero(anio, informe, ambito, fecha) {
    var limpio = function (s) { return String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40); };
    var d = fecha || new Date(), dd = function (n) { return (n < 10 ? "0" : "") + n; };
    var ts = d.getFullYear() + dd(d.getMonth() + 1) + dd(d.getDate()) + "_" + dd(d.getHours()) + dd(d.getMinutes()) + dd(d.getSeconds());
    return "FC" + anio + "_" + limpio(informe) + "_" + limpio(ambito) + "_" + ts + ".xlsx";
  }

  return {
    FORMATOS: FORMATOS, COLOR_ORIGEN: COLOR_ORIGEN, ErrorExcel: ErrorExcel,
    partes: partes, zip: zip, zipNavegador: zipNavegador, comprimirNode: comprimirNode, nombreFichero: nombreFichero,
    _interno: { columna: columna, nombresHoja: nombresHoja, formulaExcel: formulaExcel, plano: plano, crc32: crc32 }
  };
});
