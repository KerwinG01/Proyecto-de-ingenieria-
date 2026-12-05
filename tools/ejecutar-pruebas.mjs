// Ejecuta en Node.js las 49 pruebas originales de Ciudad Verde y la batería de la Etapa 5.
// Uso: TZ=America/Bogota node tools/ejecutar-pruebas.mjs [--json salida.json]
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";
const raiz = join(dirname(fileURLToPath(import.meta.url)), "..");

// 1. Pruebas originales (se extraen de test/tests.html sin modificarlas).
const html = readFileSync(join(raiz, "test/tests.html"), "utf8");
let codigo = [...html.matchAll(/<script type="module">([\s\S]*?)<\/script>/g)][0][1];
codigo = codigo.replaceAll('"../js/', `"${pathToFileURL(join(raiz, "js")).href}/`);
codigo = codigo.slice(0, codigo.indexOf('const lista = document.querySelector("#resultados");')) + "return pruebas;\n    }\nexport { ejecutarPruebas };\n";
mkdirSync(join(raiz, "tools/.tmp"), { recursive: true });
const destino = join(raiz, "tools/.tmp/pruebas-originales.mjs");
writeFileSync(destino, codigo);
const t0 = performance.now();
const originales = (await import(pathToFileURL(destino).href)).ejecutarPruebas().map((p) => ({ ...p, grupo: "Original Etapa 4" }));
const t1 = performance.now();
// 2. Batería de la Etapa 5.
const { ejecutarPruebasSarm } = await import(pathToFileURL(join(raiz, "test/pruebas-sarm.js")).href);
const nuevas = ejecutarPruebasSarm();
const t2 = performance.now();

const todas = [...originales, ...nuevas];
const grupos = {};
for (const p of todas) {
  grupos[p.grupo] ??= { total: 0, correctas: 0 };
  grupos[p.grupo].total += 1;
  if (p.correcta) grupos[p.grupo].correctas += 1;
}
const resumen = { fecha: new Date().toISOString(), node: process.version, total: todas.length, correctas: todas.filter((p) => p.correcta).length, grupos, msOriginales: t1 - t0, msNuevas: t2 - t1, pruebas: todas };
for (const p of todas) console.log(`${p.correcta ? "CORRECTA  " : "INCORRECTA"} [${p.grupo}] ${p.nombre}${p.correcta ? "" : " — " + p.detalle}`);
console.log(`\nResultado: ${resumen.correctas} de ${resumen.total} pruebas correctas.`);
console.log(JSON.stringify(grupos));
const i = process.argv.indexOf("--json");
if (i > 0) writeFileSync(process.argv[i + 1], JSON.stringify(resumen, null, 2));
process.exitCode = resumen.correctas === resumen.total ? 0 : 1;
