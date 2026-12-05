/**
 * Simulador Monte Carlo del piloto de ocho semanas (Etapa 5).
 * Ejecuta el motor real de Ciudad Verde (validación, asignación en lote, cascada,
 * máquina de estados e indicadores K2, K3, K6 y K7) y agrega la capa SARM
 * (recorridos por calles, viajes al acopio, utilización, volumen y material neto).
 *
 * Los supuestos de comportamiento (aceptación, cancelación, ausencia, rechazo)
 * son hipótesis declaradas que el piloto de campo debe medir.
 * Se usan números aleatorios comunes por entidad (hogar, semana, intento), de modo
 * que los escenarios se comparan con los mismos hogares y el mismo comportamiento.
 */
import { crearHogar, crearReciclador, crearSolicitud } from "./modelo.js";
import { asignarLote, resolverCascada, validarSolicitud } from "./motor.js";
import { transicionarEstado } from "./estados.js";
import { calcularK2, calcularK3, calcularK6, calcularK7 } from "./indicadores.js";
import { PARAMETROS_POR_DEFECTO } from "./parametros.js";
import { crearMulberry32 } from "./prng.js";
import {
  calibrarAlfa, calibrarPhi, combinarSarm, construirRuta, planificarFranja,
  recalcularCupo, tiempoRecorridoMin, utilizacion, viajesAcopio,
} from "./sarm.js";

const MATERIALES = ["papel", "plástico", "vidrio", "metal"];
const FRANJA = Object.freeze({ dia: "sábado", inicio: "08:00", fin: "12:00" });
const HORA = 3_600_000;

export const SUPUESTOS_BASE = Object.freeze({
  hogares: 50,
  semanas: 8,
  participacion: 1.0,          // probabilidad de que un hogar inscrito solicite en la semana
  masaMediaKg: 3.26,           // ecuación 2 (Etapa 3)
  sigmaHogar: 0.30,            // heterogeneidad entre hogares (log-normal)
  sigmaSemana: 0.40,           // variación semanal (log-normal)
  pAceptacion: 0.70,           // p de la ecuación 11
  fraccionSinRespuesta: 0.5,   // de las no aceptaciones, parte vence en Ta y parte se rechaza
  pCancelacion: 0.04,          // cancelación tras el recordatorio (Etapa 4)
  pAusencia: 0.07,             // hogar ausente en la franja (Etapa 4)
  pAnticipaAusencia: 0.5,      // con confirmación activa (R5), ausencias avisadas con «2»
  rechazoInicial: 0.12,        // rechazo de bolsas en la semana 1 (Etapa 4)
  aprendizajeRechazo: 0.90,    // factor semanal de reducción por la guía de separación
  fechaInicio: "2027-02-06",   // primer sábado del piloto (fecha de simulación)
});

export const ESCENARIOS = Object.freeze({
  E0: { id: "E0", nombre: "Base Etapa 4 (2 titulares)", titulares: 2, suplente: false, rotarSuplente: false, subsectores: false, distanciaAcopioKm: 1.0, calibrar: false, actualizarCupo: false, confirmacionActiva: false },
  E1: { id: "E1", nombre: "+ suplente fijo (R1)", titulares: 2, suplente: true, rotarSuplente: false, subsectores: false, distanciaAcopioKm: 1.0, calibrar: false, actualizarCupo: false, confirmacionActiva: false },
  E2: { id: "E2", nombre: "+ suplente rotativo", titulares: 2, suplente: true, rotarSuplente: true, subsectores: false, distanciaAcopioKm: 1.0, calibrar: false, actualizarCupo: false, confirmacionActiva: false },
  E3: { id: "E3", nombre: "+ subsectores", titulares: 2, suplente: true, rotarSuplente: true, subsectores: true, distanciaAcopioKm: 1.0, calibrar: false, actualizarCupo: false, confirmacionActiva: false },
  E4: { id: "E4", nombre: "+ consolidación a 0,3 km (R3)", titulares: 2, suplente: true, rotarSuplente: true, subsectores: true, distanciaAcopioKm: 0.3, calibrar: false, actualizarCupo: false, confirmacionActiva: false },
  E5: { id: "E5", nombre: "+ calibración φ, α y cupo (R2)", titulares: 2, suplente: true, rotarSuplente: true, subsectores: true, distanciaAcopioKm: 0.3, calibrar: true, actualizarCupo: true, confirmacionActiva: false },
  E6: { id: "E6", nombre: "+ confirmación activa (R5, supuesto)", titulares: 2, suplente: true, rotarSuplente: true, subsectores: true, distanciaAcopioKm: 0.3, calibrar: true, actualizarCupo: true, confirmacionActiva: true },
});

/* ---------- Números aleatorios comunes por entidad ---------- */
function hash(...partes) {
  let h = 2166136261 >>> 0;
  for (const parte of partes) {
    const texto = String(parte);
    for (let i = 0; i < texto.length; i += 1) {
      h ^= texto.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    h ^= 0x9e3779b9; h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}
function uniforme(semilla, ...partes) {
  return crearMulberry32(hash(semilla, ...partes))();
}
function normal(semilla, ...partes) {
  const u1 = Math.max(1e-12, uniforme(semilla, ...partes, "n1"));
  const u2 = uniforme(semilla, ...partes, "n2");
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

function sumarDias(fechaIso, dias) {
  const [a, m, d] = fechaIso.split("-").map(Number);
  const f = new Date(Date.UTC(a, m - 1, d + dias));
  return f.toISOString().slice(0, 10);
}
function marca(fechaIso, horas) {
  const [a, m, d] = fechaIso.split("-").map(Number);
  return new Date(Date.UTC(a, m - 1, d) + horas * HORA).toISOString();
}
const promedio = (v) => (v.length ? v.reduce((s, x) => s + x, 0) / v.length : null);

/**
 * Ejecuta un piloto completo y devuelve los indicadores y los registros por recorrido.
 */
export function simularPiloto({
  escenario = ESCENARIOS.E5,
  semilla = 1,
  supuestos = {},
  parametrosMotor = {},
  parametrosSarm = {},
  eventosEspeciales = {},
  hastaViernes = false,
} = {}) {
  const S = { ...SUPUESTOS_BASE, ...supuestos };
  const motor = { ...PARAMETROS_POR_DEFECTO, ...parametrosMotor, p: S.pAceptacion };
  const sarmBase = combinarSarm({ ...parametrosSarm, distanciaAcopioKm: escenario.distanciaAcopioKm });
  const lado = Math.sqrt(sarmBase.areaKm2);
  const salida = { x: lado / 2, y: 0 };
  // El plan usa A_j = A / R (ecuación 6 de la Etapa 3); si no hay subsectores, la realidad
  // se aparta del plan porque ambos titulares recorren toda la microzona.
  const areaReciclador = sarmBase.areaKm2 / escenario.titulares;

  // Hogares inscritos: posición uniforme en la microzona; subsector por mitades (A | B).
  const hogares = Array.from({ length: S.hogares }, (_, i) => {
    const x = uniforme(semilla, "x", i) * lado;
    const y = uniforme(semilla, "y", i) * lado;
    return {
      ...crearHogar({
        id: `H${String(i + 1).padStart(3, "0")}`,
        microzona: "San Eduardo",
        alias: `Hogar ${i + 1}`,
        referenciaEntrega: "Referencia simulada",
        consentimiento: true,
        subsector: escenario.subsectores ? (x < lado / 2 ? "A" : "B") : null,
      }),
      x, y,
      factorMasa: Math.exp(S.sigmaHogar * normal(semilla, "gh", i) - (S.sigmaHogar ** 2) / 2),
      materiales: MATERIALES.filter((_, k) => uniforme(semilla, "mat", i, k) < 0.75),
    };
  });
  for (const h of hogares) if (h.materiales.length === 0) h.materiales = ["papel"];
  const hogaresPorId = new Map(hogares.map((h) => [h.id, h]));

  const totalRecicladores = escenario.titulares + (escenario.suplente ? 1 : 0);
  const ids = Array.from({ length: totalRecicladores }, (_, i) => `R${i + 1}`);
  const cupos = Object.fromEntries(ids.map((id) => [id, 26]));
  const tiempoAcum = Object.fromEntries(ids.map((id) => [id, { minutos: 0, paradas: 0 }]));
  let phi = 1;
  let alfa = 1;
  const registrosPhi = [];
  const registrosAlfa = [];

  const eventos = [];
  const solicitudesTodas = [];
  const recorridos = [];
  const semanasRes = [];
  let arrastre = new Map(); // hogarId -> masa pendiente reprogramada
  let msMotor = 0;

  for (let w = 1; w <= S.semanas; w += 1) {
    const sabado = sumarDias(S.fechaInicio, 7 * (w - 1));
    const viernes = sumarDias(sabado, -1);
    const cierre = marca(viernes, 13); // viernes 8:00 (UTC−5)
    const cancelaFranja = eventosEspeciales.cancelarFranjaSemana === w;
    const motorSemana = { ...motor }; // parámetros vigentes durante la asignación (para auditar K6)

    // Roles de la semana: el suplente rota si el escenario lo indica.
    const indiceSuplente = escenario.suplente ? (escenario.rotarSuplente ? (w - 1) % totalRecicladores : totalRecicladores - 1) : -1;
    let subsectorSiguiente = 0;
    const recicladores = ids.map((id, i) => {
      const esSuplente = i === indiceSuplente;
      const subsector = escenario.subsectores && !esSuplente ? ["A", "B"][subsectorSiguiente++] : null;
      const inactivo = eventosEspeciales.recicladorAusente?.semana === w && eventosEspeciales.recicladorAusente?.id === id;
      return crearReciclador({
        id, nombre: `Reciclador ${id}`, microzona: "San Eduardo", materiales: MATERIALES,
        franja: { ...FRANJA }, cupo: cupos[id], activo: !inactivo,
        rol: esSuplente ? "suplente" : "titular", subsector,
      });
    });

    // 1. Registro (lunes a jueves) y validación al cierre.
    const prioridad = [...hogares].sort((a, b) => (arrastre.has(b.id) ? 1 : 0) - (arrastre.has(a.id) ? 1 : 0));
    const lote = [];
    const datosSemana = new Map();
    for (const h of prioridad) {
      const reprogramada = arrastre.has(h.id);
      if (!reprogramada && uniforme(semilla, "part", w, h.id) >= S.participacion) continue;
      const masaSemana = S.masaMediaKg * h.factorMasa *
        Math.exp(S.sigmaSemana * normal(semilla, "m", w, h.id) - (S.sigmaSemana ** 2) / 2);
      const masa = masaSemana + (arrastre.get(h.id) || 0);
      const volumenReal = masa / sarmBase.densidadKgM3;
      // El hogar cuenta bolsas físicas (V_bolsa nominal), no el volumen calibrado del motor.
      const bolsas = Math.min(motor.bolsasMax, Math.max(motor.bolsasMin, Math.ceil(volumenReal / sarmBase.volumenBolsa - 1e-9)));
      const id = `W${w}-${h.id}`;
      const registro = marca(sumarDias(sabado, -5), 15 + 60 * uniforme(semilla, "treg", w, h.id));
      let s = crearSolicitud({ id, hogarId: h.id, materiales: h.materiales, bolsas, franja: { ...FRANJA }, fechaServicio: sabado, estado: "REGISTRADA", registradaPor: uniforme(semilla, "canal", h.id) < 0.3 ? "facilitador" : "ciudadano" });
      eventos.push({ solicitudId: id, estadoAnterior: null, estadoNuevo: "REGISTRADA", responsable: s.registradaPor, fecha: registro });
      const v = validarSolicitud(s, motor);
      if (!v.valida) throw new Error(`Solicitud simulada inválida: ${JSON.stringify(v.errores)}`);
      const t = transicionarEstado({ solicitud: s, estadoNuevo: "VALIDADA", responsable: "Sistema (cierre)", fecha: cierre });
      eventos.push(t.evento);
      s = t.solicitudActualizada;
      lote.push(s);
      datosSemana.set(id, { masa, volumenReal, hogar: h, reprogramada });
    }
    arrastre = new Map();

    // 2. Asignación en lote (P2–P3) y cascada (P4) con el motor real.
    const inicioMotor = (globalThis.performance?.now ? globalThis.performance.now() : Date.now());
    const resultadoLote = asignarLote({ solicitudes: lote, hogares, recicladores, parametros: motor });
    const vigentes = new Map(resultadoLote.solicitudesFinales.map((s) => [s.id, s]));
    for (const s of resultadoLote.asignadas) {
      const t = transicionarEstado({ solicitud: { ...s, estado: "VALIDADA" }, estadoNuevo: "ASIGNADA", responsable: "Motor de asignación", fecha: cierre, recicladorId: s.recicladorId });
      eventos.push(t.evento);
    }
    for (const s of [...resultadoLote.enEspera, ...resultadoLote.sinDisponibilidad]) {
      const destino = s.estado;
      const t = transicionarEstado({ solicitud: { ...s, estado: "VALIDADA" }, estadoNuevo: destino, responsable: "Motor de asignación", fecha: cierre });
      eventos.push(t.evento);
    }

    let confirmadasCascada = 0;
    let escaladasCascada = 0;
    const intentosConfirmacion = [];
    // Simulación por eventos discretos: las ofertas corren en paralelo y cada respuesta
    // se procesa en orden cronológico, con el estado vigente en ese instante.
    const respuesta = (hogarId, ofertado, tiempo) => {
      const u = uniforme(semilla, "acepta", w, hogarId, ofertado);
      if (u < S.pAceptacion) return { respuesta: "aceptado", tiempo: tiempo + (0.1 + 1.4 * uniforme(semilla, "dem", w, hogarId, ofertado)) * HORA };
      if (uniforme(semilla, "silencio", w, hogarId, ofertado) < S.fraccionSinRespuesta) return { respuesta: "vencido", tiempo: tiempo + motor.Ta * HORA };
      return { respuesta: "rechazado", tiempo: tiempo + (0.1 + 1.4 * uniforme(semilla, "dem", w, hogarId, ofertado)) * HORA };
    };
    const pendientes = resultadoLote.asignadas.map((s, orden) => ({ id: s.id, ofertado: s.recicladorId, intento: 1, orden, ...respuesta(s.hogarId, s.recicladorId, Date.parse(cierre)) }));
    while (pendientes.length) {
      let k = 0;
      for (let i = 1; i < pendientes.length; i += 1) {
        if (pendientes[i].tiempo < pendientes[k].tiempo || (pendientes[i].tiempo === pendientes[k].tiempo && pendientes[i].orden < pendientes[k].orden)) k = i;
      }
      const ev = pendientes.splice(k, 1)[0];
      const actual = vigentes.get(ev.id);
      const fecha = new Date(ev.tiempo).toISOString();
      const paso = resolverCascada({
        solicitud: actual, hogar: hogaresPorId.get(actual.hogarId), recicladores, solicitudes: [...vigentes.values()], parametros: motor,
        recicladorOfertadoId: ev.ofertado, respuestasPorReciclador: { [ev.ofertado]: ev.respuesta }, fecha,
      });
      if (!paso.ok && paso.codigo === "RESPUESTA_INVALIDA") throw new Error("Respuesta inválida en la cascada");
      const t = transicionarEstado({ solicitud: actual, estadoNuevo: paso.estado, responsable: paso.estado === "SIN_DISPONIBILIDAD" ? "Motor (cascada agotada)" : `Reciclador ${ev.ofertado}`, fecha, recicladorId: paso.recicladorId });
      if (!t.ok) throw new Error(`Transición rechazada: ${t.mensaje}`);
      eventos.push(t.evento);
      vigentes.set(ev.id, paso.solicitudActualizada);
      if (paso.estado === "CONFIRMADA") { confirmadasCascada += 1; intentosConfirmacion.push(ev.intento); }
      else if (paso.estado === "SIN_DISPONIBILIDAD") { escaladasCascada += 1; }
      else pendientes.push({ id: ev.id, ofertado: paso.recicladorId, intento: ev.intento + 1, orden: ev.orden, ...respuesta(actual.hogarId, paso.recicladorId, ev.tiempo) });
    }
    msMotor += (globalThis.performance?.now ? globalThis.performance.now() : Date.now()) - inicioMotor;

    // 3. Escalamiento al facilitador: lo no confirmado se reprograma con prioridad.
    for (const s of [...vigentes.values()]) {
      if (s.estado === "SIN_DISPONIBILIDAD" || s.estado === "EN_ESPERA") {
        const t = transicionarEstado({ solicitud: s, estadoNuevo: "REPROGRAMADA", responsable: "Facilitador", fecha: marca(viernes, 18) });
        eventos.push(t.evento);
        vigentes.set(s.id, t.solicitudActualizada);
        arrastre.set(s.hogarId, datosSemana.get(s.id).masa);
      }
    }

    // 4. Plan SARM de la franja (antes de salir), con φ y α vigentes.
    const confirmadasAntes = [...vigentes.values()].filter((s) => s.estado === "CONFIRMADA");
    const plan = planificarFranja({
      solicitudes: confirmadasAntes, recicladores, areaPorRecicladorKm2: areaReciclador,
      parametros: { ...sarmBase, phi: escenario.calibrar ? phi : 1, alfa: escenario.calibrar ? alfa : 1 },
    });
    const planPorReciclador = new Map(plan.filas.map((f) => [f.recicladorId, f]));

    // 5. Recordatorio (viernes 20:00): cancelaciones y, con R5, ausencias avisadas.
    for (const s of confirmadasAntes) {
      const ausente = uniforme(semilla, "aus", w, s.hogarId) < S.pAusencia;
      const cancela = uniforme(semilla, "can", w, s.hogarId) < S.pCancelacion;
      const avisa = escenario.confirmacionActiva && ausente && uniforme(semilla, "avisa", w, s.hogarId) < S.pAnticipaAusencia;
      datosSemana.get(s.id).ausente = ausente && !avisa;
      if (cancela || avisa || cancelaFranja) {
        const destino = cancelaFranja ? "REPROGRAMADA" : "CANCELADA";
        const t = transicionarEstado({ solicitud: s, estadoNuevo: destino, responsable: cancelaFranja ? "Organización (lluvia)" : "Hogar (respuesta 2)", fecha: marca(viernes, 25) });
        eventos.push(t.evento);
        vigentes.set(s.id, t.solicitudActualizada);
        if (cancelaFranja) arrastre.set(s.hogarId, datosSemana.get(s.id).masa);
      }
    }

    // Modo demostración: devuelve el estado del viernes en la noche de la última semana
    // (solicitudes confirmadas con su reciclador, listo para la hoja de ruta del sábado).
    if (hastaViernes && w === S.semanas) {
      return {
        estadoDemo: {
          hogares: hogares.map((h) => crearHogar({ id: h.id, microzona: h.microzona, alias: h.alias, referenciaEntrega: `Casa ${h.id.slice(1)} (referencia simulada)`, consentimiento: true, subsector: h.subsector || null })),
          recicladores: recicladores.map((r) => ({ ...r, nombre: `Reciclador ${r.id}` })),
          solicitudes: [...vigentes.values()],
          eventos: [...eventos],
          plan,
        },
      };
    }

    // 6. Recolección del sábado y cierre (P5).
    const tasaRechazo = S.rechazoInicial * S.aprendizajeRechazo ** (w - 1);
    const porReciclador = new Map(recicladores.map((r) => [r.id, []]));
    let bolsasRecibidas = 0;
    let bolsasRechazadas = 0;
    let masaNeta = 0;
    for (const s of [...vigentes.values()].filter((x) => x.estado === "CONFIRMADA")) {
      const d = datosSemana.get(s.id);
      const fechaVisita = marca(sabado, 13 + 4 * uniforme(semilla, "hv", w, s.hogarId));
      if (d.ausente) {
        const t = transicionarEstado({ solicitud: s, estadoNuevo: "FALLIDA", responsable: `Reciclador ${s.recicladorId}`, fecha: fechaVisita });
        eventos.push(t.evento);
        vigentes.set(s.id, { ...t.solicitudActualizada, bolsasReales: 0, motivoFalla: "Hogar ausente" });
        porReciclador.get(s.recicladorId).push({ hogar: d.hogar, volumen: 0, falla: true });
        continue;
      }
      let rechazadas = 0;
      for (let b = 0; b < s.bolsas; b += 1) if (uniforme(semilla, "rech", w, s.hogarId, b) < tasaRechazo) rechazadas += 1;
      const fraccionAceptada = (s.bolsas - rechazadas) / s.bolsas;
      const neta = d.masa * fraccionAceptada;
      bolsasRecibidas += s.bolsas;
      bolsasRechazadas += rechazadas;
      masaNeta += neta;
      registrosPhi.push({ bolsasDeclaradas: s.bolsas, masaKg: d.masa });
      const t = transicionarEstado({ solicitud: s, estadoNuevo: "ATENDIDA", responsable: `Reciclador ${s.recicladorId}`, fecha: fechaVisita });
      eventos.push(t.evento);
      vigentes.set(s.id, { ...t.solicitudActualizada, bolsasReales: s.bolsas - rechazadas });
      porReciclador.get(s.recicladorId).push({ hogar: d.hogar, volumen: d.volumenReal * fraccionAceptada, falla: false, masaNeta: neta });
    }

    // 7. Recorridos reales por calles, viajes al acopio y utilización (ecuaciones 6 a 8).
    const parametrosRuta = { ...sarmBase };
    for (const r of recicladores) {
      const paradas = porReciclador.get(r.id);
      if (!paradas.length) continue;
      const ruta = construirRuta(paradas.map((p) => ({ x: p.hogar.x, y: p.hogar.y })), salida);
      const volumen = paradas.reduce((s, p) => s + p.volumen, 0);
      const viajes = volumen > 0 ? viajesAcopio(volumen, parametrosRuta) : 0;
      const tiempoMin = tiempoRecorridoMin({ paradas: paradas.length, longitudKm: ruta.longitudKm, viajes }, parametrosRuta);
      const u = utilizacion(tiempoMin, parametrosRuta);
      const masa = paradas.reduce((s, p) => s + (p.masaNeta || 0), 0);
      const kmTotales = ruta.longitudKm + 2 * viajes * sarmBase.distanciaAcopioKm;
      const planR = planPorReciclador.get(r.id);
      recorridos.push({
        semana: w, recicladorId: r.id, rol: r.rol, paradas: paradas.length, fallidas: paradas.filter((p) => p.falla).length,
        longitudKm: ruta.longitudKm, viajes, volumenRealM3: volumen, volumenPlanM3: planR?.volumenM3 ?? null,
        tiempoMin, utilizacion: u, utilizacionPlan: planR?.utilizacion ?? null, masaNetaKg: masa, kmTotales,
        minutosExtra: Math.max(0, tiempoMin - 60 * sarmBase.duracionFranjaH),
      });
      if (r.rol === "titular") registrosAlfa.push({ paradas: paradas.length, areaKm2: areaReciclador, longitudKm: ruta.longitudKm });
      tiempoAcum[r.id].minutos += tiempoMin;
      tiempoAcum[r.id].paradas += paradas.length;
    }

    // 8. Lazo de control: calibración de φ y α y actualización de cupos (ecuación 14).
    if (escenario.calibrar) {
      phi = calibrarPhi(registrosPhi, sarmBase) ?? phi;
      alfa = calibrarAlfa(registrosAlfa, sarmBase) ?? alfa;
      // El volumen efectivo por bolsa también alimenta la condición K del motor (R2).
      motor.volumenBolsa = phi * sarmBase.volumenBolsa;
    }
    if (escenario.actualizarCupo) {
      for (const id of ids) {
        const { minutos, paradas } = tiempoAcum[id];
        if (paradas >= 10) cupos[id] = Math.min(40, Math.max(10, recalcularCupo(minutos / paradas, sarmBase)));
      }
    }

    const finales = [...vigentes.values()];
    solicitudesTodas.push(...finales);
    const eventosSemana = eventos.filter((e) => finales.some((s) => s.id === e.solicitudId));
    const k6 = calcularK6({ eventos: eventosSemana, solicitudes: finales, hogares, recicladores, parametros: motorSemana });
    semanasRes.push({
      semana: w, validadas: lote.length, asignadasLote: resultadoLote.asignadas.length,
      enEspera: resultadoLote.enEspera.length, sinDisponibilidadLote: resultadoLote.sinDisponibilidad.length,
      confirmadas: confirmadasCascada, escaladasCascada, intentosConfirmacion,
      atendidas: finales.filter((s) => s.estado === "ATENDIDA").length,
      fallidas: finales.filter((s) => s.estado === "FALLIDA").length,
      canceladas: finales.filter((s) => s.estado === "CANCELADA").length,
      reprogramadas: finales.filter((s) => s.estado === "REPROGRAMADA").length,
      bolsasRecibidas, bolsasRechazadas, masaNetaKg: masaNeta,
      k6Incompatibles: k6.incompatibles, k6Duplicadas: k6.duplicadas, k6Asignaciones: k6.totalAsignaciones,
      k6Detalles: k6.detalles.filter((d) => d.compatible === false),
      phi, alfa, cupos: { ...cupos },
    });
  }

  // Indicadores del piloto.
  const recicladoresFinales = ids.map((id) => crearReciclador({ id, microzona: "San Eduardo", materiales: MATERIALES, franja: { ...FRANJA }, cupo: cupos[id] }));
  const K2 = calcularK2(eventos);
  const K3 = calcularK3(eventos);
  const K7 = calcularK7({ eventos, recicladores: recicladoresFinales, solicitudes: solicitudesTodas });
  const suma = (campo) => semanasRes.reduce((s, x) => s + x[campo], 0);
  const titulares = recorridos.filter((r) => r.rol === "titular");
  const enBanda = titulares.filter((r) => r.utilizacion >= 0.60 && r.utilizacion <= sarmBase.rhoMax).length;
  const masaNetaT = suma("masaNetaKg") / 1000;
  const kmTotal = recorridos.reduce((s, r) => s + r.kmTotales, 0);
  const validadas = suma("validadas");
  const confirmadas = suma("confirmadas");
  const errorPlan = titulares.filter((r) => r.utilizacionPlan !== null).map((r) => Math.abs(r.utilizacionPlan - r.utilizacion));
  const volPlan = titulares.reduce((s, r) => s + (r.volumenPlanM3 || 0), 0);
  const volReal = titulares.reduce((s, r) => s + r.volumenRealM3, 0);
  const tardios = titulares.filter((r) => r.semana > S.semanas / 2);
  const errorPlanTardio = tardios.filter((r) => r.utilizacionPlan !== null).map((r) => Math.abs(r.utilizacionPlan - r.utilizacion));
  const volPlanTardio = tardios.reduce((s, r) => s + (r.volumenPlanM3 || 0), 0);
  const volRealTardio = tardios.reduce((s, r) => s + r.volumenRealM3, 0);

  return {
    escenario: escenario.id,
    semilla,
    indicadores: {
      Pconf: validadas ? confirmadas / validadas : null,
      sinDisponibilidad: validadas ? (suma("escaladasCascada") + suma("enEspera") + suma("sinDisponibilidadLote")) / validadas : null,
      K1: confirmadas ? suma("atendidas") / confirmadas : null,
      K2: K2.valor,
      K3a: K3.fallidaSobreConfirmada.valor,
      K3b: K3.canceladaSobreRegistrada.valor,
      K4: suma("bolsasRecibidas") ? suma("bolsasRechazadas") / suma("bolsasRecibidas") : null,
      K4semana8: semanasRes.at(-1).bolsasRecibidas ? semanasRes.at(-1).bolsasRechazadas / semanasRes.at(-1).bolsasRecibidas : null,
      K5enBanda: titulares.length ? enBanda / titulares.length : null,
      K5media: promedio(titulares.map((r) => r.utilizacion)),
      K5sobre85: titulares.length ? titulares.filter((r) => r.utilizacion > sarmBase.rhoMax).length / titulares.length : null,
      K5sobre100: titulares.length ? titulares.filter((r) => r.utilizacion > 1).length / titulares.length : null,
      uSuplente: promedio(recorridos.filter((r) => r.rol === "suplente").map((r) => r.utilizacion)),
      K6: suma("k6Incompatibles") + suma("k6Duplicadas"),
      K6asignaciones: suma("k6Asignaciones"),
      K7: K7.coeficienteVariacion,
      K9: masaNetaT * (52 / 12) / S.semanas,
      K10: masaNetaT > 0 ? kmTotal / masaNetaT : null,
      errorPlanU: promedio(errorPlan),
      razonVolumenPlanReal: volReal ? volPlan / volReal : null,
      errorPlanUSegundaMitad: promedio(errorPlanTardio),
      razonVolumenSegundaMitad: volRealTardio ? volPlanTardio / volRealTardio : null,
      horasRecicladorPorTonelada: masaNetaT > 0 ? recorridos.reduce((s, r) => s + r.tiempoMin, 0) / 60 / masaNetaT : null,
      solicitudesSuplentePorSemana: recorridos.filter((r) => r.rol === "suplente").reduce((s, r) => s + r.paradas, 0) / S.semanas,
      minutosExtraPorRecorrido: promedio(titulares.map((r) => r.minutosExtra)),
      longitudMediaTitularKm: promedio(titulares.map((r) => r.longitudKm)),
      paradasMediaTitular: promedio(titulares.map((r) => r.paradas)),
      phiFinal: semanasRes.at(-1).phi,
      alfaFinal: semanasRes.at(-1).alfa,
      msMotorPorFranja: msMotor / S.semanas,
    },
    semanas: semanasRes,
    recorridos,
    totalEventos: eventos.length,
  };
}

/** Repite el piloto con N semillas y resume media y percentiles 5–95 de cada indicador. */
export function monteCarlo({ escenario, corridas = 200, semillaBase = 2027, supuestos = {}, parametrosMotor = {}, parametrosSarm = {}, eventosEspeciales = {} } = {}) {
  const resultados = [];
  for (let i = 0; i < corridas; i += 1) {
    resultados.push(simularPiloto({ escenario, semilla: semillaBase + i, supuestos, parametrosMotor, parametrosSarm, eventosEspeciales }));
  }
  const claves = Object.keys(resultados[0].indicadores);
  const resumen = {};
  for (const clave of claves) {
    const valores = resultados.map((r) => r.indicadores[clave]).filter((v) => v !== null && Number.isFinite(v)).sort((a, b) => a - b);
    const q = (p) => valores.length ? valores[Math.min(valores.length - 1, Math.max(0, Math.round(p * (valores.length - 1))))] : null;
    resumen[clave] = { media: promedio(valores), p5: q(0.05), p95: q(0.95), n: valores.length };
  }
  return { escenario: escenario.id, nombre: escenario.nombre, corridas, resumen, resultados };
}
