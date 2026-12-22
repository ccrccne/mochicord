# Mochicord: diseño

22 de diciembre de 2026. Pendiente de aprobación. Todavía no hay nada programado.

## Qué es y para qué

Un mod de Discord propio, en español e inglés y con estilo cute, que funciona en el Discord normal y en Phoenix. Nace porque Phoenix dejó sin funcionar los plugins de Vencord, y quien usa Phoenix no quiere perderlos.

**Sale bien si:**
- una persona sin conocimientos técnicos lo instala con un botón, tenga el Discord que tenga;
- los plugins propios funcionan en los dos Discord;
- quitarlo deja Discord como estaba.

**No buscamos (por ahora):** celulares, Mac, Linux, tener más plugins que Equicord, ni una tienda donde cualquiera suba plugins.

**Sería un fracaso si:** impide abrir Discord, pierde los datos que los plugins ya guardaron, o envía mensajes o datos fuera de la PC sin permiso.

## Formas de hacerlo

| Opción | A favor | En contra |
|---|---|---|
| **A. Base Equicord + Equicord-2 (elegida)** | Los plugins de los dos lados son TypeScript y se parecen. Misma licencia. Ya tiene casi todo lo que usan los plugins propios. | Equicord-2 aún está en desarrollo y sin versión estable. |
| B. Base Equicord + Sunbird | Sunbird tiene versiones publicadas. | Sus plugins se escriben de otra forma, así que habría que mantener dos versiones muy distintas de cada uno. |
| C. Todo desde cero | Control total. | Meses de trabajo para llegar a lo que ya existe. |

La decisión de hacer un programa propio reutilizando código ajeno es de ella. La base concreta es propuesta de Claude: en la conversación se habló de Sunbird, y al revisar el código apareció Equicord-2, que encaja mejor. Sunbird queda como plan B si falla la etapa 1.

## Las piezas

1. **Mochicord para Discord normal.** Versión modificada de `Equicord/Equicord` con los plugins propios incluidos.
2. **Mochicord para Phoenix.** Versión modificada de `Equicord/Equicord-2`: un cargador en Rust y plugins en TypeScript.
3. **Programa de instalación.** App de Windows en C#, igual que Astrea, porque se compila con lo que Windows ya trae. Detecta los Discord instalados y tiene tres botones: Instalar, Reparar y Quitar.
4. **Sitio.** Página estática en `ccrccne.github.io/mochicord`: descarga, buscador de plugins con etiqueta Normal / Phoenix / Ambos, y guía. En español e inglés.

## Plugins propios en Phoenix

Según lo que usa cada plugin y lo que ofrece hoy Equicord-2. Falta probarlo.

| Plugin | Phoenix | Detalle |
|---|---|---|
| WordAlerts | Viable | Mensajes, avisos y abrir el canal están disponibles. |
| LongestMessages | Viable | Mensajes, historial y menús están disponibles. |
| Rachas | Viable | Solo necesita mensajes y guardar datos. |
| VoiceLog | Viable | Hay datos de voz; cambia dónde se muestra. |
| CallLog | Viable en parte | Hay datos de voz; los sonidos del panel de voz están por comprobar. |
| NameHistory | Viable en parte | Los apodos por servidor dependen de datos que Equicord-2 no ofrece como tienda. |
| PeopleSearch | Por comprobar | Necesita la lista de miembros en memoria. |
| ImageToGif | No por ahora | Falta crear GIF y adjuntar archivos desde un plugin. |
| LastSeen | Por comprobar | Depende de los estados en línea. |

**Pestañas en Amigos.** En Discord normal se quedan igual. En Phoenix no existe hoy una forma de agregarlas: la primera versión usa un botón arriba que abre una ventana con el mismo contenido. Agregar la pestaña real es una meta posterior, porque requiere modificar el cargador en Rust, y no está garantizada.

## Reglas

- **Nombre y servidores:** se cambian el nombre, los íconos y los enlaces de Equicord. Se desactivan su nube y sus insignias para no usar sus servidores.
- **Privacidad:** los datos se guardan solo en la PC. Sin estadísticas de uso. Nunca se leen ni se guardan tokens.
- **Datos existentes:** antes de pasar de Vencord a Mochicord se hace una copia de los ajustes y datos de los plugins.
- **Acceso a Phoenix:** Equicord-2 incluye un parche que abre Phoenix a cuentas sin acceso. Mochicord lo quita: es para quien ya tiene Phoenix.
- **Actualizaciones de Discord:** si una versión nueva no es compatible, Discord se abre sin el mod y se avisa.
- **Licencia:** GPL-3.0, la misma de las dos bases, con el código público al publicar. El origen y la fecha de las modificaciones van en el archivo `NOTICE`, como pide la licencia.
- **Aviso visible:** los mods van contra las reglas de Discord y hay riesgo para la cuenta.

## Etapas

Cada una termina con algo que se puede probar. No se pasa a la siguiente si la anterior falla.

1. **Phoenix abre con Mochicord.** Compilar el cargador, cambiarle el nombre y abrir Phoenix con un plugin sencillo que muestre un aviso.
   *Listo cuando:* Phoenix abre, el aviso aparece y, al abrir Discord de la forma normal, todo sigue como antes.
2. **WordAlerts y LongestMessages en Phoenix.**
   *Listo cuando:* detectan y guardan bien mensajes de prueba, y los datos siguen ahí al reiniciar.
3. **Discord normal con los nueve plugins.** Se prueba en Discord Canary, para no tocar el Vencord actual.
4. **Resto de plugins en Phoenix**, según la tabla.
5. **Instalador.** Se prueba instalar, reparar y quitar en los dos Discord.
6. **Logo, sitio y publicación.** Solo se publica con su aprobación.

## Lo que hace falta en la PC

- **Ya está:** Node, pnpm, Git, 227 GB libres, 32 GB de memoria, Discord Canary y Phoenix 2.0.101989.
- **Falta:** Rust y un compilador de C++ para Windows, que ocupa varios GB. Alternativa sin instalar nada: compilar en GitHub Actions, gratis en repositorios públicos. **Propuesta:** GitHub Actions, para no cargar la PC; eso hace público el código desde la etapa 1, aunque sin anunciarlo.
- **Cuenta de prueba:** recomendada para las etapas 1 y 2.

## Riesgos

- **Phoenix 2.0.101989 puede ser demasiado nueva.** La versión más reciente que menciona el código de Equicord-2 es 2.0.101828. Es lo primero que se comprueba en la etapa 1.
- **Equicord-2 cambia a diario.** Se parte de una versión fija y se traen sus arreglos cuando haga falta.
- **Equicord lanzará su propia versión para Phoenix.** Mochicord se distingue por el instalador único, los plugins propios, los dos idiomas y el estilo.
- **Windows puede mostrar un aviso** al abrir el instalador, por no tener firma pagada.
- **Otro proyecto se llama Mochicord** en GitHub, sin cambios desde marzo.

## Queda a criterio de quien programe

Organización de carpetas, nombres internos, textos de los botones y orden de los plugins en la etapa 4.
