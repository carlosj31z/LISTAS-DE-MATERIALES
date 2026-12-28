/* Prueba de punta a punta del envío desde SAP con un SAP de mentira: exporta, el script atrapa el
   archivo, lo entrega a la página y esta lo guarda en la base simulada.
   Uso: node sap-simulado.js [fiori] [webgui] [direccion] [ajenos] [pocas] [corte] [sinsesion] [pasos] [avion]
        [unclic] [aviso] [impresora] [sesionlenta] [otrapestana] [turnos]
   UI5=1.96.51 node sap-simulado.js fiori   → prueba con otra versión del exportador de Fiori. */
const fs = require('fs'), path = require('path');
const { RAIZ, APP, CORREO, sesionPrueba, esperar, ok, correr, crearBase, servirPagina, ponerScriptSAP } = require('./comun');
const { guiFalsa, versionesFalsa } = require('./sap-falso');
const XLSX = require(path.join(RAIZ, 'vendor/xlsx-0.20.1.full.min.js'));
const SAP = 'https://sap.prueba.test/sap/bc/', GUI = '/sap/bc/gui/sap/its/webgui';
const TIPO = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function excel(n, fila){
  const libro = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(libro, XLSX.utils.json_to_sheet(Array.from({ length:n }, (_, i) => fila(i))), 'Sheet1');
  return Buffer.from(XLSX.write(libro, { type:'buffer', bookType:'xlsx' }));
}
const maestro = n => excel(n, i => ({ Material:String(5000000000 + i), 'Texto Material':'NUEVO ' + i, 'Tipo material':'ZSEB', 'Nro. antiguo de material':'' }));
const listas = n => excel(n, i => ({ Material:String(5000000000 + i), 'Centro-instalación':'1020', 'Lista mat.alternat.':'1', 'Utilización LMat':'1', 'Creado el':45580 }));
const componentes = n => excel(n, i => ({ Material:String(5000000000 + i % 700), 'Lista mat.alternat.':'1', Componente:String(5000001000 + i), 'Núm.posición':String(i), 'Relevancia p.fabr.':'X' }));
const versiones = n => excel(n, i => ({ Material:String(5000000000 + i), Centro:'1020', 'Versión fabricación':'0001', 'Status de bloqueo':'', 'Lista mat.alternat.':'1', 'Utilización LMat':'1' }));
const otroReporte = () => excel(1, () => ({ Pedido:1, Proveedor:'X' }));

async function mundo(nav, { sesion = true, archivos = {} } = {}){
  const ctx = await nav.newContext({ viewport:{ width:1366, height:860 }, acceptDownloads:true });
  const m = { ctx, base:crearBase(), descargas:[], abiertas:0, pedidos:{}, errores:[] };
  await servirPagina(ctx, m.base, { sesion });
  m.gm = await ponerScriptSAP(ctx, { alAbrir: async url => { m.abiertas++; await (await ctx.newPage()).goto(url); } });
  await ctx.route(url => url.hostname === 'sap.prueba.test' && url.pathname !== '/__gm__', ruta => {
    const u = new URL(ruta.request().url()); m.pedidos[u.pathname] = (m.pedidos[u.pathname] || 0) + 1;
    if(archivos[u.pathname]) return ruta.fulfill({ headers:{ 'content-type':TIPO, 'content-disposition':'attachment; filename="export.xlsx"' }, body:archivos[u.pathname] });
    // Los marcos del envío con un clic se reconocen por estos parámetros; el resto sigue con la pantalla fija.
    const falsa = u.searchParams.has('~nosplash') ? guiFalsa : u.searchParams.get('sap-language') === 'ES' ? versionesFalsa : null;
    if(falsa) return ruta.fulfill({ contentType:'text/html; charset=utf-8', body:'<!doctype html><title></title><body><script>(' + falsa + ')()</script>' });
    return ruta.fulfill({ contentType:'text/html; charset=utf-8', body: u.pathname.includes('ui2/flp')
      ? '<!doctype html><title>Página de inicio</title><body><iframe style="width:900px;height:300px" src="' + GUI + ';~sid=ABC?~transaction=CEWB"></iframe>'
      : '<!doctype html><title>EWB: Criterios</title><body><label for="M0:46">Centro 1020</label><input id="M0:46"><div id="M0:50" role="button" title="Ejecutar (F8)">Ejecutar</div><p id="celda">5000009999 DATO PRIVADO</p>' });
  });
  ctx.on('page', p => { p.on('pageerror', e => m.errores.push(e.message)); p.on('download', async d => m.descargas.push([d.suggestedFilename(), fs.statSync(await d.path()).size])); });
  m.sap = await ctx.newPage(); await m.sap.goto(SAP + 'ui2/flp?sap-client=300#Shell-home');
  await m.sap.waitForSelector('#datos-maestros-sap', { state:'attached' });
  m.gui = m.sap.frames().find(f => f.url().includes('webgui'));
  m.fase = async (id, fases, ms = 30000) => {
    for(const fin = Date.now() + ms; Date.now() < fin; await esperar(100)){ const e = m.gm['estado_' + id]; if(e && [].concat(fases).includes(e.fase)) return e; }
    throw new Error(id + ' no llegó a ' + fases + ': ' + JSON.stringify([m.gm['estado_' + id], m.gm.diagnostico, m.pedidos]));
  };
  m.boton = texto => m.sap.evaluate(t => [...document.getElementById('datos-maestros-sap').shadowRoot.querySelectorAll('button')].find(b => b.textContent === t).click(), texto);
  m.exportar = (archivo, nombre = 'export.xlsx') => m.gui.evaluate(([bytes, nombre, tipo]) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type:tipo })); a.download = nombre; a.click(); }, [[...archivo], nombre, TIPO]);
  return m;
}

correr({
  async fiori(nav){
    const m = await mundo(nav), columnas = Array.from({ length:45 }, (_, i) => 'Col ' + i);
    Object.assign(columnas, { 0:'Material', 1:'Centro', 2:'Versión fabricación', 3:'Status de bloqueo', 9:'Fecha fin validez', 19:'Fecha fin validez', 24:'Lista mat.alternat.', 44:'Utilización LMat' });
    await m.sap.addScriptTag({ url:'https://ui5.sap.com/' + (process.env.UI5 ? process.env.UI5 + '/' : '') + 'resources/sap-ui-core.js' });
    const version = await m.sap.evaluate(cab => new Promise((si, no) => sap.ui.require(['sap/ui/export/Spreadsheet'], S => {
      const filas = Array.from({ length:1000 }, (_, i) => Object.assign(Object.fromEntries(cab.map((c, k) => ['p' + k, ''])), { p0:String(5000000000 + i), p1:'PLANTA ATE (1020)', p2:'VERSION (0001)', p3:'No bloqueado ()', p24:'1', p44:'Producción (1)' }));
      new S({ workbook:{ columns:cab.map((c, k) => ({ label:c, property:'p' + k })) }, dataSource:filas, fileName:'Versiones.xlsx' }).build().then(() => si(sap.ui.version), no);
    }, no)), columnas);
    const e = await m.fase('vfab', ['listo', 'error']);
    ok('Versiones con el exportador real de Fiori (UI5 ' + version + ')', e.fase === 'listo' && m.base.tablas.mm_vfab.length === 1000, e);
    ok('no descargó nada y abrió Datos Maestros una sola vez', !m.descargas.length && m.abiertas === 1, [m.descargas, m.abiertas]); ok('sin errores', !m.errores.length, m.errores);
  },
  async webgui(nav){
    const A = GUI + '/download/a.xlsx', B = GUI + '/export/b', C = GUI + '/download/c.xlsx';
    const m = await mundo(nav, { archivos:{ [A]:maestro(2700), [B]:listas(1500), [C]:componentes(3400) } });
    await m.gui.evaluate(u => { const a = document.createElement('a'); a.href = u + '?~x=1'; a.click(); }, A);
    await m.gui.evaluate(u => { const i = document.createElement('iframe'); document.body.append(i); i.src = u + '?~id=2'; }, B);
    await m.gui.evaluate(u => { window.open(u); }, C);
    const r = await Promise.all(['mm', 'bom', 'comp'].map(id => m.fase(id, ['listo', 'error'])));
    ok('enlace, marco oculto y ventana: los tres se cargan', r.every(e => e.fase === 'listo'), r);
    ok('la base quedó con lo nuevo', m.base.tablas.mm_materiales.length === 2700 && m.base.tablas.mm_bom.length === 1500 && m.base.tablas.mm_bom_componentes.length === 3400);
    ok('cada archivo se pidió a SAP una sola vez', [A, B, C].every(k => m.pedidos[k] === 1), m.pedidos); await esperar(300); // se borran justo después de avisar
    ok('no quedan archivos en el almacén', !Object.keys(m.gm).some(k => k.startsWith('envio_')));
  },
  async direccion(nav){
    const D = GUI + '/download/d.xlsx', Z = GUI + '/export/pagina', m = await mundo(nav, { archivos:{ [D]:componentes(3400) } });
    await m.gui.evaluate(u => { location.href = u; }, D);
    ok('cambio de dirección del marco: se carga', (await m.fase('comp', ['listo', 'error'])).fase === 'listo' && m.pedidos[D] === 1 && !m.descargas.length, [m.pedidos, m.descargas]);
    await m.gui.evaluate(u => { location.href = u; }, Z).catch(() => {}); await esperar(1500);
    ok('si no era un archivo, SAP sigue su camino', m.sap.frames().some(f => f.url().endsWith('/export/pagina')), m.sap.frames().map(f => f.url()));
  },
  async ajenos(nav){
    const otro = otroReporte(), Z = GUI + '/download/z.xlsx', m = await mundo(nav, { archivos:{ [Z]:otro } });
    await m.exportar(otro, 'pedidos.xlsx'); await esperar(1500);
    ok('otro Excel se descarga normal e intacto', JSON.stringify(m.descargas) === JSON.stringify([['pedidos.xlsx', otro.length]]), m.descargas);
    await m.gui.evaluate(u => { const i = document.createElement('iframe'); document.body.append(i); i.setAttribute('src', u); }, Z); await esperar(1500);
    ok('igual si viene del servidor, sin pedirlo dos veces', m.descargas.length === 2 && m.pedidos[Z] === 1, [m.descargas, m.pedidos]);
    const interruptor = () => m.sap.evaluate(() => document.getElementById('datos-maestros-sap').shadowRoot.querySelector('.activo').click());
    await interruptor(); await m.exportar(maestro(2700)); await esperar(1500); ok('con el envío apagado se descarga', m.descargas.length === 3 && !m.abiertas); await interruptor();
    await m.gui.evaluate(async bytes => { const h = await (await navigator.storage.getDirectory()).getFileHandle('export.xlsx', { create:true }), s = await h.createWritable(); await s.write(new Uint8Array(bytes)); await s.close(); }, [...maestro(2700)]);
    ok('guardado por SAP en una carpeta: también se envía', (await m.fase('mm', ['listo', 'error'])).fase === 'listo');
  },
  async pocas(nav){
    const m = await mundo(nav); await m.exportar(listas(40)); await m.fase('bom', 'confirmar');
    ok('export con pocas filas: pregunta y no toca nada', !m.base.escrituras && m.base.tablas.mm_bom.length === 1400);
    await esperar(200); await m.boton('No reemplazar'); await m.fase('bom', 'cancelado'); ok('"No reemplazar" deja todo igual', !m.base.escrituras);
    await esperar(200); await m.exportar(listas(40)); await m.fase('bom', 'confirmar'); await esperar(200); await m.boton('Reemplazar igual'); await m.fase('bom', 'listo'); ok('"Reemplazar igual" lo carga', m.base.tablas.mm_bom.length === 40);
  },
  async corte(nav){
    const m = await mundo(nav); m.base.lento = 400; await m.exportar(maestro(2700)); await m.fase('mm', 'guardando'); await esperar(1500);
    await m.ctx.pages().find(p => p.url().startsWith(APP)).close(); await esperar(600); m.base.lento = 0;
    const p = await m.ctx.newPage(); await p.goto(APP); await esperar(500); await m.fase('mm', 'listo'); ok('pestaña cerrada a medias: al reabrir termina sola', m.base.tablas.mm_materiales.length === 2700, m.base.tablas.mm_materiales.length);
  },
  async sinsesion(nav){ const m = await mundo(nav, { sesion:false }); await m.exportar(maestro(2700)); await m.fase('mm', 'login'); ok('sin iniciar sesión en la página: avisa y no escribe', !m.base.escrituras); },
  async sesionlenta(nav){
    // Sesión guardada pero vencida, que Supabase tarda en renovar: no hay que pedirle a la persona que entre.
    const m = await mundo(nav, { sesion:false }), fases = new Set(); let renovada = 0;
    await m.ctx.route(/supabase\.co\/auth\/v1\/token/, async r => { renovada++; await esperar(5000); await r.fulfill({ headers:{ 'access-control-allow-origin':'*', 'access-control-allow-headers':'*' }, contentType:'application/json', body:r.request().method() === 'OPTIONS' ? '' : JSON.stringify(sesionPrueba()) }).catch(() => {}); });
    await m.ctx.addInitScript(([app, s]) => { if(location.href.indexOf(app) === 0 && !localStorage.getItem('sb-listas-sesion')) localStorage.setItem('sb-listas-sesion', s); }, [APP, JSON.stringify({ ...sesionPrueba(), expires_at:1000 })]);
    const mirar = setInterval(() => fases.add((m.gm.estado_mm || {}).fase), 50);
    await m.exportar(maestro(2700)); const e = await m.fase('mm', ['listo', 'error']); clearInterval(mirar);
    ok('sesión lenta en renovarse: carga sin pedir que inicie sesión', renovada > 0 && e.fase === 'listo' && !fases.has('login'), [renovada, e, [...fases]]);
  },
  async turnos(nav){
    const m = await mundo(nav), total = () => m.sap.evaluate(() => document.getElementById('datos-maestros-sap').shadowRoot.querySelector('.total').textContent);
    m.base.lento = 700; const t0 = Date.now() - 1000; await m.exportar(maestro(2700)); await m.fase('mm', 'guardando');
    await m.exportar(versiones(1000)); const e = await m.fase('vfab', ['cola', 'login', 'listo']);
    ok('mientras se guarda otro reporte dice que espera su turno, no que inicie sesión', e.fase === 'cola', e);
    await m.sap.evaluate(t => window.__gmPoner('corrida', { t:Date.now(), inicio:t, fin:Date.now(), reportes:{} }), t0); await esperar(200);
    const antes = await total(); m.base.lento = 0; const fin = await Promise.all(['mm', 'vfab'].map(id => m.fase(id, ['listo', 'error']))); await esperar(300);
    ok('"Último envío" sale solo cuando todo quedó guardado', /Falta guardarlos/.test(antes) && /^Último envío/.test(await total()) && fin.every(x => x.fase === 'listo'), [antes, await total(), fin]);
    ok('no abre una segunda pestaña', m.abiertas === 1, m.abiertas);
  },
  async otrapestana(nav){
    const m = await mundo(nav, { sesion:false });
    await m.ctx.route(/supabase\.co\/auth\/v1\/token/, r => r.fulfill({ headers:{ 'access-control-allow-origin':'*', 'access-control-allow-headers':'*' }, contentType:'application/json', body:r.request().method() === 'OPTIONS' ? '' : JSON.stringify(sesionPrueba()) }));
    await m.exportar(maestro(2700)); await m.fase('mm', 'login');
    const p = await m.ctx.newPage(); await p.goto(APP); await p.fill('#loginCorreo', CORREO); await p.fill('#loginClave', 'x'); await p.click('#loginBtn');
    ok('si inicia sesión en otra pestaña de Datos Maestros, la que esperaba entra sola y carga', (await m.fase('mm', ['listo', 'error'])).fase === 'listo' && m.base.tablas.mm_materiales.length === 2700);
  },
  async pasos(nav){
    const m = await mundo(nav); await m.gui.fill('[id="M0:46"]', 'VALORPRIVADO'); await m.gui.press('[id="M0:46"]', 'Enter'); await m.gui.click('[id="M0:50"]'); await m.gui.click('#celda'); await esperar(300);
    const t = JSON.stringify(m.gm.pasos || []); ok('anota controles, nunca valores ni contenido', /Ejecutar \(F8\)/.test(t) && /M0:46/.test(t) && !/PRIVADO|1020|9999/.test(t), m.gm.pasos);
    const n = m.gm.pasos.length; await m.gui.evaluate(() => { document.title = 'Pedidos de compra'; }); await m.gui.click('[id="M0:50"]'); await esperar(200); ok('en otras pantallas no anota nada', m.gm.pasos.length === n);
  },
  async avion(nav){
    const m = await mundo(nav), panel = () => m.sap.evaluate(() => { const c = document.getElementById('datos-maestros-sap'), p = c.shadowRoot.querySelector('.panel'), r = p.getBoundingClientRect(); return { abierto:!p.hidden, chip:!c.shadowRoot.querySelector('.chip').hidden, arriba:r.top, derecha:r.right, fondo:getComputedStyle(p).backgroundColor }; });
    // Launchpad mínimo con las mismas funciones que usa el script; el ícono real solo se ve en SAP.
    await m.sap.evaluate(() => {
      const barra = document.createElement('div'); barra.style.cssText = 'position:fixed;top:0;right:60px;height:44px'; document.body.append(barra); window.agregados = [];
      window.sap = { ui:{ require:() => ({ get:k => k === 'sapUiGroupContentBackground' ? '#29313a' : undefined }) }, ushell:{ Container:{ getRenderer:() => ({ addHeaderEndItem(tipo, p){
        const b = document.createElement('button'); b.id = p.id; b.style.cssText = 'width:44px;height:44px'; b.onclick = p.press; barra.append(b); window.agregados.push(p.icon);
        return { getDomRef:() => b, setTooltip(t){ b.title = t; }, setFloatingNumber(n){ b.dataset.n = n; } };
      } }) } } };
    });
    await m.sap.waitForSelector('#datosMaestrosAvion'); await esperar(3500);
    // Con un envío recién terminado, el avión solo muestra el panel.
    await m.sap.evaluate(() => window.__gmPoner('corrida', { t:Date.now(), inicio:Date.now() - 5000, fin:Date.now(), reportes:{} })); await esperar(200);
    ok('un solo avión en el encabezado y sin botón flotante', await m.sap.evaluate(() => window.agregados.join() === 'sap-icon://paper-plane') && !(await panel()).chip);
    await m.sap.click('#datosMaestrosAvion'); let p = await panel();
    ok('el avión abre el panel debajo, dentro de la pantalla y con el tema de SAP', p.abierto && p.arriba >= 44 && p.arriba < 60 && p.derecha <= 1366 && p.fondo === 'rgb(41, 49, 58)', p);
    await m.sap.click('#datosMaestrosAvion'); ok('otro clic lo cierra', !(await panel()).abierto);
    await m.sap.click('#datosMaestrosAvion'); await m.gui.click('#celda'); await esperar(200); ok('clic dentro de SAP GUI lo cierra', !(await panel()).abierto);
    await m.exportar(listas(40)); await m.fase('bom', 'confirmar'); await esperar(300);
    ok('el número del avión avisa que falta una respuesta', await m.sap.evaluate(() => document.getElementById('datosMaestrosAvion').dataset.n === '1') && (await panel()).abierto);
    ok('sin errores', !m.errores.length, m.errores);
  },
  async unclic(nav){
    const D = GUI + '/download/', m = await mundo(nav, { archivos:{ [D + 'ZGMMT_MIF_0001.xlsx']:maestro(2700), [D + 'SAP_BOM.xlsx']:listas(1500), [D + 'SAP_ITEM.xlsx']:componentes(3400), [D + 'vfab.xlsx']:versiones(1000) } });
    let tope = 0; const mirar = setInterval(() => m.sap.evaluate(() => window.sesiones || 0).then(n => { tope = Math.max(tope, n); }, () => {}), 60);
    await m.sap.evaluate(() => { const i = document.createElement('input'); i.id = 'mio'; document.body.append(i); i.focus(); });
    await m.boton('Enviar los cuatro'); await esperar(300); await m.boton('Detener').catch(() => {}); await esperar(1200);
    ok('Detener corta el envío y cierra los marcos', await m.sap.evaluate(() => !document.querySelector('[id^="datos-maestros-marco-"]')) && !m.gm.corrida.activa && ['mm', 'bom', 'comp', 'vfab'].every(id => m.gm.corrida.reportes[id].fase === 'detenido'), m.gm.corrida);
    await m.sap.evaluate(() => { window.hechos = []; }); await m.boton('Enviar los cuatro');
    // Un marco invisible que igual se queda con el teclado: se devuelve.
    await esperar(400); await m.sap.evaluate(() => { document.querySelector('[id^="datos-maestros-marco-"]').focus(); }); await esperar(300);
    ok('si un marco toma el teclado, lo devuelve', await m.sap.evaluate(() => document.activeElement.id === 'mio'));
    const r = await Promise.all(['mm', 'bom', 'comp', 'vfab'].map(id => m.fase(id, ['listo', 'error'], 25000).catch(e => ({ fase:e.message, corrida:m.gm.corrida })))); await esperar(500); clearInterval(mirar);
    const hechos = await m.sap.evaluate(() => window.hechos);
    ok('un clic: los cuatro reportes se cargan', r.every(e => e.fase === 'listo') && m.base.tablas.mm_materiales.length === 2700 && m.base.tablas.mm_bom.length === 1500 && m.base.tablas.mm_bom_componentes.length === 3400 && m.base.tablas.mm_vfab.length === 1000, [r, hechos]);
    ok('con los filtros correctos', hechos.filter(h => h === 'centros 1020-1021').length === 2 && hechos.includes('tipos ZTER,ZTMM,ZSEB,ZMER,ZMPR,ZMEE'), hechos);
    ok('nunca graba, imprime ni carga objetos', !hechos.some(h => /IMPRIMI|btn\[11\]|CEWB\|.*M0:48::btn\[8\]/.test(h)), hechos);
    ok('no más de dos sesiones de SAP a la vez y todas cerradas', tope <= 2 && await m.sap.evaluate(() => window.sesiones === 0 && !document.querySelector('[id^="datos-maestros-marco-"]')), tope);
    ok('no le quita el cursor a la persona ni descarga nada', await m.sap.evaluate(() => document.activeElement.id === 'mio') && !m.descargas.length, m.descargas);
    ok('sin errores', !m.errores.length, m.errores);
  },
  async aviso(nav){
    const m = await mundo(nav, { archivos:{ [GUI + '/download/SAP_BOM.xlsx']:listas(1500) } }); await m.sap.evaluate(() => { window.falla = 'aviso'; }); await m.boton('Enviar los cuatro');
    for(let i = 0; i < 100 && !(m.gm.corrida && ['bom', 'comp'].every(id => m.gm.corrida.reportes[id].fase === 'error')); i++) await esperar(200);
    const c = m.gm.corrida.reportes, h = await m.sap.evaluate(() => window.hechos);
    ok('ventana no prevista: detiene ese reporte y dice cuál', /Bloquear objetos/.test(c.bom.texto) && /Bloquear objetos/.test(c.comp.texto), c);
    ok('y no presiona nada en ella', h.filter(x => /btn\[0\]/.test(x) && /Criterios/.test(x)).length === 0, h); await m.boton('Detener').catch(() => {});
    for(let i = 0; i < 50 && m.gm.corrida.activa; i++) await esperar(200);
    await m.sap.evaluate(() => { window.falla = ''; window.hechos = []; const s = document.getElementById('datos-maestros-sap').shadowRoot; [...s.querySelectorAll('.fila')].find(f => /SAP_BOM/.test(f.textContent)).querySelector('.acc .si').click(); });
    const e = await m.fase('bom', ['listo', 'error'], 15000), h2 = await m.sap.evaluate(() => window.hechos);
    ok('Reintentar saca solo ese reporte', e.fase === 'listo' && m.base.tablas.mm_bom.length === 1500 && h2.filter(x => /^centros/.test(x)).length === 1 && !h2.some(x => /^ZGMMT/.test(x)), [e, h2]);
  },
  async impresora(nav){
    const m = await mundo(nav); await m.sap.evaluate(() => { window.falla = 'vista'; }); await m.boton('Enviar los cuatro');
    for(let i = 0; i < 100 && !(m.gm.corrida && ['bom', 'comp'].every(id => m.gm.corrida.reportes[id].fase === 'error')); i++) await esperar(200);
    const c = m.gm.corrida.reportes, h = await m.sap.evaluate(() => window.hechos);
    ok('en la vista previa no presiona la impresora: se detiene', c.bom.fase === 'error' && c.comp.fase === 'error' && !h.includes('IMPRIMIÓ') && !h.some(x => /btn\[86\]/.test(x)), [c, h]); await m.boton('Detener').catch(() => {});
  }
});
