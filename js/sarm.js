/**
 * Módulo SARM integrado a Ciudad Verde (Etapa 5).
 * Planificación de la franja: volumen corregido, recorrido, viajes al acopio,
 * utilización por reciclador, cupos (ecuación 14) y alertas del lazo de control.
 * Funciones puras: no acceden al DOM, a localStorage ni al reloj del sistema.
 *
 * Referencias de diseño (Etapa 3): ecuaciones 4 a 8, 13 y 14.
 * Correcciones derivadas de la Etapa 4:
 *   - φ (factor de llenado de bolsa): volumen real / volumen declarado (R2).
 *   - α (factor de recorrido por calles y borde): longitud real / modelo BHH (R3).
 *   - Punto de consolidación cercano (dc configurable) (R3).
 *   - Rol "suplente": solo recibe ofertas en la cascada (R1).
 */

export const PARAMETROS_SARM = Object.freeze({
  areaKm2: 0.20,            // A: área de la microzona
  tParadaMin: 3,            // t_s: tiempo por parada
  velocidadKmH: 3,          // v: velocidad del reciclador con carreta
  distanciaAcopioKm: 1,     // d_c: distancia al acopio o punto de consolidación
  tDescargueMin: 10,        // t_u: tiempo de descargue
  duracionFranjaH: 4,       // T_f
  rhoMax: 0.85,             // utilización máxima
  kBHH: 0.7124,             // constante de Beardwood–Halton–Hammersley (Percus y Martin, 1996)
  alfa: 1,                  // factor de recorrido (1 = modelo de la Etapa 3, sin corregir)
  phi: 1,                   // factor de llenado (1 = bolsas declaradas, sin corregir)
  volumenBolsa: 0.073,      // m³ por bolsa estándar
  Qv: 1.5,                  // m³ por viaje
  densidadKgM3: 44.8,       // ρ̄ de la mezcla (ecuación 3)
  minimoMuestrasCalibracion: 20,
});

export function combinarSarm(parametros = {}) {
  return { ...PARAMETROS_SARM, ...parametros };
}

/** Ecuación 6 corregida: L ≈ α · k_BHH · √(n · A). */
export function longitudRecorridoModelo(n, areaKm2, parametros = {}) {
  const { kBHH, alfa } = combinarSarm(parametros);
  if (!(n > 0) || !(areaKm2 > 0)) return 0;
  return alfa * kBHH * Math.sqrt(n * areaKm2);
}

/** Volumen planificado de una solicitud: v = φ · b · V_bolsa. */
export function volumenPlanificado(bolsas, parametros = {}) {
  const { phi, volumenBolsa } = combinarSarm(parametros);
  return phi * Number(bolsas || 0) * volumenBolsa;
}

/** V = ⌈ volumen / Q_v ⌉ (al menos un viaje si hay material). */
export function viajesAcopio(volumenM3, parametros = {}) {
  const { Qv } = combinarSarm(parametros);
  if (!(volumenM3 > 0)) return 0;
  return Math.ceil(volumenM3 / Qv - 1e-12);
}

/** Ecuación 7: T = n·t_s + 60·L/v + V·(120·d_c/v + t_u), en minutos. */
export function tiempoRecorridoMin({ paradas, longitudKm, viajes }, parametros = {}) {
  const c = combinarSarm(parametros);
  return paradas * c.tParadaMin + (60 * longitudKm) / c.velocidadKmH +
    viajes * ((120 * c.distanciaAcopioKm) / c.velocidadKmH + c.tDescargueMin);
}

/** Ecuación 8: u = T / (60 · T_f). */
export function utilizacion(tiempoMin, parametros = {}) {
  const { duracionFranjaH } = combinarSarm(parametros);
  return tiempoMin / (60 * duracionFranjaH);
}

/** Ecuación 14: C^(k+1) = ⌊ ρ_máx · 60 · T_f / t̄ ⌋. */
export function recalcularCupo(tiempoMedioPorSolicitudMin, parametros = {}) {
  const { rhoMax, duracionFranjaH } = combinarSarm(parametros);
  if (!(tiempoMedioPorSolicitudMin > 0)) return null;
  return Math.max(1, Math.floor((rhoMax * 60 * duracionFranjaH) / tiempoMedioPorSolicitudMin + 1e-9));
}

/**
 * Calibra φ con los cierres reales: φ = Σ volumen real / Σ (bolsas declaradas · V_bolsa).
 * Cada registro: { bolsasDeclaradas, masaKg } (masa pesada en la ECA o estimada al cierre).
 * Devuelve null si no hay muestras suficientes.
 */
export function calibrarPhi(registros = [], parametros = {}) {
  const c = combinarSarm(parametros);
  const validos = registros.filter((r) => r.bolsasDeclaradas > 0 && r.masaKg >= 0);
  const bolsas = validos.reduce((s, r) => s + r.bolsasDeclaradas, 0);
  if (bolsas < c.minimoMuestrasCalibracion) return null;
  const volumenReal = validos.reduce((s, r) => s + r.masaKg / c.densidadKgM3, 0);
  const phi = volumenReal / (bolsas * c.volumenBolsa);
  return Math.min(1.2, Math.max(0.3, phi));
}

/**
 * Calibra α con recorridos reales: α = Σ L_real / Σ (k_BHH · √(n · A_j)).
 * Cada registro: { paradas, areaKm2, longitudKm }.
 */
export function calibrarAlfa(registros = [], parametros = {}) {
  const c = combinarSarm(parametros);
  const validos = registros.filter((r) => r.paradas > 1 && r.areaKm2 > 0 && r.longitudKm > 0);
  if (validos.length < 4) return null;
  const real = validos.reduce((s, r) => s + r.longitudKm, 0);
  const modelo = validos.reduce((s, r) => s + c.kBHH * Math.sqrt(r.paradas * r.areaKm2), 0);
  return real / modelo;
}

/**
 * Planifica la franja por reciclador a partir de las solicitudes asignadas o confirmadas.
 * areaPorReciclador: área que cubre cada reciclador (A/R si hay subsectores; A si no).
 */
export function planificarFranja({ solicitudes = [], recicladores = [], areaPorRecicladorKm2 = null, parametros = {} }) {
  const c = combinarSarm(parametros);
  const ocupan = new Set(["ASIGNADA", "CONFIRMADA"]);
  const filas = recicladores.map((reciclador) => {
    const propias = solicitudes.filter((s) => s.recicladorId === reciclador.id && ocupan.has(s.estado));
    const n = propias.length;
    const bolsas = propias.reduce((s, x) => s + Number(x.bolsas || 0), 0);
    const volumen = volumenPlanificado(bolsas, c);
    const area = areaPorRecicladorKm2 ?? c.areaKm2;
    const longitudKm = longitudRecorridoModelo(n, area, c);
    const viajes = viajesAcopio(volumen, c);
    const tiempoMin = tiempoRecorridoMin({ paradas: n, longitudKm, viajes }, c);
    const u = utilizacion(tiempoMin, c);
    const alertas = [];
    if (u > c.rhoMax) alertas.push(`Utilización planificada de ${(u * 100).toFixed(0)} %: supera ${(c.rhoMax * 100).toFixed(0)} %; mover solicitudes al suplente o a la franja siguiente.`);
    if (u > 1) alertas.push("La jornada no cabe en la franja: riesgo de trabajo no remunerado.");
    if (viajes > 2) alertas.push(`Se requieren ${viajes} viajes al acopio.`);
    return {
      recicladorId: reciclador.id,
      rol: reciclador.rol || "titular",
      solicitudes: n,
      bolsas,
      volumenM3: volumen,
      longitudKm,
      viajes,
      tiempoMin,
      utilizacion: u,
      cupoSugerido: n > 0 ? recalcularCupo(tiempoMin / n, c) : null,
      alertas,
    };
  });
  const totalSolicitudes = filas.reduce((s, f) => s + f.solicitudes, 0);
  const sobrecargados = filas.filter((f) => f.utilizacion > c.rhoMax).map((f) => f.recicladorId);
  return { filas, totalSolicitudes, sobrecargados, parametros: c };
}

/** Menor número de recicladores R que cumple u ≤ ρ_máx para n solicitudes y b bolsas (reparto parejo). */
export function recicladoresNecesarios({ solicitudes, bolsas, subsectores = true, maximo = 20, parametros = {} }) {
  const c = combinarSarm(parametros);
  for (let R = 1; R <= maximo; R += 1) {
    const n = solicitudes / R;
    const area = subsectores ? c.areaKm2 / R : c.areaKm2;
    const L = longitudRecorridoModelo(n, area, c);
    const V = viajesAcopio(volumenPlanificado(bolsas / R, c), c);
    const u = utilizacion(tiempoRecorridoMin({ paradas: n, longitudKm: L, viajes: V }, c), c);
    if (u <= c.rhoMax) return { R, utilizacion: u };
  }
  return { R: null, utilizacion: null };
}

/* ---------- Geometría de recorridos por calles (retícula ortogonal) ---------- */

/** Distancia por calles en una retícula ortogonal (métrica de Manhattan), en km. */
export function distanciaCalles(a, b) {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

/** Recorrido cerrado desde un punto de salida: vecino más cercano + mejora 2-opt (Croes, 1958). */
export function construirRuta(puntos = [], salida = { x: 0, y: 0 }) {
  if (puntos.length === 0) return { orden: [], longitudKm: 0 };
  const nodos = [salida, ...puntos];
  const pendientes = new Set(puntos.map((_, i) => i + 1));
  const ruta = [0];
  while (pendientes.size) {
    const ultimo = nodos[ruta[ruta.length - 1]];
    let mejor = null;
    let mejorD = Infinity;
    for (const i of pendientes) {
      const d = distanciaCalles(ultimo, nodos[i]);
      if (d < mejorD) { mejorD = d; mejor = i; }
    }
    ruta.push(mejor);
    pendientes.delete(mejor);
  }
  ruta.push(0);
  const d = (i, j) => distanciaCalles(nodos[ruta[i]], nodos[ruta[j]]);
  let mejora = true;
  let vueltas = 0;
  while (mejora && vueltas < 50) {
    mejora = false;
    vueltas += 1;
    for (let i = 1; i < ruta.length - 2; i += 1) {
      for (let j = i + 1; j < ruta.length - 1; j += 1) {
        const delta = d(i - 1, j) + d(i, j + 1) - d(i - 1, i) - d(j, j + 1);
        if (delta < -1e-12) {
          ruta.splice(i, j - i + 1, ...ruta.slice(i, j + 1).reverse());
          mejora = true;
        }
      }
    }
  }
  let longitud = 0;
  for (let i = 1; i < ruta.length; i += 1) longitud += distanciaCalles(nodos[ruta[i - 1]], nodos[ruta[i]]);
  return { orden: ruta.slice(1, -1).map((i) => i - 1), longitudKm: longitud };
}

/** Rol que cumple cada reciclador en una semana cuando el suplente rota entre los de la microzona. */
export function rolEnSemana(indiceReciclador, semana, totalRecicladores) {
  return ((semana - 1) % totalRecicladores) === indiceReciclador ? "suplente" : "titular";
}
