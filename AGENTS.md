# Guía cueva para agentes: Museo Virtual

Agente cuidar museo. Museo come JSON. Si usuario pide catálogo, agente toca **solo datos JSON**. Código no tocar salvo usuario pedir campo nuevo o conducta nueva.

## Dónde agente toca

- `public/catalog/index.json`: orden de categorías y autores.
- `public/catalog/authors/{autor-slug}.json`: autor, bio, categoría, cuadros.
- `public/catalog/tours.json`: visitas guiadas temáticas (array `tours` con `id`, `title`, `description`, `durationLabel`, `stops: [{ paintingId, note }]`).
- `dist/`: no tocar. Build lo regenera.
- `public/paintings.json` y `public/authors.json`: no crear, no editar. Catálogo viejo muerto.

Si usuario pide catálogo, obras, autores, salas llenas o `/museo`, agente usa reglas de este archivo. Si usuario pide paredes, texturas, luz o estilo neoclásico, agente mira sección visual abajo.

## Regla grande: ids iguales

Archivo manda slug. Slug debe ser igual en tres sitios:

```text
public/catalog/authors/claude-monet.json
```

```json
{
  "id": "claude-monet",
  "name": "Claude Monet",
  "category": "impresionismo-postimpresionismo",
  "paintings": []
}
```

Y en `public/catalog/index.json`:

```json
"authors": ["claude-monet"]
```

`author.category` debe existir como `categories[].id` en `index.json`. Autor aparece una sola vez en todo `index.json`.

## Cómo museo piensa

1. App carga `/catalog/index.json`.
2. Índice da orden de alas y puertas: Gran Atrio -> galería longitudinal de categoría -> sala de autor -> cuadros.
3. App carga `public/catalog/authors/{id}.json` y mantiene caché LRU de salas de autor (`MAX_AUTHOR_ROOMS = 6`, con `disposeRoom` al desalojar).
4. Sala de autor es rectángulo; cuadros van en paredes norte, este y oeste.
   A alas y salas se entra andando: al acercarse a una puerta, lo que hay detrás se monta a continuación del pasaje (`src/continuous.js`). Las salas se solapan en planta, así que solo están montadas la actual y una vecina.
5. Cargador mete `author` y `authorId` en memoria. Agente no los escribe en el JSON.
6. Catálogo (`M`, botón Catálogo o desde menú de pausa `Esc`) salta a categoría, sala, cuadro o visita guiada; `Espacio` sube flotando y `C` / `X` baja al suelo (no usar `Ctrl` para evitar conflictos con `Ctrl+W`/`Ctrl+F`).

## Forma de `index.json`

```json
{
  "categories": [
    {
      "id": "impresionismo-postimpresionismo",
      "label": "Impresionismo y postimpresionismo",
      "description": "Texto breve.",
      "authors": ["claude-monet", "edgar-degas"]
    }
  ]
}
```

Campos necesarios: `categories`, `id`, `label`, `authors`. `description` opcional. Orden importa.

## Forma de autor

Archivo: `public/catalog/authors/{autor-slug}.json`.

Campos:

- `id`: obligatorio, igual que archivo.
- `name`: obligatorio.
- `category`: obligatorio, categoría existente.
- `fullName`, `years`, `bio`: recomendados para placa.
- `origin`: opcional.
- `paintings`: obligatorio, array de obras.

## Forma de cuadro

Cuadro vive dentro de `paintings`. No poner campo `author`.

Campos obligatorios:

- `id`: único global, kebab-case ASCII, sin tildes ni `ñ`, con prefijo de autor.
- `url`: HTTPS directo a imagen en `upload.wikimedia.org`.
- `title`: texto visible.
- `year`: número (coherente con `author.years`).
- `description`: español, 1 a 3 frases.
- `dimensions.width` y `dimensions.height`: centímetros reales.

Campos opcionales recomendados (rellenables vía `node scripts/enrich-catalog.mjs`):

- `inspectUrl`: URL HTTPS oficial en `upload.wikimedia.org` de mayor resolución (hasta `2560 px`) para el visor 2D.
- `collection`, `medium`, `movement`, `imageLicense`, `sourceUrl`: procedencia mostrada en ficha e inspección.

## URL buena y obtención de cuadros

Agente usa imagen directa de Wikimedia CDN en `upload.wikimedia.org`:

```json
"url": "https://upload.wikimedia.org/wikipedia/commons/thumb/5/59/Monet_-_Impression%2C_Sunrise.jpg/1280px-Monet_-_Impression%2C_Sunrise.jpg"
```

Reglas de obtención y verificación de imágenes:

- Consultar siempre la API de MediaWiki en lotes de hasta **50 títulos** (`https://commons.wikimedia.org/w/api.php`, y `https://en.wikipedia.org/w/api.php` con `pilicense=any` como apoyo para obras del siglo XX ausentes en Commons), enviando cabecera `User-Agent` identificativa (`MuseoVirtual/1.0 (https://github.com/pedroyebenes/museo)`).
- **Miniaturas oficiales vs originales**: si el original supera `~5 MB` o `2500 px`, usar la `thumburl` oficial devuelta por MediaWiki (`iiurlwidth=1280` o `1920`). Nunca construir rutas `/thumb/...` a mano sin obtener `thumburl` desde la API.
- **No usar** `commons.wikimedia.org/wiki/Special:FilePath/...` (trae redirecciones, HTML o mala codificación).
- **No lanzar ráfagas de `HEAD`/`GET`** contra `upload.wikimedia.org` (devuelve `429 Retry-After`); usar `npm run check:urls` (`scripts/check-urls.mjs`) y `scripts/repair-catalog.mjs` para verificar lotes, hashes MD5, MIME y cabeceras con ritmo espaciado.
- **Proporción y dimensiones**: verificar concordancia de orientación y relación de aspecto (`Math.abs(Math.log(imgRatio / dimRatio)) <= 0.22`), cruzando dimensiones reales con Wikidata (`P18`, `P2048` alto, `P2049` ancho) o fichas de museo; corregir ancho/alto invertidos y sustituir o eliminar obras rotas o duplicadas.

En ruta de `upload.wikimedia.org`, caracteres raros van encoded:

- `é`, `á`, `ñ`: UTF-8, ejemplo `%C3%A9`.
- `(` y `)`: `%28` y `%29`.
- `,`: `%2C`.
- espacio: `%20` o mejor `_`.

Validar una URL puntual o todo el catálogo:

```bash
curl -L -I "URL_DE_IMAGEN" | sed -n '1,12p'
npm run check:urls
```

Debe salir estado válido y `content-type: image/...` (`check:urls` en `0 issues`).

## Cómo hacer cambios

Añadir obras buenas:

- Para autor nuevo: 3 a 6 cuadros representativos.
- Para autor existente: 1 a 3 cuadros que falten, salvo usuario pida otra cantidad.
- Evitar duplicar título, tema o `painting.id`.
- Priorizar obra famosa, verificable, con imagen buena y dimensiones reales.
- Usar fuentes fiables: Wikimedia Commons para imagen; Prado, Louvre, Met, Uffizi y museos para dimensiones; Wikidata/Wikipedia solo como apoyo.
- Si usuario pide muchos autores, repartir épocas, escuelas y formatos. No meter relleno mediocre.

Añadir cuadro:

1. Abrir `public/catalog/authors/{autor-slug}.json`.
2. Añadir objeto en `paintings`.
3. No poner `author`.
4. Revisar `painting.id` único.
5. Ejecutar `npm run validate:catalog`.

Añadir autor:

1. Crear slug kebab-case.
2. Crear `public/catalog/authors/{slug}.json`.
3. Rellenar datos y al menos una obra.
4. Añadir slug en `categories[].authors` de `index.json`.
5. Ejecutar `npm run validate:catalog`.

Añadir categoría:

1. Añadir objeto en `index.json` con `id`, `label`, `description`, `authors`.
2. Crear o mover autores.
3. Actualizar `author.category`.
4. Ejecutar `npm run validate:catalog`.

Mover autor:

1. Quitar slug de categoría vieja.
2. Poner slug en categoría nueva.
3. Cambiar `category` en archivo de autor.
4. Ejecutar `npm run validate:catalog`.

Rellenar sala o `/museo`:

1. Entender alcance: autor, época, escuela, país, cantidad, sala concreta.
2. Decidir si ampliar autores existentes o crear autores nuevos.
3. Buscar obras reales con fecha, dimensiones, institución, procedencia e imagen.
4. Rechazar obra sin imagen usable o procedencia clara.
5. Redactar descripción en español, tono museo, 1 a 3 frases.
6. Editar una vez los JSON necesarios.
7. Ejecutar `npm run validate:catalog` y `npm run build`.

Imagen buena:

- Mejor: `upload.wikimedia.org`, archivo original si pesa `<= 5 MB` o `thumburl` oficial de MediaWiki (`iiurlwidth=1280` o `1920`).
- IIIF vale solo si URL final es imagen directa y estable.
- Evitar Google Images, Google Arts & Culture, miniatura pequeña, hotlink con cookies, CORS roto o HTML.
- Si obra moderna tiene copyright dudoso, avisar o sustituir.

## Cambios visuales, arquitectura y controles

Si usuario pide paredes, texturas, estilos por ala, iluminación, controles o arquitectura 3D:

- **Tres tipologías de sala**:
  - Gran Atrio: `src/rotunda.js`, `src/hub.js`.
  - Galerías longitudinales de categoría: `src/galleryHall.js`.
  - Salas de autor: `src/museum.js`, `src/wallBuilder.js`.
  - Mobiliario y portadas compartidas: `src/museumProps.js`, `src/doorAssets.js`, `src/paintings.js`.
- **Estilos e iluminación por ala**: definir paletas, materiales y ambiente global en `CATEGORY_THEMES` (`src/materials.js`) y aplicarlos con `applyRoomLighting` (`src/scene.js`). Toda variación debe hacerse clonando materiales (`userData.shared = false`, texturas con `userData.shared = true` en `src/proceduralTextureUtils.js`) y ajustando luces globales (`HemisphereLight`, `DirectionalLight`, `Fog`, `scene.background`, `toneMappingExposure`), **sin añadir `PointLight` ni `SpotLight` por sala**.
- **Notas técnicas clave (Three.js r160 y cámara)**:
  - Three.js r160 no tiene `scene.environmentIntensity`: ajustar `envMapIntensity` por material.
  - En `PointerLockControls`, la cámara mira hacia `-Z` cuando `yaw = 0`: para enfocar de frente un cuadro con normal hacia la sala `n`, usar `Math.atan2(n.x, n.z)` (si se niega apunta `180°` al lado opuesto).
  - En `src/wallBuilder.js` y `src/rotunda.js`, paneles vecinos comparten offset UV en world space para evitar costuras.
  - Mantener el catálogo accesible también desde el menú de pausa (`Esc` / `#welcome` / `M`) y el modo flotar vertical (`Espacio` subir, `C` o `X` bajar) acotado al `ceilingHeight` de cada sala.
- **Recorrido continuo atrio ↔ galería ↔ autor** (`src/roomManager.js`, `src/continuous.js`):
  - El mundo usa las coordenadas del Gran Atrio; galerías y salas de autor llevan posición y giro en su `group`. No suponer que están en el origen: convertir con `roomToWorld` / `worldToRoom` / `roomPoseToWorld`.
  - Atrio y galerías se construyen por pasos (`function*`): poner `yield` entre trozos de más de unos milisegundos.
  - Las luces son de la escena: entre atrio y ala se mezclan dentro del pasaje (`mixLighting`). Los `lighting` de `CATEGORY_THEMES` deben tener los mismos campos que el de `hub`.
  - Lo que se añada a una sala se prepara oculto antes de abrir la puerta (`warmRoom`). Texturas de canvas pequeñas: crear el contexto con `CPU_CANVAS`.
  - Cruzar a pie no debe cambiar URL ni título en ese frame (el navegador retiene el siguiente): se hace al pararse (`announceRoomWhenStill`).
  - Medir tirones con `node scripts/3d/bench-walk.mjs --wing <categoría> --authors 0,3` o `--wings 0,4` desde el atrio (Edge de Windows desde WSL, sin otra carga en la GPU).
- Validar con `npm test`, `npm run build`, `npm run test:rooms`, `npm run test:e2e` y comprobación visual en navegador (salas, esquinas, puertas, teletransporte y lucernarios).

## Checklist de salida

- `npm run validate:catalog` pasa (incluye `tours.json`, IDs ASCII, metadatos obligatorios de autor y coherencia de años/dimensiones).
- `npm run check:urls` pasa (`0 issues`, incluyendo `inspectUrl`).
- `npm test`, `npm run build`, `npm run test:rooms` y `npm run test:e2e` pasan.
- Todo autor listado tiene archivo.
- `author.id` igual a slug de archivo.
- `author.category` existe y coincide con `index.json`.
- Todo `painting.id` único.
- Cada cuadro tiene URL HTTPS directa de `upload.wikimedia.org`, encoding correcto, título, año, descripción clara en español y dimensiones reales coherentes en proporción.
- No tocar `dist/` manualmente.
- No revivir catálogo viejo (`public/paintings.json` / `public/authors.json`).
- Si hubo cambio visual o de código: `npm run build` pasa, no aumentaron las luces dinámicas por sala y se validó visualmente en navegador.

## Errores cueva

- Categoría sin puerta: `index.json` mal. Validar.
- Autor no aparece: slug no está en `index.json`.
- Autor falla al cargar: archivo falta o `id` no coincide.
- Sala vacía: `paintings` vacío o inválido.
- Cuadro deformado: dimensiones mal.
- Cuadro blanco: URL mala. Usar `upload.wikimedia.org` y probar con `curl`.
- Teletransporte falla: `painting.id` duplicado o mal escrito.
