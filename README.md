# Mi libro de recuerdos (Papa Libro)

App web para el móvil: tu padre contesta unas preguntas rápidas (edad, año o década, lugar, tema, personas y título), graba el recuerdo hasta 15 minutos y lo guarda. En Google Drive (cuenta donde se instale el servidor) aparecen:

- `001 - Título.mp3`: el audio.
- `001 - Título.docx`: la transcripción en Word, unos minutos después.
- `001 - Título - foto 1.jpg`: fotos opcionales.
- `Índice del libro`: hoja con una fila por recuerdo (nº, título, edad, año, lugar, tema, personas, continúa, enlaces, estado).

## Piezas

| Parte | Dónde vive | Qué hace |
|---|---|---|
| `index.html`, `app.js`, `config.js`, `lib/` | GitHub Pages | Pantallas, micrófono, codifica MP3 16 kHz mono (≈3,6 MB por 15 min) |
| `apps-script/Code.gs` | Google Apps Script de janokp@gmail.com | Guarda en Drive, transcribe con Gemini, crea el Word y el índice |

El micrófono no puede ir dentro de Apps Script (su sandbox bloquea `getUserMedia`), por eso la página va en GitHub Pages.

## Instalación (una vez, ~10 min)

### 1. Clave de Gemini (transcripción)
1. Con janokp@gmail.com entra en https://aistudio.google.com/apikey → **Create API key**. Copia la clave.

### 2. Servidor en Apps Script
1. Con janokp@gmail.com abre https://script.google.com → **Nuevo proyecto**. Nómbralo "Papa Libro".
2. Borra el contenido de `Código.gs` y pega `apps-script/Code.gs`.
3. ⚙️ **Configuración del proyecto** → marca "Mostrar el archivo de manifiesto appsscript.json". Vuelve al editor y pega `apps-script/appsscript.json` en ese archivo.
4. ⚙️ **Configuración del proyecto → Propiedades del script → Añadir**:
   - `GEMINI_API_KEY` = la clave del paso 1.
   - `CLAVE` = una palabra secreta (p. ej. `bicicleta1965`). Evita que un desconocido con el enlace suba archivos.
5. En el editor elige la función `instalar` → **Ejecutar** → acepta los permisos (Google avisará de "app no verificada": *Configuración avanzada → Ir a Papa Libro*). Crea la carpeta **Papa Libro** y el **Índice del libro** en tu Drive.
6. **Implementar → Nueva implementación → Tipo: Aplicación web**. Ejecutar como: **Yo**. Quién tiene acceso: **Cualquier usuario**. Copia la URL que termina en `/exec`.

### 3. Conectar la página
1. Pega esa URL en `config.js` (`URL_SERVIDOR`). Si me la pasas, lo hago yo.
2. Enlaces (se abren una vez; el móvil recuerda clave y usuario):
   - Papá: `https://minillacentromedico.github.io/papa-libro/?u=Papa&k=<CLAVE>`
   - Pruebas: `https://minillacentromedico.github.io/papa-libro/?u=Prueba&k=<CLAVE>`
   Cada usuario tiene su subcarpeta en "Papa Libro", su numeración y su propio "Índice del libro".
3. En el móvil: menú del navegador → **Añadir a pantalla de inicio** para tener un icono.

## Uso
1. Edad → año o década (o saltar) → lugar → tema (un toque) → personas (o saltar) → título. Cada campo tiene 🎤 para dictar.
2. Botón rojo: grabar. Pausa / He terminado. Se corta solo a los 15 min.
3. Escuchar, marcar "continúa en otro recuerdo" si no ha terminado, y **Guardar**.
4. Después puede añadir "algo más a esta historia" (nueva grabación enlazada) o fotos.
5. Fotos más tarde: en la primera pantalla, **📷 Añadir fotos a un recuerdo ya grabado** → elegir el recuerdo → elegir una o varias fotos.

Fotos y Google Fotos: en Android el selector del móvil ya muestra las fotos de Google Fotos (también las que solo están en la nube). En iPhone muestra la app Fotos; para una foto que solo está en Google Fotos, primero ábrela en Google Fotos → Compartir → Guardar en el dispositivo.

## Notas
- No bloquear la pantalla mientras graba (la app pide mantenerla encendida en móviles compatibles).
- La transcripción usa el nivel gratuito de Gemini; en ese nivel Google puede usar el contenido para mejorar sus productos. Si no lo quieres, activa facturación en AI Studio (coste de céntimos por recuerdo).
- Si la transcripción falla, se reintenta cada hora hasta 5 veces; el estado se ve en el Índice.
- Modelo: `gemini-flash-latest` por defecto; se puede cambiar con la propiedad `GEMINI_MODEL`.
- Si cambias `Code.gs`: **Implementar → Gestionar implementaciones → editar → Nueva versión** (la URL no cambia).
- Codificador MP3: lamejs (LGPL), en `lib/`.
