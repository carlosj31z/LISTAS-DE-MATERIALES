/* Piezas compartidas por las pruebas.

   La página se sirve desde este repositorio aunque la dirección sea la publicada, y Supabase se
   reemplaza por una base en memoria: ninguna prueba lee ni escribe los datos reales. La sesión es
   de un correo inventado, que se agrega a la lista de permitidos solo en la copia servida. */
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const RAIZ = path.join(__dirname, '..');
const APP = 'https://listas-de-materiales.vercel.app/';
const CORREO = 'prueba@ejemplo.test';
const CORS = { 'access-control-allow-origin':'*', 'access-control-allow-headers':'*', 'access-control-allow-methods':'*', 'access-control-expose-headers':'*' };

const esperar = ms => new Promise(r => setTimeout(r, ms));
let fallos = 0;
function ok(nombre, bien, detalle){
  if(!bien) fallos++;
  console.log((bien ? 'OK    ' : 'MAL   ') + nombre + (detalle !== undefined && !bien ? '  ' + JSON.stringify(detalle) : ''));
}
// Corre las pruebas pedidas en la línea de comandos (o todas) a la vez, cada una en su contexto.
async function correr(pruebas){
  const { chromium } = require('playwright');
  // El navegador de Playwright si está; si no, el Chrome o Edge ya instalado.
  let navegador = null;
  for(const channel of [undefined, 'chrome', 'msedge']){
    try{ navegador = await chromium.launch({ channel }); break; }
    catch(e){ if(!/Executable doesn't exist|is not found at|is not installed/i.test(e.message)) throw e; }
  }
  if(!navegador) throw new Error('No encontré Chrome ni Edge en este equipo.');
  const pedidas = process.argv.slice(2);
  await Promise.all((pedidas.length ? pedidas : Object.keys(pruebas)).map(k =>
    pruebas[k](navegador).catch(e => ok(k, false, e.message.slice(0, 400)))));
  await navegador.close();
  process.exit(fallos ? 1 : 0);
}

/* ---------- Base en memoria, con las reglas de PostgREST que usa la página ---------- */
function filaDe(tabla, i){
  const material = String(5000000000 + i % 700), alt = String(1 + Math.floor(i / 700));
  if(tabla === 'mm_materiales') return { Material:String(5000000000 + i), 'Texto Material':'MAT ' + i, 'Tipo material':'ZSEB', 'Creado el':'10/15/24' };
  if(tabla === 'mm_bom') return { Material:material, 'Lista mat.alternat.':alt, 'Centro-instalación':'1020', 'Descripción de LMat':'L' + i, 'Creado el':String(45000 + i % 300), 'Stat.txt.breve':'Activo' };
  if(tabla === 'mm_bom_componentes') return { Material:material, 'Lista mat.alternat.':alt, 'Núm.posición':String(i), Componente:String(5000000000 + (i * 7) % 2600), 'Cantidad componente':2 };
  return { Material:material, 'Lista mat.alternat.':'1', Centro:'1020', 'Versión fabricación':String(i) };
}
function crearBase({ vacia = false } = {}){
  const base = { tablas:{ mm_materiales:[], mm_bom:[], mm_bom_componentes:[], mm_vfab:[], mm_programa_produccion:[], mm_cat3_manual:[] }, pedidos:[], escrituras:0 };
  base.llenar = (tabla, n, desde, carga, conHueco) => {
    let id = desde;
    base.tablas[tabla] = Array.from({ length:n }, (_, i) => { if(conHueco && i === 500) id += 1700; return { id:id++, carga_id:carga, data:filaDe(tabla, i) }; });
  };
  if(!vacia){
    base.llenar('mm_materiales', 2600, 1001, 'c1790000000000_a');
    base.llenar('mm_bom', 1400, 5001, 'c1790000000000_b');
    base.llenar('mm_bom_componentes', 3300, 9001, 'c1790000000000_c', true); // con ids salteados
    base.llenar('mm_vfab', 900, 1, 'c1790000000000_d');
  }
  return base;
}
// base.demora(tabla, esDatos), base.falla(tabla, esDatos, directa) y base.lento (ms por guardado) simulan una red mala.
async function atenderBase(ruta, base){
  const pedido = ruta.request(), url = new URL(pedido.url()), tabla = url.pathname.split('/').pop(), metodo = pedido.method();
  const responder = r => ruta.fulfill(Object.assign({ status:200, headers:CORS }, r)).catch(() => {});
  if(!url.pathname.startsWith('/rest/v1/')) return ruta.abort();
  if(metodo === 'OPTIONS') return responder({});
  if(metodo === 'POST'){
    if(base.lento) await esperar(base.lento);
    let id = base.tablas[tabla].reduce((m, x) => Math.max(m, x.id), 100000);
    JSON.parse(pedido.postData()).forEach(x => base.tablas[tabla].push(Object.assign({ id:++id }, x)));
    base.escrituras++;
    return responder({ status:201 });
  }
  if(metodo === 'DELETE'){
    const ids = new Set(url.searchParams.get('id').replace(/^in\.\(|\)$/g, '').split(',').map(Number));
    base.tablas[tabla] = base.tablas[tabla].filter(x => !ids.has(x.id));
    base.escrituras++;
    return responder({ status:204 });
  }
  let filas = base.tablas[tabla] || [];
  const total = filas.length, directa = url.searchParams.has('apikey'), esDatos = url.searchParams.get('select') === 'data';
  base.pedidos.push(tabla + (esDatos ? ':datos' : ':firma'));
  if(base.demora) await esperar(base.demora(tabla, esDatos));
  if(base.falla && base.falla(tabla, esDatos, directa)) return responder({ status:500, headers:{ ...CORS, 'content-type':'application/json' }, body:'{"message":"timeout"}' });
  for(const v of url.searchParams.getAll('id')){ const [op, n] = v.split('.'); filas = filas.filter(x => op === 'gte' ? x.id >= +n : x.id <= +n); }
  if((url.searchParams.get('order') || '').startsWith('id.desc')) filas = filas.slice().reverse();
  filas = filas.slice(0, Math.min(1000, +(url.searchParams.get('limit') || 1000)));
  return responder({ headers:{ ...CORS, 'content-type':'application/json', 'content-range':'0-0/' + total }, body:JSON.stringify(filas) });
}

/* ---------- Página ---------- */
function sesionPrueba(){
  const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url'), vence = Math.floor(Date.now() / 1000) + 36000;
  return { access_token:b64({ alg:'HS256', typ:'JWT' }) + '.' + b64({ sub:'u1', exp:vence }) + '.x', token_type:'bearer', expires_in:36000, expires_at:vence, refresh_token:'r', user:{ id:'u1', aud:'authenticated', email:CORREO } };
}
async function servirPagina(ctx, base, { sesion = true } = {}){
  const huella = crypto.createHash('sha256').update(CORREO).digest('hex');
  await ctx.route(APP + '**', ruta => {
    const nombre = decodeURIComponent(new URL(ruta.request().url()).pathname.slice(1)) || 'index.html', archivo = path.join(RAIZ, nombre);
    if(!archivo.startsWith(RAIZ) || !fs.existsSync(archivo)) return ruta.fulfill({ status:404, body:'' });
    if(nombre !== 'index.html') return ruta.fulfill({ path:archivo });
    return ruta.fulfill({ contentType:'text/html; charset=utf-8', body:fs.readFileSync(archivo, 'utf8').replace('CORREOS_PERMITIDOS_SHA256 = [', "CORREOS_PERMITIDOS_SHA256 = ['" + huella + "',") });
  });
  await ctx.route(/^https:\/\/[a-z0-9]+\.supabase\.co\//, ruta => atenderBase(ruta, base));
  if(!sesion) return;
  await ctx.addInitScript(([app, s]) => { try{ if(location.href.indexOf(app) === 0 && !localStorage.getItem('sb-listas-sesion')) localStorage.setItem('sb-listas-sesion', s); }catch(e){} },
    [APP, JSON.stringify(sesionPrueba())]);
}
const esperarListo = p => p.waitForFunction(() => { const v = document.getElementById('globalLoadingOverlay'); return v && v.classList.contains('hidden') && window.MM_ROWS && window.MM_ROWS.length; }, null, { timeout:60000, polling:50 });

/* ---------- Tampermonkey simulado ----------
   Inyecta el script de SAP con un sustituto de las funciones GM_*, así se prueba sin instalar la
   extensión. El almacén es compartido por todas las pestañas y marcos, como en Tampermonkey. */
async function ponerScriptSAP(ctx, { alAbrir, alCambiar } = {}){
  const guion = fs.readFileSync(path.join(RAIZ, 'sap/datos-maestros-sap.user.js'), 'utf8');
  const xlsx = fs.readFileSync(path.join(RAIZ, 'vendor/xlsx-0.20.1.full.min.js'), 'utf8');
  const version = /@version\s+(\S+)/.exec(guion)[1], almacen = {};
  await ctx.exposeBinding('__gmPoner', (_, clave, valor) => {
    const antes = almacen[clave];
    if(valor === undefined || valor === null) delete almacen[clave]; else almacen[clave] = valor;
    if(alCambiar) alCambiar(clave, valor, almacen);
    for(const p of ctx.pages()) for(const f of p.frames()) f.evaluate(([k, a, v]) => { if(window.__gmRecibir) window.__gmRecibir(k, a, v); }, [clave, antes, valor]).catch(() => {});
  });
  await ctx.exposeBinding('__gmAbrir', (_, url) => alAbrir(url));
  await ctx.route('**/__gm__', ruta => ruta.fulfill({ contentType:'application/json', body:JSON.stringify(almacen) }));
  await ctx.addInitScript({ content:`(function(){
    if(!/\\/sap\\/bc\\//.test(location.pathname) && location.href.indexOf('${APP}') !== 0) return;
    var x = new XMLHttpRequest(); x.open('GET', location.origin + '/__gm__', false); x.send();
    var cache = JSON.parse(x.responseText), oyentes = [];
    window.__gmRecibir = function(k, a, v){ if(v === undefined || v === null) delete cache[k]; else cache[k] = v; oyentes.forEach(function(o){ if(o[0] === k) o[1](k, a, v, true); }); };
    (function(unsafeWindow, GM_getValue, GM_setValue, GM_deleteValue, GM_addValueChangeListener, GM_openInTab, GM_setClipboard, GM_info){
      var exports, module, define;
      ${xlsx}
      ${guion}
    })(window,
      function(k, d){ return k in cache ? JSON.parse(JSON.stringify(cache[k])) : d; },
      function(k, v){ v = JSON.parse(JSON.stringify(v)); cache[k] = v; window.__gmPoner(k, v); },
      function(k){ delete cache[k]; window.__gmPoner(k); },
      function(k, f){ oyentes.push([k, f]); },
      function(url){ window.__gmAbrir(url); },
      function(t){ window.__copiado = t; },
      { script:{ version:'${version}' } });
  })();` });
  return almacen;
}

module.exports = { RAIZ, APP, CORREO, sesionPrueba, esperar, ok, correr, crearBase, servirPagina, esperarListo, ponerScriptSAP };
