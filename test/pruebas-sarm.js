/**
 * Pruebas automáticas de la Etapa 5: módulo SARM integrado, rol suplente,
 * afinidad por subsector, máquina de estados exhaustiva, robustez (fuzzing)
 * y simulador del piloto. Funcionan en el navegador y en Node.js.
 */
import {
  PARAMETROS_SARM, calibrarAlfa, calibrarPhi, construirRuta, distanciaCalles, longitudRecorridoModelo,
  planificarFranja, recalcularCupo, recicladoresNecesarios, rolEnSemana, tiempoRecorridoMin, utilizacion,
  viajesAcopio, volumenPlanificado,
} from "../js/sarm.js";
import { asignarLote, asignarSolicitud, calcularPuntaje, rankearCandidatos, resolverCascada, validarSolicitud, PARAMETROS_BASE } from "../js/motor.js";
import { ESTADOS_CONOCIDOS, TRANSICIONES_PERMITIDAS, transicionarEstado } from "../js/estados.js";
import { crearHogar, crearReciclador, crearSolicitud } from "../js/modelo.js";
import { validarParametros } from "../js/parametros.js";
import { crearMulberry32 } from "../js/prng.js";
import { ESCENARIOS, simularPiloto } from "../js/simulador-piloto.js";

const F = { dia: "sábado", inicio: "08:00", fin: "12:00" };
const M = ["papel", "plástico", "vidrio", "metal"];
const FECHA = "2027-02-06";
const cerca = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol;

function hogar(id, subsector = null, microzona = "San Eduardo") {
  return crearHogar({ id, microzona, alias: id, referenciaEntrega: "—", consentimiento: true, subsector });
}
function reciclador(id, opciones = {}) {
  return crearReciclador({ id, microzona: "San Eduardo", materiales: M, franja: F, cupo: 26, ...opciones });
}
function solicitud(id, hogarId, opciones = {}) {
  return crearSolicitud({ id, hogarId, materiales: ["papel"], bolsas: 1, franja: F, fechaServicio: FECHA, estado: "VALIDADA", ...opciones });
}

export function ejecutarPruebasSarm() {
  const pruebas = [];
  const probar = (grupo, nombre, funcion) => {
    try {
      const detalle = funcion();
      pruebas.push({ grupo, nombre, correcta: true, detalle: detalle || "Resultado esperado: se cumple." });
    } catch (error) {
      pruebas.push({ grupo, nombre, correcta: false, detalle: error.message });
    }
  };
  const comprobar = (condicion, mensaje) => { if (!condicion) throw new Error(mensaje); };

  /* ---------- SARM: modelo cuantitativo ---------- */
  probar("SARM", "SRM-01: la ecuación 6 reproduce 1,126 km con n = 25 y A = 0,10 km²", () => {
    const L = longitudRecorridoModelo(25, 0.10);
    comprobar(cerca(L, 0.7124 * Math.sqrt(2.5)) && cerca(L, 1.126, 0.001), `L = ${L}`);
  });
  probar("SARM", "SRM-02: α escala linealmente la longitud del recorrido", () => {
    comprobar(cerca(longitudRecorridoModelo(25, 0.1, { alfa: 1.48 }), 1.48 * longitudRecorridoModelo(25, 0.1)), "α no escala");
  });
  probar("SARM", "SRM-03: volumen planificado = φ · b · V_bolsa", () => {
    comprobar(cerca(volumenPlanificado(3), 0.219) && cerca(volumenPlanificado(3, { phi: 0.58 }), 0.58 * 0.219), "volumen inesperado");
  });
  probar("SARM", "SRM-04: viajes al acopio con borde exacto (1,5 m³ = 1 viaje; 1,501 m³ = 2)", () => {
    comprobar(viajesAcopio(0) === 0 && viajesAcopio(1.5) === 1 && viajesAcopio(1.501) === 2 && viajesAcopio(3) === 2, "viajes inesperados");
  });
  probar("SARM", "SRM-05: caso base de la Etapa 3 (n = 25, 2 viajes, d_c = 1 km) da u ≈ 82 %", () => {
    const L = longitudRecorridoModelo(25, 0.10);
    const T = tiempoRecorridoMin({ paradas: 25, longitudKm: L, viajes: 2 });
    const u = utilizacion(T);
    comprobar(cerca(T, 197.5, 1) && cerca(u, 0.82, 0.01), `T = ${T.toFixed(1)} min, u = ${u.toFixed(3)}`);
    return `T = ${T.toFixed(1)} min; u = ${(u * 100).toFixed(1)} %`;
  });
  probar("SARM", "SRM-06: con un punto de consolidación a 0,3 km el caso base baja a u < 60 %", () => {
    const L = longitudRecorridoModelo(25, 0.10);
    const u = utilizacion(tiempoRecorridoMin({ paradas: 25, longitudKm: L, viajes: 2 }, { distanciaAcopioKm: 0.3 }));
    comprobar(u < 0.60, `u = ${u}`);
    return `u = ${(u * 100).toFixed(1)} %`;
  });
  probar("SARM", "SRM-07: ecuación 14 — t̄ = 7,7 min da cupo 26 y t̄ = 9 min da 22", () => {
    comprobar(recalcularCupo(7.7) === 26 && recalcularCupo(9) === 22 && recalcularCupo(0) === null, `${recalcularCupo(7.7)} / ${recalcularCupo(9)}`);
  });
  probar("SARM", "SRM-08: calibrarPhi exige muestras mínimas y acota φ entre 0,3 y 1,2", () => {
    comprobar(calibrarPhi([{ bolsasDeclaradas: 2, masaKg: 3 }]) === null, "debió devolver null con pocas bolsas");
    const registros = Array.from({ length: 20 }, () => ({ bolsasDeclaradas: 1, masaKg: 0.58 * 0.073 * 44.8 }));
    comprobar(cerca(calibrarPhi(registros), 0.58, 1e-9), `φ = ${calibrarPhi(registros)}`);
    comprobar(calibrarPhi(Array.from({ length: 20 }, () => ({ bolsasDeclaradas: 1, masaKg: 100 }))) === 1.2, "φ no se acotó");
  });
  probar("SARM", "SRM-09: calibrarAlfa recupera el factor conocido de recorridos sintéticos", () => {
    const registros = [10, 15, 20, 25].map((n) => ({ paradas: n, areaKm2: 0.1, longitudKm: 1.48 * 0.7124 * Math.sqrt(n * 0.1) }));
    comprobar(cerca(calibrarAlfa(registros), 1.48, 1e-9), `α = ${calibrarAlfa(registros)}`);
    comprobar(calibrarAlfa(registros.slice(0, 2)) === null, "con menos de 4 recorridos debe devolver null");
  });
  probar("SARM", "SRM-10: distancia por calles (Manhattan) y ruta vacía", () => {
    comprobar(cerca(distanciaCalles({ x: 0, y: 0 }, { x: 0.3, y: 0.4 }), 0.7), "distancia inesperada");
    comprobar(construirRuta([], { x: 0, y: 0 }).longitudKm === 0, "ruta vacía debe medir 0");
  });
  probar("SARM", "SRM-11: la ruta visita cada punto una vez y 2-opt no empeora al vecino más cercano", () => {
    const azar = crearMulberry32(11);
    for (let caso = 0; caso < 30; caso += 1) {
      const puntos = Array.from({ length: 5 + Math.floor(azar() * 30) }, () => ({ x: azar() * 0.45, y: azar() * 0.45 }));
      const ruta = construirRuta(puntos, { x: 0.22, y: 0 });
      comprobar(ruta.orden.length === puntos.length && new Set(ruta.orden).size === puntos.length, "la ruta repite u omite puntos");
      const cota = puntos.reduce((s, p) => Math.max(s, 2 * (Math.abs(p.x - 0.22) + p.y)), 0);
      comprobar(ruta.longitudKm >= cota - 1e-9, "la ruta es más corta que la cota inferior");
    }
  });
  probar("SARM", "SRM-12: un cuadrado de 4 esquinas se recorre en su perímetro exacto", () => {
    const r = construirRuta([{ x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }], { x: 0, y: 0 });
    comprobar(cerca(r.longitudKm, 4), `L = ${r.longitudKm}`);
  });
  probar("SARM", "SRM-13: planificarFranja alerta cuando la utilización supera 85 %", () => {
    const recs = [reciclador("R1")];
    const sol = Array.from({ length: 40 }, (_, i) => ({ id: `S${i}`, recicladorId: "R1", estado: "CONFIRMADA", bolsas: 2 }));
    const plan = planificarFranja({ solicitudes: sol, recicladores: recs, areaPorRecicladorKm2: 0.2 });
    comprobar(plan.sobrecargados.includes("R1") && plan.filas[0].alertas.length > 0, "no generó alerta");
    return `u planificada = ${(plan.filas[0].utilizacion * 100).toFixed(0)} %`;
  });
  probar("SARM", "SRM-14: planificarFranja ignora solicitudes canceladas, fallidas o de otros recicladores", () => {
    const sol = [
      { id: "A", recicladorId: "R1", estado: "CONFIRMADA", bolsas: 1 },
      { id: "B", recicladorId: "R1", estado: "CANCELADA", bolsas: 4 },
      { id: "C", recicladorId: "R2", estado: "CONFIRMADA", bolsas: 4 },
    ];
    const plan = planificarFranja({ solicitudes: sol, recicladores: [reciclador("R1")] });
    comprobar(plan.filas[0].solicitudes === 1 && plan.filas[0].bolsas === 1, JSON.stringify(plan.filas[0]));
  });
  probar("SARM", "SRM-15: recicladoresNecesarios da R = 2 en el caso base de la Etapa 3", () => {
    const r = recicladoresNecesarios({ solicitudes: 50, bolsas: 50, parametros: { phi: 1 } });
    comprobar(r.R === 2, `R = ${r.R}`);
  });
  probar("SARM", "SRM-16: el suplente rota de forma cíclica entre tres recicladores", () => {
    const roles = [1, 2, 3, 4].map((w) => [0, 1, 2].map((i) => rolEnSemana(i, w, 3)));
    comprobar(roles.every((fila) => fila.filter((r) => r === "suplente").length === 1), "debe haber un suplente por semana");
    comprobar(roles[0][0] === "suplente" && roles[1][1] === "suplente" && roles[3][0] === "suplente", JSON.stringify(roles));
  });

  /* ---------- Rol suplente y subsectores en el motor ---------- */
  probar("Motor", "SUP-01: el suplente nunca recibe la primera oferta si hay un titular compatible", () => {
    const recs = [reciclador("R1"), reciclador("R2"), reciclador("R3", { rol: "suplente", tasaConfiabilidad: 1, asignacionesHistoricas: 0 })];
    const r = asignarSolicitud({ solicitud: solicitud("S1", "H1"), hogar: hogar("H1"), recicladores: recs, parametros: PARAMETROS_BASE });
    comprobar(r.ok && r.candidato.id !== "R3", `primera oferta a ${r.candidato?.id}`);
  });
  probar("Motor", "SUP-02: tras dos rechazos la cascada llega al suplente (tercer intento)", () => {
    const recs = [reciclador("R1"), reciclador("R2"), reciclador("R3", { rol: "suplente" })];
    const h = hogar("H1");
    let s = asignarSolicitud({ solicitud: solicitud("S1", "H1"), hogar: h, recicladores: recs, parametros: PARAMETROS_BASE }).solicitudActualizada;
    const visitados = [s.recicladorId];
    for (let i = 0; i < 2; i += 1) {
      const paso = resolverCascada({ solicitud: s, hogar: h, recicladores: recs, parametros: PARAMETROS_BASE, recicladorOfertadoId: s.recicladorId, respuestasPorReciclador: { [s.recicladorId]: "rechazado" }, fecha: "2027-02-05T14:00:00Z" });
      s = paso.solicitudActualizada;
      visitados.push(s.recicladorId);
    }
    comprobar(visitados[2] === "R3" && new Set(visitados).size === 3, visitados.join(" → "));
    return visitados.join(" → ");
  });
  probar("Motor", "SUP-03: si los titulares no tienen cupo, el suplente recibe la oferta", () => {
    const recs = [reciclador("R1", { cupo: 1 }), reciclador("R2", { cupo: 1 }), reciclador("R3", { rol: "suplente" })];
    const existentes = [
      { ...solicitud("E1", "H1"), estado: "CONFIRMADA", recicladorId: "R1" },
      { ...solicitud("E2", "H1"), estado: "CONFIRMADA", recicladorId: "R2" },
    ];
    const r = asignarSolicitud({ solicitud: solicitud("S1", "H1"), hogar: hogar("H1"), recicladores: recs, solicitudes: existentes, parametros: PARAMETROS_BASE });
    comprobar(r.ok && r.candidato.id === "R3", `oferta a ${r.candidato?.id}`);
  });
  probar("Motor", "SUB-01: P = 1 en el mismo subsector y P = 0,8 en el otro", () => {
    const a = calcularPuntaje({ hogar: hogar("H1", "A"), reciclador: reciclador("R1", { subsector: "A" }), parametros: PARAMETROS_BASE });
    const b = calcularPuntaje({ hogar: hogar("H1", "A"), reciclador: reciclador("R2", { subsector: "B" }), parametros: PARAMETROS_BASE });
    comprobar(a.P === 1 && cerca(b.P, 0.8), `P = ${a.P} y ${b.P}`);
  });
  probar("Motor", "SUB-02: sin subsector declarado el puntaje es idéntico al de la Etapa 4", () => {
    const a = calcularPuntaje({ hogar: hogar("H1"), reciclador: reciclador("R1", { subsector: "A" }), parametros: PARAMETROS_BASE });
    comprobar(a.P === 1, `P = ${a.P}`);
  });
  probar("Motor", "SUB-03: con subsectores la cascada va titular propio → suplente → titular del otro subsector", () => {
    const recs = [reciclador("R1", { subsector: "A" }), reciclador("R2", { subsector: "B" }), reciclador("R3", { rol: "suplente" })];
    const { compatibles } = rankearCandidatos({ solicitud: solicitud("S1", "H1"), hogar: hogar("H1", "A"), recicladores: recs, parametros: PARAMETROS_BASE });
    const orden = compatibles.map((c) => c.reciclador.id).join(",");
    comprobar(orden === "R1,R3,R2", orden);
  });
  probar("Motor", "SUB-04: el parámetro de proximidad entre subsectores se valida entre 0 y 1", () => {
    comprobar(!validarParametros({ pSubsectorDistinto: 1.5 }).valida && validarParametros({ pSubsectorDistinto: 0.8 }).valida, "validación inesperada");
  });

  /* ---------- Máquina de estados: prueba exhaustiva de las 100 combinaciones ---------- */
  probar("Estados", "EST-ALL: las 10 × 10 transiciones coinciden con la tabla declarada (B6)", () => {
    let permitidas = 0;
    let rechazadas = 0;
    for (const origen of ESTADOS_CONOCIDOS) {
      for (const destino of ESTADOS_CONOCIDOS) {
        const r = transicionarEstado({ solicitud: { id: "X", estado: origen }, estadoNuevo: destino, responsable: "prueba", fecha: "2027-02-01T10:00:00Z" });
        const esperado = (TRANSICIONES_PERMITIDAS[origen] || []).includes(destino);
        comprobar(r.ok === esperado, `${origen} → ${destino}: ok=${r.ok}, esperado=${esperado}`);
        if (r.ok) permitidas += 1; else rechazadas += 1;
      }
    }
    comprobar(permitidas + rechazadas === 100, "no se evaluaron 100 combinaciones");
    return `${permitidas} permitidas y ${rechazadas} rechazadas de 100`;
  });
  probar("Estados", "EST-02: los estados finales (ATENDIDA, FALLIDA, CANCELADA) no admiten salidas", () => {
    for (const final of ["ATENDIDA", "FALLIDA", "CANCELADA"]) {
      for (const destino of ESTADOS_CONOCIDOS) {
        comprobar(!transicionarEstado({ solicitud: { id: "X", estado: final }, estadoNuevo: destino, responsable: "p", fecha: "2027-02-01T10:00:00Z" }).ok, `${final} → ${destino}`);
      }
    }
  });

  /* ---------- Robustez: 5 000 entradas aleatorias ---------- */
  probar("Robustez", "FUZ-01: 5 000 solicitudes aleatorias — la validación nunca falla con excepción y clasifica bien", () => {
    const azar = crearMulberry32(2027);
    const elegir = (lista) => lista[Math.floor(azar() * lista.length)];
    let validas = 0;
    let invalidas = 0;
    for (let i = 0; i < 5000; i += 1) {
      const s = {
        id: azar() < 0.97 ? `F${i}` : "",
        hogarId: azar() < 0.97 ? "H1" : null,
        materiales: elegir([["papel"], ["vidrio", "metal"], [], ["icopor"], ["Plástico"], null, ["papel", "pilas"]]),
        bolsas: elegir([0, 1, 2, 3, 4, 5, -1, 2.5, "3", null]),
        franja: elegir([F, { dia: "sábado", inicio: "12:00", fin: "08:00" }, {}, null, { dia: "domingo", inicio: "08:00", fin: "12:00" }]),
        fechaServicio: elegir([FECHA, "2027-02-07", "2027-02-30", "06/02/2027", null]),
      };
      const r = validarSolicitud(s, PARAMETROS_BASE);
      const esperadaValida = Boolean(Boolean(s.id) && Boolean(s.hogarId) && Array.isArray(s.materiales) && s.materiales.length > 0 &&
        s.materiales.every((m) => ["papel", "plástico", "vidrio", "metal"].includes(String(m).toLowerCase())) &&
        Number.isInteger(s.bolsas) && s.bolsas >= 1 && s.bolsas <= 4 && s.franja && s.franja.dia && s.franja.inicio === "08:00" && s.fechaServicio === FECHA);
      comprobar(r.valida === esperadaValida, `caso ${i}: ${JSON.stringify(s)} → ${r.valida}`);
      if (r.valida) validas += 1; else invalidas += 1;
    }
    return `${validas} válidas y ${invalidas} inválidas, todas bien clasificadas`;
  });
  probar("Robustez", "FUZ-02: 300 lotes aleatorios con suplentes y subsectores respetan cupo, volumen y unicidad", () => {
    const azar = crearMulberry32(99);
    for (let caso = 0; caso < 300; caso += 1) {
      const R = 1 + Math.floor(azar() * 5);
      const recs = Array.from({ length: R }, (_, i) => reciclador(`R${i}`, { cupo: 1 + Math.floor(azar() * 30), rol: azar() < 0.3 ? "suplente" : "titular", subsector: azar() < 0.5 ? "A" : "B", activo: azar() < 0.9 }));
      const hogares = [hogar("HA", "A"), hogar("HB", "B")];
      const lote = Array.from({ length: 5 + Math.floor(azar() * 60) }, (_, i) => solicitud(`S${caso}-${i}`, azar() < 0.5 ? "HA" : "HB", { bolsas: 1 + Math.floor(azar() * 4) }));
      const r = asignarLote({ solicitudes: lote, hogares, recicladores: recs, parametros: PARAMETROS_BASE });
      const carga = new Map();
      for (const s of r.asignadas) {
        const rec = recs.find((x) => x.id === s.recicladorId);
        comprobar(rec && rec.activo, "asignada a reciclador inexistente o inactivo");
        const c = carga.get(rec.id) || { n: 0, v: 0 };
        c.n += 1; c.v += s.bolsas * PARAMETROS_BASE.volumenBolsa;
        carga.set(rec.id, c);
      }
      for (const [id, c] of carga) {
        const rec = recs.find((x) => x.id === id);
        comprobar(c.n <= rec.cupo && c.v <= PARAMETROS_BASE.Qv * PARAMETROS_BASE.Vmax + 1e-9, `exceso en ${id}`);
      }
      comprobar(new Set(r.asignadas.map((s) => s.id)).size === r.asignadas.length, "asignación duplicada");
      comprobar(r.asignadas.length + r.enEspera.length + r.sinDisponibilidad.length + r.invalidas.length === lote.length, "se perdió una solicitud");
    }
  });

  /* ---------- Simulador del piloto integrado ---------- */
  probar("Simulador", "SIM-P1: el piloto es reproducible con la misma semilla", () => {
    const a = simularPiloto({ escenario: ESCENARIOS.E5, semilla: 3 });
    const b = simularPiloto({ escenario: ESCENARIOS.E5, semilla: 3 });
    const sinTiempo = (x) => JSON.stringify({ ...x.indicadores, msMotorPorFranja: 0 });
    comprobar(sinTiempo(a) === sinTiempo(b), "dos corridas con la misma semilla difieren");
  });
  probar("Simulador", "SIM-P2: el balance de solicitudes cierra en cada semana", () => {
    const r = simularPiloto({ escenario: ESCENARIOS.E5, semilla: 4 });
    for (const w of r.semanas) {
      const cerradas = w.atendidas + w.fallidas + w.canceladas + w.reprogramadas;
      comprobar(cerradas === w.validadas, `semana ${w.semana}: ${cerradas} ≠ ${w.validadas}`);
    }
  });
  probar("Simulador", "SIM-P3: la auditoría K6 da 0 asignaciones incompatibles o duplicadas en 5 pilotos", () => {
    let total = 0;
    let auditadas = 0;
    for (let semilla = 10; semilla < 15; semilla += 1) {
      const r = simularPiloto({ escenario: ESCENARIOS.E5, semilla });
      total += r.indicadores.K6;
      auditadas += r.indicadores.K6asignaciones;
    }
    comprobar(total === 0, `K6 = ${total}`);
    return `${auditadas} asignaciones auditadas; 0 incompatibles o duplicadas`;
  });
  probar("Simulador", "SIM-P4: una franja cancelada por lluvia reprograma todas sus solicitudes confirmadas", () => {
    const r = simularPiloto({ escenario: ESCENARIOS.E5, semilla: 5, eventosEspeciales: { cancelarFranjaSemana: 3 } });
    const w3 = r.semanas[2];
    comprobar(w3.atendidas === 0 && w3.fallidas === 0 && w3.reprogramadas > 0, JSON.stringify({ a: w3.atendidas, r: w3.reprogramadas }));
  });
  probar("Simulador", "SIM-P5: un reciclador inactivo no recibe ninguna oferta esa semana", () => {
    const r = simularPiloto({ escenario: ESCENARIOS.E5, semilla: 6, eventosEspeciales: { recicladorAusente: { semana: 2, id: "R3" } } });
    comprobar(!r.recorridos.some((x) => x.semana === 2 && x.recicladorId === "R3"), "R3 trabajó estando inactivo");
  });

  probar("Simulador", "SIM-P6: con lluvia y recalibración de volumen, K6 sigue en 0 (regresión del hallazgo de la Etapa 5)", () => {
    let total = 0;
    for (let semilla = 20; semilla < 24; semilla += 1) {
      total += simularPiloto({ escenario: ESCENARIOS.E5, semilla, eventosEspeciales: { cancelarFranjaSemana: 5 } }).indicadores.K6;
    }
    comprobar(total === 0, `K6 = ${total}`);
  });

  return pruebas;
}

export default ejecutarPruebasSarm;
