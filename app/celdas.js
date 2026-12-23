/* celdas.js — Edición y teclado de las tablas: flechas para moverse entre celdas editables,
   escribir o Intro para editar, Intro o Tab para aplicar, Escape para dejarlo y Supr para vaciar.
   Celda editable = td[data-editable] con data-texto (valor al editar) y data-c (columna), en una
   tr[data-f] (fila). Los botones con data-accion y data-id avisan a `alAccion`. */
(function () {
  "use strict";

  var nodo = window.FCApp.nodo;

  function vecina(td, dx, dy) {
    var tr = td.parentElement, i = td.cellIndex;
    if (dy) { for (tr = dy > 0 ? tr.nextElementSibling : tr.previousElementSibling; tr; tr = dy > 0 ? tr.nextElementSibling : tr.previousElementSibling) if (tr.cells[i].dataset.editable) return tr.cells[i]; return td; }
    for (i += dx; i > 0 && i < tr.cells.length; i += dx) if (tr.cells[i].dataset.editable) return tr.cells[i];
    return td;
  }

  /** Convierte la celda en un campo; `alAplicar(texto)` solo si se ha cambiado algo. */
  function editar(td, inicial, alAplicar) {
    if (td.querySelector("input")) return;
    var antes = td.dataset.texto || "", visible = td.textContent, campo = nodo("input"), hecho = false;
    campo.type = "text"; campo.size = 6; campo.value = inicial === undefined ? antes : inicial; campo.setAttribute("aria-label", "Nuevo valor");
    td.textContent = ""; td.appendChild(campo); campo.focus();
    if (inicial === undefined) campo.select();
    var terminar = function (aplicar) {
      if (hecho) return;
      hecho = true;
      var texto = campo.value.trim();
      td.textContent = visible; td.focus();
      if (aplicar && texto !== antes) alAplicar(texto);
    };
    campo.addEventListener("keydown", function (e) {
      e.stopPropagation();
      if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); terminar(true); }
      if (e.key === "Escape") terminar(false);
    });
    campo.addEventListener("blur", function () { terminar(true); });
  }

  var FLECHAS = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };

  /** Conecta ratón y teclado: `alAccion(accion, id)` y `alEditar(idFila, idColumna, texto)`. */
  function conectar(cont, alAccion, alEditar) {
    var abrir = function (td, inicial) { var f = td.parentElement.dataset.f, c = td.dataset.c; editar(td, inicial, function (texto) { alEditar(f, c, texto); }); };
    cont.addEventListener("click", function (e) {
      var b = e.target.closest("button[data-accion]");
      if (b) { alAccion(b.dataset.accion, b.dataset.id); return; }
      var td = e.target.closest("td[data-editable]");
      if (td && !td.querySelector("input")) td.focus();
    });
    cont.addEventListener("dblclick", function (e) { var td = e.target.closest("td[data-editable]"); if (td) abrir(td); });
    cont.addEventListener("keydown", function (e) {
      var td = e.target.closest("td[data-editable]");
      if (!td || e.ctrlKey || e.metaKey || e.altKey) return;
      if (FLECHAS[e.key]) { e.preventDefault(); vecina(td, FLECHAS[e.key][0], FLECHAS[e.key][1]).focus(); }
      else if (e.key === "Enter" || e.key === "F2") { e.preventDefault(); abrir(td); }
      else if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); alEditar(td.parentElement.dataset.f, td.dataset.c, ""); }
      else if (e.key.length === 1 && /[\d+\-,.(\[]/.test(e.key)) { e.preventDefault(); abrir(td, e.key); }
    });
  }

  function enfocar(cont, idFila, idColumna) {
    var td = cont.querySelector('tr[data-f="' + CSS.escape(idFila) + '"] td[data-c="' + CSS.escape(idColumna) + '"]');
    if (td && td.dataset.editable) td.focus({ preventScroll: true });
  }

  window.FCCeldas = { conectar: conectar, enfocar: enfocar };
})();
