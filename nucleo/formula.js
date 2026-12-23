/* formula.js — Evaluador SEGURO de las fórmulas de partida (sin eval ni Function).

   Sustituye al `Function(...)` de la app de Presupuestos con un analizador propio que da
   EXACTAMENTE el mismo resultado para toda fórmula válida (requisito para que el forecast
   inicial cuadre al céntimo con el presupuesto):

   - Referencias `[Nombre de partida]` → total anual de esa partida (o 0 si no existe).
   - Decimales con coma o punto (la coma se trata como punto, igual que Presupuestos).
   - Operadores + − × ÷ y paréntesis, con la precedencia aritmética habitual.
   - Fórmula vacía → null. Fórmula inválida → null. Resultado NaN o 0 → 0.

   Funciona en el navegador (window.FCFormula) y en Node (module.exports). */
(function (raiz, fabrica) {
  "use strict";
  if (typeof module === "object" && module.exports) module.exports = fabrica();
  else raiz.FCFormula = fabrica();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // Mismo juego de caracteres permitido que Presupuestos tras sustituir referencias.
  var PERMITIDOS = /^[-+*/().,\d\s]+$/;

  /** Normaliza un nombre de partida: minúsculas, sin tildes, solo [a-z0-9] y espacios. */
  function normalizar(texto) {
    return String(texto).toLowerCase().normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
  }

  /** Sustituye cada [Partida] por su valor entre paréntesis, como hace Presupuestos. */
  function sustituirReferencias(formula, refs) {
    return formula.replace(/\[([^\]]+)\]/g, function (_, nombre) {
      var valor = refs[normalizar(nombre)];
      return "(" + (valor === undefined || valor === null ? 0 : valor) + ")";
    });
  }

  /** Convierte el texto en tokens. Devuelve null si hay algo no reconocido. */
  function tokenizar(texto) {
    var tokens = [], i = 0, NUM = /^(\d+(\.\d*)?|\.\d+)/;
    while (i < texto.length) {
      var c = texto[i];
      if (/\s/.test(c)) { i++; continue; }
      if ("+-*/()".indexOf(c) !== -1) {
        // "--" o "++" sin espacio es un error de sintaxis en JavaScript ("- -3" no): se
        // replica para que una fórmula inválida en Presupuestos también lo sea aquí.
        if ((c === "-" || c === "+") && i > 0 && texto[i - 1] === c) return null;
        tokens.push({ op: c });
        i++; continue;
      }
      var m = NUM.exec(texto.slice(i));
      if (!m) return null;
      tokens.push({ num: parseFloat(m[0]) });
      i += m[0].length;
      if (i < texto.length && texto[i] === ".") return null;   // "1.2.3"
    }
    return tokens;
  }

  /** Analizador descendente recursivo: expr := term (('+'|'-') term)* ... */
  function Analizador(tokens) { this.t = tokens; this.p = 0; }
  Analizador.prototype.ver = function () { return this.t[this.p]; };
  Analizador.prototype.tomar = function () { return this.t[this.p++]; };
  Analizador.prototype.expresion = function () {
    var v = this.termino();
    while (this.ver() && (this.ver().op === "+" || this.ver().op === "-")) {
      var op = this.tomar().op, d = this.termino();
      v = op === "+" ? v + d : v - d;
    }
    return v;
  };
  Analizador.prototype.termino = function () {
    var v = this.unario();
    while (this.ver() && (this.ver().op === "*" || this.ver().op === "/")) {
      var op = this.tomar().op, d = this.unario();
      v = op === "*" ? v * d : v / d;
    }
    return v;
  };
  Analizador.prototype.unario = function () {
    var t = this.ver();
    if (t && (t.op === "-" || t.op === "+")) { this.tomar(); var v = this.unario(); return t.op === "-" ? -v : +v; }
    return this.primario();
  };
  Analizador.prototype.primario = function () {
    var t = this.tomar();
    if (!t) throw new Error("fin inesperado");
    if (t.num !== undefined) return t.num;
    if (t.op === "(") {
      var v = this.expresion(), cierre = this.tomar();
      if (!cierre || cierre.op !== ")") throw new Error("falta ')'");
      return v;
    }
    throw new Error("token inesperado");
  };

  /**
   * Evalúa una fórmula de partida.
   * @param {string} formula Texto de la fórmula (p.ej. "(([Ingresos]-1200000)*0,35)/12").
   * @param {Object<string, number>} refs Totales anuales por nombre normalizado.
   * @returns {number|null} Resultado (NaN y 0 → 0); null si está vacía o es inválida.
   */
  function evaluar(formula, refs) {
    if (!formula || !String(formula).trim()) return null;
    var texto = sustituirReferencias(String(formula), refs || {});
    if (!PERMITIDOS.test(texto)) return null;
    var tokens = tokenizar(texto.replace(/,/g, "."));
    if (!tokens || !tokens.length) return null;
    try {
      var a = new Analizador(tokens), v = a.expresion();
      if (a.p !== tokens.length) return null;           // sobran tokens: "2(3)", "2 3"…
      return v || 0;
    } catch (e) {
      return null;
    }
  }

  return { evaluar: evaluar, normalizar: normalizar };
});
