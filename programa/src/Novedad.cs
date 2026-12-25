// Mochicord. Copyright (C) 2026 ccrccne. SPDX-License-Identifier: GPL-3.0-or-later
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

namespace Mochicord
{
    /// <summary>Mira en GitHub si salió una versión más nueva, y la pone. No envía nada de la persona.</summary>
    static class Novedad
    {
        const string Consulta = "https://api.github.com/repos/ccrccne/mochicord/releases/latest";
        const string Descargas = "https://github.com/ccrccne/mochicord/releases/download/";

        // Las pruebas los cambian para no usar internet ni abrir nada.
        public static Func<string, byte[]> Pedir = PedirDeVerdad;
        public static Func<string, string, int> Ejecutar = EjecutarDeVerdad;

        /// <summary>El programa de una versión: de dónde se baja y la huella que tiene que tener.</summary>
        public class Paquete { public string Version, Direccion, Huella; }

        public static string Carpeta { get { return Path.Combine(Rutas.Datos, "actualizacion"); } }

        class Cliente : WebClient
        {
            protected override WebRequest GetWebRequest(Uri direccion)
            {
                var pedido = base.GetWebRequest(direccion);
                pedido.Timeout = 15000;
                return pedido;
            }
        }

        /// <summary>La versión nueva, o null si no hay o no se pudo consultar.</summary>
        public static string Buscar()
        {
            try { return Leer(Encoding.UTF8.GetString(Pedir(Consulta)), Instalacion.Version); }
            catch (Exception) { return null; }
        }

        static byte[] PedirDeVerdad(string direccion)
        {
            ServicePointManager.SecurityProtocol |= (SecurityProtocolType)3072; // TLS 1.2
            using (var web = new Cliente())
            {
                web.Headers["User-Agent"] = "Mochicord";
                return web.DownloadData(direccion);
            }
        }

        static int EjecutarDeVerdad(string programa, string opciones)
        {
            using (var p = Process.Start(new ProcessStartInfo(programa, opciones) { UseShellExecute = false, WorkingDirectory = Rutas.Datos }))
            {
                p.WaitForExit();
                return p.ExitCode;
            }
        }

        /// <summary>
        /// Pone la última versión y abre otra vez ese Discord. Baja y comprueba todo antes de tocar nada:
        /// si algo falla, Discord sigue abierto y Mochicord queda como estaba. Devuelve 0 si salió bien.
        /// </summary>
        public static int Actualizar(Lado lado)
        {
            bool primero;
            using (new Mutex(true, "Mochicord-actualizar", out primero))
            {
                if (!primero) return 0; // ya hay otra en marcha
                string abrir = lado == Lado.Phoenix ? "--phoenix" : "--normal";
                var paquete = LeerPaquete(Encoding.UTF8.GetString(Pedir(Consulta)), Instalacion.Version);
                // El programa ya es el último y solo Discord sigue con el anterior.
                if (paquete == null) return Ejecutar(Instalacion.Aqui, "--silencio " + abrir);
                try { return Ejecutar(Bajar(paquete), "--silencio --instalar " + abrir); }
                finally { Instalacion.Limpiar(); } // ya no hace falta lo descargado
            }
        }

        static string Bajar(Paquete paquete)
        {
            byte[] programa = Pedir(paquete.Direccion);
            string huella;
            using (var sha = SHA256.Create()) huella = string.Concat(sha.ComputeHash(programa).Select(b => b.ToString("x2")));
            if (huella != paquete.Huella) throw new InvalidDataException("La descarga no coincide con la publicada.");
            Directory.CreateDirectory(Carpeta);
            string archivo = Path.Combine(Carpeta, "Mochicord.exe");
            File.WriteAllBytes(archivo, programa);
            return archivo;
        }

        public static string Leer(string respuesta, string actual)
        {
            var datos = new JavaScriptSerializer { MaxJsonLength = int.MaxValue }.DeserializeObject(respuesta) as Dictionary<string, object>;
            object etiqueta;
            Version nueva;
            if (datos == null || !datos.TryGetValue("tag_name", out etiqueta)) return null;
            string texto = (etiqueta as string ?? "").TrimStart('v');
            return Version.TryParse(texto, out nueva) && nueva > new Version(actual) ? texto : null;
        }

        /// <summary>Null si no hay versión nueva. Si la hay pero no trae un programa que se pueda comprobar, falla.</summary>
        public static Paquete LeerPaquete(string respuesta, string actual)
        {
            string version = Leer(respuesta, actual);
            if (version == null) return null;
            var datos = (Dictionary<string, object>)new JavaScriptSerializer { MaxJsonLength = int.MaxValue }.DeserializeObject(respuesta);
            object archivos;
            datos.TryGetValue("assets", out archivos);
            foreach (var archivo in (archivos as object[] ?? new object[0]).OfType<Dictionary<string, object>>())
            {
                object nombre, direccion, huella;
                if (!archivo.TryGetValue("name", out nombre) || nombre as string != "Mochicord.exe") continue;
                archivo.TryGetValue("browser_download_url", out direccion);
                archivo.TryGetValue("digest", out huella);
                string de = direccion as string ?? "", h = huella as string ?? "";
                if (de.StartsWith(Descargas, StringComparison.Ordinal) && h.StartsWith("sha256:", StringComparison.Ordinal))
                    return new Paquete { Version = version, Direccion = de, Huella = h.Substring(7).ToLowerInvariant() };
            }
            throw new InvalidDataException("La versión " + version + " no trae el programa.");
        }
    }
}
