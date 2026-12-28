# SAP MM & LM — Suite web de Maestro de Materiales y Listas de Materiales

Aplicación web monofichero (`index.html`) para el equipo de QA/DOC de Medifarma
(planta farmacéutica peruana, Ate y Lima), construida iterativamente con Claude
sobre muchas sesiones. Corre 100% en el navegador (sin backend propio, salvo la
función serverless nueva del chat con IA — ver más abajo) y persiste datos en
Supabase para no tener que recargar los Excel de SAP en cada sesión.

Este documento es el resumen de contexto para retomar el desarrollo en Claude
Code. El archivo `index.html` que se entrega junto a esto es el código fuente
completo y actualizado — este README explica CÓMO está armado y QUÉ falta.

---

## 1. Arquitectura general

Un único archivo HTML de ~8,300 líneas, con **9 bloques `<script>`** separados
por responsabilidad. Cada módulo grande es un IIFE con su propio scope, y se
comunican entre sí publicando funciones/datos puntuales en `window.*` (nunca
variables sueltas del scope interno).

```
<script>  Bloque 0-2: utilidades globales, cliente Supabase, selección de celdas
<script>  Inicio de sesión (Supabase Auth)            → window.__auth
<script>  Registro de cargas de archivos + avisos      → window.__cargas, window.__aviso
<script>  Bloque 3: coordinador de la ventana de carga inicial
<script>  APP 1 — Maestro de Materiales      (prefijo de ids: "mm")
<script>  APP 2 — Explorador BOM / Listas de Materiales  (prefijo: "bom")
<script>  APP 3 — Árbol del producto          (prefijo: "arbol")
<script>  APP 4 — Explosión masiva            (prefijo: "expl")
<script>  Chat con IA (Gemini vía endpoint propio)  (prefijo: "iaChat")
```

Localizar cada bloque en el HTML actual:
```bash
grep -n "APP [0-9] —" index.html
```

### Pestañas de la interfaz (6 + chat flotante)
1. **Maestro de Materiales** — ficha de materiales de SAP, filtros por columna,
   detección de Categoría 3, materias primas exclusivas ZMPR/ZMEE.
   Los buscadores (Maestro, Listas, Árbol y Explosión) buscan por palabras: cada
   palabra escrita, completa o en parte, debe aparecer en cualquier orden y sin
   importar tildes ("etiqu wo" encuentra ETIQUET WOMEN). Helper compartido:
   `window.__crearBuscador` / `window.__normBusqueda`.
2. **Listas de Materiales** — el BOM (Bill of Materials): listas, componentes,
   Versiones de Fabricación (VFab), exportadores a Excel con formato, y el
   nuevo **botón flotante de Auditoría de incoherencias** (esquina inferior
   izquierda). El botón **"Varios códigos"** de la barra abre un panel para
   pegar muchos códigos de material a la vez (uno por línea, separados por
   coma/espacio o una columna de Excel) y, opcionalmente, un componente: la
   tabla queda filtrada a esas listas (respetando los demás filtros), cada fila
   se marca "Tiene / No tiene / Sin datos", y el panel resume cuántas no lo
   tienen (vistas No lo tienen / Lo tienen / Todas), qué códigos no tienen
   lista, cuáles usan el código antiguo (o vigente) del mismo material según
   el Maestro, permite copiar los códigos y exportar el resultado a Excel.
   Cruce por Material + Lista mat.alternat. contra los componentes cargados
   (estado `multiBusqueda`, funciones `*Multi` del módulo APP 2).
3. **Árbol del producto** — reconstruye la cadena Acondicionado → Envase →
   Recubrimiento/Inspección → Fabricación de un producto terminado,
   retrocediendo por los componentes de posición 0010 de cada lista. Si una
   lista consume además otros materiales fabricados (con lista propia, incluido
   envase/empaque ZMEE de maquila; no materia prima ZMPR) — un kit vial + solvente, un
   envase con dos graneles, un pack de productos —, cada uno abre una rama con
   su propia cadena, como la explosión multinivel CS12 de SAP; se dibujan en
   columnas (o apiladas si son muchas). Una Fabricación cuyo 0010 es otro
   semielaborado fabricado (polvo efervescente a partir de granulado) sigue la
   cadena un nivel más; las etapas MAQUILA con VFab "00xx" no se validan con la
   regla de dígitos 1-2. Una rama solo se abre si el componente tiene lista en
   el MISMO centro que la etapa que lo consume (igual que la CS12 por centro), y
   en materiales de maquila se elige la alternativa cuya VFab está libre
   (bloqueo distinto de "1" y "2"). Soporta múltiples combinaciones cuando
   hay ambigüedad de Versión de Fabricación.
4. **Dónde se usa** — a partir de un código: las listas que lo contienen
   (posición, cantidad, cantidad base), los productos terminados a los que llega
   subiendo por esas listas (con el camino más corto) y su propia lista por
   alternativa. Cada código de las tablas navega a ese código (Atrás / Adelante,
   Alt + ← / →, y el recorrido clicable). Cada tabla se copia con encabezados
   para Excel (`window.__copiarTabla`) o por rango con el mouse + Ctrl+C, y todo
   se exporta a un Excel. Entradas: botón "Dónde se usa" del detalle de una lista
   y enlace en el detalle del Maestro (`window.__abrirDondeSeUsa(codigo)`).
5. **Explosión masiva** — corre el mismo motor del Árbol del producto sobre
   una lista de materiales sin límite de cantidad (pegada desde Excel en un
   cuadro de texto, o importada de un .xlsx/.csv: columna A = Material,
   B = VFab opcional). Los materiales con varias VFab se resuelven en bloque
   ("generar todas" / "primera no bloqueada"); los árboles se generan por tramos
   con barra de progreso; los resultados se filtran por estado y se buscan.
   Exporta a Excel con formato "EXPLOSION" (una fila por componente, con el
   tamaño de lote —Cantidad base y su unidad— de la lista de cada etapa; celdas
   amarillas en bloqueos con comentarios ocultos —triangulito rojo, texto al
   pasar el cursor—) más hojas RESUMEN (una fila por árbol) y NO RESUELTOS.
6. **Nomenclatura** — propone el Texto Material (máx. 40), el Texto de datos
   básicos, el Texto de inspección y el Texto de insp. VI de un material nuevo
   (producto terminado, granel, envase y empaque o materia prima) con la misma
   estructura que los últimos creados en el Maestro. Interpreta el pedido escrito
   libremente, avisa si ya existe un material con ese texto y muestra los más
   parecidos como modelo. Reglas en `nomenclatura.js` (sin DOM; se puede probar
   con node).
7. **Chat con IA** (botón flotante, esquina inferior derecha, en MM y BOM) —
   filtrado de las tablas con preguntas en lenguaje natural, vía Gemini. Ver
   sección 5 — **tiene un bug pendiente sin resolver**.

### Cambiar la cantidad base (estimado por regla de 3)
Botón "Cantidad base" en cada etapa del Árbol del producto y "Cambiar cantidad
base" en el detalle de una lista (Listas de Materiales): abre
`window.__reescalarLista(info)`, que estima cada componente como
cantidad × (nueva base ÷ base actual), deja igual los de "Cantidad fija"
(columna del export de Componentes; el motor la expone como `c.fija`) y permite
copiar o exportar la tabla.

### Inicio de sesión
La app abre con una pantalla de login (correo + contraseña) y no pide ningún
dato a Supabase hasta que hay sesión: `__sbFetchAll` y `__sbGetLastCargaDate`
esperan `window.__auth.listo`.
- La cuenta vive en **Supabase Auth** (Authentication → Users). La contraseña
  **nunca** se escribe en el código; se cambia desde Supabase.
- Solo entran los correos de la lista `CORREOS_PERMITIDOS_SHA256` (su huella
  SHA-256, no el correo en claro). Para dar acceso a alguien: crear su usuario
  en Supabase Auth y agregar `sha256(correo en minúsculas)` a esa lista.
  Usuarios actuales: 2.
- Hay **dos clientes**: `window.__sb` (datos, clave pública, sin sesión — las
  tablas se leen y guardan exactamente como antes) y `window.__sbAuth` (solo
  login; guarda la sesión en el navegador con la clave `sb-listas-sesion`).
- El login es una barrera de la interfaz: las tablas siguen siendo legibles
  con la clave pública (también las usa `/api/arbol`). Cerrarlas de verdad
  requeriría reglas RLS en Supabase y ajustar `/api/arbol`.

### Lectura al abrir y copia en el navegador
- Al abrir se pide solo la **firma** de cada tabla (`__sbFirma`: cantidad de
  filas, último id y `carga_id`). Si coincide con la copia guardada en este
  navegador (IndexedDB `listas-copia`), no se descarga nada; si no, se baja
  solo la tabla que cambió. Tras guardar un archivo la copia se renueva sola en
  segundo plano y al **cerrar sesión se borra**.
- La firma cambia porque cada carga borra e inserta todas las filas. Si alguien
  **edita una fila a mano en Supabase**, la firma no cambia: hay que cerrar
  sesión y volver a entrar para verlo. Cualquier función nueva que use `update`
  sobre estas tablas debe cambiar también la firma.
- Las páginas se piden por rango de id, no por `offset` (las últimas tardaban
  hasta 2 s). El Maestro se descarga primero y se puede usar mientras llegan las
  listas; las pestañas que las necesitan esperan (`__globalLoading.listas`).
- Nada del arranque debe usar `XLSX`: esa librería se carga aparte y puede no
  haber llegado.

### Envío directo desde SAP (`sap/datos-maestros-sap.user.js`)
- Script de Tampermonkey que corre en SAP Fiori y en esta página. En SAP atrapa
  el Excel que genera un reporte **antes de que se descargue** (enlace, blob,
  marco oculto, ventana o carpeta), lo reconoce **por sus columnas** y lo deja en
  el almacén de Tampermonkey; en esta página lo entrega a
  `window.__recibirDeSAP`, que lo pone en el mismo `<input type="file">` de la
  carga manual. Las validaciones y filtros son, por tanto, los de siempre: si
  cambian las columnas exigidas en una carga, revisar `reconocer()` en el script.
- Si el export trae menos del 80 % de las filas guardadas, no se reemplaza nada
  hasta confirmarlo en el panel de SAP. Un envío interrumpido (pestaña cerrada)
  se retoma al volver a abrir la página. Se guarda de a un archivo por vez; los
  demás esperan su turno. "Inicia sesión" sale solo si la página lo está pidiendo
  (`__auth.pideSesion()`), no mientras comprueba la sesión.
- No lleva claves, contraseñas ni el nombre del servidor de SAP (se activa en
  cualquier dirección `/sap/bc/`). Los formularios de SAP nunca se repiten.
- "Copiar diagnóstico" entrega por qué vía salió cada archivo y qué controles se
  usaron en las pantallas de los cuatro reportes (nombre e id técnico), nunca los
  valores escritos ni el contenido. Sirve para ajustar el script sin entrar a SAP.
- **Envío con un clic:** el avión del encabezado de SAP (agregado con la función
  del propio launchpad) abre los cuatro reportes en marcos invisibles, dos a la
  vez, llena los filtros, exporta y envía. Solo presiona los controles de la lista
  `CONTROLES` y comprueba pantalla, id y nombre antes de cada clic; ante algo no
  previsto detiene ese reporte y lo dice en el panel. Nunca graba ni imprime.
- Al cambiarlo hay que **subir `@version`** para que Tampermonkey lo actualice
  solo.
- Pruebas en `pruebas/` (no se publican): con SAP y base simulados
  (`npm run simuladas`) y con un Chrome visible contra el SAP real
  (`npm run sap`). El estado y lo que falta están en `pruebas/CONTINUAR.md`.

### Guardado en Supabase y fechas
- Todas las cargas insertan con `window.__sbInsertAll(tabla, filas, onAvance)`:
  bloques de 200 que se parten a la mitad si Supabase corta por
  `statement timeout` (y reintentos ante errores de red). `__sbDeleteAll`
  hace lo mismo al borrar la carga anterior.
- Fechas: `window.__fechaPartes / __ordenFechas / __fechaDMY / __fechaISO`
  aceptan dd/mm/aaaa, m/d/aa (formato de celda de Excel), ISO y número de
  serie. El Maestro normaliza sus columnas de fecha a dd/mm/aaaa al cargar
  (`normalizarFechasMM`) y el filtro "Creado el" del BOM compara en ISO.

### Registro de cargas ("Archivos" en la barra superior)
`window.__cargas` sabe, para cada archivo (Maestro, Listas, Componentes, VFab,
Programa), si está cargado, cuántas filas tiene, cuándo se cargó y —mientras se
carga— qué archivo es y en qué paso va (leyendo / borrando la carga anterior /
guardando N de M). La fecha sale del `carga_id` (`c<timestamp>_…`) de cada
tabla; `mm_programa_produccion` no tiene esa columna, así que la fecha va en
`data._cargadoEn`. Cada flujo de carga solo informa:
`iniciar(id, nombreArchivo) → paso(id, texto, progreso) → terminar(id, {filas, fecha}) | cancelar(id) | fallar(id, msg)`.
Los botones de carga se marcan con `data-carga-btn="<id>"` (estructura
`.carga-btn-txt` + `.carga-btn-n`) y los textos de "Cargado el …" con
`data-carga-meta="<id>"`; el registro los pinta, ningún flujo debe cambiar su
`innerHTML`. Los resultados se muestran con `window.__aviso(texto, 'error'?)`.

---

## 2. Fuentes de datos y su relación

Todo se carga desde exports de SAP en Excel (botones en la pestaña "Listas de
Materiales"), se guarda en Supabase, y se publica en `window.*` para que otros
módulos lo consuman sin recargar:

| Dato | Variable interna | Publicado en | Usado por |
|---|---|---|---|
| Maestro de Materiales | `ROWS`/`COLUMNS` (módulo MM) | `window.MM_ESTADO_MAP`, `window.MM_TEXTO_MAP`, `window.MM_OLDCODE_MAP`, `window.MM_CAT3_MAP` | Árbol, BOM |
| Listas de Materiales (BOM) | `ROWS`/`COLUMNS` (módulo BOM) | `window.BOM_ROWS` / `window.BOM_COLUMNS` | Árbol, Explosión masiva |
| Componentes | `COMP_ROWS`/`COMP_COLUMNS` | `window.BOM_COMP_ROWS` / `window.BOM_COMP_COLUMNS` | Árbol, Explosión masiva, Auditoría |
| Versiones de Fabricación (VFab) | `VFAB_ROWS`/`VFAB_COLUMNS` | `window.BOM_VFAB_ROWS` / `window.BOM_VFAB_COLUMNS` | Árbol, Explosión masiva, Auditoría |

**Filtro universal importante**: todas las cargas descartan filas con
`Utilización LMat != 1` — un mismo Material+Alternativa puede tener varias
filas en el export con distinta Utilización (ej. "ACONDICIONADO" con
Utilización=1 y "FORMULA CUALI-CUANTITATIVA" con Utilización=8), y solo la de
Utilización=1 es la real para efectos de esta app.

**Clave de cruce correcta**: Material + Alternativa **+ "Lista de materiales"**
(el ID técnico de 8 dígitos). Cruzar solo por Material+Alternativa mezcla
listas técnicas distintas del mismo material — bug real encontrado y corregido
varias veces en el desarrollo (ver `buildAllCompsIndex`, `buildBomIndex`).

### Formato "SAPUI5" de Versiones de Fabricación (parser especial)

Hay un segundo formato de export de VFab (columnas con texto descriptivo +
código entre paréntesis, ej. `"PLANTA ATE (1020)"`, `"Bloqueado para cada
utilización (1)"`) que la app detecta automáticamente (`esFormatoVfabSapui5`) y
transforma (`transformarVfabSapui5`) al formato interno clásico antes de
guardarlo. Ojo: ese export repite el nombre de columna "Fecha fin validez" DOS
VECES con significados distintos (columnas J y T) — por eso el parser lee por
POSICIÓN de columna (array, `header:1`), nunca por nombre con
`sheet_to_json` normal, que perdería una de las dos por colisión de claves.
Solo se aceptan Centros 1020 y 1021 (se descarta explícitamente "1030").

---

## 3. Lógica de negocio central — Versionamiento de Fabricación

Esta es la parte más delicada del proyecto, validada en muchas iteraciones
contra datos reales de SAP. La Versión de Fabricación (VFab) es un código de 4
caracteres cuyos dígitos codifican la cadena de producción:

- **Dígito 1**: identifica la alternativa de la etapa **Fabricación** de la
  que desciende TODA la cadena — debe ser el MISMO en todas las etapas
  (Acondicionado, Envase, Fabricación). Si no coincide entre etapas, es una
  **incoherencia real de datos en SAP** (`INCOHERENCIA: ... empieza con...`).
- **Dígito 2**: indica la alternativa de la etapa PREVIA (más antigua). Se
  traduce con `letraParaAltPrevia`/`altPreviaDesdeDigito2`: 1-9 son
  alternativas directas, C-Z son alternativas de conciliación 66-90 (C=66,
  D=67…), 0 significa "sin etapa previa" (es la propia Fabricación).
- **Dígitos 3-4**: la alternativa PROPIA de esa etapa. Debe coincidir con la
  Alternativa real registrada en la Lista de Materiales para esa VFab — si no
  coincide (ej. VFab "1166" registrada contra Alternativa "1" en vez de "66"),
  es otra incoherencia real (`verificarCoherenciaDigitos34`).
- **Reacondicionado** (alternativas 95-99): formato fijo `00` + alternativa
  (ej. "0099"). Solo existen en Acondicionado, nunca tienen etapa previa real
  — el árbol NO debe intentar retroceder desde ahí.

**Selección automática de VFab coherente**: cuando una etapa tiene varias VFab
reales candidatas, el algoritmo (`construirNodoIndividual`,
`construirTodosLosArboles`) PREFIERE automáticamente la que comparte el dígito
1 con la cadena ya construida, propagando ese dígito objetivo en la recursión
(parámetro `digito1Objetivo`, nunca una variable compartida del closure, para
no mezclar el dígito 1 de una combinación de árbol con otra en paralelo).
Cuando hay ambigüedad real sin ninguna opción claramente coherente, se generan
TODAS las combinaciones posibles (límite `MAX_ARBOLES_COMBINACIONES = 24`) y
se ordenan con las coherentes primero.

**Bug de mutación compartida ya corregido**: los nodos previos a un punto de
ramificación son el MISMO objeto en memoria entre combinaciones — sin clonar
antes de que `completarArbol` les añada advertencias, una advertencia de una
combinación "se filtraba" a las demás. Se corrigió clonando cada nodo
(`Object.assign` + `.slice()` del array de advertencias) antes de procesar
cada combinación por separado.

**El motor del árbol NUNCA inventa una Versión de Fabricación** para
construir la cadena — solo la calcula con la fórmula (`calcularVersionFabricacion`)
como ÚLTIMO RECURSO cuando no hay ningún registro real, marcándolo siempre
como "(estimada)" en la UI y en advertencias. Esto fue motivo de una discusión
explícita con el usuario: cualquier VFab mostrada como real debe venir
literalmente de `window.BOM_VFAB_ROWS`.

---

## 4. Auditoría de incoherencias (Excel de 3 hojas)

Botón flotante semitransparente, esquina inferior izquierda de "Listas de
Materiales" (`#bomExportAuditoria`, clase `.audit-fab`). Genera un Excel con:

1. **Hoja "Listas de Materiales"**: recorre TODO el archivo de Componentes
   (sin construir ningún árbol) y detecta problemas de SECUENCIA DE
   POSICIONES: saltos indebidos (0010, 0020, 0050 → falta 0030/0040),
   posiciones alternativas sin su base (existe 0021 pero no 0020), y formato
   de posición no numérico. Enriquecida con Descripción, Creado el, Creado
   por (cruzado desde el BOM principal).
2. **Hoja "Versiones de Fabricación"**: reconstruye TODOS los árboles posibles
   desde cada Acondicionado con VFab real cargada (reutiliza
   `window.__arbolAPI.construirTodosLosArboles`, nunca una copia de la
   lógica) y recopila las 3 incoherencias de la sección 3.
3. **Hoja "Resumen"**: conteo y explicación de cada tipo.

**Rendimiento — cuidado si se toca `buildAllCompsIndex`**: esta función tenía
un bug real de rendimiento (sin caché, recorría 47k filas en cada uno de miles
de árboles → ~12.5 minutos). Se agregó caché (`__allCompsIndexCache`, mismo
patrón que los otros índices) y bajó a <1 segundo para ~4,500 productos. Si se
agregan más índices sin caché en un bucle de miles de iteraciones, va a volver
a pasar.

---

## 5. Chat con IA (Gemini) — **BUG PENDIENTE, sin resolver**

### Arquitectura
El HTML nunca conoce ninguna API key. Le habla a un endpoint propio desplegado
en Vercel (`api/chat-ia.js`, entregado junto a este README, carpeta `api/` en
la raíz del proyecto de Vercel), que sí conoce las keys de Gemini vía
variables de entorno (`GEMINI_API_KEY_1` a `_5`, con rotación automática si
una falla por cuota/validez — ver comentarios en el propio archivo).

El HTML solo manda `{ pregunta, vista, columnas, filtrosExistentes }` — NUNCA
los datos de SAP. El endpoint arma un prompt para Gemini pidiendo JSON
estructurado `{ tipo, razonamiento, condiciones, sugerencias }`, valida que
los operadores sean del vocabulario fijo (`OPERADORES_VALIDOS`), y lo devuelve.
El HTML traduce esas condiciones a un predicado real
(`evaluarCondicion`/`activarFiltroIA`) que se engancha en los sistemas de
filtro YA EXISTENTES de MM y BOM vía `window.__iaChatExtraFilter` (revisar
`applyFiltersCore` en MM y `matchesFilters` en BOM para ver el hook).

Endpoint desplegado por el usuario:
`https://listas-de-materiales.vercel.app/api/chat-ia` (ya viene precargado
por defecto en el HTML, variable `ENDPOINT_POR_DEFECTO` dentro del módulo del
chat — configurable desde el ícono de engranaje del panel si cambia).

### El bug sin resolver

El usuario reporta **error 405 ("Método no permitido")** al usar el chat desde
la app real. Diagnóstico hecho hasta ahora:

- El endpoint (`api/chat-ia.js`) en sí mismo, probado localmente con Node
  simulando `req`/`res`, funciona correctamente en todos los escenarios
  (sin key, rotación de keys, todas las keys agotadas, error no rotable) — no
  hay evidencia de que la LÓGICA del archivo esté mal.
- La estructura de carpetas en GitHub/Vercel es correcta:
  `api/chat-ia.js` está en la raíz del repo, junto a `index.html`,
  `package.json`, `vercel.json` (confirmado con capturas de pantalla del
  usuario).
- **No se pudo probar el endpoint real en vivo** — el entorno de Claude (este
  entorno de trabajo) no tiene salida de red hacia dominios externos
  arbitrarios (bloqueado por allowlist de su sandbox), así que cualquier
  `curl`/`fetch` de prueba hacia `listas-de-materiales.vercel.app` falla con
  403 del PROPIO sandbox, no del servidor real — ese resultado no sirve como
  diagnóstico.
- Se actualizó `vercel.json` para declarar el runtime explícitamente
  (`"runtime": "nodejs20.x"`) por si la ambigüedad de runtime estaba causando
  que Vercel no reconociera bien la función — sin confirmar todavía si esto
  resolvió el problema real.

**Siguiente paso sugerido para Claude Code** (con acceso real a la red o al
propio panel de Vercel del usuario):
1. Pedir al usuario que abra `https://listas-de-materiales.vercel.app/api/chat-ia`
   directamente en el navegador (GET simple). Si devuelve
   `{"error":"Método no permitido. Usa POST."}` en JSON, la función SÍ está
   desplegada y el problema es de cómo el HTML arma el POST (revisar CORS,
   mixed content, la consola de red del navegador). Si en cambio devuelve el
   propio `index.html` de la app, o un 404 de Vercel, la función NUNCA se
   desplegó como API — hay que revisar el panel de Vercel
   (Deployments → Functions) para confirmar si `api/chat-ia` aparece listada.
2. Revisar si el proyecto de Vercel tiene alguna protección de despliegue
   (Vercel Deployment Protection / SSO) activada, que devolvería 401/403 en
   vez de ejecutar la función.
3. Confirmar que las 5 variables de entorno `GEMINI_API_KEY_1`..`_5` (o al
   menos la 1) estén realmente configuradas en Vercel → Settings →
   Environment Variables, y que se haya hecho un REDEPLOY después de
   agregarlas (Vercel no las aplica a deployments ya hechos antes de
   guardarlas).

### Seguridad — nota importante
El usuario pegó 3 API keys reales de Gemini directamente en el chat de
Claude en un mensaje anterior de esta conversación. Se le recomendó
explícitamente **revocarlas y generar nuevas** en Google AI Studio, ya que
quedaron en el historial de la conversación. Confirmar si ya lo hizo antes de
usar cualquier key vieja.

---

## 6. Convenciones de código a respetar

- **Dígitos en la fuente monoespaciada:** `--mono` empieza por un subconjunto de
  Noto Sans Mono que solo trae 0-9 (cero liso); el resto del texto sigue en IBM
  Plex Mono, cuyo cero con punto se confundía con 6 y 9.

- **Nunca duplicar lógica de cálculo del árbol.** Todo lo que necesite
  construir/leer un árbol de producto debe usar `window.__arbolAPI` (objeto
  expuesto al final del módulo APP 3) — Explosión masiva y la Auditoría de
  incoherencias ya lo hacen así, es el patrón a seguir.
- **Todas las funciones de índice sobre datos grandes deben tener caché**
  (mismo patrón `__xxxIndexCache = { rowsRef, index }`, invalidado solo si
  cambia la referencia del array de origen). Ver `buildBomIndex`,
  `buildVfabIndex`, `buildCompFirstPosIndex`, `buildAllCompsIndex`.
- **Nunca inventar una Versión de Fabricación** cuando exista un dato real
  disponible — es una regla de producto explícita, no solo de estilo.
- **Cruces de listas de materiales siempre por Material + Alternativa + Lista
  de materiales (ID técnico)**, nunca solo por Material + Alternativa.
- Los exportadores a Excel usan `xlsx-js-style` (variable global `XLSX`) para poder aplicar `fill`, `font`, `border` y comentarios de
  celda (`ws[addr].c = [{ a: autor, t: texto }]`) — la librería base `xlsx`
  (SheetJS) no soporta estilos.
- **Librerías externas alojadas en `vendor/`** con versión fija en el nombre:
  `supabase-js` (inicio de sesión y datos), `xlsx` y `xlsx-js-style`. Se sirven
  desde el mismo dominio de Vercel y solo si esa copia no llega se prueba una
  CDN con la misma versión (jsdelivr y luego unpkg para Supabase). No volver a
  cargar `supabase-js@2` sin versión desde una CDN: cuando jsdelivr no
  respondía o estaba bloqueado, nadie podía iniciar sesión. Para actualizar una
  librería, descargar el archivo nuevo a `vendor/`, cambiar el nombre en
  `index.html` y probar el inicio de sesión y una exportación.
- El proyecto no tiene build step ni bundler — es un solo `.html` con
  `<script>` inline más las librerías de `vendor/`. Si se decide modularizar/migrar a un framework,
  es un cambio de arquitectura grande a discutir con el usuario primero, no
  algo a hacer de forma incremental sin avisar.

---

## 7. Archivos entregados junto a este README

- `index.html` — la app completa (se entrega aparte, este README la referencia).
- `api/chat-ia.js` — función serverless del chat con IA, con rotación de keys.
- `package.json`, `vercel.json` — configuración mínima de despliegue en Vercel.
