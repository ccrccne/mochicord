// Mochicord. Copyright (C) 2026 ccrccne. SPDX-License-Identifier: GPL-3.0-or-later
using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using Microsoft.Win32;

namespace Mochicord
{
    /// <summary>Instala el programa en la cuenta de Windows de la persona (no pide permisos de administrador) y lo desinstala.</summary>
    static class Instalacion
    {
        public const string Version = "1.0.6";
        public const string Autor = "ccrccne";

        // Las pruebas los cambian para no tocar el Windows de verdad.
        public static string Aqui = Assembly.GetExecutingAssembly().Location;
        public static string Registro = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\Mochicord";
        public static string Escritorio = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
        public static string MenuInicio = Environment.GetFolderPath(Environment.SpecialFolder.Programs);

        public static string Programa { get { return Path.Combine(Rutas.Datos, "Mochicord.exe"); } }
        static string Viejo { get { return Programa + ".viejo"; } }
        static string EnEscritorio { get { return Path.Combine(Escritorio, "Mochicord.lnk"); } }
        static string EnInicio { get { return Path.Combine(MenuInicio, "Mochicord.lnk"); } }

        public static bool TieneEscritorio { get { return File.Exists(EnEscritorio); } }
        public static bool YaEsta { get { return File.Exists(Programa); } }
        public static bool EsEsta { get { return string.Equals(Path.GetFullPath(Aqui), Path.GetFullPath(Programa), StringComparison.OrdinalIgnoreCase); } }

        public static void Instalar(bool enEscritorio)
        {
            Discords.Carga(); // si a este archivo le falta algo, se sabe antes de instalar nada
            Directory.CreateDirectory(Rutas.Datos);
            string nuevo = Programa + ".nuevo";
            File.Copy(Aqui, nuevo, true);
            Limpiar();
            // Windows no deja reemplazar un programa abierto, pero sí cambiarle el nombre.
            if (File.Exists(Programa)) File.Move(Programa, Viejo);
            try { File.Move(nuevo, Programa); }
            catch (Exception) { if (File.Exists(Viejo)) File.Move(Viejo, Programa); throw; }
            Limpiar();
            Registrar();
            if (enEscritorio) Acceso(EnEscritorio); else Borrar(EnEscritorio);
        }

        /// <summary>Lo que hace que salga en el menú Inicio y en las aplicaciones de Windows. "Reparar" lo vuelve a poner.</summary>
        public static void Registrar()
        {
            Acceso(EnInicio);
            using (var clave = Registry.CurrentUser.CreateSubKey(Registro))
            {
                clave.SetValue("DisplayName", "Mochicord");
                clave.SetValue("DisplayVersion", Version);
                clave.SetValue("DisplayIcon", Programa);
                clave.SetValue("Publisher", Autor);
                clave.SetValue("URLInfoAbout", "https://ccrccne.github.io/mochicord/");
                clave.SetValue("InstallLocation", Rutas.Datos);
                clave.SetValue("UninstallString", "\"" + Programa + "\" --desinstalar");
                clave.SetValue("EstimatedSize", (int)(new FileInfo(Programa).Length / 1024), RegistryValueKind.DWord);
                clave.SetValue("NoModify", 1, RegistryValueKind.DWord);
                clave.SetValue("NoRepair", 1, RegistryValueKind.DWord);
            }
        }

        /// <summary>Quita lo que quedó de una actualización anterior.</summary>
        public static void Limpiar()
        {
            try { Borrar(Viejo); } catch (Exception) { }
            // Si es este mismo el que se está ejecutando, lo quita la próxima vez.
            try { if (Directory.Exists(Novedad.Carpeta)) Directory.Delete(Novedad.Carpeta, true); } catch (Exception) { }
        }

        static void Borrar(string ruta) { if (File.Exists(ruta)) File.Delete(ruta); }

        static void Acceso(string ruta)
        {
            Directory.CreateDirectory(Path.GetDirectoryName(ruta));
            dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
            dynamic acceso = shell.CreateShortcut(ruta);
            acceso.TargetPath = Programa;
            acceso.WorkingDirectory = Rutas.Datos;
            acceso.Save();
        }

        /// <summary>Deja Discord como estaba y quita el programa. El .exe se borra al cerrar la ventana, con <see cref="Despedirse"/>.</summary>
        public static void Desinstalar(bool tambienAjustes)
        {
            Discords.Quitar();
            Borrar(EnEscritorio);
            Borrar(EnInicio);
            Registry.CurrentUser.DeleteSubKeyTree(Registro, false);
            Limpiar();
            if (tambienAjustes)
            {
                string roaming = Path.Combine(Rutas.Roaming, "Mochicord");
                if (Directory.Exists(roaming)) Directory.Delete(roaming, true);
                if (Directory.Exists(Rutas.Datos))
                {
                    foreach (string carpeta in Directory.GetDirectories(Rutas.Datos)) Directory.Delete(carpeta, true);
                    foreach (string archivo in Directory.GetFiles(Rutas.Datos))
                        if (!string.Equals(archivo, Programa, StringComparison.OrdinalIgnoreCase)) File.Delete(archivo);
                }
            }
            if (!EsEsta) Borrar(Programa);
        }

        /// <summary>Un programa no puede borrarse mientras está abierto: lo hace Windows un momento después de cerrarlo.</summary>
        public static void Despedirse()
        {
            if (!EsEsta) return;
            // rmdir sin /s solo quita la carpeta si quedó vacía.
            Process.Start(new ProcessStartInfo("cmd.exe", "/d /c ping -n 3 127.0.0.1 >nul & del \"" + Programa + "\" & rmdir \"" + Rutas.Datos + "\"")
            {
                UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = Path.GetTempPath()
            });
        }
    }
}
