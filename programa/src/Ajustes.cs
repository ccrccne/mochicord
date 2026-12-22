// Mochicord. Copyright (C) 2026 ccrccne. SPDX-License-Identifier: GPL-3.0-or-later
using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Text;
using System.Web.Script.Serialization;

namespace Mochicord
{
    /// <summary>Mantiene iguales los plugins de los dos Discord. Solo se usa con Discord cerrado.</summary>
    static class Ajustes
    {
        static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = int.MaxValue, RecursionLimit = 500 };

        static string Base { get { return Path.Combine(Rutas.Datos, "sincronizado.json"); } }

        public static Dictionary<string, object> Leer(string ruta)
        {
            if (!File.Exists(ruta)) return null;
            string texto = File.ReadAllText(ruta, Encoding.UTF8).Trim();
            if (texto == "") return null;
            var datos = Json.DeserializeObject(texto) as Dictionary<string, object>;
            if (datos == null) throw new InvalidDataException(ruta);
            return datos;
        }

        public static void Escribir(string ruta, object datos)
        {
            Directory.CreateDirectory(Path.GetDirectoryName(ruta));
            string nuevo = ruta + ".nuevo";
            File.WriteAllText(nuevo, Json.Serialize(datos), new UTF8Encoding(false));
            if (File.Exists(ruta)) File.Replace(nuevo, ruta, ruta + ".respaldo");
            else File.Move(nuevo, ruta);
        }

        /// <summary>Si el archivo está dañado, lo aparta y recupera la última copia buena. Devuelve si hizo falta.</summary>
        public static bool Sanar(string ruta)
        {
            try { Leer(ruta); return false; } catch (Exception) { }
            string danado = ruta + ".danado";
            if (File.Exists(danado)) File.Delete(danado);
            File.Move(ruta, danado);
            string respaldo = ruta + ".respaldo";
            try { if (Leer(respaldo) != null) File.Copy(respaldo, ruta); } catch (Exception) { }
            return true;
        }

        /// <summary>La primera vez trae los plugins y temas que ya se usaban en Vencord o Equicord, que quedan igual.</summary>
        public static bool TraerDeOtroMod()
        {
            string mod = Rutas.OtroMod;
            if (File.Exists(Rutas.AjustesNormal) || mod == null) return false;
            var datos = Leer(Path.Combine(mod, "settings", "settings.json"));
            if (datos == null) return false;
            datos.Remove("cloud");
            string destino = Path.GetDirectoryName(Rutas.AjustesNormal);
            Directory.CreateDirectory(destino);
            string css = Path.Combine(mod, "settings", "quickCss.css");
            if (File.Exists(css)) File.Copy(css, Path.Combine(destino, "quickCss.css"), true);
            string temas = Path.Combine(mod, "themes");
            string temasDestino = Path.Combine(Rutas.Roaming, "Mochicord", "themes");
            Directory.CreateDirectory(temasDestino);
            if (Directory.Exists(temas))
                foreach (string tema in Directory.GetFiles(temas))
                    File.Copy(tema, Path.Combine(temasDestino, Path.GetFileName(tema)), true);
            Escribir(Rutas.AjustesNormal, datos);
            return true;
        }

        static bool Iguales(object a, object b)
        {
            if (a == null || b == null) return a == b;
            if (EsNumero(a) && EsNumero(b)) return Convert.ToDouble(a, CultureInfo.InvariantCulture) == Convert.ToDouble(b, CultureInfo.InvariantCulture);
            return a.Equals(b);
        }

        static bool EsNumero(object v) { return v is int || v is long || v is decimal || v is double; }

        /// <summary>Un valor que el otro Discord no entendería cuenta como si no estuviera.</summary>
        static object Valido(object valor, object tipo)
        {
            var opciones = tipo as IList;
            if (opciones != null)
            {
                foreach (object opcion in opciones) if (Iguales(opcion, valor)) return valor;
                return null;
            }
            switch ((string)tipo)
            {
                case "string": return valor as string;
                case "boolean": return valor is bool ? valor : null;
                default: return EsNumero(valor) ? valor : null;
            }
        }

        static object Dato(Dictionary<string, object> datos, string clave)
        {
            object valor;
            return datos != null && datos.TryGetValue(clave, out valor) ? valor : null;
        }

        /// <summary>
        /// Pasa a cada Discord lo que cambió en el otro desde la última vez. Si algo cambió en los dos,
        /// gana el archivo más reciente. Devuelve cuántos plugins comparten.
        /// </summary>
        public static int Sincronizar(Dictionary<string, object> compartidos)
        {
            TraerDeOtroMod();
            var normal = Leer(Rutas.AjustesNormal);
            var phoenix = Leer(Rutas.AjustesPhoenix);
            if (normal == null && phoenix == null) return compartidos.Count;

            Dictionary<string, object> antes = null;
            try { antes = Leer(Base); } catch (Exception) { }
            bool ganaNormal = phoenix == null || normal != null
                && (antes == null || File.GetLastWriteTimeUtc(Rutas.AjustesNormal) >= File.GetLastWriteTimeUtc(Rutas.AjustesPhoenix));
            normal = normal ?? new Dictionary<string, object>();
            phoenix = phoenix ?? new Dictionary<string, object>();
            antes = antes ?? new Dictionary<string, object>();

            var plugins = Dato(normal, "plugins") as Dictionary<string, object>;
            if (plugins == null) normal["plugins"] = plugins = new Dictionary<string, object>();
            var ahora = new Dictionary<string, object>();
            bool cambioNormal = false, cambioPhoenix = false;

            foreach (var compartido in compartidos)
            {
                var ficha = (Dictionary<string, object>)compartido.Value;
                var propio = Dato(plugins, compartido.Key) as Dictionary<string, object>;
                var claves = new Dictionary<string, object>((Dictionary<string, object>)ficha["ajustes"]);
                claves["enabled"] = "boolean";
                foreach (var clave in claves)
                {
                    string nombre = compartido.Key + "." + clave.Key;
                    object a = Valido(Dato(propio, clave.Key), clave.Value);
                    object b = Valido(Dato(phoenix, "plugins." + nombre), clave.Value);
                    bool soloNormal = b == null, soloPhoenix = a == null;
                    if (clave.Key == "enabled")
                    {
                        a = a ?? ficha["normal"];
                        b = b ?? ficha["phoenix"];
                    }
                    object previo = Dato(antes, nombre);
                    object final;
                    if (a == null || b == null) final = a ?? b;
                    else if (Iguales(a, b)) final = a;
                    // Un plugin que acaba de llegar a uno de los dos no tiene ajustes ahí: manda el que ya lo usaba.
                    else if (previo == null && soloNormal != soloPhoenix) final = soloNormal ? a : b;
                    else if (previo != null && Iguales(a, previo)) final = b;
                    else if (previo != null && Iguales(b, previo)) final = a;
                    else final = ganaNormal ? a : b;
                    if (final == null) continue;
                    ahora[nombre] = final;
                    if (!Iguales(a, final))
                    {
                        if (propio == null) plugins[compartido.Key] = propio = new Dictionary<string, object> { { "enabled", ficha["normal"] } };
                        propio[clave.Key] = final;
                        cambioNormal = true;
                    }
                    if (!Iguales(b, final))
                    {
                        phoenix["plugins." + nombre] = final;
                        cambioPhoenix = true;
                    }
                }
            }
            if (cambioNormal) Escribir(Rutas.AjustesNormal, normal);
            if (cambioPhoenix) Escribir(Rutas.AjustesPhoenix, phoenix);
            Escribir(Base, ahora);
            return compartidos.Count;
        }
    }
}
