// Mochicord. Copyright (C) 2026 ccrccne. SPDX-License-Identifier: GPL-3.0-or-later
using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Text;

namespace Mochicord
{
    /// <summary>Prueba el cambio de Discord con carpetas de mentira. No toca el Discord de verdad.</summary>
    static class Pruebas
    {
        static string raiz;
        static readonly List<string> abiertos = new List<string>();
        static int fallos;

        static void Es(object real, object esperado, string que)
        {
            if (Equals(real, esperado)) return;
            fallos++;
            Console.WriteLine("  FALLA " + que + ": esperaba <" + esperado + "> y salió <" + real + ">");
        }

        static void Texto(string ruta, string texto)
        {
            Directory.CreateDirectory(Path.GetDirectoryName(ruta));
            File.WriteAllText(ruta, texto, new UTF8Encoding(false));
        }

        static string D(params string[] partes) { return Path.Combine(Rutas.Discord, Path.Combine(partes)); }

        static void Nuevo(bool conVencord)
        {
            if (raiz != null) Directory.Delete(raiz, true);
            raiz = Path.Combine(Path.GetTempPath(), "mochicord-prueba-" + Guid.NewGuid().ToString("N"));
            Rutas.Local = Path.Combine(raiz, "Local ñ");
            Rutas.Roaming = Path.Combine(raiz, "Roaming");
            abiertos.Clear();
            Texto(D("Discord.exe"), "lanzador");
            Texto(D("launcher_settings.toml"), "phoenix_retry = \"requested\"\ndistribution = \"phoenix\"\n");
            Texto(D("app-1.0.9", "Discord.exe"), ""); Texto(D("app-1.0.9", "resources", "app.asar"), "viejo");
            Texto(D("app-1.0.10", "Discord.exe"), "");
            Texto(D("app-1.0.10", "resources", conVencord ? "_app.asar" : "app.asar"), "original");
            Texto(D("phoenix-2.0.5", "Discord.exe"), "fenix"); Texto(D("phoenix-2.0.5", "discord-packaging.json"), "{}");
            Texto(D("phoenix-2.0.6", "a-medias.tmp"), "");
            if (!conVencord) return;
            Texto(D("app-1.0.10", "resources", "app.asar"), "vencord");
            Texto(Path.Combine(Rutas.Roaming, "Vencord", "settings", "settings.json"),
                "{\"useQuickCss\":true,\"cloud\":{\"authenticated\":true},\"plugins\":{\"Uno\":{\"enabled\":true,\"texto\":\"café 🌟\",\"modo\":7},\"SoloNormal\":{\"enabled\":true}}}");
            Texto(Path.Combine(Rutas.Roaming, "Vencord", "settings", "quickCss.css"), "a{}");
        }

        static byte[] Carga()
        {
            using (var m = new MemoryStream())
            {
                using (var zip = new ZipArchive(m, ZipArchiveMode.Create, true))
                    foreach (var par in new Dictionary<string, string> {
                        { "normal/patcher.js", "js" }, { "phoenix/mochicord-inject.exe", "exe" },
                        { "plugins.json", "{\"Uno\":{\"normal\":false,\"phoenix\":false,\"ajustes\":{\"texto\":\"string\",\"modo\":[1,2],\"num\":\"number\"}},\"Dos\":{\"normal\":false,\"phoenix\":true,\"ajustes\":{}}}" } })
                        using (var s = new StreamWriter(zip.CreateEntry(par.Key).Open())) s.Write(par.Value);
                return m.ToArray();
            }
        }

        static object N(string plugin, string clave)
        {
            object p, v;
            var plugins = (Dictionary<string, object>)Ajustes.Leer(Rutas.AjustesNormal)["plugins"];
            return plugins.TryGetValue(plugin, out p) && ((Dictionary<string, object>)p).TryGetValue(clave, out v) ? v : null;
        }

        static object P(string clave)
        {
            object v;
            return Ajustes.Leer(Rutas.AjustesPhoenix).TryGetValue("plugins." + clave, out v) ? v : null;
        }

        static void CambiarPhoenix(string clave, object valor)
        {
            var d = Ajustes.Leer(Rutas.AjustesPhoenix); d["plugins." + clave] = valor; Ajustes.Escribir(Rutas.AjustesPhoenix, d);
        }

        static void CambiarNormal(string plugin, string clave, object valor)
        {
            var d = Ajustes.Leer(Rutas.AjustesNormal);
            ((Dictionary<string, object>)((Dictionary<string, object>)d["plugins"])[plugin])[clave] = valor; Ajustes.Escribir(Rutas.AjustesNormal, d);
        }

        static void IdaYVuelta()
        {
            Nuevo(true);
            string vencord = File.ReadAllText(Path.Combine(Rutas.Roaming, "Vencord", "settings", "settings.json"));
            Es(Discords.VersionDe(Lado.Normal), "1.0.10", "versión normal");
            Es(Discords.VersionDe(Lado.Phoenix), "2.0.5", "una versión a medias no cuenta");
            Es(Discords.Elegido(), Lado.Phoenix, "elegido");

            Es(Discords.Abrir(Lado.Phoenix, true), null, "abrir phoenix");
            Es(string.Join(",", abiertos), "mochicord-inject.exe|--install|True,Discord.exe||False", "phoenix queda con Mochicord y se abre");
            Es(P("Uno.enabled"), true, "plugin de Vencord en Phoenix");
            Es(P("Uno.texto"), "café 🌟", "ajuste con acentos y emoji");
            Es(P("Uno.modo"), null, "opción que no existe allá");
            Es(P("Dos.enabled"), false, "lo que ella tenía apagado sigue apagado");
            Es(P("SoloNormal.enabled"), null, "plugin que Phoenix no tiene");
            Es(Ajustes.Leer(Rutas.AjustesNormal).ContainsKey("cloud"), false, "sin nube");
            Es(File.ReadAllText(D("app-1.0.10", "resources", "app.asar")), "vencord", "phoenix no toca el normal");

            CambiarPhoenix("Uno.enabled", false); CambiarPhoenix("Uno.modo", 2); CambiarPhoenix("Dos.enabled", true); CambiarPhoenix("Uno.num", 1.5);
            Discords.Abrir(Lado.Normal, true);
            Es(abiertos[2], "Discord.exe||False", "normal se abre con su lanzador");
            Es(File.ReadAllText(D("launcher_settings.toml")), "phoenix_retry = \"requested\"\ndistribution = \"app\"\n", "elección guardada");
            Es(N("Uno", "enabled"), false, "apagado en Phoenix, apagado en normal");
            Es(N("Uno", "modo"), 2, "opción cambiada"); Es(N("Dos", "enabled"), true, "encendido en Phoenix");
            Es(N("Uno", "num").ToString() == "1.5" || N("Uno", "num").ToString() == "1,5", true, "decimal");
            Es(N("SoloNormal", "enabled"), true, "los que solo sirven en normal no se pierden");
            Es(File.ReadAllText(D("app-1.0.10", "resources", "app.asar", "index.js")).StartsWith("require("), true, "cargador puesto");
            Es(File.ReadAllText(D("app-1.0.10", "resources", "_app.asar")), "original", "original intacto");

            CambiarNormal("Uno", "enabled", true); CambiarPhoenix("Uno.texto", "otro");
            Discords.Abrir(Lado.Phoenix, true);
            Es(P("Uno.enabled"), true, "vuelta: encendido"); Es(N("Uno", "texto"), "otro", "cambios en los dos lados se juntan");

            CambiarNormal("Uno", "texto", "A"); CambiarPhoenix("Uno.texto", "B");
            File.SetLastWriteTimeUtc(Rutas.AjustesNormal, DateTime.UtcNow.AddHours(-1));
            Discords.Abrir(Lado.Normal, true);
            Es(N("Uno", "texto"), "B", "si chocan gana el más reciente");

            Discords.Abrir(Lado.Normal, false);
            Es(abiertos[abiertos.Count - 1], "Discord.exe|--vanilla|False", "abrir sin Mochicord");
            Es(File.ReadAllText(Path.Combine(Rutas.Roaming, "Vencord", "settings", "settings.json")), vencord, "Vencord intacto");
            abiertos.Clear();
            Discords.Abrir(Lado.Phoenix, false);
            Es(string.Join(",", abiertos), "mochicord-inject.exe|--uninstall|True,Discord.exe||False", "phoenix sin Mochicord");
            abiertos.Clear();
            Discords.Quitar();
            Es(string.Join(",", abiertos), "mochicord-inject.exe|--uninstall|True", "quitar también de Phoenix");
            Es(File.ReadAllText(D("app-1.0.10", "resources", "app.asar")), "vencord", "al quitar vuelve Vencord");
            Es(File.ReadAllText(D("app-1.0.10", "resources", "_app.asar")), "original", "original tras quitar");
            Es(File.Exists(Rutas.AjustesNormal), true, "ajustes guardados al quitar");
        }

        static void SinVencord()
        {
            Nuevo(false);
            Discords.Abrir(Lado.Normal, true); Discords.Abrir(Lado.Normal, true);
            Es(File.ReadAllText(D("app-1.0.10", "resources", "_app.asar")), "original", "original guardado");
            // Discord se actualiza: aparece una versión nueva sin Mochicord.
            Texto(D("app-1.0.11", "Discord.exe"), ""); Texto(D("app-1.0.11", "resources", "app.asar"), "nuevo");
            Discords.Abrir(Lado.Normal, true);
            Es(File.Exists(D("app-1.0.11", "resources", "app.asar", "index.js")), true, "se vuelve a poner tras actualizar");
            Discords.Quitar();
            Es(File.ReadAllText(D("app-1.0.10", "resources", "app.asar")), "original", "quitar versión vieja");
            Es(File.ReadAllText(D("app-1.0.11", "resources", "app.asar")), "nuevo", "quitar versión nueva");
            Es(File.Exists(D("app-1.0.11", "resources", "_app.asar")), false, "sin restos");
        }

        /// <summary>Un plugin que ella ya usaba en el normal acaba de llegar a Phoenix.</summary>
        static void PluginRecienLlegado()
        {
            Nuevo(true);
            Discords.Abrir(Lado.Phoenix, true);
            foreach (string ruta in new[] { Rutas.AjustesPhoenix, Path.Combine(Rutas.Datos, "sincronizado.json") })
            {
                var d = Ajustes.Leer(ruta);
                foreach (string clave in new List<string>(d.Keys)) if (clave.Contains("Uno.")) d.Remove(clave);
                Ajustes.Escribir(ruta, d);
            }
            File.SetLastWriteTimeUtc(Rutas.AjustesNormal, DateTime.UtcNow.AddHours(-1));
            Discords.Abrir(Lado.Normal, true);
            Es(N("Uno", "enabled"), true, "un plugin nuevo en Phoenix no se apaga en el normal");
            Es(P("Uno.enabled"), true, "y llega encendido a Phoenix");
            Es(P("Uno.texto"), "café 🌟", "con sus ajustes");
        }

        static void Problemas()
        {
            Nuevo(true);
            Texto(Rutas.AjustesPhoenix, "{roto");
            Es(Discords.Abrir(Lado.Phoenix, true), "sin-copiar", "ajustes dañados: abre y avisa");
            Es(File.ReadAllText(Rutas.AjustesPhoenix), "{roto", "no pisa el archivo dañado");
            Directory.Delete(D("phoenix-2.0.5"), true);
            string error = null;
            try { Discords.Abrir(Lado.Phoenix, true); } catch (Aviso e) { error = e.Message; }
            Es(error, "sin-phoenix", "sin Phoenix");
            Es(Discords.Elegido(), Lado.Phoenix, "un error no cambia la elección");
            Discords.Arrancar = (a, b, c) => "fallo";
            error = null;
            try { Discords.Abrir(Lado.Normal, true); } catch (Aviso e) { error = e.Message; }
            Es(error, "no-abre", "Discord no abre");
            foreach (string clave in new[] { "no-abre", "sin-phoenix", "sin-normal", "no-cierra", "falta-original", "sin-copiar", "incompleto", "no-quita", "sin-discord", "arm", "antivirus", "reparar", "reparar-ayuda", "reparando", "reparado" }) Es(Textos.Existe(clave), true, "texto " + clave);
        }

        static void ArchivoOcupado()
        {
            Nuevo(true);
            var ocupado = new FileStream(D("phoenix-2.0.5", "Discord.exe"), FileMode.Open, FileAccess.Read, FileShare.Read);
            var suelta = new System.Threading.Timer(x => ocupado.Dispose(), null, 700, System.Threading.Timeout.Infinite);
            var reloj = System.Diagnostics.Stopwatch.StartNew();
            Discords.Quitar();
            Es(reloj.ElapsedMilliseconds >= 600, true, "espera a que Windows suelte Phoenix");
            suelta.Dispose();

            Discords.EsperaMaxima = .3;
            string error = null;
            using (new FileStream(D("phoenix-2.0.5", "Discord.exe"), FileMode.Open, FileAccess.Read, FileShare.Read))
                try { Discords.Quitar(); } catch (Aviso e) { error = e.Message; }
            Discords.EsperaMaxima = 30;
            Es(error, "no-cierra", "si nunca lo suelta, lo dice");

            Discords.OlvidarIntentos(); // sin contador no pasa nada
            Texto(D("phoenix", "boot-state"), "{\"attempts\":3}");
            Discords.Quitar();
            Es(File.Exists(D("phoenix", "boot-state")), true, "si no cerró Phoenix, no toca su contador");
            Discords.OlvidarIntentos();
            Es(File.Exists(D("phoenix", "boot-state")), false, "olvida los cierres hechos desde aquí");
        }

        static void NoDejaSinDiscord()
        {
            Nuevo(true);
            string error = null, eleccion = File.ReadAllText(D("launcher_settings.toml"));
            int miradas = 0;
            Discords.Abierto = () => { miradas++; return Lado.Phoenix; };
            Discords.Carga = () => { throw new Aviso("incompleto"); };
            try { Discords.Abrir(Lado.Normal, true); } catch (Aviso e) { error = e.Message; }
            Es(error, "incompleto", "programa sin archivos");
            Es(miradas, 0, "se detiene antes de cerrar Discord");
            Es(abiertos.Count, 0, "no abre nada");
            Es(Directory.Exists(Rutas.Programa), false, "no escribe nada");

            Discords.Carga = () => new byte[] { 1, 2, 3 }; // falla cuando Discord ya se cerró
            error = null;
            try { Discords.Abrir(Lado.Normal, true); } catch (Exception e) { error = e.GetType().Name; }
            Es(error, "InvalidDataException", "archivos dañados");
            Es(string.Join(",", abiertos), "Discord.exe||False", "vuelve a abrir el que estaba");
            Es(File.ReadAllText(D("launcher_settings.toml")), eleccion, "sigue elegido el mismo");
        }

        static void Reparacion()
        {
            // Phoenix elegido, con archivos de Mochicord borrados y los ajustes dañados.
            Nuevo(true);
            Discords.Abrir(Lado.Phoenix, true);
            CambiarPhoenix("Uno.texto", "mío"); CambiarPhoenix("Uno.texto", "otro");
            Texto(Rutas.AjustesPhoenix, "{roto");
            Texto(Path.Combine(Rutas.Programa, "normal", "patcher.js"), "dañado");
            abiertos.Clear();
            Es(Discords.Reparar(), null, "repara Phoenix");
            Es(string.Join(",", abiertos), "mochicord-inject.exe|--uninstall|True,mochicord-inject.exe|--install|True,Discord.exe||False", "lo quita, lo pone y lo abre");
            Es(File.ReadAllText(Path.Combine(Rutas.Programa, "normal", "patcher.js")), "js", "archivo dañado repuesto");
            Es(P("Uno.enabled"), true, "plugins conservados"); Es(P("Uno.texto"), "mío", "última copia buena");
            Es(File.ReadAllText(Rutas.AjustesPhoenix + ".danado"), "{roto", "guarda el dañado");

            // Normal, con el cargador a medias.
            Discords.Abrir(Lado.Normal, true);
            string app = D("app-1.0.10", "resources", "app.asar");
            File.Delete(Path.Combine(app, "index.js"));
            Es(Discords.Reparar(), null, "repara el normal");
            Es(File.Exists(Path.Combine(app, "index.js")), true, "cargador nuevo");
            Es(File.ReadAllText(D("app-1.0.10", "resources", "_app.asar")), "original", "original intacto");
            Es(Discords.Reparar(), null, "reparar dos veces");
            Discords.Quitar();
            Es(File.ReadAllText(app), "vencord", "después de reparar, se quita bien");

            // Sin otro mod: el original también vuelve.
            Nuevo(false);
            Discords.Abrir(Lado.Normal, true); Discords.Reparar(); Discords.Quitar();
            Es(File.ReadAllText(D("app-1.0.10", "resources", "app.asar")), "original", "original de vuelta");

            // Phoenix elegido pero ya no está.
            Directory.Delete(D("phoenix-2.0.5"), true); Discords.Reparar();
            Es(abiertos[abiertos.Count - 1], "Discord.exe||False", "repara el que queda");
            Directory.Delete(Rutas.Discord, true);
            string error = null;
            try { Discords.Reparar(); } catch (Aviso e) { error = e.Message; }
            Es(error, "sin-discord", "sin ningún Discord");
        }

        static void OtroProcesador()
        {
            Nuevo(false);
            var exe = new byte[256]; exe[0] = (byte)'M'; exe[1] = (byte)'Z'; exe[0x3C] = 0x80; exe[0x84] = 0x64; exe[0x85] = 0xAA;
            File.WriteAllBytes(D("phoenix-2.0.5", "Discord.exe"), exe);
            string error = null;
            try { Discords.Abrir(Lado.Phoenix, true); } catch (Aviso e) { error = e.Message; }
            Es(error, "arm", "Phoenix para ARM"); Es(abiertos.Count, 0, "no cierra ni abre nada");
            exe[0x85] = 0x86; File.WriteAllBytes(D("phoenix-2.0.5", "Discord.exe"), exe);
            Es(Discords.Abrir(Lado.Phoenix, true), null, "Phoenix para Intel y AMD");
        }

        static void OtraPersona()
        {
            // Solo tiene el Discord normal, sin Phoenix, sin el archivo que elige entre los dos y con Equicord.
            Nuevo(false);
            Directory.Delete(D("phoenix-2.0.5"), true); Directory.Delete(D("phoenix-2.0.6"), true);
            File.Delete(D("launcher_settings.toml")); File.Delete(D("Discord.exe"));
            string mod = Path.Combine(Rutas.Roaming, "Equicord");
            Texto(Path.Combine(mod, "settings", "settings.json"), "{\"plugins\":{\"Uno\":{\"enabled\":true}}}");
            Texto(Path.Combine(mod, "themes", "cielo.css"), "b{}");
            Es(Discords.VersionDe(Lado.Phoenix), null, "sin Phoenix");
            Discords.Abrir(Lado.Normal, true);
            Es(File.Exists(D("launcher_settings.toml")), false, "no crea archivos de Phoenix");
            Es(((Dictionary<string, object>)Ajustes.Leer(Rutas.AjustesNormal)["plugins"]).ContainsKey("Uno"), true, "plugins de Equicord");
            Es(File.Exists(Path.Combine(Rutas.Roaming, "Mochicord", "themes", "cielo.css")), true, "temas de Equicord");
            Discords.Quitar();
            Es(File.ReadAllText(D("app-1.0.10", "resources", "app.asar")), "original", "Discord como estaba");
        }

        static void VersionNueva()
        {
            Es(Novedad.Leer("{\"tag_name\":\"v1.10.0\"}", "1.9.0"), "1.10.0", "más nueva");
            Es(Novedad.Leer("{\"tag_name\":\"v1.0.0\"}", "1.0.0"), null, "la misma");
            Es(Novedad.Leer("{\"message\":\"Not Found\"}", "1.0.0"), null, "sin versiones");
        }

        static string Publicada(string version, string direccion, string huella)
        {
            return "{\"tag_name\":\"v" + version + "\",\"assets\":[{\"name\":\"notas.txt\"},{\"name\":\"Mochicord.exe\",\"browser_download_url\":\"" + direccion + "\",\"digest\":" + huella + "}]}";
        }

        static void ActualizarDesdeDiscord()
        {
            Nuevo(true);
            const string buena = "https://github.com/ccrccne/mochicord/releases/download/v99.0.0/Mochicord.exe";
            // SHA-256 de "abc".
            const string huella = "\"sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad\"";
            string respuesta = "", corrido = null;
            int salida = 0;
            Novedad.Pedir = d => System.Text.Encoding.UTF8.GetBytes(d == buena ? "abc" : respuesta);
            Novedad.Ejecutar = (programa, opciones) => { corrido = (File.Exists(programa) ? File.ReadAllText(programa) : programa) + " " + opciones; return salida; };
            Func<string> falla = () => { corrido = null; try { Novedad.Actualizar(Lado.Phoenix); return null; } catch (InvalidDataException) { return "falla"; } };

            respuesta = Publicada("99.0.0", buena, huella);
            Es(Novedad.Actualizar(Lado.Phoenix), 0, "actualiza");
            Es(corrido, "abc --silencio --instalar --phoenix", "pone la bajada y abre Phoenix");
            Es(Directory.Exists(Novedad.Carpeta), false, "y no la deja guardada");
            Novedad.Actualizar(Lado.Normal);
            Es(corrido, "abc --silencio --instalar --normal", "o el normal");
            salida = 1;
            Es(Novedad.Actualizar(Lado.Phoenix), 1, "avisa si no se pudo");

            respuesta = Publicada("99.0.0", buena, huella.Replace("ba78", "0000"));
            Es(falla(), "falla", "otra huella"); Es(corrido, null, "no ejecuta lo que no coincide");
            respuesta = Publicada("99.0.0", buena, "null");
            Es(falla(), "falla", "sin huella"); Es(corrido, null, "ni lo que no puede comprobar");
            respuesta = Publicada("99.0.0", "https://github.com/otra/mochicord/releases/download/v99.0.0/Mochicord.exe", huella);
            Es(falla(), "falla", "de otro sitio"); Es(corrido, null, "ni lo de otro sitio");

            salida = 0;
            Instalacion.Aqui = "aqui";
            respuesta = Publicada(Instalacion.Version, buena, huella);
            Novedad.Actualizar(Lado.Phoenix);
            Es(corrido, "aqui --silencio --phoenix", "si el programa ya es el último, solo lo pone en Discord");
            Instalacion.Limpiar();
            Es(Directory.Exists(Novedad.Carpeta), false, "no deja la descarga");
        }

        static object Registrado(string nombre)
        {
            using (var clave = Microsoft.Win32.Registry.CurrentUser.OpenSubKey(Instalacion.Registro)) return clave == null ? null : clave.GetValue(nombre);
        }

        static void InstalarYDesinstalar()
        {
            Nuevo(true);
            Instalacion.Registro = @"Software\Mochicord-prueba-" + Guid.NewGuid().ToString("N");
            Instalacion.Aqui = Path.Combine(raiz, "Descargas", "Mochicord.exe");
            Instalacion.Escritorio = Path.Combine(raiz, "Escritorio ñ");
            Instalacion.MenuInicio = Path.Combine(raiz, "Inicio");
            string enEscritorio = Path.Combine(Instalacion.Escritorio, "Mochicord.lnk"), enInicio = Path.Combine(Instalacion.MenuInicio, "Mochicord.lnk");
            Texto(Instalacion.Aqui, "v1");
            try
            {
                Es(Instalacion.YaEsta, false, "todavía no está");
                Instalacion.Instalar(true);
                Es(File.ReadAllText(Instalacion.Programa), "v1", "programa copiado");
                Es(File.Exists(enEscritorio) && File.Exists(enInicio), true, "accesos directos");
                Es(Registrado("UninstallString"), "\"" + Instalacion.Programa + "\" --desinstalar", "sale en las aplicaciones de Windows");
                Es(abiertos.Count, 0, "instalar no toca Discord");

                // Actualizar con la ventana anterior todavía abierta.
                Texto(Instalacion.Aqui, "v2");
                using (new FileStream(Instalacion.Programa, FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete)) Instalacion.Instalar(false);
                Es(File.ReadAllText(Instalacion.Programa), "v2", "programa actualizado");
                Es(File.Exists(enEscritorio), false, "sin acceso en el escritorio si no lo quiere");

                Discords.Abrir(Lado.Normal, true);
                Instalacion.Desinstalar(false);
                Es(File.ReadAllText(D("app-1.0.10", "resources", "app.asar")), "vencord", "Discord como estaba");
                Es(File.Exists(Instalacion.Programa) || File.Exists(enInicio) || Directory.Exists(Rutas.Programa), false, "sin programa ni accesos");
                Es(Registrado("DisplayName"), null, "ya no sale en Windows");
                Es(File.Exists(Rutas.AjustesNormal) && File.Exists(Rutas.AjustesPhoenix), true, "ajustes guardados");

                Instalacion.Instalar(true);
                Discords.Abrir(Lado.Phoenix, true);
                Instalacion.Desinstalar(true);
                Es(Directory.Exists(Path.Combine(Rutas.Roaming, "Mochicord")), false, "ajustes borrados si lo pide");
                Es(Directory.GetFileSystemEntries(Rutas.Datos).Length, 0, "carpeta vacía");
                Es(File.Exists(Path.Combine(Rutas.Roaming, "Vencord", "settings", "settings.json")), true, "los de Vencord no se tocan");

                Instalacion.Instalar(true);
                Instalacion.Aqui = Instalacion.Programa;
                Es(Instalacion.EsEsta, true, "se reconoce instalada");
                Instalacion.Desinstalar(true);
                Es(File.Exists(Instalacion.Programa), true, "abierta no se borra a sí misma");
                Instalacion.Despedirse();
                for (int i = 0; i < 100 && Directory.Exists(Rutas.Datos); i++) System.Threading.Thread.Sleep(100);
                Es(Directory.Exists(Rutas.Datos), false, "se borra al cerrarse");
            }
            finally { Microsoft.Win32.Registry.CurrentUser.DeleteSubKeyTree(Instalacion.Registro, false); }
        }

        static int Main()
        {
            Func<string, string, bool, string> anotar = (programa, argumentos, esperar) => { abiertos.Add(Path.GetFileName(programa) + "|" + argumentos + "|" + esperar); return null; };
            foreach (Action prueba in new Action[] { IdaYVuelta, SinVencord, PluginRecienLlegado, Problemas, NoDejaSinDiscord, ArchivoOcupado, Reparacion, OtroProcesador, OtraPersona, VersionNueva, ActualizarDesdeDiscord, InstalarYDesinstalar })
            {
                Discords.Arrancar = anotar;
                Discords.Carga = Carga;
                Discords.Abierto = () => null;
                int antes = fallos;
                try { prueba(); } catch (Exception e) { fallos++; Console.WriteLine(e); }
                Console.WriteLine((fallos == antes ? "OK    " : "FALLA ") + prueba.Method.Name);
            }
            Directory.Delete(raiz, true);
            return fallos == 0 ? 0 : 1;
        }
    }
}
