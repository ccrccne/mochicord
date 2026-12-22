# Etapa 1: Phoenix abre con Mochicord

**Meta:** abrir Phoenix 2.0.101989 con el cargador propio y ver un aviso de Mochicord, sin cambiar archivos de Discord.

**Diseño:** [diseno.md](diseno.md). **Base:** Equicord-2, commit `2207e70`, en `phoenix/` (se actualiza con `git subtree pull --squash`).

## Tareas

1. **Traer la base** a `phoenix/`, conservando licencia y autores.
2. **Separarla de Equicord**
   - Sin parches de acceso: fuera `patches/gate.rs` y el plugin `noAccountGate`.
   - Datos en `%LOCALAPPDATA%\Mochicord`.
   - Actualizador y novedades apuntan a `ccrccne/mochicord`; actualización automática apagada.
   - Sin descargar insignias de Equicord ni de Vencord.
   - Abrir Phoenix no modifica `Discord.exe`.
   - La sección de ajustes se llama Mochicord.
3. **Plugin `mochiHola`:** al conectarse muestra "¡Mochicord está funcionando!". Activado de fábrica.
4. **GitHub Actions (Windows):** revisa tipos, corre las pruebas y entrega `mochicord-inject.exe`, `mochicord.dll` y el programa de pruebas.
5. **Comprobar sin abrir Discord:** correr en la PC las pruebas de búsqueda contra `phoenix-2.0.101989\Discord.exe` (solo lectura).
6. **Prueba real, con permiso de ella:** cerrar Discord, abrir con `mochicord-inject.exe`, ver el aviso; luego abrir normal y comprobar que el SHA-256 de `Discord.exe` no cambió.

## Lo que más puede fallar

- La versión de Phoenix es más nueva que la base: lo muestra la tarea 5.
- Sin internet: Phoenix debe abrir igual.
- Discord normal y Phoenix se llaman igual: nunca cerrar procesos por nombre.
- Quitar el mod: basta con abrir Discord de la forma normal.
