
    import {
      PARAMETROS_BASE,
      asignarLote,
      asignarSolicitud,
      calcularPuntaje,
      calcularTasaConfiabilidad,
      evaluarCompatibilidad,
      rankearCandidatos,
      resolverCascada,
      validarSolicitud,
    } from "file:///home/claude/proto/ciudad-verde-sarm/js/motor.js";
    import { transicionarEstado } from "file:///home/claude/proto/ciudad-verde-sarm/js/estados.js";
    import { actualizarCupoReciclador, validarParametros } from "file:///home/claude/proto/ciudad-verde-sarm/js/parametros.js";
    import { crearHogar, crearReciclador, crearSolicitud } from "file:///home/claude/proto/ciudad-verde-sarm/js/modelo.js";
    import { calcularK2, calcularK3, calcularK6, calcularK7, evaluarMetas, calcularIndicadores } from "file:///home/claude/proto/ciudad-verde-sarm/js/indicadores.js";
    import { auditarLote, convertirACSV, probabilidadTeorica, simularCascada } from "file:///home/claude/proto/ciudad-verde-sarm/js/experimentos.js";
    import { ajustePotencia, fechaSabadoDesde } from "file:///home/claude/proto/ciudad-verde-sarm/js/utilidades.js";
    import { crearMulberry32 } from "file:///home/claude/proto/ciudad-verde-sarm/js/prng.js";

    const parametros = {
      ...PARAMETROS_BASE,
      k: 3,
      distanciaAdyacenciaKm: 2,
      pesos: { P: 0.40, H: 0.30, E: 0.20, R: 0.10 },
    };
    const materialesCompletos = ["papel", "plástico", "vidrio", "metal"];

    function hogar(id = "H1", microzona = "San Eduardo") {
      return crearHogar({
        id,
        microzona,
        alias: `Hogar ${id}`,
        referenciaEntrega: "Frente al parque",
        consentimiento: true,
      });
    }

    function reciclador(id, opciones = {}) {
      return crearReciclador({
        id,
        nombre: opciones.nombre || id,
        microzona: opciones.microzona || "San Eduardo",
        materiales: opciones.materiales || materialesCompletos,
        franja: opciones.franja || { dia: "sábado", inicio: "08:00", fin: "12:00" },
        cupo: opciones.cupo ?? 26,
        activo: opciones.activo ?? true,
        asignacionesHistoricas: opciones.asignacionesHistoricas ?? 0,
        tasaConfiabilidad: opciones.tasaConfiabilidad ?? 0.70,
      });
    }

    function solicitud(id = "S1", opciones = {}) {
      return crearSolicitud({
        id,
        hogarId: opciones.hogarId || "H1",
        materiales: opciones.materiales || ["papel"],
        bolsas: opciones.bolsas ?? 1,
        franja: opciones.franja || { dia: "sábado", inicio: "08:00", fin: "12:00" },
        fechaServicio: opciones.fechaServicio || "2026-11-21",
        estado: opciones.estado || "VALIDADA",
        registradaPor: "ciudadano",
      });
    }

    function recicladoresSanEduardo(opciones = {}) {
      return [
        reciclador("R1", opciones.R1 || {}),
        reciclador("R2", { materiales: ["papel", "plástico", "metal"], ...(opciones.R2 || {}) }),
        reciclador("R3", opciones.R3 || {}),
        reciclador("R4", {
          nombre: "Reciclador R4",
          microzona: "Ciudad Jardín",
          ...(opciones.R4 || {}),
        }),
      ];
    }

    function comprobar(condicion, mensaje) {
      if (!condicion) throw new Error(mensaje);
    }

    function crearAsignaciones(recicladorId, cantidad, bolsas = 1, inicio = 0) {
      return Array.from({ length: cantidad }, (_, indice) => ({
        id: `ANT-${recicladorId}-${inicio + indice + 1}`,
        hogarId: "H1",
        materiales: ["papel"],
        bolsas,
        fechaServicio: "2026-11-21",
        franja: { dia: "sábado", inicio: "08:00", fin: "12:00" },
        estado: "ASIGNADA",
        registradaPor: "ciudadano",
        recicladorId,
        intentos: [],
      }));
    }

    function ejecutarPruebas() {
      const pruebas = [];
      const probar = (nombre, funcion) => {
        try {
          funcion();
          pruebas.push({ nombre, correcta: true, detalle: "Resultado esperado: se cumple." });
        } catch (error) {
          pruebas.push({ nombre, correcta: false, detalle: error.message });
        }
      };

      probar("CP-01: San Eduardo con papel se asigna a R1, R2 o R3, nunca a R4", () => {
        const h = hogar();
        const s = solicitud();
        const resultado = asignarSolicitud({ solicitud: s, hogar: h, recicladores: recicladoresSanEduardo(), parametros });
        comprobar(resultado.ok, "Se esperaba una asignación.");
        comprobar(["R1", "R2", "R3"].includes(resultado.candidato.id), `Candidato inesperado: ${resultado.candidato.id}.`);
      });

      probar("CP-02: Microzona C sin recicladores compatibles queda sin disponibilidad", () => {
        const resultado = asignarSolicitud({
          solicitud: solicitud("S-C"), hogar: hogar("H-C", "Microzona C"),
          recicladores: recicladoresSanEduardo(), parametros,
        });
        comprobar(!resultado.ok && resultado.estado === "SIN_DISPONIBILIDAD", "Se esperaba SIN_DISPONIBILIDAD.");
        comprobar(resultado.escalado === true, "Se esperaba escalar al facilitador.");
      });

      probar("CP-02b: Ciudad Jardín (microzona B) se asigna a R4", () => {
        const h = hogar("H-B", "Ciudad Jardín");
        const resultado = asignarSolicitud({
          solicitud: solicitud("S-B", { hogarId: h.id }), hogar: h,
          recicladores: recicladoresSanEduardo(), parametros,
        });
        comprobar(resultado.ok && resultado.candidato.id === "R4", "Se esperaba asignar a R4.");
      });

      probar("CP-03: sin R1 y R3 disponibles, vidrio no tiene candidato en San Eduardo", () => {
        const h = hogar();
        const resultado = asignarSolicitud({
          solicitud: solicitud("S-VIDRIO", { materiales: ["vidrio"] }), hogar: h,
          recicladores: recicladoresSanEduardo({ R1: { activo: false }, R3: { activo: false } }), parametros,
        });
        comprobar(!resultado.ok && resultado.estado === "SIN_DISPONIBILIDAD", "Se esperaba SIN_DISPONIBILIDAD.");
      });

      probar("CP-03b: vidrio se asigna a R1 o R3, nunca a R2 ni R4", () => {
        const h = hogar();
        const resultado = asignarSolicitud({
          solicitud: solicitud("S-VIDRIO-ACTIVO", { materiales: ["vidrio"] }), hogar: h,
          recicladores: recicladoresSanEduardo(), parametros,
        });
        comprobar(resultado.ok && ["R1", "R3"].includes(resultado.candidato.id), "Se esperaba R1 o R3.");
      });

      probar("CP-04: una franja de domingo no coincide con la disponibilidad del sábado", () => {
        const h = hogar();
        const resultado = asignarSolicitud({
          solicitud: solicitud("S-DOM", { franja: { dia: "domingo", inicio: "08:00", fin: "12:00" } }),
          hogar: h, recicladores: recicladoresSanEduardo(), parametros,
        });
        comprobar(!resultado.ok && resultado.estado === "SIN_DISPONIBILIDAD", "Se esperaba SIN_DISPONIBILIDAD.");
      });

      probar("CP-05: cupos llenos en San Eduardo no asignan a R4", () => {
        const ocupadas = [
          ...crearAsignaciones("R1", 26), ...crearAsignaciones("R2", 26), ...crearAsignaciones("R3", 26),
        ];
        const h = hogar();
        const resultado = asignarSolicitud({
          solicitud: solicitud("S-LLENA"), hogar: h,
          recicladores: recicladoresSanEduardo(), solicitudes: ocupadas, parametros,
        });
        comprobar(!resultado.ok && resultado.estado === "SIN_DISPONIBILIDAD", "Se esperaba SIN_DISPONIBILIDAD.");
        comprobar(resultado.codigo === "CAPACIDAD_AGOTADA", "Se esperaba identificar capacidad agotada.");
      });

      for (const [bolsas, esperado, etiqueta] of [
        [0, false, "VL-0: 0 bolsas se rechazan"],
        [1, true, "VL-1: 1 bolsa se acepta"],
        [4, true, "VL-4: 4 bolsas se aceptan"],
        [5, false, "VL-5: 5 bolsas se rechazan"],
      ]) {
        probar(etiqueta, () => {
          const resultado = validarSolicitud(solicitud(`S-VL-${bolsas}`, { bolsas }), parametros);
          comprobar(resultado.valida === esperado, `Se esperaba valida=${esperado}.`);
        });
      }

      probar("ADY-01: una distancia de 2 km permite Z y asigna P = 0,5", () => {
        const h = hogar("H-ADY", "San Eduardo");
        const s = solicitud("S-ADY", { hogarId: h.id });
        const r = reciclador("R-ADY", { microzona: "Ciudad Jardín" });
        const evaluacion = evaluarCompatibilidad({ solicitud: s, hogar: h, reciclador: r, parametros, distanciaKm: 2 });
        const puntaje = calcularPuntaje({ hogar: h, reciclador: r, distanciaKm: 2, parametros });
        comprobar(evaluacion.condiciones.Z && evaluacion.esAdyacente, "Se esperaba compatibilidad geográfica por adyacencia.");
        comprobar(puntaje.P === 0.5, `Se esperaba P=0,5; se obtuvo ${puntaje.P}.`);
      });

      probar("CP-06: R4 a 1,5 km es compatible y recibe P = 0,5", () => {
        const h = hogar("H-CP06");
        const s = solicitud("S-CP06", { hogarId: h.id });
        const recicladores = recicladoresSanEduardo({ R1: { activo: false }, R2: { activo: false }, R3: { activo: false } });
        const resultado = asignarSolicitud({
          solicitud: s, hogar: h, recicladores, parametros,
          distanciasKm: { [`${h.id}|R4`]: 1.5 },
        });
        comprobar(resultado.ok && resultado.candidato.id === "R4", "Se esperaba R4 como candidato adyacente.");
        comprobar(resultado.puntaje.P === 0.5, `Se esperaba P=0,5; se obtuvo ${resultado.puntaje.P}.`);
      });

      probar("DUP-01: una solicitud ya asignada se rechaza y genera alerta", () => {
        const h = hogar();
        const primera = asignarSolicitud({ solicitud: solicitud("S-DUP"), hogar: h, recicladores: recicladoresSanEduardo(), parametros });
        const segunda = asignarSolicitud({
          solicitud: primera.solicitudActualizada, hogar: h,
          recicladores: recicladoresSanEduardo(), solicitudes: [primera.solicitudActualizada], parametros,
        });
        comprobar(primera.ok, "La primera asignación debía completarse.");
        comprobar(segunda.codigo === "DUPLICADA" && Boolean(segunda.alerta), "Se esperaba rechazo con alerta.");
      });

      probar("CAS-01: el primer rechazo ofrece al siguiente del ranking, nunca a R4", () => {
        const h = hogar();
        const resultado = resolverCascada({
          solicitud: solicitud("S-CAS-01"), hogar: h, recicladores: recicladoresSanEduardo(), parametros,
          respuestasPorReciclador: { R1: "rechazado" }, fecha: "2026-11-19T08:00:00-05:00",
        });
        comprobar(resultado.estado === "ASIGNADA" && resultado.recicladorId === "R2", "Se esperaba la siguiente oferta a R2.");
        comprobar(resultado.intentos.length === 1 && resultado.intentos[0].resultado === "rechazado", "Se esperaba registrar el rechazo de R1.");
      });

      probar("CAS-02a: tres rechazos con k=3 escalan al facilitador", () => {
        const h = hogar();
        const resultado = resolverCascada({
          solicitud: solicitud("S-CAS-02A"), hogar: h, recicladores: recicladoresSanEduardo(), parametros: { ...parametros, k: 3 },
          respuestasPorReciclador: { R1: "rechazado", R2: "rechazado", R3: "rechazado" },
          fecha: "2026-11-19T08:00:00-05:00",
        });
        comprobar(resultado.estado === "SIN_DISPONIBILIDAD" && resultado.escalado, "Se esperaba SIN_DISPONIBILIDAD y escalado.");
        comprobar(resultado.intentos.length === 3, `Se esperaban 3 intentos; se obtuvieron ${resultado.intentos.length}.`);
      });

      probar("CAS-02b: un vencimiento registra el intento y ofrece al siguiente", () => {
        const h = hogar();
        const resultado = resolverCascada({
          solicitud: solicitud("S-CAS-02B"), hogar: h, recicladores: recicladoresSanEduardo(), parametros,
          respuestasPorReciclador: { R1: "vencido" }, fecha: "2026-11-19T10:00:00-05:00",
        });
        comprobar(resultado.estado === "ASIGNADA" && resultado.recicladorId === "R2", "Se esperaba pasar la oferta a R2.");
        comprobar(resultado.intentos[0].resultado === "vencido", "Se esperaba registrar el vencimiento.");
      });

      probar("CAS-02c: con k=2, dos rechazos agotan cascada aunque R3 siga libre", () => {
        const h = hogar();
        const resultado = resolverCascada({
          solicitud: solicitud("S-CAS-02C"), hogar: h, recicladores: recicladoresSanEduardo(), parametros: { ...parametros, k: 2 },
          respuestasPorReciclador: { R1: "rechazado", R2: "rechazado" },
          fecha: "2026-11-19T08:00:00-05:00",
        });
        comprobar(resultado.estado === "SIN_DISPONIBILIDAD" && resultado.escalado, "Se esperaba SIN_DISPONIBILIDAD y escalado.");
        comprobar(resultado.intentos.length === 2, "Se esperaban exactamente dos intentos.");
      });

      probar("CAS-03: el motivo del rechazo queda guardado en el intento", () => {
        const h = hogar();
        const resultado = resolverCascada({
          solicitud: solicitud("S-CAS-03"), hogar: h, recicladores: recicladoresSanEduardo(), parametros,
          respuestasPorReciclador: { R1: "rechazado" },
          motivosPorReciclador: { R1: "Vehículo fuera de servicio" },
          fecha: "2026-11-19T08:00:00-05:00",
        });
        comprobar(resultado.intentos[0].motivo === "Vehículo fuera de servicio", "Se esperaba conservar el motivo del rechazo.");
      });

      probar("CUP-01: lote de 79 solicitudes de una bolsa produce 78 asignadas y una en espera", () => {
        const h = hogar();
        const lote = Array.from({ length: 79 }, (_, indice) => solicitud(`S-CUP1-${indice + 1}`));
        const resultado = asignarLote({ solicitudes: lote, hogares: [h], recicladores: recicladoresSanEduardo(), parametros });
        const reparto = Object.fromEntries(["R1", "R2", "R3", "R4"].map((id) => [
          id, resultado.asignadas.filter((item) => item.recicladorId === id).length,
        ]));
        comprobar(resultado.asignadas.length === 78, `Se esperaban 78 asignadas; se obtuvieron ${resultado.asignadas.length}.`);
        comprobar(resultado.enEspera.length === 1, `Se esperaba 1 en espera; se obtuvieron ${resultado.enEspera.length}.`);
        comprobar(reparto.R1 === 26 && reparto.R2 === 26 && reparto.R3 === 26 && reparto.R4 === 0, `Reparto inesperado: ${JSON.stringify(reparto)}.`);
      });

      probar("CUP-02: lote de 79 solicitudes de dos bolsas produce 60 asignadas y 19 en espera", () => {
        const h = hogar();
        const lote = Array.from({ length: 79 }, (_, indice) => solicitud(`S-CUP2-${indice + 1}`, { bolsas: 2 }));
        const resultado = asignarLote({ solicitudes: lote, hogares: [h], recicladores: recicladoresSanEduardo(), parametros });
        const reparto = ["R1", "R2", "R3"].map((id) => resultado.asignadas.filter((item) => item.recicladorId === id).length);
        comprobar(resultado.asignadas.length === 60, `Se esperaban 60 asignadas; se obtuvieron ${resultado.asignadas.length}.`);
        comprobar(resultado.enEspera.length === 19, `Se esperaban 19 en espera; se obtuvieron ${resultado.enEspera.length}.`);
        comprobar(reparto.every((cantidad) => cantidad === 20), `Se esperaban 20 por reciclador; se obtuvo ${reparto.join("/")}.`);
      });

      probar("CUP-03: 26 recolecciones atendidas de un sábado no bloquean el sábado siguiente", () => {
        const h = hogar();
        const r = recicladoresSanEduardo({ R2: { activo: false }, R3: { activo: false }, R4: { activo: false } });
        const atendidas = crearAsignaciones("R1", 26).map((item) => ({ ...item, estado: "ATENDIDA", fechaServicio: "2026-11-21" }));
        const resultado = asignarSolicitud({
          solicitud: solicitud("S-CUP03", { fechaServicio: "2026-11-28" }), hogar: h,
          recicladores: r, solicitudes: atendidas, parametros,
        });
        comprobar(resultado.ok && resultado.candidato.id === "R1", "Se esperaba que R1 estuviera disponible para la fecha de la semana siguiente.");
      });

      probar("EQ-01: 50 solicitudes de papel/plástico se reparten 17/17/16", () => {
        const h = hogar();
        const lote = Array.from({ length: 50 }, (_, indice) => solicitud(
          `S-EQ-${indice + 1}`, { materiales: [indice % 2 === 0 ? "papel" : "plástico"] }
        ));
        const resultado = asignarLote({ solicitudes: lote, hogares: [h], recicladores: recicladoresSanEduardo(), parametros });
        const reparto = ["R1", "R2", "R3"].map((id) => resultado.asignadas.filter((item) => item.recicladorId === id).length).sort((a, b) => b - a);
        comprobar(JSON.stringify(reparto) === JSON.stringify([17, 17, 16]), `Se esperaba 17/17/16; se obtuvo ${reparto.join("/")}.`);
      });

      probar("EQ-02: un segundo lote favorece a quienes acumularon menos asignaciones históricas", () => {
        const h = hogar();
        const primerLote = asignarLote({
          solicitudes: Array.from({ length: 3 }, (_, indice) => solicitud(`S-EQ2-A-${indice + 1}`)),
          hogares: [h], recicladores: recicladoresSanEduardo({ R2: { activo: false }, R3: { activo: false }, R4: { activo: false } }), parametros,
        });
        const segundoLote = asignarLote({
          solicitudes: Array.from({ length: 3 }, (_, indice) => solicitud(`S-EQ2-B-${indice + 1}`)),
          hogares: [h], recicladores: recicladoresSanEduardo(),
          solicitudesExistentes: primerLote.solicitudesFinales, parametros,
        });
        comprobar(primerLote.asignadas.every((item) => item.recicladorId === "R1"), "Se esperaba cargar el primer historial en R1.");
        comprobar(segundoLote.asignadas.every((item) => item.recicladorId !== "R1"), "El siguiente lote debía compensar a R2/R3, que tenían menos historial.");
      });

      probar("CON-01: la confiabilidad usa atendidas/(atendidas+fallidas) y conserva 0,70 sin resultados", () => {
        const r = reciclador("R-CON", { tasaConfiabilidad: 0.70 });
        const sinResultados = calcularTasaConfiabilidad(r, []);
        const solicitudesFinalizadas = [
          ...Array.from({ length: 9 }, (_, indice) => ({ id: `CON-A-${indice}`, recicladorId: r.id, estado: "ATENDIDA" })),
          { id: "CON-F-1", recicladorId: r.id, estado: "FALLIDA" },
          { id: "CON-P-1", recicladorId: r.id, estado: "CONFIRMADA" },
        ];
        const conResultados = calcularTasaConfiabilidad(r, solicitudesFinalizadas);
        comprobar(sinResultados === 0.70, `Se esperaba conservar 0,70; se obtuvo ${sinResultados}.`);
        comprobar(conResultados === 0.9, `Se esperaba 9/(9+1)=0,9; se obtuvo ${conResultados}.`);
      });

      probar("CON-02: la confiabilidad calculada modifica el orden de candidatos", () => {
        const h = hogar("H-CON02");
        const s = solicitud("S-CON02", { hogarId: h.id });
        const baseAnterior = Array.from({ length: 10 }, (_, indice) => ({
          id: `CON02-H-${indice}`,
          hogarId: h.id,
          materiales: ["papel"],
          bolsas: 1,
          franja: { dia: "sábado", inicio: "08:00", fin: "12:00" },
          fechaServicio: "2026-11-14",
          estado: indice < 9 ? "ATENDIDA" : "FALLIDA",
          recicladorId: "R2",
        }));
        const candidatos = [reciclador("R1", { cupo: 100, asignacionesHistoricas: 10 }), reciclador("R2", { cupo: 100 })];
        const resultado = rankearCandidatos({ solicitud: s, hogar: h, recicladores: candidatos, solicitudes: baseAnterior, parametros });
        comprobar(resultado.compatibles[0]?.reciclador.id === "R2", "Se esperaba que el R2 con tasa calculada de 0,90 quedara primero.");
        comprobar(resultado.compatibles[0]?.puntaje.R === 0.9, `Se esperaba usar R=0,9; se obtuvo ${resultado.compatibles[0]?.puntaje.R}.`);
      });

      probar("EST-01: transición válida cambia estado y crea un evento con responsable y fecha", () => {
        const s = solicitud("S-EST-01", { estado: "REGISTRADA" });
        const resultado = transicionarEstado({
          solicitud: s,
          estadoNuevo: "VALIDADA",
          responsable: "Facilitador",
          fecha: "2026-11-19T08:00:00-05:00",
        });
        comprobar(resultado.ok && resultado.solicitudActualizada.estado === "VALIDADA", "Se esperaba cambiar a VALIDADA.");
        comprobar(resultado.evento.estadoAnterior === "REGISTRADA" && resultado.evento.estadoNuevo === "VALIDADA", "El evento debe conservar ambos estados.");
        comprobar(resultado.evento.responsable === "Facilitador" && Boolean(resultado.evento.fecha), "El evento debe registrar responsable y fecha.");
      });

      probar("EST-02: transición no incluida en B6 se rechaza", () => {
        const s = solicitud("S-EST-02", { estado: "REGISTRADA" });
        const resultado = transicionarEstado({
          solicitud: s,
          estadoNuevo: "ASIGNADA",
          responsable: "Facilitador",
          fecha: "2026-11-19T08:00:00-05:00",
        });
        comprobar(!resultado.ok && resultado.codigo === "TRANSICION_NO_PERMITIDA", "Se esperaba rechazar REGISTRADA → ASIGNADA.");
      });

      probar("EST-03: ASIGNADA → ASIGNADA está permitida para el siguiente intento", () => {
        const s = solicitud("S-EST-03", { estado: "ASIGNADA" });
        const resultado = transicionarEstado({
          solicitud: s,
          estadoNuevo: "ASIGNADA",
          responsable: "Motor de asignación",
          fecha: "2026-11-19T08:00:00-05:00",
        });
        comprobar(resultado.ok && resultado.evento.estadoAnterior === "ASIGNADA" && resultado.evento.estadoNuevo === "ASIGNADA", "Se esperaba registrar el cambio de intento.");
      });

      probar("TR-02: una solicitud REGISTRADA se puede cancelar", () => {
        const resultado = transicionarEstado({ solicitud: solicitud("TR-02", { estado: "REGISTRADA" }), estadoNuevo: "CANCELADA", responsable: "Ciudadano", fecha: "2026-11-19T08:00:00Z" });
        comprobar(resultado.ok && resultado.solicitudActualizada.estado === "CANCELADA", "Se esperaba permitir REGISTRADA → CANCELADA.");
      });

      probar("TR-03: EN_ESPERA y SIN_DISPONIBILIDAD se pueden cancelar", () => {
        for (const estado of ["EN_ESPERA", "SIN_DISPONIBILIDAD"]) {
          const resultado = transicionarEstado({ solicitud: solicitud(`TR-03-${estado}`, { estado }), estadoNuevo: "CANCELADA", responsable: "Ciudadano", fecha: "2026-11-19T08:00:00Z" });
          comprobar(resultado.ok, `Se esperaba permitir ${estado} → CANCELADA.`);
        }
      });

      probar("REP-01: una solicitud reprogramada vuelve a validación y acepta una nueva planificación", () => {
        const h = hogar();
        const s = solicitud("REP-01", { estado: "REPROGRAMADA", fechaServicio: "2026-11-28" });
        const transicion = transicionarEstado({ solicitud: s, estadoNuevo: "VALIDADA", responsable: "Facilitador", fecha: "2026-11-19T08:00:00Z" });
        comprobar(transicion.ok, "Se esperaba permitir REPROGRAMADA → VALIDADA.");
        const resultado = asignarSolicitud({ solicitud: transicion.solicitudActualizada, hogar: h, recicladores: recicladoresSanEduardo(), parametros });
        comprobar(resultado.ok && resultado.estado === "ASIGNADA", "Se esperaba volver a planificar una oferta.");
      });

      probar("PAR-01: los parámetros base son válidos", () => {
        const resultado = validarParametros(parametros);
        comprobar(resultado.valida, `Se esperaban parámetros válidos: ${JSON.stringify(resultado.errores)}.`);
      });

      probar("PAR-02: los pesos cuya suma no es 1 se rechazan", () => {
        const resultado = validarParametros({ ...parametros, pesos: { P: 0.5, H: 0.3, E: 0.2, R: 0.2 } });
        comprobar(!resultado.valida && resultado.errores.some((error) => error.codigo === "SUMA_PESOS_INVALIDA"), "Se esperaba rechazar pesos que suman 1,2.");
      });

      probar("PAR-03: el cupo individual se actualiza sin modificar la lista original", () => {
        const base = [reciclador("R1", { cupo: 26 })];
        const resultado = actualizarCupoReciclador(base, "R1", 30);
        comprobar(resultado.ok && resultado.recicladores[0].cupo === 30, "Se esperaba actualizar el cupo a 30.");
        comprobar(base[0].cupo === 26, "La lista recibida debía permanecer sin cambios.");
      });

      probar("IND-K2: promedia el tiempo VALIDADA → CONFIRMADA en horas", () => {
        const resultado = calcularK2([
          { solicitudId: "IK2-1", estadoNuevo: "VALIDADA", fecha: "2026-11-19T08:00:00Z" },
          { solicitudId: "IK2-1", estadoNuevo: "CONFIRMADA", fecha: "2026-11-19T10:00:00Z" },
        ]);
        comprobar(resultado.cantidad === 1 && resultado.valor === 2, "Se esperaba un caso con promedio de 2 horas.");
      });

      probar("IND-K3: calcula tasas con solicitudes únicas y conserva el denominador", () => {
        const resultado = calcularK3([
          { solicitudId: "IK3-1", estadoNuevo: "REGISTRADA", fecha: "2026-11-19T08:00:00Z" },
          { solicitudId: "IK3-1", estadoNuevo: "CONFIRMADA", fecha: "2026-11-19T08:01:00Z" },
          { solicitudId: "IK3-1", estadoNuevo: "FALLIDA", fecha: "2026-11-19T09:00:00Z" },
          { solicitudId: "IK3-2", estadoNuevo: "REGISTRADA", fecha: "2026-11-19T08:00:00Z" },
          { solicitudId: "IK3-2", estadoNuevo: "CANCELADA", fecha: "2026-11-19T08:10:00Z" },
        ]);
        comprobar(resultado.fallidaSobreConfirmada.valor === 1, "Se esperaba 1/1 solicitudes fallidas entre confirmadas.");
        comprobar(resultado.canceladaSobreRegistrada.valor === 0.5, "Se esperaba 1/2 solicitudes canceladas entre registradas.");
      });

      probar("IND-K6: audita compatibilidad y detecta una oferta duplicada", () => {
        const h = hogar("H-IK6");
        const s = solicitud("IK6-1", { hogarId: h.id });
        const resultado = calcularK6({
          eventos: [
            { solicitudId: s.id, estadoNuevo: "ASIGNADA", recicladorId: "R1", fecha: "2026-11-19T08:00:00Z" },
            { solicitudId: s.id, estadoNuevo: "ASIGNADA", recicladorId: "R2", fecha: "2026-11-19T08:01:00Z" },
          ],
          solicitudes: [s], hogares: [h], recicladores: recicladoresSanEduardo(), parametros,
        });
        comprobar(resultado.totalAsignaciones === 2, "Se esperaban auditar dos ofertas.");
        comprobar(resultado.duplicadas === 1, "Se esperaba detectar la segunda oferta como duplicada sin rechazo/vencimiento previo.");
      });

      probar("IND-K7: calcula el CV poblacional contando también recicladores con cero", () => {
        const resultado = calcularK7({
          eventos: [
            { solicitudId: "IK7-1", estadoNuevo: "ASIGNADA", recicladorId: "R1", fecha: "2026-11-19T08:00:00Z" },
            { solicitudId: "IK7-2", estadoNuevo: "ASIGNADA", recicladorId: "R1", fecha: "2026-11-19T08:01:00Z" },
          ],
          recicladores: [reciclador("R1"), reciclador("R2")],
        });
        comprobar(resultado.conteos.R1 === 2 && resultado.conteos.R2 === 0, "Se esperaban los conteos 2 y 0.");
        comprobar(resultado.coeficienteVariacion === 1, "Se esperaba CV poblacional igual a 1.");
      });

      probar("IND-K3b: con el flujo real (primera transición REGISTRADA → VALIDADA) cuenta las registradas", () => {
        const resultado = calcularK3([
          { solicitudId: "K3R-1", estadoAnterior: "REGISTRADA", estadoNuevo: "VALIDADA", fecha: "2026-11-19T08:00:00Z" },
          { solicitudId: "K3R-1", estadoAnterior: "VALIDADA", estadoNuevo: "CANCELADA", fecha: "2026-11-19T08:05:00Z" },
          { solicitudId: "K3R-2", estadoAnterior: "REGISTRADA", estadoNuevo: "VALIDADA", fecha: "2026-11-19T08:00:00Z" },
          { solicitudId: "K3R-3", estadoAnterior: "REGISTRADA", estadoNuevo: "VALIDADA", fecha: "2026-11-19T08:00:00Z" },
          { solicitudId: "K3R-4", estadoAnterior: "REGISTRADA", estadoNuevo: "VALIDADA", fecha: "2026-11-19T08:00:00Z" },
        ]);
        comprobar(resultado.canceladaSobreRegistrada.denominador === 4, "Se esperaban 4 solicitudes registradas.");
        comprobar(resultado.canceladaSobreRegistrada.valor === 0.25, "Se esperaba 1/4 canceladas.");
      });

      probar("IND-K7b: K7 compara solo recicladores de la misma microzona", () => {
        const eventos = ["R1", "R2", "R3"].flatMap((id, i) => [
          { solicitudId: `K7M-${i}a`, estadoNuevo: "ASIGNADA", recicladorId: id, fecha: "2026-11-19T08:00:00Z" },
          { solicitudId: `K7M-${i}b`, estadoNuevo: "ASIGNADA", recicladorId: id, fecha: "2026-11-19T08:01:00Z" },
        ]);
        const resultado = calcularK7({ eventos, recicladores: recicladoresSanEduardo() });
        comprobar(resultado.coeficienteVariacion === 0, `Se esperaba CV 0 en San Eduardo (2/2/2) y no ${resultado.coeficienteVariacion}.`);
        comprobar(resultado.coeficienteVariacionGlobal > 0.3, "El CV global (con R4 en cero) debía ser mayor que 0,30.");
        comprobar(resultado.porMicrozona.find((g) => g.microzona === "Ciudad Jardín").comparable === false, "Ciudad Jardín tiene un solo reciclador.");
      });

      probar("MET-01: las metas de la Tabla 16 se evalúan con cumple / no cumple", () => {
        const filas = evaluarMetas({
          K2: { valor: 1.5, cantidad: 3 },
          K3: { fallidaSobreConfirmada: { valor: 0.2, numerador: 1, denominador: 5 }, canceladaSobreRegistrada: { valor: null, numerador: 0, denominador: 0 } },
          K6: { incompatibles: 0, duplicadas: 0, totalAsignaciones: 10 },
          K7: { coeficienteVariacion: 0.30, microzonaCritica: "San Eduardo" },
        });
        const porId = Object.fromEntries(filas.map((f) => [f.id, f.cumple]));
        comprobar(porId.K2 === true && porId.K3a === false && porId.K3b === null && porId.K6 === true && porId.K7 === true,
          `Resultado inesperado: ${JSON.stringify(porId)}`);
      });

      probar("IDX-01: el índice de ocupación produce las mismas asignaciones que el filtrado completo", () => {
        const azar = crearMulberry32(7);
        const zonas = ["San Eduardo", "Ciudad Jardín"];
        const mats = ["papel", "plástico", "vidrio", "metal"];
        const fechas = ["2026-11-21", "2026-11-28"];
        for (let caso = 0; caso < 40; caso += 1) {
          const R = 1 + Math.floor(azar() * 6);
          const recs = Array.from({ length: R }, (_, i) => reciclador(`R${i}`, { microzona: zonas[Math.floor(azar() * 2)], materiales: mats.filter(() => azar() < 0.8), cupo: 1 + Math.floor(azar() * 8) }));
          const hogares = zonas.map((z, i) => hogar(`H${i}`, z));
          const existentes = Array.from({ length: Math.floor(azar() * 10) }, (_, i) => ({
            ...solicitud(`E${i}`, { hogarId: "H0", bolsas: 1 + Math.floor(azar() * 4), fechaServicio: fechas[Math.floor(azar() * 2)], estado: ["ASIGNADA", "CONFIRMADA", "ATENDIDA", "FALLIDA", "CANCELADA"][Math.floor(azar() * 5)] }),
            recicladorId: `R${Math.floor(azar() * R)}`,
          }));
          const lote = Array.from({ length: 5 + Math.floor(azar() * 40) }, (_, i) => solicitud(`S${i}`, { hogarId: `H${Math.floor(azar() * 2)}`, materiales: [mats[Math.floor(azar() * 4)]], bolsas: 1 + Math.floor(azar() * 4), fechaServicio: fechas[Math.floor(azar() * 2)] }));
          const firma = (r) => JSON.stringify(r.solicitudesFinales.map((s) => [s.id, s.estado, s.recicladorId]));
          const conIndice = asignarLote({ solicitudes: lote, hogares, recicladores: recs, solicitudesExistentes: existentes, parametros, usarIndice: true });
          const sinIndice = asignarLote({ solicitudes: lote, hogares, recicladores: recs, solicitudesExistentes: existentes, parametros, usarIndice: false });
          comprobar(firma(conIndice) === firma(sinIndice), `Diferencia en el caso aleatorio ${caso + 1}.`);
        }
      });

      probar("SIM-01a: la simulación es reproducible con la misma semilla", () => {
        const a = simularCascada({ p: 0.7, k: 3, N: 300, semilla: 42, parametros });
        const b = simularCascada({ p: 0.7, k: 3, N: 300, semilla: 42, parametros });
        comprobar(JSON.stringify(a.filas) === JSON.stringify(b.filas), "Dos corridas con la misma semilla deben coincidir.");
      });

      probar("SIM-01b: con la semilla de referencia, la confirmación queda dentro de ±2 EE del modelo (ec. 11)", () => {
        const r = simularCascada({ p: 0.7, k: 3, N: 1000, semilla: 20261121, parametros });
        comprobar(Math.abs(probabilidadTeorica(0.7, 3) - 0.973) < 1e-12, "La ecuación 11 debe dar 0,973 con p = 0,7 y k = 3.");
        comprobar(r.filas.length === 3 && r.filas.every((f) => f.dentroDeDosEE), r.filas.map((f) => `i=${f.intento}: ${f.observada} vs ${f.teorica.toFixed(3)}`).join("; "));
      });

      probar("SIM-01c: con menos recicladores que k, la cascada se agota antes de k intentos", () => {
        const r = simularCascada({ p: 0.5, k: 3, N: 200, semilla: 5, recicladoresCompatibles: 2, parametros });
        comprobar(r.parametros.intentosEfectivos === 2 && r.filas.length === 2, "Con 2 recicladores solo puede haber 2 intentos.");
        comprobar(r.registros.every((x) => x.intentos <= 2), "Ninguna solicitud debe usar más de 2 intentos.");
      });

      probar("ESC-01a: un lote de 200 solicitudes con 8 recicladores no rompe cupos ni volumen con ambos métodos", () => {
        const recs = Array.from({ length: 8 }, (_, i) => reciclador(`RX${i + 1}`));
        const lote = Array.from({ length: 200 }, (_, i) => solicitud(`SX-${i + 1}`));
        for (const usarIndice of [true, false]) {
          const r = asignarLote({ solicitudes: lote, hogares: [hogar()], recicladores: recs, parametros, usarIndice });
          const auditoria = auditarLote(r, recs, parametros);
          comprobar(r.asignadas.length === 200 && auditoria.integridad === 0, `usarIndice=${usarIndice}: ${JSON.stringify(auditoria)}`);
        }
      });

      probar("CSV-01: el CSV usa punto y coma, coma decimal y escapa el texto", () => {
        const texto = convertirACSV([{ clave: "a", titulo: "Valor" }, { clave: "b", titulo: "Nota; extra" }], [{ a: 0.973, b: 'dice "hola"' }, { a: true, b: null }]);
        comprobar(texto === 'Valor;"Nota; extra"\r\n0,973;"dice ""hola"""\r\nsí;', `CSV inesperado: ${texto}`);
      });

      probar("UTL-01: utilidades de fecha y ajuste potencial", () => {
        comprobar(fechaSabadoDesde(new Date(2026, 10, 19, 10)) === "2026-11-21", "El sábado siguiente al jueves 19/11/2026 es el 21/11/2026.");
        comprobar(fechaSabadoDesde(new Date(2026, 10, 21, 23)) === "2026-11-21", "Un sábado devuelve el mismo día.");
        const ajuste = ajustePotencia([10, 20, 40, 80].map((x) => ({ x, y: 3 * x ** 2 })));
        comprobar(Math.abs(ajuste.b - 2) < 1e-9 && Math.abs(ajuste.a - 3) < 1e-9, "El ajuste de y = 3x² debe dar b = 2 y a = 3.");
      });

      return pruebas;
    }
export { ejecutarPruebas };
