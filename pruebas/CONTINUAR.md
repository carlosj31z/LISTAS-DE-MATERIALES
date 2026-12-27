# Continuar aquí

Resumen para retomar el trabajo en otra sesión. La arquitectura y las reglas de cada módulo están
en el `README.md`; la forma de publicar, en `CLAUDE.md`.

## Qué se busca

Que los cuatro archivos de Datos Maestros lleguen desde SAP Fiori sin descargarlos ni volver a
cargarlos. Primero, atrapar el Excel cuando la persona exporta; después, que el script también
llene los filtros y exporte solo.

| Reporte | En SAP |
|---|---|
| Maestro de Materiales | Reporte de maestros de materiales · Datos básicos · tipos ZTER, ZTMM, ZSEB, ZMER, ZMPR y ZMEE |
| Listas de Materiales | CEWB · área SAP_BOM · centro 1020 a 1021 |
| Componentes | CEWB · área SAP_ITEM · centro 1020 a 1021 |
| Versiones de Fabricación | Gestionar versiones de fabricación · Ir · exportar |

## Cómo está

- `sap/datos-maestros-sap.user.js` y `window.__recibirDeSAP` en `index.html` están hechos y probados
  con un SAP simulado, y Versiones con el exportador real de Fiori (UI5 1.71 a 1.154).
- **Nunca se ha probado en el SAP real.** Maestro, Listas y Componentes salen de SAP GUI para HTML
  (un marco `/sap/bc/gui/sap/its/webgui`) y no se sabe por qué vía entrega el archivo. El script
  cubre enlace, blob, marco oculto, ventana, cambio de dirección y guardado en carpeta. Un formulario
  solo se anota, porque repetirlo podría ejecutar algo dos veces en SAP.

## Qué falta

1. Exportar los cuatro reportes en el SAP real y ver el diagnóstico. En `eventos` está cada archivo
   y por dónde salió; en `noAtrapadas` y `adjuntos`, lo que se escapó.
2. Si alguno se escapó, agregar esa vía al script, con su caso en `sap-simulado.js`.
3. Comparar un archivo atrapado con el mismo export hecho a mano: deben tener las mismas columnas.
4. Con `pasos` (nombre e id de cada control usado), automatizar filtros y exportación.

## Cómo probar en el SAP real

En Windows, doble clic en `pruebas/abrir-sap.bat` (prepara lo que falta y abre la ventana con el
Chrome o Edge instalado, en un perfil aparte). O bien,
con Node 18 o superior:

```
cd pruebas
npm run preparar
npm run sap
```

Se abre un Chrome visible con el script ya puesto. **La persona inicia sesión en esa ventana**: no
hay que pedirle la contraseña ni escribirla en ningún lado. Datos Maestros usa ahí una base simulada,
así que nada llega a los datos reales. Todo queda en `pruebas/salida/`.

Para manejar esa ventana desde otro programa, abrirla con `node sap-real.js --control` y conectarse
con `chromium.connectOverCDP('http://127.0.0.1:9333')`. Usarlo solo mientras se prueba: mientras está
abierta, cualquier programa del equipo puede usar esa sesión de SAP.

## Reglas

- El SAP es el de **producción**: solo consultar y exportar. No crear, modificar ni guardar nada, y
  usar CEWB sin entrar a tratar los objetos.
- No subir al repositorio la dirección del SAP, contraseñas, correos ni datos de los reportes.
- En la página solo va la clave pública (`publishable`) de Supabase, nunca la `service_role`.
- No reemplazar los datos reales de Datos Maestros sin que la persona lo pida.
- La base es chica y se pone lenta si se le pide mucho: probar con la base simulada.
- Correr `npm run simuladas` antes de publicar. Subir `@version` en cada cambio del script.
- Responder en español y sin tecnicismos: quien usa la página trabaja con SAP, no programa.

## Decisiones ya tomadas

- El script entrega el archivo a la carga normal de la página, en vez de escribir en Supabase desde
  SAP: así valen las mismas validaciones y no lleva claves.
- El archivo se reconoce por sus columnas, no por la pantalla: los títulos cambian con las variantes.
- Versiones se toma del export y no del servicio OData, porque la página lee ese archivo por la
  posición de las columnas.
- Si el export trae menos del 80 % de lo guardado, se pregunta antes de reemplazar.
