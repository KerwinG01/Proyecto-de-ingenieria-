# Ciudad Verde – SARM (prototipo integrado, Etapa 5)

Prototipo de bajo nivel del **Sistema de Asignación de Recolección por Microzonas (SARM)** del Grupo 146, curso Proyecto de Ingeniería I (UNAD, 2026). Integra:

- **Ciudad Verde** (Kerwin Gutiérrez, Etapa 4): aplicación web por roles (ciudadano, reciclador, facilitador y administrador), motor de asignación `C = Z ∧ M ∧ H ∧ K`, puntaje `S_ij`, cascada, máquina de estados, indicadores K2, K3, K6 y K7 y 49 pruebas automáticas.
- **Módulo SARM** (Charles Echavarria, Etapas 3 y 4), reescrito para esta versión: volumen planificado `v = φ·b·V_bolsa`, recorrido `L = α·k_BHH·√(n·A)`, viajes al acopio, utilización `u = T / (60·T_f)`, cupos (ecuación 14) y alertas del lazo de control.
- Mejoras R1–R3 de la Etapa 4 y dos nuevas: rol **suplente rotativo** y **afinidad por subsector**.

## Cómo usarlo

1. Publique la carpeta en GitHub Pages o ábrala con un servidor local (por ejemplo `python -m http.server`) y entre a `index.html`.
2. En **Administrador → Datos de demostración**, pulse **Cargar semana piloto simulada (50 hogares)**. Esto carga el estado del viernes en la noche: 50 solicitudes ya pasadas por el motor real.
3. Revise la **Planificación SARM de la franja**, las vistas **Reciclador** (hoja de ruta), **Ciudadano** y **Facilitador**, y los indicadores.
4. En `test/tests.html` ejecute las 49 pruebas originales y las 33 de la Etapa 5.

## Reproducir la validación (Node.js 18 o superior)

```bash
TZ=America/Bogota node tools/ejecutar-pruebas.mjs --json resultados/pruebas.json   # 82 pruebas
TZ=America/Bogota node tools/experimentos-etapa5.mjs 200                           # Monte Carlo (≈ 6 min)
```

Los resultados quedan en `resultados/`: `resultados-etapa5.json`, `escenarios-etapa5.csv` y `recorridos-E0.csv` / `recorridos-E5.csv` (separador `;`, coma decimal).

## Archivos nuevos o modificados en la Etapa 5

| Archivo | Cambio |
|---|---|
| `js/sarm.js` | Nuevo. Planificación de la franja, calibración de φ y α, ecuación 14 y rutas por calles (vecino más cercano + 2-opt). |
| `js/simulador-piloto.js` | Nuevo. Piloto de 8 semanas por eventos discretos con el motor real y escenarios E0–E6. |
| `js/motor.js` | Rol suplente y afinidad por subsector en el orden de candidatos y en el puntaje P. |
| `js/modelo.js`, `js/parametros.js` | Campos `rol` y `subsector`, parámetro `pSubsectorDistinto`. |
| `js/ui/administrador.js` | Rol por reciclador, panel de planificación SARM y carga de una semana simulada. |
| `test/pruebas-sarm.js`, `test/tests.html` | 33 pruebas nuevas, visibles también en el navegador. |
| `tools/` | Ejecutores en Node.js para las pruebas y los experimentos. |

## Limitaciones conocidas

Los datos se guardan en el navegador (localStorage), la autenticación y la mensajería son simuladas y los supuestos de comportamiento del simulador (aceptación 70 %, cancelación 4 %, ausencia 7 %, rechazo 12 % decreciente) deben medirse en un piloto de campo. El nivel de madurez estimado es **TRL 4** (componentes integrados validados en entorno de laboratorio o simulado).
