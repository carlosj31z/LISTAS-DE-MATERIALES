/* Chrome de pruebas VISIBLE contra el SAP real. Corre en la computadora de la persona, que inicia
   sesión ella misma en la ventana: la contraseña no pasa por este programa ni por Claude.

     node sap-real.js                 pregunta la dirección de SAP (la recuerda para la próxima)
     node sap-real.js --control       además deja que otro programa de este equipo maneje la ventana:
                                      chromium.connectOverCDP('http://127.0.0.1:9333')

   Trae puesto el script de envío, sin instalar Tampermonkey. Datos Maestros se abre con la versión
   de este repositorio y una base SIMULADA y vacía: nada de lo que se exporte llega a los datos reales.

   Todo queda en pruebas/salida/, que no se sube al repositorio:
     diagnostico.json   por qué vía salió cada archivo, qué controles se usaron y las descargas no atrapadas
     *.xlsx             los archivos atrapados, para compararlos con un export hecho a mano */
const fs = require('fs'), path = require('path'), readline = require('readline/promises');
const { chromium } = require('playwright');
const { crearBase, servirPagina, ponerScriptSAP } = require('./comun');
const SALIDA = path.join(__dirname, 'salida'), RECUERDO = path.join(SALIDA, 'direccion.txt');
const NOMBRES = { mm:'Maestro de Materiales', bom:'Listas de Materiales', comp:'Componentes', vfab:'Versiones de Fabricación' };

(async () => {
  fs.mkdirSync(SALIDA, { recursive:true });
  const args = process.argv.slice(2), recordada = fs.existsSync(RECUERDO) ? fs.readFileSync(RECUERDO, 'utf8').trim() : '';
  let direccion = args.find(a => /^https?:/.test(a)) || recordada;
  if(!direccion){ const rl = readline.createInterface({ input:process.stdin, output:process.stdout }); direccion = (await rl.question('Pega la dirección de tu SAP Fiori: ')).trim(); rl.close(); }
  fs.writeFileSync(RECUERDO, direccion);

  const soyRoot = !!process.getuid && process.getuid() === 0;
  // El Chromium de Playwright si está; si no, el Chrome o Edge ya instalado. Siempre con un perfil
  // aparte: no usa ni toca las sesiones y extensiones del navegador de la persona.
  let ctx = null;
  for(const channel of [undefined, 'chrome', 'msedge']){
    try{
      ctx = await chromium.launchPersistentContext(path.join(__dirname, 'perfil-chrome'), {
        channel, headless:false, viewport:null, acceptDownloads:true, chromiumSandbox:!soyRoot,
        args:['--start-maximized'].concat(args.includes('--control') ? ['--remote-debugging-port=9333'] : [])
      });
      break;
    }catch(e){ if(!/Executable doesn't exist|is not found at|is not installed/i.test(e.message)) throw e; }
  }
  if(!ctx) throw new Error('No encontré Chrome ni Edge en este equipo.');

  // Sin parámetros ni identificador de sesión: solo la ruta.
  const ruta = u => u.startsWith('blob:') ? 'blob:' : u.startsWith('data:') ? 'data:' : (() => { try{ return new URL(u).pathname.split(';')[0]; }catch(e){ return ''; } })();
  const noAtrapadas = [], adjuntos = []; let almacen = {};
  const escribir = () => fs.writeFileSync(path.join(SALIDA, 'diagnostico.json'), JSON.stringify({ hora:new Date().toISOString(), eventos:almacen.diagnostico || [], pasos:almacen.pasos || [], noAtrapadas, adjuntos }, null, 1));

  await servirPagina(ctx, crearBase({ vacia:true }));
  const vistas = {};
  almacen = await ponerScriptSAP(ctx, {
    alAbrir: async url => { const p = await ctx.newPage(); await p.goto(url); },
    alCambiar: (clave, valor, todo) => {
      almacen = todo;
      if(clave === 'diagnostico' || clave === 'pasos') return escribir();
      const [que, id] = clave.split('_');
      if(!valor || !NOMBRES[id]) return;
      if(que === 'envio'){
        const archivo = path.join(SALIDA, id + '-' + new Date().toISOString().slice(0, 19).replace(/[:T]/g, '') + (path.extname(valor.nombre) || '.xlsx'));
        fs.writeFileSync(archivo, Buffer.from(valor.datos.split(',')[1], 'base64'));
        console.log('ATRAPADO  ' + NOMBRES[id] + ': ' + valor.filas + ' filas → ' + path.basename(archivo));
      }
      if(que === 'estado' && vistas[id] !== valor.n + valor.fase && ['listo', 'error', 'confirmar'].includes(valor.fase)){
        vistas[id] = valor.n + valor.fase;
        console.log((valor.fase === 'listo' ? 'CARGADO   ' : 'REVISAR   ') + NOMBRES[id] + ': ' + (valor.texto || valor.filas + ' filas') + (valor.fase === 'listo' ? ' (base simulada)' : ''));
      }
    }
  });

  const vigilar = p => p.on('download', async d => {
    const nombre = d.suggestedFilename().replace(/[^\w.\- ]/g, '_');
    noAtrapadas.push({ hora:new Date().toISOString(), extension:path.extname(nombre), via:ruta(d.url()) }); escribir();
    await d.saveAs(path.join(SALIDA, 'no-atrapado-' + nombre)).catch(() => {});
    console.log('NO ATRAPADO  ' + nombre + ' salió por ' + ruta(d.url()));
  });
  ctx.pages().forEach(vigilar); ctx.on('page', vigilar);
  ctx.on('response', r => { const c = r.headers()['content-disposition'] || ''; if(/attachment/i.test(c)){ adjuntos.push({ hora:new Date().toISOString(), metodo:r.request().method(), recurso:r.request().resourceType(), tipo:r.headers()['content-type'], ruta:ruta(r.url()) }); escribir(); } });

  const p = ctx.pages()[0] || await ctx.newPage();
  await p.goto(direccion).catch(e => console.log('No abrió: ' + e.message.split('\n')[0]));
  console.log('\nInicia sesión en la ventana que se abrió y exporta los reportes como siempre.\nEste programa termina cuando cierres la ventana.\n');
  await new Promise(r => ctx.on('close', r));
  console.log('Listo. Diagnóstico en pruebas/salida/diagnostico.json (' + noAtrapadas.length + ' archivo(s) sin atrapar).');
  process.exit(0);
})().catch(e => { console.error(e.message); process.exit(1); });
