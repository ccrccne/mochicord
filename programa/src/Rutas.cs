// Mochicord. Copyright (C) 2026 ccrccne. SPDX-License-Identifier: GPL-3.0-or-later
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

        /// <summary>El otro mod que ya se usaba, para traer sus plugins: el que cambió sus ajustes más tarde. Null si no hay.</summary>
        public static string OtroMod
        {
            get
            {
                string mejor = null;
                foreach (string nombre in new[] { "Vencord", "Equicord" })
                {
                    string ajustes = Path.Combine(Roaming, nombre, "settings", "settings.json");
                    if (!File.Exists(ajustes)) continue;
                    if (mejor == null || File.GetLastWriteTimeUtc(ajustes) > File.GetLastWriteTimeUtc(Path.Combine(mejor, "settings", "settings.json")))
                        mejor = Path.Combine(Roaming, nombre);
                }
                return mejor;
            }
        }
    }
}
