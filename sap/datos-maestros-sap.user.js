// ==UserScript==
// @name         Datos Maestros · Enviar desde SAP
// @namespace    datos-maestros
// @version      1.4.1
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
   - Con un clic en el avión del encabezado, abre los cuatro reportes en marcos invisibles, los
     exporta y los envía (ver "Envío con un clic"). Solo consulta: nunca graba ni modifica.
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
  // Fases de un archivo que ya salió de SAP y todavía no termina de guardarse.
  var EN_CAMINO = ['enviado', 'recibido', 'cola', 'login', 'guardando'];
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
        if(envio && (e.n !== envio.n || EN_CAMINO.indexOf(e.fase) !== -1)) recibir(t.id, envio);
      });
      return new Promise(function(){});
    });

    var enTurno = 0; // la página guarda de a un archivo por vez
    async function recibir(id, envio){
      // Si mientras tanto se exportó otra vez el mismo reporte, manda el más nuevo.
      function vigente(){ var v = GM_getValue('envio_' + id); return !v || v.n === envio.n; }
      function avisar(fase, mas){ if(vigente()) estado(id, Object.assign({ n:envio.n, fase:fase, filas:envio.filas }, mas)); }
      var contado = false;
      avisar('recibido');
      try{
        // Comprobar la sesión puede tardar en una pestaña de fondo: solo se pide si la página la está pidiendo.
        while(!W.__auth.usuario() && !(W.__auth.pideSesion && W.__auth.pideSesion())) await esperar(200);
        if(!W.__auth.usuario()){ avisar('login'); await W.__auth.listo; avisar('recibido'); }
        if(enTurno) avisar('cola');
        enTurno++; contado = true;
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
      finally{ if(contado) enTurno--; }
    }
    function respuesta(id, num){
      return new Promise(function(ok){
        GM_addValueChangeListener('respuesta_' + id, function(_, antes, r){ if(r && r.n === num) ok(r.si); });
      });
    }
  }

  /* ============================= SAP ============================= */
  function ladoSAP(){
    // Marcos invisibles del envío con un clic: ahí siempre se atrapa, y nada les quita el cursor a la persona.
    var MARCO = 'datos-maestros-marco-', marcoPropio = false;
    try{ marcoPropio = W.top !== W.self && !!W.frameElement && W.frameElement.id.indexOf(MARCO) === 0; }catch(e){}
    if(marcoPropio){
      W.HTMLElement.prototype.focus = function(){ this.dispatchEvent(new W.FocusEvent('focus')); this.dispatchEvent(new W.FocusEvent('focusin', { bubbles:true })); };
      W.focus = function(){};
      W.HTMLInputElement.prototype.select = function(){ try{ this.setSelectionRange(0, this.value.length); }catch(e){} };
    }
    function activo(){ return marcoPropio || GM_getValue('activo', true); }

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
      if(marcoPropio) return; // el marco se cierra enseguida: de lo demás se encarga la pestaña que envía
      GM_setValue('mostrar', num); // el panel se abre para que se vea el avance
      await abrirSiNadieRecibe(id, num);
    }
    async function abrirSiNadieRecibe(id, num){
      await esperar(2500);
      function sinRecibir(){ var e = GM_getValue('estado_' + id) || {}; return e.n === num && e.fase === 'enviado'; }
      // Si la página está ocupada con otro reporte puede tardar en contestar: no se abre otra.
      while(sinRecibir() && TIPOS.some(function(t){ var e = GM_getValue('estado_' + t.id) || {}; return ['recibido', 'cola', 'guardando'].indexOf(e.fase) !== -1 && Date.now() - e.t < 90000; })) await esperar(2000);
      // Nadie lo recibió: se abre Datos Maestros en segundo plano, sin quitar SAP de la vista.
      if(sinRecibir() && Date.now() - ultimaApertura > 20000){ ultimaApertura = Date.now(); GM_openInTab(APP, { active:false, insert:true }); }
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

    /* ---------- Envío con un clic ----------
       Saca los cuatro reportes sin que la persona salga de su pantalla: abre cada uno en un marco
       invisible del mismo SAP, con la sesión que ya está iniciada, llena los filtros y exporta. El
       archivo se atrapa ahí con los mismos enganches de arriba.

       SOLO CONSULTA. Únicamente presiona los controles de CONTROLES, y antes de cada clic comprueba
       la pantalla, la ventana abierta, el identificador y el nombre. Si aparece cualquier otra cosa,
       detiene ese reporte sin presionar nada más y dice qué apareció. */
    var CENTROS = ['1020', '1021'], TIPOS_MATERIAL = ['ZTER', 'ZTMM', 'ZSEB', 'ZMER', 'ZMPR', 'ZMEE'];
    // Dos a la vez como máximo: es el SAP de producción. Cada fila se hace en orden.
    var CARRILES = [['mm', 'vfab'], ['bom', 'comp']];
    var HOJA = 'M0:48::btn[43]', FORMATOS = /^Seleccionar cálculo costes tabla/, NOMBRE_ARCHIVO = /^Introducir el nombre del archivo/;
    var CONTROLES = {
      area:       { id:'M1:50::btn[0]',  nombre:/Continuar/, pantalla:/^(SAP)?$/, ventana:/Seleccionar área de trabajo/ },
      cabeceras:  { id:'M0:48::btn[32]', nombre:/Cabeceras de lista de materiales/, pantalla:/^EWB: Criterios selección p\.cabeceras/ },
      posiciones: { id:'M0:48::btn[33]', nombre:/Posiciones/, pantalla:/^EWB: Criterios selección p\.posiciones/ },
      // Abre la lista exportable. En esa lista el MISMO botón sí imprime: por eso nunca se presiona si ya está el de hoja de cálculo.
      vista:      { id:'M0:49::btn[86]', nombre:/Imprimir/, pantalla:/^EWB: Resumen (cabeceras|posiciones)/, sin:HOJA },
      hoja:       { id:HOJA,             nombre:/Hoja de cálculo/, pantalla:/^EWB: (Present\.preliminar cabeceras|Resumen posiciones)/ },
      tipos:      { id:'M0:46:::7:78',   nombre:/Selección múltiple/, pantalla:/^Reporte de maestros de materiales/ },
      tomar:      { id:'M1:48::btn[8]',  nombre:/Tomar/, pantalla:/^Reporte de maestros de materiales/, ventana:/^Selección múltiple para Tipo material/ },
      ejecutar:   { id:'M0:50::btn[8]',  nombre:/Ejecutar/, pantalla:/^Reporte de maestros de materiales/ },
      exportar:   { busca:'[id^="_MB_EXPORT"]:not([id*="-"])', nombre:/Exportar/, pantalla:/^Reporte de maestros de materiales/ },
      menuHoja:   { busca:'[ct="POMNI"]', nombre:/^Hoja de cálculo/, pantalla:/^Reporte de maestros de materiales/ },
      formato:    { id:'M1:50::btn[0]',  nombre:/Continuar/, pantalla:/^(EWB: (Present|Resumen)|Reporte de maestros)/, ventana:FORMATOS },
      guardar:    { id:'UpDownDialogChoose', nombre:/^OK\b/, pantalla:/^(EWB: (Present|Resumen)|Reporte de maestros)/, ventana:NOMBRE_ARCHIVO }
    };

    function envioUnClic(){
      var pedirDetener = false, marcos = {}, mia = null; // mia: la corrida de esta pestaña mientras envía; las demás leen la guardada
      function corrida(){ return mia || GM_getValue('corrida') || { t:0, reportes:{} }; }
      function anota(id, datos){ var c = corrida(); c.t = Date.now(); c.reportes[id] = Object.assign(c.reportes[id] || {}, datos, { t:Date.now() }); GM_setValue('corrida', c); }
      // La pestaña que envía da señales de vida; si se cerró de golpe, a los 90 s deja de contar como en curso.
      function enCurso(){ var c = corrida(); return !!c.activa && Date.now() - c.t < 90000; }
      function etapa(id, nombre){
        var r = corrida().reportes[id] || {}, ahora = Date.now(), e = r.etapas || [];
        if(e.length && e[e.length - 1].ms === undefined) e[e.length - 1].ms = ahora - r.desde;
        if(nombre) e.push({ nombre:nombre });
        anota(id, nombre ? { fase:'trabajando', etapa:nombre, desde:ahora, etapas:e } : { etapas:e });
      }
      function Alto(texto, detenido){ this.texto = texto; this.detenido = detenido; }

      function visible(el){ return !!el && el.getClientRects().length > 0; }
      function nombreDeControl(el){ return ((el.getAttribute('title') || '') + ' ' + (el.getAttribute('aria-label') || '') + ' ' + (el.innerText || '')).replace(/\s+/g, ' ').trim(); }
      // Nada se mira antes de que el marco cargue: Chrome reutilizaría su página vacía y ahí el script no llega a instalarse.
      function doc(m){ try{ var d = m && m.dataset.cargado ? m.contentDocument : null; return d && d.body ? d : null; }catch(e){ return null; } }
      // Título de la ventana de SAP GUI que está encima, o '' si no hay ninguna.
      function ventana(d){
        var v = Array.prototype.filter.call(d.querySelectorAll('[id$="-header-title"],[id^="webguiPopupWindow"][id$="-header"]'), visible);
        return v.length ? v[v.length - 1].innerText.replace(/\s+/g, ' ').trim() || 'ventana sin título' : '';
      }
      // SAP escribe los títulos con espacios que no son los normales.
      function titulo(d){ return String(d.title).replace(/\s+/g, ' ').trim(); }
      function mensaje(d){ var b = d.getElementById('wnd[0]/sbar_msg-txt'); return b ? limpio(b.innerText) : ''; }

      // Espera por estado, no por tiempo fijo: sigue apenas aparece lo esperado.
      async function hasta(id, segundos, prueba, permitidas){
        var fin = Date.now() + segundos * 1000, raras = 0, d = null;
        while(true){
          if(pedirDetener) throw new Alto('Detenido.', true);
          d = doc(marcos[id]);
          if(d){
            var r = prueba(d); if(r) return r;
            if(d.querySelector('input[type="password"]')) throw new Alto('SAP pidió iniciar sesión otra vez.');
            var v = ventana(d);
            if(v && !(permitidas && permitidas.test(v))){ if(++raras >= 6) throw new Alto('SAP mostró una ventana no prevista: «' + limpio(v) + '». No se presionó nada.'); } else raras = 0;
          }
          if(Date.now() > fin) throw new Alto('SAP no llegó a la pantalla esperada en ' + segundos + ' s (' + (d ? limpio(d.title) || 'sin título' : 'sin respuesta') + (d && mensaje(d) ? ': ' + mensaje(d) : '') + ').');
          await esperar(250);
        }
      }
      function buscar(d, c){ var el = c.id ? d.getElementById(c.id) : Array.prototype.filter.call(d.querySelectorAll(c.busca), function(x){ return visible(x) && c.nombre.test(nombreDeControl(x)); })[0]; return visible(el) ? el : null; }
      function listo(clave){ var c = CONTROLES[clave]; return function(d){ return c.pantalla.test(titulo(d)) && (c.ventana ? c.ventana.test(ventana(d)) : !ventana(d)) && !!buscar(d, c); }; }
      function clicEn(el){ var V = el.ownerDocument.defaultView; ['mousedown', 'mouseup', 'click'].forEach(function(t){ el.dispatchEvent(new V.MouseEvent(t, { bubbles:true, cancelable:true, view:V, button:0 })); }); }
      function pulsar(id, clave){
        var c = CONTROLES[clave], d = doc(marcos[id]), v = d ? ventana(d) : '', el = d && buscar(d, c);
        if(!el || !c.pantalla.test(titulo(d)) || !(c.ventana ? c.ventana.test(v) : !v) || !c.nombre.test(nombreDeControl(el)) || el.getAttribute('aria-disabled') === 'true' || (c.sin && visible(d.getElementById(c.sin))))
          throw new Alto('El botón «' + clave + '» no es el esperado en «' + limpio(d && d.title) + '». No se presionó nada.');
        clicEn(el);
      }
      // Los avisos de foco se simulan para no quitarle el cursor a la persona.
      function escribir(id, idCampo, nombre, valor){
        var d = doc(marcos[id]), c = d.getElementById(idCampo), V = d.defaultView;
        if(!visible(c) || c.tagName !== 'INPUT' || c.readOnly || c.disabled || (nombre && !nombre.test(nombreDeControl(c)))) throw new Alto('El campo para ' + valor + ' no es el esperado en «' + limpio(d.title) + '».');
        function foco(a, b){ c.dispatchEvent(new V.FocusEvent(a)); c.dispatchEvent(new V.FocusEvent(b, { bubbles:true })); }
        foco('focus', 'focusin'); c.value = valor;
        c.dispatchEvent(new V.InputEvent('input', { bubbles:true, data:valor, inputType:'insertText' })); c.dispatchEvent(new V.Event('change', { bubbles:true }));
        foco('blur', 'focusout');
        if(c.value !== valor) throw new Alto('SAP no aceptó el valor ' + valor + '.');
      }

      function abrir(id, direccion){
        var m = document.createElement('iframe');
        m.id = MARCO + id; m.tabIndex = -1; m.setAttribute('aria-hidden', 'true');
        // Ancho de sobra: si la barra no cabe, SAP esconde botones en un menú.
        m.style.cssText = 'position:fixed;left:0;top:0;width:2400px;height:1000px;border:0;opacity:0;pointer-events:none;z-index:-1';
        ponerAtributo.call(m, 'src', direccion);
        m.addEventListener('load', function(){ m.dataset.cargado = '1'; });
        marcos[id] = m; document.documentElement.append(m);
      }
      // Al quitar el marco, SAP GUI avisa al servidor y cierra esa sesión. Las demás no se tocan.
      function cerrar(id){ var m = marcos[id]; delete marcos[id]; if(m) m.remove(); }
      function mandante(){ var q = new URLSearchParams(location.search).get('sap-client'); try{ return q || W.sap.ushell.Container.getLogonSystem().getClient(); }catch(e){ return q; } }
      // Siempre en español: los nombres de los controles se comprueban en ese idioma.
      function parametros(){ var c = mandante(); return (c ? 'sap-client=' + encodeURIComponent(c) + '&' : '') + 'sap-language=ES'; }
      function abrirGUI(id, transaccion){ abrir(id, '/sap/bc/gui/sap/its/webgui?~transaction=' + transaccion + '&~nosplash=1&' + parametros()); }

      function llegada(id){ var antes = (GM_getValue('estado_' + id) || {}).n || 0; return function(){ var e = GM_getValue('estado_' + id) || {}; return e.n > antes ? e : null; }; }
      async function guardarHoja(id){
        etapa(id, 'Generando el Excel');
        var llego = llegada(id);
        await hasta(id, 60, function(d){ return FORMATOS.test(ventana(d)) || NOMBRE_ARCHIVO.test(ventana(d)); });
        var d = doc(marcos[id]);
        if(FORMATOS.test(ventana(d))){
          var f = d.getElementById('M1:46:::4:3'), todos = d.getElementById('M1:46:::3:1');
          if(!f || !/XLSX/.test(f.value) || !todos || todos.getAttribute('aria-checked') !== 'true') throw new Alto('SAP no propuso el formato XLSX.');
          pulsar(id, 'formato');
        }
        await hasta(id, 600, listo('guardar'), FORMATOS);
        if(!/\.xlsx$/i.test((doc(marcos[id]).getElementById('popupDialogInputField') || {}).value || '')) throw new Alto('SAP no propuso un archivo XLSX.');
        pulsar(id, 'guardar');
        etapa(id, 'Recibiendo el archivo');
        return hasta(id, 120, llego, /./);
      }

      var PASOS = {
        mm: async function(id){
          etapa(id, 'Abriendo'); abrirGUI(id, 'ZGMMT_MIF_0001');
          await hasta(id, 60, listo('ejecutar'));
          etapa(id, 'Llenando los filtros');
          if(doc(marcos[id]).getElementById('M0:46:::1:2').getAttribute('aria-checked') !== 'true') throw new Alto('El reporte no abrió en Datos básicos.');
          pulsar(id, 'tipos'); await hasta(id, 30, listo('tomar'));
          for(var i = 0; i < TIPOS_MATERIAL.length; i++){
            var celda = 'M1:46:1:2B256:1[' + (i + 1) + ',2]_c';
            if(!listo('tomar')(doc(marcos[id]))) throw new Alto('Se cerró la lista de tipos de material.');
            clicEn(await hasta(id, 10, function(d){ return d.getElementById(celda); }, CONTROLES.tomar.ventana)); // al tocarla se vuelve un campo
            await hasta(id, 10, function(d){ var c = d.getElementById(celda); return c && c.tagName === 'INPUT'; }, CONTROLES.tomar.ventana);
            escribir(id, celda, null, TIPOS_MATERIAL[i]);
          }
          pulsar(id, 'tomar');
          await hasta(id, 30, function(d){ var b = d.getElementById('M0:46:::7:78'); return listo('ejecutar')(d) && /activa/.test(b && b.title); }, CONTROLES.tomar.ventana);
          pulsar(id, 'ejecutar'); etapa(id, 'SAP está preparando el reporte');
          await hasta(id, 900, listo('exportar'));
          pulsar(id, 'exportar'); await hasta(id, 15, listo('menuHoja')); pulsar(id, 'menuHoja');
          return guardarHoja(id);
        },
        bom: function(id){ return cewb(id, 'SAP_BOM', 'cabeceras', 'M0:46:5:1:2B259::2:'); },
        comp: function(id){ return cewb(id, 'SAP_ITEM', 'posiciones', 'M0:46:5:1:2B260::2:'); },
        vfab: async function(id){
          var B = 'i2d.mpe.prodver.manages1::sap.suite.ui.generic.template.ListReport.view.ListReport::C_ProdnVersObjPgTP--';
          function control(nombre){ try{ return doc(marcos[id]) && marcos[id].contentWindow.sap.ui.getCore().byId(B + nombre) || null; }catch(e){ return null; } }
          function aviso(){
            if(!doc(marcos[id])) return;
            try{
              var g = marcos[id].contentWindow.sap.ui.require('sap/m/InstanceManager'), a = g ? g.getOpenDialogs().map(function(x){ return x.getTitle ? x.getTitle() : ''; }).filter(function(t){ return !/export/i.test(t); }) : [];
              if(a.length) throw new Alto('SAP mostró una ventana no prevista: «' + limpio(a[0] || 'sin título') + '». No se presionó nada.');
            }catch(e){ if(e instanceof Alto) throw e; }
          }
          etapa(id, 'Abriendo'); abrir(id, '/sap/bc/ui2/flp?' + parametros() + '#ProductionVersion-manage');
          var ir = await hasta(id, 90, function(){ aviso(); var b = control('listReportFilter-btnGo'); return b && b.getText() === 'Ir' && b.getEnabled() && b.getDomRef() ? b : null; });
          etapa(id, 'Buscando las versiones');
          var pulsado = 0, veces = 0;
          var exportar = await hasta(id, 180, function(){
            aviso();
            var b = control('listReport-btnExcelExport'), t = control('template::ListReport::TableTitle') || control('listReport-header'), lista = control('listReport');
            if(pulsado && b && b.getEnabled() && b.fireDefaultAction && !(lista && lista.getBusy && lista.getBusy())) return b;
            // Recién abierta, la aplicación puede no hacer caso al primer "Ir". Es solo una búsqueda: se repite una vez.
            if(!pulsado || (veces < 2 && Date.now() - pulsado > 20000)){ ir.firePress(); pulsado = Date.now(); veces++; }
            return null;
          });
          etapa(id, 'Generando el Excel');
          var llego = llegada(id); exportar.fireDefaultAction();
          return hasta(id, 300, function(){ aviso(); return llego(); });
        }
      };
      async function cewb(id, area, boton, campo){
        etapa(id, 'Abriendo'); abrirGUI(id, 'CEWB');
        await hasta(id, 60, listo('area'), CONTROLES.area.ventana);
        escribir(id, 'M1:46:::1:29', /Área de trabajo/, area); pulsar(id, 'area');
        await hasta(id, 60, listo(boton), CONTROLES.area.ventana);
        etapa(id, 'Llenando los filtros');
        if((doc(marcos[id]).getElementById('M0:46:3::1:16') || {}).value !== area) throw new Alto('CEWB no abrió el área ' + area + '.');
        escribir(id, campo + '34', null, CENTROS[0]); escribir(id, campo + '59', /Centro|^$/, CENTROS[1]);
        pulsar(id, boton); etapa(id, 'SAP está preparando la lista');
        await hasta(id, 900, listo('vista'));
        pulsar(id, 'vista'); etapa(id, 'Abriendo la lista');
        await hasta(id, 300, listo('hoja'));
        pulsar(id, 'hoja');
        return guardarHoja(id);
      }

      async function uno(id){
        try{
          var e = await PASOS[id](id);
          etapa(id, null); anota(id, { fase:'enviado' });
          abrirSiNadieRecibe(id, e.n);
        }catch(x){
          etapa(id, null);
          var texto = x instanceof Alto ? x.texto : 'Error del script: ' + String(x && x.message || x).slice(0, 120);
          anota(id, { fase:x.detenido ? 'detenido' : 'error', texto:texto });
          anotar('envío con un clic detenido', { reporte:id, detalle:texto });
        }finally{ cerrar(id); }
      }
      // Por si SAP igual se queda con el teclado en un marco invisible: se devuelve a donde estaba la persona.
      function cuidarCursor(){
        var ultimo = null;
        return setInterval(function(){
          var a = document.activeElement;
          if(!a || String(a.id).indexOf(MARCO) !== 0){ ultimo = a; return; }
          a.blur();
          if(ultimo && ultimo.isConnected){ if(ultimo.tagName === 'IFRAME') ultimo.contentWindow.focus(); else if(ultimo !== document.body) ultimo.focus({ preventScroll:true }); }
        }, 100);
      }
      // navigator.locks: aunque haya varias pestañas de SAP, solo una envía a la vez.
      function iniciar(ids){
        return W.navigator.locks.request('datos-maestros-envio', { ifAvailable:true }, async function(turno){
          if(!turno) return;
          pedirDetener = false;
          var c = mia = corrida(); c.activa = true; c.t = Date.now(); c.inicio = Date.now(); delete c.fin;
          ids.forEach(function(id){ c.reportes[id] = { fase:'espera', t:Date.now() }; });
          GM_setValue('corrida', c);
          var latido = setInterval(function(){ var c = corrida(); c.t = Date.now(); GM_setValue('corrida', c); }, 5000);
          var cursor = cuidarCursor();
          try{
            await Promise.all(CARRILES.map(async function(carril){
              for(var i = 0; i < carril.length; i++) if(ids.indexOf(carril[i]) !== -1){
                if(pedirDetener) anota(carril[i], { fase:'detenido', texto:'Detenido.' }); else await uno(carril[i]);
              }
            }));
          }finally{ clearInterval(latido); clearInterval(cursor); c = corrida(); c.activa = false; if(!pedirDetener) c.fin = Date.now(); GM_setValue('corrida', c); setTimeout(function(){ if(mia === c && !c.activa) mia = null; }, 2000); }
        });
      }
      GM_addValueChangeListener('detener', function(){ pedirDetener = true; });
      W.addEventListener('pagehide', function(){
        var abiertos = Object.keys(marcos); if(!abiertos.length) return;
        abiertos.forEach(cerrar);
        var c = corrida(); c.activa = false; GM_setValue('corrida', c);
      });
      return { iniciar:iniciar, detener:function(){ GM_setValue('detener', Date.now()); }, corrida:corrida, enCurso:enCurso };
    }

    if(W.top === W.self) panel(guardar, enviar, envioUnClic(), function(e){ anotar('avión: el launchpad respondió con un error', { detalle:String(e).slice(0, 200) }); });
  }

  /* ---------- Panel dentro de SAP ---------- */
  function panel(guardar, enviar, clic, anotarFalla){
    var caja = document.createElement('div'), raiz = caja.attachShadow({ mode:'open' }), abierto = false;
    caja.id = 'datos-maestros-sap';
    raiz.innerHTML = '<style>' +
      ':host{ all:initial; position:fixed; z-index:2147483000; font:14px/1.4 "72","72full",Arial,Helvetica,sans-serif; color:var(--texto,#32363a); }' +
      'button{ font:inherit; cursor:pointer; } [hidden]{ display:none !important; }' +
      '.chip{ border:1px solid var(--borde,#89919a); border-radius:4px; padding:7px 14px; background:var(--fondo,#fff); color:var(--texto,#32363a); box-shadow:0 2px 8px rgba(0,0,0,.3); }' +
      '.panel{ width:360px; max-width:calc(100vw - 16px); max-height:75vh; overflow:auto; background:var(--fondo,#fff); border-radius:4px; box-shadow:0 0 0 1px rgba(0,0,0,.2),0 10px 30px rgba(0,0,0,.35); box-sizing:border-box; }' +
      'h3{ margin:0; padding:12px 16px; font-size:16px; font-weight:normal; border-bottom:1px solid var(--linea,#e5e5e5); } .fila{ border-bottom:1px solid var(--linea,#e5e5e5); padding:10px 16px; } .fila b{ display:block; font-weight:normal; } .donde{ color:var(--suave,#6a6d70); font-size:12px; } .est{ margin-top:3px; font-size:12px; color:var(--suave,#6a6d70); } .est.ok{ color:var(--bien,#107e3e); } .est.mal{ color:var(--mal,#bb0000); } .est.curso{ color:var(--curso,#e9730c); }' +
      '.acc{ display:flex; gap:8px; margin-top:8px; flex-wrap:wrap; } .acc button,.pie button{ border:1px solid var(--botonBorde,#0854a0); background:var(--boton,#fff); color:var(--botonTexto,#0854a0); border-radius:4px; padding:5px 10px; } .acc .si{ background:var(--fuerte,#0a6ed1); color:var(--fuerteTexto,#fff); border-color:var(--fuerte,#0a6ed1); }' +
      '.todo{ padding:10px 16px; display:flex; justify-content:space-between; align-items:center; gap:8px; border-bottom:1px solid var(--linea,#e5e5e5); font-size:12px; color:var(--suave,#6a6d70); } .todo button{ border:1px solid var(--fuerte,#0a6ed1); background:var(--fuerte,#0a6ed1); color:var(--fuerteTexto,#fff); border-radius:4px; padding:5px 10px; font-size:14px; white-space:nowrap; } .todo button.parar{ background:var(--boton,#fff); color:var(--botonTexto,#0854a0); border-color:var(--botonBorde,#0854a0); }' +
      '.pie{ padding:10px 16px; display:flex; justify-content:space-between; align-items:center; gap:8px; } label{ display:flex; gap:7px; align-items:center; cursor:pointer; }' +
      '</style><div class="panel" role="dialog" aria-label="Enviar a Datos Maestros" hidden><h3>Enviar a Datos Maestros</h3><div class="todo"><span class="total"></span><button class="lanzar"></button></div><div class="filas"></div>' +
      '<div class="pie"><label><input type="checkbox" class="activo"> Envío automático</label><button class="diag" title="Qué botones usaste y cómo salió cada archivo. No incluye lo que escribiste ni datos de tus reportes.">Copiar diagnóstico</button></div></div>' +
      '<button class="chip" hidden>Datos Maestros</button>';
    var q = function(s){ return raiz.querySelector(s); };

    function hora(t){ var d = new Date(t), hoy = new Date().toDateString() === d.toDateString(); return (hoy ? 'hoy ' : d.toLocaleDateString('es-PE') + ' ') + d.toLocaleTimeString('es-PE', { hour:'2-digit', minute:'2-digit' }); }
    function duracion(ms){ var s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? s + ' s' : Math.floor(s / 60) + ' min ' + s % 60 + ' s'; }
    // Lo que pasa en SAP mientras se saca el reporte; cuando el archivo ya salió, manda el estado del envío.
    function lineaSAP(id, e){
      var r = clic.corrida().reportes[id];
      if(!r || r.fase === 'enviado' || (e.t || 0) > r.t) return null;
      if(r.fase === 'error' || r.fase === 'detenido') return ['mal', r.texto];
      if(!clic.enCurso()) return ['mal', 'Se interrumpió porque se cerró la pestaña de SAP.'];
      return r.fase === 'espera' ? ['', 'En espera de su turno.'] : ['curso', r.etapa + '… ' + duracion(Date.now() - r.desde)];
    }
    function linea(e){
      switch(e.fase){
        case 'enviado':   return ['curso', 'Enviando ' + n(e.filas) + ' filas…'];
        case 'recibido':  return ['curso', 'Recibido. Abriendo los datos guardados…'];
        case 'cola':      return ['curso', 'Recibido. Se guarda apenas termine el reporte anterior.'];
        case 'login':     return ['curso', 'El Excel ya salió de SAP. Inicia sesión en Datos Maestros y se carga solo.'];
        case 'guardando': return ['curso', (e.texto || 'Guardando…') + ' No cierres la pestaña de Datos Maestros.'];
        case 'confirmar': return ['mal', 'Este export trae ' + n(e.filas) + ' filas y lo guardado tiene ' + n(e.guardadas) + '. ¿Quedó algún filtro puesto?'];
        case 'listo':     return ['ok', '✓ ' + n(e.filas) + ' filas cargadas, ' + hora(e.t)];
        case 'cancelado': return ['', 'No se reemplazó nada (' + hora(e.t) + ').'];
        case 'error':     return ['mal', 'No se cargó: ' + (e.texto || 'error desconocido')];
        default:          return ['', 'Todavía no se ha enviado.'];
      }
    }
    function texto(etiqueta, clase, t){ var el = document.createElement(etiqueta); el.className = clase; el.textContent = t; return el; }
    function total(){
      var c = clic.corrida();
      // El envío termina cuando el último archivo queda guardado, no cuando sale de SAP.
      var suyos = TIPOS.map(function(t){ return GM_getValue('estado_' + t.id) || {}; }).filter(function(e){ return e.n >= c.inicio && e.n <= c.fin; });
      var falta = suyos.some(function(e){ return EN_CAMINO.indexOf(e.fase) !== -1 || e.fase === 'confirmar'; }), fin = suyos.reduce(function(m, e){ return Math.max(m, e.t); }, c.fin || 0);
      q('.total').textContent = clic.enCurso() ? 'Sacando los reportes: ' + duracion(Date.now() - c.inicio) : !(c.fin > c.inicio) ? '' : falta ? 'Los reportes ya salieron de SAP. Falta guardarlos.' : 'Último envío: ' + hora(fin) + ', en ' + duracion(fin - c.inicio);
    }
    function pintar(){
      var filas = q('.filas'), fases = []; filas.textContent = '';
      TIPOS.forEach(function(t){
        var e = GM_getValue('estado_' + t.id) || {}, s = lineaSAP(t.id, e), l = s || linea(e), f = texto('div', 'fila', ''), envio = null; if(s) e = { fase:s[0] === 'mal' ? 'sap' : 'sacando' }; fases.push(e.fase);
        f.append(texto('b', '', t.nombre), texto('div', 'donde', t.donde), texto('div', 'est ' + l[0], l[1]));
        var acc = texto('div', 'acc', '');
        function boton(nombre, clase, hacer){ var b = texto('button', clase, nombre); b.onclick = hacer; acc.append(b); }
        if(e.fase === 'sap' && !clic.enCurso()) boton('Reintentar', 'si', function(){ clic.iniciar([t.id]); });
        if(e.fase === 'confirmar'){
          boton('No reemplazar', '', function(){ GM_setValue('respuesta_' + t.id, { n:e.n, si:false }); });
          boton('Reemplazar igual', 'si', function(){ GM_setValue('respuesta_' + t.id, { n:e.n, si:true }); });
        }
        if(e.fase === 'login') boton('Abrir Datos Maestros', 'si', function(){ GM_openInTab(APP, { active:true, insert:true }); });
        if(e.fase === 'error') boton('Reintentar', 'si', function(){ envio = GM_getValue('envio_' + t.id); if(envio) enviar(t.id, envio.nombre, envio.datos, envio.filas); });
        if(['error', 'cancelado', 'login', 'enviado'].indexOf(e.fase) !== -1) boton('Guardar el Excel', '', async function(){ envio = GM_getValue('envio_' + t.id); if(envio) guardar(await (await fetch(envio.datos)).blob(), envio.nombre); });
        if(acc.children.length) f.append(acc);
        filas.append(f);
      });
      var si = GM_getValue('activo', true), hay = function(l){ return l.some(function(x){ return fases.indexOf(x) !== -1; }); };
      q('.activo').checked = si;
      var c = clic.corrida(), curso = clic.enCurso();
      q('.lanzar').textContent = curso ? 'Detener' : 'Enviar los cuatro'; q('.lanzar').className = 'lanzar' + (curso ? ' parar' : '');
      total();
      if(avion){
        // El número rojo, como el de la campana, dice cuántos reportes esperan algo de la persona.
        var pendientes = fases.filter(function(f){ return ['error', 'confirmar', 'login', 'sap'].indexOf(f) !== -1; }).length;
        if(avion.setFloatingNumber) avion.setFloatingNumber(pendientes);
        avion.setTooltip(TITULO + (!si ? ' (envío automático apagado)' : hay(['enviado', 'recibido', 'cola', 'guardando', 'sacando']) ? ' (enviando…)' : ''));
      }
      q('.panel').hidden = !abierto;
      if(abierto){ colores(); ubicar(); }
    }

    /* ---------- Avión en el encabezado de SAP ----------
       Se agrega con la función del propio launchpad, junto a la lupa y la campana: toma el tamaño,
       el color y el tema de SAP. Si el launchpad no la ofrece, a los 15 s aparece un botón simple. */
    var TITULO = 'Enviar a Datos Maestros', avion = null, inicio = Date.now(), fallas = 0;
    function ponerAvion(){
      if(avion) return;
      try{
        var launchpad = W.sap && W.sap.ushell && W.sap.ushell.Container, marco = launchpad && launchpad.getRenderer && launchpad.getRenderer('fiori2');
        if(marco && marco.addHeaderEndItem){
          avion = marco.addHeaderEndItem('sap.ushell.ui.shell.ShellHeadItem', { id:'datosMaestrosAvion', icon:'sap-icon://paper-plane', text:TITULO, tooltip:TITULO, press:clicAvion }, true, false) || null;
          if(avion){ q('.chip').hidden = true; pintar(); return; }
        }
      }catch(e){ if(!fallas++) anotarFalla(e); } // recién abierto, el launchpad puede no estar listo: se vuelve a intentar
      if(Date.now() - inicio > 15000){ q('.chip').hidden = false; ubicar(); }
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
    // El avión envía los cuatro. Si hay un envío en curso, algo por responder o uno recién hecho, solo muestra el panel.
    function clicAvion(){
      alternar(); if(!abierto || clic.enCurso()) return;
      var ocupado = TIPOS.some(function(t){ var e = GM_getValue('estado_' + t.id) || {}; return EN_CAMINO.concat('confirmar', 'error').indexOf(e.fase) !== -1 && Date.now() - e.t < 3600000; });
      if(!ocupado && Date.now() - (clic.corrida().fin || 0) > 600000) clic.iniciar(TIPOS.map(function(t){ return t.id; }));
    }
    q('.lanzar').onclick = function(){ if(clic.enCurso()) clic.detener(); else clic.iniciar(TIPOS.map(function(t){ return t.id; })); };
    GM_addValueChangeListener('corrida', pintar);
    // Los segundos avanzan sin rehacer los botones.
    setInterval(function(){ if(abierto && clic.enCurso()){ total(); TIPOS.forEach(function(t, i){ var l = lineaSAP(t.id, GM_getValue('estado_' + t.id) || {}), el = q('.filas').children[i]; if(l && el) el.querySelector('.est').textContent = l[1]; }); } }, 1000);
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
      GM_setClipboard(JSON.stringify({ version:GM_info.script.version, ui5:ui5, navegador:navigator.userAgent, eventos:GM_getValue('diagnostico', []), pasos:GM_getValue('pasos', []), corrida:clic.corrida() }));
      this.textContent = 'Copiado'; var b = this; setTimeout(function(){ b.textContent = 'Copiar diagnóstico'; }, 1500);
    };
    TIPOS.forEach(function(t){ GM_addValueChangeListener('estado_' + t.id, pintar); });
    GM_addValueChangeListener('mostrar', function(){ abierto = true; pintar(); });
    // El launchpad redibuja su página: si quita el panel, se vuelve a poner.
    (function poner(){ if(document.documentElement && document.body && !caja.isConnected) document.documentElement.append(caja); ponerAvion(); setTimeout(poner, 1500); })();
    pintar();
  }
})();
