// ==UserScript==
// @name         Datos Maestros · Enviar desde SAP
// @namespace    datos-maestros
// @version      1.3.0
// @description  Al exportar un reporte en SAP Fiori, lo envía solo a Datos Maestros: sin guardar el archivo ni volver a cargarlo.
// @match        *://*/sap/bc/*
// @match        https://listas-de-materiales.vercel.app/*
// @require      https://listas-de-materiales.vercel.app/vendor/xlsx-0.20.1.full.min.js
// @updateURL    https://listas-de-materiales.vercel.app/sap/datos-maestros-sap.user.js
// @downloadURL  https://listas-de-materiales.vercel.app/sap/datos-maestros-sap.user.js
// @run-at       document-start
// @grant        unsafeWindow
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM_addValueChangeListener
// @grant        GM_openInTab
// @grant        GM_setClipboard
// @grant        GM_info
// ==/UserScript==

/* CÓMO FUNCIONA
   Corre en dos sitios que se comunican por el almacén privado de Tampermonkey (GM_*):

   - En SAP: cuando un reporte genera su Excel, se atrapa el archivo justo antes de que el
     navegador lo descargue. Si por sus columnas es uno de los cuatro de Datos Maestros, se
     envía; cualquier otro archivo se descarga como siempre.
   - En Datos Maestros: entrega el archivo a la carga normal de la página (las mismas
     validaciones y filtros que al elegirlo a mano) y devuelve el avance.

   No usa ni guarda contraseñas, no lee otras pantallas, no modifica nada en SAP y no manda
   datos a ningún otro sitio: trabaja con la sesión que la persona ya tiene abierta. */
(function(){
  'use strict';
  var W = unsafeWindow;
  var APP = 'https://listas-de-materiales.vercel.app/';
  var TIPOS = [
    { id:'mm',   nombre:'Maestro de Materiales',    donde:'Reporte de maestros de materiales · Datos básicos · tipos ZTER, ZTMM, ZSEB, ZMER, ZMPR y ZMEE' },
    { id:'bom',  nombre:'Listas de Materiales',     donde:'CEWB · área SAP_BOM · centro 1020 a 1021' },
    { id:'comp', nombre:'Componentes',              donde:'CEWB · área SAP_ITEM · centro 1020 a 1021' },
    { id:'vfab', nombre:'Versiones de Fabricación', donde:'Gestión versiones producción · Ir · botón de exportar' }
  ];
  function tipo(id){ return TIPOS.filter(function(t){ return t.id === id; })[0]; }
  function n(x){ return Number(x || 0).toLocaleString('es-PE'); }
  function esperar(ms){ return new Promise(function(r){ setTimeout(r, ms); }); }
  function aDataURL(blob){
    return new Promise(function(ok, mal){ var f = new FileReader(); f.onload = function(){ ok(f.result); }; f.onerror = function(){ mal(f.error); }; f.readAsDataURL(blob); });
  }

  /* Mensajes: envio_<id> = { n, nombre, filas, datos } lo escribe SAP;
     estado_<id> = { n, fase, texto, filas, guardadas, t } lo escribe la página (y SAP al enviar);
     respuesta_<id> = { n, si } responde a la pregunta de reemplazar. */
  function estado(id, datos){ datos.t = Date.now(); GM_setValue('estado_' + id, datos); }

  if(location.href.indexOf(APP) === 0){ if(W.top === W.self) ladoPagina(); }
  else ladoSAP();

  /* ======================= DATOS MAESTROS ======================= */
  function ladoPagina(){
    // Con varias pestañas abiertas solo una recibe; si se cierra, sigue otra.
    navigator.locks.request('recibir-de-sap', async function(){
      while(!W.__recibirDeSAP) await esperar(300);
      TIPOS.forEach(function(t){
        GM_addValueChangeListener('envio_' + t.id, function(_, antes, envio){ if(envio) recibir(t.id, envio); });
        // Lo que quedó a medias porque se cerró la pestaña se retoma al volver a abrirla.
        var envio = GM_getValue('envio_' + t.id), e = GM_getValue('estado_' + t.id) || {};
        if(envio && (e.n !== envio.n || ['enviado', 'recibido', 'login', 'guardando'].indexOf(e.fase) !== -1)) recibir(t.id, envio);
      });
      return new Promise(function(){});
    });

    async function recibir(id, envio){
      // Si mientras tanto se exportó otra vez el mismo reporte, manda el más nuevo.
      function vigente(){ var v = GM_getValue('envio_' + id); return !v || v.n === envio.n; }
      function avisar(fase, mas){ if(vigente()) estado(id, Object.assign({ n:envio.n, fase:fase, filas:envio.filas }, mas)); }
      avisar('recibido');
      try{
        await Promise.race([W.__auth.listo, esperar(2500)]);
        if(!W.__auth.usuario()) avisar('login');
        var datos = await (await fetch(envio.datos)).arrayBuffer();
        var forzar = false;
        while(true){
          var r = await W.__recibirDeSAP({ id:id, nombre:envio.nombre, datos:datos, filas:envio.filas, forzar:forzar }, function(texto){ avisar('guardando', { texto:texto }); });
          if(!r.confirmar) break;
          avisar('confirmar', { guardadas:r.guardadas });
          if(!(await respuesta(id, envio.n))){ avisar('cancelado'); return; }
          forzar = true;
        }
        if(!r.ok) throw new Error(r.texto || 'La página no pudo cargarlo');
        avisar('listo', { filas:r.filas });
        if(vigente()) GM_deleteValue('envio_' + id);
      }catch(e){ avisar('error', { texto:String(e && e.message || e) }); }
    }
    function respuesta(id, num){
      return new Promise(function(ok){
        GM_addValueChangeListener('respuesta_' + id, function(_, antes, r){ if(r && r.n === num) ok(r.si); });
      });
    }
  }

  /* ============================= SAP ============================= */
  function ladoSAP(){
    function activo(){ return GM_getValue('activo', true); }

    /* ---------- Registro técnico, para corregir el script si algún reporte no se atrapa ----------
       Solo guarda por qué vía salió cada descarga: nunca datos del reporte, ni los parámetros
       ni el identificador de sesión de las direcciones. */
    function ruta(url){ return String(url || '').replace(/^data:([^,]{0,60}).*/, 'data:$1').replace(/^(blob:).*/, '$1').replace(/[;?#].*$/, '').slice(0, 160); }
    function anotar(que, datos){
      var d = GM_getValue('diagnostico', []);
      d.push(Object.assign({ hora:new Date().toISOString(), que:que, pantalla:String(document.title).replace(/\d{3,}/g, '#').slice(0, 80), marco:ruta(location.pathname) }, datos));
      GM_setValue('diagnostico', d.slice(-40));
    }

    /* ---------- Pasos en los cuatro reportes ----------
       Anota qué botones y campos se usan para sacar cada reporte (nombre e identificador
       técnico del control, NUNCA lo escrito ni el contenido de las tablas), para poder
       automatizar esos pasos más adelante. Queda en este navegador hasta que la persona
       presione "Copiar diagnóstico", y solo en las pantallas de esos reportes. */
    var NUESTRAS = /maestros? de materiales|\bEWB\b|engineering workbench|cewb|versiones (de )?(producci|fabricaci)/i;
    function pantalla(){
      var t = document.title; try{ t += ' | ' + W.top.document.title + ' | ' + W.top.location.hash.split('?')[0]; }catch(e){}
      return t;
    }
    function limpio(t){ return String(t || '').replace(/\s+/g, ' ').replace(/\d{3,}/g, '#').trim().slice(0, 60); }
    function anotarPaso(accion, ev, tecla){
      if(!ev.isTrusted || !NUESTRAS.test(pantalla())) return;
      var o = ev.composedPath ? ev.composedPath()[0] : ev.target;
      if(!o || !o.closest || o.closest('#datos-maestros-sap')) return;
      var c = o.closest('button,input,select,a,[role="button"],[role="tab"],[role="menuitem"],[role="radio"],[role="checkbox"],[ct]') || o;
      var campo = /^(INPUT|SELECT|TEXTAREA)$/.test(c.tagName), boton = /button|tab|menuitem/i.test(c.getAttribute('role') || '') || c.tagName === 'BUTTON';
      var etiqueta = c.id && document.querySelector('label[for="' + CSS.escape(c.id) + '"]');
      var d = GM_getValue('pasos', []);
      d.push({ hora:new Date().toISOString().slice(11, 19), accion:accion, tecla:tecla, pantalla:limpio(document.title), id:String(c.id || '').slice(0, 80), tipo:c.tagName.toLowerCase(),
        rol:c.getAttribute('role') || c.getAttribute('ct') || undefined, nombre:limpio(c.getAttribute('title') || c.getAttribute('aria-label') || (etiqueta && etiqueta.textContent) || (boton && !campo ? c.textContent : '')) });
      GM_setValue('pasos', d.slice(-120));
    }
    document.addEventListener('click', function(ev){ anotarPaso('clic', ev); }, true);
    document.addEventListener('change', function(ev){ anotarPaso('cambio', ev); }, true);
    document.addEventListener('keydown', function(ev){ if(ev.key === 'Enter' || /^F\d+$/.test(ev.key)) anotarPaso('tecla', ev, ev.key); }, true);

    /* ---------- Reconocer el archivo por sus columnas ---------- */
    function reconocer(bytes){
      var libro;
      try{ libro = XLSX.read(bytes, { type:'array', sheetRows:2 }); }catch(e){ return null; }
      var hoja = libro.Sheets[libro.SheetNames[0]];
      if(!hoja || !hoja['!ref']) return null;
      var columnas = (XLSX.utils.sheet_to_json(hoja, { header:1, defval:'' })[0] || []).map(function(c){ return String(c).trim(); });
      function tiene(){ return Array.prototype.every.call(arguments, function(c){ return columnas.indexOf(c) !== -1; }); }
      var id = tiene('Versión fabricación') && (tiene('Status de bloqueo', 'Centro') || tiene('Material', 'Lista mat.alternat.')) ? 'vfab'
        : tiene('Material', 'Lista mat.alternat.', 'Componente') ? 'comp'
        : tiene('Material', 'Centro-instalación') ? 'bom'
        : tiene('Material', 'Texto Material', 'Tipo material', 'Nro. antiguo de material') ? 'mm' : null;
      if(!id) return { columnas:columnas.length };
      if(!hoja['!fullref']){ libro = XLSX.read(bytes, { type:'array' }); hoja = libro.Sheets[libro.SheetNames[0]]; }
      return { id:id, columnas:columnas.length, filas:XLSX.utils.decode_range(hoja['!fullref'] || hoja['!ref']).e.r };
    }

    var ultimaApertura = 0;
    async function enviar(id, nombre, datos, filas){
      var num = Date.now();
      estado(id, { n:num, fase:'enviado', filas:filas });
      GM_setValue('envio_' + id, { n:num, nombre:nombre, filas:filas, datos:datos });
      GM_setValue('mostrar', num); // el panel se abre para que se vea el avance
      await esperar(2500);
      var e = GM_getValue('estado_' + id) || {};
      // Nadie lo recibió: se abre Datos Maestros en segundo plano, sin quitar SAP de la vista.
      if(e.n === num && e.fase === 'enviado' && Date.now() - ultimaApertura > 20000){ ultimaApertura = Date.now(); GM_openInTab(APP, { active:false, insert:true }); }
    }

    /* Decide qué hacer con un archivo a punto de descargarse. normal() lo deja seguir su curso. */
    async function procesar(via, nombre, obtener, normal){
      var blob = null;
      try{
        blob = await obtener();
        var r = blob && blob.size ? reconocer(new Uint8Array(await blob.arrayBuffer())) : null;
        anotar(r && r.id ? 'enviado' : 'no es de Datos Maestros', { via:via, extension:(/\.\w{1,6}$/.exec(nombre || '') || [''])[0], tipo:blob && blob.type, bytes:blob && blob.size, reconocido:r && r.id, columnas:r && r.columnas, filas:r && r.filas });
        if(r && r.id){ await enviar(r.id, nombre || r.id + '.xlsx', await aDataURL(blob), r.filas); return; }
      }catch(e){ anotar('error', { via:via, detalle:String(e).slice(0, 200) }); }
      normal(blob);
    }

    /* ---------- Enganches: todas las formas en que SAP entrega un archivo ---------- */
    var blobs = new Map();
    var crearURL = W.URL.createObjectURL;
    W.URL.createObjectURL = function(o){
      var u = crearURL.apply(W.URL, arguments);
      if(/Blob|File/.test(Object.prototype.toString.call(o))){ blobs.set(u, o); if(blobs.size > 10) blobs.delete(blobs.keys().next().value); }
      return u;
    };

    var EXT = /\.(xlsx?|xlsm|mhtml?|txt|csv|dat)$/i;
    var EXCEL = /spreadsheet|excel|csv|octet-stream/i;
    function completa(v){ try{ return new URL(v, document.baseURI).href; }catch(e){ return String(v); } }
    function propio(url){ try{ return new URL(url, location.href).origin === location.origin; }catch(e){ return false; } }
    // ~transaction abre una transacción: esa dirección no se pide nunca por adelantado.
    function direccionDeArchivo(url){ return /^https?:/i.test(url) && propio(url) && !/~transaction/i.test(url) && /download|export|\.(xlsx?|xlsm|mhtml?|csv)(?=$|[;?#&])/i.test(url); }
    async function bajar(url){
      var r = await W.fetch(url, { credentials:'include' });
      return r.ok && !/text\/html/i.test(r.headers.get('content-type') || '') || /attachment/i.test(r.headers.get('content-disposition') || '') ? r.blob() : null;
    }
    // Un archivo ajeno que ya se bajó de una dirección se guarda desde memoria, sin pedirlo otra vez a SAP.
    function guardar(blob, nombre){
      var a = document.createElement('a'); a.href = crearURL.call(W.URL, blob); a.download = nombre || 'export.xlsx';
      dejarPasar = true; try{ despachar.call(a, new W.MouseEvent('click')); } finally { dejarPasar = false; }
    }
    function nombreDe(url){ var m = /([^\/;?#]+\.\w{2,6})(?=$|[;?#])/.exec(url); return m ? decodeURIComponent(m[1]) : ''; }

    var dejarPasar = false;
    var despachar = W.EventTarget.prototype.dispatchEvent, clic = W.HTMLElement.prototype.click;
    // Devuelve true si se hace cargo de este enlace de descarga.
    function atraparEnlace(a, repetir){
      if(dejarPasar || !activo()) return false;
      var url = a.href || '', nombre = a.download || nombreDe(url), blob = blobs.get(url);
      if(/^blob:|^data:/.test(url)){
        if(!(EXT.test(nombre) || EXCEL.test(blob ? blob.type : url.slice(0, 80)))) return false;
        procesar('enlace', nombre, function(){ return blob || W.fetch(url).then(function(r){ return r.blob(); }); }, function(b){ if(b) guardar(b, nombre); else repetir(); });
        return true;
      }
      if(!((a.hasAttribute('download') && propio(url) && EXT.test(nombre)) || direccionDeArchivo(url))) return false;
      procesar('enlace a SAP', nombre, function(){ return bajar(url); }, function(b){ if(b) guardar(b, nombre); else repetir(); });
      return true;
    }
    function esEnlace(x){ return x && x.tagName === 'A' && x.href; }
    function repetirCon(funcion, a, args){ return function(){ dejarPasar = true; try{ funcion.apply(a, args); } finally { dejarPasar = false; } }; }
    W.HTMLElement.prototype.click = function(){
      if(esEnlace(this) && atraparEnlace(this, repetirCon(clic, this, []))) return;
      return clic.apply(this, arguments);
    };
    W.EventTarget.prototype.dispatchEvent = function(ev){
      if(ev && ev.type === 'click' && esEnlace(this) && atraparEnlace(this, repetirCon(despachar, this, [new W.MouseEvent('click')]))) return true;
      return despachar.apply(this, arguments);
    };
    document.addEventListener('click', function(ev){
      var a = ev.isTrusted && ev.target && ev.target.closest && ev.target.closest('a[href]');
      if(a && atraparEnlace(a, repetirCon(clic, a, []))){ ev.preventDefault(); ev.stopImmediatePropagation(); }
    }, true);

    var abrir = W.open;
    W.open = function(url){
      var args = arguments, u = url ? completa(url) : '';
      if(activo() && !dejarPasar && (blobs.has(u) || direccionDeArchivo(u))){
        procesar('ventana', nombreDe(u), function(){ return blobs.get(u) || bajar(u); }, function(b){ if(b) guardar(b, nombreDe(u)); else abrir.apply(W, args); });
        return null;
      }
      if(u) anotar('ventana sin atrapar', { url:ruta(u) });
      return abrir.apply(W, args);
    };

    // Marcos ocultos de descarga (SAP GUI para HTML).
    var src = Object.getOwnPropertyDescriptor(W.HTMLIFrameElement.prototype, 'src');
    var ponerAtributo = W.Element.prototype.setAttribute;
    function atraparMarco(marco, url, poner){
      var u = String(url || '');
      if(!activo() || !direccionDeArchivo(u)){ if(/webgui/i.test(location.pathname) && /^(https?:|\/)/.test(u)) anotar('marco sin atrapar', { url:ruta(u) }); return poner(); }
      procesar('marco', nombreDe(u), function(){ return bajar(u); }, function(b){ if(b) guardar(b, nombreDe(u)); else poner(); });
    }
    Object.defineProperty(W.HTMLIFrameElement.prototype, 'src', { configurable:true, enumerable:true, get:src.get,
      set:function(v){ var m = this; atraparMarco(m, completa(v), function(){ src.set.call(m, v); }); } });
    W.Element.prototype.setAttribute = function(nombre, v){
      var m = this;
      if(m.tagName === 'IFRAME' && String(nombre).toLowerCase() === 'src') return atraparMarco(m, completa(v), function(){ ponerAtributo.call(m, nombre, v); });
      return ponerAtributo.apply(this, arguments);
    };

    // Guardado directo en una carpeta elegida ("Guardar como" del propio SAP): se guarda igual y además se envía.
    if(W.FileSystemFileHandle && W.FileSystemFileHandle.prototype.createWritable){
      var escribible = W.FileSystemFileHandle.prototype.createWritable;
      W.FileSystemFileHandle.prototype.createWritable = async function(){
        var archivo = this, salida = await escribible.apply(this, arguments), cerrar = salida.close;
        salida.close = async function(){
          var r = await cerrar.apply(salida, arguments);
          if(activo() && EXT.test(archivo.name)) procesar('carpeta', archivo.name, function(){ return archivo.getFile(); }, function(){});
          return r;
        };
        return salida;
      };
    }
    // El marco de SAP GUI pasa directo a la dirección del archivo (location.href = …).
    if(W.navigation && /webgui/i.test(location.pathname)) W.navigation.addEventListener('navigate', function(ev){
      var u = ev.destination.url;
      if(ev.hashChange || dejarPasar) return;
      if(!activo() || !ev.cancelable || ev.formData || !direccionDeArchivo(u)){ anotar('cambio de dirección sin atrapar', { url:ruta(u) }); return; }
      ev.preventDefault();
      procesar('cambio de dirección', nombreDe(u), function(){ return bajar(u); }, function(b){
        if(b) return guardar(b, nombreDe(u));
        dejarPasar = true; W.location.href = u; setTimeout(function(){ dejarPasar = false; }, 0);
      });
    });
    // Un formulario no se repite nunca (podría ejecutar algo dos veces en SAP): solo se anota.
    var mandar = W.HTMLFormElement.prototype.submit;
    W.HTMLFormElement.prototype.submit = function(){ anotar('formulario', { url:ruta(this.action), destino:String(this.target).slice(0, 40) }); return mandar.apply(this, arguments); };

    if(W.top === W.self) panel(guardar, enviar);
  }

  /* ---------- Panel dentro de SAP ---------- */
  function panel(guardar, enviar){
    var caja = document.createElement('div'), raiz = caja.attachShadow({ mode:'open' }), abierto = false;
    caja.id = 'datos-maestros-sap';
    raiz.innerHTML = '<style>' +
      ':host{ all:initial; position:fixed; z-index:2147483000; font:14px/1.4 "72","72full",Arial,Helvetica,sans-serif; color:var(--texto,#32363a); }' +
      'button{ font:inherit; cursor:pointer; } [hidden]{ display:none !important; }' +
      '.chip{ border:1px solid var(--borde,#89919a); border-radius:4px; padding:7px 14px; background:var(--fondo,#fff); color:var(--texto,#32363a); box-shadow:0 2px 8px rgba(0,0,0,.3); }' +
      '.panel{ width:360px; max-width:calc(100vw - 16px); max-height:75vh; overflow:auto; background:var(--fondo,#fff); border-radius:4px; box-shadow:0 0 0 1px rgba(0,0,0,.2),0 10px 30px rgba(0,0,0,.35); box-sizing:border-box; }' +
      'h3{ margin:0; padding:12px 16px; font-size:16px; font-weight:normal; border-bottom:1px solid var(--linea,#e5e5e5); } .fila{ border-bottom:1px solid var(--linea,#e5e5e5); padding:10px 16px; } .fila b{ display:block; font-weight:normal; } .donde{ color:var(--suave,#6a6d70); font-size:12px; } .est{ margin-top:3px; font-size:12px; color:var(--suave,#6a6d70); } .est.ok{ color:var(--bien,#107e3e); } .est.mal{ color:var(--mal,#bb0000); } .est.curso{ color:var(--curso,#e9730c); }' +
      '.acc{ display:flex; gap:8px; margin-top:8px; flex-wrap:wrap; } .acc button,.pie button{ border:1px solid var(--botonBorde,#0854a0); background:var(--boton,#fff); color:var(--botonTexto,#0854a0); border-radius:4px; padding:5px 10px; } .acc .si{ background:var(--fuerte,#0a6ed1); color:var(--fuerteTexto,#fff); border-color:var(--fuerte,#0a6ed1); }' +
      '.pie{ padding:10px 16px; display:flex; justify-content:space-between; align-items:center; gap:8px; } label{ display:flex; gap:7px; align-items:center; cursor:pointer; }' +
      '</style><div class="panel" role="dialog" aria-label="Enviar a Datos Maestros" hidden><h3>Enviar a Datos Maestros</h3><div class="filas"></div>' +
      '<div class="pie"><label><input type="checkbox" class="activo"> Envío automático</label><button class="diag" title="Qué botones usaste y cómo salió cada archivo. No incluye lo que escribiste ni datos de tus reportes.">Copiar diagnóstico</button></div></div>' +
      '<button class="chip" hidden>Datos Maestros</button>';
    var q = function(s){ return raiz.querySelector(s); };

    function hora(t){ var d = new Date(t), hoy = new Date().toDateString() === d.toDateString(); return (hoy ? 'hoy ' : d.toLocaleDateString('es-PE') + ' ') + d.toLocaleTimeString('es-PE', { hour:'2-digit', minute:'2-digit' }); }
    function linea(e){
      switch(e.fase){
        case 'enviado':   return ['curso', 'Enviando ' + n(e.filas) + ' filas…'];
        case 'recibido':  return ['curso', 'Recibido. Abriendo los datos guardados…'];
        case 'login':     return ['curso', 'Inicia sesión en la pestaña de Datos Maestros para continuar.'];
        case 'guardando': return ['curso', (e.texto || 'Guardando…') + ' No cierres la pestaña de Datos Maestros.'];
        case 'confirmar': return ['mal', 'Este export trae ' + n(e.filas) + ' filas y lo guardado tiene ' + n(e.guardadas) + '. ¿Quedó algún filtro puesto?'];
        case 'listo':     return ['ok', '✓ ' + n(e.filas) + ' filas cargadas, ' + hora(e.t)];
        case 'cancelado': return ['', 'No se reemplazó nada (' + hora(e.t) + ').'];
        case 'error':     return ['mal', 'No se cargó: ' + (e.texto || 'error desconocido')];
        default:          return ['', 'Todavía no se ha enviado.'];
      }
    }
    function texto(etiqueta, clase, t){ var el = document.createElement(etiqueta); el.className = clase; el.textContent = t; return el; }
    function pintar(){
      var filas = q('.filas'), fases = []; filas.textContent = '';
      TIPOS.forEach(function(t){
        var e = GM_getValue('estado_' + t.id) || {}, l = linea(e), f = texto('div', 'fila', ''), envio = null; fases.push(e.fase);
        f.append(texto('b', '', t.nombre), texto('div', 'donde', t.donde), texto('div', 'est ' + l[0], l[1]));
        var acc = texto('div', 'acc', '');
        function boton(nombre, clase, hacer){ var b = texto('button', clase, nombre); b.onclick = hacer; acc.append(b); }
        if(e.fase === 'confirmar'){
          boton('No reemplazar', '', function(){ GM_setValue('respuesta_' + t.id, { n:e.n, si:false }); });
          boton('Reemplazar igual', 'si', function(){ GM_setValue('respuesta_' + t.id, { n:e.n, si:true }); });
        }
        if(e.fase === 'error') boton('Reintentar', 'si', function(){ envio = GM_getValue('envio_' + t.id); if(envio) enviar(t.id, envio.nombre, envio.datos, envio.filas); });
        if(['error', 'cancelado', 'login', 'enviado'].indexOf(e.fase) !== -1) boton('Guardar el Excel', '', async function(){ envio = GM_getValue('envio_' + t.id); if(envio) guardar(await (await fetch(envio.datos)).blob(), envio.nombre); });
        if(acc.children.length) f.append(acc);
        filas.append(f);
      });
      var si = GM_getValue('activo', true), hay = function(l){ return l.some(function(x){ return fases.indexOf(x) !== -1; }); };
      q('.activo').checked = si;
      if(avion){
        // El número rojo, como el de la campana, dice cuántos reportes esperan algo de la persona.
        var pendientes = fases.filter(function(f){ return ['error', 'confirmar', 'login'].indexOf(f) !== -1; }).length;
        if(avion.setFloatingNumber) avion.setFloatingNumber(pendientes);
        avion.setTooltip(TITULO + (!si ? ' (envío automático apagado)' : hay(['enviado', 'recibido', 'guardando']) ? ' (enviando…)' : ''));
      }
      q('.panel').hidden = !abierto;
      if(abierto){ colores(); ubicar(); }
    }

    /* ---------- Avión en el encabezado de SAP ----------
       Se agrega con la función del propio launchpad, junto a la lupa y la campana: toma el tamaño,
       el color y el tema de SAP. Si el launchpad no la ofrece, a los 15 s aparece un botón simple. */
    var TITULO = 'Enviar a Datos Maestros', avion = null, inicio = Date.now(), sinAvion = false;
    function ponerAvion(){
      if(avion || sinAvion) return;
      try{
        var launchpad = W.sap && W.sap.ushell && W.sap.ushell.Container, marco = launchpad && launchpad.getRenderer && launchpad.getRenderer('fiori2');
        if(marco && marco.addHeaderEndItem){
          avion = marco.addHeaderEndItem('sap.ushell.ui.shell.ShellHeadItem', { id:'datosMaestrosAvion', icon:'sap-icon://paper-plane', text:TITULO, tooltip:TITULO, press:alternar }, true, false) || null;
          if(avion){ q('.chip').hidden = true; pintar(); return; }
        }
      }catch(e){ sinAvion = true; }
      if(sinAvion || Date.now() - inicio > 15000){ q('.chip').hidden = false; ubicar(); }
    }
    function lugarAvion(){ var el = avion && avion.getDomRef && avion.getDomRef(), c = el && el.getBoundingClientRect(); return c && c.width ? c : null; }
    function ubicar(){
      var c = lugarAvion(), e = caja.style;
      e.left = c ? 'auto' : '16px'; e.bottom = c ? 'auto' : '64px';
      e.top = c ? c.bottom + 6 + 'px' : 'auto'; e.right = c ? Math.max(8, Math.min(W.innerWidth - 368, W.innerWidth - c.right)) + 'px' : 'auto';
    }
    // Los colores salen del tema que la persona tenga puesto en SAP (claro u oscuro).
    var COLORES = { fondo:'sapUiGroupContentBackground', texto:'sapUiBaseText', suave:'sapUiContentLabelColor', linea:'sapUiListBorderColor', borde:'sapUiButtonBorderColor', bien:'sapUiPositiveText', mal:'sapUiNegativeText', curso:'sapUiCriticalText',
      boton:'sapUiButtonBackground', botonBorde:'sapUiButtonBorderColor', botonTexto:'sapUiButtonTextColor', fuerte:'sapUiButtonEmphasizedBackground', fuerteTexto:'sapUiButtonEmphasizedTextColor' };
    function colores(){
      try{
        var tema = W.sap.ui.require('sap/ui/core/theming/Parameters');
        Object.keys(COLORES).forEach(function(k){ var v = tema.get(COLORES[k]); if(typeof v === 'string' && v) caja.style.setProperty('--' + k, v); });
      }catch(e){} // sin tema quedan los colores claros de SAP
    }
    function alternar(){ abierto = !abierto; pintar(); }
    function cerrar(){ if(abierto){ abierto = false; pintar(); } }
    q('.chip').onclick = alternar;
    // Se cierra como cualquier ventanita de SAP: clic afuera (también dentro del marco de SAP GUI) o Escape.
    document.addEventListener('pointerdown', function(ev){
      var ruta = ev.composedPath(), el = avion && avion.getDomRef && avion.getDomRef();
      if(ruta.indexOf(caja) === -1 && ruta.indexOf(el) === -1) cerrar();
    }, true);
    document.addEventListener('keydown', function(ev){ if(ev.key === 'Escape') cerrar(); }, true);
    W.addEventListener('blur', function(){ setTimeout(function(){ if(document.activeElement && document.activeElement.tagName === 'IFRAME') cerrar(); }, 0); });
    W.addEventListener('resize', function(){ if(abierto || !q('.chip').hidden) ubicar(); });
    q('.activo').onchange = function(e){ GM_setValue('activo', e.target.checked); pintar(); };
    q('.diag').onclick = function(){
      var ui5 = ''; try{ ui5 = W.sap.ui.version; }catch(e){}
      GM_setClipboard(JSON.stringify({ version:GM_info.script.version, ui5:ui5, navegador:navigator.userAgent, eventos:GM_getValue('diagnostico', []), pasos:GM_getValue('pasos', []) }));
      this.textContent = 'Copiado'; var b = this; setTimeout(function(){ b.textContent = 'Copiar diagnóstico'; }, 1500);
    };
    TIPOS.forEach(function(t){ GM_addValueChangeListener('estado_' + t.id, pintar); });
    GM_addValueChangeListener('mostrar', function(){ abierto = true; pintar(); });
    // El launchpad redibuja su página: si quita el panel, se vuelve a poner.
    (function poner(){ if(document.documentElement && document.body && !caja.isConnected) document.documentElement.append(caja); ponerAvion(); setTimeout(poner, 1500); })();
    pintar();
  }
})();
