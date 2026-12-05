// Experimentos de validación de la Etapa 5 (prototipo integrado Ciudad Verde – SARM).
// Uso: TZ=America/Bogota node tools/experimentos-etapa5.mjs [corridas]
import { writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { ESCENARIOS, monteCarlo, simularPiloto } from "../js/simulador-piloto.js";
import { asignarLote } from "../js/motor.js";
import { crearHogar, crearReciclador, crearSolicitud } from "../js/modelo.js";
import { PARAMETROS_POR_DEFECTO } from "../js/parametros.js";
import { ajustePotencia, mediana } from "../js/utilidades.js";
import { auditarLote, convertirACSV } from "../js/experimentos.js";

const raiz = join(dirname(fileURLToPath(import.meta.url)), "..");
const salida = join(raiz, "resultados");
mkdirSync(salida, { recursive: true });
const N = Number(process.argv[2] || 200);
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const resumenSolo = (mc) => ({ escenario: mc.escenario, nombre: mc.nombre, corridas: mc.corridas, resumen: mc.resumen });
const res = { corridas: N, fecha: new Date().toISOString(), node: process.version };

// EXP-1. Escenarios acumulativos E0–E6 (ablación de mejoras).
res.escenarios = [];
for (const id of Object.keys(ESCENARIOS)) {
  const t = performance.now();
  const mc = monteCarlo({ escenario: ESCENARIOS[id], corridas: N });
  res.escenarios.push(resumenSolo(mc));
  log(id, `${((performance.now() - t) / 1000).toFixed(1)} s`, "Pconf", mc.resumen.Pconf.media.toFixed(3), "K5media", mc.resumen.K5media.media.toFixed(3), "K10", mc.resumen.K10.media.toFixed(1));
  if (id === "E0" || id === "E5") {
    // Evolución semanal y recorridos individuales (para gráficos).
    const semanas = Array.from({ length: 8 }, (_, w) => {
      const filas = mc.resultados.map((r) => r.semanas[w]);
      const prom = (f) => filas.reduce((s, x) => s + f(x), 0) / filas.length;
      return { semana: w + 1, phi: prom((x) => x.phi), alfa: prom((x) => x.alfa), rechazo: prom((x) => (x.bolsasRecibidas ? x.bolsasRechazadas / x.bolsasRecibidas : 0)), cupoMedio: prom((x) => Object.values(x.cupos).reduce((a, b) => a + b, 0) / Object.values(x.cupos).length), masaNetaKg: prom((x) => x.masaNetaKg) };
    });
    const recorridos = mc.resultados.flatMap((r) => r.recorridos.map((x) => ({ semilla: r.semilla, ...x })));
    writeFileSync(join(salida, `recorridos-${id}.csv`), convertirACSV(Object.keys(recorridos[0]).map((k) => ({ clave: k, titulo: k })), recorridos));
    res[`semanas${id}`] = semanas;
  }
}

// EXP-2. Sensibilidad a la probabilidad de aceptación p (configuración integrada E5).
res.sensibilidadP = [];
for (const p of [0.5, 0.6, 0.7, 0.8, 0.9]) {
  const mc = monteCarlo({ escenario: ESCENARIOS.E5, corridas: Math.ceil(N / 2), supuestos: { pAceptacion: p } });
  const mc0 = monteCarlo({ escenario: ESCENARIOS.E0, corridas: Math.ceil(N / 2), supuestos: { pAceptacion: p } });
  res.sensibilidadP.push({ p, teorica2: 1 - (1 - p) ** 2, teorica3: 1 - (1 - p) ** 3, E0: mc0.resumen, E5: mc.resumen });
  log("p", p, "Pconf E0", mc0.resumen.Pconf.media.toFixed(3), "E5", mc.resumen.Pconf.media.toFixed(3));
}

// EXP-3. Capacidad de la microzona: hogares inscritos con 3 recicladores (E5).
res.capacidad = [];
for (const hogares of [50, 60, 70, 80, 90, 100]) {
  const mc = monteCarlo({ escenario: ESCENARIOS.E5, corridas: Math.ceil(N / 2), supuestos: { hogares } });
  res.capacidad.push({ hogares, resumen: mc.resumen });
  log("hogares", hogares, "K5media", mc.resumen.K5media.media.toFixed(3), ">85%", mc.resumen.K5sobre85.media.toFixed(3), "Pconf", mc.resumen.Pconf.media.toFixed(3));
}

// EXP-4. Pruebas de estrés sobre la configuración integrada.
const estres = {
  "Participación 70 %": { supuestos: { participacion: 0.7 } },
  "Aceptación p = 0,5": { supuestos: { pAceptacion: 0.5 } },
  "Ausencias 15 %": { supuestos: { pAusencia: 0.15 } },
  "Rechazo sin aprendizaje (12 % fijo)": { supuestos: { aprendizajeRechazo: 1.0 } },
  "Reciclador R1 ausente en la semana 4": { eventosEspeciales: { recicladorAusente: { semana: 4, id: "R1" } } },
  "Franja 5 cancelada por lluvia": { eventosEspeciales: { cancelarFranjaSemana: 5 } },
  "Velocidad 2 km/h (pendientes, carga)": { parametrosSarm: { velocidadKmH: 2 } },
};
res.estres = [];
for (const [nombre, cfg] of Object.entries(estres)) {
  const mc = monteCarlo({ escenario: ESCENARIOS.E5, corridas: Math.ceil(N / 2), ...cfg });
  res.estres.push({ nombre, resumen: mc.resumen });
  if (nombre.startsWith("Franja 5")) {
    res.lluviaSemanas = mc.resultados[0].semanas.map((w) => ({ semana: w.semana, validadas: w.validadas, atendidas: w.atendidas, reprogramadas: w.reprogramadas }));
  }
  log("estrés", nombre, "K1", mc.resumen.K1.media.toFixed(3), "K6", mc.resumen.K6.media);
}

// EXP-5. Escalabilidad del motor: un lote único creciente y la ciudad por microzonas.
const F = { dia: "sábado", inicio: "08:00", fin: "12:00" };
const M = ["papel", "plástico", "vidrio", "metal"];
const hogarU = crearHogar({ id: "HU", microzona: "San Eduardo", alias: "", referenciaEntrega: "", consentimiento: true });
res.escalaLote = [];
for (const n of [400, 800, 1600, 3200, 6400]) {
  const R = Math.ceil(n / 25);
  const recs = Array.from({ length: R }, (_, i) => crearReciclador({ id: `R${i}`, microzona: "San Eduardo", materiales: M, franja: F, cupo: 26 }));
  const lote = Array.from({ length: n }, (_, i) => crearSolicitud({ id: `L${i}`, hogarId: "HU", materiales: ["papel"], bolsas: 1, franja: F, fechaServicio: "2027-02-06", estado: "VALIDADA" }));
  const tiempos = [];
  let ultimo;
  for (let k = 0; k < 3; k += 1) { const t = performance.now(); ultimo = asignarLote({ solicitudes: lote, hogares: [hogarU], recicladores: recs, parametros: PARAMETROS_POR_DEFECTO }); tiempos.push(performance.now() - t); }
  const aud = auditarLote(ultimo, recs, PARAMETROS_POR_DEFECTO);
  res.escalaLote.push({ n, R, medianaMs: mediana(tiempos), asignadas: ultimo.asignadas.length, integridad: aud.integridad });
  log("lote", n, mediana(tiempos).toFixed(0), "ms");
}
res.ajusteLote = ajustePotencia(res.escalaLote.map((f) => ({ x: f.n, y: f.medianaMs })));

// Ciudad: 25 % de los 230 296 hogares urbanos (Etapa 3) = 57 574 hogares en microzonas de 50.
const hogaresCiudad = Math.round(0.25 * 230296);
const microzonas = Math.ceil(hogaresCiudad / 50);
const tCiudad = performance.now();
let asignadasCiudad = 0;
let integridadCiudad = 0;
for (let z = 0; z < microzonas; z += 1) {
  const mz = `MZ${z}`;
  const hogares = Array.from({ length: 50 }, (_, i) => crearHogar({ id: `${mz}-H${i}`, microzona: mz, alias: "", referenciaEntrega: "", consentimiento: true, subsector: i < 25 ? "A" : "B" }));
  const recs = [crearReciclador({ id: `${mz}-R1`, microzona: mz, materiales: M, franja: F, cupo: 26, subsector: "A" }), crearReciclador({ id: `${mz}-R2`, microzona: mz, materiales: M, franja: F, cupo: 26, subsector: "B" }), crearReciclador({ id: `${mz}-R3`, microzona: mz, materiales: M, franja: F, cupo: 26, rol: "suplente" })];
  const lote = hogares.map((h, i) => crearSolicitud({ id: `${mz}-S${i}`, hogarId: h.id, materiales: ["papel"], bolsas: 1 + (i % 3), franja: F, fechaServicio: "2027-02-06", estado: "VALIDADA" }));
  const r = asignarLote({ solicitudes: lote, hogares, recicladores: recs, parametros: PARAMETROS_POR_DEFECTO });
  asignadasCiudad += r.asignadas.length;
  integridadCiudad += auditarLote(r, recs, PARAMETROS_POR_DEFECTO).integridad;
}
res.ciudad = { hogares: hogaresCiudad, microzonas, recicladores: microzonas * 3, segundos: (performance.now() - tCiudad) / 1000, asignadas: asignadasCiudad, integridad: integridadCiudad };
log("ciudad", JSON.stringify(res.ciudad));

writeFileSync(join(salida, "resultados-etapa5.json"), JSON.stringify(res, null, 2));
const filas = res.escenarios.flatMap((e) => Object.entries(e.resumen).map(([k, v]) => ({ escenario: e.escenario, nombre: e.nombre, indicador: k, media: v.media, p5: v.p5, p95: v.p95, n: v.n })));
writeFileSync(join(salida, "escenarios-etapa5.csv"), convertirACSV(["escenario", "nombre", "indicador", "media", "p5", "p95", "n"].map((k) => ({ clave: k, titulo: k })), filas));
log("listo");
