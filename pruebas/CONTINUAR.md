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
- **Probado en el SAP real, con la base simulada:** los cuatro reportes exportados a mano se atrapan
  sin descargarse. Maestro, Listas y Componentes salen por una ventana; Versiones, por un enlace.
- CEWB se exporta así: el icono de impresora del resumen pasa a la vista de lista y ahí está "Hoja de
  cálculo". En esa vista previa la impresora sí imprimiría: el script no la presiona ahí.
- **Envío con un clic** (`envioUnClic`): el avión del encabezado abre los cuatro reportes en marcos
  invisibles, dos a la vez. Los controles que puede presionar están en `CONTROLES`, con su id, nombre
  y pantalla. Ante una pantalla o un aviso no previsto, detiene ese reporte y dice qué apareció.
- El marco mide 2400 px de ancho porque, si es angosto, SAP esconde botones como "Posiciones".

## Qué falta

1. Usarlo en el Tampermonkey de la persona, con la página y la base reales.
2. Si SAP cambia el id o el nombre de un control, el panel lo dice: corregirlo en `CONTROLES`.

## Cómo probar en el SAP real

**Lo hace Claude; a la persona solo se le pide iniciar sesión en SAP.** No darle listas de pasos ni
pedirle que instale o ejecute cosas si Claude puede hacerlo. No pedirle nunca la contraseña.

Usar lo primero que esté disponible:

1. **Claude en Chrome o el navegador interno de la app.** Abrir SAP, esperar a que la persona inicie
   sesión y exportar los reportes. La dirección se le pide una vez y no se guarda en el repositorio.
   Ahí no está el script: sirve para ver por qué vía sale cada archivo (peticiones de red al exportar)
   y los identificadores de campos y botones dentro del marco de SAP GUI.
2. **El Chrome de pruebas**, si la sesión corre en la computadora de la persona. Trae el script puesto
   y una base simulada, así que nada llega a los datos reales:

   ```
   cd pruebas
   npm run preparar
   node sap-real.js <dirección de SAP> --control
   ```

   Se abre una ventana para que la persona inicie sesión, y Claude la maneja con
   `chromium.connectOverCDP('http://127.0.0.1:9333')`. Todo queda en `pruebas/salida/`. Cerrarla al
   terminar: mientras está abierta, cualquier programa del equipo puede usar esa sesión de SAP.
   La persona también puede abrirla sola con doble clic en `pruebas/abrir-sap.bat`.

Una sesión en la nube sin navegador conectado no puede hacer ninguna de las dos.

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
