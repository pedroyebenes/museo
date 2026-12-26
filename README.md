# Museo Virtual

Museo de arte en **primera persona** en el navegador: recorre un hall central (rotonda), salas por categoría y salas dedicadas a cada autor, con cuadros a escala real y fichas informativas al mirar las obras.

El catálogo es **estático** (JSON en `public/`); no hay backend ni base de datos.

## Características principales

| Área | Descripción |
|------|-------------|
| **Recorrido 3D** | Movimiento dual: **Modo Libre** (predeterminado: arrastrar para mirar + clic para caminar/acercarse) y **Modo FPS** (`L` / ratón capturado en escritorio, stick virtual en móvil). |
| **Hall principal** | Gran Atrio circular (rotonda con cúpula y óculo) con una puerta por categoría; el orden lo define `public/catalog/index.json`. |
| **Galerías de categoría** | Galerías longitudinales abovedadas con puertas de autor a ambos lados y vuelta al Gran Atrio. |
| **Salas por autor** | Cada autor tiene una sala rectangular ajustada a sus obras; los cuadros se colocan en las paredes norte, este y oeste. |
| **Escala real y referencia humana** | El lienzo y el tamaño de la sala se calculan en centímetros reales; tecla `G` (o botón **1,75 m**) muestra una silueta humana de referencia junto al cuadro y el visor 2D incluye comparativa de escala. |
| **Placas biográficas y procedencia** | Cada autor incluye biografía completa y las obras pueden mostrar `collection`, `medium` y enlace directo a Wikimedia. |
| **Visor 2D de alta resolución** | Tecla `E` o clic en cuadro ya enfocado: abre el visor 2D con zoom/pan, carga progresiva de `inspectUrl` en alta resolución (hasta 6× zoom), obras relacionadas, copia honesta de enlace y favoritos. |
| **Visitas guiadas y tour** | Recorridos temáticos curados en `public/catalog/tours.json` desde el Catálogo (**Visitas guiadas**) y navegación secuencial entre obras con `[` / `]`. |
| **Plano de sala (minimapa)** | Tecla `Tab` o botón **Plano**: vista cenital interactiva para caminar, cruzar puertas o saltar a una obra. |
| **Catálogo visual y filtros** | Tecla `M`: miniaturas con carga diferida, filtro por época/siglo, favoritos sin pérdida de foco, visitas guiadas y autores relacionados. |
| **Fallback sin WebGL** | Si el navegador no dispone de WebGL, muestra una pantalla clara que permite explorar todo el catálogo y el visor 2D. |
| **Reportar errores** | Tecla `R` en escritorio o enlaces en ficha/visor/biografía; abre un issue en GitHub con contexto del cuadro o sala de autor. |
| **Carga progresiva** | Los GLB decorativos se cargan en segundo plano tras mostrar el atrio. Al entrar en una sala, las texturas se descargan con backoff ante `429`, prioridad en la pared frontal y reintento al volver a la sala. |
| **Calidad adaptativa** | Perfiles `Auto`, `Alta`, `Media` y `Baja`, con ajuste automático a la baja y recuperación progresiva con histéresis. |

## Stack tecnológico

- **[Vite](https://vitejs.dev/)** 5 — bundler y servidor de desarrollo
- **[Three.js](https://threejs.org/)** 0.160 — escena 3D (ES modules, `"type": "module"` en `package.json`)
- **Catálogo** — `public/catalog/index.json` y `public/catalog/authors/*.json`
- **Código fuente** — `src/` (`main.js`, `museum.js`, `scene.js`, `roomManager.js`, etc.)

---

## Requisitos

| Herramienta | Versión recomendada |
|-------------|---------------------|
| **Node.js** | LTS **20+** (o 22 LTS) |
| **npm** | Incluido con Node (npm 10+ habitual en Node 20+) |

Comprueba tu versión:

```bash
node -v
npm -v
```

---

## Desarrollo local

### 1. Clonar e instalar dependencias

```bash
git clone <URL-del-repositorio> museo
cd museo
npm install
```

### 2. Arrancar el servidor de desarrollo

```bash
npm run dev
```

Por defecto Vite escucha en **http://localhost:5173** (puerto configurable con la variable de entorno `PORT`; ver `vite.config.js`). El servidor se enlaza a `0.0.0.0`, así que también es accesible desde otros dispositivos en la red local.

```bash
PORT=3000 npm run dev
```

### 3. Controles (resumen)

- **Escritorio (Modo Libre predeterminado):** arrastrar para mirar alrededor, clic en suelo/puerta para caminar o cruzar, clic en cuadro para acercarte (otro clic para inspeccionar), `WASD` / flechas para moverte, `J` / `K` para girar la cámara con teclado.
- **Atajos:** `L` alternar Modo Libre / Modo FPS, `Mayús` correr, `Espacio` subir flotando, `C` / `X` bajar al suelo (sin `Ctrl` para no interferir con atajos del navegador), `Z` / rueda zoom, `E` inspeccionar en 2D, `[` / `]` obra anterior / siguiente, `P` / `N` sala anterior / siguiente, `Tab` plano de sala, `G` silueta humana 1,75 m, `I` biografía, `M` catálogo, `F` favorito, `H` ocultar ficha, `R` reportar, `?` ayuda, `Esc` volver a Modo Libre o pausar.
- **Móvil:** Modo Libre (1 mano, predeterminado) con barra inferior (`Salir`, `‹`, `Catálogo`, `›`, altura) y pellizco para zoom; o Modo FPS (2 manos) con stick izquierdo y cámara derecha.

---

## Build de producción

Genera los archivos estáticos en `dist/`:

```bash
npm run build
```

**No edites `dist/` a mano** — se regenera en cada build.

### Vista previa local (smoke test)

Sirve la carpeta `dist/` con el servidor de preview de Vite:

```bash
npm run preview
```

Por defecto usa el mismo puerto que en desarrollo (**5173**, o el valor de `PORT`). Para forzar otro puerto:

```bash
PORT=3000 npm run preview
```

En producción real se recomienda un servidor estático dedicado (`serve`, **nginx**, etc.) en lugar de depender de `vite preview`.

---

## Despliegue persistente en producción

Tras `npm run build`, el sitio es **solo archivos estáticos** en `dist/`. Elige una de las opciones siguientes. En todos los ejemplos se asume:

- Ruta del proyecto: `/ruta/a/museo`
- Puerto HTTP: **3000** (ajústalo si hace falta)
- Usuario de despliegue en Linux: `deploy` (cámbialo por tu usuario)

### Preparación común (macOS y Linux)

```bash
cd /ruta/a/museo
git pull
npm install
npm run build
```

Instala un servidor estático global si usas `serve` (opcional; también funciona con `npx`):

```bash
npm install -g serve
```

Alternativa sin instalación global:

```bash
npx serve -s dist -l 3000
```

- `-s` — modo SPA: reescribe rutas al `index.html` (útil si enlazas rutas del cliente).
- `-l 3000` — puerto de escucha.

**Firewall:** si el servicio debe ser accesible desde otras máquinas, abre el puerto elegido (p. ej. 3000) en el cortafuegos del sistema o en la nube.

**Actualizar en producción:** `git pull` → `npm install` → `npm run build` → reiniciar el servicio (systemd, launchd, pm2 o nginx no requiere reinicio salvo que cambies su configuración).

---

## Linux — Opción A: systemd

Ejemplo de unidad de **usuario** (`~/.config/systemd/user/museo.service`). Para un servicio de sistema, coloca el archivo en `/etc/systemd/system/museo.service` y ajusta `User=` / rutas.

Crea el directorio si no existe:

```bash
mkdir -p ~/.config/systemd/user
```

Archivo `~/.config/systemd/user/museo.service`:

```ini
[Unit]
Description=Museo Virtual (archivos estáticos)
After=network.target

[Service]
Type=simple
WorkingDirectory=/ruta/a/museo
Environment=NODE_ENV=production
Environment=PATH=/usr/local/bin:/usr/bin:/bin
ExecStart=/usr/bin/npx serve -s dist -l 3000
Restart=always
RestartSec=5

[Install]
WantedBy=default.target
```

Si prefieres el binario global de `serve` (tras `npm install -g serve`):

```ini
ExecStart=/usr/local/bin/serve -s dist -l 3000
```

Habilitar y arrancar (sesión de usuario):

```bash
systemctl --user daemon-reload
systemctl --user enable museo.service
systemctl --user start museo.service
systemctl --user status museo.service
```

Para que el servicio de usuario siga activo sin sesión gráfica:

```bash
loginctl enable-linger "$USER"
```

Tras actualizar el código:

```bash
cd /ruta/a/museo
git pull
npm install
npm run build
systemctl --user restart museo.service
```

**Servicio de sistema** (requiere root): copia la unidad a `/etc/systemd/system/museo.service`, añade `User=deploy` bajo `[Service]`, usa `WantedBy=multi-user.target` y:

```bash
sudo systemctl daemon-reload
sudo systemctl enable museo.service
sudo systemctl start museo.service
```

---

## macOS — Opción B: launchd

Ejemplo de agente de usuario en `~/Library/LaunchAgents/com.example.museo.plist`.

Asegúrate de tener `serve` disponible (`npm install -g serve`) o usa la ruta completa a `npx` (sustituye `TU_USUARIO`):

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.example.museo</string>
  <key>WorkingDirectory</key>
  <string>/ruta/a/museo</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>NODE_ENV</key>
    <string>production</string>
    <key>PATH</key>
    <string>/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin</string>
  </dict>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/local/bin/npx</string>
    <string>serve</string>
    <string>-s</string>
    <string>dist</string>
    <string>-l</string>
    <string>3000</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>/tmp/museo.stdout.log</string>
  <key>StandardErrorPath</key>
  <string>/tmp/museo.stderr.log</string>
</dict>
</plist>
```

Con Homebrew en Apple Silicon, `npx` suele estar en `/opt/homebrew/bin/npx`; ajústalo en `ProgramArguments`.

### Cargar y descargar el agente

**macOS 10.10+ (recomendado — `bootstrap`):**

```bash
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.example.museo.plist
launchctl print gui/$(id -u)/com.example.museo
```

Detener y descargar:

```bash
launchctl bootout gui/$(id -u) ~/Library/LaunchAgents/com.example.museo.plist
```

**Versiones antiguas (legacy — `load` / `unload`):**

```bash
launchctl load ~/Library/LaunchAgents/com.example.museo.plist
launchctl unload ~/Library/LaunchAgents/com.example.museo.plist
```

Tras un despliegue nuevo:

```bash
cd /ruta/a/museo
git pull
npm install
npm run build
launchctl kickstart -k gui/$(id -u)/com.example.museo
```

En macOS sin `kickstart`, usa `bootout` + `bootstrap` de nuevo.

---

## macOS y Linux — Opción C: nginx

Sirve `dist/` directamente (sin proceso Node en runtime). Instala nginx con el gestor de paquetes de tu sistema.

Ejemplo de bloque `server` (p. ej. `/etc/nginx/sites-available/museo` en Debian/Ubuntu, o `servers/museo.conf` en Homebrew macOS):

```nginx
server {
    listen 80;
    server_name museo.ejemplo.local;

    root /ruta/a/museo/dist;
    index index.html;

    location / {
        try_files $uri $uri/ /index.html;
    }

    # El bundle hasheado generado por Vite es seguro para caché larga inmutable.
    location ~* ^/catalog/bundle\.[a-f0-9]+\.json$ {
        expires 1y;
        add_header Cache-Control "public, max-age=31536000, immutable";
    }

    # JSONs sin hash deben revalidarse para evitar servir catálogos antiguos.
    location ~* \.json$ {
        add_header Cache-Control "no-cache";
    }

    location ~* \.(js|css|png|jpg|jpeg|gif|ico|svg|webp|glb|wasm)$ {
        expires 7d;
        add_header Cache-Control "public, immutable";
    }
}
```

Activar y recargar (Linux, Debian/Ubuntu):

```bash
sudo ln -sf /etc/nginx/sites-available/museo /etc/nginx/sites-enabled/museo
sudo nginx -t
sudo systemctl reload nginx
```

Tras `npm run build`, nginx sirve los archivos nuevos de inmediato; no hace falta reiniciar nginx salvo que cambies la configuración.

---

## macOS y Linux — Opción D: PM2 (opcional)

[PM2](https://pm2.keymetrics.io/) gestiona el proceso del servidor estático de forma uniforme en ambos sistemas.

```bash
npm install -g pm2
cd /ruta/a/museo
npm run build
NODE_ENV=production pm2 start npx --name museo -- serve -s dist -l 3000
pm2 save
pm2 startup
```

Actualizar:

```bash
cd /ruta/a/museo
git pull
npm install
npm run build
pm2 restart museo
```

---

## Ampliar el catálogo (categorías, autores y cuadros)

Puedes añadir obras y biografías **sin tocar el código**, editando solo JSON:

| Archivo | Contenido |
|---------|-----------|
| `public/catalog/index.json` | Orden de categorías y autores |
| `public/catalog/authors/{autor-slug}.json` | Biografía, categoría y obras de cada autor |

No recrees `public/paintings.json` ni `public/authors.json`; el catálogo antiguo fue retirado. Cada autor debe estar listado una sola vez en `index.json`, y el campo `id` del archivo de autor debe coincidir con su slug.

Reglas rápidas:

- Las obras no declaran `author`; el cargador lo inyecta desde el archivo del autor.
- Cada `painting.id` debe ser único globalmente, en kebab-case y sin tildes.
- Las imágenes nuevas deben apuntar a una imagen directa HTTPS en `upload.wikimedia.org`.
- Comprueba imágenes nuevas con `curl -L -I "URL"` y espera `content-type: image/...`.
- Ejecuta `npm run validate:catalog` tras editar el catálogo; para cambios grandes, ejecuta también `npm run build`.

Guía autosuficiente para agentes (catálogo, `/museo`, imágenes y cambios visuales): **[`AGENTS.md`](AGENTS.md)**.

---

## Estructura del proyecto

```
museo/
├── index.html          # Entrada HTML, overlays de bienvenida y HUD
├── styles.css          # Estilos de la UI
├── vite.config.js      # Puerto (PORT), host 0.0.0.0
├── package.json
├── AGENTS.md           # Guía autosuficiente para agentes
├── README.md           # Este archivo
├── public/
│   └── catalog/
│       ├── index.json          # Categorías y orden de autores
│       └── authors/*.json      # Biografías y obras por autor
├── scripts/
│   ├── validate-catalog.mjs    # Valida esquema del catálogo
│   ├── check-urls.mjs          # Comprueba URLs de cuadros con HEAD HTTP
│   ├── catalog-inventory.mjs   # Estadísticas y snapshot del catálogo
│   └── commons-url.mjs         # Utilidad: construye URLs de Wikimedia Commons
├── src/
│   ├── main.js         # Arranque, bucle de render, carga de datos
│   ├── catalogData.js  # Cargador y normalización del catálogo
│   ├── scene.js        # Escena Three.js, cámara, renderer
│   ├── museum.js       # Construcción de salas de autor
│   ├── hub.js          # Rotondas de hall y categoría
│   ├── roomManager.js  # Cambio de sala, caché, transiciones
│   ├── paintings.js    # Colocación de cuadros, dimensiones y carga limitada de texturas
│   ├── controls.js     # Movimiento (ratón / táctil)
│   ├── ui.js           # Paneles e HUD
│   └── …               # rotunda, wallBuilder, materials, etc.
└── dist/               # Salida de `npm run build` (generado, no versionar)
```

---

## Scripts npm

| Script | Comando | Descripción |
|--------|---------|-------------|
| `dev` | `npm run dev` | Servidor de desarrollo Vite con recarga en caliente |
| `build` | `npm run build` | Genera `dist/` para producción |
| `preview` | `npm run preview` | Sirve `dist/` localmente (prueba post-build) |
| `validate:catalog` | `npm run validate:catalog` | Valida esquema del catálogo JSON, IDs ASCII kebab-case, metadatos de autor, años coherentes, dimensiones repetidas y `tours.json` |
| `check:urls` | `npm run check:urls` | Verifica `url` e `inspectUrl` contra la API de MediaWiki (MD5, redirects, MIME, proporción) y cabeceras HEAD/CORS en muestra (o `--head-all` / autor concreto) |
| `test` | `npm test` | Ejecuta las pruebas unitarias (`tests/*.test.mjs`) con `node --test` |
| `test:rooms` | `npm run test:rooms` | Recorre todas las categorías, salas y puertas con Playwright headless verificando mallas, poses y ausencia de luces por sala |
| `test:e2e` | `npm run test:e2e` | Prueba E2E en navegador: fallback sin WebGL, catálogo visual, foco de favoritos, visitas guiadas, visor 2D, minimapa, escala y atajos |
| `catalog:stats` | `npm run catalog:stats` | Imprime estadísticas por categoría y autor, y escribe un snapshot JSON en `scripts/data/` |
| *(manual)* | `node scripts/enrich-catalog.mjs` | Enriquece obras con `inspectUrl` (hasta 2560 px), `sourceUrl`, `collection` y `medium` desde la API de MediaWiki |

---

## Licencia

El repositorio **no incluye un archivo LICENSE**; el proyecto se distribuye sin licencia explícita. Consulta al mantenedor antes de reutilizar el código o los assets fuera de este contexto.
