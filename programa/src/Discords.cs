// Mochicord. Copyright (C) 2026 ccrccne. SPDX-License-Identifier: GPL-3.0-or-later
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;

namespace Mochicord
{
    enum Lado { Normal, Phoenix }

    /// <summary>Un error que se le puede mostrar tal cual a la persona.</summary>
    class Aviso : Exception { public Aviso(string clave) : base(clave) { } }

    static class Discords
    {
        /// <summary>Las pruebas la cambian para no abrir nada de verdad.</summary>
        public static Func<string, string, bool, string> Arrancar = ArrancarDeVerdad;
        public static Func<byte[]> Carga = CargaIncluida;
        public static Func<Lado?> Abierto = AbiertoDeVerdad;

        // --- Qué hay instalado ---

        static string Mayor(string prefijo, Func<string, bool> sirve)
        {
            if (!Directory.Exists(Rutas.Discord)) return null;
            string mejor = null;
            Version alta = null;
            foreach (string carpeta in Directory.GetDirectories(Rutas.Discord, prefijo + "*"))
            {
                Version version;
                if (!Version.TryParse(Path.GetFileName(carpeta).Substring(prefijo.Length), out version)) continue;
                if ((alta == null || version > alta) && sirve(carpeta)) { alta = version; mejor = carpeta; }
            }
            return mejor;
        }

        static bool SirveNormal(string carpeta)
        {
            string r = Path.Combine(carpeta, "resources");
            return File.Exists(Path.Combine(carpeta, "Discord.exe"))
                && (File.Exists(Path.Combine(r, "_app.asar")) || File.Exists(Path.Combine(r, "app.asar")));
        }

        public static string Carpeta(Lado lado)
        {
            return lado == Lado.Normal
                ? Mayor("app-", SirveNormal)
                : Mayor("phoenix-", c => File.Exists(Path.Combine(c, "Discord.exe")) && File.Exists(Path.Combine(c, "discord-packaging.json")));
        }

        public static string VersionDe(Lado lado)
        {
            string carpeta = Carpeta(lado);
            return carpeta == null ? null : Path.GetFileName(carpeta).Split(new[] { '-' }, 2)[1];
        }

        static string ArchivoElegido { get { return Path.Combine(Rutas.Discord, "launcher_settings.toml"); } }

        /// <summary>El Discord que Windows abre con el ícono de siempre.</summary>
        public static Lado Elegido()
        {
            string texto = File.Exists(ArchivoElegido) ? File.ReadAllText(ArchivoElegido) : "";
            return Regex.IsMatch(texto, "(?m)^\\s*distribution\\s*=\\s*\"phoenix\"") ? Lado.Phoenix : Lado.Normal;
        }

        static void Elegir(Lado lado)
        {
            // Sin Phoenix ni archivo no hay nada que elegir: Windows ya abre el normal.
            if (!File.Exists(ArchivoElegido) && Carpeta(Lado.Phoenix) == null) return;
            string linea = "distribution = \"" + (lado == Lado.Phoenix ? "phoenix" : "app") + "\"";
            string texto = File.Exists(ArchivoElegido) ? File.ReadAllText(ArchivoElegido) : "";
            var busca = new Regex("(?m)^[ \\t]*distribution[ \\t]*=[^\\r\\n]*");
            string nuevo = busca.IsMatch(texto) ? busca.Replace(texto, linea, 1) : linea + "\n" + texto;
            if (nuevo != texto) File.WriteAllText(ArchivoElegido, nuevo, new UTF8Encoding(false));
        }

        // --- Qué está abierto ---

        /// <summary>Hay un Discord abierto como administrador: Windows no deja verlo ni cerrarlo.</summary>
        static bool deAdministrador;

        static bool NoSePuedeMirar(Process p)
        {
            // Los de otra cuenta de Windows abierta a la vez no molestan.
            try { using (var yo = Process.GetCurrentProcess()) return !p.HasExited && p.SessionId == yo.SessionId; }
            catch (System.ComponentModel.Win32Exception) { return true; }
            catch (Exception) { return false; }
        }

        static List<Process> Abiertos()
        {
            deAdministrador = false;
            string raiz = Rutas.Discord + Path.DirectorySeparatorChar;
            var lista = new List<Process>();
            foreach (var p in Process.GetProcessesByName("Discord"))
            {
                try { if (p.MainModule.FileName.StartsWith(raiz, StringComparison.OrdinalIgnoreCase)) lista.Add(p); }
                catch (System.ComponentModel.Win32Exception) { if (NoSePuedeMirar(p)) deAdministrador = true; }
                catch (Exception) { }
            }
            return lista;
        }

        static Lado? AbiertoDeVerdad()
        {
            foreach (var p in Abiertos())
            {
                try { return p.MainModule.FileName.IndexOf("\\phoenix-", StringComparison.OrdinalIgnoreCase) >= 0 ? Lado.Phoenix : Lado.Normal; }
                catch (Exception) { }
            }
            return null;
        }

        public static void Cerrar()
        {
            var abiertos = Abiertos();
            if (deAdministrador) throw new Aviso("no-cierra");
            if (abiertos.Count == 0) { EsperarArchivo(); return; }
            bool eraPhoenix = Abierto() == Lado.Phoenix;
            foreach (var p in abiertos) try { p.CloseMainWindow(); } catch (Exception) { }
            // Al cerrar la ventana Discord se queda junto al reloj, así que después se termina del todo.
            Thread.Sleep(1500);
            foreach (var p in Abiertos()) try { p.Kill(); } catch (Exception) { }
            for (int i = 0; i < 50 && Abiertos().Count > 0; i++) Thread.Sleep(100);
            if (Abiertos().Count > 0) throw new Aviso("no-cierra");
            EsperarArchivo();
            if (eraPhoenix) OlvidarIntentos();
        }

        /// <summary>
        /// Phoenix cuenta como fallo cada cierre antes de los 32 segundos, y al cuarto vuelve solo al Discord normal.
        /// Cerrarlo desde aquí no es un fallo. Si Phoenix falla por su cuenta, su contador no se toca.
        /// </summary>
        public static void OlvidarIntentos()
        {
            try { File.Delete(Path.Combine(Rutas.Discord, "phoenix", "boot-state")); }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }

        /// <summary>Windows tarda un poco más en soltar el Discord.exe de Phoenix que en cerrarlo, y sin eso no se puede poner ni quitar nada.</summary>
        static void EsperarArchivo()
        {
            string carpeta = Carpeta(Lado.Phoenix);
            string exe = carpeta == null ? null : Path.Combine(carpeta, "Discord.exe");
            if (exe == null || !File.Exists(exe)) return;
            var reloj = Stopwatch.StartNew();
            while (true)
            {
                try { using (new FileStream(exe, FileMode.Open, FileAccess.ReadWrite, FileShare.None)) return; }
                catch (UnauthorizedAccessException) { return; } // no es cuestión de esperar: lo dirá el paso siguiente
                catch (IOException) { if (reloj.Elapsed.TotalSeconds > EsperaMaxima) throw new Aviso("no-cierra"); }
                Thread.Sleep(100);
            }
        }

        public static double EsperaMaxima = 30;

        // --- Archivos de Mochicord ---

        static byte[] CargaIncluida()
        {
            using (var s = Assembly.GetExecutingAssembly().GetManifestResourceStream("carga.zip"))
            using (var m = new MemoryStream())
            {
                if (s == null) throw new Aviso("incompleto");
                s.CopyTo(m);
                return m.ToArray();
            }
        }

        static void Preparar(byte[] carga)
        {
            string huella;
            using (var sha = SHA256.Create()) huella = BitConverter.ToString(sha.ComputeHash(carga));
            string sello = Path.Combine(Rutas.Programa, "sello.txt");
            using (var zip = new ZipArchive(new MemoryStream(carga)))
            {
                bool completo = File.Exists(sello) && File.ReadAllText(sello) == huella
                    && zip.Entries.All(e => e.Name == "" || File.Exists(Path.Combine(Rutas.Programa, e.FullName)));
                if (completo) return;
                Directory.CreateDirectory(Rutas.Programa);
                if (File.Exists(sello)) File.Delete(sello);
                foreach (var entrada in zip.Entries)
                {
                    if (entrada.Name == "") continue;
                    string destino = Path.Combine(Rutas.Programa, entrada.FullName);
                    Directory.CreateDirectory(Path.GetDirectoryName(destino));
                    using (var de = entrada.Open())
                    using (var a = File.Create(destino)) de.CopyTo(a);
                }
            }
            File.WriteAllText(sello, huella);
        }

        static Dictionary<string, object> Compartidos()
        {
            var datos = Ajustes.Leer(Path.Combine(Rutas.Programa, "plugins.json"));
            if (datos == null) throw new InvalidDataException("plugins.json");
            return datos;
        }

        // --- Discord normal: resources\app.asar pasa a ser una carpeta que carga Mochicord ---

        static string Cargador { get { return Path.Combine(Rutas.Programa, "normal", "patcher.js"); } }

        static bool EsNuestro(string recursos)
        {
            string marca = Path.Combine(recursos, "app.asar", "index.js");
            return File.Exists(marca) && File.ReadAllText(marca).Contains(new JavaScriptSerializer().Serialize(Cargador));
        }

        static void Mover(string de, string a)
        {
            if (Directory.Exists(de)) Directory.Move(de, a); else File.Move(de, a);
        }

        static void Borrar(string ruta)
        {
            if (Directory.Exists(ruta)) Directory.Delete(ruta, true); else if (File.Exists(ruta)) File.Delete(ruta);
        }

        public static void Poner(string carpeta)
        {
            string r = Path.Combine(carpeta, "resources");
            if (EsNuestro(r)) return;
            string app = Path.Combine(r, "app.asar"), original = Path.Combine(r, "_app.asar"), antes = Path.Combine(r, "app.asar.antes");
            string nueva = Path.Combine(r, "app.asar.nueva");
            Borrar(nueva);
            Directory.CreateDirectory(nueva);
            File.WriteAllText(Path.Combine(nueva, "package.json"), "{\"name\":\"discord\",\"main\":\"index.js\"}");
            File.WriteAllText(Path.Combine(nueva, "index.js"), "require(" + new JavaScriptSerializer().Serialize(Cargador) + ");", new UTF8Encoding(false));
            // Si ya había otro mod (por ejemplo Vencord), se guarda para devolverlo al quitar Mochicord.
            string guardado = null;
            if (File.Exists(app) || Directory.Exists(app))
            {
                guardado = File.Exists(original) ? antes : original;
                if (guardado == antes) Borrar(antes);
                Mover(app, guardado);
            }
            try { Directory.Move(nueva, app); }
            catch (Exception) { if (guardado != null) Mover(guardado, app); throw; }
        }

        public static void Devolver(string carpeta)
        {
            string r = Path.Combine(carpeta, "resources");
            if (!EsNuestro(r)) return;
            string app = Path.Combine(r, "app.asar"), original = Path.Combine(r, "_app.asar"), antes = Path.Combine(r, "app.asar.antes");
            string vuelve = File.Exists(antes) || Directory.Exists(antes) ? antes : original;
            if (vuelve == original && !File.Exists(original)) throw new Aviso("falta-original");
            Borrar(app);
            Mover(vuelve, app);
        }

        // --- Lo que hacen los botones ---

        /// <summary>Abre un Discord con Mochicord. Devuelve un aviso si los plugins no se pudieron copiar.</summary>
        public static string Abrir(Lado lado, bool conMochicord) { return Hacer(lado, conMochicord, false); }

        /// <summary>Vuelve a poner todos los archivos de Mochicord, arregla los ajustes dañados y abre el Discord que se estaba usando.</summary>
        public static string Reparar()
        {
            Lado lado = Elegido();
            if (Carpeta(lado) == null) lado = lado == Lado.Normal ? Lado.Phoenix : Lado.Normal;
            if (Carpeta(lado) == null) throw new Aviso("sin-discord");
            return Hacer(lado, true, true);
        }

        /// <summary>Phoenix solo se puede modificar en procesadores Intel y AMD de 64 bits.</summary>
        static bool EsArm(string programa)
        {
            using (var archivo = new BinaryReader(File.Open(programa, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete)))
            {
                var flujo = archivo.BaseStream;
                if (flujo.Length < 0x40 || archivo.ReadUInt16() != 0x5A4D) return false;
                flujo.Position = 0x3C;
                uint cabecera = archivo.ReadUInt32();
                if (cabecera + 6 > flujo.Length) return false;
                flujo.Position = cabecera + 4;
                return archivo.ReadUInt16() == 0xAA64;
            }
        }

        static string Hacer(Lado lado, bool conMochicord, bool reparar)
        {
            string carpeta = Carpeta(lado);
            if (carpeta == null) throw new Aviso(lado == Lado.Phoenix ? "sin-phoenix" : "sin-normal");
            if (lado == Lado.Phoenix && conMochicord && EsArm(Path.Combine(carpeta, "Discord.exe"))) throw new Aviso("arm");
            byte[] carga = Carga(); // antes de cerrar nada: si falta algo, Discord sigue abierto
            Lado? antes = Abierto();
            Lado elegido = Elegido();
            Cerrar();
            try
            {
                if (reparar) Limpiar(lado, carpeta, carga);
                return Cambiar(lado, conMochicord, carpeta, carga);
            }
            catch (Exception)
            {
                // No dejar a la persona sin Discord: vuelve a abrirse el que tenía.
                if (antes != null) try { Elegir(elegido); Arrancar(Path.Combine(Rutas.Discord, "Discord.exe"), "", false); } catch (Exception) { }
                throw;
            }
        }

        static void Limpiar(Lado lado, string carpeta, byte[] carga)
        {
            Borrar(Path.Combine(Rutas.Programa, "sello.txt")); // sin él, se vuelven a escribir todos los archivos
            Preparar(carga);
            foreach (string ajustes in new[] { Rutas.AjustesNormal, Rutas.AjustesPhoenix }) Ajustes.Sanar(ajustes);
            if (lado == Lado.Normal)
            {
                // Un cargador a medias no arranca nada; el Discord original está al lado.
                string r = Path.Combine(carpeta, "resources"), app = Path.Combine(r, "app.asar"), marca = Path.Combine(app, "index.js");
                bool roto = Directory.Exists(app) && (!File.Exists(marca) || new FileInfo(marca).Length == 0 || !File.Exists(Path.Combine(app, "package.json")));
                if ((roto || EsNuestro(r)) && File.Exists(Path.Combine(r, "_app.asar"))) Directory.Delete(app, true);
            }
            else if (File.Exists(Instalador)) Arrancar(Instalador, "--uninstall", true); // si no estaba puesto no pasa nada: ahora se pone de nuevo
        }

        static string Cambiar(Lado lado, bool conMochicord, string carpeta, byte[] carga)
        {
            Preparar(carga);
            string aviso = null;
            try { Ajustes.Sincronizar(Compartidos()); }
            catch (Exception) { aviso = "sin-copiar"; }
            Elegir(lado);
            string lanzador = Path.Combine(Rutas.Discord, "Discord.exe");
            string error;
            if (lado == Lado.Normal)
            {
                Poner(carpeta);
                error = conMochicord
                    ? Arrancar(File.Exists(lanzador) ? lanzador : Path.Combine(carpeta, "Discord.exe"), "", false)
                    : Arrancar(Path.Combine(carpeta, "Discord.exe"), "--vanilla", false);
            }
            else
            {
                if (!File.Exists(Instalador)) throw new Aviso("antivirus");
                // Queda puesto en Phoenix: sirve con el ícono de siempre y después de sus actualizaciones.
                if (Arrancar(Instalador, conMochicord ? "--install" : "--uninstall", true) != null) throw new Aviso("no-abre");
                error = Arrancar(File.Exists(lanzador) ? lanzador : Path.Combine(carpeta, "Discord.exe"), "", false);
            }
            if (error != null) throw new Aviso("no-abre");
            return aviso;
        }

        static string Instalador { get { return Path.Combine(Rutas.Programa, "phoenix", "mochicord-inject.exe"); } }

        /// <summary>Deja Discord como estaba. Los ajustes de los plugins se conservan.</summary>
        public static void Quitar()
        {
            Cerrar();
            if (Directory.Exists(Rutas.Discord))
                foreach (string carpeta in Directory.GetDirectories(Rutas.Discord, "app-*")) Devolver(carpeta);
            if (Carpeta(Lado.Phoenix) != null && File.Exists(Instalador) && Arrancar(Instalador, "--uninstall", true) != null) throw new Aviso("no-quita");
            Borrar(Rutas.Programa);
        }

        static string ArrancarDeVerdad(string programa, string argumentos, bool esperar)
        {
            var inicio = new ProcessStartInfo(programa, argumentos)
            {
                UseShellExecute = false,
                WorkingDirectory = Path.GetDirectoryName(programa),
                CreateNoWindow = esperar,
                RedirectStandardError = esperar,
                RedirectStandardInput = esperar
            };
            Process abierto;
            try { abierto = Process.Start(inicio); }
            catch (System.ComponentModel.Win32Exception e)
            {
                // 225 y 226: Windows dice que el antivirus lo bloqueó.
                if (e.NativeErrorCode == 225 || e.NativeErrorCode == 226) throw new Aviso("antivirus");
                throw;
            }
            using (var p = abierto)
            {
                if (!esperar) return null;
                // "n" conserva el ícono y el nombre de Discord. Si ya terminó, no hacía falta.
                try { p.StandardInput.WriteLine("n"); p.StandardInput.Close(); } catch (IOException) { }
                string error = p.StandardError.ReadToEnd();
                p.WaitForExit();
                return p.ExitCode == 0 ? null : error;
            }
        }
    }
}
