(() => {
  "use strict";

  const API_BASE = "/api";
  const q = (sel) => document.querySelector(sel);

  const TIPOS_MOV = {
    venta: { texto: "Venta", clase: "chip aviso" },
    ingreso_ocr: { texto: "Ingreso OCR", clase: "chip ok" },
    alta: { texto: "Alta", clase: "chip ok" },
    baja: { texto: "Baja", clase: "chip mal" },
    stock: { texto: "Ajuste stock", clase: "chip" },
    edicion: { texto: "Edición", clase: "chip" },
    conteo_foto: { texto: "Conteo foto", clase: "chip" },
  };

  const ESTADOS_PRED = {
    agotado: { texto: "Agotado", clase: "chip mal", accion: "Revisar compra hoy" },
    critico: { texto: "Crítico", clase: "chip mal", accion: "Revisar compra hoy" },
    reponer: { texto: "Reponer", clase: "chip aviso", accion: "Revisar cantidad sugerida" },
    ok: { texto: "OK", clase: "chip ok", accion: "Mantener seguimiento" },
    sin_datos: { texto: "Sin datos", clase: "chip", accion: "Revisar manualmente" },
  };

  const ESTADOS_PILOTO = {
    sin_datos: { texto: "Faltan datos", clase: "chip" },
    en_rango: { texto: "Iguala o mejora el promedio", clase: "chip ok" },
    vigilar: { texto: "Vigilar: error superior", clase: "chip aviso" },
    revisar: { texto: "Revisar datos y modelo", clase: "chip mal" },
  };

  const formatoMae = new Intl.NumberFormat("es-CL", { maximumFractionDigits: 3 });
  let pedidoPendiente = null;
  let revisionSeguimiento = 0;

  function nodo(tag, clase, texto) {
    const el = document.createElement(tag);
    if (clase) el.className = clase;
    if (texto !== undefined && texto !== null) el.textContent = String(texto);
    return el;
  }

  function avisar(mensaje, esError = false) {
    const estado = q("#venta-estado");
    if (estado) estado.textContent = mensaje;
    if (typeof window.toast === "function") window.toast(mensaje, esError);
  }

  async function pedirJson(ruta, opciones = {}) {
    const resp = await fetch(API_BASE + ruta, opciones);
    const datos = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(datos.error || `Error ${resp.status}`);
    return datos;
  }

  function formatearFecha(iso) {
    if (!iso) return "—";
    return String(iso).replace("T", " ");
  }

  // ------------------------------------------------------------ select de modelos
  async function cargarModelosVenta() {
    const sel = q("#venta-modelo");
    if (!sel) return;
    const seleccionado = sel.value;
    try {
      const lista = await pedirJson("/celulares");
      sel.replaceChildren();
      if (!lista.length) {
        sel.append(nodo("option", "", "No hay modelos en el catálogo"));
        sel.options[0].value = "";
        return;
      }
      for (const c of lista) {
        const opt = document.createElement("option");
        opt.value = String(c.id);
        opt.textContent = `${c.marca} ${c.nombre} (stock: ${c.cantidad})`;
        sel.append(opt);
      }
      if (seleccionado && lista.some((c) => String(c.id) === seleccionado)) {
        sel.value = seleccionado;
      }
    } catch (e) {
      sel.replaceChildren();
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = "Error al cargar modelos";
      sel.append(opt);
    }
  }

  // ------------------------------------------------------------ historial (ultimas 20)
  async function cargarHistorial() {
    const cuerpo = q("#tabla-movimientos tbody");
    const vacio = q("#movs-vacio");
    if (!cuerpo) return;
    try {
      const lista = await pedirJson("/movimientos?limite=20");
      cuerpo.replaceChildren();
      for (const m of lista) {
        const meta = TIPOS_MOV[m.tipo] || { texto: m.tipo || "Movimiento", clase: "chip" };
        const tr = document.createElement("tr");

        const tdFecha = nodo("td", "", formatearFecha(m.fecha));
        const tdTipo = document.createElement("td");
        tdTipo.append(nodo("span", meta.clase, meta.texto));

        const tdModelo = nodo("td", "", m.nombre || "—");
        const tdAnt = nodo("td", "num", m.anterior != null ? m.anterior : "—");
        const tdNuevo = nodo("td", "num", m.nuevo != null ? m.nuevo : "—");
        const tdDet = nodo("td", "", m.detalle || "—");

        tr.append(tdFecha, tdTipo, tdModelo, tdAnt, tdNuevo, tdDet);
        cuerpo.append(tr);
      }
      if (vacio) vacio.hidden = lista.length > 0;
    } catch (e) {
      avisar("No se pudo cargar el historial: " + e.message, true);
    }
  }

  // ------------------------------------------------------------ prediccion ML
  async function generarPrediccion() {
    const btn = q("#btn-prediccion");
    const cont = q("#res-prediccion");
    const cuerpo = q("#tabla-prediccion tbody");
    const notaMae = q("#pred-nota-mae");
    const chipSim = q("#pred-simulacion");
    if (!btn || !cont || !cuerpo) return;

    btn.disabled = true;
    btn.textContent = "Calculando predicción…";
    try {
      const datos = await pedirJson("/prediccion");
      cont.hidden = false;

      if (chipSim) {
        chipSim.hidden = !datos.datos_simulados;
        chipSim.textContent = datos.datos_simulados
          ? "Historial base simulado (90 días)"
          : "";
      }

      if (notaMae) {
        const ev = datos.evaluacion || {};
        let textoNota = "";
        if (ev.modelos_evaluados > 0) {
          textoNota =
            `Evaluación (últimos ${datos.dias_evaluacion} días): ` +
            `MAE regresión lineal = ${Number(ev.mae_modelo).toFixed(3)} u/día ` +
            `vs promedio simple (${datos.dias_baseline} días previos) = ${Number(ev.mae_promedio).toFixed(3)} u/día.`;
        } else {
          textoNota = "Aún no hay suficientes días de historial para calcular la evaluación comparativa.";
        }
        if (datos.nota_simulacion) {
          textoNota += " " + datos.nota_simulacion;
        }
        notaMae.textContent = textoNota;
      }

      cuerpo.replaceChildren();
      for (const it of datos.items || []) {
        const est = ESTADOS_PRED[it.estado] || { texto: it.estado || "—", clase: "chip" };
        let textoDias = "—";
        if (it.estado === "sin_datos") textoDias = "Sin datos";
        else if (it.estado === "agotado") textoDias = "0 días";
        else if (it.dias_hasta_agotarse == null) textoDias = `> ${datos.horizonte_dias} días`;
        else textoDias = `${it.dias_hasta_agotarse} día(s)`;

        const tr = document.createElement("tr");
        const tdModelo = nodo("td", "modelo", `${it.marca} ${it.modelo}`);
        const tdStock = nodo("td", "num", it.stock_actual);
        const tdVenta = nodo("td", "num", it.venta_diaria != null ? Number(it.venta_diaria).toFixed(2) : "—");
        const tdDias = nodo("td", "num", textoDias);
        const tdFecha = nodo("td", "", it.fecha_agotamiento || "—");
        const tdReorden = nodo("td", "num", it.punto_reorden != null ? it.punto_reorden : "—");
        const tdSug = nodo("td", "num", it.cantidad_sugerida != null ? it.cantidad_sugerida : "—");

        const tdEstado = document.createElement("td");
        tdEstado.append(nodo("span", est.clase, est.texto), nodo("div", "det", est.accion));

        tr.append(tdModelo, tdStock, tdVenta, tdDias, tdFecha, tdReorden, tdSug, tdEstado);
        cuerpo.append(tr);
      }
    } catch (e) {
      avisar("No se pudo generar la predicción: " + e.message, true);
    } finally {
      btn.disabled = false;
      btn.textContent = "Generar predicción de quiebre de stock (ML)";
    }
  }

  // ------------------------------------------------------------ seguimiento del piloto
  async function cargarSeguimiento() {
    const turno = ++revisionSeguimiento;
    const estado = q("#piloto-estado");
    try {
      const datos = await pedirJson("/seguimiento-stock");
      if (turno !== revisionSeguimiento) return;
      const { evaluacion } = datos;
      const mes = datos.inicio_mes.slice(0, 7);
      q("#perdidas-resumen").textContent =
        `${mes}: ${datos.ventas_perdidas_mes} ventas perdidas registradas (${datos.unidades_pedidas_mes} unidades pedidas). ` +
        `Línea base estimada: ${datos.linea_base_mensual} al mes. Meta del piloto: máximo ${datos.meta_mensual} al mes.`;
      const ultimas = datos.ventas_perdidas_recientes;
      q("#perdidas-recientes").hidden = !ultimas.length;
      q("#tabla-perdidas tbody").replaceChildren(...ultimas.map((p) => {
        const fila = nodo("tr");
        fila.append(nodo("td", "", p.fecha), nodo("td", "", p.modelo),
          nodo("td", "num", p.cantidad), nodo("td", "num", p.stock));
        return fila;
      }));

      const fecha = q("#jornada-fecha");
      fecha.min = datos.inicio_piloto;
      fecha.max = datos.ultima_fecha_confirmable;
      const puedeConfirmar = fecha.min <= fecha.max;
      if (puedeConfirmar && !fecha.value && evaluacion.ultima_jornada !== fecha.max) fecha.value = fecha.max;
      fecha.disabled = !puedeConfirmar;
      q("#btn-confirmar-jornada").disabled = !puedeConfirmar;
      estado.textContent = `${evaluacion.jornadas_confirmadas} jornadas confirmadas desde ${datos.inicio_piloto}. ` +
        (puedeConfirmar ? `Se necesitan al menos ${evaluacion.jornadas_minimas} jornadas útiles por modelo.`
          : "Podrás confirmar la primera jornada a partir de mañana.");
      q("#piloto-politica").textContent =
        `Revisar cada ${evaluacion.dias_revision} días el error absoluto medio (MAE) de las últimas ` +
        `${evaluacion.dias_evaluacion} jornadas útiles frente al promedio de las ${evaluacion.dias_baseline} anteriores. ` +
        `Meta técnica propuesta: MAE de hasta ${formatoMae.format(evaluacion.mae_maximo)} unidades/día por modelo. ` +
        `Si el MAE supera al promedio en dos cortes semanales, revisar los datos y el modelo. ` +
        `Reentrenamiento previsto cada ${evaluacion.dias_reentrenamiento} días con datos suficientes.`;

      q("#res-evaluacion-piloto").hidden = !evaluacion.items.length;
      q("#tabla-evaluacion-piloto tbody").replaceChildren(...evaluacion.items.map((it) => {
        const meta = ESTADOS_PILOTO[it.estado];
        const fila = nodo("tr");
        const fechaCorte = it.mae_modelo == null ? "—" : it.fecha_corte;
        const etiqueta = nodo("td");
        etiqueta.append(nodo("span", meta.clase, meta.texto));
        if (it.cumple_meta != null) etiqueta.append(nodo("div", "det", it.cumple_meta ? "Dentro de la meta técnica" : "Fuera de la meta técnica"));
        if (it.estado === "revisar") etiqueta.append(nodo("div", "det", `Corte previo: ${it.fecha_corte_previo}`));
        fila.append(nodo("td", "modelo", it.modelo), nodo("td", "num", it.jornadas), nodo("td", "", fechaCorte),
          nodo("td", "num", it.mae_modelo == null ? "—" : formatoMae.format(it.mae_modelo)),
          nodo("td", "num", it.mae_promedio == null ? "—" : formatoMae.format(it.mae_promedio)), etiqueta);
        return fila;
      }));
    } catch (e) {
      if (turno !== revisionSeguimiento) return;
      const mensaje = "No se pudo cargar el seguimiento: " + e.message;
      estado.textContent = mensaje;
      q("#perdidas-resumen").textContent = mensaje;
      q("#perdidas-recientes").hidden = true;
      q("#res-evaluacion-piloto").hidden = true;
    }
  }

  async function confirmarJornada(ev) {
    ev.preventDefault();
    const fecha = q("#jornada-fecha");
    const btn = q("#btn-confirmar-jornada");
    const estado = q("#piloto-estado");
    btn.disabled = true;
    try {
      const res = await pedirJson("/jornadas-confirmadas", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fecha: fecha.value }),
      });
      fecha.value = "";
      await cargarSeguimiento();
      estado.prepend(`Jornada ${res.fecha} confirmada. `);
    } catch (e) {
      estado.textContent = e.message;
    } finally {
      btn.disabled = fecha.disabled;
    }
  }

  // ------------------------------------------------------------ venta
  async function enviarVenta(ev) {
    ev.preventDefault();
    const sel = q("#venta-modelo");
    const inp = q("#venta-cantidad");
    const btn = q("#btn-vender");
    const btnPerdida = q("#btn-venta-perdida");
    if (!sel || !inp || !btn || !btnPerdida || btn.disabled) return;
    const ventaPerdida = ev.submitter === btnPerdida;

    const celularId = Number(sel.value);
    const cantidad = Number(inp.value);
    if (!Number.isInteger(celularId) || celularId <= 0) {
      avisar("Selecciona un modelo válido.", true);
      return;
    }
    if (!Number.isInteger(cantidad) || cantidad <= 0) {
      avisar("La cantidad debe ser un entero mayor que 0.", true);
      return;
    }

    btn.disabled = btnPerdida.disabled = true;
    try {
      const datos = { celular_id: celularId, cantidad };
      if (ventaPerdida) {
        if (!pedidoPendiente || pedidoPendiente.celular_id !== celularId || pedidoPendiente.cantidad !== cantidad) {
          const bloques = crypto.getRandomValues(new Uint32Array(4));
          const id = Array.from(bloques, (n) => n.toString(16).padStart(8, "0")).join("");
          pedidoPendiente = { ...datos, operacion_id: id };
        }
        datos.operacion_id = pedidoPendiente.operacion_id;
      }
      const res = await pedirJson(ventaPerdida ? "/ventas-perdidas" : "/ventas", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(datos),
      });
      inp.value = "1";
      if (ventaPerdida) {
        pedidoPendiente = null;
        avisar(`Venta perdida registrada: ${res.cantidad} × ${res.modelo} (stock: ${res.stock}).`);
        await cargarSeguimiento();
        return;
      }
      avisar(`Venta registrada: ${res.cantidad} × ${res.modelo} (stock restante: ${res.stock_nuevo}).`);
      if (typeof window.cargar === "function") await window.cargar();
      await Promise.all([cargarModelosVenta(), cargarHistorial()]);
      const resPred = q("#res-prediccion");
      if (resPred && !resPred.hidden) await generarPrediccion();
    } catch (e) {
      avisar(e.message, true);
    } finally {
      btn.disabled = btnPerdida.disabled = false;
    }
  }

  // ------------------------------------------------------------ arranque
  function iniciar() {
    const formVenta = q("#form-venta");
    const btnPred = q("#btn-prediccion");
    const btnRefrescar = q("#btn-refrescar-movs");
    const selModelo = q("#venta-modelo");

    if (formVenta) formVenta.addEventListener("submit", enviarVenta);
    if (btnPred) btnPred.addEventListener("click", generarPrediccion);
    if (btnRefrescar) btnRefrescar.addEventListener("click", () => {
      cargarHistorial();
      cargarModelosVenta();
    });
    if (selModelo) selModelo.addEventListener("focus", cargarModelosVenta);
    q("#form-jornada")?.addEventListener("submit", confirmarJornada);
    q("#btn-refrescar-piloto")?.addEventListener("click", cargarSeguimiento);

    cargarModelosVenta();
    cargarHistorial();
    if (q("#form-jornada")) cargarSeguimiento();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", iniciar);
  } else {
    iniciar();
  }
})();
