/* Pruebas de la página con la base simulada: apertura, copia local, fallas de red y pestañas.
   Uso: node pagina.js [copia] [lenta] [fallas] [guardar] [sinalmacen] [pestanas] */
const { APP, ok, correr, crearBase, servirPagina, esperarListo } = require('./comun');
const TODAS = '[2600,1400,3300,900]';

async function abrir(navegador, base){
  const ctx = await navegador.newContext({ viewport:{ width:1366, height:900 }, acceptDownloads:true });
  await servirPagina(ctx, base);
  const p = await ctx.newPage(); p.errores = [];
  p.on('pageerror', e => p.errores.push(e.message));
  p.entrar = async () => { base.pedidos.length = 0; await p.goto(APP, { waitUntil:'commit' }); };
  p.entrarYEsperar = async () => { await p.entrar(); await esperarListo(p); await p.evaluate(() => window.__globalLoading.listas); };
  return p;
}
const filas = p => p.evaluate(() => JSON.stringify([window.MM_ROWS, window.BOM_ROWS, window.BOM_COMP_ROWS, window.BOM_VFAB_ROWS].map(x => (x || []).length)));
const datos = base => base.pedidos.filter(x => x.endsWith(':datos'));
const todo = p => p.evaluate(() => JSON.stringify([MM_ROWS, BOM_ROWS, BOM_COMP_ROWS, BOM_VFAB_ROWS]));
const tapada = p => p.evaluate(() => !document.getElementById('globalLoadingOverlay').classList.contains('hidden'));

correr({
  async copia(nav){
    const base = crearBase(), p = await abrir(nav, base);
    await p.entrarYEsperar();
    ok('1ª apertura: todas las filas, aunque haya ids salteados', await filas(p) === TODAS, await filas(p));
    const antes = await todo(p);
    await p.waitForTimeout(3500); await p.entrarYEsperar();
    ok('2ª apertura: no descarga datos y son idénticos', !datos(base).length && antes === await todo(p), base.pedidos);
    ok('las fechas de las listas se leen', /\d\d\/\d\d\/202\d/.test(await p.textContent('#bomTableBody')));
    base.llenar('mm_bom', 1200, 20001, 'c1795000000000_z'); await p.entrarYEsperar();
    ok('archivo nuevo: baja solo esa tabla', datos(base).length === 2 && datos(base).every(x => x === 'mm_bom:datos'), base.pedidos);
    await p.waitForTimeout(3200); await p.evaluate(() => document.getElementById('sesionSalirBtn').click()); await p.waitForTimeout(2500);
    const quedan = await p.evaluate(() => new Promise(r => { const a = indexedDB.open('listas-copia', 1); a.onupgradeneeded = () => a.result.createObjectStore('tablas'); a.onsuccess = () => { const k = a.result.transaction('tablas').objectStore('tablas').count(); k.onsuccess = () => r(k.result); }; }));
    ok('cerrar sesión borra la copia', quedan === 0, quedan); ok('sin errores', !p.errores.length, p.errores);
  },
  async lenta(nav){
    const base = crearBase(); base.demora = (tabla, esDatos) => esDatos && tabla !== 'mm_materiales' ? 3500 : 60;
    const p = await abrir(nav, base); await p.entrar(); await esperarListo(p);
    ok('el Maestro se usa mientras bajan las listas', await p.evaluate(() => window.__globalLoading.faltanListas() && !document.getElementById('cargaAparte').hidden));
    await p.click('#mmTbody tr td:nth-child(2)'); await p.waitForTimeout(150);
    ok('el detalle avisa que faltan las listas', /Descargando las listas/.test(await p.innerText('#mmDrawerBody')));
    await p.evaluate(() => window.__globalLoading.listas); await p.waitForTimeout(200);
    ok('y se completa solo', !/Descargando/.test(await p.innerText('#mmDrawerBody')));
    const p2 = await abrir(nav, base); await p2.entrar(); await esperarListo(p2); await p2.click('#tabBtnBOM'); await p2.waitForTimeout(100);
    ok('al entrar a Listas antes de tiempo vuelve la ventana de carga', await tapada(p2));
  },
  async fallas(nav){
    const base = crearBase(); base.falla = (tabla, esDatos, directa) => esDatos && directa;
    const p = await abrir(nav, base); await p.entrarYEsperar();
    ok('si falla la vía directa usa el cliente de Supabase', await filas(p) === TODAS, await filas(p));
    const base2 = crearBase(); base2.falla = (tabla, esDatos) => esDatos && tabla === 'mm_bom_componentes';
    const p2 = await abrir(nav, base2); await p2.entrar(); await p2.waitForFunction(() => window.__globalLoading && !window.__globalLoading.faltanListas(), null, { timeout:20000 }); await p2.waitForTimeout(400);
    ok('tabla que no responde: avisa y no se queda pegada', !(await tapada(p2)) && /No se pudieron traer/.test(await p2.textContent('#avisosPila')));
  },
  async guardar(nav){
    const base = crearBase(), p = await abrir(nav, base); await p.entrarYEsperar(); await p.waitForTimeout(3000);
    const error = await p.evaluate(async () => (await window.__sbInsertAll('mm_vfab', [{ data:{ Material:'1', 'Lista mat.alternat.':'1', 'Versión fabricación':'x' } }])).error);
    await p.waitForTimeout(5000); await p.entrarYEsperar();
    ok('tras guardar un archivo la copia se renueva sola', !error && !datos(base).length && await filas(p) === '[2600,1400,3300,901]', [await filas(p), base.pedidos]);
  },
  async sinalmacen(nav){
    const base = crearBase(), p = await abrir(nav, base);
    await p.addInitScript(() => Object.defineProperty(window, 'indexedDB', { value:{ open(){ throw new Error('bloqueada'); } } }));
    await p.entrarYEsperar(); await p.waitForTimeout(3000);
    ok('navegador sin almacenamiento: carga igual', await filas(p) === TODAS && !p.errores.length, p.errores);
  },
  async pestanas(nav){
    const p = await abrir(nav, crearBase()); await p.entrarYEsperar();
    for(const t of ['BOM', 'Arbol', 'Donde', 'Explosion', 'Nomenclatura']){ await p.click('#tabBtn' + t); await p.waitForTimeout(80); }
    await p.click('#tabBtnDonde'); await p.fill('#duCodigo', '5000000007'); await p.press('#duCodigo', 'Enter'); await p.waitForTimeout(300);
    ok('Dónde se usa encuentra listas', (await p.$$('#duSecListas tbody tr')).length === 2);
    await p.click('#tabBtnMM'); const [d] = await Promise.all([p.waitForEvent('download', { timeout:15000 }), p.click('text=Exportar XLSX')]);
    ok('exporta el Maestro a Excel', /\.xlsx$/.test(d.suggestedFilename())); ok('sin errores al recorrer las pestañas', !p.errores.length, p.errores);
  }
});
