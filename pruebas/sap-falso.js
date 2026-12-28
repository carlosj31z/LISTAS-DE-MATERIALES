/* SAP GUI de mentira para el envío con un clic: mismas pantallas, ventanas, identificadores y nombres
   que el real (vistos el 27-12-2026), sin datos. Anota en window.top.hechos cada botón presionado.
   window.top.falla = 'aviso' → al ejecutar CEWB aparece una ventana que no se espera. */
function guiFalsa(){
  // SAP escribe títulos y nombres con espacios duros: así también se prueba que se reconozcan.
  const titulo = Object.getOwnPropertyDescriptor(Document.prototype, 'title');
  Object.defineProperty(document, 'title', { get(){ return titulo.get.call(document).replace(/ /g, '\u00a0'); }, set(t){ titulo.set.call(document, t); } });
  const q = new URLSearchParams(location.search), tx = q.get('~transaction'), top = window.top, B = document.body;
  top.hechos = top.hechos || []; top.sesiones = (top.sesiones || 0) + 1; addEventListener('pagehide', () => top.sesiones--);
  const el = (id, nombre, hacer, extra = '') => { const b = document.createElement('div'); b.id = id; b.setAttribute('role', 'button'); b.title = nombre; b.textContent = nombre; b.onclick = () => { top.hechos.push([tx, document.title, id].join('|')); if(hacer) hacer(); }; if(extra) b.setAttribute('ct', extra); return b; };
  const campo = (id, valor = '', nombre = '') => { const c = document.createElement('input'); c.id = id; c.value = valor; c.title = nombre; return c; };
  const caja = (id, titulo, ...hijos) => { const v = document.createElement('div'); v.className = 'ventana'; const t = document.createElement('div'); t.id = id; t.textContent = titulo; v.append(t, ...hijos); B.append(v); return v; };
  const pantalla = (titulo, ...hijos) => setTimeout(() => { document.title = titulo; B.replaceChildren(...hijos); }, 120);
  const v = id => (document.getElementById(id) || {}).value;
  function exportar(){
    const f = campo('M1:46:::4:3', '31 Excel - formato Office Open XML (XLSX)'), r = document.createElement('span'); r.id = 'M1:46:::3:1'; r.setAttribute('aria-checked', 'true'); r.textContent = 'Sel.de todos';
    setTimeout(() => caja('X-header-title', 'Seleccionar cálculo costes tabla', r, f, el('M1:50::btn[0]', 'Continuar (Entrada)', () => setTimeout(() => caja('webguiPopupWindow10000-header', 'Introducir el nombre del archivo que se debe guardar', campo('popupDialogInputField', 'EXPORT.XLSX'), el('UpDownDialogChoose', 'OK', () => { document.querySelectorAll('.ventana').forEach(x => x.remove()); window.open('/sap/bc/gui/sap/its/webgui/download/' + top.area + (tx === 'CEWB' ? document.area : tx) + '.xlsx'); })), 150))), 100);
  }
  top.area = '';
  if(tx === 'CEWB'){
    document.title = 'SAP';
    const area = campo('M1:46:::1:29', '', 'Área de trabajo');
    caja('Y-header-title', 'EWB: Seleccionar área de trabajo', area, el('M1:50::btn[0]', 'Continuar (Entrada)', () => {
      const bom = area.value === 'SAP_BOM', c = bom ? 'M0:46:5:1:2B259::2:' : 'M0:46:5:1:2B260::2:'; document.area = area.value;
      const vista = () => pantalla(bom ? 'EWB: Present.preliminar cabeceras listas mat.' : 'EWB: Resumen posiciones', el('M0:48::btn[43]', 'Hoja de cálculo... (Control+Mayús+F7)', exportar), el('M0:49::btn[86]', 'Imprimir (Ctrl+P)', () => top.hechos.push('IMPRIMIÓ')));
      const listar = () => {
        top.hechos.push('centros ' + v(c + '34') + '-' + v(c + '59'));
        if(top.falla === 'aviso') return setTimeout(() => caja('Z-header-title', 'Bloquear objetos', el('M1:50::btn[0]', 'Continuar (Entrada)')), 100);
        // Caso malo: la lista ya abierta con el título de la pantalla anterior. La impresora no se debe tocar.
        if(top.falla === 'vista') return pantalla('EWB: Resumen posiciones', el('M0:48::btn[43]', 'Otra cosa'), el('M0:49::btn[86]', 'Imprimir (Ctrl+P)', () => top.hechos.push('IMPRIMIÓ')));
        pantalla(bom ? 'EWB: Resumen cabeceras lst.materiales' : 'EWB: Resumen posiciones', el('M0:49::btn[86]', 'Imprimir (Ctrl+P)', vista), el('M0:50::btn[11]', 'Grabar (Ctrl+S)'));
      };
      pantalla(bom ? 'EWB: Criterios selección p.cabeceras lst.materiales' : 'EWB: Criterios selección p.posiciones lst.materiales', campo('M0:46:3::1:16', area.value), campo(c + '34'), campo(c + '59', '', 'Centro'), el(bom ? 'M0:48::btn[32]' : 'M0:48::btn[33]', bom ? 'Cabeceras de lista de materiales' : 'Posiciones', listar), el('M0:48::btn[8]', 'Cargar lst.materiales y HRuta'));
    }));
  }else{
    const r = document.createElement('span'); r.id = 'M0:46:::1:2'; r.setAttribute('aria-checked', 'true'); r.textContent = 'Datos básicos';
    const mas = el('M0:46:::7:78', 'Selección múltiple', () => setTimeout(() => {
      const celdas = Array.from({ length:8 }, (_, i) => { const id = `M1:46:1:2B256:1[${i + 1},2]_c`, s = document.createElement('span'); s.id = id; s.textContent = '·'; s.onclick = () => s.replaceWith(campo(id)); return s; });
      const w = caja('W-header-title', 'Selección múltiple para Tipo material', ...celdas, el('M1:48::btn[8]', 'Tomar (F8)', () => { top.hechos.push('tipos ' + [...w.querySelectorAll('input')].map(x => x.value).join()); mas.title = 'Selección múltiple (activa)'; w.remove(); }));
    }, 100));
    document.title = 'Reporte de maestros de materiales';
    B.replaceChildren(r, mas, el('M0:48::btn[11]', 'Grabar como variante'), el('M0:50::btn[8]', 'Ejecutar', () => pantalla(document.title, el('_MB_EXPORT102', 'Exportar', () => { const i = el('u1', '', exportar, 'POMNI'); i.setAttribute('aria-label', 'Hoja de cálculo'); i.textContent = 'Hoja de cálculo'; B.append(i); }))));
  }
}
// La aplicación Fiori de Versiones, con lo que el script usa de ella.
function versionesFalsa(){
  const PRE = 'i2d.mpe.prodver.manages1::sap.suite.ui.generic.template.ListReport.view.ListReport::C_ProdnVersObjPgTP--'; let listo = false;
  const c = { 'listReportFilter-btnGo':{ getText:() => 'Ir', getEnabled:() => true, getDomRef:() => document.body, firePress(){ top.hechos.push('Ir'); setTimeout(() => { listo = true; }, 300); } },
    'listReport-btnExcelExport':{ getEnabled:() => listo, fireDefaultAction(){ fetch('/sap/bc/gui/sap/its/webgui/download/vfab.xlsx').then(r => r.blob()).then(b => { const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = 'Versiones.xlsx'; a.click(); }); } } };
  window.sap = { ui:{ require:() => undefined, getCore:() => ({ byId:id => c[id.replace(PRE, '')] }) } };
}
module.exports = { guiFalsa, versionesFalsa };
