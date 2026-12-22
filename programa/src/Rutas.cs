using System;
using System.IO;

namespace Mochicord
{
    /// <summary>Carpetas que usa el programa. Las pruebas las cambian por carpetas de mentira.</summary>
    static class Rutas
    {
        public static string Local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        public static string Roaming = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);

        public static string Discord { get { return Path.Combine(Local, "Discord"); } }
        public static string Datos { get { return Path.Combine(Local, "Mochicord"); } }
        public static string Programa { get { return Path.Combine(Datos, "programa"); } }
        public static string AjustesPhoenix { get { return Path.Combine(Datos, "settings", "settings.json"); } }
        public static string AjustesNormal { get { return Path.Combine(Roaming, "Mochicord", "settings", "settings.json"); } }
        public static string AjustesVencord { get { return Path.Combine(Roaming, "Vencord", "settings"); } }
    }
}
