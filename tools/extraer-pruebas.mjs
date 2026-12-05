// Extrae el bloque de pruebas automáticas de test/tests.html y lo ejecuta en Node.
// Uso: node tools/extraer-pruebas.mjs  -> imprime JSON con el resultado de cada prueba.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";
const raiz = join(dirname(fileURLToPath(import.meta.url)), "..");
const html = readFileSync(join(raiz, "test/tests.html"), "utf8");
const bloques = [...html.matchAll(/<script type="module">([\s\S]*?)<\/script>/g)].map((m) => m[1]);
let codigo = bloques[0];
const urlJs = pathToFileURL(join(raiz, "js")).href;
codigo = codigo.replaceAll('"../js/', `"${urlJs}/`);
const corte = codigo.indexOf('const lista = document.querySelector("#resultados");');
const finFuncion = codigo.indexOf('document.querySelector("#ejecutar")');
codigo = codigo.slice(0, corte) + "return pruebas;\n    }\n" + "export { ejecutarPruebas };\n";
const destino = join(raiz, "tools/.pruebas-originales.mjs");
writeFileSync(destino, codigo);
const { ejecutarPruebas } = await import(pathToFileURL(destino).href);
const pruebas = ejecutarPruebas();
const correctas = pruebas.filter((p) => p.correcta).length;
console.log(JSON.stringify({ total: pruebas.length, correctas, pruebas }, null, 1));
